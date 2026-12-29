"""Le sous-processus d'une action : il ne connaît qu'une personne, par FDB_HOME.

Entrée : un objet JSON sur stdin {"action", "args", "messagerie"}. Sortie : un objet JSON sur stdout. Le mot de passe
passe par stdin, jamais par la ligne de commande ni par l'environnement du lancement."""

from __future__ import annotations

import contextlib
import imaplib
import json
import os
import smtplib
import sys
import urllib.parse
from pathlib import Path
from typing import Any

from fuck_data_brokers import addresses, clock, coverage, errors, inbound, kinds, laws, outbound, person, records, regions, roster, storage, tracker

from . import adaptateur, courtiers, lettres_fr
from .dossier import TEMOIN_EN_TOUT, TEMOIN_PAR_JOUR, Dossier, empreinte

ETATS = {'draft': 'lettre prête', 'form': 'formulaire à remplir', 'sent': 'envoyée, en attente', 'acknowledged': 'reçue, en attente', 'answered': 'réponse donnée, en attente',
         'refused': 'refusée', 'bounced': 'adresse invalide', 'done': 'supprimé, selon la société', 'no_record': 'rien trouvé, selon la société',
         'suppressed': 'opposition enregistrée', 'id_wall': 'pièce d’identité exigée', 'form_blocked': 'en pause', 'form_followup': 'suite à envoyer'}
# Les refus du moteur les plus probables, dits en français. Les autres sont cités tels quels.
EN_FRANCAIS = {
    'Enter your full legal name': 'Indiquez votre nom complet.', 'does not look like an email address': 'Une des adresses e-mail n’est pas valide.',
    'has to be different from the first one': 'Les autres adresses doivent être différentes de la première.', 'used only for privacy requests needs': 'Si vous écrivez depuis une adresse réservée aux demandes, ajoutez au moins une adresse connue des courtiers.',
    'Choose the correct location': 'Le pays ne correspond pas au lieu choisi.', 'Tell me who you are first': 'Remplissez d’abord votre profil.', 'Another run of this tool': 'Une autre opération est en cours pour vous. Réessayez dans une minute.',
    'No verified route': 'Aucune démarche vérifiée pour ce lieu.', 'No request with reference': 'Demande inconnue.'}
REPONDUES = ('done', 'no_record', 'suppressed')
CLOS = ('done', 'no_record', 'suppressed', 'bounced')
TEMOIN_REFUS = 'Un espace témoin ne relance pas, ne porte pas plainte et ne réclame rien : son nom est inventé.'
LIBELLES = {'request': 'première demande', 'reminder': 'relance', 'final-notice': 'dernier avis', 'preuves': 'demande de preuves'}


class Refus(errors.Oops):
    """Un refus écrit ici, déjà en français."""


def dire(souci: errors.Oops) -> str:
    texte = str(souci)
    if isinstance(souci, Refus):
        return texte
    return next((fr for en, fr in EN_FRANCAIS.items() if en in texte), 'Le moteur s’est arrêté. Son message, en anglais : « ' + texte[:400] + ' »')


def libelle_fr(libelle: str) -> str:
    return LIBELLES.get(libelle, 'réponse au courtier')


def expediteur(state: Any, ref: str) -> str:
    return person.for_broker(state['profile'], state['brokers'][state['requests'][ref]['broker']])['email']


def est_temoin(dossier: Dossier) -> bool:
    return bool(dossier.reglage('temoin'))


def interdit_au_temoin(dossier: Dossier) -> None:
    if est_temoin(dossier):
        raise Refus(TEMOIN_REFUS)


def parties(dossier: Dossier) -> int:
    """Les sociétés à qui une première lettre est partie, ou l'est peut-être."""
    return len(dossier.lignes("SELECT DISTINCT ref FROM envois WHERE libelle = 'request' AND etat NOT IN ('pas_parti', 'refuse')"))


def verdict(dossier: Dossier, demande: Any) -> str:
    """Pour un témoin seulement : ce que vaut la réponse, sachant qu'il n'existe aucune donnée sur lui. Un signal, pas une preuve."""
    if not demande.get('sent_at'):
        return ''
    genres = {r['genre'] for r in dossier.lignes('SELECT genre FROM reponses WHERE ref = ?', demande['ref'])}
    for dit in ({demande['state']}, genres):  # ce que la personne a classé l'emporte sur la lecture automatique
        if dit & {'done', 'suppressed'}:
            return 'suspecte'
        if 'no_record' in dit:
            return 'coherente'
    if 'wants_id' in genres or demande['state'] == 'id_wall':
        return 'piece'
    if genres - {'received', 'delayed'} or demande['state'] in ('refused', 'bounced'):
        return 'lire'
    return 'silence' if demande['sent_at'] + 31 * clock.DAY < clock.now() else 'attente'


