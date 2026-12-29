"""Les sources du radar. Chacune se branche ou se débranche sans toucher au reste : il suffit de respecter Source."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from typing import Any, Protocol
from urllib.parse import quote

import httpx

from ..config import Config

AGENT = 'service-familial-donnees-personnelles'  # générique : ni nom, ni adresse
ELEVEE, MOYENNE, FAIBLE = 3, 2, 1


class SourceIndisponible(Exception):
    """La source n'a pas répondu. Rien n'est conclu : ni « tout va bien », ni « a disparu »."""


@dataclass(frozen=True)
class Constat:
    cle: str
    genre: str  # fuite ou presence
    titre: str
    gravite: int
    conseils: list[str]
    date_fait: str = ''
    donnees: list[str] = field(default_factory=list)
    lien: str = ''


class Source(Protocol):
    nom: str
    genres: frozenset[str]
    envoie: str  # dit à la personne ce qui part, et vers qui, avant son accord

    def chercher(self, valeur: str) -> list[Constat]: ...


# Les catégories de Have I Been Pwned, en français, avec leur poids.
CATEGORIES = {
    'passwords': ('mots de passe', ELEVEE), 'password hints': ('indices de mot de passe', ELEVEE), 'security questions and answers': ('questions secrètes', ELEVEE),
    'auth tokens': ('jetons de connexion', ELEVEE), 'credit cards': ('cartes bancaires', ELEVEE), 'partial credit card data': ('données partielles de carte', MOYENNE),
    'bank account numbers': ('comptes bancaires', ELEVEE), 'government issued ids': ('pièces d’identité', ELEVEE), 'passport numbers': ('numéros de passeport', ELEVEE),
    'social security numbers': ('numéros de sécurité sociale', ELEVEE), 'personal health data': ('données de santé', ELEVEE), 'private messages': ('messages privés', ELEVEE),
    'physical addresses': ('adresses postales', MOYENNE), 'phone numbers': ('numéros de téléphone', MOYENNE), 'dates of birth': ('dates de naissance', MOYENNE),
    'geographic locations': ('lieux', MOYENNE), 'purchases': ('achats', MOYENNE), 'email addresses': ('adresses e-mail', FAIBLE), 'names': ('noms', FAIBLE),
    'usernames': ('pseudos', FAIBLE), 'ip addresses': ('adresses IP', FAIBLE), 'genders': ('genre', FAIBLE), 'employers': ('employeurs', FAIBLE), 'job titles': ('métiers', FAIBLE),
}


def conseils_fuite(classes: set[str], infecte: bool, domaine: str) -> list[str]:
    ici = ' sur ' + domaine if domaine else ' sur le service touché'
    dits = []
    if infecte:
        dits.append('Un logiciel espion a probablement tourné sur un de vos appareils. Analysez-le avant de changer vos mots de passe, sinon les nouveaux fuiteront aussi.')
    if classes & {'passwords', 'password hints', 'security questions and answers', 'auth tokens'}:
        dits += ['Changez le mot de passe' + ici + ', et partout où vous avez utilisé le même.', 'Activez la double authentification.']
    if classes & {'credit cards', 'bank account numbers', 'partial credit card data'}:
        dits.append('Surveillez vos relevés et prévenez votre banque au moindre débit inconnu.')
    if classes & {'government issued ids', 'passport numbers', 'social security numbers'}:
        dits.append('Méfiez-vous d’un crédit ou d’un compte ouvert à votre nom. En cas de doute, portez plainte.')
    if classes & {'phone numbers', 'physical addresses', 'dates of birth'}:
        dits.append('Attendez-vous à des appels ou messages qui connaissent vos informations. Ne rappelez pas, passez par le numéro officiel.')
    return dits or ['Attendez-vous à plus d’hameçonnage. N’ouvrez pas les liens reçus par e-mail, allez sur le site vous-même.']


class HaveIBeenPwned:
    """API v3 de Have I Been Pwned. Payante, une clé par service."""

    nom = 'Have I Been Pwned'
    genres = frozenset({'courriel'})
    envoie = 'l’adresse e-mail complète, à Have I Been Pwned (Australie)'
    URL = 'https://haveibeenpwned.com/api/v3/breachedaccount/'

    def __init__(self, cle: str, client: httpx.Client | None = None, pause: float = 6.5) -> None:
        self.cle, self.http, self.pause = cle, client or httpx.Client(timeout=20), pause  # la formule de base admet 10 demandes par minute
        self._dernier = 0.0

    def chercher(self, valeur: str) -> list[Constat]:
        time.sleep(max(0.0, self._dernier + self.pause - time.monotonic()))
        self._dernier = time.monotonic()
        try:
            reponse = self.http.get(self.URL + quote(valeur, safe=''), params={'truncateResponse': 'false'}, headers={'hibp-api-key': self.cle, 'user-agent': AGENT})
            if reponse.status_code == 404:
                return []
            reponse.raise_for_status()
            return [self._constat(f) for f in reponse.json()]
        except httpx.HTTPStatusError as souci:
            raise SourceIndisponible({401: 'clé refusée', 429: 'trop de demandes, réessai plus tard'}.get(souci.response.status_code, 'erreur ' + str(souci.response.status_code))) from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
            raise SourceIndisponible('réponse inattendue') from None

    @staticmethod
    def _constat(f: dict[str, Any]) -> Constat:
        classes = {str(c).lower() for c in f.get('DataClasses') or []}
        infecte = bool(f.get('IsStealerLog') or f.get('IsMalware'))
        gravite = ELEVEE if infecte else max((CATEGORIES.get(c, ('', FAIBLE))[1] for c in classes), default=FAIBLE)
        if f.get('IsFabricated') or f.get('IsSpamList'):
            gravite = FAIBLE
        domaine = str(f.get('Domain') or '')
        titre = str(f['Title'])[:120] + ('' if f.get('IsVerified', True) else ' (fuite non vérifiée)')
        return Constat(cle=str(f['Name'])[:120], genre='fuite', titre=titre, gravite=gravite, conseils=conseils_fuite(classes, infecte, domaine[:100]),
                       date_fait=str(f.get('BreachDate') or '')[:10], donnees=sorted(CATEGORIES.get(c, (c[:60], 0))[0] for c in classes))


class ComptesPublics:
    """Un compte public porte-t-il ce pseudo ? Uniquement des API publiques et documentées, jamais une page de connexion
    ni un formulaire « mot de passe oublié », qui peuvent prévenir le titulaire ou violer les conditions du site."""

    nom = 'Comptes publics'
    genres = frozenset({'pseudo'})
    envoie = 'le pseudo, à GitHub, GitLab, Hacker News et Bluesky'
    SITES = {
        'GitHub': ('https://api.github.com/users/{}', 'https://github.com/{}'),
        'GitLab': ('https://gitlab.com/api/v4/users?username={}', 'https://gitlab.com/{}'),
        'Hacker News': ('https://hacker-news.firebaseio.com/v0/user/{}.json', 'https://news.ycombinator.com/user?id={}'),
        'Bluesky': ('https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle={}.bsky.social', 'https://bsky.app/profile/{}.bsky.social'),
    }

    def __init__(self, client: httpx.Client | None = None) -> None:
        self.http = client or httpx.Client(timeout=15)

    def chercher(self, valeur: str) -> list[Constat]:
        trouves = []
        for site, (api, page) in self.SITES.items():
            try:
                reponse = self.http.get(api.format(quote(valeur, safe='')), headers={'user-agent': AGENT})
                if reponse.status_code in (400, 404):
                    continue
                reponse.raise_for_status()
                if not reponse.json():
                    continue
            except (httpx.HTTPError, ValueError):
                raise SourceIndisponible(site + ' n’a pas répondu') from None
            trouves.append(Constat(cle=site, genre='presence', titre=f'Un compte « {valeur} » existe sur {site}', gravite=FAIBLE, lien=page.format(quote(valeur, safe='')),
                                   conseils=['Ce compte peut appartenir à quelqu’un d’autre. S’il est à vous et ne sert plus, supprimez-le.',
                                             'S’il est à vous, vérifiez que votre e-mail, votre ville et votre photo ne sont publics que si vous le voulez.']))
        return trouves


class Demonstration:
    """Des données inventées, pour essayer l'interface sans interroger personne."""

    nom = 'Démonstration'
    genres = frozenset({'courriel', 'pseudo'})
    envoie = 'rien : ce sont des données inventées'

    def chercher(self, valeur: str) -> list[Constat]:
        if not re.search(r'@', valeur):
            return [Constat('forum-exemple', 'presence', 'Un compte porte ce pseudo sur Forum Exemple', FAIBLE, ['S’il est à vous et ne sert plus, supprimez-le.'], lien='https://forum.example.org/')]
        return [Constat('BoutiqueExemple', 'fuite', 'Boutique Exemple', ELEVEE, conseils_fuite({'passwords'}, False, 'boutique.example.com'), '2025-03-14', ['adresses e-mail', 'mots de passe']),
                Constat('LettreExemple', 'fuite', 'Lettre Exemple', FAIBLE, conseils_fuite(set(), False, ''), '2023-11-02', ['adresses e-mail'])]


def sources(config: Config) -> list[Source]:
    if config.radar_demo:
        return [Demonstration()]
    return [*([HaveIBeenPwned(config.cle_hibp)] if config.cle_hibp else []), ComptesPublics()]
