"""Les tâches planifiées. L'heure de la prochaine exécution est dans le dossier de chaque personne : un arrêt ne perd rien,
et une tâche en retard passe une seule fois au redémarrage."""

from __future__ import annotations

import logging
import random
import threading
import time
from collections.abc import Callable

from .actions import Actions
from .comptes import Compte, Comptes
from .erreurs import Souci
from .metriques import Metriques
from .radar import service as radar

journal = logging.getLogger('famille.taches')
HEURE = 3600


def _envoyer(a: Actions) -> str:
    with a._dossier() as d:
        if d.reglage('messagerie') is None or d.reglage('pause', False):
            return 'rien à faire'
    a.envoyer()
    return 'fait'


def _lire(a: Actions) -> str:
    with a._dossier() as d:
        if d.reglage('messagerie') is None:
            return 'rien à faire'
    a.lire_boite()
    return 'fait'


def _relancer(a: Actions) -> str:
    if a.temoin() or not a._moteur('vue')['profil']:
        return 'rien à faire'
    a.relancer()
    return 'fait'


def _renouveler(a: Actions) -> str:
    """Les courtiers rachètent des fichiers. Six mois après un « c'est fait », une nouvelle demande est préparée ; elle attend la confirmation."""
    if a.temoin() or not a._moteur('vue')['envois_faits']:
        return 'rien à faire'
    return f"{len(a.preparer()['preparees'])} demande(s) préparée(s)"


def _radar(a: Actions) -> str:
    if a.temoin():
        return 'rien à faire'
    with a._verrou(), a._dossier() as d:
        bilan = radar.analyser(d, a.comptes.config, planifie=True)
    return 'une source n’a pas répondu' if bilan['echecs'] else 'fait'


# Lire avant de relancer, relancer avant d'envoyer : une réponse arrivée cette nuit évite une relance inutile.
TACHES: list[tuple[str, int, Callable[[Actions], str]]] = [
    ('lecture', 6 * HEURE, _lire), ('relances', 24 * HEURE, _relancer), ('envoi', HEURE, _envoyer), ('renouvellement', 30 * 24 * HEURE, _renouveler), ('radar', 24 * HEURE, _radar)]


class Planificateur:
    def __init__(self, comptes: Comptes, metriques: Metriques) -> None:
        self.comptes, self.metriques = comptes, metriques
        self._stop = threading.Event()
        self._fil: threading.Thread | None = None
        self.battement = time.monotonic()

    def passer(self, maintenant: float | None = None) -> None:
        """Un tour complet : chaque tâche due de chaque personne. L'échec de l'une n'arrête pas les autres."""
        maintenant = time.time() if maintenant is None else maintenant
        for compte in self.comptes.tous():
            if self._stop.is_set():
                return
            actions = Actions(self.comptes, Compte(compte, ''), 'tache')
            for nom, intervalle, faire in TACHES:
                self.battement = time.monotonic()
                with self.comptes.dossier(compte) as d:
                    ligne = d.une('SELECT prochaine FROM taches WHERE nom = ?', nom)
                if ligne and ligne['prochaine'] > maintenant:
                    continue
                try:
                    resultat, issue = faire(actions), 'succes'
                except Souci as souci:
                    resultat, issue = str(souci), 'echec'
                except Exception as souci:  # le type seul : le message peut contenir une adresse
                    resultat, issue = 'erreur interne', 'echec'
                    journal.error('tâche %s : %s', nom, type(souci).__name__)
                self.metriques.compter('famille_taches_total', tache=nom, issue=issue)
                if compte not in self.comptes.tous():  # la personne a supprimé son espace entre-temps
                    break
                with self.comptes.dossier(compte) as d:
                    d.base.execute('INSERT OR REPLACE INTO taches VALUES (?, ?, ?, ?)', (nom, int(maintenant) + intervalle + random.randint(0, intervalle // 10), int(maintenant), resultat[:200]))
        self.metriques.regler('famille_dernier_passage_timestamp_seconds', time.time())

    def _boucle(self) -> None:
        while not self._stop.wait(60):
            try:
                self.passer()
            except Exception as souci:
                journal.error('planificateur : %s', type(souci).__name__)
            self.battement = time.monotonic()

    def demarrer(self) -> None:
        self._fil = threading.Thread(target=self._boucle, name='planificateur', daemon=True)
        self._fil.start()

    def arreter(self) -> None:
        self._stop.set()
        if self._fil:
            self._fil.join(timeout=20)

    @property
    def vivant(self) -> bool:
        return self._fil is None or self._fil.is_alive()
