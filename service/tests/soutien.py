"""De faux services, tous locaux : émetteur OIDC, serveurs SMTP et IMAP en TLS. Aucun test ne sort de la machine."""

from __future__ import annotations

import base64
import datetime
import email
import email.policy
import hashlib
import ipaddress
import json
import re
import socket
import socketserver
import ssl
import tempfile
import threading
import time
import unittest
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

from famille.application import Service
from famille.config import charger
from famille.identite import Identite

URL = 'https://famille.example.org'
EMETTEUR = 'https://connexion.example.org'
CLIENT = 'service-familial'
PASSE = 'mot-de-passe-d-application'
CLE_OIDC = rsa.generate_private_key(public_exponent=65537, key_size=2048)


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
        import html
        return [html.unescape(v) for v in re.findall(r'name="lettre" value="([^"]+)"', n.lire('/envois'))]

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
