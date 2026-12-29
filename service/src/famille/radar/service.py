"""Preuve de possession, accord, analyses et suivi dans le temps."""

from __future__ import annotations

import json
import re
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage
from typing import Any

import httpx

from ..config import Config
from ..dossier import JOUR, Dossier
from ..erreurs import Souci
from . import sources as catalogue

PREUVE_VALABLE = 365 * JOUR
INTERVALLE = 7 * JOUR
MANUEL = 3600
CODE_COURRIEL, CODE_PSEUDO = 15 * 60, JOUR
MAXIMUM = 10
GRAVITES = {3: 'élevée', 2: 'moyenne', 1: 'faible'}


_actives: dict[int, list[catalogue.Source]] = {}


def actives(config: Config) -> list[catalogue.Source]:
    """Une seule instance par service : c'est elle qui respecte le rythme demandé par chaque source."""
    return _actives.setdefault(id(config), catalogue.sources(config))


def lire_bio(pseudo: str) -> str:
    try:
        reponse = httpx.get('https://api.github.com/users/' + pseudo, headers={'user-agent': catalogue.AGENT}, timeout=15)
        if reponse.status_code == 404:
            raise Souci('Ce compte GitHub n’existe pas.')
        reponse.raise_for_status()
        return str(reponse.json().get('bio') or '')
    except (httpx.HTTPError, ValueError):
        raise Souci('GitHub ne répond pas. Réessayez plus tard.') from None


def envoyer_code(config: Config, adresse: str, code: str) -> None:
    """Par la messagerie du service, jamais par celle de la personne : le code y resterait lisible dans « Envoyés »."""
    smtp = config.smtp_service
    message = EmailMessage()
    message['From'], message['To'], message['Subject'] = smtp['expediteur'], adresse, 'Votre code de vérification'
    message.set_content(f'Votre code : {code}\n\nIl est valable 15 minutes. Quelqu’un a demandé à surveiller les fuites de données pour cette adresse sur {config.url}.\n'
                        'Si ce n’est pas vous, ne faites rien et ne donnez ce code à personne.\n')
    contexte = ssl.create_default_context(cafile=config.ca_messagerie or None)
    direct = smtp.get('securite', 'starttls') == 'ssl'
    try:
        port = int(smtp.get('port') or (465 if direct else 587))
        with (smtplib.SMTP_SSL(smtp['hote'], port, timeout=20, context=contexte) if direct else smtplib.SMTP(smtp['hote'], port, timeout=20)) as serveur:
            if not direct:
                serveur.starttls(context=contexte)
            if smtp.get('utilisateur'):
                serveur.login(smtp['utilisateur'], smtp.get('mot_de_passe', ''))
            serveur.send_message(message)
    except (OSError, smtplib.SMTPException):
        raise Souci('Le code n’a pas pu être envoyé. Réessayez plus tard.') from None


def _ligne(d: Dossier, surveille: int) -> dict[str, Any]:
    ligne = d.une('SELECT * FROM surveilles WHERE id = ?', surveille)
    if not ligne:
        raise Souci('Élément inconnu.')
    return ligne


def prouve(ligne: dict[str, Any]) -> bool:
    return bool(ligne['prouve_le'] and ligne['prouve_le'] > time.time() - PREUVE_VALABLE)


