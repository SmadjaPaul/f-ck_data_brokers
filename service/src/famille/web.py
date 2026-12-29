"""L'interface web, en français, faite pour le téléphone. Sans JavaScript : le HTML du serveur suffit."""

from __future__ import annotations

import re
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markupsafe import Markup, escape
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import FormData, QueryParams
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import fiches
from .actions import Actions
from .comptes import SESSION, Comptes, Session
from .config import Config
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
ENTETES = {
    'content-security-policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()'}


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
        return self.web.rendre(modele, statut, session=self.session, message=self.web.reprendre_message(self.session), en_cours=self.web.fond.en_cours(self.session.compte.id), **valeurs)


# Pages

def accueil(c: Contexte) -> Response:
    etat = c.actions.etat()
    radar = c.actions.radar()
    compte = {'a_confirmer': sum(not i['autorise'] and not i['bloque'] for i in etat['file']), 'a_partir': sum(i['autorise'] and not i['bloque'] for i in etat['file']),
              'attente': sum(not d['clos'] and bool(d['envoyee_le']) for d in etat['demandes']), 'finies': sum(d['clos'] for d in etat['demandes']),
              'plaintes': sum(d['plainte'] == 'conseillee' for d in etat['demandes']), 'reponses': sum(not r['lu'] for r in etat['reponses']),
              'constats': sum(k['etape'] in ('trier', 'decider', 'faire') for k in radar['constats'])}
    return c.rendre('accueil.html', etat=etat, compte=compte, radar=radar)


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
    return c.rendre('envois.html', etat=etat, noms=noms, a_confirmer=[i for i in etat['file'] if not i['autorise'] and not i['bloque']],
                    prets=[i for i in etat['file'] if i['autorise'] and not i['bloque']])


def demandes(c: Contexte) -> Response:
    return c.rendre('demandes.html', demandes=c.actions.etat()['demandes'])


def demande(c: Contexte) -> Response:
    d = c.actions.demande(c.chemin['ref'])
    obstacle = next((o for o in (fiches.DU_GENRE.get(r['genre']) for r in reversed(d['reponses'])) if o), '')
    return c.rendre('demande.html', d=d, parade=fiches.parade(obstacle) if obstacle and not d['clos'] else None)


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


def agents(c: Contexte) -> Response:
    return c.rendre('agents.html', jetons=c.web.comptes.jetons(c.session.compte), secret='', adresse=c.web.config.url + '/mcp')


def reglages(c: Contexte) -> Response:
    return c.rendre('reglages.html', etat=c.actions.etat(), plafond_max=c.web.config.plafond_max)


def radar(c: Contexte) -> Response:
    return c.rendre('radar.html', t=c.actions.radar(), contenus=CONTENUS, choix=CHOIX)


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
    return 'Demande de preuves préparée pour ' + c.actions.demander_preuves(c.chemin['ref'])['nom'] + '. Relisez-la et confirmez-la dans « Envois ».'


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
    secret = c.web.comptes.creer_jeton(c.session.compte, c.texte('nom'))
    c.actions.noter('accès créé pour un agent', c.texte('nom')[:40])
    return c.rendre('agents.html', jetons=c.web.comptes.jetons(c.session.compte), secret=secret, adresse=c.web.config.url + '/mcp')


def f_revoquer(c: Contexte) -> str:
    c.web.comptes.revoquer_jeton(c.session.compte, c.texte('jeton'))
    c.actions.noter('accès d’agent révoqué')
    return 'Accès révoqué. Il ne fonctionne plus.'


def f_reglages(c: Contexte) -> str:
    c.actions.regler(c.nombre('plafond'), c.texte('relances_auto') == '1', c.texte('pause') == '1')
    return 'Réglages enregistrés.'


