"""Connexion OIDC (code d'autorisation, PKCE) et vérification des jetons d'accès présentés au MCP."""

from __future__ import annotations

import base64
import hashlib
import secrets
import threading
import time
from typing import Any
from urllib.parse import quote, urlencode

import httpx
import jwt

from .config import Config
from .erreurs import Souci

ALGORITHMES = ('RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA')  # jamais « none » ni HMAC
REFUS = 'Connexion refusée. Recommencez, ou demandez l’accès à la personne qui gère le service.'


class Identite:
    def __init__(self, config: Config, client: httpx.Client | None = None) -> None:
        self.config = config
        self.http = client or httpx.Client(timeout=10, follow_redirects=False)
        self._verrou = threading.Lock()
        self._decouverte: dict[str, Any] = {}
        self._cles: dict[str, Any] = {}
        self._cles_lues = 0.0

    def decouverte(self) -> dict[str, Any]:
        with self._verrou:
            if not self._decouverte:
                trouve = self._json(self.config.oidc_emetteur.rstrip('/') + '/.well-known/openid-configuration')
                if trouve.get('issuer') != self.config.oidc_emetteur:
                    raise Souci('L’émetteur OIDC annonce un autre nom que OIDC_EMETTEUR.')
                self._decouverte = trouve
            return self._decouverte

    def _json(self, url: str) -> dict[str, Any]:
        try:
            reponse = self.http.get(url)
            reponse.raise_for_status()
            return reponse.json()
        except (httpx.HTTPError, ValueError):
            raise Souci('Le service de connexion ne répond pas. Réessayez dans un instant.') from None

    def _cle(self, kid: str | None) -> Any:
        """La clé qui a signé. Une clé inconnue relit la liste, au plus une fois par minute."""
        for relire in (False, True):
            with self._verrou:
                perime = time.monotonic() - self._cles_lues
                a_lire = not self._cles or perime > 3600 or relire and perime > 60
            if a_lire:
                liste = self._json(self.decouverte()['jwks_uri']).get('keys', [])
                with self._verrou:
                    self._cles, self._cles_lues = {c.get('kid'): c for c in liste if c.get('use', 'sig') == 'sig'}, time.monotonic()
            cle = self._cles.get(kid) or (next(iter(self._cles.values())) if kid is None and len(self._cles) == 1 else None)
            if cle:
                return jwt.PyJWK(cle)
        raise Souci(REFUS)

    def _verifier(self, jeton: str, audience: str) -> dict[str, Any]:
        try:
            entete = jwt.get_unverified_header(jeton)
            if entete.get('alg') not in ALGORITHMES:
                raise Souci(REFUS)
            return jwt.decode(jeton, self._cle(entete.get('kid')).key, algorithms=[entete['alg']], audience=audience, issuer=self.config.oidc_emetteur, leeway=30,
                              options={'require': ['exp', 'iat', 'iss', 'aud', 'sub']})
        except (jwt.PyJWTError, TypeError, ValueError):
            raise Souci(REFUS) from None

    def demarrer(self, retour: str) -> tuple[str, dict[str, str]]:
        """L'adresse de connexion, et ce qu'il faut garder sur le serveur jusqu'au retour."""
        garde = {'etat': secrets.token_urlsafe(32), 'nonce': secrets.token_urlsafe(32), 'verifieur': secrets.token_urlsafe(64)}
        defi = base64.urlsafe_b64encode(hashlib.sha256(garde['verifieur'].encode()).digest()).rstrip(b'=').decode()
        question = urlencode({'response_type': 'code', 'client_id': self.config.oidc_client, 'redirect_uri': retour, 'scope': self.config.oidc_portees,
                              'state': garde['etat'], 'nonce': garde['nonce'], 'code_challenge': defi, 'code_challenge_method': 'S256'})
        adresse = self.decouverte()['authorization_endpoint']
        return adresse + ('&' if '?' in adresse else '?') + question, garde

    def terminer(self, code: str, etat: str, garde: dict[str, str], retour: str) -> dict[str, Any]:
        if not code or not secrets.compare_digest(etat, garde['etat']):
            raise Souci(REFUS)
        try:
            infos_emetteur = self.decouverte()
            champs = {'grant_type': 'authorization_code', 'code': code, 'redirect_uri': retour, 'code_verifier': garde['verifieur']}
            if 'client_secret_basic' in infos_emetteur.get('token_endpoint_auth_methods_supported', ['client_secret_basic']):
                acces = httpx.BasicAuth(quote(self.config.oidc_client, safe=''), quote(self.config.oidc_secret, safe=''))
            else:
                acces = None
                champs.update(client_id=self.config.oidc_client, client_secret=self.config.oidc_secret)
            reponse = self.http.post(infos_emetteur['token_endpoint'], auth=acces, data=champs)
            reponse.raise_for_status()
            jeton = reponse.json()['id_token']
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise Souci(REFUS) from None
        infos = self._verifier(jeton, self.config.oidc_client)
        if not secrets.compare_digest(str(infos.get('nonce', '')), garde['nonce']) or infos.get('azp', self.config.oidc_client) != self.config.oidc_client:
            raise Souci(REFUS)
        self._autoriser(infos)
        return infos

    def _autoriser(self, infos: dict[str, Any]) -> None:
        groupes = infos.get('groups') or infos.get('roles') or []
        siens = {str(g).lower() for g in (groupes if isinstance(groupes, list) else [groupes])}
        courriel = str(infos.get('email', '')).lower() if infos.get('email_verified') is True else ''
        if not (self.config.oidc_ouvert or siens & self.config.oidc_groupes or courriel and courriel in self.config.oidc_courriels):
            raise Souci(REFUS)

    def porteur(self, jeton: str) -> str:
        """Le sujet d'un jeton d'accès destiné au MCP. Un jeton d'identité a une autre audience et ne passe pas."""
        return str(self._verifier(jeton, self.config.mcp_audience)['sub'])
