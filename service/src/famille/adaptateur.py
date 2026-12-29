"""Le seul endroit qui change le comportement du moteur, et seulement dans le sous-processus.

Rien n'est modifié sous src/fuck_data_brokers : installer() remplace quelques fonctions par leur nom. tests/test_moteur.py
échoue si une mise à jour de l'original renomme l'une d'elles ou change ses paramètres."""

from __future__ import annotations

import hashlib
import urllib.parse
from typing import Any

from fuck_data_brokers import addresses, errors, formcheck, laws, registry, replies, templates

from . import courtiers, lettres_fr, reponses_fr

# module, nom, paramètres attendus
CONTRAT: list[tuple[Any, str, list[str]]] = [
    (registry, 'fetch', ['url', 'known']),
    (registry, 'read_more', ['problems']),
    (registry, 'shipped', []),
    (formcheck, 'read_page', ['url', 'broker', 'vouched']),
    (formcheck, 'form_link', ['text', 'broker', 'profile', 'ref']),
    (formcheck, 'strangers_forms', ['text', 'broker']),
    (replies, 'classify', ['text', 'learned', 'automatic', 'letter', 'company']),
    (templates, 'first_letter', ['profile', 'broker', 'law', 'ref', 'everything']),
    (templates, 'reminder_letter', ['profile', 'broker', 'law', 'request']),
    (templates, 'answer_letter', ['profile', 'broker', 'law', 'request', 'kind']),
    (templates, 'partial_letter', ['profile', 'broker', 'request', 'kind', 'missing']),
    (templates, 'search_again_letter', ['profile', 'broker', 'request', 'given']),
    (templates, 'final_notice', ['profile', 'broker', 'law', 'request']),
    (templates, 'form_text', ['profile', 'law', 'ref', 'key']),
]

# Sociétés de la liste d'origine qui travaillent en français sans domaine en .fr.
FRANCOPHONES = frozenset('''assurland.com capency.com cleverbigdata.com habitatpresto.com idaia.group kaspr.io kompass.com livedata-solutions.com
mkdgroupe.com notebleue.com zecible.fr prismamedia.com tagadamedia.com thewave.digital webrivage.com weendeal.com'''.split())

_installe = False
TEMOIN = False  # posé par le sous-processus d'après le dossier de la personne


def francophone(courtier: dict[str, Any]) -> bool:
    if courtier.get('langue'):
        return courtier['langue'] == 'fr'
    domaines = [addresses.email_domain(courtier.get('email'))]
    domaines += [(urllib.parse.urlsplit(addresses.web_address(courtier.get(c)) or '').hostname or '') for c in ('website', 'rights_url')]
    return any(d.endswith('.fr') or any(d == f or d.endswith('.' + f) for f in FRANCOPHONES) for d in domaines if d)


def installer() -> None:
    global _installe
    if _installe:
        return
    _installe = True

    # Réseau : le service n'interroge ni registre ni page de courtier.
    def pas_de_registre(url: str, known: Any = None) -> Any:
        raise errors.Oops('liste livrée avec le service')
    registry.fetch = pas_de_registre

    def pas_de_page(url: str, broker: Any, vouched: str = '') -> str:
        raise errors.Oops('Le service n’ouvre aucune page de courtier.')
    formcheck.read_page = pas_de_page

    # Liste : les fiches européennes s'ajoutent à celles du moteur, avec les mêmes règles de doublons.
    lire_plus, livre = registry.read_more, registry.shipped
    registry.read_more = lambda problems=None: {**lire_plus(problems), **{cle: dict(fiche) for cle, fiche in courtiers.catalogue().items()}}
    registry.shipped = lambda: hashlib.sha256(livre().encode() + courtiers.FICHIER.read_bytes()).hexdigest()[:16]

    # Délai : un mois, compté large.
    for loi in laws.EU_LETTER:
        laws.DEADLINE_DAYS[loi] = 31

    # Réponses reçues : ni changement de destinataire, ni lien gardé.
    classer = replies.classify

    def classify(text: str, learned: Any = (), automatic: bool = False, *, letter: str = '', company: str = '') -> str:
        genre = classer(text, learned, automatic, letter=letter, company=company)
        if genre == 'unclear':
            genre = reponses_fr.lire(text)
            if genre == 'refused' and automatic:
                genre = 'received'
        return 'unclear' if genre == 'moved' else genre
    replies.classify = classify
    formcheck.form_link = lambda text, broker, profile, ref='': ''
    formcheck.strangers_forms = lambda text, broker: []

    # Lettres : en français pour une société francophone, quand le RGPD s'applique.
    origine = {nom: getattr(templates, nom) for nom in ('first_letter', 'reminder_letter', 'answer_letter', 'partial_letter', 'search_again_letter', 'final_notice', 'form_text')}

    def en_francais(profile: Any, broker: Any) -> bool:
        return laws.PLACES.get(profile.get('place'), ('', ''))[1] in laws.EU_LETTER and francophone(broker)

    def first_letter(profile: Any, broker: Any, law: str, ref: str, everything: Any = None) -> tuple[str, str]:
        if TEMOIN:
            return (lettres_fr.temoin if en_francais(profile, broker) else lettres_fr.temoin_en)(profile, broker, ref)
        if everything is None and en_francais(profile, broker):
            return lettres_fr.premiere(profile, broker, law, ref)
        return origine['first_letter'](profile, broker, law, ref, everything)

    def reminder_letter(profile: Any, broker: Any, law: str, request: Any) -> tuple[str, str]:
        return (lettres_fr.relance if en_francais(profile, broker) else origine['reminder_letter'])(profile, broker, law, request)

    def answer_letter(profile: Any, broker: Any, law: str, request: Any, kind: str) -> tuple[str, str]:
        return (lettres_fr.reponse if en_francais(profile, broker) else origine['answer_letter'])(profile, broker, law, request, kind)

    def partial_letter(profile: Any, broker: Any, request: Any, kind: str, missing: list[str]) -> tuple[str, str]:
        return (lettres_fr.partielle if en_francais(profile, broker) else origine['partial_letter'])(profile, broker, request, kind, missing)

    def search_again_letter(profile: Any, broker: Any, request: Any, given: list[str]) -> tuple[str, str]:
        return (lettres_fr.chercher_encore if en_francais(profile, broker) else origine['search_again_letter'])(profile, broker, request, given)

    def final_notice(profile: Any, broker: Any, law: str, request: Any) -> tuple[str, str]:
        return (lettres_fr.dernier_avis if en_francais(profile, broker) else origine['final_notice'])(profile, broker, law, request)

    fiches = registry.read_more()

    def form_text(profile: Any, law: str, ref: str, key: str = '') -> str:
        if TEMOIN:
            return lettres_fr.formulaire_temoin(profile, ref)
        if en_francais(profile, fiches.get(key, {})):
            return lettres_fr.formulaire(profile, law, ref, key)
        return origine['form_text'](profile, law, ref, key)

    for nom, remplace in (('first_letter', first_letter), ('reminder_letter', reminder_letter), ('answer_letter', answer_letter), ('partial_letter', partial_letter),
                          ('search_again_letter', search_again_letter), ('final_notice', final_notice), ('form_text', form_text)):
        setattr(templates, nom, remplace)
