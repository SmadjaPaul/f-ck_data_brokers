"""Preuve de possession, accord, analyses et suivi dans le temps."""

from __future__ import annotations

import json
import re
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage
from functools import lru_cache
from typing import Any
from urllib.parse import urlsplit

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
CHOIX = {'garder': 'garder', 'effacer': 'effacer moi-même', 'demander': 'demander la suppression'}
A_LA_MAIN = 'Ajouté à la main'
# Ce qu'une page peut montrer, avec son poids. La personne coche ; le service n'ouvre jamais la page.
CONTENUS = {'adresse': ('adresse postale', 3), 'telephone': ('téléphone', 3), 'naissance': ('date de naissance', 2), 'enfants': ('enfants ou proches', 3), 'sensible': ('santé, religion, opinions ou justice', 3),
            'photo': ('photo', 2), 'travail': ('travail ou études', 1), 'pseudo': ('pseudo ou compte', 1)}


@lru_cache(maxsize=8)
def actives(config: Config) -> list[catalogue.Source]:
    """Une seule instance par service : c'est elle qui respecte le rythme demandé par chaque source."""
    return catalogue.sources(config)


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


def ajouter(d: Dossier, config: Config, genre: str, valeur: str = '', naissance: str = '') -> None:
    if genre == 'nom':
        return _ajouter_nom(d, naissance.strip())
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


def _ajouter_nom(d: Dossier, naissance: str) -> None:
    """Le nom vient du compte de connexion, jamais d'une saisie : sinon le radar chercherait n'importe qui."""
    identite = d.reglage('identite_verifiee')
    if not identite:
        raise Souci('Votre compte de connexion ne donne pas un prénom et un nom. Demandez à la personne qui gère le service de les compléter.')
    if naissance and not re.fullmatch(r'(?:19|20)\d\d-(?:0[1-9]|1[0-2])', naissance):
        raise Souci('Le mois de naissance s’écrit AAAA-MM, par exemple 1985-07.')
    d.base.execute("""INSERT INTO surveilles (genre, valeur, naissance, prouve_le, preuve) VALUES ('nom', ?, ?, ?, 'connexion')
        ON CONFLICT (genre, valeur) DO UPDATE SET naissance = excluded.naissance, prouve_le = excluded.prouve_le""", (identite['prenom'] + ' ' + identite['nom'], naissance, int(time.time())))


def _cible(d: Dossier, ligne: dict[str, Any]) -> catalogue.Cible | None:
    if ligne['genre'] != 'nom':
        return catalogue.Cible(ligne['genre'], ligne['valeur'])
    identite = d.reglage('identite_verifiee') or {}
    if ligne['valeur'] != identite.get('prenom', '') + ' ' + identite.get('nom', ''):
        return None  # le nom du compte a changé : l'ancien n'est plus prouvé
    return catalogue.Cible('nom', ligne['valeur'], identite['prenom'], identite['nom'], ligne['naissance'])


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


def _constat(d: Dossier, constat: int) -> dict[str, Any]:
    ligne = d.une('SELECT * FROM constats WHERE id = ?', constat)
    if not ligne:
        raise Souci('Constat inconnu.')
    return ligne


def signaler(d: Dossier, url: str, titre: str, contenus: list[str], a_moi: bool, origine: str = '') -> None:
    """Une page trouvée par la personne ou par son agent. Le service la note, il ne l'ouvre pas."""
    url, titre = url.strip(), ' '.join(titre.split())[:150]
    if len(url) > 1000 or not re.fullmatch(r'https?://[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#][^\s<>"]*)?', url, re.I):
        raise Souci('Collez l’adresse complète de la page, qui commence par https://.')
    if not titre or set(contenus) - set(CONTENUS):
        raise Souci('Donnez un titre et ce que la page montre.')
    if d.une("SELECT count(*) AS n FROM constats WHERE source = ?", A_LA_MAIN)['n'] >= 500:  # type: ignore[index]
        raise Souci('500 pages au plus.')
    gravite = max((CONTENUS[c][1] for c in contenus), default=1)
    choix = 'demander' if gravite > 1 else 'garder'
    conseils = ['Votre compte : effacez ou masquez ces informations depuis ses réglages.', 'La page d’un autre : demandez la suppression au site, puis le déréférencement aux moteurs de recherche.']
    maintenant = int(time.time())
    if d.une('SELECT 1 FROM constats WHERE source = ? AND cle = ?', A_LA_MAIN, url):
        raise Souci('Cette page est déjà dans la liste.')
    d.base.execute("""INSERT INTO constats (source, cle, genre, titre, date_fait, donnees, gravite, conseils, lien, detail, choix, tri, premiere, derniere)
        VALUES (?, ?, 'presence', ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)""", (A_LA_MAIN, url, titre, json.dumps([CONTENUS[c][0] for c in contenus]), gravite, json.dumps(conseils), url, origine, choix, 'moi' if a_moi else '', maintenant, maintenant))


def trier(d: Dossier, constat: int, moi: bool | None) -> None:
    """« C'est moi », « ce n'est pas moi », ou de nouveau à trier. Un homonyme écarté ne revient pas à l'analyse suivante."""
    _constat(d, constat)
    d.base.execute("UPDATE constats SET tri = ?, decision = '', traite_le = NULL WHERE id = ?", ({True: 'moi', False: 'homonyme', None: ''}[moi], constat))


