"""Le dossier d'une personne : une base SQLite à elle, à côté du dossier du moteur.

Le serveur et le sous-processus d'envoi ouvrent la même base. C'est l'expéditeur qui relit ici la confirmation et le
plafond : aucun appelant ne peut les lui dicter.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import sqlite3
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

JOUR = 86400
TEMOIN_PAR_JOUR, TEMOIN_EN_TOUT = 5, 30  # un témoin teste les sociétés : peu de lettres
SCHEMA = '''
CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS confirmations (
    ref TEXT NOT NULL, libelle TEXT NOT NULL, empreinte TEXT NOT NULL, confirme_le INTEGER NOT NULL,
    PRIMARY KEY (ref, libelle, empreinte));
CREATE TABLE IF NOT EXISTS envois (
    id INTEGER PRIMARY KEY, ref TEXT NOT NULL, libelle TEXT NOT NULL, destinataire TEXT NOT NULL, empreinte TEXT NOT NULL,
    debut INTEGER NOT NULL, fin INTEGER, etat TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reponses (
    id INTEGER PRIMARY KEY, ref TEXT NOT NULL, courtier TEXT NOT NULL, genre TEXT NOT NULL, objet TEXT NOT NULL,
    recu INTEGER NOT NULL, lu INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS plaintes (ref TEXT PRIMARY KEY, deposee_le INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS recommandes (ref TEXT PRIMARY KEY, poste_le INTEGER NOT NULL, numero TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, courtier TEXT NOT NULL, obstacle TEXT NOT NULL, texte TEXT NOT NULL, source TEXT NOT NULL, creee INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY, quand INTEGER NOT NULL, acteur TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS taches (nom TEXT PRIMARY KEY, prochaine INTEGER NOT NULL, derniere INTEGER, resultat TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS surveilles (
    id INTEGER PRIMARY KEY, genre TEXT NOT NULL, valeur TEXT NOT NULL, naissance TEXT NOT NULL DEFAULT '', prouve_le INTEGER, preuve TEXT NOT NULL DEFAULT '',
    code TEXT NOT NULL DEFAULT '', code_expire INTEGER NOT NULL DEFAULT 0, essais INTEGER NOT NULL DEFAULT 0, accord_le INTEGER,
    UNIQUE (genre, valeur));
CREATE TABLE IF NOT EXISTS constats (
    id INTEGER PRIMARY KEY, surveille INTEGER REFERENCES surveilles(id) ON DELETE CASCADE, source TEXT NOT NULL,
    cle TEXT NOT NULL, genre TEXT NOT NULL, titre TEXT NOT NULL, date_fait TEXT NOT NULL, donnees TEXT NOT NULL, gravite INTEGER NOT NULL,
    conseils TEXT NOT NULL, lien TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', choix TEXT NOT NULL DEFAULT '',
    tri TEXT NOT NULL DEFAULT '', avis TEXT NOT NULL DEFAULT '', motif TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL DEFAULT '',
    premiere INTEGER NOT NULL, derniere INTEGER NOT NULL, disparu_le INTEGER, traite_le INTEGER, UNIQUE (surveille, source, cle));
CREATE TABLE IF NOT EXISTS analyses (surveille INTEGER NOT NULL REFERENCES surveilles(id) ON DELETE CASCADE, source TEXT NOT NULL,
    quand INTEGER NOT NULL, etat TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', PRIMARY KEY (surveille, source));
'''


def ouvrir(chemin: Path, schema: str) -> sqlite3.Connection:
    ancien = os.umask(0o077)
    try:
        base = sqlite3.connect(chemin, timeout=20, isolation_level=None)
    finally:
        os.umask(ancien)
    base.row_factory = sqlite3.Row
    base.execute('PRAGMA journal_mode=WAL')
    base.execute('PRAGMA synchronous=FULL')  # une intention d'envoi doit survivre à une coupure de courant
    base.execute('PRAGMA foreign_keys=ON')
    base.executescript(schema)
    return base


def empreinte(expediteur: str, destinataire: str, objet: str, corps: str) -> str:
    """Ce que la personne confirme : cet expéditeur, ce destinataire, cet objet et ce texte, au caractère près."""
    return hashlib.sha256(json.dumps([expediteur, destinataire, objet, corps]).encode()).hexdigest()


class Dossier:
    def __init__(self, dossier: Path) -> None:
        self.chemin = dossier
        self.base = ouvrir(dossier / 'dossier.db', SCHEMA)

    def fermer(self) -> None:
        self.base.close()

    def __enter__(self) -> Dossier:
        return self

    def __exit__(self, *_: object) -> None:
        self.fermer()

    @contextlib.contextmanager
    def ecriture(self) -> Iterator[sqlite3.Connection]:
        self.base.execute('BEGIN IMMEDIATE')
        try:
            yield self.base
        except BaseException:
            self.base.execute('ROLLBACK')
            raise
        self.base.execute('COMMIT')

    def lignes(self, requete: str, *valeurs: Any) -> list[dict[str, Any]]:
        return [dict(ligne) for ligne in self.base.execute(requete, valeurs)]

    def une(self, requete: str, *valeurs: Any) -> dict[str, Any] | None:
        return next(iter(self.lignes(requete, *valeurs)), None)

    # Réglages
    def reglage(self, cle: str, defaut: Any = None) -> Any:
        ligne = self.une('SELECT valeur FROM reglages WHERE cle = ?', cle)
        return json.loads(ligne['valeur']) if ligne else defaut

    def regler(self, cle: str, valeur: Any) -> None:
        self.base.execute('INSERT INTO reglages VALUES (?, ?) ON CONFLICT (cle) DO UPDATE SET valeur = excluded.valeur', (cle, json.dumps(valeur)))

    def noter(self, acteur: str, action: str, detail: str = '') -> None:
        self.base.execute('INSERT INTO journal (quand, acteur, action, detail) VALUES (?, ?, ?, ?)', (int(time.time()), acteur, action, detail[:300]))

    # Confirmations
    def confirmer(self, ref: str, libelle: str, trace: str) -> None:
        self.base.execute('INSERT OR IGNORE INTO confirmations VALUES (?, ?, ?, ?)', (ref, libelle, trace, int(time.time())))

    def retirer_confirmation(self, ref: str, libelle: str) -> None:
        self.base.execute('DELETE FROM confirmations WHERE ref = ? AND libelle = ?', (ref, libelle))

    def confirme(self, ref: str, libelle: str, trace: str) -> bool:
        return self.une('SELECT 1 FROM confirmations WHERE ref = ? AND libelle = ? AND empreinte = ?', ref, libelle, trace) is not None

    def premier_parti(self, ref: str, destinataire: str) -> bool:
        """La première lettre est-elle partie d'ici, vers cette même adresse ? C'est ce qui autorise une relance automatique."""
        return self.une("SELECT 1 FROM envois WHERE ref = ? AND libelle = 'request' AND destinataire = ? AND etat = 'parti'", ref, destinataire) is not None

    def preuves_ignorees(self, ref: str) -> bool:
        """Une demande de preuves partie depuis plus d'un mois, sans aucune réponse reçue depuis."""
        parti = self.une("SELECT max(debut) AS quand FROM envois WHERE ref = ? AND libelle = 'preuves' AND etat = 'parti'", ref)
        quand = parti['quand'] if parti else None
        return bool(quand and quand < time.time() - 31 * JOUR and not self.une('SELECT 1 FROM reponses WHERE ref = ? AND recu > ?', ref, quand))

    # Envois : l'intention est écrite avant, le résultat après
    def envoyes_24h(self) -> int:
        ligne = self.une("SELECT count(*) AS n FROM envois WHERE debut > ? AND etat != 'pas_parti'", int(time.time()) - JOUR)
        return ligne['n'] if ligne else 0

    def commencer(self, ref: str, libelle: str, destinataire: str, trace: str, plafond: int) -> int | None:
        """Réserve une place sous le plafond et note l'intention. None quand le plafond est atteint."""
        with self.ecriture() as base:
            if self.envoyes_24h() >= plafond:
                return None
            return base.execute("INSERT INTO envois (ref, libelle, destinataire, empreinte, debut, etat) VALUES (?, ?, ?, ?, ?, 'en_cours')",
                                (ref, libelle, destinataire, trace, int(time.time()))).lastrowid

    def finir(self, envoi: int, etat: str) -> None:
        self.base.execute('UPDATE envois SET etat = ?, fin = ? WHERE id = ?', (etat, int(time.time()), envoi))

    def bloque(self, ref: str, libelle: str) -> bool:
        return self.une("SELECT 1 FROM envois WHERE ref = ? AND libelle = ? AND etat IN ('en_cours', 'incertain')", ref, libelle) is not None
