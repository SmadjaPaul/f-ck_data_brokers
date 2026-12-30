"""L'interface web, en français, faite pour le téléphone. Sans JavaScript : le HTML du serveur suffit."""

from __future__ import annotations

import calendar
import re
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markupsafe import Markup, escape
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import FormData, QueryParams
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import fiches, pivots
from .actions import Actions
from .autorisation import Registre
from .comptes import NIVEAUX, SESSION, Comptes, Session
from .config import Config
from .dossier import TEMOIN_PAR_JOUR
from .erreurs import Interdit, Souci
from .fond import Fond
from .identite import Identite
from .lettres_fr import date
from .metriques import Metriques
from .radar.service import CHOIX, CONTENUS

ICI = Path(__file__).parent
LIEUX = {'france': 'France', 'eu': 'Autre pays de l’Union européenne, Norvège, Islande ou Liechtenstein', 'spain': 'Espagne', 'austria': 'Autriche', 'netherlands': 'Pays-Bas',
         'sweden': 'Suède', 'uk': 'Royaume-Uni', 'switzerland': 'Suisse'}
REPONSES = {'done': 'dit avoir supprimé vos données', 'no_record': 'dit ne rien avoir sur vous', 'suppressed': 'dit avoir enregistré votre opposition', 'refused': 'refuse',
            'wants_id': 'demande une pièce d’identité', 'wants_details': 'demande des précisions', 'use_form': 'renvoie vers un formulaire', 'click_link': 'demande de cliquer sur un lien',
            'received': 'accuse réception', 'bounced': 'adresse invalide', 'delayed': 'livraison retardée', 'unconfirmed': 'expéditeur non vérifié, à lire vous-même',
            'stranger': 'expéditeur inconnu, à lire vous-même'}
A_LIRE = 'à lire vous-même'
GENRES = {'people-search': 'annuaires et recherche de personnes', 'public-records': 'registres publics', 'marketing': 'fichiers de prospection', 'advertising': 'publicité en ligne',
          'location': 'localisation', 'work-contacts': 'contacts professionnels', 'risk': 'solvabilité et fraude', 'health': 'santé', 'platform': 'plateformes', 'other': 'autres', 'unsorted': 'non classés'}
# « same-origin » et pas « no-referrer » : avec ce dernier, un navigateur envoie « Origin: null » avec les formulaires, et tous seraient refusés.
ENTETES = {
    'content-security-policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()'}

# Présentation : une société qui détient des données est un fantôme. Ces mots sont les seuls pour dire où il en est.
MOTS = {'repere': 'Repéré', 'pret': 'Prêt à partir', 'chasse': 'En chasse', 'reponse': 'Il a répondu', 'attrape': 'Attrapé', 'coriace': 'Coriace', 'grands': 'Aux grands moyens'}
ETAT_MOT = {'draft': 'repere', 'form': 'repere', 'form_blocked': 'repere', 'sent': 'chasse', 'acknowledged': 'reponse', 'answered': 'reponse', 'form_followup': 'reponse',
            'done': 'attrape', 'no_record': 'attrape', 'suppressed': 'attrape', 'refused': 'coriace', 'bounced': 'coriace', 'id_wall': 'coriace'}
GRAVITES = {3: 'Important', 2: 'À regarder', 1: 'Pas pressé'}


# Espace témoin : ce que vaut la réponse. Mot court, pastille (classe et fantôme existants), phrase.
VERDICTS = {'coherente': ('Réponse cohérente', 'attrape', 'Il dit n’avoir rien sur vous. C’est la réponse attendue.'),
            'suspecte': ('Réponse suspecte', 'coriace', 'Il répond comme s’il avait eu des données. C’est peut-être une réponse automatique : un signal, pas une preuve.'),
            'silence': ('Silence', 'coriace', 'Un mois a passé sans réponse.'),
            'attente': ('Pas encore de réponse', 'chasse', 'La lettre est partie. On attend.'),
            'piece': ('Demande une pièce', 'grands', 'Il réclame une pièce d’identité. Un témoin n’en envoie jamais.'),
            'lire': ('À lire vous-même', 'reponse', 'Sa réponse ne se classe pas seule. Lisez-la dans votre boîte.')}


def pluriel(nombre: int, un: str, plusieurs: str) -> str:
    return f'{nombre} {un if nombre < 2 else plusieurs}'


def etat_fantome(d: dict[str, Any]) -> str:
    if d['plainte_deposee_le']:
        return 'grands'
    if d['etat'].startswith('hors de votre zone'):
        return 'coriace' if d['envoyee_le'] else 'repere'
    mot = ETAT_MOT.get(d['code_etat'], 'repere')
    if mot == 'repere' and d['envoyee_le']:
        return 'reponse'
    if mot == 'repere' and d['attend_envoi'] and not d['attend_confirmation']:
        return 'pret'
    if mot == 'chasse' and (d['en_retard'] or d['plainte']) or mot == 'reponse' and not d['attend_confirmation'] and (d['en_retard'] or d['plainte'] == 'conseillee'):
        return 'coriace'
    return mot


