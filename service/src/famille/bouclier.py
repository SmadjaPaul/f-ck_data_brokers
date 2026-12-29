"""« Protéger la maison » : les gestes de prévention livrés (donnees/bouclier.json) et ce que la personne en a fait.

La liste est fermée : un agent ne peut que désigner un geste, avec un motif. Seule la personne le coche."""

from __future__ import annotations

import json
import re
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

from .dossier import Dossier
from .erreurs import Souci

FICHIER = Path(__file__).with_name('donnees') / 'bouclier.json'
NIVEAUX = {1: 'En 5 minutes', 2: 'Une petite soirée', 3: 'Bricoleurs'}
CHOIX = ('pose', 'ecarte', '')  # '' remet le geste à faire
MOTIF_MAX = 200


@lru_cache
def gestes() -> dict[str, dict[str, Any]]:
    return {g['cle']: g for g in json.loads(FICHIER.read_text(encoding='utf-8'))['gestes']}


def _lu(d: Dossier) -> dict[str, dict[str, Any]]:
    return d.reglage('bouclier', {})


def tableau(d: Dossier) -> dict[str, Any]:
    """Par niveau, le geste proposé (un conseil d'agent passe devant) puis les autres."""
    note = _lu(d)
    tous = [{'attention': '', **g, 'etat': note.get(cle, {}).get('etat', ''), 'conseil': note.get(cle, {}).get('conseil')} for cle, g in gestes().items()]
    niveaux = []
    for numero, nom in NIVEAUX.items():
        siens = [g for g in tous if g['niveau'] == numero]
        a_faire = sorted((g for g in siens if not g['etat']), key=lambda g: not g['conseil'])
        niveaux.append({'numero': numero, 'nom': nom, 'propose': next(iter(a_faire), None), 'autres': a_faire[1:] + [g for g in siens if g['etat']]})
    return {'niveaux': niveaux, 'poses': sum(g['etat'] == 'pose' for g in tous), 'total': sum(g['etat'] != 'ecarte' for g in tous)}


def _geste(cle: str) -> dict[str, Any]:
    if cle not in gestes():
        raise Souci('Ce geste n’existe pas.')
    return gestes()[cle]


def choisir(d: Dossier, cle: str, choix: str) -> str:
    titre = str(_geste(cle)['titre'])
    if choix not in CHOIX:
        raise Souci('Choix inconnu.')
    with d.ecriture():
        note = _lu(d)
        note[cle] = {'etat': choix}  # la personne a répondu : le conseil a fait son temps
        d.regler('bouclier', note)
    return titre


def conseiller(d: Dossier, cle: str, motif: str, agent: str) -> None:
    _geste(cle)
    motif = ' '.join(motif.split())
    if not motif or len(motif) > MOTIF_MAX or re.search(r'://|www\.|@', motif):  # affiché à la personne : ni lien ni adresse soufflés par un agent
        raise Souci(f'Le motif tient en une phrase de {MOTIF_MAX} caractères au plus, sans lien ni adresse.')
    with d.ecriture():
        note = _lu(d)
        if note.get(cle, {}).get('etat'):
            raise Souci('La personne a déjà répondu pour ce geste. N’insistez pas.')
        note[cle] = {'etat': '', 'conseil': {'motif': motif, 'agent': agent, 'quand': int(time.time())}}
        d.regler('bouclier', note)
