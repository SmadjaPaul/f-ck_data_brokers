"""Les sources du radar. Chacune se branche ou se débranche sans toucher au reste : il suffit de respecter Source.

Règle d'entrée, détaillée dans docs/radar.md : gratuite, permise par ses conditions d'usage, utile en France."""

from __future__ import annotations

import re
import threading
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Protocol
from urllib.parse import quote

import httpx

from ..config import Config

AGENT = 'service-familial-donnees-personnelles'  # générique : ni nom, ni adresse
ELEVEE, MOYENNE, FAIBLE = 3, 2, 1
GARDER, EFFACER, DEMANDER = 'garder', 'effacer', 'demander'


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
    detail: str = ''  # ce qui aide à reconnaître un homonyme
    choix: str = ''  # garder, effacer ou demander : le conseil par défaut, sans agent


@dataclass(frozen=True)
class Cible:
    genre: str  # courriel, pseudo ou nom
    valeur: str
    prenom: str = ''
    nom: str = ''
    naissance: str = ''  # AAAA-MM, facultatif : écarte les homonymes


class Source(Protocol):
    nom: str
    genres: frozenset[str]
    envoie: str  # dit à la personne ce qui part, et vers qui, avant son accord
    credit: str

    def chercher(self, cible: Cible) -> list[Constat]: ...


