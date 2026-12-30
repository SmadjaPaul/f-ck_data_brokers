"""De faux services, tous locaux : émetteur OIDC, serveurs SMTP et IMAP en TLS. Aucun test ne sort de la machine."""

from __future__ import annotations

import base64
import datetime
import email
import email.policy
import hashlib
import html
import ipaddress
import json
import re
import secrets
import socket
import socketserver
import ssl
import tempfile
import threading
import time
import unittest
from dataclasses import dataclass
from email.message import EmailMessage
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
from cryptography import x509
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import NameOID
from starlette.testclient import TestClient

from famille.actions import Actions
from famille.application import Service
from famille.config import CLAUDE, charger
from famille.identite import Identite
from famille.mcp import OUTILS
from famille.pivots import KIT

URL = 'https://famille.example.org'
EMETTEUR = 'https://connexion.example.org'
CLIENT = 'service-familial'
PASSE = 'mot-de-passe-d-application'
CLE_OIDC = rsa.generate_private_key(public_exponent=65537, key_size=2048)
NIVEAU_PLEIN = 'lire preparer'
RETOUR = CLAUDE[0]
RESSOURCE = URL + '/mcp'


# Ce que chaque habitant écrit et que personne d'autre ne doit lire ; « commune » est la note qu'il partage.
MARQUES = {'camille': ('zebre', 'girafe'), 'dominique': ('okapi', 'ocelot')}


# Une valeur plausible pour chaque champ de formulaire et chaque paramètre d'outil. Un nom nouveau se déclare ici.
CHAMPS = {'relu': '1', 'professionnels': '1', 'retablir': '', 'obstacle': 'autre', 'texte': 'constat sans rien de personnel', 'source': '', 'parti': '1', 'issue': 'done', 'jour': '2026-12-01',
          'numero': '1A', 'operation': 'envoi', 'smtp_hote': 'localhost', 'smtp_port': '1', 'imap_hote': 'localhost', 'imap_port': '1', 'utilisateur': 'x', 'mot_de_passe': 'x', 'nom': 'essai',
          'niveau': 'lire', 'neuve': '1', 'definitif': '1', 'plafond': '3', 'relances_auto': '1', 'pause': '', 'mot': 'supprimer', 'choix': 'garder', 'genre': 'courriel', 'valeur': 'x@example.com',
          'naissance': '1985-07', 'code': '0', 'traite': '1', 'url': 'https://forum.example.org/x', 'titre': 'x', 'contenu': 'photo', 'tri': 'homonyme', 'courriel': 'x@example.com', 'autres': '',
          'ville': 'Lyon', 'pays': '', 'lieu': 'france', 'reponse_seule': '', 'cle': '', 'ref': '', 'libelle': 'request', 'lettre': '', 'note': '1', 'envoi': '1', 'reponse': '1', 'surveille': '1',
          'jeton': '', 'accord': '0', 'constat': '1', 'service': 'Boutique', 'pivot': 'pseudo', 'sorte': 'libre', 'fil': '1', 'etat': 'change', 'etape': 'service', 'faite': '0'}
ARGUMENTS: dict[str, Any] = {'ref': 'req-00000000', 'cle': 'inconnu', 'texte': 'constat', 'obstacle': 'autre', 'source': '', 'nom': 'Dominique Modele', 'courriel': 'dominique@example.com',
                             'autres': '', 'ville': 'Lyon', 'pays': '', 'lieu': 'france', 'cles': [], 'professionnels': False, 'retablir': False, 'url': 'https://forum.example.org/x',
                             'titre': 'x', 'contenus': ['photo'], 'constat': 1, 'choix': 'garder', 'motif': 'Un motif.', 'fil': 1}


def concret(chemin: str, valeurs: dict[str, str]) -> str:
    """Le chemin d'une route, ses paramètres remplis."""
    def valeur(m: re.Match[str]) -> str:
        if m[1] not in valeurs:
            raise AssertionError(f'paramètre d’adresse « {m[1]} » nouveau : donnez-lui une valeur dans Essai.habitant (soutien.py)')
        return str(valeurs[m[1]])
    return re.sub(r'\{(\w+)(?::\w+)?\}', valeur, chemin)


