"""Les opérations longues (envoi, lecture de la boîte, radar) continuent après la réponse. Une seule de chaque par personne."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

from .actions import Actions
from .erreurs import Souci

journal = logging.getLogger('famille.fond')
OPERATIONS: dict[str, Callable[[Actions], object]] = {'envoi': Actions.envoyer, 'lecture': Actions.lire_boite, 'radar': Actions.analyser}


class Fond:
    def __init__(self) -> None:
        self._fils = ThreadPoolExecutor(4, thread_name_prefix='fond')
        self._en_cours: set[tuple[str, str]] = set()
        self._verrou = threading.Lock()

    def lancer(self, nom: str, actions: Actions) -> bool:
        cle = (actions.compte.id, nom)
        with self._verrou:
            if cle in self._en_cours:
                return False
            self._en_cours.add(cle)
        self._fils.submit(self._faire, cle, actions)
        return True

    def en_cours(self, compte: str) -> list[str]:
        with self._verrou:
            return sorted(nom for c, nom in self._en_cours if c == compte)

    def _faire(self, cle: tuple[str, str], actions: Actions) -> None:
        try:
            OPERATIONS[cle[1]](actions)
        except Souci as souci:
            actions.noter(cle[1] + ' interrompu', str(souci))
        except Exception as souci:  # le type seul : le message peut contenir une adresse
            journal.error('%s : %s', cle[1], type(souci).__name__)
        finally:
            with self._verrou:
                self._en_cours.discard(cle)

    def arreter(self) -> None:
        self._fils.shutdown(wait=False, cancel_futures=True)