def conseiller(d: Dossier, constat: int, choix: str, motif: str) -> None:
    """L'avis de l'agent. Il s'affiche à côté du constat et ne décide rien."""
    if choix not in CHOIX or not motif.strip():
        raise Souci('Choisissez garder, effacer ou demander, et dites pourquoi.')
    if _constat(d, constat)['tri'] != 'moi':
        raise Souci('La personne n’a pas encore dit si ce constat la concerne.')
    d.base.execute('UPDATE constats SET avis = ?, motif = ? WHERE id = ?', (choix, ' '.join(motif.split())[:300], constat))


def decider(d: Dossier, constat: int, choix: str) -> dict[str, Any]:
    ligne = _constat(d, constat)
    if choix not in CHOIX or ligne['tri'] != 'moi':
        raise Souci('Dites d’abord si ce constat vous concerne.')
    d.base.execute('UPDATE constats SET decision = ?, traite_le = ? WHERE id = ?', (choix, int(time.time()) if choix == 'garder' else None, constat))
    return ligne


def traiter(d: Dossier, constat: int, traite: bool) -> None:
    _constat(d, constat)
    d.base.execute('UPDATE constats SET traite_le = ? WHERE id = ?', (int(time.time()) if traite else None, constat))


def supprimer(d: Dossier, constat: int) -> None:
    d.base.execute('DELETE FROM constats WHERE id = ? AND source = ?', (constat, A_LA_MAIN))


def analyser(d: Dossier, config: Config, planifie: bool = False) -> dict[str, Any]:
    """Interroge chaque source due, pour ce qui est prouvé et accordé seulement."""
    nouveaux = echecs = faites = 0
    for ligne in d.lignes('SELECT * FROM surveilles WHERE accord_le IS NOT NULL'):
        cible = _cible(d, ligne)
        if not cible or not prouve(ligne):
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
                trouves = source.chercher(cible)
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
                    nouveaux += ancien is None or ancien['tri'] != 'homonyme' and bool(ancien['disparu_le'])
                    # Un constat traité se rouvre s'il s'aggrave ou s'il revient après avoir disparu.
                    rouvrir = bool(ancien and (c.gravite > ancien['gravite'] or ancien['disparu_le']))
                    base.execute('''INSERT INTO constats (surveille, source, cle, genre, titre, date_fait, donnees, gravite, conseils, lien, detail, choix, tri, premiere, derniere)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (surveille, source, cle) DO UPDATE SET titre = excluded.titre, date_fait = excluded.date_fait,
                        donnees = excluded.donnees, gravite = excluded.gravite, conseils = excluded.conseils, lien = excluded.lien, detail = excluded.detail, choix = excluded.choix, derniere = excluded.derniere, disparu_le = NULL,
                        traite_le = CASE WHEN ? THEN NULL ELSE traite_le END''',
                                 (ligne['id'], source.nom, c.cle, c.genre, c.titre, c.date_fait, donnees, c.gravite, json.dumps(c.conseils), c.lien, c.detail, c.choix, 'moi' if c.genre == 'fuite' else '', maintenant, maintenant, rouvrir))
                for ancien in connus.values():
                    if not ancien['disparu_le']:
                        base.execute('UPDATE constats SET disparu_le = ? WHERE id = ?', (maintenant, ancien['id']))
    return {'analyses': faites, 'nouveaux': nouveaux, 'echecs': echecs}


def etape(c: dict[str, Any]) -> str:
    """Où en est un constat : trier, décider, faire, puis réglé."""
    if c['tri'] == 'homonyme':
        return 'homonyme'
    if c['traite_le'] or c['disparu_le']:
        return 'regle'
    if not c['tri']:
        return 'trier'
    return 'faire' if c['decision'] or c['genre'] == 'fuite' else 'decider'


def tableau(d: Dossier, config: Config, ville: str = '') -> dict[str, Any]:
    elements = []
    for ligne in d.lignes('SELECT * FROM surveilles ORDER BY id'):
        lues = {a['source']: a for a in d.lignes('SELECT * FROM analyses WHERE surveille = ?', ligne['id'])}
        valable = prouve(ligne) and _cible(d, ligne) is not None
        elements.append({'id': ligne['id'], 'genre': ligne['genre'], 'valeur': ligne['valeur'], 'prouve': valable, 'preuve': ligne['preuve'], 'accord': bool(ligne['accord_le']),
                         'code_a_publier': ligne['code'] if ligne['genre'] == 'pseudo' and not valable else '', 'code_valable': bool(ligne['code'] and ligne['code_expire'] > time.time()),
                         'sources': [{'nom': s.nom, 'envoie': s.envoie, 'derniere': lues.get(s.nom)} for s in actives(config) if ligne['genre'] in s.genres]})
    constats = d.lignes("SELECT c.*, coalesce(s.valeur, '') AS valeur FROM constats c LEFT JOIN surveilles s ON s.id = c.surveille ORDER BY c.gravite DESC, c.date_fait DESC, c.id")
    for c in constats:
        c.update(donnees=json.loads(c['donnees']), conseils=json.loads(c['conseils']), gravite_fr=GRAVITES[c['gravite']], site=urlsplit(c['lien']).hostname or '', lettre=c['source'] == A_LA_MAIN, etape=etape(c))
    identite = d.reglage('identite_verifiee')
    return {'elements': elements, 'constats': constats, 'courriel_verifie': d.reglage('courriel_verifie'), 'codes_possibles': bool(config.smtp_service), 'identite': identite,
            'recherches': catalogue.recherches(identite['prenom'], identite['nom'], ville) if identite else [], 'credits': [s.credit for s in actives(config) if s.credit]}