def arguments(outil: str, valeurs: dict[str, Any]) -> dict[str, Any]:
    """Des arguments bien formés pour un outil MCP, d'après son schéma."""
    proprietes = OUTILS[outil][1]
    manquants = set(proprietes) - set(valeurs)
    if manquants:
        raise AssertionError(f'outil « {outil} » : déclarez {sorted(manquants)} dans ARGUMENTS (soutien.py)')
    formes = {'integer': int, 'string': str}
    return {c: formes[f['type']](valeurs[c]) if f['type'] in formes else valeurs[c] for c, f in proprietes.items()}


@dataclass
class Habitant:
    """Une personne qui a de tout chez elle, avec les identifiants qu'un voisin essaierait de rejouer."""

    sujet: str
    n: 'Navigateur'
    agent: 'Agent'
    valeurs: dict[str, str]  # par nom de champ de formulaire ou de paramètre d'outil

    @property
    def secrets(self) -> tuple[str, ...]:
        """Ce qui ne doit apparaître chez personne d'autre."""
        return self.n.personne['name'].split()[0].lower(), self.n.personne['email'], MARQUES[self.sujet][0], PASSE


SIGLES = re.compile(r'\b(SMTP|IMAP|RGPD|MCP|CNIL)\b')


def visible(page: str) -> str:
    """Ce qui se lit sans rien déplier."""
    while (court := re.sub(r'<details(?:(?!<details).)*?</details>', '', page, flags=re.S)) != page:
        page = court
    return html.unescape(re.sub(r'<[^>]+>', ' ', page))


def champs(page: str, nom: str) -> list[str]:
    """Toutes les valeurs d'un champ caché ou coché dans les formulaires d'une page."""
    return [html.unescape(v) for v in re.findall(rf'name="{re.escape(nom)}" value="([^"]*)"', page)]


def champ(page: str, nom: str) -> str:
    trouves = champs(page, nom)
    if not trouves:
        raise AssertionError(f'aucun champ « {nom} » dans la page')
    return trouves[0]


def parametres(reponse: httpx.Response) -> dict[str, str]:
    """Les paramètres d'une redirection."""
    return {c: v[0] for c, v in parse_qs(urlsplit(reponse.headers['location']).query).items()}


class FauxEmetteur:
    """Un émetteur OIDC en mémoire. `personne` est la prochaine personne qui se connecte."""

    def __init__(self) -> None:
        self.personne: dict[str, Any] = {}
        self.codes: dict[str, dict[str, str]] = {}
        self.fausser: dict[str, Any] = {}
        self.client = httpx.Client(transport=httpx.MockTransport(self.repondre))

    def repondre(self, demande: httpx.Request) -> httpx.Response:
        chemin = demande.url.path
        if chemin == '/.well-known/openid-configuration':
            return httpx.Response(200, json={'issuer': EMETTEUR, 'authorization_endpoint': EMETTEUR + '/auth', 'token_endpoint': EMETTEUR + '/token', 'jwks_uri': EMETTEUR + '/jwks'})
        if chemin == '/jwks':
            cle = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(CLE_OIDC.public_key()))
            return httpx.Response(200, json={'keys': [{**cle, 'kid': 'essai', 'use': 'sig', 'alg': 'RS256'}]})
        if chemin == '/token':
            champs = {c: v[0] for c, v in parse_qs(demande.content.decode()).items()}
            attendu = self.codes.pop(champs['code'], None)
            defi = base64.urlsafe_b64encode(hashlib.sha256(champs['code_verifier'].encode()).digest()).rstrip(b'=').decode()
            if not attendu or attendu['defi'] != defi:
                return httpx.Response(400, json={'error': 'invalid_grant'})
            return httpx.Response(200, json={'id_token': self.signer({'aud': CLIENT, 'nonce': attendu['nonce'], **self.personne, **self.fausser})})
        return httpx.Response(404)

    def autoriser(self, adresse: str) -> str:
        """Joue le navigateur chez l'émetteur ; rend l'adresse de retour."""
        q = {c: v[0] for c, v in parse_qs(urlsplit(adresse).query).items()}
        code = 'code-' + str(len(self.codes)) + str(time.monotonic_ns())
        self.codes[code] = {'defi': q['code_challenge'], 'nonce': q['nonce']}
        return '/retour?code=' + code + '&state=' + q['state']

    def signer(self, infos: dict[str, Any], cle: Any = CLE_OIDC, alg: str = 'RS256') -> str:
        maintenant = int(time.time())
        return jwt.encode({'iss': EMETTEUR, 'iat': maintenant, 'exp': maintenant + 300, **infos}, cle, algorithm=alg, headers={'kid': 'essai'})