# Catégories de données fuitées, en français, avec leur poids. Les deux annuaires de fuites emploient presque les mêmes mots.
CATEGORIES = {
    'passwords': ('mots de passe', ELEVEE), 'password hints': ('indices de mot de passe', ELEVEE), 'security questions and answers': ('questions secrètes', ELEVEE),
    'auth tokens': ('jetons de connexion', ELEVEE), 'credit cards': ('cartes bancaires', ELEVEE), 'credit card details': ('cartes bancaires', ELEVEE), 'partial credit card data': ('données partielles de carte', MOYENNE),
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
    if classes & {'credit cards', 'credit card details', 'bank account numbers', 'partial credit card data'}:
        dits.append('Surveillez vos relevés et prévenez votre banque au moindre débit inconnu.')
    if classes & {'government issued ids', 'passport numbers', 'social security numbers'}:
        dits.append('Méfiez-vous d’un crédit ou d’un compte ouvert à votre nom. En cas de doute, portez plainte.')
    if classes & {'phone numbers', 'physical addresses', 'dates of birth'}:
        dits.append('Attendez-vous à des appels ou messages qui connaissent vos informations. Ne rappelez pas, passez par le numéro officiel.')
    return dits or ['Attendez-vous à plus d’hameçonnage. N’ouvrez pas les liens reçus par e-mail, allez sur le site vous-même.']


def _fuite(cle: str, titre: str, classes: set[str], domaine: str, date: str, infecte: bool = False, douteuse: bool = False) -> Constat:
    gravite = ELEVEE if infecte else FAIBLE if douteuse else max((CATEGORIES.get(c, ('', FAIBLE))[1] for c in classes), default=FAIBLE)
    return Constat(cle=cle[:120], genre='fuite', titre=titre[:120], gravite=gravite, conseils=conseils_fuite(classes, infecte, domaine[:100]), date_fait=date[:10],
                   donnees=sorted({CATEGORIES.get(c, (c[:60], 0))[0] for c in classes}))


class Rythme:
    """Un appel à la fois, et jamais plus vite que ce que la source demande."""

    def __init__(self, pause: float) -> None:
        self.pause, self._dernier, self._verrou = pause, 0.0, threading.Lock()

    def attendre(self) -> None:
        with self._verrou:
            time.sleep(max(0.0, self._dernier + self.pause - time.monotonic()))
            self._dernier = time.monotonic()


def _json(http: httpx.Client, rythme: Rythme, url: str, vide: tuple[int, ...] = (), **options: Any) -> Any:
    """La réponse, None pour un statut qui veut dire « rien », et SourceIndisponible pour tout le reste."""
    rythme.attendre()
    try:
        reponse = http.get(url, **{**options, 'headers': {'user-agent': AGENT, **options.get('headers', {})}})
        if reponse.status_code in vide:
            return None
        reponse.raise_for_status()
        return reponse.json()
    except httpx.HTTPStatusError as souci:
        raise SourceIndisponible({401: 'clé refusée', 429: 'trop de demandes, réessai plus tard'}.get(souci.response.status_code, 'erreur ' + str(souci.response.status_code))) from None
    except (httpx.HTTPError, ValueError):
        raise SourceIndisponible('pas de réponse') from None


class XposedOrNot:
    """Fuites connues. API gratuite et sans clé pour un usage personnel : 2 appels par seconde, 25 par heure, 100 par jour.
    On appelle breach-analytics et non check-email : ce dernier répond 404 aussi bien pour « rien » que pour une panne."""

    nom = 'XposedOrNot'
    genres = frozenset({'courriel'})
    envoie = 'l’adresse e-mail complète, à XposedOrNot (Inde)'
    credit = 'Données de fuites : XposedOrNot, https://xposedornot.com'
    URL = 'https://api.xposedornot.com/v1/breach-analytics'

    def __init__(self, client: httpx.Client | None = None, pause: float = 2) -> None:
        self.http, self.rythme = client or httpx.Client(timeout=20), Rythme(pause)

    def chercher(self, cible: Cible) -> list[Constat]:
        lu = _json(self.http, self.rythme, self.URL, params={'email': cible.valeur})
        try:
            fuites = (lu['ExposedBreaches'] or {}).get('breaches_details', [])
            return [_fuite(str(f['breach']), str(f['breach']).replace('-', ' ') + ('' if f.get('verified') == 'Yes' else ' (fuite non vérifiée)'),
                           {c.strip().lower() for c in re.split('[;,]', str(f.get('xposed_data') or '')) if c.strip()}, str(f.get('domain') or ''), str(f.get('xposed_date') or ''),
                           douteuse=f.get('verified') != 'Yes') for f in fuites]
        except (KeyError, TypeError, AttributeError):
            raise SourceIndisponible('réponse inattendue') from None


class HaveIBeenPwned:
    """API v3 de Have I Been Pwned. Payante : active seulement si HIBP_CLE est donnée."""

    nom = 'Have I Been Pwned'
    genres = frozenset({'courriel'})
    envoie = 'l’adresse e-mail complète, à Have I Been Pwned (Australie)'
    credit = 'Données de fuites : Have I Been Pwned, https://haveibeenpwned.com'
    URL = 'https://haveibeenpwned.com/api/v3/breachedaccount/'

    def __init__(self, cle: str, client: httpx.Client | None = None, pause: float = 6.5) -> None:
        self.cle, self.http, self.rythme = cle, client or httpx.Client(timeout=20), Rythme(pause)  # la formule de base admet 10 demandes par minute

    def chercher(self, cible: Cible) -> list[Constat]:
        lu = _json(self.http, self.rythme, self.URL + quote(cible.valeur, safe=''), vide=(404,), params={'truncateResponse': 'false'}, headers={'hibp-api-key': self.cle})
        try:
            return [_fuite(str(f['Name']), str(f['Title']) + ('' if f.get('IsVerified', True) else ' (fuite non vérifiée)'), {str(c).lower() for c in f.get('DataClasses') or []}, str(f.get('Domain') or ''),
                           str(f.get('BreachDate') or ''), bool(f.get('IsStealerLog') or f.get('IsMalware')), bool(f.get('IsFabricated') or f.get('IsSpamList'))) for f in lu or []]
        except (KeyError, TypeError, AttributeError):
            raise SourceIndisponible('réponse inattendue') from None


def plat(texte: object) -> str:
    sans = unicodedata.normalize('NFD', str(texte or '').lower())
    return ' '.join(re.sub(r'[^a-z ]', ' ', ''.join(c for c in sans if not unicodedata.combining(c))).split())


class Entreprises:
    """Les mandats publics : dirigeants d'entreprise et élus, dans l'annuaire officiel des entreprises françaises.
    API ouverte de l'État, sans clé, 7 appels par seconde au plus."""

    nom = 'Annuaire des entreprises'
    genres = frozenset({'nom'})
    envoie = 'votre prénom, votre nom et, si vous l’indiquez, votre mois de naissance, à l’API Recherche d’entreprises de l’État français'
    credit = 'Mandats : API Recherche d’entreprises, data.gouv.fr'
    URL = 'https://recherche-entreprises.api.gouv.fr/search'
    PAGES = 4

    def __init__(self, client: httpx.Client | None = None, pause: float = 0.5) -> None:
        self.http, self.rythme = client or httpx.Client(timeout=20), Rythme(pause)

    def chercher(self, cible: Cible) -> list[Constat]:
        params = {'nom_personne': cible.nom, 'prenoms_personne': cible.prenom, 'per_page': '25'}
        if cible.naissance:
            params.update(date_naissance_personne_min=cible.naissance, date_naissance_personne_max=cible.naissance)
        trouves, total = [], 1
        for page in range(1, self.PAGES + 1):
            if page > total:
                break
            lu = _json(self.http, self.rythme, self.URL, params={**params, 'page': str(page)})
            try:
                total = int(lu['total_pages'])
                trouves += [c for e in lu['results'] for c in self._mandats(e, cible)]
            except (KeyError, TypeError, ValueError, AttributeError):
                raise SourceIndisponible('réponse inattendue') from None
        return trouves

    @staticmethod
    def _mandats(e: dict[str, Any], cible: Cible) -> list[Constat]:
        elus = ((e.get('complements') or {}).get('collectivite_territoriale') or {}).get('elus') or []
        for p in [*(e.get('dirigeants') or []), *elus]:
            # « EXEMPLE (MODELE) » : le registre met le nom d'usage entre parenthèses.
            noms = {plat(n) for n in re.split(r'[()]', str(p.get('nom') or ''))}
            if plat(cible.nom) not in noms or plat(cible.prenom).split()[:1] != plat(p.get('prenoms')).split()[:1]:
                continue
            siege, societe = e.get('siege') or {}, str(e.get('nom_complet') or 'une entreprise')[:100]
            naissance = str(p.get('date_de_naissance') or p.get('annee_de_naissance') or '')[:7]
            seule = str(e.get('nature_juridique') or '') == '1000'  # entreprise individuelle : l'adresse est souvent celle du domicile
            detail = ' · '.join(x for x in (f'né·e en {naissance}' if naissance else '', str(p.get('nationalite') or ''), str(siege.get('libelle_commune') or ''), 'fermée' if e.get('etat_administratif') == 'C' else '') if x)
            conseils = ['Ces informations viennent d’un registre légal : elles ne s’effacent pas sur simple demande.']
            if seule:
                conseils.append('Votre entreprise est individuelle : demandez à l’Insee la diffusion partielle, qui masque votre nom et votre adresse. https://www.insee.fr/fr/information/7456564')
            conseils.append('Les sites qui recopient le registre doivent, eux, répondre à votre opposition.')
            return [Constat(cle=str(e.get('siren') or societe), genre='presence', titre=f"{str(p.get('qualite') or p.get('fonction') or 'Mandat')[:80]} : {societe}", gravite=MOYENNE if seule else FAIBLE, conseils=conseils,
                            donnees=['nom', 'fonction', *(['mois de naissance'] if naissance else []), *(['adresse, peut-être votre domicile'] if seule else [])],
                            lien='https://annuaire-entreprises.data.gouv.fr/entreprise/' + quote(str(e.get('siren') or '')), detail=detail, choix=DEMANDER if seule else GARDER)]
        return []


class ComptesPublics:
    """Un compte public porte-t-il ce pseudo ? Uniquement des API publiques et documentées, jamais une page de connexion
    ni un formulaire « mot de passe oublié », qui peuvent prévenir le titulaire ou violer les conditions du site."""

    nom = 'Comptes publics'
    genres = frozenset({'pseudo'})
    envoie = 'le pseudo, à GitHub et Bluesky'
    credit = ''
    SITES = {
        'GitHub': ('https://api.github.com/users/{}', 'https://github.com/{}', (404,)),
        'Bluesky': ('https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle={}.bsky.social', 'https://bsky.app/profile/{}.bsky.social', (400,)),
    }

    def __init__(self, client: httpx.Client | None = None, pause: float = 1) -> None:
        self.http, self.rythme = client or httpx.Client(timeout=15), Rythme(pause)

    def chercher(self, cible: Cible) -> list[Constat]:
        trouves, pseudo = [], quote(cible.valeur, safe='')
        for site, (api, page, vide) in self.SITES.items():
            lu = _json(self.http, self.rythme, api.format(pseudo), vide=vide)
            if lu:
                trouves.append(Constat(cle=site, genre='presence', titre=f'Un compte « {cible.valeur} » sur {site}', gravite=FAIBLE, lien=page.format(pseudo), donnees=['pseudo'], detail=str(lu.get('name') or '')[:80] if site == 'GitHub' else '',
                                       conseils=['Vous l’utilisez encore : vérifiez que votre e-mail, votre ville et votre photo ne sont publics que si vous le voulez.',
                                                 'Vous ne l’utilisez plus : supprimez-le depuis ses réglages.'], choix=GARDER))
        return trouves


class Demonstration:
    """Des données inventées, pour essayer l'interface sans interroger personne."""

    nom = 'Démonstration'
    genres = frozenset({'courriel', 'pseudo', 'nom'})
    envoie = 'rien : ce sont des données inventées'
    credit = ''

    def chercher(self, cible: Cible) -> list[Constat]:
        if cible.genre == 'courriel':
            return [_fuite('BoutiqueExemple', 'Boutique Exemple', {'passwords', 'email addresses'}, 'boutique.example.com', '2025-03-14'),
                    _fuite('LettreExemple', 'Lettre Exemple', {'email addresses'}, '', '2023-11-02')]
        if cible.genre == 'pseudo':
            return [Constat('forum', 'presence', 'Un compte porte ce pseudo sur Forum Exemple', FAIBLE, ['Vous ne l’utilisez plus : supprimez-le depuis ses réglages.'], lien='https://forum.example.org/', choix=EFFACER)]
        return [Constat('111', 'presence', 'Gérant·e : Menuiserie Exemple', MOYENNE, ['Ces informations viennent d’un registre légal.'], donnees=['nom', 'fonction', 'mois de naissance'], detail='né·e en 1961-04 · Brest', choix=GARDER),
                Constat('222', 'presence', 'Entreprise individuelle : Atelier Exemple', MOYENNE, ['Demandez la diffusion partielle à l’Insee.'], donnees=['nom', 'adresse, peut-être votre domicile'], detail='né·e en 1988-09 · Lyon', choix=DEMANDER)]


def sources(config: Config) -> list[Source]:
    if config.radar_demo:
        return [Demonstration()]
    return [XposedOrNot(), *([HaveIBeenPwned(config.cle_hibp)] if config.cle_hibp else []), Entreprises(), ComptesPublics()]


def recherches(prenom: str, nom: str, ville: str = '') -> list[dict[str, str]]:
    """Des recherches prêtes, que la personne ouvre elle-même dans son navigateur. Le service n'interroge aucun moteur :
    leurs conditions l'interdisent, et l'API gratuite de Google s'arrête le 1er janvier 2027."""
    complet = f'"{prenom} {nom}"'
    google = 'https://www.google.com/search?q='
    lignes = [('Votre nom', google + quote(complet)), ('Votre nom et votre ville', google + quote(f'{complet} "{ville}"')) if ville else None, ('Votre nom dans l’autre sens', google + quote(f'"{nom} {prenom}"')),
              ('Vos images', 'https://www.google.com/search?tbm=isch&q=' + quote(complet)), ('Documents PDF qui vous citent', google + quote(complet + ' filetype:pdf')),
              ('Téléphone ou adresse', google + quote(complet + ' (téléphone OR adresse OR "né le")')), ('Réseaux sociaux', google + quote(complet + ' (site:linkedin.com OR site:facebook.com OR site:instagram.com)')),
              ('Un autre moteur : Bing', 'https://www.bing.com/search?q=' + quote(complet)), ('Un autre moteur : Qwant', 'https://www.qwant.com/?q=' + quote(complet))]
    return [{'nom': ligne[0], 'url': ligne[1]} for ligne in lignes if ligne]