def file_attente(state: Any, dossier: Dossier) -> list[dict[str, Any]]:
    """Tout ce qui attend de partir, avec ce qui l'autorise ou non. Seule fonction qui en décide."""
    if not state['profile']:
        return []
    auto, ecartes, sortie = dossier.reglage('relances_auto', True), set(state.get('skip', ())), []
    retenus, temoin = tracker.held(state), est_temoin(dossier)
    for item in records.unsent(state):
        ref, libelle = item['ref'], item['label']
        if state['requests'][ref]['broker'] in ecartes or ref in retenus:
            continue
        if temoin and (libelle != 'request' or dossier.une("SELECT 1 FROM envois WHERE ref = ? AND libelle = 'request' AND etat = 'parti'", ref)):
            continue
        de = expediteur(state, ref)
        trace = empreinte(de, item['to'], item['subject'], item['body'])
        confirme = dossier.confirme(ref, libelle, trace)
        relance = libelle == 'reminder' and auto and dossier.premier_parti(ref, item['to'])
        sortie.append({**item, 'de': de, 'empreinte': trace, 'confirme': confirme, 'autorise': confirme or relance, 'relance_auto': relance,
                       'bloque': dossier.bloque(ref, libelle), 'libelle_fr': libelle_fr(libelle), 'cle': state['requests'][ref]['broker']})
    return sortie


def solder(state: Any, dossier: Dossier) -> None:
    """Après un arrêt : une intention restée ouverte est soldée si l'état prouve l'envoi, sinon la personne tranchera."""
    for envoi in dossier.lignes("SELECT * FROM envois WHERE etat = 'en_cours'"):
        demande = state['requests'].get(envoi['ref'])
        if envoi['libelle'] == 'request':
            parti = bool(demande and demande.get('sent_at') and demande['state'] != 'draft')
        else:
            parti = not any(m['ref'] == envoi['ref'] and m['label'] == envoi['libelle'] for m in state.get('mail', []))
        dossier.finir(envoi['id'], 'parti' if parti else 'incertain')


def charger_liste(state: Any) -> None:
    if not any(not cle.startswith('me-') for cle in state['brokers']):
        roster.load_brokers(state)
    else:
        roster.keep_current(state)


def selection(state: Any) -> set[str]:
    """Les sociétés dont une source montre qu'elles traitent des données là où vit la personne. Jamais « toute la liste »."""
    cles = set(courtiers.catalogue())
    with contextlib.suppress(errors.Oops):  # un lieu sans marché précis garde la liste Europe
        cles |= set(coverage.reviewed(coverage.market(state['profile'])))
    return {c for c in cles if c in state['brokers'] and not c.startswith(('app-', 'tel-'))}


def domaine_de(courtier: Any) -> str:
    return (urllib.parse.urlsplit(addresses.web_address(courtier.get('website')) or '').hostname or '').removeprefix('www.')


def sanction_de(courtier: Any) -> dict[str, str] | None:
    return courtiers.sanction(domaine_de(courtier))


def fiche(state: Any, cle: str) -> dict[str, Any]:
    courtier, ajout = state['brokers'].get(cle, {}), courtiers.catalogue().get(cle, {})
    return {'cle': cle, 'nom': courtier.get('name', cle), 'site': addresses.web_address(courtier.get('website')), 'source': ajout.get('evidence', ''), 'verifie_le': ajout.get('checked', ''), 'sanction': sanction_de(courtier),
            'genre': ajout.get('genre') or kinds.kind(cle, courtier), 'professionnel': bool(courtier.get('business')), 'ecarte': cle in state.get('skip', ())}


