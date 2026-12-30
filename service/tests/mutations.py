"""Les tests réagissent-ils quand le code casse ? python tests/mutations.py [--essentielles] [--nombre 60] [--graine 1] [--module web]

Le service est copié dans un dossier temporaire ; une mutation à la fois y est appliquée, puis les tests utiles tournent :
« vue » si l'un échoue, « ÉCHAPPÉE » sinon. Rien n'est modifié dans le dépôt. Les essentielles nomment leurs tests. Pour
les autres, un premier passage de toute la suite note quelles fonctions chaque test exécute : seuls ceux qui passent par le
code muté sont relancés, donc aucun test capable de voir la mutation n'est oublié. Sort en erreur si une mutation échappe
ou si son point d'application n'existe plus."""

from __future__ import annotations

import argparse
import ast
import os
import queue
import random
import re
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import time
import venv
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

DEPOT = Path(__file__).resolve().parents[2]
PAQUET = 'service/src/famille/'
SENSIBLES = ('actions', 'comptes', 'autorisation', 'dossier', 'adaptateur', 'identite', 'bouclier', 'pivots', 'mcp', 'web')
GARDES = ('reserve_a_la_personne', 'pas_pour_un_temoin')  # les décorateurs qui protègent : on les retire
CONTRAIRES: dict[type, type] = {ast.Eq: ast.NotEq, ast.NotEq: ast.Eq, ast.Lt: ast.GtE, ast.GtE: ast.Lt, ast.Gt: ast.LtE, ast.LtE: ast.Gt,
                                ast.In: ast.NotIn, ast.NotIn: ast.In, ast.Is: ast.IsNot, ast.IsNot: ast.Is, ast.And: ast.Or, ast.Or: ast.And}
DELAI = 900

# (protection, module, texte exact, remplacement, tests qui doivent la voir). Le texte doit s'y trouver une seule fois.
ESSENTIELLES: list[tuple[str, str, str, str, tuple[str, ...]]] = [
    ('garde réservée à la personne', 'actions', "if self.genre != 'personne':\n            raise Interdit('Cette action", "if False:\n            raise Interdit('Cette action",
     ('test_catalogues.Niveaux.test_toute_action_reservee_refuse_agent_et_tache',)),
    ('jeton d’agent : filtre par compte', 'comptes', "DELETE FROM jetons WHERE id = ? AND compte = ?", "DELETE FROM jetons WHERE id = ? AND ? IS NOT NULL",
     ('test_isolation.Voisins.test_aucune_action_web_n_atteint_l_autre',)),
    ('accord OAuth : filtre par compte', 'autorisation', "DELETE FROM accords WHERE id = ? AND compte = ?", "DELETE FROM accords WHERE id = ? AND ? IS NOT NULL",
     ('test_isolation.Voisins.test_aucune_action_web_n_atteint_l_autre',)),
    ('note partagée : filtre par compte', 'comptes', "DELETE FROM notes_partagees WHERE compte = ? AND note = ?", "DELETE FROM notes_partagees WHERE ? IS NOT NULL AND note = ?",
     ('test_isolation.Voisins.test_aucune_action_web_n_atteint_l_autre',)),
    ('plafond quotidien', 'dossier', "if self.envoyes_24h() >= plafond:", "if False:", ('test_envoi.Envoi.test_plafond_au_moment_de_l_envoi',)),
    ('empreinte de la confirmation', 'dossier', "libelle = ? AND empreinte = ?", "libelle = ? AND ? IS NOT NULL",
     ('test_envoi.Envoi.test_une_lettre_changee_apres_confirmation_ne_part_pas',)),
    ('destinataire dans l’empreinte', 'dossier', "[expediteur, destinataire, objet, corps]", "[expediteur, objet, corps]", ('test_envoi.Envoi.test_un_destinataire_change_annule_la_confirmation',)),
    ('destinataire changé par une réponse', 'adaptateur', "return 'unclear' if genre == 'moved' else genre", "return genre",
     ('test_moteur.Adaptateur.test_une_reponse_ne_change_jamais_le_destinataire',)),
    ('serveur de messagerie privé', 'actions', "not adresses_publiques(hote, port)", "False", ('test_envoi.ServeursPublics',)),
    ('PKCE', 'autorisation', "not secrets.compare_digest(defi, ligne['defi'])", "False", ('test_autorisation.Autorisations.test_demandes_mal_formees',)),
    ('code rejoué', 'autorisation', "if ligne['pris']:  # rejoué", "if False:  # rejoué", ('test_autorisation.Autorisations.test_code_rejoue',)),
    ('niveau de l’agent', 'mcp', "if not permis(params['name'], portee):", "if False:", ('test_catalogues.Niveaux.test_regarder_refuse_tout_outil_de_preparation',)),
    ('anti-CSRF', 'web', "if not secrets.compare_digest(str(champs.get('csrf', '')).encode(), session.csrf.encode()):", "if False:",
     ('test_catalogues.Routes.test_tout_envoi_exige_session_jeton_et_origine',)),
    ('origine des formulaires', 'web', "if request.headers.get('origin', self.config.origine) != self.config.origine:", "if False:",
     ('test_catalogues.Routes.test_tout_envoi_exige_session_jeton_et_origine',)),
    ('espace témoin', 'actions', "if self.temoin():\n            raise Interdit('Espace témoin", "if False:\n            raise Interdit('Espace témoin",
     ('test_temoin.Temoin.test_chaque_action_est_classee_pour_un_temoin',)),
]

