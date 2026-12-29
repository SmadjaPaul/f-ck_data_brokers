"""La configuration vient des variables d'environnement, et d'elles seules."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, MultiFernet


# Les adresses de retour de claude.ai, du bureau et du mobile
CLAUDE = ('https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback')


class ConfigInvalide(Exception):
    pass


def retour_local(adresse: str) -> bool:
    """Une adresse de cet appareil (RFC 8252). Une forme stricte : elle finit dans un en-tête."""
    return len(adresse) <= 300 and re.fullmatch(r'http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?', adresse) is not None


def _liste(texte: str) -> frozenset[str]:
    return frozenset(m.strip().lower() for m in texte.split(',') if m.strip())


def _entier(env: Mapping[str, str], nom: str, defaut: int, bas: int, haut: int) -> int:
    try:
        valeur = int(env.get(nom) or defaut)
    except ValueError:
        raise ConfigInvalide(nom + ' doit être un nombre entier.') from None
    if not bas <= valeur <= haut:
        raise ConfigInvalide(f'{nom} doit être compris entre {bas} et {haut}.')
    return valeur


@dataclass(frozen=True, eq=False)
class Config:
    url: str
    donnees: Path
    coffre: MultiFernet = field(repr=False)
    oidc_emetteur: str
    oidc_client: str
    oidc_secret: str = field(repr=False)
    oidc_portees: str = 'openid email profile'
    oidc_groupes: frozenset[str] = frozenset()
    oidc_courriels: frozenset[str] = frozenset()
    oidc_ouvert: bool = False
    mcp_audience: str = ''  # vide : aucun jeton de l'émetteur OIDC n'ouvre le MCP
    mcp_retours: frozenset[str] = frozenset()
    plafond_max: int = 50
    messagerie_privee: bool = False
    ca_messagerie: str = ''
    smtp_service: Mapping[str, str] = field(default_factory=dict, repr=False)
    cle_hibp: str = field(default='', repr=False)
    alias_nom: str = ''  # le service d'alias proposé à qui a son adresse sur le domaine de la famille
    alias_url: str = ''
    planificateur: bool = True
    radar_demo: bool = False

    @property
    def securise(self) -> bool:
        return self.url.startswith('https://')

    @property
    def ressource(self) -> str:
        return self.url + '/mcp'

    @property
    def origine(self) -> str:
        morceaux = urlsplit(self.url)
        return f'{morceaux.scheme}://{morceaux.netloc}'


def charger(env: Mapping[str, str] | None = None) -> Config:
    env = os.environ if env is None else env
    manquantes = [n for n in ('FAMILLE_URL', 'FAMILLE_CLE', 'OIDC_EMETTEUR', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET') if not env.get(n)]
    if manquantes:
        raise ConfigInvalide('Variables manquantes : ' + ', '.join(manquantes))
    url = env['FAMILLE_URL'].rstrip('/')
    morceaux = urlsplit(url)
    local = morceaux.hostname in ('localhost', '127.0.0.1')
    if morceaux.path or not morceaux.hostname or not (morceaux.scheme == 'https' or morceaux.scheme == 'http' and local):
        raise ConfigInvalide('FAMILLE_URL doit être une adresse https sans chemin (http accepté pour localhost seulement).')
    try:  # la première clé chiffre, les suivantes relisent l'ancien : c'est ainsi qu'on change de clé
        coffre = MultiFernet([Fernet(cle.strip()) for cle in env['FAMILLE_CLE'].split(',') if cle.strip()])
    except ValueError:
        raise ConfigInvalide('FAMILLE_CLE doit contenir une ou plusieurs clés Fernet, séparées par des virgules.') from None
    emetteur = env['OIDC_EMETTEUR']
    if urlsplit(emetteur).scheme != 'https' and urlsplit(emetteur).hostname not in ('localhost', '127.0.0.1'):
        raise ConfigInvalide('OIDC_EMETTEUR doit être en https.')
    groupes, courriels, ouvert = _liste(env.get('OIDC_GROUPES', '')), _liste(env.get('OIDC_COURRIELS', '')), env.get('OIDC_OUVERT') == '1'
    if not (groupes or courriels or ouvert):
        raise ConfigInvalide('Dites qui peut entrer : OIDC_GROUPES ou OIDC_COURRIELS. OIDC_OUVERT=1 laisse entrer tous les comptes de l’émetteur.')
    audience = env.get('MCP_AUDIENCE', '')
    retours = frozenset(r.strip() for r in env.get('MCP_RETOURS', '').split(',') if r.strip())
    if not all(re.fullmatch(r'https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?', r) or retour_local(r) for r in retours):
        raise ConfigInvalide('MCP_RETOURS attend des adresses https complètes, séparées par des virgules.')
    if audience == env['OIDC_CLIENT_ID']:
        raise ConfigInvalide('MCP_AUDIENCE doit différer de OIDC_CLIENT_ID, sinon un jeton de connexion web ouvrirait le MCP.')
    smtp = {cle: env['SERVICE_SMTP_' + cle.upper()] for cle in ('hote', 'port', 'securite', 'utilisateur', 'mot_de_passe', 'expediteur') if env.get('SERVICE_SMTP_' + cle.upper())}
    if smtp and not {'hote', 'expediteur'} <= set(smtp):
        raise ConfigInvalide('SERVICE_SMTP_HOTE et SERVICE_SMTP_EXPEDITEUR vont ensemble.')
    alias_nom, alias_url = ' '.join(env.get('ALIAS_NOM', '').split()), env.get('ALIAS_URL', '').strip()
    if (alias_nom or alias_url) and not (0 < len(alias_nom) <= 40 and re.fullmatch(r'https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/?=&#%-]*)?', alias_url)):
        raise ConfigInvalide('ALIAS_NOM (40 caractères au plus) et ALIAS_URL (une adresse https) vont ensemble.')
    return Config(url=url, donnees=Path(env.get('FAMILLE_DONNEES') or '/data'), coffre=coffre, oidc_emetteur=emetteur,
                  oidc_client=env['OIDC_CLIENT_ID'], oidc_secret=env['OIDC_CLIENT_SECRET'], oidc_portees=env.get('OIDC_PORTEES') or 'openid email profile',
                  oidc_groupes=groupes, oidc_courriels=courriels, oidc_ouvert=ouvert, mcp_audience=audience, mcp_retours=retours,
                  plafond_max=_entier(env, 'PLAFOND_MAX', 50, 1, 500), messagerie_privee=env.get('MESSAGERIE_PRIVEE') == '1',
                  ca_messagerie=env.get('MESSAGERIE_CA', ''), smtp_service=smtp, cle_hibp=env.get('HIBP_CLE', ''), alias_nom=alias_nom, alias_url=alias_url,
                  planificateur=env.get('PLANIFICATEUR', '1') != '0', radar_demo=env.get('RADAR_DEMO') == '1')