def plainte_possible(state: Any, dossier: Dossier, demande: Any) -> str:
    """'' tant qu'il est trop tôt ; 'possible' après un mois ; 'conseillee' après un refus, une relance sans effet, ou si la société a déjà été sanctionnée."""
    if est_temoin(dossier):
        return ''
    if demande['state'] in REPONDUES and laws.REGULATOR[demande['law']][0] and dossier.preuves_ignorees(demande['ref']):
        return 'possible'
    if demande['state'] in CLOS or not demande.get('sent_at') and demande['state'] != 'id_wall' or not laws.REGULATOR[demande['law']][0]:
        return ''
    if demande['state'] in ('refused', 'id_wall'):
        return 'conseillee'
    if not tracker.waiting_for_reply(demande) or demande['sent_at'] + 31 * clock.DAY > clock.now():
        return ''
    if sanction_de(state['brokers'][demande['broker']]):  # déjà sanctionnée : inutile d'attendre l'effet d'une relance
        return 'conseillee'
    en_file = any(m['ref'] == demande['ref'] for m in state.get('mail', []))
    return 'conseillee' if demande.get('reminded') and not en_file and demande['reminded'] + tracker.SILENCE_DAYS * clock.DAY < clock.now() else 'possible'


def resume_demande(state: Any, dossier: Dossier, demande: Any, attente: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    items = attente.get(demande['ref'], [])
    formulaire = records.form_waiting(demande)
    etat = 'formulaire à remplir' if formulaire else ETATS.get(demande['state'], demande['state'])
    if not regions.allowed(state, demande) and demande['state'] not in CLOS:
        etat = 'hors de votre zone, arrêtée'
    deposee = dossier.une('SELECT deposee_le FROM plaintes WHERE ref = ?', demande['ref'])
    return {'ref': demande['ref'], **fiche(state, demande['broker']), 'etat': etat, 'code_etat': 'form' if formulaire else demande['state'], 'clos': demande['state'] in CLOS,
            'envoyee_le': demande.get('sent_at') or 0, 'echeance': demande.get('due_at') or 0,
            'en_retard': bool(tracker.waiting_for_reply(demande) and demande.get('due_at') and demande['due_at'] < clock.now()),
            'attend_confirmation': any(not i['autorise'] and not i['bloque'] for i in items), 'attend_envoi': any(i['autorise'] and not i['bloque'] for i in items),
            'plainte': '' if deposee else plainte_possible(state, dossier, demande), 'plainte_deposee_le': deposee['deposee_le'] if deposee else 0,
            'verdict': verdict(dossier, demande) if est_temoin(dossier) else ''}


# Actions. Chacune reçoit l'état, le dossier et ses arguments ; l'état est enregistré ensuite, sauf pour les lectures.

def vue(state: Any, dossier: Dossier) -> dict[str, Any]:
    file = file_attente(state, dossier)
    attente: dict[str, list[dict[str, Any]]] = {}
    for item in file:
        attente.setdefault(item['ref'], []).append(item)
    demandes = [resume_demande(state, dossier, d, attente) for d in state['requests'].values()]
    demandes.sort(key=lambda d: (d['clos'], d['nom'].lower()))
    for item in file:
        item['fiche'] = fiche(state, item['cle'])
    return {'temoin': est_temoin(dossier), 'profil': state['profile'], 'demandes': demandes, 'file': file, 'professionnels': bool(state.get('business')),
            'formulaires': [{'ref': d['ref'], **fiche(state, d['broker']), 'page': addresses.form_url(state['brokers'][d['broker']]), 'texte': d['body']}
                            for d in records.forms_waiting(state)] if state['profile'] else [],
            'incertains': dossier.lignes("SELECT * FROM envois WHERE etat = 'incertain' ORDER BY debut"),
            'envois_faits': any(d.get('sent_at') for d in state['requests'].values()), 'envoyes_24h': dossier.envoyes_24h()}


def profil(state: Any, dossier: Dossier, nom: str, courriel: str, autres: str = '', ville: str = '', region: str = '', pays: str = '', lieu: str = 'france', reponse_seule: bool = False) -> dict[str, Any]:
    ancien = state.get('profile') or {}
    person.set_profile(state, nom, courriel, ville, region, pays, lieu, autres, reponse_seule, ancien.get('alias_domain', ''), ancien.get('own_domain', ''))
    # Une lettre réécrite change d'empreinte : sa confirmation ne vaut plus.
    return {'lettres_reecrites': len(tracker.redraft(state))}


def preparer(state: Any, dossier: Dossier, limite: int = 200, professionnels: bool | None = None, cles: list[str] | None = None) -> dict[str, Any]:
    person.need_profile(state)
    charger_liste(state)
    if professionnels is not None:
        roster.business(state, professionnels)
    deja: set[str] = set()
    if est_temoin(dossier):
        deja = {d['broker'] for d in state['requests'].values()}  # une seule demande par société, jamais de nouveau tour
        limite = min(limite, TEMOIN_EN_TOUT - len(state['requests']))
        if limite <= 0:
            raise Refus(f'Un témoin écrit à {TEMOIN_EN_TOUT} sociétés au plus.')
    if cles is None:
        voulues = selection(state) - deja
        faites = tracker.prepare(state, limite, keys=voulues)
        reste = limite - len(faites) if est_temoin(dossier) else limite  # le maximum d'un témoin compte aussi les formulaires
        faites += tracker.prepare(state, reste, forms=True, keys=voulues) if reste > 0 else []
    else:
        faites = []
        for cle in cles:
            if cle in state['brokers'] and not cle.startswith(('app-', 'tel-')) and cle not in deja and (not est_temoin(dossier) or len(faites) < limite):  # nommée en entier : c'est ce que le moteur demande pour écrire à elle seule
                nom = state['brokers'][cle]['name']
                faites += tracker.prepare(state, 1, nom, keys={cle}) or tracker.prepare(state, 1, nom, forms=True, keys={cle})
    return {'preparees': [{'ref': d['ref'], 'nom': state['brokers'][d['broker']]['name'], 'formulaire': d.get('via') == 'form'} for d in faites]}


def chercher(state: Any, dossier: Dossier, texte: str = '') -> dict[str, Any]:
    person.need_profile(state)
    charger_liste(state)
    voulu, choisies = texte.strip().lower(), selection(state)
    demandees = {d['broker'] for d in state['requests'].values()}
    trouvees = [{**fiche(state, c), 'conseille': c in choisies, 'deja_demande': c in demandees} for c, b in regions.available(state).items()
                if voulu in b['name'].lower() and not c.startswith(('app-', 'tel-')) and not b.get('left_out') and laws.covers(state['profile']['place'], b, c) and (voulu or c in choisies)]
    return {'courtiers': sorted(trouvees, key=lambda f: (not f['conseille'], f['nom'].lower()))[:100],
            'domaines': sorted({domaine_de(b) for b in regions.available(state).values()} - {''})}


def ecarter(state: Any, dossier: Dossier, cle: str, retablir: bool = False) -> dict[str, Any]:
    if cle not in state['brokers']:
        raise Refus('Ce courtier n’est pas dans la liste.')
    exclus = set(state.get('skip', ()))
    state['skip'] = sorted(exclus - {cle} if retablir else exclus | {cle})
    if not retablir:  # une demande jamais partie disparaît ; une demande partie garde son histoire
        for ref in [r for r, d in state['requests'].items() if d['broker'] == cle and tracker.not_gone_out(d)]:
            del state['requests'][ref]
    return {'nom': state['brokers'][cle]['name'], 'ecarte': not retablir}


def demande(state: Any, dossier: Dossier, ref: str) -> dict[str, Any]:
    if ref not in state['requests']:
        raise Refus('Demande inconnue.')
    d = state['requests'][ref]
    file = [i for i in file_attente(state, dossier) if i['ref'] == ref]
    return {**resume_demande(state, dossier, d, {ref: file}), 'objet': d['subject'], 'corps': d['body'], 'file': file, 'reference_courtier': addresses.printable(d.get('their_ref', '')),
            'recommande': dossier.une('SELECT * FROM recommandes WHERE ref = ?', ref), 'preuves_possibles': preuves_possibles(state, dossier, d),
            'page': addresses.form_url(state['brokers'][d['broker']]), 'destinataire': state['brokers'][d['broker']].get('email', ''),
            'envois': dossier.lignes('SELECT libelle, destinataire, debut, etat FROM envois WHERE ref = ? ORDER BY debut', ref),
            'reponses': dossier.lignes('SELECT genre, objet, recu FROM reponses WHERE ref = ? ORDER BY recu', ref)}


def preuves_possibles(state: Any, dossier: Dossier, d: Any) -> bool:
    """Une fois par demande, quand la société dit avoir répondu et qu'elle a une adresse e-mail."""
    return bool(not est_temoin(dossier) and d['state'] in REPONDUES and d['law'] in laws.EU_LETTER and d.get('sent_at') and state['brokers'][d['broker']].get('email') and regions.allowed(state, d)
                and not any(m['ref'] == d['ref'] and m['label'] == 'preuves' for m in state.get('mail', []))
                and not dossier.une("SELECT 1 FROM envois WHERE ref = ? AND libelle = 'preuves' AND etat != 'pas_parti'", d['ref']))


def demander_preuves(state: Any, dossier: Dossier, ref: str) -> dict[str, Any]:
    """Prépare la lettre. Comme toute lettre hors relance, elle attend la confirmation de la personne."""
    interdit_au_temoin(dossier)
    d = state['requests'].get(ref)
    if not d or not preuves_possibles(state, dossier, d):
        raise Refus('La demande de preuves se fait une fois, quand la société dit avoir répondu à votre demande par e-mail.')
    profil_, courtier = person.need_profile(state), state['brokers'][d['broker']]
    objet, corps = (lettres_fr.preuves if adaptateur.francophone(courtier) else lettres_fr.preuves_en)(profil_, courtier, d)
    records.queue(state, profil_, courtier, ref, 'preuves', objet, corps)
    return {'ref': ref, 'nom': courtier['name']}


def historique(dossier: Dossier, d: Any) -> list[tuple[float, str]]:
    faits: list[tuple[float, str]] = [(d['sent_at'], 'envoi de ma demande' + (' par le formulaire de la société' if d.get('via') == 'form' else ' par e-mail'))] if d.get('sent_at') else []
    faits += [(e['debut'], {'reminder': 'envoi d’une relance', 'final-notice': 'envoi d’un dernier avis', 'preuves': 'demande écrite de précisions sur les mesures prises'}.get(e['libelle'], 'envoi d’une réponse à la société'))
              for e in dossier.lignes("SELECT * FROM envois WHERE ref = ? AND etat = 'parti' AND libelle != 'request'", d['ref'])]
    faits += [(r['recu'], 'réponse reçue de la société') for r in dossier.lignes('SELECT recu FROM reponses WHERE ref = ?', d['ref'])]
    faits += [(r['poste_le'], 'mise en demeure par lettre recommandée' + (' n° ' + r['numero'] if r['numero'] else '')) for r in dossier.lignes('SELECT * FROM recommandes WHERE ref = ?', d['ref'])]
    return faits


def recommande(state: Any, dossier: Dossier, ref: str) -> dict[str, Any]:
    """La mise en demeure à poster soi-même. Possible quand une plainte le serait aussi."""
    interdit_au_temoin(dossier)
    d = state['requests'].get(ref)
    if not d or not plainte_possible(state, dossier, d) or d['law'] not in laws.EU_LETTER:
        raise Refus('Il est trop tôt : la société a un mois pour répondre, à compter de la réception.')
    courtier = state['brokers'][d['broker']]
    etat = 'preuves' if d['state'] in REPONDUES else 'refus' if d['state'] in ('refused', 'id_wall') else 'silence'
    siege = courtiers.adresse_postale(domaine_de(courtier))
    return {'ref': ref, 'nom': courtier['name'], 'site': addresses.web_address(courtier.get('website')), 'francophone': adaptateur.francophone(courtier), 'siege': siege,
            'texte': lettres_fr.mise_en_demeure(state['profile'], courtier, d, historique(dossier, d), etat, siege)}


def plainte(state: Any, dossier: Dossier, ref: str) -> dict[str, Any]:
    interdit_au_temoin(dossier)
    if ref not in state['requests']:
        raise Refus('Demande inconnue.')
    d = state['requests'][ref]
    if not plainte_possible(state, dossier, d):
        raise Refus('Il est trop tôt : la société a un mois pour répondre, à compter de la réception.')
    courtier = state['brokers'][d['broker']]
    autorite, comment = laws.REGULATOR[d['law']]
    cnil = d['law'] == 'fr_gdpr'
    return {'ref': ref, 'nom': courtier['name'], 'autorite': 'CNIL' if cnil else autorite, 'comment': '' if cnil else comment, 'cnil': cnil,
            'texte': lettres_fr.plainte(state['profile'], courtier, d, historique(dossier, d), d['state'] in REPONDUES)}


def envoyer(state: Any, dossier: Dossier, plafond: int) -> dict[str, Any]:
    """N'envoie que ce que file_attente autorise, dans la limite du plafond. L'intention précède chaque envoi."""
    person.need_profile(state)
    solder(state, dossier)
    plafond = min(plafond, dossier.reglage('plafond', 20))
    if est_temoin(dossier):
        plafond = min(plafond, TEMOIN_PAR_JOUR)
    ouverts: dict[tuple[str, str], int] = {}
    issues: dict[str, Any] = {'parties': 0, 'refusees': 0, 'plafond_atteint': False, 'arret': ''}
    envoyer_smtp = outbound.smtp_send

    def choisis(*_: Any, **__: Any) -> list[dict[str, Any]]:
        file = [i for i in file_attente(state, dossier) if i['autorise'] and not i['bloque']]
        file.sort(key=lambda i: (bool(state['requests'][i['ref']].get('send_refused')), i['label'] == 'request'))
        place = plafond - dossier.envoyes_24h()
        if est_temoin(dossier):
            place = min(place, TEMOIN_EN_TOUT - parties(dossier))
        return [{c: i[c] for c in ('ref', 'label', 'subject', 'body', 'to', 'broker')} for i in file[:max(0, place)]]

    def smtp(profile: Any, items: Any, password: Any = None, sent: Any = None) -> None:
        def suivis() -> Any:
            for item in items:
                trace = empreinte(item['sender'], item['to'], item['subject'], item['body'])
                envoi = dossier.commencer(item['ref'], item['label'], item['to'], trace, plafond)
                if envoi is None:
                    issues['plafond_atteint'] = True
                    return
                ouverts[item['ref'], item['label']] = envoi
                yield item

        def accepte(item: Any, bounced: bool = False, refused: str = '') -> None:
            sent(item, bounced=bounced, refused=refused)  # le moteur enregistre son état d'abord
            dossier.finir(ouverts.pop((item['ref'], item['label'])), 'refuse' if refused or bounced else 'parti')
            issues['refusees' if refused or bounced else 'parties'] += 1
        try:
            envoyer_smtp(profile, suivis(), password, accepte)
        except (smtplib.SMTPResponseException, smtplib.SMTPRecipientsRefused):
            for envoi in ouverts.values():  # le serveur a répondu non : la lettre n'est pas partie
                dossier.finir(envoi, 'pas_parti')
            ouverts.clear()
            raise

    tracker.send_queue, outbound.smtp_send = choisis, smtp
    try:
        restantes = [i for i in file_attente(state, dossier) if i['autorise'] and not i['bloque']]
        if restantes and dossier.envoyes_24h() >= plafond:
            issues['plafond_atteint'] = True
        elif restantes:
            tracker.send_all(state, plafond)
    except errors.Oops as souci:  # le compte de ce qui est parti compte autant que la raison de l'arrêt
        issues['arret'] = dire(souci)
    finally:
        for envoi in ouverts.values():  # coupure sans réponse du serveur : on ne sait pas
            dossier.finir(envoi, 'incertain')
    issues['plafond_atteint'] = issues['plafond_atteint'] or not issues['arret'] and len(restantes) > issues['parties'] + issues['refusees']
    return issues


def trancher(state: Any, dossier: Dossier, envoi: int, parti: bool) -> dict[str, Any]:
    ligne = dossier.une("SELECT * FROM envois WHERE id = ? AND etat = 'incertain'", envoi)
    if not ligne:
        raise Refus('Cet envoi est déjà réglé.')
    if parti:
        with contextlib.suppress(errors.Oops):
            tracker.record_sent(state, [ligne['ref'] + (':' + ligne['libelle'] if ligne['libelle'] != 'request' else '')])
        storage.save(state)
    dossier.finir(envoi, 'parti' if parti else 'pas_parti')
    return {}


def marquer_envoye(state: Any, dossier: Dossier, ref: str, libelle: str = 'request') -> dict[str, Any]:
    """La personne a rempli le formulaire ou envoyé la lettre elle-même."""
    item = next((i for i in file_attente(state, dossier) if i['ref'] == ref and i['label'] == libelle), None)
    if est_temoin(dossier):
        if libelle != 'request' or state['requests'].get(ref, {}).get('sent_at'):
            raise Refus(TEMOIN_REFUS)
        if dossier.envoyes_24h() >= TEMOIN_PAR_JOUR or parties(dossier) >= TEMOIN_EN_TOUT:
            raise Refus(f'Un témoin écrit à {TEMOIN_PAR_JOUR} sociétés par jour et {TEMOIN_EN_TOUT} en tout, au plus.')
    fait = tracker.record_sent(state, [ref + (':' + libelle if libelle != 'request' else '')])
    if not fait:
        raise Refus('Rien n’attend pour cette demande.')
    if item:
        dossier.base.execute("INSERT INTO envois (ref, libelle, destinataire, empreinte, debut, fin, etat) VALUES (?, ?, ?, ?, ?, ?, 'parti')",
                             (ref, libelle, item['to'], item['empreinte'], clock.now(), clock.now()))
    return {}


def lire_boite(state: Any, dossier: Dossier) -> dict[str, Any]:
    person.need_profile(state)
    trouve = inbound.inbox(state)
    if est_temoin(dossier):
        sans_suite(state)
    with dossier.ecriture() as base:
        for r in trouve:
            base.execute('INSERT INTO reponses (ref, courtier, genre, objet, recu) VALUES (?, ?, ?, ?, ?)',
                         (r['ref'], r['broker'], r['kind'], addresses.printable(r.get('subject') or '')[:200], clock.now()))
    return {'lues': len(trouve)}


def sans_suite(state: Any) -> None:
    """Le moteur prépare parfois une réponse au courtier : pour un témoin, elle est écartée, pas seulement cachée."""
    records.clear_mail(state, lambda m: m['label'] != 'request', sent=False)
    for demande in state['requests'].values():
        if demande.get('sent_at') and demande['state'] in ('form', 'form_followup'):  # « passez par notre formulaire » est aussi une suite
            demande['body'] = demande.pop('email_body', demande['body'])
            demande['state'] = 'answered'
            demande.pop('via', None)


def devenir_temoin(state: Any, dossier: Dossier) -> dict[str, Any]:
    """Sans retour. Seulement avant tout envoi ; ce qui était préparé sous le vrai nom est effacé."""
    if est_temoin(dossier):
        raise Refus('Cet espace est déjà un témoin.')
    if any(d.get('sent_at') for d in state['requests'].values()) or dossier.une("SELECT 1 FROM envois WHERE etat != 'pas_parti'"):
        raise Refus('Des lettres sont déjà parties d’ici : les vraies demandes se mélangeraient au test. Ouvrez un autre compte pour le témoin.')
    state['requests'], state['mail'], state['profile'] = {}, [], {}
    with dossier.ecriture() as base:
        dossier.regler('temoin', clock.now())
        dossier.regler('relances_auto', False)
        base.execute("DELETE FROM reglages WHERE cle = 'messagerie'")
        for table in ('confirmations', 'constats', 'surveilles'):
            base.execute('DELETE FROM ' + table)
    return {}


def classer(state: Any, dossier: Dossier, ref: str, issue: str) -> dict[str, Any]:
    """La personne a lu la réponse elle-même et dit ce qu'elle vaut."""
    if issue not in ('done', 'no_record', 'suppressed', 'refused') or ref not in state['requests'] or not state['requests'][ref].get('sent_at'):
        raise Refus('Choix impossible pour cette demande.')
    records.clear_mail(state, lambda m: m['ref'] == ref, sent=False)
    state['requests'][ref]['state'] = issue
    records.log(state['requests'][ref], 'Closed by hand: ' + issue + '.')
    return {}


def ecarter_courrier(state: Any, dossier: Dossier, ref: str, libelle: str) -> dict[str, Any]:
    if libelle == 'request' or not records.clear_mail(state, lambda m: m['ref'] == ref and m['label'] == libelle, sent=False):
        raise Refus('Ce courrier n’attend plus.')
    return {}


def relancer(state: Any, dossier: Dossier) -> dict[str, Any]:
    interdit_au_temoin(dossier)
    person.need_profile(state)
    charger_liste(state)
    return {'relances': len(tracker.chase(state)['reminders'])}


def tester_messagerie(state: Any, dossier: Dossier) -> dict[str, Any]:
    """Se connecte aux deux serveurs et repart. N'envoie rien, ne lit rien."""
    from fuck_data_brokers import mailsettings
    profil_ = person.need_profile(state)
    options = mailsettings.endpoint(profil_, 'SMTP')
    contexte = mailsettings.context(options)
    with (smtplib.SMTP_SSL(options['host'], options['port'], local_hostname='localhost', timeout=20, context=contexte) if options['implicit']
          else smtplib.SMTP(options['host'], options['port'], local_hostname='localhost', timeout=20)) as serveur:
        if not options['implicit']:
            serveur.starttls(context=contexte)
        serveur.login(options['user'], mailsettings.password(profil_, 'SMTP', options))
    options = mailsettings.endpoint(profil_, 'IMAP')
    with inbound.reach(None, options['host'], options) as boite:
        boite.login(options['user'], mailsettings.password(profil_, 'IMAP', options))
    return {}


def courtier_du_site(state: Any, dossier: Dossier, domaine: str) -> dict[str, Any]:
    """Le courtier connu qui tient ce site, s'il y en a un à qui le moteur peut écrire depuis ce lieu."""
    person.need_profile(state)
    charger_liste(state)
    voulu = domaine.lower().removeprefix('www.')
    for cle, courtier in regions.available(state).items():
        hotes = {(urllib.parse.urlsplit(addresses.web_address(courtier.get(c)) or '').hostname or '').removeprefix('www.') for c in ('website', 'rights_url')} - {''}
        if any(voulu == h or voulu.endswith('.' + h) for h in hotes) and not courtier.get('left_out') and laws.covers(state['profile']['place'], courtier, cle):
            return fiche(state, cle)
    return {}


def lire_fiche(state: Any, dossier: Dossier, cle: str) -> dict[str, Any]:
    """Le courtier, sous un nom et un domaine sûrs, et ce que la personne a déjà vécu avec lui."""
    charger_liste(state)
    if cle not in state['brokers']:
        raise Refus('Ce courtier n’est pas dans la liste.')
    return {**fiche(state, cle), 'domaine': domaine_de(state['brokers'][cle]),
            'vecu': dossier.lignes('SELECT genre, recu FROM reponses WHERE courtier = ? ORDER BY recu DESC, id DESC LIMIT 20', cle)}


LECTURES = {'fiche': lire_fiche, 'courtier_du_site': courtier_du_site, 'vue': vue, 'demande': demande, 'plainte': plainte, 'recommande': recommande, 'tester_messagerie': tester_messagerie}
ECRITURES = {'profil': profil, 'preparer': preparer, 'chercher': chercher, 'ecarter': ecarter, 'envoyer': envoyer, 'trancher': trancher, 'marquer_envoye': marquer_envoye,
             'lire_boite': lire_boite, 'classer': classer, 'ecarter_courrier': ecarter_courrier, 'relancer': relancer, 'demander_preuves': demander_preuves,
             'devenir_temoin': devenir_temoin}


def executer(action: str, args: dict[str, Any]) -> Any:
    chemin = Path(os.environ['FDB_HOME']).parent
    if action in LECTURES:  # l'état est remplacé d'un coup à chaque enregistrement : une lecture n'attend pas la fin d'un envoi
        with Dossier(chemin) as dossier:
            adaptateur.TEMOIN = est_temoin(dossier)
            return LECTURES[action](storage.load(), dossier, **args)
    with storage.one_at_a_time(60), Dossier(chemin) as dossier:
        state = storage.load()
        adaptateur.TEMOIN = est_temoin(dossier)
        try:
            resultat = ECRITURES[action](state, dossier, **args)
        except errors.Oops:
            if action in ('envoyer', 'lire_boite'):  # ce qui a été fait avant l'arrêt reste acquis
                storage.save(state)
            raise
        storage.save(state)
        return resultat


def messagerie(reglages: dict[str, str]) -> None:
    noms = {'smtp_hote': 'FDB_SMTP_HOST', 'smtp_port': 'FDB_SMTP_PORT', 'smtp_securite': 'FDB_SMTP_SECURITY', 'imap_hote': 'FDB_IMAP_HOST', 'imap_port': 'FDB_IMAP_PORT',
            'imap_securite': 'FDB_IMAP_SECURITY', 'utilisateur': 'FDB_SMTP_USER', 'mot_de_passe': 'FDB_SMTP_PASS', 'ca': 'FDB_MAIL_CA_FILE'}
    for cle, variable in noms.items():
        if reglages.get(cle):
            os.environ[variable] = str(reglages[cle])


def main() -> None:
    sortie, sys.stdout = sys.stdout, sys.stderr  # rien d'autre que la réponse ne sort
    os.umask(0o077)
    try:
        ordre = json.load(sys.stdin)
        messagerie(ordre.get('messagerie') or {})
        adaptateur.installer()
        reponse = {'ok': True, 'resultat': executer(ordre['action'], ordre.get('args') or {})}
    except smtplib.SMTPAuthenticationError:
        reponse = {'ok': False, 'code': 'identifiants', 'erreur': 'Votre messagerie refuse ce mot de passe. Il faut un mot de passe d’application.'}
    except (smtplib.SMTPException, imaplib.IMAP4.error, OSError) as souci:
        reponse = {'ok': False, 'code': 'messagerie', 'erreur': 'La messagerie n’a pas répondu comme prévu (' + type(souci).__name__ + ').'}
    except errors.Oops as souci:
        reponse = {'ok': False, 'code': 'moteur', 'erreur': dire(souci)}
    sortie.write(json.dumps(reponse, ensure_ascii=False))
    sortie.flush()


if __name__ == '__main__':
    main()