def ajouter(d: Dossier, config: Config, genre: str, valeur: str) -> None:
    valeur = valeur.strip().lower()
    if genre == 'courriel':
        if len(valeur) > 254 or not re.fullmatch(r'[^\s@<>(),;:"\\]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+', valeur):
            raise Souci('Cette adresse e-mail n’est pas valide.')
    elif genre != 'pseudo' or not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?', valeur):
        raise Souci('Ce pseudo n’est pas valide. Il doit être celui de votre compte GitHub.')
    connu = d.une('SELECT * FROM surveilles WHERE genre = ? AND valeur = ?', genre, valeur)
    if connu and prouve(connu):
        raise Souci('Vous surveillez déjà cet élément.')
    if not connu and len(d.lignes('SELECT id FROM surveilles')) >= MAXIMUM:
        raise Souci(f'Vous pouvez surveiller {MAXIMUM} éléments au plus.')
    maintenant = int(time.time())
    if genre == 'courriel' and valeur == d.reglage('courriel_verifie'):
        d.base.execute("INSERT INTO surveilles (genre, valeur, prouve_le, preuve) VALUES (?, ?, ?, 'connexion') ON CONFLICT (genre, valeur) DO UPDATE SET prouve_le = excluded.prouve_le, preuve = 'connexion'",
                       (genre, valeur, maintenant))
        return
    if genre == 'courriel':
        if not config.smtp_service:
            raise Souci('Ce service ne peut pas envoyer de code. Seule l’adresse de votre compte de connexion peut être surveillée.')
        envois = [t for t in d.reglage('codes_envoyes', []) if t > maintenant - JOUR]
        if len(envois) >= 5:
            raise Souci('Cinq codes au plus par jour. Réessayez demain.')
        d.regler('codes_envoyes', [*envois, maintenant])
        code, duree = f'{secrets.randbelow(10**8):08d}', CODE_COURRIEL
        envoyer_code(config, valeur, code)
    else:
        code, duree = 'famille-' + secrets.token_hex(6), CODE_PSEUDO
    d.base.execute('INSERT INTO surveilles (genre, valeur, code, code_expire) VALUES (?, ?, ?, ?) ON CONFLICT (genre, valeur) DO UPDATE SET code = excluded.code, code_expire = excluded.code_expire, essais = 0',
                   (genre, valeur, code, maintenant + duree))


def prouver(d: Dossier, config: Config, surveille: int, code: str = '') -> None:
    ligne = _ligne(d, surveille)
    if not ligne['code'] or ligne['code_expire'] < time.time() or ligne['essais'] >= 5:
        raise Souci('Ce code n’est plus valable. Ajoutez l’élément de nouveau pour en recevoir un autre.')
    d.base.execute('UPDATE surveilles SET essais = essais + 1 WHERE id = ?', (surveille,))
    bon = secrets.compare_digest(code.strip().encode(), ligne['code'].encode()) if ligne['genre'] == 'courriel' else ligne['code'] in lire_bio(ligne['valeur'])
    if not bon:
        raise Souci('Ce n’est pas le bon code.' if ligne['genre'] == 'courriel' else 'Le code n’est pas encore dans votre bio GitHub.')
    d.base.execute("UPDATE surveilles SET prouve_le = ?, preuve = ?, code = '', essais = 0 WHERE id = ?", (int(time.time()), 'code reçu' if ligne['genre'] == 'courriel' else 'bio GitHub', surveille))


def accorder(d: Dossier, surveille: int, accord: bool) -> None:
    if accord and not prouve(_ligne(d, surveille)):
        raise Souci('Prouvez d’abord que cet élément est à vous.')
    d.base.execute('UPDATE surveilles SET accord_le = ? WHERE id = ?', (int(time.time()) if accord else None, surveille))


def retirer(d: Dossier, surveille: int) -> None:
    d.base.execute('DELETE FROM surveilles WHERE id = ?', (surveille,))


def traiter(d: Dossier, constat: int, traite: bool) -> None:
    d.base.execute('UPDATE constats SET traite_le = ? WHERE id = ?', (int(time.time()) if traite else None, constat))


