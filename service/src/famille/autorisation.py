"""Le serveur d'autorisation OAuth 2.1 des agents : clients publics, PKCE, accord dans le web, jetons hachés.

Ce que la spécification MCP 2025-11-25 demande, et rien de plus. Les documents de client désignés par une URL ne sont pas
lus : le serveur n'ouvre aucune adresse venue d'un inconnu."""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import math
import re
import secrets
import threading
import time
from collections.abc import Iterator
from typing import TYPE_CHECKING, Any
from urllib.parse import urlencode, urlsplit

from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response
from starlette.routing import Route

from .actions import Actions
from .comptes import JETON, NIVEAUX, PORTEES, Compte, Comptes, hacher
from .config import CLAUDE, Config, retour_local
from .erreurs import Souci

if TYPE_CHECKING:
    from .web import Contexte, Web

SCHEMA = '''
CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, nom TEXT NOT NULL, retours TEXT NOT NULL, cree INTEGER NOT NULL, utilise INTEGER);
CREATE TABLE IF NOT EXISTS accords (id TEXT PRIMARY KEY, compte TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE, client TEXT NOT NULL,
    nom TEXT NOT NULL, hote TEXT NOT NULL, portee TEXT NOT NULL, cree INTEGER NOT NULL, expire INTEGER NOT NULL, utilise INTEGER, actif INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS codes (empreinte TEXT PRIMARY KEY, accord TEXT NOT NULL REFERENCES accords(id) ON DELETE CASCADE, retour TEXT NOT NULL,
    defi TEXT NOT NULL, expire INTEGER NOT NULL, pris INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS acces (empreinte TEXT PRIMARY KEY, accord TEXT NOT NULL REFERENCES accords(id) ON DELETE CASCADE, genre TEXT NOT NULL,
    expire INTEGER NOT NULL, pris INTEGER NOT NULL DEFAULT 0);
'''
PREFIXE_ACCES, PREFIXE_RENOUVELLEMENT = 'mca_', 'mcr_'
DUREE_CODE, DUREE_ACCES, CLIENTS_MAX = 60, 3600, 200
DEFI, VERIFIEUR = r'[A-Za-z0-9_-]{43}', r'[A-Za-z0-9._~-]{43,128}'


class Limite:
    """Tant d'appels par minute et par clé, en mémoire : un redémarrage remet à zéro, sans conséquence."""

    def __init__(self) -> None:
        self._verrou = threading.Lock()
        self._fenetres: dict[str, tuple[float, int]] = {}

    def attente(self, cle: str, maximum: int) -> int:
        """0 si l'appel passe, sinon le nombre de secondes à attendre."""
        maintenant = time.monotonic()
        with self._verrou:
            if len(self._fenetres) > 10000:  # les clés inventées par un inconnu ne doivent pas remplir la mémoire
                self._fenetres = {c: f for c, f in self._fenetres.items() if maintenant - f[0] < 60}
            debut, nombre = self._fenetres.get(cle, (maintenant, 0))
            if maintenant - debut >= 60:
                debut, nombre = maintenant, 0
            self._fenetres[cle] = debut, nombre + 1
        return math.ceil(debut + 60 - maintenant) if nombre >= maximum else 0


def trop_vite(attente: int) -> Response:
    return JSONResponse({'error': 'temporarily_unavailable', 'error_description': 'Trop de demandes. Attendez un instant.'}, 429, {'retry-after': str(attente)})


