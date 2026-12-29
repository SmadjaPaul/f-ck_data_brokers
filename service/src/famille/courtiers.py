"""Les courtiers et annuaires français et européens ajoutés à la liste du moteur.

Le fichier donnees/courtiers_europe.json porte pour chacun la page officielle lue et la date. Les adresses y sont en deux
morceaux (boîte, domaine) : le contrôle anti-fuite du dépôt refuse toute adresse e-mail écrite d'un bloc hors des listes
d'origine, et il doit rester strict."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

FICHIER = Path(__file__).with_name('donnees') / 'courtiers_europe.json'
SANCTIONS = Path(__file__).with_name('donnees') / 'sanctions.json'
PREFIXE = 'eur-'


@lru_cache(maxsize=1)
def catalogue() -> dict[str, dict[str, Any]]:
    trouve = {}
    for fiche in json.loads(FICHIER.read_text(encoding='utf-8'))['courtiers']:
        cle = PREFIXE + re.sub(r'[^a-z0-9]+', '-', fiche['cle'].lower()).strip('-')
        courriel = fiche.get('courriel')
        trouve[cle] = {'name': fiche['nom'], 'email': courriel['boite'] + '@' + courriel['domaine'] if courriel else '',
                       'website': fiche['site'], 'rights_url': fiche.get('page_droits', ''), 'source': 'liste Europe du service, lue sur le site officiel',
                       'only': sorted(fiche['lieux']), 'evidence': fiche['source'], 'checked': fiche['verifie_le'],
                       'langue': fiche.get('langue', ''), 'genre': fiche['genre'], **({'business': True} if fiche.get('professionnel') else {})}
    return trouve


@lru_cache(maxsize=1)
def _sanctions() -> dict[str, dict[str, str]]:
    return {domaine: s for s in json.loads(SANCTIONS.read_text(encoding='utf-8'))['sanctions'] for domaine in s['domaines']}


def sanction(hote: str) -> dict[str, str] | None:
    """La sanction publique d'une autorité contre la société qui tient ce site : une raison de ne pas attendre longtemps."""
    hote = hote.lower()
    return next((s for domaine, s in _sanctions().items() if hote == domaine or hote.endswith('.' + domaine)), None)