def a_faire(d: dict[str, Any]) -> str:
    """La seule action conseillée pour un fantôme ; '' quand il n'y a qu'à attendre."""
    mot = etat_fantome(d)
    if mot == 'grands' or d['etat'].startswith('hors de votre zone'):
        return ''
    if d.get('verdict') in ('suspecte', 'coherente', 'piece'):
        return ''
    if d.get('verdict') == 'lire':
        return 'reponse'
    if d['attend_confirmation']:
        return 'confirmer'
    if d['code_etat'] == 'form':
        return 'formulaire'
    if mot == 'coriace' and d['plainte']:
        return 'plainte'
    return 'reponse' if mot == 'reponse' else ''


def phrase(d: dict[str, Any]) -> str:
    mot, code = etat_fantome(d), d['code_etat']
    if d.get('verdict'):
        return VERDICTS[d['verdict']][2]
    if d['etat'].startswith('hors de votre zone'):
        return 'Hors de votre zone : la chasse est arrêtée.'
    if mot == 'grands':
        return f'Plainte déposée le {date(d["plainte_deposee_le"])}. L’autorité prend le relais.'
    if mot == 'attrape':
        return {'done': 'Bien joué ! Il dit avoir effacé vos données.', 'no_record': 'Bien joué ! Il dit ne rien avoir sur vous.'}.get(code, 'Bien joué ! Il dit avoir noté votre opposition.')
    if mot == 'coriace':
        return {'refused': 'Il refuse. Vous pouvez aller plus loin.', 'id_wall': 'Il réclame une pièce d’identité.', 'bounced': 'Son adresse e-mail ne marche pas.'}.get(code, 'Il ne répond pas dans les temps.')
    if code == 'form':
        return 'Ce fantôme n’accepte que son propre formulaire.'
    if code == 'form_blocked':
        return 'La chasse à ce fantôme est en pause.'
    if mot == 'reponse':
        return 'Il a répondu. Votre suite attend votre accord.' if d['attend_confirmation'] else 'Il a répondu, mais ce n’est pas fini.'
    if mot == 'pret':
        return 'Vous avez confirmé. La lettre attend son départ.'
    if mot == 'chasse':
        return f'Lettre envoyée le {date(d["envoyee_le"])}. On attend sa réponse.'
    return 'Sa lettre est prête. Rien n’est encore parti.'