def f_supprimer(c: Contexte) -> str | Response:
    if c.texte('mot').strip().upper() != 'SUPPRIMER':
        raise Souci('Écrivez SUPPRIMER pour confirmer.')
    c.actions.tout_supprimer()
    return c.web.sortir('Votre espace est supprimé.')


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
        return f'{nom} est un courtier connu. Sa lettre est prête dans « Envois », si elle n’était pas déjà partie.'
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
    '/formulaires': formulaires, '/reponses': reponses, '/messagerie': messagerie, '/agents': agents, '/reglages': reglages, '/radar': radar, '/radar/{constat:int}/lettre': lettre_page,
    '/plus': lambda c: c.rendre('plus.html')}
# chemin : (action, page où l'on revient)
ACTIONS: dict[str, tuple[Callable[[Contexte], str | Response], str]] = {
    '/profil': (f_profil, '/'), '/preparer': (f_preparer, '/envois'), '/courtiers/ecarter': (f_ecarter, '/courtiers'), '/courtiers/{cle}/noter': (f_noter, '/courtiers/{cle}'),
    '/courtiers/{cle}/partager': (f_partager, '/courtiers/{cle}'), '/courtiers/{cle}/reprendre': (f_reprendre, '/courtiers/{cle}'), '/courtiers/{cle}/oublier': (f_supprimer_note, '/courtiers/{cle}'),
    '/envois/confirmer': (f_confirmer, '/envois'),
    '/envois/retirer': (f_retirer, '/envois'), '/envois/trancher': (f_trancher, '/envois'), '/envois/abandonner': (f_abandonner, '/envois'),
    '/formulaires/fait': (f_envoye, '/formulaires'), '/demandes/{ref}/classer': (f_classer, '/demandes/{ref}'), '/demandes/{ref}/plainte': (f_plainte, '/demandes/{ref}'),
    '/demandes/{ref}/preuves': (f_preuves, '/demandes/{ref}'), '/demandes/{ref}/recommande': (f_recommande, '/demandes/{ref}'),
    '/reponses/lu': (f_lu, '/reponses'), '/lancer': (f_lancer, '/'), '/messagerie': (f_messagerie, '/'), '/messagerie/oublier': (f_oublier, '/messagerie'),
    '/agents': (f_jeton, '/agents'), '/agents/revoquer': (f_revoquer, '/agents'), '/reglages': (f_reglages, '/reglages'), '/reglages/supprimer': (f_supprimer, '/reglages'),
    '/radar/ajouter': (f_surveiller, '/radar'), '/radar/prouver': (f_prouver, '/radar'), '/radar/accorder': (f_accorder, '/radar'), '/radar/retirer': (f_retirer_surveille, '/radar'),
    '/radar/traiter': (f_traiter, '/radar'), '/radar/signaler': (f_signaler, '/radar'), '/radar/trier': (f_trier, '/radar'), '/radar/decider': (f_decider, '/radar'),
    '/radar/supprimer': (f_supprimer_page, '/radar')}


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
        self.modeles = Environment(loader=FileSystemLoader(ICI / 'modeles'), autoescape=True, undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True)
        self.modeles.filters.update(jour=date, liens=liens, heure=lambda t: date(t) + time.strftime(' à %H h %M UTC', time.gmtime(t)), dit=lambda g: REPONSES.get(g, A_LIRE), genre=lambda g: GENRES.get(g, g))
        self._messages: dict[str, tuple[str, str]] = {}  # un message à afficher une fois ; perdu à un redémarrage, sans conséquence
        self._verrou = threading.Lock()

    # Rendu
    def rendre(self, modele: str, statut: int = 200, **valeurs: Any) -> Response:
        valeurs = {'session': None, 'message': None, 'en_cours': [], **valeurs}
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
    def _connexion(self, request: Request) -> Response:
        try:
            adresse, garde = self.identite.demarrer(self.config.url + '/retour')
        except Souci as souci:
            return self.rendre('porte.html', 503, message=('mal', str(souci)))
        reponse = RedirectResponse(adresse, 303)
        self.poser(reponse, self.cookie_connexion, self.comptes.preparer_connexion(garde), 600)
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
        reponse = RedirectResponse('/', 303)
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