# Mutations sans effet observable : (module, genre, ligne de code sans ses marges) -> pourquoi.
EQUIVALENTES: dict[tuple[str, str, str], str] = {}

# Chargé par chaque processus de la copie pendant le premier passage, sous-processus du moteur compris.
MOUCHARD = '''import atexit, os, sys
vus = set()
def depart(code, position):
    if '/service/src/famille/' in code.co_filename:
        vus.add(code.co_filename.rsplit('/famille/', 1)[1] + ':' + str(code.co_firstlineno))
    return sys.monitoring.DISABLE
def ecrire():
    with open(os.path.join(TRACES, str(os.getpid()) + '_' + str(os.getppid())), 'w') as f:
        f.write('\\\\n'.join(vus))
sys.monitoring.use_tool_id(3, 'mouchard')
sys.monitoring.register_callback(3, sys.monitoring.events.PY_START, depart)
sys.monitoring.set_events(3, sys.monitoring.events.PY_START)
atexit.register(ecrire)
'''


@dataclass
class Mutation:
    module: str
    genre: str
    ligne: int
    avant: bytes  # le fichier muté, entier
    code: str  # la ligne d'origine
    fonction: int = 0  # première ligne de la fonction qui l'entoure ; 0 : exécutée à l'import

    def __str__(self) -> str:
        return f'{self.module}.py:{self.ligne} {self.genre} : {self.code[:90]}'


class Copie:
    """Le service recopié, et un Python à lui : le moteur tourne avec « -I », qui ignore PYTHONPATH."""

    def __init__(self, racine: Path) -> None:
        self.racine = racine
        for partie in ('service', 'src'):
            shutil.copytree(DEPOT / partie, racine / partie, ignore=shutil.ignore_patterns('__pycache__', '*.egg-info'))
        venv.create(racine / 'env', symlinks=os.name != 'nt')
        self.python = str(racine / 'env' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python'))
        self.paquets = next((racine / 'env').glob('[Ll]ib/**/site-packages'))
        # La copie passe avant le service installé ; les .pth du Python appelant ne sont pas relus.
        (self.paquets / 'copie.pth').write_text('\n'.join([str(racine / 'service' / 'src'), str(racine / 'src'), sysconfig.get_paths()['purelib'], 'import sys; sys.dont_write_bytecode = True']) + '\n')
        lu = subprocess.run([self.python, '-I', '-c', 'import famille; print(famille.__file__)'], capture_output=True, text=True, check=True).stdout
        if not lu.startswith(str(racine)):
            raise SystemExit('La copie n’est pas celle qui est importée : ' + lu)

    def lancer(self, tests: list[str]) -> subprocess.Popen[str]:
        return subprocess.Popen([self.python, '-W', 'ignore', '-m', 'unittest', '-f', *tests], cwd=self.racine / 'service' / 'tests', stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)

    def essayer(self, tests: list[str]) -> str:
        """'' si tout passe, sinon le premier test qui échoue."""
        processus = self.lancer(tests)
        try:
            _, erreurs = processus.communicate(timeout=DELAI)
        except subprocess.TimeoutExpired:
            processus.kill()
            processus.communicate()
            return 'délai dépassé'
        if not processus.returncode:
            return ''
        trouve = re.search(r'^(?:ERROR|FAIL): (\S+) \(([^)]*)\)', erreurs, re.M)
        return trouve[2] if trouve else erreurs.strip().splitlines()[-1][:120]

    def fichier(self, module: str) -> Path:
        return self.racine / PAQUET / (module + '.py')


def positions(source: bytes) -> list[int]:
    debuts = [0]
    for ligne in source.splitlines(keepends=True):
        debuts.append(debuts[-1] + len(ligne))
    return debuts


def generiques(module: str) -> list[Mutation]:
    source = (DEPOT / PAQUET / (module + '.py')).read_bytes()
    debuts, lignes = positions(source), source.decode().splitlines()
    arbre = ast.parse(source)
    fonctions = [n for n in ast.walk(arbre) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda))]
    trouvees: list[Mutation] = []

    def ajouter(genre: str, noeud: ast.expr | ast.stmt, texte: str) -> None:
        debut, fin = debuts[noeud.lineno - 1] + noeud.col_offset, debuts[noeud.end_lineno - 1] + noeud.end_col_offset  # type: ignore[operator]
        entourent = [f for f in fonctions if f.lineno <= noeud.lineno <= (f.end_lineno or 0)]
        dedans = min(entourent, key=lambda f: (f.end_lineno or 0) - f.lineno, default=None)
        premiere = min([dedans.lineno, *[d.lineno for d in getattr(dedans, 'decorator_list', [])]]) if dedans else 0
        trouvees.append(Mutation(module, genre, noeud.lineno, source[:debut] + texte.encode() + source[fin:], lignes[noeud.lineno - 1].strip(), premiere))

    def refait(noeud: ast.expr) -> str:
        return '(' + ast.unparse(noeud) + ')'

    for noeud in ast.walk(arbre):
        if isinstance(noeud, ast.Compare):
            for i, op in enumerate(noeud.ops):
                noeud.ops[i] = CONTRAIRES[type(op)]()
                ajouter('comparaison inversée', noeud, refait(noeud))
                noeud.ops[i] = op
        elif isinstance(noeud, ast.BoolOp):
            op = noeud.op
            noeud.op = CONTRAIRES[type(op)]()
            ajouter('and/or échangés', noeud, refait(noeud))
            noeud.op = op
        elif isinstance(noeud, ast.Constant) and isinstance(noeud.value, bool):
            ajouter('booléen retourné', noeud, str(not noeud.value))
        elif isinstance(noeud, ast.Raise):
            ajouter('garde « raise » retirée', noeud, 'pass')
        for decorateur in getattr(noeud, 'decorator_list', []):
            if getattr(decorateur, 'id', '') in GARDES:
                debut, fin = debuts[decorateur.lineno - 1], debuts[decorateur.lineno]
                trouvees.append(Mutation(module, 'décorateur retiré (' + decorateur.id + ')', decorateur.lineno, source[:debut] + source[fin:],
                                         f'def {noeud.name}', min(d.lineno for d in noeud.decorator_list)))  # type: ignore[attr-defined]
    for mutation in trouvees:
        compile(mutation.avant, module, 'exec')
    return sorted(trouvees, key=lambda m: (m.ligne, m.genre, m.avant))