def trier_fantomes(demandes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Ce qui demande une action d'abord, les attrapés à la fin."""
    rang = {'plainte': 0, 'confirmer': 1, 'formulaire': 2, 'reponse': 3}
    attente = {'coriace': 4, 'repere': 5, 'pret': 6, 'chasse': 7, 'reponse': 3, 'grands': 8, 'attrape': 9}
    return sorted(demandes, key=lambda d: (rang.get(a_faire(d), attente[etat_fantome(d)]), d['nom'].lower()))


def prochaine_action(etat: dict[str, Any], radar: dict[str, Any]) -> dict[str, str]:
    """La plus utile, et une seule. 'cle' dit laquelle, pour ne pas la répéter dessous."""
    def action(cle: str, titre: str, texte: str, lien: str = '', bouton: str = '') -> dict[str, str]:
        return {'cle': cle, 'titre': titre, 'texte': texte, 'lien': lien, 'bouton': bouton}
    if not etat['profil']:
        if etat['temoin']:
            return action('profil', 'Donnez un nom au témoin', 'Un nom inventé et une boîte mail neuve.', '/profil', 'Remplir le profil')
        return action('profil', 'Commencez par votre profil', 'Pour chasser les fantômes, il faut votre nom.', '/profil', 'Remplir mon profil')
    if not etat['messagerie_prete']:
        return action('boite', 'Reliez votre boîte mail', 'Vos lettres partiront de votre adresse.', '/messagerie', 'Relier ma boîte')
    if not etat['demandes']:
        return action('reperer', 'Repérez les fantômes', 'Les lettres sont écrites pour vous. Rien ne part.')
    if etat['incertains']:
        return action('incertains', 'Une lettre est-elle partie ?', 'Un envoi a été coupé. Dites-nous ce qui s’est passé.', '/envois', 'Vérifier')
    nombre = sum(not i['autorise'] and not i['bloque'] for i in etat['file'])
    if nombre:
        return action('confirmer', 'Confirmez la chasse', pluriel(nombre, 'lettre attend', 'lettres attendent') + ' votre accord.', '/envois', 'Relire les lettres')
    if etat['formulaires']:
        return action('formulaires', 'Un formulaire à remplir', f'{etat["formulaires"][0]["nom"]} préfère son propre formulaire.', '/formulaires', 'Voir le formulaire')
    coriace = next((d for d in trier_fantomes(etat['demandes']) if a_faire(d) == 'plainte'), None)
    if coriace:
        return action('coriace', 'Un fantôme coriace', f'{coriace["nom"]} mérite les grands moyens.', '/demandes/' + quote(coriace['ref'], safe=''), 'Voir ce fantôme')
    if any(k['etape'] == 'trier' for k in radar['constats']):
        return action('traces', 'Une trace à trier', 'Dites si elle parle bien de vous.', '/radar', 'Regarder la trace')
    if any(not r['lu'] for r in etat['reponses']):
        return action('reponses', 'Un fantôme a répondu', 'Jetez un œil à sa réponse.', '/reponses', 'Lire la réponse')
    if any(k['etape'] in ('decider', 'faire') for k in radar['constats']):
        return action('traces', 'Une trace attend votre choix', 'Vous décidez quoi en faire.', '/radar', 'Voir les traces')
    return action('rien', 'Rien à faire, la maison est calme', 'Revenez quand vous voulez.')


class Contexte:
    """Une requête d'une personne connectée. Ses actions ne connaissent que son compte."""

    def __init__(self, web: Web, session: Session, champs: FormData | QueryParams, chemin: dict[str, Any]) -> None:
        self.web, self.session, self.champs, self.chemin = web, session, champs, chemin
        self.actions = Actions(web.comptes, session.compte, 'personne')

    def texte(self, nom: str) -> str:
        return str(self.champs.get(nom) or '')

    def nombre(self, nom: str) -> int:
        try:
            return int(self.texte(nom))
        except ValueError:
            raise Souci('Un nombre est attendu.') from None

    def rendre(self, modele: str, statut: int = 200, **valeurs: Any) -> Response:
        return self.web.rendre(modele, statut, temoin=self.actions.temoin(), session=self.session, message=self.web.reprendre_message(self.session), en_cours=self.web.fond.en_cours(self.session.compte.id), **valeurs)


# Pages

def accueil(c: Contexte) -> Response:
    etat = c.actions.etat()
    radar = c.actions.radar()
    compte = {'a_confirmer': sum(not i['autorise'] and not i['bloque'] for i in etat['file']), 'a_partir': sum(i['autorise'] and not i['bloque'] for i in etat['file']),
              'attrapes': sum(etat_fantome(d) == 'attrape' for d in etat['demandes']), 'reponses': sum(not r['lu'] for r in etat['reponses']),
              'coriaces': sum(etat_fantome(d) == 'coriace' for d in etat['demandes']), 'constats': sum(k['etape'] in ('trier', 'decider', 'faire') for k in radar['constats'])}
    return c.rendre('accueil.html', etat=etat, compte=compte, radar=radar, suite=prochaine_action(etat, radar))


def profil(c: Contexte) -> Response:
    return c.rendre('profil.html', profil=c.actions.etat()['profil'] or {}, lieux=LIEUX, erreur='')


def courtiers(c: Contexte) -> Response:
    etat = c.actions.etat()
    trouves = c.actions.chercher(c.texte('q')[:100]) if etat['profil'] else {'courtiers': [], 'a_faire_soi_meme': []}
    return c.rendre('courtiers.html', etat=etat, courtiers=trouves['courtiers'], sites=trouves['a_faire_soi_meme'], q=c.texte('q')[:100])


def _fiche(c: Contexte, statut: int = 200, saisie: dict[str, str] | None = None, erreur: str = '') -> Response:
    return c.rendre('fiche.html', statut, f=c.actions.fiche_courtier(c.chemin['cle']), obstacles=fiches.OBSTACLES, saisie=saisie or {}, erreur=erreur)


def fiche(c: Contexte) -> Response:
    return _fiche(c)


def envois(c: Contexte) -> Response:
    etat = c.actions.etat()
    noms = {d['ref']: d['nom'] for d in etat['demandes']}
    a_confirmer = [i for i in etat['file'] if not i['autorise'] and not i['bloque']]
    profil_ = etat['profil'] or {}
    autres = [a.strip() for a in str(profil_.get('email2') or '').split(',') if a.strip()]
    return c.rendre('envois.html', etat=etat, noms=noms, a_confirmer=a_confirmer, depuis=sorted({i['de'] for i in a_confirmer}), nom=profil_.get('name', ''),
                    adresses=[a for a in [profil_.get('email', ''), *autres] if a],
                    prets=[i for i in etat['file'] if i['autorise'] and not i['bloque']])


def demandes(c: Contexte) -> Response:
    etat = c.actions.etat()
    return c.rendre('demandes.html', demandes=trier_fantomes(etat['demandes']), a_confirmer=sum(not i['autorise'] and not i['bloque'] for i in etat['file']),
                    a_partir=sum(i['autorise'] and not i['bloque'] for i in etat['file']))


def demande(c: Contexte) -> Response:
    d = c.actions.demande(c.chemin['ref'])
    mot = etat_fantome(d)
    pas = 2 if mot == 'attrape' else 1 if mot not in ('repere', 'pret') and d['envoyee_le'] else 0
    obstacle = next((o for o in (fiches.DU_GENRE.get(r['genre']) for r in reversed(d['reponses'])) if o), '')
    return c.rendre('demande.html', d=d, parade=fiches.parade(obstacle) if obstacle and not d['clos'] else None, mot=mot, action=a_faire(d), dit_etat=phrase(d), pas=pas)


def plainte(c: Contexte) -> Response:
    return c.rendre('plainte.html', p=c.actions.plainte(c.chemin['ref']))


def recommande(c: Contexte) -> Response:
    return c.rendre('recommande.html', r=c.actions.recommande(c.chemin['ref']), aujourdhui=time.strftime('%Y-%m-%d', time.gmtime()))


def formulaires(c: Contexte) -> Response:
    return c.rendre('formulaires.html', etat=c.actions.etat())


def reponses(c: Contexte) -> Response:
    return c.rendre('reponses.html', etat=c.actions.etat())


def messagerie(c: Contexte) -> Response:
    etat = c.actions.etat()
    return c.rendre('messagerie.html', etat=etat, saisie={}, erreur='')


def agents(c: Contexte, secret: str = '') -> Response:
    return c.rendre('agents.html', secret=secret, adresse=c.web.config.ressource, niveaux=NIVEAUX, jetons=c.web.comptes.jetons(c.session.compte),
                    accords=c.web.registre.accords(c.session.compte), actions=c.actions.actions_des_agents())


def reglages(c: Contexte) -> Response:
    maximum = c.web.config.plafond_max
    return c.rendre('reglages.html', etat=c.actions.etat(), plafond_max=min(maximum, TEMOIN_PAR_JOUR) if c.actions.temoin() else maximum)


def page_temoin(c: Contexte) -> Response:
    etat = c.actions.etat()
    return c.rendre('temoin.html', parti=etat['envois_faits'] or bool(etat['incertains']))


def radar(c: Contexte) -> Response:
    t = c.actions.radar()
    for constat in t['constats']:  # une page trouvée sur un site dont on connaît la démarche y mène
        connue = fiches.fiche(urlsplit(constat['lien']).hostname or '')
        constat['demarche'] = fiches.SITE + connue['domaines'][0] if connue else ''
    return c.rendre('radar.html', t=t, contenus=CONTENUS, choix=CHOIX)


def proteger(c: Contexte) -> Response:
    t = c.actions.protections()
    premier = next((n['numero'] for n in t['niveaux'] if n['propose']), 0)
    return c.rendre('bouclier.html', t=t, premier=premier)


def fils(c: Contexte) -> Response:
    return c.rendre('pivots.html', t=c.actions.fils(), PIVOTS=pivots.PIVOTS, SORTES=pivots.SORTES, ETATS=pivots.ETATS)


def guide_fils(c: Contexte) -> Response:
    config = c.web.config
    famille = bool(config.alias_nom) and c.texte('chemin') == 'famille'
    return c.rendre('pivots_guide.html', famille=famille, alias_nom=config.alias_nom, alias_url=config.alias_url)


def kit(c: Contexte) -> Response:
    etapes = c.actions.fils()['kit']
    voulue = c.texte('etape')
    etape = next((e for e in etapes if e['cle'] == voulue), None) or next((e for e in etapes if not e['faite']), None)
    config = c.web.config
    return c.rendre('pivots_kit.html', etapes=etapes, etape=etape, alias=pivots.ALIAS_DE_DEPART, alias_nom=config.alias_nom, alias_url=config.alias_url,
                    emprunt=pivots.pseudonymes(1)[0])


def pseudonymes(c: Contexte) -> Response:
    return c.rendre('pivots_pseudo.html', noms=pivots.pseudonymes())


def lettre_page(c: Contexte) -> Response:
    return c.rendre('lettre_page.html', texte=c.actions.lettre_page(c.chemin['constat']), constat=c.chemin['constat'])


# Actions. Chacune rend le message à afficher, ou une page.

def f_profil(c: Contexte) -> str | Response:
    champs = {nom: c.texte(nom).strip()[:300] for nom in ('nom', 'courriel', 'autres', 'ville', 'pays', 'lieu')}
    if champs['lieu'] not in LIEUX:
        raise Souci('Choisissez le lieu où vous vivez.')
    try:
        c.actions.definir_profil(**champs, reponse_seule=c.texte('reponse_seule') == '1')
    except Souci as souci:
        saisi = {'name': champs['nom'], 'email': champs['courriel'], 'email2': champs['autres'], 'city': champs['ville'], 'country': champs['pays'], 'place': champs['lieu'], 'reply_only': c.texte('reponse_seule') == '1'}
        return c.rendre('profil.html', 422, profil=saisi, lieux=LIEUX, erreur=str(souci))
    return 'Profil enregistré. Les lettres déjà préparées ont été mises à jour et sont à confirmer.'


def f_preparer(c: Contexte) -> str:
    cles = [str(v) for v in c.champs.getlist('cle')][:200]
    fait = c.actions.preparer(None if cles else c.texte('professionnels') == '1', cles or None)['preparees']
    if not fait:
        return 'Rien de nouveau à préparer.'
    formulaires_ = sum(f['formulaire'] for f in fait)
    return f'{len(fait) - formulaires_} lettre(s) et {formulaires_} formulaire(s) préparés. Rien n’est parti.'


def f_ecarter(c: Contexte) -> str:
    fait = c.actions.ecarter(c.texte('cle'), c.texte('retablir') == '1')
    return fait['nom'] + (' est écarté.' if fait['ecarte'] else ' est de nouveau dans votre liste.')


def f_noter(c: Contexte) -> str | Response:
    saisie = {n: c.texte(n).strip()[:1000] for n in ('obstacle', 'texte', 'source')}
    try:
        c.actions.noter_obstacle(c.chemin['cle'], **saisie)
    except Souci as souci:
        return _fiche(c, 422, saisie, str(souci))
    return 'Note enregistrée. Vous seul·e la voyez.'


def f_partager(c: Contexte) -> str:
    c.actions.partager_note(c.chemin['cle'], c.nombre('note'))
    return 'Note partagée avec la famille, sans votre nom.'


def f_reprendre(c: Contexte) -> str:
    c.actions.reprendre_note(c.chemin['cle'], c.nombre('note'))
    return 'Partage repris. La famille ne voit plus cette note.'


def f_supprimer_note(c: Contexte) -> str:
    c.actions.supprimer_note(c.chemin['cle'], c.nombre('note'))
    return 'Note supprimée.'


def f_confirmer(c: Contexte) -> str:
    choix = []
    for valeur in c.champs.getlist('lettre'):
        morceaux = str(valeur).split('|')
        if len(morceaux) == 3:
            choix.append((morceaux[0], morceaux[1], morceaux[2]))
    if not choix:
        raise Souci('Cochez au moins une lettre.')
    if c.texte('relu') != '1':
        raise Souci('Cochez « J’ai relu la liste » pour confirmer.')
    return f'{c.actions.confirmer(choix)} lettre(s) confirmées. Elles partiront dans l’heure, dans la limite de votre plafond.'


def f_retirer(c: Contexte) -> str:
    c.actions.retirer_confirmation(c.texte('ref'), c.texte('libelle'))
    return 'Confirmation retirée. Cette lettre ne partira pas.'


def f_trancher(c: Contexte) -> str:
    c.actions.trancher(c.nombre('envoi'), c.texte('parti') == '1')
    return 'C’est noté.'


def f_abandonner(c: Contexte) -> str:
    c.actions.ecarter_courrier(c.texte('ref'), c.texte('libelle'))
    return 'Ce courrier ne partira pas.'


def f_envoye(c: Contexte) -> str:
    c.actions.marquer_envoye(c.texte('ref'), c.texte('libelle') or 'request')
    return 'Noté comme envoyé. Le délai d’un mois commence.'


def f_classer(c: Contexte) -> str:
    c.actions.classer(c.chemin['ref'], c.texte('issue'))
    return 'Demande mise à jour.'


def f_plainte(c: Contexte) -> str:
    c.actions.plainte_deposee(c.chemin['ref'])
    return 'Plainte notée comme déposée.'


def f_preuves(c: Contexte) -> str:
    return 'Demande de preuves préparée pour ' + c.actions.demander_preuves(c.chemin['ref'])['nom'] + '. Relisez-la et confirmez-la dans « Confirmer la chasse ».'


def f_recommande(c: Contexte) -> str:
    c.actions.recommande_poste(c.chemin['ref'], c.texte('jour'), c.texte('numero'))
    return 'Recommandé noté. Laissez quinze jours à la société à compter de la réception, puis déposez plainte.'


def f_lu(c: Contexte) -> str:
    c.actions.marquer_lu(c.nombre('reponse'))
    return 'Marquée comme lue.'


def f_lancer(c: Contexte) -> str:
    nom = c.texte('operation')
    if nom not in ('envoi', 'lecture', 'radar'):
        raise Souci('Opération inconnue.')
    if not c.web.fond.lancer(nom, c.actions):
        return 'C’est déjà en cours.'
    return {'envoi': 'Envoi lancé. Actualisez la page pour suivre.', 'lecture': 'Lecture de votre boîte lancée. Actualisez la page dans une minute.', 'radar': 'Analyse lancée. Actualisez la page dans une minute.'}[nom]


def f_messagerie(c: Contexte) -> str | Response:
    saisie = {n: c.texte(n).strip()[:200] for n in ('smtp_hote', 'smtp_port', 'imap_hote', 'imap_port', 'utilisateur')}
    try:
        c.actions.relier_messagerie(saisie['smtp_hote'], c.nombre('smtp_port'), saisie['imap_hote'], c.nombre('imap_port'), saisie['utilisateur'], c.texte('mot_de_passe'))
    except Souci as souci:
        return c.rendre('messagerie.html', 422, etat=c.actions.etat(), saisie=saisie, erreur=str(souci))
    return 'Messagerie reliée : les deux serveurs ont répondu.'


def f_oublier(c: Contexte) -> str:
    c.actions.oublier_messagerie()
    return 'Le mot de passe est effacé. Plus rien ne partira.'


def f_jeton(c: Contexte) -> Response:
    secret = c.web.comptes.creer_jeton(c.session.compte, c.texte('nom'), c.texte('niveau') or 'lire')
    c.actions.noter('accès créé pour un agent', c.texte('nom')[:40])
    return agents(c, secret)


def f_couper(c: Contexte) -> str:
    c.web.registre.couper(c.session.compte, c.texte('accord'))
    c.actions.noter('accès d’agent coupé')
    return 'Accès coupé. Cet agent ne peut plus entrer.'


def f_revoquer(c: Contexte) -> str:
    c.web.comptes.revoquer_jeton(c.session.compte, c.texte('jeton'))
    c.actions.noter('accès d’agent révoqué')
    return 'Accès révoqué. Il ne fonctionne plus.'


def f_temoin(c: Contexte) -> str:
    if c.texte('neuve') != '1' or c.texte('definitif') != '1':
        raise Souci('Cochez les deux cases pour continuer.')
    c.actions.devenir_temoin()
    return 'Cet espace est maintenant un témoin. Remplissez son profil.'


def f_signal(c: Contexte) -> Response:
    cle = c.actions.noter_signal(c.chemin['ref'])
    c.web.dire(c.session, 'Signal noté. Vous seul·e le voyez, tant que vous ne le partagez pas.')
    return RedirectResponse('/courtiers/' + quote(cle, safe=''), 303)


def f_reglages(c: Contexte) -> str:
    c.actions.regler(c.nombre('plafond'), c.texte('relances_auto') == '1', c.texte('pause') == '1')
    return 'Réglages enregistrés.'


def f_supprimer(c: Contexte) -> str | Response:
    if c.texte('mot').strip().upper() != 'SUPPRIMER':
        raise Souci('Écrivez SUPPRIMER pour confirmer.')
    c.actions.tout_supprimer()
    return c.web.sortir('Votre espace est supprimé.')


def f_bouclier(c: Contexte) -> str:
    choix = c.texte('choix')
    c.actions.choisir_protection(c.texte('cle'), choix)
    return {'pose': 'Bien joué, la maison est mieux protégée.', 'ecarte': 'D’accord, on n’en parle plus.'}.get(choix, 'C’est remis dans la liste.')


def f_fil_ajouter(c: Contexte) -> str:
    return c.actions.ajouter_fil(c.texte('service'), c.texte('pivot'), c.texte('sorte')) + ' est dans la liste.'


def f_fil(c: Contexte) -> str:
    etat = c.texte('etat')
    c.actions.marquer_fil(c.nombre('fil'), etat)
    return {'change': 'Clac ! Un fil de coupé.', 'garde': 'D’accord, on le garde.', 'pret': 'Noté : il ne reste qu’à le changer.'}.get(etat, 'Remis à changer.')


def f_fil_retirer(c: Contexte) -> str:
    c.actions.retirer_fil(c.nombre('fil'))
    return 'Compte retiré de la liste.'


def f_kit(c: Contexte) -> str:
    faite = c.texte('faite') == '1'
    c.actions.cocher_kit(c.texte('etape'), faite)
    return 'Une étape de faite.' if faite else 'Remise à faire.'


def f_surveiller(c: Contexte) -> str:
    genre = c.texte('genre')
    c.actions.surveiller(genre, c.texte('valeur'), c.texte('naissance'))
    return 'Ajouté. Si un code est nécessaire, il vient de partir à cette adresse.' if genre == 'courriel' else 'Ajouté.'


def f_prouver(c: Contexte) -> str:
    c.actions.prouver(c.nombre('surveille'), c.texte('code'))
    return 'C’est prouvé. Donnez maintenant votre accord pour lancer la surveillance.'


def f_accorder(c: Contexte) -> str:
    accord = c.texte('accord') == '1'
    c.actions.accorder(c.nombre('surveille'), accord)
    if accord:
        c.web.fond.lancer('radar', c.actions)
    return 'Surveillance active. La première analyse est lancée.' if accord else 'Surveillance arrêtée.'


def f_retirer_surveille(c: Contexte) -> str:
    c.actions.ne_plus_surveiller(c.nombre('surveille'))
    return 'Retiré, avec tout ce qui avait été trouvé.'


def f_signaler(c: Contexte) -> str:
    c.actions.signaler(c.texte('url'), c.texte('titre'), [str(v) for v in c.champs.getlist('contenu')], a_moi=True)
    return 'Page ajoutée. Choisissez maintenant quoi en faire.'


def f_trier(c: Contexte) -> str:
    moi = {'moi': True, 'homonyme': False}.get(c.texte('tri'))
    c.actions.trier(c.nombre('constat'), moi)
    return {True: 'C’est noté : il s’agit de vous.', False: 'Homonyme écarté. Il ne reviendra pas.', None: 'Remis à trier.'}[moi]


def f_decider(c: Contexte) -> str:
    choix = c.texte('choix')
    nom = c.actions.decider(c.nombre('constat'), choix)
    if nom:
        return f'{nom} est un courtier connu. Sa lettre est prête dans « Confirmer la chasse », si elle n’était pas déjà partie.'
    return {'garder': 'Gardé.', 'effacer': 'À effacer par vous-même : suivez les conseils, puis cochez « C’est fait ».', 'demander': 'Noté. Suivez les conseils sous ce constat.'}[choix]


def f_supprimer_page(c: Contexte) -> str:
    c.actions.supprimer_page(c.nombre('constat'))
    return 'Page retirée de la liste.'


def f_traiter(c: Contexte) -> str:
    traite = c.texte('traite') == '1'
    c.actions.traiter(c.nombre('constat'), traite)
    return 'Marqué comme réglé.' if traite else 'Remis à traiter.'


PAGES: dict[str, Callable[[Contexte], Response]] = {
    '/': accueil, '/profil': profil, '/courtiers': courtiers, '/courtiers/{cle}': fiche, '/envois': envois, '/demandes': demandes, '/demandes/{ref}': demande, '/demandes/{ref}/plainte': plainte, '/demandes/{ref}/recommande': recommande,
    '/formulaires': formulaires, '/reponses': reponses, '/messagerie': messagerie, '/agents': agents, '/reglages': reglages, '/temoin': page_temoin, '/radar': radar, '/radar/{constat:int}/lettre': lettre_page,
    '/bouclier': proteger, '/pivots': fils, '/pivots/guide': guide_fils, '/pivots/kit': kit, '/pivots/pseudo': pseudonymes, '/plus': lambda c: c.rendre('plus.html')}
# chemin : (action, page où l'on revient)
ACTIONS: dict[str, tuple[Callable[[Contexte], str | Response], str]] = {
    '/profil': (f_profil, '/'), '/preparer': (f_preparer, '/envois'), '/courtiers/ecarter': (f_ecarter, '/courtiers'), '/courtiers/{cle}/noter': (f_noter, '/courtiers/{cle}'),
    '/courtiers/{cle}/partager': (f_partager, '/courtiers/{cle}'), '/courtiers/{cle}/reprendre': (f_reprendre, '/courtiers/{cle}'), '/courtiers/{cle}/oublier': (f_supprimer_note, '/courtiers/{cle}'),
    '/envois/confirmer': (f_confirmer, '/envois'),
    '/envois/retirer': (f_retirer, '/envois'), '/envois/trancher': (f_trancher, '/envois'), '/envois/abandonner': (f_abandonner, '/envois'),
    '/formulaires/fait': (f_envoye, '/formulaires'), '/demandes/{ref}/classer': (f_classer, '/demandes/{ref}'), '/demandes/{ref}/plainte': (f_plainte, '/demandes/{ref}'),
    '/demandes/{ref}/preuves': (f_preuves, '/demandes/{ref}'), '/demandes/{ref}/recommande': (f_recommande, '/demandes/{ref}'),
    '/temoin': (f_temoin, '/temoin'), '/demandes/{ref}/signal': (f_signal, '/demandes/{ref}'),
    '/reponses/lu': (f_lu, '/reponses'), '/lancer': (f_lancer, '/'), '/messagerie': (f_messagerie, '/'), '/messagerie/oublier': (f_oublier, '/messagerie'),
    '/agents': (f_jeton, '/agents'), '/agents/revoquer': (f_revoquer, '/agents'), '/agents/couper': (f_couper, '/agents'), '/reglages': (f_reglages, '/reglages'), '/reglages/supprimer': (f_supprimer, '/reglages'),
    '/radar/ajouter': (f_surveiller, '/radar'), '/radar/prouver': (f_prouver, '/radar'), '/radar/accorder': (f_accorder, '/radar'), '/radar/retirer': (f_retirer_surveille, '/radar'),
    '/radar/traiter': (f_traiter, '/radar'), '/radar/signaler': (f_signaler, '/radar'), '/radar/trier': (f_trier, '/radar'), '/radar/decider': (f_decider, '/radar'),
    '/radar/supprimer': (f_supprimer_page, '/radar'), '/bouclier': (f_bouclier, '/bouclier'),
    '/pivots': (f_fil, '/pivots'), '/pivots/ajouter': (f_fil_ajouter, '/pivots'), '/pivots/retirer': (f_fil_retirer, '/pivots'), '/pivots/kit': (f_kit, '/pivots/kit')}


def liens(texte: str) -> Markup:
    """Rend cliquables les adresses https écrites en entier. Un simple nom de domaine, cité dans une fuite, reste du texte."""
    return Markup(re.sub(r'https://[\w./?=&;%#-]*[\w/]', lambda m: f'<a href="{m[0]}" rel="noreferrer noopener">{m[0]}</a>', str(escape(texte))))


def identite_verifiee(infos: dict[str, Any]) -> dict[str, str] | None:
    """Prénom et nom selon l'annuaire de connexion. Rien plutôt qu'un découpage hasardeux."""
    prenom, nom = (' '.join(str(infos.get(c) or '').split())[:80] for c in ('given_name', 'family_name'))
    if not (prenom and nom):
        mots = str(infos.get('name') or '').split()
        prenom, nom = (mots[0][:80], mots[1][:80]) if len(mots) == 2 else ('', '')
    return {'prenom': prenom, 'nom': nom} if len(prenom) > 1 and len(nom) > 1 else None


class Web:
    def __init__(self, config: Config, comptes: Comptes, identite: Identite, metriques: Metriques, fond: Fond) -> None:
        self.config, self.comptes, self.identite, self.metriques, self.fond = config, comptes, identite, metriques, fond
        prefixe = '__Host-' if config.securise else ''
        self.cookie, self.cookie_connexion = prefixe + 'session', prefixe + 'connexion'
        self.registre, self.entetes = Registre(comptes), ENTETES
        self.modeles = Environment(loader=FileSystemLoader(ICI / 'modeles'), autoescape=True, undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True)
        self.modeles.globals.update(MOTS=MOTS, VERDICTS=VERDICTS, GRAVITES=GRAVITES, etat_fantome=etat_fantome, a_faire=a_faire, pluriel=pluriel)
        self.modeles.filters.update(jour_iso=lambda j: date(calendar.timegm(time.strptime(j, '%Y-%m-%d'))), jour=date, liens=liens, heure=lambda t: date(t) + time.strftime(' à %H h %M UTC', time.gmtime(t)), dit=lambda g: REPONSES.get(g, A_LIRE), genre=lambda g: GENRES.get(g, g))
        self._messages: dict[str, tuple[str, str]] = {}  # un message à afficher une fois ; perdu à un redémarrage, sans conséquence
        self._verrou = threading.Lock()

    # Rendu
    def rendre(self, modele: str, statut: int = 200, **valeurs: Any) -> Response:
        valeurs = {'session': None, 'message': None, 'en_cours': [], 'temoin': False, **valeurs}
        return HTMLResponse(self.modeles.get_template(modele).render(**valeurs), statut)

    def dire(self, session: Session, message: str, genre: str = 'bien') -> None:
        with self._verrou:
            if len(self._messages) > 1000:
                self._messages.clear()
            self._messages[session.csrf] = (genre, message)

    def reprendre_message(self, session: Session) -> tuple[str, str] | None:
        with self._verrou:
            return self._messages.pop(session.csrf, None)

    def poser(self, reponse: Response, nom: str, valeur: str, duree: int) -> None:
        reponse.set_cookie(nom, valeur, max_age=duree, path='/', secure=self.config.securise, httponly=True, samesite='lax')

    def sortir(self, message: str) -> Response:
        reponse = self.rendre('porte.html', message=('bien', message))
        self.poser(reponse, self.cookie, '', 0)
        return reponse

    # Entrée et sortie
    def _connexion(self, request: Request, suite: str = '') -> Response:
        try:
            adresse, garde = self.identite.demarrer(self.config.url + '/retour')
        except Souci as souci:
            return self.rendre('porte.html', 503, message=('mal', str(souci)))
        reponse = RedirectResponse(adresse, 303)
        self.poser(reponse, self.cookie_connexion, self.comptes.preparer_connexion({**garde, 'suite': suite}), 600)
        return reponse

    def _retour(self, request: Request) -> Response:
        garde = self.comptes.reprendre_connexion(request.cookies.get(self.cookie_connexion, ''))
        try:
            if not garde:
                raise Souci('La connexion a expiré. Recommencez.')
            infos = self.identite.terminer(request.query_params.get('code', ''), request.query_params.get('state', ''), garde, self.config.url + '/retour')
        except Souci as souci:
            self.metriques.compter('famille_connexions_total', issue='refus')
            return self.rendre('porte.html', 403, message=('mal', str(souci)))
        compte = self.comptes.entrer(infos['iss'], str(infos['sub']), str(infos.get('name') or infos.get('preferred_username') or 'Vous'))
        with self.comptes.dossier(compte.id) as d:
            d.regler('courriel_verifie', str(infos['email']).lower() if infos.get('email') and infos.get('email_verified') is True else '')
            d.regler('identite_verifiee', identite_verifiee(infos))
        self.metriques.compter('famille_connexions_total', issue='succes')
        ancienne = request.cookies.get(self.cookie)
        if ancienne:
            self.comptes.fermer_session(ancienne)
        reponse = RedirectResponse(garde.get('suite') or '/', 303)
        self.poser(reponse, self.cookie, self.comptes.ouvrir_session(compte), SESSION)
        self.poser(reponse, self.cookie_connexion, '', 0)
        return reponse

    def _session(self, request: Request) -> Session | None:
        secret = request.cookies.get(self.cookie)
        return self.comptes.session(secret) if secret else None

    # Aiguillage
    def _page(self, fonction: Callable[[Contexte], Response]) -> Callable[[Request], Response]:
        def servir(request: Request) -> Response:
            session = self._session(request)
            if not session:
                return self.rendre('porte.html', 200 if request.url.path == '/' else 401)
            contexte = Contexte(self, session, request.query_params, request.path_params)
            try:
                return fonction(contexte)
            except Souci as souci:
                return contexte.rendre('souci.html', 403 if isinstance(souci, Interdit) else 400, texte=str(souci))
        return servir

    def _action(self, fonction: Callable[[Contexte], str | Response], retour: str) -> Callable[[Request], Any]:
        def faire(session: Session, champs: FormData, chemin: dict[str, Any]) -> Response:
            contexte = Contexte(self, session, champs, chemin)
            page = retour.replace('{ref}', quote(str(chemin.get('ref', '')), safe='')).replace('{cle}', quote(str(chemin.get('cle', '')), safe=''))
            try:
                resultat = fonction(contexte)
                if isinstance(resultat, Response):
                    return resultat
                self.dire(session, resultat)
            except Souci as souci:
                self.dire(session, str(souci), 'mal')
            return RedirectResponse(page, 303)

        async def servir(request: Request) -> Response:
            session = await run_in_threadpool(self._session, request)
            if not session:
                return self.rendre('porte.html', 401, message=('mal', 'Votre session est finie. Reconnectez-vous, puis recommencez.'))
            if request.headers.get('origin', self.config.origine) != self.config.origine:
                return self.rendre('porte.html', 403, message=('mal', 'Demande venue d’un autre site : refusée.'))
            async with request.form(max_files=0, max_fields=2000) as champs:
                if not secrets.compare_digest(str(champs.get('csrf', '')).encode(), session.csrf.encode()):
                    return self.rendre('porte.html', 403, message=('mal', 'Page périmée. Revenez à l’accueil et recommencez.'))
                return await run_in_threadpool(faire, session, champs, request.path_params)
        return servir

    def _deconnexion(self, c: Contexte) -> Response:
        return self.sortir('Vous êtes déconnecté·e de ce service.')

    async def _fermer(self, request: Request) -> Response:
        reponse = await self._action(self._deconnexion, '/')(request)
        if reponse.status_code == 200:
            await run_in_threadpool(self.comptes.fermer_session, request.cookies.get(self.cookie, ''))
        return reponse

    def routes(self) -> list[Route | Mount]:
        return [Route('/connexion', self._connexion), Route('/retour', self._retour), Route('/deconnexion', self._fermer, methods=['POST']),
                Mount('/statique', StaticFiles(directory=ICI / 'statique')),
                *[Route(chemin, self._page(f)) for chemin, f in PAGES.items()],
                *[Route(chemin, self._action(f, retour), methods=['POST']) for chemin, (f, retour) in ACTIONS.items()]]
