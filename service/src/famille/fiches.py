"""Comment s'y prendre avec chaque courtier : les fiches livrées (donnees/fiches.json) et les règles des notes apprises.

Les obstacles forment une liste fermée : une fiche ou une note ne peut pas inventer sa propre parade. Le texte libre d'une
note vient souvent d'un e-mail de courtier : il ne doit rien porter de personnel, et reste non fiable."""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from .courtiers import du_domaine, sanction
from .erreurs import Souci

FICHIER = Path(__file__).with_name('donnees') / 'fiches.json'
# clé : (nom court, parade). Les mots sont simples : les articles de loi sont à part, et la page les replie.
OBSTACLES = {
    'piece_identite': ('Pièce d’identité demandée', 'Elle ne se justifie qu’en cas de doute raisonnable sur qui vous êtes. Proposez une autre preuve et n’envoyez jamais une pièce complète.'),
    'formulaire_oblige': ('Formulaire imposé', 'Une demande par e-mail reste valable. Si le formulaire est court et sur leur site officiel, c’est souvent plus rapide.'),
    'lien_a_confirmer': ('Lien à confirmer', 'Ouvrez-le vous-même, après avoir vérifié que l’adresse est bien celle de la société.'),
    'compte_oblige': ('Compte à créer', 'En principe, un compte ne peut pas être exigé pour exercer vos droits. Redemandez par e-mail.'),
    'donnees_publiques': ('« Ces données sont publiques »', 'Une donnée publique reste une donnée personnelle. Opposez-vous en expliquant votre situation, et faites d’abord corriger la source, par exemple le registre.'),
    'pas_responsable': ('« Ce n’est pas nous »', 'Demandez-leur qui est le responsable de vos données, et comment le joindre.'),
    'identifiant_publicitaire': ('Ils ne connaîtraient qu’un cookie', 'La société dit ne vous connaître que par un identifiant publicitaire. Demandez lequel il lui faut et comment le trouver, et opposez-vous au suivi.'),
    'reapparition': ('Vos données reviennent', 'Demandez à être inscrit sur leur liste d’opposition, et d’où viennent les données.'),
    'silence': ('Pas de réponse', 'Ils ont en principe un mois. Relancez une fois, puis une plainte à la CNIL devient possible.'),
    'refus': ('Refus', 'Demandez le motif précis. L’opposition à la prospection s’applique sans condition. Vous pouvez saisir la CNIL.'),
    'hors_europe': ('Société hors d’Europe', 'Le droit européen peut s’appliquer si elle vous cible ou vous suit, mais le faire respecter est incertain. Faites aussi retirer les résultats des moteurs de recherche.'),
    'page_cachee': ('Page introuvable', 'Cherchez « vie privée » ou « données personnelles » en bas du site, ou écrivez à leur délégué à la protection des données.'),
    'paiement': ('On vous demande de payer', 'En principe, c’est gratuit. Ne payez pas : rappelez-le par écrit.'),
    'reponse_automatique': ('Réponse déjà vue comme automatique', 'C’est un signal, pas une preuve : un modèle de réponse suffit à l’expliquer. Demandez des preuves, puis faites une nouvelle demande d’accès.'),
    'autre': ('Autre difficulté', 'Gardez une trace écrite et demandez une réponse claire, avec ses raisons.'),
}
ARTICLES = {
    'piece_identite': 'RGPD, article 12, paragraphe 6.', 'formulaire_oblige': 'RGPD, article 12, paragraphes 2 et 3.', 'compte_oblige': 'RGPD, article 12, paragraphe 2.',
    'donnees_publiques': 'RGPD, articles 4 et 21.', 'pas_responsable': 'RGPD, articles 15 et 26.', 'identifiant_publicitaire': 'RGPD, articles 11 et 21.', 'reapparition': 'RGPD, articles 14, 15 et 21.',
    'silence': 'RGPD, articles 12, paragraphe 3, et 77.', 'refus': 'RGPD, articles 12, paragraphe 4, 21 et 77.', 'hors_europe': 'RGPD, article 3.', 'paiement': 'RGPD, article 12, paragraphe 5.',
    'reponse_automatique': 'RGPD, articles 12, paragraphe 3, et 15.'}
# Les genres de réponse du moteur qui disent déjà où ça coince.
DU_GENRE = {'wants_id': 'piece_identite', 'use_form': 'formulaire_oblige', 'click_link': 'lien_a_confirmer', 'refused': 'refus'}
GENRES_SOURCE = ('officiel', 'presse', 'guide', 'forum', 'autorite')
SITE = 'site-'
ETAPE_MAX, NOTE_MAX, NOTES_MAX, URL_MAX = 240, 300, 50, 300


def parade(obstacle: str) -> dict[str, str]:
    nom, texte = OBSTACLES[obstacle]
    return {'cle': obstacle, 'nom': nom, 'parade': texte, 'texte_de_loi': ARTICLES.get(obstacle, '')}


def https(url: Any) -> bool:
    if not isinstance(url, str) or len(url) > URL_MAX or any(c.isspace() or not c.isprintable() for c in url):
        return False
    try:
        morceaux = urlsplit(url)
    except ValueError:
        return False
    return morceaux.scheme == 'https' and bool(morceaux.hostname) and '@' not in unquote(url)


