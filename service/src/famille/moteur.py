"""Lance le moteur pour une personne : un sous-processus par action, avec un environnement réduit à son dossier."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from .erreurs import Souci

LECTURES = frozenset({'courtier_du_site', 'fiche', 'vue', 'demande', 'plainte', 'recommande', 'tester_messagerie'})


class SouciMoteur(Souci):
    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


def appeler(dossier: Path, action: str, args: dict[str, Any] | None = None, messagerie: dict[str, Any] | None = None, delai: int = 120) -> Any:
    env = {'FDB_HOME': str(dossier / 'moteur'), 'HOME': str(dossier), 'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'TMPDIR': str(dossier), 'PYTHONDONTWRITEBYTECODE': '1'}
    if 'SSL_CERT_FILE' in os.environ:
        env['SSL_CERT_FILE'] = os.environ['SSL_CERT_FILE']
    ordre = json.dumps({'action': action, 'args': args or {}, 'messagerie': messagerie})
    try:
        fini = subprocess.run([sys.executable, '-I', '-m', 'famille.ouvrier'], input=ordre, env=env, cwd=dossier, capture_output=True, text=True, timeout=delai, check=False)
        reponse = json.loads(fini.stdout)
    except subprocess.TimeoutExpired:
        raise SouciMoteur('L’opération a pris trop de temps. Elle reprendra au prochain passage.', 'delai') from None
    except ValueError:  # le détail peut contenir des données personnelles : il ne va ni dans les journaux ni à l'écran
        raise SouciMoteur('Le moteur s’est arrêté avant la fin. Rien n’est renvoyé deux fois : réessayez.', 'arret') from None
    if not reponse['ok']:
        raise SouciMoteur(reponse['erreur'], reponse['code'])
    return reponse['resultat']
