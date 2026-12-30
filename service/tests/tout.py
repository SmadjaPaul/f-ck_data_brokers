"""Lance tous les tests du service en parallèle : python tests/tout.py [mot]"""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ICI = Path(__file__).parent


def noms(suite: unittest.TestSuite) -> list[str]:
    return [n for t in suite for n in (noms(t) if isinstance(t, unittest.TestSuite) else [t.id()])]


def lancer(nom: str) -> tuple[str, int, str]:
    fini = subprocess.run([sys.executable, '-W', 'ignore', '-m', 'unittest', nom], cwd=ICI, capture_output=True, text=True, timeout=300)
    return nom, fini.returncode, fini.stderr


if __name__ == '__main__':
    sys.path.insert(0, str(ICI))
    a_faire = [n for n in noms(unittest.defaultTestLoader.discover(str(ICI))) if not sys.argv[1:] or sys.argv[1] in n]
    with ThreadPoolExecutor(int(os.environ.get('TESTS_PARALLELES') or min(8, (os.cpu_count() or 2) * 2))) as fils:
        rates = [(nom, texte) for nom, code, texte in fils.map(lancer, a_faire) if code]
    for nom, texte in rates:
        print('ÉCHEC', nom, texte[-3000:], sep='\n')
    print(f'{len(a_faire)} tests, {len(rates)} échec(s)')
    sys.exit(bool(rates) or not a_faire)