def essentielles() -> list[tuple[Mutation, list[str]]]:
    toutes = []
    for nom, module, texte, remplace, tests in ESSENTIELLES:
        source = (DEPOT / PAQUET / (module + '.py')).read_text(encoding='utf-8')
        if source.count(texte) != 1:
            raise SystemExit(f'Mutation essentielle « {nom} » : son point d’application n’existe plus (ou n’est plus unique) dans {module}.py. Mettez ESSENTIELLES à jour.')
        ligne = source[:source.index(texte)].count('\n') + 1
        toutes.append((Mutation(module, nom, ligne, source.replace(texte, remplace).encode(), texte.splitlines()[0]), list(tests)))
    return toutes


def parcours(copie: Copie, paralleles: int) -> tuple[list[str], dict[str, set[str]]]:
    """Toute la suite sur la copie intacte, avec le mouchard : les tests du plus court au plus long, et ce que chacun exécute."""
    liste = subprocess.run([copie.python, '-W', 'ignore', '-c', 'import unittest\ndef noms(s): return [n for t in s for n in (noms(t) if isinstance(t, unittest.TestSuite) else [t.id()])]\n'
                            'print("\\n".join(noms(unittest.defaultTestLoader.discover("."))))'], cwd=copie.racine / 'service' / 'tests', capture_output=True, text=True, check=True).stdout.split()
    traces = copie.racine / 'traces'
    traces.mkdir()
    (copie.paquets / '_mouchard.py').write_text(MOUCHARD.replace('TRACES', repr(str(traces))))
    (copie.paquets / 'zz_mouchard.pth').write_text('import _mouchard\n')

    def un(test: str) -> tuple[str, float, int, int, str]:
        debut = time.monotonic()
        processus = copie.lancer([test])
        _, erreurs = processus.communicate(timeout=DELAI)
        return test, time.monotonic() - debut, processus.pid, processus.returncode, erreurs

    with ThreadPoolExecutor(paralleles) as fils:
        faits = list(fils.map(un, liste))
    (copie.paquets / 'zz_mouchard.pth').unlink()
    rates = [(t, e) for t, _, _, code, e in faits if code]
    if rates:
        raise SystemExit('La suite échoue déjà sans mutation : ' + ', '.join(t for t, _ in rates) + '\n' + rates[0][1][-3000:])
    vu: dict[str, set[str]] = {}
    fichiers = [(f.name.split('_'), f.read_text().splitlines()) for f in traces.iterdir()]
    for test, _, pid, _, _ in faits:
        vu[test] = {ligne for noms, lignes in fichiers if str(pid) in noms for ligne in lignes}
    return [t for t, *_ in sorted(faits, key=lambda f: f[1])], vu