def analyser(d: Dossier, config: Config, planifie: bool = False) -> dict[str, Any]:
    """Interroge chaque source due, pour ce qui est prouvé et accordé seulement."""
    nouveaux = echecs = faites = 0
    for ligne in d.lignes('SELECT * FROM surveilles WHERE accord_le IS NOT NULL'):
        if not prouve(ligne):
            continue
        for source in actives(config):
            if ligne['genre'] not in source.genres:
                continue
            avant = d.une('SELECT * FROM analyses WHERE surveille = ? AND source = ?', ligne['id'], source.nom)
            attente = INTERVALLE if planifie and avant and avant['etat'] == 'ok' else MANUEL
            if avant and avant['quand'] > time.time() - attente:
                continue
            maintenant, detail = int(time.time()), ''
            try:
                trouves = source.chercher(ligne['valeur'])
            except catalogue.SourceIndisponible as souci:
                trouves, detail, echecs = None, str(souci), echecs + 1
            with d.ecriture() as base:
                base.execute('INSERT OR REPLACE INTO analyses VALUES (?, ?, ?, ?, ?)', (ligne['id'], source.nom, maintenant, 'ok' if trouves is not None else 'echec', detail))
                if trouves is None:
                    continue
                faites += 1
                connus = {c['cle']: c for c in d.lignes('SELECT * FROM constats WHERE surveille = ? AND source = ?', ligne['id'], source.nom)}
                for c in trouves:
                    donnees, ancien = json.dumps(c.donnees), connus.pop(c.cle, None)
                    nouveaux += ancien is None
                    # Un constat traité se rouvre s'il s'aggrave ou s'il revient après avoir disparu.
                    rouvrir = bool(ancien and (c.gravite > ancien['gravite'] or ancien['disparu_le']))
                    base.execute('''INSERT INTO constats (surveille, source, cle, genre, titre, date_fait, donnees, gravite, conseils, lien, premiere, derniere)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (surveille, source, cle) DO UPDATE SET titre = excluded.titre, date_fait = excluded.date_fait,
                        donnees = excluded.donnees, gravite = excluded.gravite, conseils = excluded.conseils, lien = excluded.lien, derniere = excluded.derniere, disparu_le = NULL,
                        traite_le = CASE WHEN ? THEN NULL ELSE traite_le END''',
                                 (ligne['id'], source.nom, c.cle, c.genre, c.titre, c.date_fait, donnees, c.gravite, json.dumps(c.conseils), c.lien, maintenant, maintenant, rouvrir))
                for ancien in connus.values():
                    if not ancien['disparu_le']:
                        base.execute('UPDATE constats SET disparu_le = ? WHERE id = ?', (maintenant, ancien['id']))
    return {'analyses': faites, 'nouveaux': nouveaux, 'echecs': echecs}


def tableau(d: Dossier, config: Config) -> dict[str, Any]:
    elements = []
    for ligne in d.lignes('SELECT * FROM surveilles ORDER BY id'):
        lues = {a['source']: a for a in d.lignes('SELECT * FROM analyses WHERE surveille = ?', ligne['id'])}
        elements.append({'id': ligne['id'], 'genre': ligne['genre'], 'valeur': ligne['valeur'], 'prouve': prouve(ligne), 'preuve': ligne['preuve'], 'accord': bool(ligne['accord_le']),
                         'code_a_publier': ligne['code'] if ligne['genre'] == 'pseudo' and not prouve(ligne) else '', 'code_valable': bool(ligne['code'] and ligne['code_expire'] > time.time()),
                         'sources': [{'nom': s.nom, 'envoie': s.envoie, 'derniere': lues.get(s.nom)} for s in actives(config) if ligne['genre'] in s.genres]})
    constats = d.lignes('SELECT c.*, s.valeur, s.genre AS genre_surveille FROM constats c JOIN surveilles s ON s.id = c.surveille ORDER BY c.traite_le IS NOT NULL, c.disparu_le IS NOT NULL, c.gravite DESC, c.date_fait DESC')
    for c in constats:
        c.update(donnees=json.loads(c['donnees']), conseils=json.loads(c['conseils']), gravite_fr=GRAVITES[c['gravite']])
    return {'elements': elements, 'constats': constats, 'courriel_verifie': d.reglage('courriel_verifie'), 'codes_possibles': bool(config.smtp_service)}
