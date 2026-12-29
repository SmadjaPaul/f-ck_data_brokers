"""Les comptes, les sessions web et les jetons d'agent. Rien ici ne décrit la vie de la personne : cela vit dans son dossier."""

from __future__ import annotations

import contextlib
import hashlib
import json
import secrets
import shutil
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import Config
from .dossier import JOUR, Dossier, ouvrir
from .erreurs import Souci

SCHEMA = '''
CREATE TABLE IF NOT EXISTS comptes (id TEXT PRIMARY KEY, emetteur TEXT NOT NULL, sujet TEXT NOT NULL, nom TEXT NOT NULL, cree INTEGER NOT NULL,
    vu INTEGER NOT NULL, UNIQUE (emetteur, sujet));
CREATE TABLE IF NOT EXISTS sessions (empreinte TEXT PRIMARY KEY, compte TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE, csrf TEXT NOT NULL, expire INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS connexions (empreinte TEXT PRIMARY KEY, contenu TEXT NOT NULL, expire INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS jetons (id TEXT PRIMARY KEY, empreinte TEXT NOT NULL UNIQUE, compte TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
    nom TEXT NOT NULL, cree INTEGER NOT NULL, expire INTEGER NOT NULL, utilise INTEGER);
CREATE TABLE IF NOT EXISTS notes_partagees (compte TEXT NOT NULL REFERENCES comptes(id) ON DELETE CASCADE, note INTEGER NOT NULL,
    courtier TEXT NOT NULL, obstacle TEXT NOT NULL, texte TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY (compte, note));
'''
SESSION = 12 * 3600
JETON = 90 * JOUR
PREFIXE_JETON = 'fam_'
# Ce qu'un agent peut faire, choisi par la personne. Aucun niveau ne confirme un envoi.
PORTEES = ('lire', 'preparer')
NIVEAUX = {'lire': 'Regarder seulement', 'lire preparer': 'Regarder et préparer'}