def concernes(m: Mutation, tests: list[str], vu: dict[str, set[str]], gardes: dict[str, str]) -> list[str]:
    if not m.fonction:
        return tests
    cles = {f'{m.module}.py:{m.fonction}'}
    if m.genre.startswith('décorateur'):  # refusé par la garde, le corps ne s'exécute pas : on prend aussi qui passe par elle
        cles.add(gardes[m.genre.split('(')[1].rstrip(')')])
    return [t for t in tests if cles & vu[t]]


def main() -> int:
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('--essentielles', action='store_true', help='ne joue que la liste essentielle')
    options.add_argument('--nombre', type=int, default=60, help='mutations génériques tirées au sort (0 : aucune ; -1 : toutes)')
    options.add_argument('--graine', type=int, default=1)
    options.add_argument('--module', action='append', choices=SENSIBLES, help='limite aux mutations de ce module (répétable)')
    options.add_argument('--paralleles', type=int, default=min(4, os.cpu_count() or 2))
    choix = options.parse_args()

    debut, modules = time.monotonic(), choix.module or SENSIBLES
    a_jouer = [(m, tests) for m, tests in essentielles() if m.module in modules]
    candidates = [m for module in modules for m in generiques(module)]
    nombre = 0 if choix.essentielles else len(candidates) if choix.nombre < 0 else min(choix.nombre, len(candidates))
    tirees = random.Random(choix.graine).sample(candidates, nombre)

    with tempfile.TemporaryDirectory(prefix='mutations-') as tmp:
        copies: queue.Queue[Copie] = queue.Queue()
        for i in range(max(1, choix.paralleles)):
            copies.put(Copie(Path(tmp).resolve() / str(i)))
        premiere = copies.queue[0]
        if tirees:
            print(f'Premier passage de toute la suite ({len(candidates)} mutations possibles, {len(tirees)} tirées, graine {choix.graine})…', flush=True)
            tests, vu = parcours(premiere, choix.paralleles)
            source = (DEPOT / PAQUET / 'actions.py').read_text(encoding='utf-8')
            gardes = {nom: f'actions.py:{n.body[0].decorator_list[0].lineno}' for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and (nom := n.name) in GARDES}  # type: ignore[attr-defined]
            a_jouer += [(m, concernes(m, tests, vu, gardes)) for m in tirees]
        else:  # les tests nommés doivent passer sans mutation, sinon « vue » ne prouverait rien
            raté = premiere.essayer(sorted({t for _, tests in a_jouer for t in tests}))
            if raté:
                raise SystemExit('Un test nommé par les essentielles échoue sans mutation, ou n’existe plus : ' + raté)

        def jouer(tache: tuple[Mutation, list[str]]) -> tuple[Mutation, str]:
            mutation, tests = tache
            copie = copies.get()
            fichier = copie.fichier(mutation.module)
            origine = fichier.read_bytes()
            try:
                fichier.write_bytes(mutation.avant)
                par = copie.essayer(tests) if tests else ''
            finally:
                fichier.write_bytes(origine)
                copies.put(copie)
            raison = EQUIVALENTES.get((mutation.module, mutation.genre, mutation.code))
            suite = f'vue ({par})' if par else f'équivalente ({raison})' if raison else f'ÉCHAPPÉE ({len(tests)} tests passent)'
            print(f'{suite.split(" ")[0]:12} {mutation}' + (f'\n{"":13}{suite}' if not par else ''), flush=True)
            return mutation, 'vue' if par else 'equivalente' if raison else 'echappee'

        with ThreadPoolExecutor(max(1, choix.paralleles)) as fils:
            faits = list(fils.map(jouer, a_jouer))

    for titre, garde in (('essentielles', True), ('génériques', False)):
        lot = [issue for m, issue in faits if (m.genre in {e[0] for e in ESSENTIELLES}) is garde]
        if lot:
            print(f'{titre} : {lot.count("vue")} vues sur {len(lot)}, {lot.count("equivalente")} équivalente(s), {lot.count("echappee")} échappée(s)')
    print(f'durée : {time.monotonic() - debut:.0f} s')
    return int(any(issue == 'echappee' for _, issue in faits) or not faits)


if __name__ == '__main__':
    sys.exit(main())