def defauts(fiche: Any) -> list[str]:
    """Pourquoi une fiche livrée ne peut pas être montrée. Vide quand elle est bonne."""
    if not isinstance(fiche, dict):
        return ['la fiche n’est pas un objet']
    domaines, demarche, obstacles, sources = (fiche.get(c) for c in ('domaines', 'demarche', 'obstacles', 'sources'))
    faux = []
    if not (isinstance(domaines, list) and domaines and all(isinstance(d, str) and re.fullmatch(r'[a-z0-9-]+(\.[a-z0-9-]+)+', d) for d in domaines)):
        faux.append('domaines')
    if not (isinstance(demarche, list) and all(isinstance(e, str) and 0 < len(e.strip()) <= ETAPE_MAX for e in demarche)):
        faux.append('démarche : des étapes de 240 caractères au plus')
    if not (isinstance(obstacles, list) and all(isinstance(o, str) and o in OBSTACLES for o in obstacles)):
        faux.append('obstacle inconnu')
    if not (isinstance(fiche.get('nom'), str) and fiche['nom'].strip()):
        faux.append('nom')
    if not isinstance(fiche.get('remarque', ''), str):
        faux.append('remarque')
    if not (isinstance(sources, list) and sources):
        faux.append('aucune source')
    else:
        for s in sources:
            if not (isinstance(s, dict) and https(s.get('url')) and s.get('genre') in GENRES_SOURCE and _jour(s.get('lu_le'))):
                faux.append('source : adresse https, genre connu et date AAAA-MM-JJ')
    if re.search(r'[^\s"]@[^\s"]', json.dumps(fiche, ensure_ascii=False)):
        faux.append('adresse e-mail')
    return faux


def _jour(texte: Any) -> bool:
    try:
        return isinstance(texte, str) and bool(re.fullmatch(r'\d{4}-\d\d-\d\d', texte)) and bool(date.fromisoformat(texte))
    except ValueError:
        return False


@lru_cache(maxsize=1)
def catalogue() -> dict[str, dict[str, Any]]:
    """Par domaine. Un fichier illisible ou une fiche mal faite ne casse rien : elle n'est pas montrée."""
    try:
        livrees = json.loads(FICHIER.read_text(encoding='utf-8'))['fiches']
        return {domaine: {**f, 'remarque': f.get('remarque', '')} for f in livrees if not defauts(f) for domaine in f['domaines']}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def sites(connus: Iterable[str] = ()) -> list[dict[str, str]]:
    """Les fiches de sites auxquels le moteur n'écrit pas : la personne suit la démarche elle-même."""
    deja = set(connus)
    return [{'cle': SITE + f['domaines'][0], 'nom': f['nom'], 'site': 'https://' + f['domaines'][0]}
            for f in {f['domaines'][0]: f for f in catalogue().values()}.values() if not deja & set(f['domaines'])]


def du_site(cle: str) -> dict[str, Any] | None:
    f = catalogue().get(cle.removeprefix(SITE)) if cle.startswith(SITE) else None
    return f and {'cle': cle, 'nom': f['nom'], 'site': 'https://' + f['domaines'][0], 'domaine': f['domaines'][0], 'sanction': sanction(f['domaines'][0]), 'vecu': []}


def fiche(hote: str) -> dict[str, Any] | None:
    return du_domaine(catalogue(), hote)


# Notes apprises

def _plat(texte: str) -> str:
    sans = ''.join(c for c in unicodedata.normalize('NFKD', texte) if not unicodedata.combining(c) and unicodedata.category(c) != 'Cf')
    return ' ' + ' '.join(re.findall(r'[^\W_]+', sans.casefold())) + ' '


def personnelles(profil: dict[str, Any], identite: dict[str, str], nom_compte: str) -> set[str]:
    """Ce qui désigne la personne : valeurs entières et mots de ses noms, d'au moins trois lettres."""
    noms = [str(profil.get('name') or ''), nom_compte, identite.get('prenom', ''), identite.get('nom', '')]
    valeurs = [*noms, *[m for n in noms for m in _plat(n).split()], str(profil.get('city') or '')]
    for adresse in (str(profil.get(c) or '') for c in ('email', 'email2')):
        for une in re.split(r'[,;\s]+', adresse):
            boite = une.split('@')[0]
            if not boite.isalpha():  # « contact » ne désigne personne ; « c.exemple » ou « camille84 », si
                valeurs.append(boite)
    return {p for p in map(_plat, valeurs) if len(p.replace(' ', '')) >= 3}


def verifier_note(obstacle: str, texte: str, source: str, personnel: Iterable[str]) -> tuple[str, str]:
    """Rend le texte et la source nettoyés, ou refuse en disant quoi enlever."""
    if obstacle not in OBSTACLES:
        raise Souci('Choisissez la difficulté dans la liste.')
    propre = ' '.join(''.join(c for c in unicodedata.normalize('NFKC', texte) if c.isprintable() or c.isspace()).split())
    source = source.strip()
    if not propre or len(propre) > NOTE_MAX:
        raise Souci(f'Écrivez ce qui a été constaté, en {NOTE_MAX} caractères au plus.')
    if source and not https(source):
        raise Souci('La source est une adresse de page qui commence par https://, sans adresse e-mail.')
    if '@' in propre:
        raise Souci('Retirez l’adresse e-mail : une note ne porte aucune donnée personnelle.')
    if len(re.findall(r'\d', propre)) > 6:
        raise Souci('Retirez le numéro : pas de téléphone, et pas plus de 6 chiffres en tout.')
    if re.search(r'(?i)\b(https?|ftp|mailto):|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}/', propre):
        raise Souci('Retirez le lien. Une page publique va dans le champ « source ».')
    if any(re.search(r'(?i)req[\W_]?[0-9a-f]{8}', t) for t in (propre, unquote(source))):
        raise Souci('Retirez la référence de votre demande (req-…).')
    for lu in (_plat(propre), _plat(unquote(source))):
        if any(valeur in lu for valeur in personnel):
            raise Souci('Retirez ce qui vous désigne : nom, prénom, ville ou adresse.')
    return propre, source


def meme_texte(a: str, b: str) -> bool:
    return _plat(a) == _plat(b)