class Registre:
    """Les agents reliés par OAuth, dans la base des comptes : supprimer un compte emporte accords, codes et jetons."""

    def __init__(self, comptes: Comptes) -> None:
        self.comptes = comptes
        comptes.base.executescript(SCHEMA)

    @property
    def base(self) -> Any:
        return self.comptes.base

    @contextlib.contextmanager
    def ecriture(self) -> Iterator[Any]:
        """Tout ou rien, et un seul à la fois : deux échanges du même code ne passent pas ensemble."""
        self.base.execute('BEGIN IMMEDIATE')
        try:
            yield self.base
        except BaseException:
            self.base.execute('ROLLBACK')
            raise
        self.base.execute('COMMIT')

    def inscrire(self, nom: str, retours: list[str]) -> str:
        identifiant, maintenant = secrets.token_urlsafe(24), int(time.time())
        with self.ecriture() as base:
            base.execute('DELETE FROM clients WHERE coalesce(utilise, cree) < ? AND id NOT IN (SELECT client FROM accords WHERE expire > ?)', (maintenant - JETON, maintenant))
            base.execute('DELETE FROM clients WHERE utilise IS NULL AND cree < ?', (maintenant - 86400,))
            # Plein : le plus ancien jamais accepté cède sa place, pour qu'un inconnu ne puisse pas fermer les inscriptions.
            base.execute('DELETE FROM clients WHERE id IN (SELECT id FROM clients ORDER BY utilise IS NOT NULL, coalesce(utilise, cree), rowid LIMIT max(0, (SELECT count(*) FROM clients) - ?))', (CLIENTS_MAX - 1,))
            base.execute('INSERT INTO clients (id, nom, retours, cree) VALUES (?, ?, ?, ?)', (identifiant, nom, json.dumps(retours), maintenant))
        return identifiant

    def client(self, identifiant: str) -> dict[str, Any] | None:
        ligne = self.base.execute('SELECT id, nom, retours FROM clients WHERE id = ?', (identifiant,)).fetchone()
        return {**dict(ligne), 'retours': json.loads(ligne['retours'])} if ligne else None

    def accorder(self, compte: Compte, client: dict[str, Any], retour: str, defi: str, portee: str) -> str:
        """L'accord de la personne, qui ne vaut rien tant que le code n'est pas échangé. Rend le code."""
        accord, code, maintenant = secrets.token_hex(8), secrets.token_urlsafe(32), int(time.time())
        with self.ecriture() as base:
            base.execute('DELETE FROM accords WHERE expire < ? OR actif = 0 AND cree < ?', (maintenant, maintenant - DUREE_CODE))
            base.execute('INSERT INTO accords (id, compte, client, nom, hote, portee, cree, expire) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                         (accord, compte.id, client['id'], client['nom'], urlsplit(retour).hostname, portee, maintenant, maintenant + JETON))
            base.execute('INSERT INTO codes (empreinte, accord, retour, defi, expire) VALUES (?, ?, ?, ?, ?)', (hacher(code), accord, retour, defi, maintenant + DUREE_CODE))
            base.execute('UPDATE clients SET utilise = ? WHERE id = ?', (maintenant, client['id']))
        return code

    def _emettre(self, accord: Any, maintenant: int) -> dict[str, Any]:
        acces, renouvellement = PREFIXE_ACCES + secrets.token_urlsafe(32), PREFIXE_RENOUVELLEMENT + secrets.token_urlsafe(32)
        fin = min(maintenant + DUREE_ACCES, accord['expire'])
        self.base.execute("DELETE FROM acces WHERE accord = ? AND genre = 'acces' AND expire < ?", (accord['id'], maintenant))
        for secret, genre, expire in ((acces, 'acces', fin), (renouvellement, 'renouvellement', accord['expire'])):
            self.base.execute('INSERT INTO acces (empreinte, accord, genre, expire) VALUES (?, ?, ?, ?)', (hacher(secret), accord['id'], genre, expire))
        return {'access_token': acces, 'token_type': 'Bearer', 'expires_in': fin - maintenant, 'refresh_token': renouvellement, 'scope': accord['portee']}

    def echanger(self, client: str, code: str, retour: str, verifieur: str) -> dict[str, Any] | None:
        maintenant = int(time.time())
        with self.ecriture() as base:
            ligne = base.execute('SELECT k.retour, k.defi, k.expire AS fin, k.pris, a.* FROM codes k JOIN accords a ON a.id = k.accord WHERE k.empreinte = ?', (hacher(code),)).fetchone()
            if not ligne or ligne['client'] != client:
                return None
            if ligne['pris']:  # rejoué : quelqu'un d'autre a ce code, tout ce qu'il a donné tombe
                base.execute('DELETE FROM accords WHERE id = ?', (ligne['id'],))
                return None
            base.execute('UPDATE codes SET pris = 1 WHERE empreinte = ?', (hacher(code),))  # un essai, réussi ou non
            defi = base64.urlsafe_b64encode(hashlib.sha256(verifieur.encode()).digest()).rstrip(b'=').decode()
            if ligne['fin'] < maintenant or ligne['retour'] != retour or not re.fullmatch(VERIFIEUR, verifieur) or not secrets.compare_digest(defi, ligne['defi']):
                return None
            base.execute('DELETE FROM accords WHERE compte = ? AND client = ? AND id != ?', (ligne['compte'], client, ligne['id']))
            base.execute('UPDATE accords SET actif = 1 WHERE id = ?', (ligne['id'],))
            return self._emettre(ligne, maintenant)

    def _du_jeton(self, secret: str, genre: str) -> Any:
        return self.base.execute('SELECT j.expire AS fin, j.pris, a.* FROM acces j JOIN accords a ON a.id = j.accord WHERE j.empreinte = ? AND j.genre = ?', (hacher(secret), genre)).fetchone()

    def renouveler(self, client: str, secret: str) -> dict[str, Any] | None:
        maintenant = int(time.time())
        with self.ecriture() as base:
            ligne = self._du_jeton(secret, 'renouvellement')
            if not ligne or ligne['client'] != client or ligne['fin'] < maintenant:
                return None
            if ligne['pris']:  # deux porteurs du même jeton : on ne sait pas lequel est le bon, les deux perdent
                base.execute('DELETE FROM accords WHERE id = ?', (ligne['id'],))
                return None
            base.execute('UPDATE acces SET pris = 1 WHERE empreinte = ?', (hacher(secret),))
            return self._emettre(ligne, maintenant)

    def revoquer(self, client: str, secret: str) -> None:
        ligne = self._du_jeton(secret, 'acces') or self._du_jeton(secret, 'renouvellement')
        if ligne and ligne['client'] == client:
            self.base.execute('DELETE FROM accords WHERE id = ?', (ligne['id'],))

    def porteur(self, secret: str) -> tuple[Compte, str, str] | None:
        """Le compte, le nom de l'agent et sa portée, pour un jeton d'accès valable."""
        maintenant = int(time.time())
        ligne = self.base.execute("SELECT c.id, c.nom, a.id AS accord, a.nom AS agent, a.portee FROM acces j JOIN accords a ON a.id = j.accord JOIN comptes c ON c.id = a.compte "
                                  "WHERE j.empreinte = ? AND j.genre = 'acces' AND j.expire > ? AND c.vu > ?", (hacher(secret), maintenant, maintenant - JETON)).fetchone()
        if not ligne:
            return None
        self.base.execute('UPDATE accords SET utilise = ? WHERE id = ?', (maintenant, ligne['accord']))
        return Compte(ligne['id'], ligne['nom']), ligne['agent'], ligne['portee']

    def accords(self, compte: Compte) -> list[dict[str, Any]]:
        return [dict(ligne) for ligne in self.base.execute('SELECT id, nom, hote, portee, cree, expire, utilise FROM accords WHERE compte = ? AND actif = 1 AND expire > ? ORDER BY cree',
                                                          (compte.id, int(time.time())))]

    def couper(self, compte: Compte, accord: str) -> None:
        self.base.execute('DELETE FROM accords WHERE id = ? AND compte = ?', (accord, compte.id))


def retour_permis(config: Config, retour: str) -> bool:
    return retour in CLAUDE or retour in config.mcp_retours or retour_local(retour)


def meme_retour(inscrit: str, demande: str) -> bool:
    """Au caractère près, sauf le port d'une adresse de cet appareil, que le programme choisit à chaque fois (RFC 8252)."""
    if retour_local(inscrit) and retour_local(demande):
        a, b = urlsplit(inscrit), urlsplit(demande)
        return (a.hostname, a.path, a.query) == (b.hostname, b.path, b.query)
    return inscrit == demande


class Autorisation:
    LIMITES = {'inscription': 10, 'jeton': 30, 'jetons': 300, 'revocation': 60, 'accord': 30}  # par minute

    def __init__(self, web: Web) -> None:
        self.web, self.config, self.comptes, self.metriques = web, web.config, web.comptes, web.metriques
        self.registre, self.limite = web.registre, Limite()

    def _freiner(self, point: str, cle: str = '') -> Response | None:
        attente = self.limite.attente(point + ':' + cle, self.LIMITES[point])
        if attente:
            self.metriques.compter('famille_limites_total', point=point)
        return trop_vite(attente) if attente else None

    def _compter(self, etape: str, issue: str) -> None:
        self.metriques.compter('famille_oauth_total', etape=etape, issue=issue)

    async def serveur(self, request: Request) -> Response:
        u = self.config.url
        return JSONResponse({'issuer': u, 'authorization_endpoint': u + '/oauth/autoriser', 'token_endpoint': u + '/oauth/jeton', 'registration_endpoint': u + '/oauth/inscrire',
                             'revocation_endpoint': u + '/oauth/revoquer', 'response_types_supported': ['code'], 'grant_types_supported': ['authorization_code', 'refresh_token'],
                             'code_challenge_methods_supported': ['S256'], 'token_endpoint_auth_methods_supported': ['none'], 'revocation_endpoint_auth_methods_supported': ['none'],
                             'scopes_supported': list(PORTEES), 'authorization_response_iss_parameter_supported': True})

    # Inscription (RFC 7591) : ouverte, mais elle ne donne rien sans l'accord d'une personne connectée
    async def inscrire(self, request: Request) -> Response:
        if frein := self._freiner('inscription'):
            return frein

        def refus(erreur: str, texte: str) -> Response:
            self._compter('inscription', 'refus')
            return JSONResponse({'error': erreur, 'error_description': texte}, 400)
        try:
            demande = await request.json()
        except (ValueError, RecursionError):
            demande = None
        if not isinstance(demande, dict):
            return refus('invalid_client_metadata', 'Corps JSON attendu.')
        retours = demande.get('redirect_uris')
        if not isinstance(retours, list) or not 1 <= len(retours) <= 5 or not all(isinstance(r, str) and retour_permis(self.config, r) for r in retours):
            return refus('invalid_redirect_uri', 'Adresse de retour non acceptée par ce service.')
        nom = demande.get('client_name')
        nom = ''.join(c for c in ' '.join(nom.split()) if c.isprintable())[:40] if isinstance(nom, str) else ''
        nom = nom or 'Agent sans nom'
        identifiant = await run_in_threadpool(self.registre.inscrire, nom, retours)
        self._compter('inscription', 'succes')
        return JSONResponse({'client_id': identifiant, 'client_id_issued_at': int(time.time()), 'client_name': nom, 'redirect_uris': retours, 'token_endpoint_auth_method': 'none',
                             'grant_types': ['authorization_code', 'refresh_token'], 'response_types': ['code']}, 201)

    # Accord
    def _retourner(self, retour: str, etat: str, **champs: str) -> Response:
        question = urlencode({**champs, **({'state': etat} if etat else {}), 'iss': self.config.url})
        return RedirectResponse(retour + ('&' if '?' in retour else '?') + question, 303)

    def _lire(self, q: Any) -> tuple[dict[str, Any] | None, Response | None]:
        """La demande vérifiée, ou la réponse de refus. Sans client connu et adresse inscrite, on ne redirige nulle part."""
        client = self.registre.client(str(q.get('client_id', '')))
        retour, etat = str(q.get('redirect_uri', '')), str(q.get('state', ''))
        if not client or not retour_permis(self.config, retour) or not any(meme_retour(r, retour) for r in client['retours']):
            self._compter('accord', 'refus')
            return None, self.web.rendre('souci.html', 400, texte='Cette demande de liaison n’est pas reconnue. Recommencez depuis votre agent : retirez le connecteur, puis ajoutez-le.')
        erreur = ('unsupported_response_type' if q.get('response_type') != 'code' else
                  'invalid_request' if q.get('code_challenge_method') != 'S256' or not re.fullmatch(DEFI, str(q.get('code_challenge', ''))) or len(etat) > 1000 else
                  'invalid_target' if q.get('resource') != self.config.ressource else '')
        if erreur:
            self._compter('accord', 'refus')
            return None, self._retourner(retour, etat[:1000], error=erreur)
        voulues = [p for p in PORTEES if p in str(q.get('scope', '')).split()]
        champs = {c: str(q.get(c, '')) for c in ('client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'resource', 'state', 'scope')}
        return {'client': client, 'retour': retour, 'etat': etat, 'champs': champs, 'preparer': not voulues or 'preparer' in voulues}, None

    def autoriser(self, request: Request) -> Response:
        demande, refus = self._lire(request.query_params)
        if not demande:
            return refus  # type: ignore[return-value]
        session = self.web._session(request)
        if not session:  # la suite est gardée sur le serveur, et ne peut désigner que cette page
            return self.web._connexion(request, suite='/oauth/autoriser?' + urlencode(demande['champs']))
        local = retour_local(demande['retour'])
        reponse = self.web.rendre('accord.html', personne=session, nom=demande['client']['nom'], hote=urlsplit(demande['retour']).hostname, local=local,
                                  claude=demande['retour'] in CLAUDE, champs=demande['champs'], preparer=demande['preparer'], niveaux=NIVEAUX)
        # « form-action » vaut aussi pour la redirection qui suit l'envoi : sans l'adresse de retour, le navigateur la bloque.
        morceaux = urlsplit(demande['retour'])
        vers = ' '.join('https://' + urlsplit(r).netloc for r in CLAUDE) if demande['retour'] in CLAUDE else morceaux.scheme + '://' + morceaux.netloc
        reponse.headers['content-security-policy'] = self.web.entetes['content-security-policy'].replace("form-action 'self'", "form-action 'self' " + vers)
        return reponse

    def accorder(self, c: Contexte) -> Response:
        compte = c.session.compte
        if frein := self._freiner('accord', compte.id):
            return frein
        demande, refus = self._lire(c.champs)
        if not demande:
            return refus  # type: ignore[return-value]
        if c.texte('choix') != 'oui':
            self._compter('accord', 'non')
            return self._retourner(demande['retour'], demande['etat'], error='access_denied')
        portee = 'lire preparer' if demande['preparer'] and c.texte('niveau') == 'lire preparer' else 'lire'
        code = self.registre.accorder(compte, demande['client'], demande['retour'], demande['champs']['code_challenge'], portee)
        Actions(self.comptes, compte, 'personne').noter('agent autorisé (' + NIVEAUX[portee].lower() + ')', demande['client']['nom'])
        self._compter('accord', 'oui')
        return self._retourner(demande['retour'], demande['etat'], code=code)

    # Jetons
    async def _formulaire(self, request: Request) -> dict[str, str]:
        try:
            async with request.form(max_files=0, max_fields=20) as champs:
                return {c: str(v) for c, v in champs.items()}
        except Exception:
            raise Souci('Formulaire illisible.') from None

    async def jeton(self, request: Request) -> Response:
        def refus(erreur: str) -> Response:
            self._compter('jeton', 'refus')
            return JSONResponse({'error': erreur}, 400)
        try:
            q = await self._formulaire(request)
        except Souci:
            return refus('invalid_request')
        client = q.get('client_id', '')[:64]
        if frein := self._freiner('jetons') or self._freiner('jeton', client):
            return frein
        if q.get('resource', self.config.ressource) != self.config.ressource:
            return refus('invalid_target')
        if not await run_in_threadpool(self.registre.client, client):
            return refus('invalid_client')
        if q.get('grant_type') == 'authorization_code':
            donne = await run_in_threadpool(self.registre.echanger, client, q.get('code', ''), q.get('redirect_uri', ''), q.get('code_verifier', ''))
        elif q.get('grant_type') == 'refresh_token':
            donne = await run_in_threadpool(self.registre.renouveler, client, q.get('refresh_token', ''))
        else:
            return refus('unsupported_grant_type')
        if not donne:
            return refus('invalid_grant')
        self._compter('jeton', 'succes')
        return JSONResponse(donne, headers={'pragma': 'no-cache'})

    async def revoquer(self, request: Request) -> Response:
        if frein := self._freiner('revocation'):
            return frein
        try:
            q = await self._formulaire(request)
        except Souci:
            return JSONResponse({'error': 'invalid_request'}, 400)
        await run_in_threadpool(self.registre.revoquer, q.get('client_id', ''), q.get('token', ''))
        return Response(status_code=200)  # même réponse pour un jeton inconnu (RFC 7009)

    def routes(self) -> list[Route]:
        return [Route('/.well-known/oauth-authorization-server', self.serveur), Route('/oauth/inscrire', self.inscrire, methods=['POST']), Route('/oauth/autoriser', self.autoriser),
                Route('/oauth/autoriser', self.web._action(self.accorder, '/agents'), methods=['POST']), Route('/oauth/jeton', self.jeton, methods=['POST']),
                Route('/oauth/revoquer', self.revoquer, methods=['POST'])]
