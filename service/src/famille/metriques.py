"""Compteurs Prometheus. Des étiquettes fixes et connues d'avance : jamais une personne, une adresse ni un courtier."""

from __future__ import annotations

import threading

AIDE = {
    'famille_requetes_total': ('counter', 'Requêtes HTTP par surface et classe de réponse.'),
    'famille_taches_total': ('counter', 'Tâches planifiées exécutées.'),
    'famille_mcp_appels_total': ('counter', 'Appels d’outils MCP.'),
    'famille_connexions_total': ('counter', 'Connexions web.'),
    'famille_oauth_total': ('counter', 'Étapes de liaison des agents par leur issue.'),
    'famille_limites_total': ('counter', 'Demandes refusées pour cause de débit.'),
    'famille_dernier_passage_timestamp_seconds': ('gauge', 'Fin du dernier tour du planificateur.'),
}


class Metriques:
    def __init__(self) -> None:
        self._verrou = threading.Lock()
        self._valeurs: dict[tuple[str, tuple[tuple[str, str], ...]], float] = {}

    def compter(self, nom: str, **etiquettes: str) -> None:
        cle = (nom, tuple(sorted(etiquettes.items())))
        with self._verrou:
            self._valeurs[cle] = self._valeurs.get(cle, 0) + 1

    def regler(self, nom: str, valeur: float) -> None:
        with self._verrou:
            self._valeurs[nom, ()] = valeur

    def texte(self) -> str:
        with self._verrou:
            valeurs = dict(self._valeurs)
        lignes = []
        for nom, (genre, aide) in AIDE.items():
            lignes += [f'# HELP {nom} {aide}', f'# TYPE {nom} {genre}']
            for (n, etiquettes), valeur in sorted(valeurs.items()):
                if n == nom:
                    marques = '{' + ','.join(f'{c}="{v}"' for c, v in etiquettes) + '}' if etiquettes else ''
                    lignes.append(f'{nom}{marques} {valeur:.0f}')
        return '\n'.join(lignes) + '\n'