def hacher(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()  # secrets tirés au hasard sur 256 bits : un hachage simple suffit


@dataclass(frozen=True)
class Compte:
    id: str
    nom: str


@dataclass(frozen=True)
class Session:
    compte: Compte
    csrf: str


class Comptes:
    def __init__(self, config: Config) -> None:
        self.config = config
        self.racine = config.donnees
        (self.racine / 'personnes').mkdir(mode=0o700, parents=True, exist_ok=True)
        self._local = threading.local()
        self._verrous: dict[str, threading.RLock] = {}
        self._garde = threading.Lock()
        if 'portee' not in [c['name'] for c in self.base.execute('PRAGMA table_info(jetons)')]:  # les jetons d'avant les niveaux préparaient déjà
            self.base.execute("ALTER TABLE jetons ADD COLUMN portee TEXT NOT NULL DEFAULT 'lire preparer'")

    @property
    def base(self) -> Any:
        if not hasattr(self._local, 'base'):
            self._local.base = ouvrir(self.racine / 'service.db', SCHEMA)
        return self._local.base

    @contextlib.contextmanager
    def verrou(self, compte: str, attente: float = 20) -> Iterator[None]:
        """Une écriture à la fois par personne. Une page n'attend pas la fin d'un long envoi : elle le dit."""
        with self._garde:
            verrou = self._verrous.setdefault(compte, threading.RLock())
        if not verrou.acquire(timeout=attente):
            raise Souci('Un envoi ou une lecture est en cours pour vous. Réessayez dans quelques minutes.')
        try:
            yield
        finally:
            verrou.release()

    # Comptes
    def entrer(self, emetteur: str, sujet: str, nom: str) -> Compte:
        maintenant = int(time.time())
        self.base.execute('INSERT INTO comptes VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (emetteur, sujet) DO UPDATE SET vu = excluded.vu, nom = excluded.nom',
                          (secrets.token_hex(16), emetteur, sujet, nom[:100], maintenant, maintenant))
        compte = self.trouver(emetteur, sujet)
        assert compte
        chemin = self.dossier_de(compte.id)
        for dossier in (chemin, chemin / 'moteur'):
            dossier.mkdir(mode=0o700, exist_ok=True)
        return compte

    def trouver(self, emetteur: str, sujet: str, recent: bool = False) -> Compte | None:
        """recent : la personne s'est connectée au web depuis moins de 90 jours. Un compte retiré de l'annuaire finit ainsi par se fermer aux agents."""
        ligne = self.base.execute('SELECT id, nom FROM comptes WHERE emetteur = ? AND sujet = ? AND vu > ?',
                                  (emetteur, sujet, int(time.time()) - JETON if recent else 0)).fetchone()
        return Compte(ligne['id'], ligne['nom']) if ligne else None

    def tous(self) -> list[str]:
        return [ligne['id'] for ligne in self.base.execute('SELECT id FROM comptes ORDER BY id')]

    def dossier_de(self, compte: str) -> Path:
        """Ne crée rien : une opération qui finit après la suppression de l'espace ne le fait pas renaître."""
        return self.racine / 'personnes' / compte

    def dossier(self, compte: str) -> Dossier:
        return Dossier(self.dossier_de(compte))

    def supprimer(self, compte: str) -> None:
        with self.verrou(compte):
            self.base.execute('DELETE FROM comptes WHERE id = ?', (compte,))
            shutil.rmtree(self.racine / 'personnes' / compte, ignore_errors=True)

    # Sessions
    def ouvrir_session(self, compte: Compte) -> str:
        secret, maintenant = secrets.token_urlsafe(32), int(time.time())
        self.base.execute('DELETE FROM sessions WHERE expire < ?', (maintenant,))
        self.base.execute('INSERT INTO sessions VALUES (?, ?, ?, ?)', (hacher(secret), compte.id, secrets.token_urlsafe(32), maintenant + SESSION))
        return secret

    def session(self, secret: str) -> Session | None:
        ligne = self.base.execute('SELECT c.id, c.nom, s.csrf FROM sessions s JOIN comptes c ON c.id = s.compte WHERE s.empreinte = ? AND s.expire > ?',
                                  (hacher(secret), int(time.time()))).fetchone()
        return Session(Compte(ligne['id'], ligne['nom']), ligne['csrf']) if ligne else None

    def fermer_session(self, secret: str) -> None:
        self.base.execute('DELETE FROM sessions WHERE empreinte = ?', (hacher(secret),))

    # Connexion en cours : état, nonce et PKCE restent sur le serveur, et ne servent qu'une fois
    def preparer_connexion(self, contenu: dict[str, str]) -> str:
        secret, maintenant = secrets.token_urlsafe(32), int(time.time())
        self.base.execute('DELETE FROM connexions WHERE expire < ?', (maintenant,))
        self.base.execute('INSERT INTO connexions VALUES (?, ?, ?)', (hacher(secret), json.dumps(contenu), maintenant + 600))
        return secret

    def reprendre_connexion(self, secret: str) -> dict[str, str] | None:
        ligne = self.base.execute('DELETE FROM connexions WHERE empreinte = ? AND expire > ? RETURNING contenu', (hacher(secret), int(time.time()))).fetchone()
        return json.loads(ligne['contenu']) if ligne else None

    # Notes partagées avec la famille : une copie, choisie par la personne. L'auteur ne sert qu'à la reprendre et n'est jamais rendu.
    def partager(self, compte: Compte, note: dict[str, Any]) -> None:
        self.base.execute('INSERT OR REPLACE INTO notes_partagees VALUES (?, ?, ?, ?, ?, ?)', (compte.id, note['id'], note['courtier'], note['obstacle'], note['texte'], note['source']))

    def reprendre(self, compte: Compte, note: int) -> None:
        self.base.execute('DELETE FROM notes_partagees WHERE compte = ? AND note = ?', (compte.id, note))

    def partagees(self, compte: Compte) -> set[int]:
        return {ligne['note'] for ligne in self.base.execute('SELECT note FROM notes_partagees WHERE compte = ?', (compte.id,))}

    def notes_famille(self, compte: Compte, courtier: str) -> list[dict[str, Any]]:
        """Celles des autres, triées par leur contenu : ni l'auteur ni l'ordre de partage ne se devinent."""
        return [dict(ligne) for ligne in self.base.execute('SELECT DISTINCT obstacle, texte, source FROM notes_partagees WHERE courtier = ? AND compte != ? ORDER BY obstacle, texte', (courtier, compte.id))]

    # Jetons d'agent
    def creer_jeton(self, compte: Compte, nom: str, portee: str = 'lire preparer') -> str:
        nom = ' '.join(nom.split())[:40]
        if not nom or not nom.isprintable():
            raise Souci('Donnez un nom à cet agent.')
        if portee not in NIVEAUX:
            raise Souci('Choisissez ce que l’agent peut faire.')
        secret, maintenant = PREFIXE_JETON + secrets.token_urlsafe(32), int(time.time())
        self.base.execute('INSERT INTO jetons (id, empreinte, compte, nom, cree, expire, portee) VALUES (?, ?, ?, ?, ?, ?, ?)',
                          (secrets.token_hex(8), hacher(secret), compte.id, nom, maintenant, maintenant + JETON, portee))
        return secret

    def jetons(self, compte: Compte) -> list[dict[str, Any]]:
        return [dict(ligne) for ligne in self.base.execute('SELECT id, nom, cree, expire, utilise, portee FROM jetons WHERE compte = ? ORDER BY cree', (compte.id,))]

    def revoquer_jeton(self, compte: Compte, jeton: str) -> None:
        self.base.execute('DELETE FROM jetons WHERE id = ? AND compte = ?', (jeton, compte.id))

    def agent(self, secret: str) -> tuple[Compte, str, str] | None:
        maintenant = int(time.time())
        ligne = self.base.execute('SELECT c.id, c.nom, j.id AS jeton, j.nom AS agent, j.portee FROM jetons j JOIN comptes c ON c.id = j.compte WHERE j.empreinte = ? AND j.expire > ? AND c.vu > ?',
                                  (hacher(secret), maintenant, maintenant - JETON)).fetchone()
        if not ligne:
            return None
        self.base.execute('UPDATE jetons SET utilise = ? WHERE id = ?', (maintenant, ligne['jeton']))
        return Compte(ligne['id'], ligne['nom']), ligne['agent'], ligne['portee']