def certificat(dossier: Path) -> tuple[Path, Path]:
    cle = ec.generate_private_key(ec.SECP256R1())
    nom, maintenant = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'localhost')]), datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(nom).issuer_name(nom).public_key(cle.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(maintenant - datetime.timedelta(days=1)).not_valid_after(maintenant + datetime.timedelta(days=2))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName('localhost'), x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]), False)
            .add_extension(x509.BasicConstraints(ca=True, path_length=None), True).sign(cle, hashes.SHA256()))
    chemins = dossier / 'cert.pem', dossier / 'cle.pem'
    chemins[0].write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    chemins[1].write_bytes(cle.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return chemins


class FausseMessagerie:
    """Un fournisseur de messagerie : SMTP et IMAP en TLS sur localhost, une boîte par identifiant."""

    def __init__(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.ca, cle = certificat(Path(self.tmp.name))
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.load_cert_chain(self.ca, cle)
        self.recus: list[EmailMessage] = []  # ce qui a été accepté
        self.boites: dict[str, list[bytes]] = {}
        self.mode = ''  # '', 'gele' (accepte puis se tait), 'coupe' (accepte puis coupe), 'refus' (550 sur le destinataire), 'quota'
        self.accepte = threading.Event()
        self.serveurs = [self._servir(self._smtp, False), self._servir(self._imap, True)]
        self.port_smtp, self.port_imap = (s.server_address[1] for s in self.serveurs)

    def _servir(self, conversation: Any, direct: bool) -> socketserver.ThreadingTCPServer:
        tls = self.tls

        class Poignee(socketserver.BaseRequestHandler):
            def handle(self) -> None:
                try:
                    if direct:
                        with tls.wrap_socket(self.request, server_side=True) as prise, prise.makefile('rwb') as flux:
                            return conversation(flux)
                    with self.request.makefile('rwb') as flux:
                        flux.write(b'220 localhost\r\n')
                        flux.flush()
                        while not (ligne := flux.readline().upper()).startswith(b'STARTTLS'):
                            flux.write(b'250-localhost\r\n250 STARTTLS\r\n' if ligne.startswith(b'EHLO') else b'530 chiffrez d abord\r\n')
                            flux.flush()
                            if not ligne:
                                return
                        flux.write(b'220 allez\r\n')
                        flux.flush()
                    with tls.wrap_socket(self.request, server_side=True) as prise, prise.makefile('rwb') as flux:
                        conversation(flux)
                except (OSError, ValueError):
                    pass
        serveur = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Poignee)
        serveur.daemon_threads = True
        threading.Thread(target=serveur.serve_forever, daemon=True).start()
        return serveur

    def fermer(self) -> None:
        for serveur in self.serveurs:
            serveur.shutdown()
            serveur.server_close()
        self.tmp.cleanup()

    def _smtp(self, flux: Any) -> None:
        def dire(texte: str) -> None:
            flux.write(texte.encode() + b'\r\n')
            flux.flush()
        while ligne := flux.readline().decode().strip():
            ordre = ligne.split()[0].upper()
            if ordre == 'EHLO':
                dire('250-localhost\r\n250 AUTH PLAIN')
            elif ordre == 'AUTH':
                _, _, passe = base64.b64decode(ligne.split()[2]).split(b'\0')
                dire('235 bien' if passe.decode() == PASSE else '535 non')
            elif ordre == 'RCPT' and self.mode == 'refus':
                dire('550 5.1.1 no such user')
            elif ordre == 'MAIL' and self.mode == 'quota':
                dire('452 4.5.3 daily sending limit exceeded')
            elif ordre == 'DATA':
                dire('354 allez')
                corps = b''
                while (morceau := flux.readline()) not in (b'.\r\n', b''):
                    corps += morceau[1:] if morceau.startswith(b'..') else morceau
                self.recus.append(email.message_from_bytes(corps, policy=email.policy.default))  # type: ignore[arg-type]
                self.accepte.set()
                if self.mode == 'gele':
                    time.sleep(30)
                if self.mode in ('gele', 'coupe'):
                    return
                dire('250 pris')
            elif ordre == 'QUIT':
                return dire('221 au revoir')
            else:
                dire('250 bien')

    def _imap(self, flux: Any) -> None:
        def dire(texte: bytes) -> None:
            flux.write(texte + b'\r\n')
            flux.flush()
        qui = ''
        dire(b'* OK pret')
        while ligne := flux.readline():
            marque, ordre, *reste = ligne.decode().strip().split(' ', 2)
            ordre, suite = ordre.upper(), reste[0] if reste else ''
            boite = self.boites.get(qui, [])
            if ordre == 'CAPABILITY':
                dire(b'* CAPABILITY IMAP4rev1')
            elif ordre == 'LOGIN':
                nom, passe = (m.strip('"') for m in suite.split(' '))
                if passe != PASSE:
                    dire(marque.encode() + b' NO non')
                    continue
                qui = nom
            elif ordre in ('SELECT', 'EXAMINE'):
                dire(b'* %d EXISTS' % len(boite))
            elif ordre == 'SEARCH':
                dire(b'* SEARCH ' + b' '.join(str(n + 1).encode() for n in range(len(boite))))
            elif ordre == 'FETCH':
                for n in (int(x) for x in suite.split(' ')[0].split(',')):
                    brut = boite[n - 1]
                    if 'HEADER.FIELDS' in suite:
                        brut = brut.split(b'\r\n\r\n')[0] + b'\r\n\r\n'
                    quand = time.strftime('%d-%b-%Y %H:%M:%S +0000', time.gmtime())
                    dire(b'* %d FETCH (INTERNALDATE "%s" BODY[] {%d}' % (n, quand.encode(), len(brut)))
                    dire(brut + b')')
            elif ordre == 'LOGOUT':
                dire(b'* BYE')
                return dire(marque.encode() + b' OK fini')
            dire(marque.encode() + b' OK fait')

    def repondre(self, a: str, lettre: EmailMessage, texte: str, de: str = '', objet: str = '') -> None:
        """La réponse d'un courtier à une lettre reçue, déposée dans la boîte de la personne."""
        m = EmailMessage()
        m['From'], m['To'], m['Subject'] = de or lettre['To'], a, objet or 'Re: ' + str(lettre['Subject'])
        m['Message-ID'], m['In-Reply-To'] = '<reponse-' + str(time.monotonic_ns()) + '@example.com>', lettre['Message-ID']
        m['Date'] = email.utils.formatdate()
        m.set_content(texte)
        self.boites.setdefault(a, []).append(m.as_bytes(policy=email.policy.SMTP))


class Navigateur:
    """Une personne sur son téléphone : elle ne connaît que les pages, les formulaires et leurs jetons."""

    def __init__(self, service: Service, emetteur: FauxEmetteur, sujet: str, nom: str) -> None:
        self.web, self.emetteur = TestClient(service.public, base_url=URL, follow_redirects=False), emetteur
        self.personne = {'sub': sujet, 'name': nom, 'email': sujet + '@example.com', 'email_verified': True, 'groups': ['famille']}
        self.csrf = ''

    def entrer(self) -> httpx.Response:
        self.emetteur.personne = self.personne
        vers = self.web.get('/connexion')
        retour = self.web.get(self.emetteur.autoriser(vers.headers['location']))
        if retour.status_code == 303:
            self.csrf = re.search(r'name="csrf" value="([^"]+)"', self.lire('/plus')).group(1)  # type: ignore[union-attr]
        return retour

    def lire(self, chemin: str) -> str:
        return self.web.get(chemin).text

    def poster(self, chemin: str, champs: dict[str, Any] | None = None, **options: Any) -> httpx.Response:
        return self.web.post(chemin, data={'csrf': self.csrf, **(champs or {})}, **options)

    def faire(self, chemin: str, champs: dict[str, Any] | None = None) -> str:
        """Envoie le formulaire et rend la page d'arrivée, message compris."""
        reponse = self.poster(chemin, champs)
        return self.lire(reponse.headers['location']) if reponse.status_code == 303 else reponse.text

    def remplir_profil(self, **autres: str) -> str:
        return self.faire('/profil', {'nom': self.personne['name'], 'courriel': self.personne['email'], 'lieu': 'france', 'ville': 'Lyon', **autres})


class Agent:
    def __init__(self, service: Service, jeton: str) -> None:
        self.web, self.jeton = TestClient(service.public, base_url=URL), jeton

    def brut(self, methode: str, params: Any = None, **entetes: str) -> httpx.Response:
        return self.web.post('/mcp', json={'jsonrpc': '2.0', 'id': 1, 'method': methode, 'params': params or {}}, headers={'authorization': 'Bearer ' + self.jeton, **entetes})

    def appeler(self, outil: str, **args: Any) -> Any:
        resultat = self.brut('tools/call', {'name': outil, 'arguments': args}).json()['result']
        if resultat['isError']:
            raise AssertionError(resultat['structuredContent']['erreur'])
        return resultat['structuredContent']


class Client:
    """Un agent par OAuth : il s'inscrit, envoie la personne à la page d'accord, puis échange le code."""

    def __init__(self, essai: 'Essai', retour: str = RETOUR, nom: str = 'Claude') -> None:
        self.web, self.retour = TestClient(essai.service.public, base_url=URL, follow_redirects=False), retour
        self.inscription = self.web.post('/oauth/inscrire', json={'client_name': nom, 'redirect_uris': [retour]})
        self.id = self.inscription.json().get('client_id', '')
        self.verifieur = secrets.token_urlsafe(48)

    def demande(self, **autres: str) -> dict[str, str]:
        defi = base64.urlsafe_b64encode(hashlib.sha256(self.verifieur.encode()).digest()).rstrip(b'=').decode()
        champs_ = {'response_type': 'code', 'client_id': self.id, 'redirect_uri': self.retour, 'code_challenge': defi, 'code_challenge_method': 'S256',
                   'resource': RESSOURCE, 'state': 'etat-1', 'scope': NIVEAU_PLEIN, **autres}
        return {c: v for c, v in champs_.items() if v}

    def code(self, n: Navigateur, niveau: str = NIVEAU_PLEIN) -> str:
        return parametres(n.poster('/oauth/autoriser', {**self.demande(), 'niveau': niveau, 'choix': 'oui'}))['code']

    def echanger(self, code: str, **autres: str) -> httpx.Response:
        return self.web.post('/oauth/jeton', data={'grant_type': 'authorization_code', 'client_id': self.id, 'code': code, 'redirect_uri': self.retour,
                                                   'code_verifier': self.verifieur, 'resource': RESSOURCE, **autres})

    def renouveler(self, jeton: str) -> httpx.Response:
        return self.web.post('/oauth/jeton', data={'grant_type': 'refresh_token', 'client_id': self.id, 'refresh_token': jeton, 'resource': RESSOURCE})


class Essai(unittest.TestCase):
    """Un service neuf par test, dans un dossier temporaire."""

    env: dict[str, str] = {}

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.emetteur, self.messagerie = FauxEmetteur(), FausseMessagerie()
        self.addCleanup(self.messagerie.fermer)
        self.cle = Fernet.generate_key().decode()
        self.demarrer()

    def demarrer(self) -> None:
        """Démarre, ou redémarre sur le même volume."""
        self.config = charger({'FAMILLE_URL': URL, 'FAMILLE_CLE': self.cle, 'FAMILLE_DONNEES': self.tmp.name, 'OIDC_EMETTEUR': EMETTEUR, 'OIDC_CLIENT_ID': CLIENT, 'OIDC_CLIENT_SECRET': 'x',
                               'OIDC_GROUPES': 'famille', 'MESSAGERIE_PRIVEE': '1', 'MESSAGERIE_CA': str(self.messagerie.ca), 'PLANIFICATEUR': '0', **self.env})
        self.service = Service(self.config, Identite(self.config, self.emetteur.client))
        self.addCleanup(self.service.fond.arreter)

    def navigateur(self, sujet: str = 'camille', nom: str = 'Camille Exemple') -> Navigateur:
        n = Navigateur(self.service, self.emetteur, sujet, nom)
        self.assertEqual(n.entrer().status_code, 303)
        return n

    def relier(self, n: Navigateur, passe: str = PASSE) -> str:
        return n.faire('/messagerie', {'smtp_hote': 'localhost', 'smtp_port': str(self.messagerie.port_smtp), 'imap_hote': 'localhost', 'imap_port': str(self.messagerie.port_imap), 'mot_de_passe': passe})

    def personne(self, sujet: str = 'camille', nom: str = 'Camille Exemple', boite: bool = False, lettres: bool = False) -> Navigateur:
        """Une personne arrivée : profil rempli, et au besoin sa boîte reliée et ses lettres préparées (rien n'est parti)."""
        n = self.navigateur(sujet, nom)
        n.remplir_profil()
        if boite:
            self.relier(n)
        if lettres:
            n.faire('/preparer')
        return n

    def jeton(self, n: Navigateur, niveau: str = NIVEAU_PLEIN, nom: str = 'essai') -> str:
        trouve = re.search(r'fam_[\w-]+', n.faire('/agents', {'nom': nom, **({'niveau': niveau} if niveau else {})}))
        assert trouve, 'aucun jeton affiché'
        return trouve.group(0)

    def agent(self, n: Navigateur, niveau: str = NIVEAU_PLEIN, nom: str = 'essai') -> Agent:
        return Agent(self.service, self.jeton(n, niveau, nom))

    def actions(self, sujet: str = 'camille', genre: str = 'personne') -> Actions:
        return Actions(self.service.comptes, self.compte(sujet), genre, 'essai')  # type: ignore[arg-type]

    def confirmer(self, n: Navigateur, lettres: list[str]) -> str:
        return n.faire('/envois/confirmer', {'lettre': lettres, 'relu': '1'})

    def lancer(self, n: Navigateur, operation: str = 'envoi') -> None:
        n.faire('/lancer', {'operation': operation})
        self.attendre()

    def habitant(self, sujet: str = 'camille', nom: str = 'Camille Exemple') -> Habitant:
        """Profil, boîte, lettres préparées, une partie, une confirmée, une réponse lue, des notes, une surveillance, une page au radar, un fil, une étape du kit, deux agents."""
        n = self.personne(sujet, nom, boite=True, lettres=True)
        privee, commune = MARQUES[sujet]
        self.confirmer(n, self.lettres(n)[:1])
        self.lancer(n)
        envoyee = self.messagerie.recus[-1]
        self.messagerie.repondre(n.personne['email'], envoyee, 'Merci de nous transmettre une copie de votre pièce d’identité.')
        self.lancer(n, 'lecture')
        ref = self.actions(sujet).etat()['reponses'][0]['ref']
        cle = self.actions(sujet).demande(ref)['cle']
        for texte in (commune, privee):
            self.actions(sujet).noter_obstacle(cle, 'autre', 'Note ' + texte)
        note = str(self.actions(sujet).fiche_courtier(cle)['notes'][0]['id'])
        n.faire(f'/courtiers/{cle}/partager', {'note': note})
        lettre = self.lettres(n)[0]
        self.confirmer(n, [lettre])
        surveille = champ(n.faire('/radar/ajouter', {'genre': 'courriel', 'valeur': n.personne['email']}), 'surveille')
        n.faire('/radar/signaler', {'url': 'https://forum.example.org/' + privee, 'titre': 'Page ' + privee, 'contenu': 'photo'})
        n.faire('/pivots/ajouter', {'service': 'Forum ' + privee, 'pivot': 'pseudo', 'sorte': 'libre'})
        n.faire('/pivots/kit', {'etape': next(iter(KIT)), 'faite': '1'})
        agent = self.agent(n, nom='agent ' + privee)
        client = Client(self)
        client.echanger(client.code(n))
        page = n.lire('/agents')
        valeurs = {'ref': ref, 'cle': cle, 'note': note, 'lettre': lettre, 'libelle': 'request', 'surveille': surveille,
                   'constat': str(self.actions(sujet).radar()['constats'][0]['id']), 'jeton': champ(page, 'jeton'), 'accord': champ(page, 'accord'),
                   'reponse': '1', 'envoi': '1', 'fil': '1', 'courriel': n.personne['email']}
        return Habitant(sujet, n, agent, valeurs)

    def des_lettres(self, n: Navigateur, combien: int) -> list[str]:
        """Les premières lettres à confirmer ; le dit clairement si les listes livrées n'en donnent plus assez."""
        lettres = self.lettres(n)
        self.assertGreaterEqual(len(lettres), combien, f'ce test demande {combien} lettres à confirmer')
        return lettres[:combien]

    def courtier_par_mail(self, sujet: str = 'camille') -> str:
        """Un courtier de la sélection à qui le moteur écrit par e-mail."""
        cles = [c['cle'] for c in self.courtiers(sujet)]
        connus = json.loads((self.dossier(sujet) / 'moteur' / 'state.json').read_text())['brokers']
        return next(c for c in cles if connus[c].get('email'))

    def courtiers(self, sujet: str = 'camille') -> list[dict[str, Any]]:
        """La sélection conseillée à cette personne : les tests prennent leurs sociétés ici, sans en nommer aucune."""
        return self.actions(sujet).chercher()['courtiers']

    def photo(self, sujet: str) -> str:
        """Tout ce qui est à une personne : son dossier, l'état du moteur et ses lignes dans la base commune."""
        compte = self.compte(sujet).id
        with self.service.comptes.dossier(compte) as d:
            tables = [r['name'] for r in d.lignes("SELECT name FROM sqlite_master WHERE type = 'table'")]
            contenu = {t: d.lignes('SELECT * FROM ' + t) for t in tables}
        base = self.service.comptes.base
        for (table,) in base.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
            colonnes = [c['name'] for c in base.execute(f'PRAGMA table_info({table})')]
            if 'compte' in colonnes:
                # « utilise » et « vu » bougent à chaque passage : ils ne disent rien de ce qui est à la personne.
                contenu['service.' + table] = [{c: v for c, v in dict(ligne).items() if c not in ('utilise', 'vu')}
                                               for ligne in base.execute(f'SELECT * FROM {table} WHERE compte = ? ORDER BY rowid', (compte,))]
        etat = self.dossier(sujet) / 'moteur' / 'state.json'
        return json.dumps(contenu, sort_keys=True) + (etat.read_text() if etat.exists() else '')

    def compte(self, sujet: str) -> Any:
        return self.service.comptes.trouver(EMETTEUR, sujet)

    def dossier(self, sujet: str) -> Path:
        return self.service.comptes.dossier_de(self.compte(sujet).id)

    def attendre(self) -> None:
        """Attend la fin des opérations de fond."""
        fin = time.monotonic() + 60
        while self.service.fond._en_cours:
            self.assertLess(time.monotonic(), fin, 'une opération de fond ne finit pas')
            time.sleep(0.05)

    def lettres(self, n: Navigateur) -> list[str]:
        return champs(n.lire('/envois'), 'lettre')

    def vieillir(self, sujet: str, jours: int) -> None:
        """Fait comme si tout s'était passé `jours` plus tôt."""
        chemin, ecart = self.dossier(sujet) / 'moteur' / 'state.json', jours * 86400
        etat = json.loads(chemin.read_text())
        for d in etat['requests'].values():
            for champ in ('created', 'sent_at', 'due_at', 'reminded', 'last_reply_at'):
                if isinstance(d.get(champ), (int, float)) and d[champ] > 10**8:
                    d[champ] -= ecart
        chemin.write_text(json.dumps(etat))
        with self.service.comptes.dossier(self.compte(sujet).id) as d:
            d.base.execute('UPDATE envois SET debut = debut - ?, fin = fin - ?', (ecart, ecart))


def port_ferme() -> int:
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]
