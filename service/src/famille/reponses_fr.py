"""Lire une réponse en français. Des règles fixes, jamais un modèle : le texte reçu n'est pas fiable.

Prudence voulue : une réponse qui demande encore quelque chose n'est jamais lue comme une suppression, et ce qui n'est
pas reconnu reste « à lire » par la personne."""

from __future__ import annotations

import re

_FIN = r'[^.!?;\n]'
# Une promesse, une condition ou une négation ne vaut pas une suppression.
_PAS_FAIT = re.compile(r"\b(?:n['e] ?(?:ont|a|avons|est|sont)\b" + _FIN + r"{0,20}\b(?:pas|jamais|plus)\b|seront|sera\b|serons|allons|ferons|supprimerons|effacerons|si vos|si vous|lorsque|dès que|une fois|après (?:vérification|réception|validation)|sous réserve|en cours|sauf|hormis|à l['’]exception|excepté|en attente|partiellement)")
_DONNEES = r"(?:vos (?:données|informations|coordonnées)|votre (?:fiche|profil|adresse|compte|annonce|inscription)|les (?:données|informations) (?:vous concernant|personnelles)|l['’]ensemble (?:de vos|des) (?:données|informations|coordonnées)|toutes (?:vos|les) (?:données|informations))"

_REGLES: list[tuple[str, str]] = [
    ('bounced', r"(?:n['’]a (?:pas )?pu être (?:remis|distribué|délivré)|adresse (?:e-?mail |électronique )?(?:introuvable|inexistante|n['’]existe pas)|échec (?:de la )?(?:remise|distribution))"),
    ('wants_id', r"(?:pièce|carte|justificatif|document|preuve|titre)s? (?:(?:nationale?|officielle?) )?d['’]identité|passeport|justifi(?:er|ez|catif) (?:de )?votre identité"),
    ('click_link', r"(?:cliquez|cliquer) (?:sur|ici)" + _FIN + r"{0,80}(?:confirm|valid|vérifi)|(?:confirm|valid|vérifi)" + _FIN + r"{0,80}(?:cliquant|lien (?:suivant|ci-dessous))"),
    ('use_form', r"(?:utilis|rempli|complét|pass|soumet|adress|rend)" + _FIN + r"{0,80}\b(?:formulaire|portail|espace dédié)"),
    ('refused', r"(?:ne pouvons (?:pas )?|ne sommes pas en mesure de |refusons de )(?:pas )?(?:donner (?:une )?suite|accéder|satisfaire|traiter|supprimer|effacer|procéder)|demande (?:est|a été) (?:refusée|rejetée)|refus(?:ons)? (?:de )?votre demande"),
    ('wants_details', r"(?:merci de|veuillez|pourriez-vous|pouvez-vous|nous avons besoin)" + _FIN + r"{0,60}(?:précis|communiqu|indiqu|fourni|transmett|complément|informations? (?:supplémentaire|complémentaire))"),
]
_RIEN = re.compile(r"(?:ne (?:détenons|disposons|possédons|traitons|conservons|avons)|n['’]avons (?:trouvé|identifié|recensé|retrouvé)?)" + _FIN + r"{0,40}\baucune?s? (?:de vos )?(?:données?|informations?|fiches?|traces?|enregistrements?|coordonnées)|aucune (?:donnée|information|fiche|trace)" + _FIN + r"{0,30}(?:vous concernant|à votre nom|n['’]a été (?:trouvée|identifiée|retrouvée))|ne (?:figurez|apparaissez) (?:pas|dans aucun)")
_FAIT = re.compile(_DONNEES + _FIN + r"{0,60}\b(?:ont|a) (?:bien |été |toutes |tous |définitivement |donc ){0,4}(?:été )?(?:supprimée?s?|effacée?s?)|(?:avons|a) (?:bien |donc |définitivement |procédé à (?:la |l['’])){0,4}(?:supprimé|effacé|suppression|effacement)" + _FIN + r"{0,30}(?:vos|votre|vous concernant|de l['’]ensemble)")
_OPPOSE = re.compile(r"(?:opposition|désinscription|désabonnement)" + _FIN + r"{0,60}(?:prise en compte|enregistrée|effective)|(?:ajoutée?|inscrite?)" + _FIN + r"{0,40}liste (?:d['’]opposition|repoussoir)|ne (?:recevrez|serez) plus")
_RECU = re.compile(r"(?:avons (?:bien )?reçu|accusons (?:bonne )?réception|bien (?:reçu|enregistré|pris en compte)|accusé de réception|sera traitée|en cours de traitement|dans les meilleurs délais)")
_EXCEPTION = re.compile(r"\b(?:sauf|hormis|excepté|à l['’]exception|en dehors de|autres? que)\b")


def _phrases(texte: str) -> list[str]:
    return [p for p in re.split(r'[.!?;\n]+', texte) if p.strip()]


def lire(texte: str) -> str:
    """Le genre de réponse, dans les mots du moteur, ou « unclear »."""
    plat = re.sub(r'[ \t\xa0\u202f]+', ' ', str(texte)[:100000].lower().replace('’', "'"))
    # Les lignes citées sont les nôtres.
    plat = '\n'.join(ligne for ligne in plat.splitlines() if not ligne.lstrip().startswith('>'))
    un_bloc = re.sub(r'\s+', ' ', plat)
    # « Aucune pièce d'identité n'est nécessaire » ne demande rien.
    demandes = re.sub(r"(?:aucune?|sans|pas (?:besoin )?(?:de|d'))" + r"[^.!?;]{0,30}(?:pièce|justificatif|document|formulaire)[^.!?;]*", ' ', un_bloc)
    for genre, motif in _REGLES:
        if re.search(motif, demandes):
            return genre
    phrases = _phrases(un_bloc)
    if any(_RIEN.search(p) and not _EXCEPTION.search(p) for p in phrases) and not any(_FAIT.search(p) for p in phrases):
        return 'no_record'
    if any(_FAIT.search(p) for p in phrases) and not any(_PAS_FAIT.search(p) for p in phrases):
        return 'done'
    if any(_OPPOSE.search(p) and not re.search(r"\bsi\b|\bn'(?:a|est) pas\b", p) for p in phrases):
        return 'suppressed'
    return 'received' if _RECU.search(un_bloc) else 'unclear'
