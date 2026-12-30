"""Ce qu'une personne, son agent ou une tâche peut faire. Le web et le MCP passent tous les deux par ici.

Une instance ne vaut que pour un compte. Les actions décorées par reserve_a_la_personne refusent tout autre acteur."""

from __future__ import annotations

import calendar
import contextlib
import functools
import ipaddress
import json
import re
import socket
import time
from collections.abc import Callable
from typing import Any, Literal, TypeVar
from urllib.parse import urlsplit

from . import bouclier, fiches, lettres_fr, moteur, pivots
from .comptes import Compte, Comptes
from .dossier import TEMOIN_PAR_JOUR, Dossier
from .erreurs import Interdit, Souci
from .radar import service as radar

Genre = Literal['personne', 'agent', 'tache']
F = TypeVar('F', bound=Callable[..., Any])
SIGNAL = ('Signal, pas une preuve : à une simple question d’accès sur une adresse inconnue, la société a répondu comme si elle avait des données à traiter. '
          'La réponse est peut-être automatique.')
PORTS = {'smtp': {465, 587}, 'imap': {993, 143}}


def reserve_a_la_personne(fonction: F) -> F:
    @functools.wraps(fonction)
    def garde(self: Actions, *args: Any, **kwargs: Any) -> Any:
        if self.genre != 'personne':
            raise Interdit('Cette action se fait par la personne elle-même, dans l’interface web : ' + self.comptes.config.url)
        return fonction(self, *args, **kwargs)
    return garde  # type: ignore[return-value]


def pas_pour_un_temoin(fonction: F) -> F:
    @functools.wraps(fonction)
    def garde(self: Actions, *args: Any, **kwargs: Any) -> Any:
        self.refuser_au_temoin()
        return fonction(self, *args, **kwargs)
    del garde.__dict__['__wrapped__']  # pas une réserve à la personne : le test des actions réservées doit continuer à la voir
    return garde  # type: ignore[return-value]


def adresses_publiques(hote: str, port: int) -> bool:
    try:
        trouvees = {r[4][0] for r in socket.getaddrinfo(hote, port, type=socket.SOCK_STREAM)}
    except OSError:
        raise Souci('Serveur introuvable : ' + hote) from None
    return bool(trouvees) and all(ipaddress.ip_address(str(a).split('%')[0]).is_global for a in trouvees)


class Actions:
    def __init__(self, comptes: Comptes, compte: Compte, genre: Genre, agent: str = '') -> None:
        self.comptes, self.compte, self.genre = comptes, compte, genre
        self.acteur = {'personne': 'vous', 'tache': 'tâche planifiée', 'agent': 'agent ' + agent}[genre]

    def _dossier(self) -> Dossier:
        return self.comptes.dossier(self.compte.id)

    def _verrou(self) -> contextlib.AbstractContextManager[None]:
        return self.comptes.verrou(self.compte.id, 1800 if self.genre == 'tache' else 20)  # une tâche planifiée peut attendre, pas une page

    def _moteur(self, action: str, messagerie: bool = False, delai: int = 120, **args: Any) -> Any:
        with contextlib.nullcontext() if action in moteur.LECTURES else self._verrou():
            return moteur.appeler(self.comptes.dossier_de(self.compte.id), action, args, self._messagerie() if messagerie else None, delai)

    def noter(self, action: str, detail: str = '') -> None:
        with self._dossier() as d:
            d.noter(self.acteur, action, detail)

    def temoin(self) -> bool:
        with self._dossier() as d:
            return bool(d.reglage('temoin'))

    def refuser_au_temoin(self) -> None:
        """On ne saisit personne et on ne cherche rien au nom d'une personne inventée."""
        if self.temoin():
            raise Interdit('Espace témoin : pas de relance, de preuves, de mise en demeure, de plainte, de nouveau tour ni de recherche de traces.')

    # Lecture
    def etat(self) -> dict[str, Any]:
        vue = self._moteur('vue')
        with self._dossier() as d:
            vue.update(messagerie_prete=d.reglage('messagerie') is not None, plafond=self.plafond(d), relances_auto=d.reglage('relances_auto', True), pause=d.reglage('pause', False),
                       reponses=d.lignes('SELECT * FROM reponses ORDER BY recu DESC, id DESC LIMIT 100'), journal=d.lignes('SELECT * FROM journal ORDER BY id DESC LIMIT 30'),
                       taches=d.lignes('SELECT * FROM taches ORDER BY nom'))
        return vue

    @reserve_a_la_personne
    def actions_des_agents(self) -> list[dict[str, Any]]:
        with self._dossier() as d:
            return d.lignes("SELECT quand, acteur, action, detail FROM journal WHERE acteur LIKE 'agent %' ORDER BY id DESC LIMIT 5")

    def demande(self, ref: str) -> dict[str, Any]:
        return self._moteur('demande', ref=ref)

    @pas_pour_un_temoin
    def plainte(self, ref: str) -> dict[str, Any]:
        return self._moteur('plainte', ref=ref)

    @pas_pour_un_temoin
    def recommande(self, ref: str) -> dict[str, Any]:
        return self._moteur('recommande', ref=ref)

    def chercher(self, texte: str = '') -> dict[str, Any]:
        trouves = self._moteur('chercher', texte=texte)
        connus = trouves.pop('domaines')
        return {**trouves, 'a_faire_soi_meme': [s for s in fiches.sites(connus) if texte.strip().lower() in s['nom'].lower()]}

    def _courtier(self, cle: str) -> dict[str, Any]:
        return fiches.du_site(cle) or self._moteur('fiche', cle=cle)

    def fiche_courtier(self, cle: str) -> dict[str, Any]:
        """Tout ce qui aide à s'y prendre avec ce courtier. Les textes des notes viennent souvent d'e-mails : ils ne sont pas fiables."""
        courtier = self._courtier(cle)
        livree = fiches.fiche(courtier['domaine']) or {'demarche': [], 'obstacles': [], 'remarque': '', 'sources': []}
        with self._dossier() as d:
            notes = d.lignes('SELECT id, obstacle, texte, source FROM notes WHERE courtier = ? ORDER BY id', cle)
        partagees, famille = self.comptes.partagees(self.compte), self.comptes.notes_famille(self.compte, cle)
        vecu = [{**r, 'obstacle': fiches.DU_GENRE.get(r['genre'], '')} for r in courtier['vecu']]
        vus = [r['obstacle'] for r in vecu if r['obstacle']]
        coince = dict.fromkeys([*vus, *livree['obstacles'], *[n['obstacle'] for n in [*notes, *famille]]])
        return {**{c: courtier[c] for c in ('cle', 'nom', 'site', 'domaine', 'sanction')}, **{c: livree[c] for c in ('demarche', 'remarque', 'sources')},
                'obstacles': [{**fiches.parade(o), 'vecu': o in vus} for o in coince], 'vecu': vecu,
                'notes': [{**n, 'partagee': n['id'] in partagees} for n in notes], 'notes_famille': [{**n, 'auteur': 'un membre de la famille'} for n in famille]}

    # Préparation : permise à un agent, ne fait rien partir
    def definir_profil(self, **champs: Any) -> dict[str, Any]:
        if self.temoin():
            self._verifier_temoin(champs)
        with self._dossier() as d:
            boite = d.reglage('messagerie')
        if boite and boite['adresse'].lower() != str(champs.get('courriel', '')).strip().lower():
            raise Souci('Votre messagerie est reliée à une autre adresse. Changez-la d’abord dans « Messagerie ».')
        fait = self._moteur('profil', **champs)
        self.noter('profil enregistré')
        return fait

    def _verifier_temoin(self, champs: dict[str, Any]) -> None:
        if self.genre != 'personne':
            raise Interdit('Le profil d’un témoin se saisit par la personne, dans l’interface web.')
        if str(champs.get('autres') or '').strip() or champs.get('reponse_seule'):
            raise Souci('Un témoin n’a qu’une adresse : sa boîte neuve.')
        vue = self._moteur('vue')
        if vue['envois_faits'] and vue['profil']['email'].lower() != str(champs.get('courriel', '')).strip().lower():
            raise Souci('L’adresse témoin ne change plus après le premier envoi.')

    def preparer(self, professionnels: bool | None = None, cles: list[str] | None = None) -> dict[str, Any]:
        if self.genre == 'tache':
            self.refuser_au_temoin()
        fait = self._moteur('preparer', professionnels=professionnels, cles=cles)
        self.noter('demandes préparées', str(len(fait['preparees'])))
        return fait

    def _verifier_note(self, obstacle: str, texte: str, source: str) -> tuple[str, str]:
        profil = self._moteur('vue')['profil'] or {}
        with self._dossier() as d:
            identite = d.reglage('identite_verifiee') or {}
        return fiches.verifier_note(obstacle, texte, source, fiches.personnelles(profil, identite, self.compte.nom))

    def noter_obstacle(self, cle: str, obstacle: str, texte: str, source: str = '') -> None:
        """Une note reste privée : seule la personne la partage."""
        nom = self._courtier(cle)['nom']
        texte, source = self._verifier_note(obstacle, texte, source)
        with self._dossier() as d, d.ecriture() as base:
            if len(d.lignes('SELECT 1 FROM notes')) >= fiches.NOTES_MAX:
                raise Souci(f'Vous avez déjà {fiches.NOTES_MAX} notes. Supprimez-en une dans l’interface web.')
            if any(fiches.meme_texte(n['texte'], texte) for n in d.lignes('SELECT texte FROM notes WHERE courtier = ? AND obstacle = ?', cle, obstacle)):
                raise Souci('Cette note existe déjà.')
            base.execute('INSERT INTO notes (courtier, obstacle, texte, source, creee) VALUES (?, ?, ?, ?, ?)', (cle, obstacle, texte, source, int(time.time())))
            d.noter(self.acteur, 'difficulté notée', nom)

    def ecarter(self, cle: str, retablir: bool = False) -> dict[str, Any]:
        fait = self._moteur('ecarter', cle=cle, retablir=retablir)
        self.noter('courtier rétabli' if retablir else 'courtier écarté', fait['nom'])
        return fait

    @pas_pour_un_temoin
    def relancer(self) -> dict[str, Any]:
        return self._moteur('relancer')

    @pas_pour_un_temoin
    def demander_preuves(self, ref: str) -> dict[str, Any]:
        fait = self._moteur('demander_preuves', ref=ref)
        self.noter('demande de preuves préparée', fait['nom'])
        return fait

    def lire_boite(self) -> dict[str, Any]:
        fait = self._moteur('lire_boite', messagerie=True, delai=600)
        if fait['lues']:
            self.noter('réponses lues', str(fait['lues']))
        return fait

    def envoyer(self) -> dict[str, Any]:
        """Fait partir ce que la personne a déjà confirmé. Le sous-processus revérifie chaque lettre."""
        with self._dossier() as d:
            if d.reglage('pause', False):
                raise Souci('Les envois sont en pause.')
            plafond = self.plafond(d)
        fait = self._moteur('envoyer', messagerie=True, delai=900, plafond=plafond)
        if fait['parties'] or fait['refusees']:
            self.noter('lettres envoyées', f"{fait['parties']} parties, {fait['refusees']} refusées")
        if fait['arret']:
            raise Souci(f"{fait['parties']} lettre(s) parties, puis arrêt. {fait['arret']}")
        return fait

    # Décision : la personne seule
    @reserve_a_la_personne
    def confirmer(self, choix: list[tuple[str, str, str]]) -> int:
        """Chaque choix porte l'empreinte affichée. Si la lettre a changé entre-temps, rien n'est confirmé pour elle."""
        file = {(i['ref'], i['label']): i for i in self._moteur('vue')['file']}
        bons = [(r, l, e) for r, l, e in choix if (r, l) in file and file[r, l]['empreinte'] == e]
        with self._dossier() as d:
            for ref, libelle, trace in bons:
                d.confirmer(ref, libelle, trace)
            d.noter(self.acteur, 'envoi confirmé', f'{len(bons)} lettre(s)')
        if len(bons) < len(choix):
            raise Souci(f'{len(choix) - len(bons)} lettre(s) ont changé depuis l’affichage et restent à confirmer. Les autres sont confirmées.')
        return len(bons)

    @reserve_a_la_personne
    def retirer_confirmation(self, ref: str, libelle: str) -> None:
        with self._dossier() as d:
            d.retirer_confirmation(ref, libelle)
            d.noter(self.acteur, 'confirmation retirée', ref)

    @reserve_a_la_personne
    def ecarter_courrier(self, ref: str, libelle: str) -> None:
        self._moteur('ecarter_courrier', ref=ref, libelle=libelle)
        self.noter('courrier abandonné', ref)

    @reserve_a_la_personne
    def marquer_envoye(self, ref: str, libelle: str = 'request') -> None:
        self._moteur('marquer_envoye', ref=ref, libelle=libelle)
        self.noter('envoi fait par vous-même', ref)

    @reserve_a_la_personne
    def trancher(self, envoi: int, parti: bool) -> None:
        self._moteur('trancher', envoi=envoi, parti=parti)
        self.noter('envoi incertain réglé', 'parti' if parti else 'pas parti')

    @reserve_a_la_personne
    def classer(self, ref: str, issue: str) -> None:
        self._moteur('classer', ref=ref, issue=issue)
        self.noter('réponse classée', ref)

    @reserve_a_la_personne
    def marquer_lu(self, reponse: int) -> None:
        with self._dossier() as d:
            d.base.execute('UPDATE reponses SET lu = 1 WHERE id = ?', (reponse,))

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def recommande_poste(self, ref: str, jour: str, numero: str = '') -> None:
        self._moteur('recommande', ref=ref)  # refuse une demande inconnue ou trop récente
        try:
            poste = calendar.timegm(time.strptime(jour, '%Y-%m-%d'))
        except ValueError:
            raise Souci('Indiquez la date du dépôt à La Poste.') from None
        numero = ''.join(numero.split()).upper()
        if not time.time() - 366 * 86400 < poste <= time.time() or not re.fullmatch(r'[A-Z0-9]{0,20}', numero):
            raise Souci('Vérifiez la date et le numéro de suivi.')
        with self._dossier() as d:
            d.base.execute('INSERT OR REPLACE INTO recommandes VALUES (?, ?, ?)', (ref, poste, numero))
            d.noter(self.acteur, 'recommandé posté', ref)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def plainte_deposee(self, ref: str) -> None:
        self._moteur('plainte', ref=ref)  # refuse une demande inconnue ou trop récente
        with self._dossier() as d:
            d.base.execute('INSERT OR IGNORE INTO plaintes VALUES (?, ?)', (ref, int(time.time())))
            d.noter(self.acteur, 'plainte déposée', ref)

    # Notes : la personne seule décide de ce qui sort de son espace
    def _note(self, d: Dossier, cle: str, note: int) -> dict[str, Any]:
        trouvee = d.une('SELECT * FROM notes WHERE id = ? AND courtier = ?', note, cle)
        if not trouvee:
            raise Souci('Cette note n’existe plus.')
        return trouvee

    @reserve_a_la_personne
    def partager_note(self, cle: str, note: int) -> None:
        with self._dossier() as d:
            n = self._note(d, cle, note)
        self._verifier_note(n['obstacle'], n['texte'], n['source'])  # le profil a pu changer depuis
        self.comptes.partager(self.compte, n)
        self.noter('note partagée avec la famille')

    @reserve_a_la_personne
    def reprendre_note(self, cle: str, note: int) -> None:
        with self._dossier() as d:
            self._note(d, cle, note)
        self.comptes.reprendre(self.compte, note)
        self.noter('note reprise à la famille')

    @reserve_a_la_personne
    def supprimer_note(self, cle: str, note: int) -> None:
        with self._dossier() as d:
            self._note(d, cle, note)
            self.comptes.reprendre(self.compte, note)  # la copie d'abord : une coupure ne doit pas la laisser sans original
            d.base.execute('DELETE FROM notes WHERE id = ?', (note,))
            d.noter(self.acteur, 'note supprimée')

    # Réglages : la personne seule
    def plafond(self, d: Dossier) -> int:
        voulu = min(int(d.reglage('plafond', 20)), self.comptes.config.plafond_max)
        return min(voulu, TEMOIN_PAR_JOUR) if d.reglage('temoin') else voulu

    @reserve_a_la_personne
    def devenir_temoin(self) -> None:
        self._moteur('devenir_temoin')
        self.noter('espace devenu témoin')

    @reserve_a_la_personne
    def noter_signal(self, ref: str) -> str:
        """Range le verdict suspect en note privée, au texte fixe. La partager reste un autre geste. Rend la clé de la société."""
        d = self.demande(ref)
        if d['verdict'] != 'suspecte':
            raise Souci('Aucun signal à noter pour cette demande.')
        self.noter_obstacle(d['cle'], 'reponse_automatique', SIGNAL)
        return str(d['cle'])

    @reserve_a_la_personne
    def regler(self, plafond: int, relances_auto: bool, pause: bool) -> None:
        if not 1 <= plafond <= self.comptes.config.plafond_max:
            raise Souci(f'Le plafond va de 1 à {self.comptes.config.plafond_max} lettres par jour.')
        with self._dossier() as d:
            d.regler('plafond', plafond)
            d.regler('relances_auto', relances_auto)
            d.regler('pause', pause)
            d.noter(self.acteur, 'réglages changés')

    def _messagerie(self) -> dict[str, Any]:
        with self._dossier() as d:
            boite = d.reglage('messagerie')
        if not boite:
            raise Souci('Reliez d’abord votre messagerie.')
        secret = json.loads(self.comptes.config.coffre.decrypt(boite['secret'].encode()))
        if secret['compte'] != self.compte.id:  # un secret copié d'un dossier à l'autre ne s'ouvre pas
            raise Souci('Ces réglages de messagerie ne sont pas les vôtres. Saisissez-les de nouveau.')
        self._verifier_serveurs(boite)
        return {**{c: boite[c] for c in ('smtp_hote', 'smtp_port', 'smtp_securite', 'imap_hote', 'imap_port', 'imap_securite', 'utilisateur')},
                'mot_de_passe': secret['mot_de_passe'], 'ca': self.comptes.config.ca_messagerie}

    def _verifier_serveurs(self, boite: dict[str, Any]) -> None:
        for protocole in ('smtp', 'imap'):
            hote, port = boite[protocole + '_hote'], int(boite[protocole + '_port'])
            if not re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)*', hote):
                raise Souci('Nom de serveur invalide.')
            if not self.comptes.config.messagerie_privee and (port not in PORTS[protocole] or not adresses_publiques(hote, port)):
                raise Souci('Ce serveur n’est pas une messagerie publique sur un port habituel (465 ou 587, 993 ou 143).')

    @reserve_a_la_personne
    def relier_messagerie(self, smtp_hote: str, smtp_port: int, imap_hote: str, imap_port: int, utilisateur: str, mot_de_passe: str) -> None:
        profil = self._moteur('vue')['profil']
        if not profil:
            raise Souci('Remplissez d’abord votre profil.')
        if not mot_de_passe:
            raise Souci('Saisissez le mot de passe d’application.')
        boite = {'adresse': profil['email'], 'smtp_hote': smtp_hote.strip().lower(), 'smtp_port': smtp_port, 'smtp_securite': 'ssl' if smtp_port == 465 else 'starttls',
                 'imap_hote': imap_hote.strip().lower(), 'imap_port': imap_port, 'imap_securite': 'starttls' if imap_port == 143 else 'ssl', 'utilisateur': utilisateur.strip() or profil['email']}
        self._verifier_serveurs(boite)
        essai = {**boite, 'mot_de_passe': mot_de_passe, 'ca': self.comptes.config.ca_messagerie}
        moteur.appeler(self.comptes.dossier_de(self.compte.id), 'tester_messagerie', {}, essai, 90)
        boite['secret'] = self.comptes.config.coffre.encrypt(json.dumps({'compte': self.compte.id, 'mot_de_passe': mot_de_passe}).encode()).decode()
        with self._dossier() as d:
            d.regler('messagerie', boite)
            d.noter(self.acteur, 'messagerie reliée')

    @reserve_a_la_personne
    def oublier_messagerie(self) -> None:
        with self._dossier() as d:
            d.base.execute("DELETE FROM reglages WHERE cle = 'messagerie'")
            d.noter(self.acteur, 'messagerie oubliée')

    @reserve_a_la_personne
    def tout_supprimer(self) -> None:
        self.comptes.supprimer(self.compte.id)

    # Protéger la maison : l'agent propose un geste, la personne seule dit ce qu'elle a fait
    def protections(self) -> dict[str, Any]:
        with self._dossier() as d:
            return bouclier.tableau(d)

    def proposer_protection(self, cle: str, motif: str) -> None:
        with self._dossier() as d:
            bouclier.conseiller(d, cle, motif, self.acteur)
            d.noter(self.acteur, 'protection conseillée', bouclier.gestes()[cle]['titre'])

    @reserve_a_la_personne
    def choisir_protection(self, cle: str, choix: str) -> None:
        with self._dossier() as d:
            titre = bouclier.choisir(d, cle, choix)
            d.noter(self.acteur, {'pose': 'protection posée', 'ecarte': 'protection écartée', '': 'protection remise'}[choix], titre)

    # Couper les fils : l'agent lit, propose et note ce qu'il a préparé ; la personne seule ajoute, change et garde
    def fils(self) -> dict[str, Any]:
        with self._dossier() as d:
            return pivots.tableau(d)

    def proposer_coupure(self, fil: int, motif: str) -> None:
        with self._dossier() as d:
            d.noter(self.acteur, 'compte proposé à changer', pivots.conseiller(d, fil, motif, self.acteur))

    def noter_remplacement(self, fil: int) -> None:
        with self._dossier() as d:
            d.noter(self.acteur, 'remplacement noté prêt', pivots.preparer(d, fil, self.acteur))

    @reserve_a_la_personne
    def cocher_kit(self, etape: str, faite: bool) -> None:
        with self._dossier() as d:
            pivots.cocher_kit(d, etape, faite)
            d.noter(self.acteur, 'kit : étape faite' if faite else 'kit : étape à refaire', pivots.KIT[etape])

    @reserve_a_la_personne
    def ajouter_fil(self, service: str, pivot: str, sorte: str) -> str:
        with self._dossier() as d:
            nom = pivots.ajouter(d, service, pivot, sorte)
            d.noter(self.acteur, 'fil ajouté', nom)
        return nom

    @reserve_a_la_personne
    def marquer_fil(self, fil: int, etat: str) -> None:
        with self._dossier() as d:
            d.noter(self.acteur, 'fil : ' + pivots.ETATS.get(etat, ''), pivots.marquer(d, fil, etat))

    @reserve_a_la_personne
    def retirer_fil(self, fil: int) -> None:
        with self._dossier() as d:
            pivots.retirer(d, fil)
            d.noter(self.acteur, 'fil retiré')

    # Radar : l'agent peut lire, signaler une page et conseiller ; la personne prouve, trie et décide
    def radar(self) -> dict[str, Any]:
        profil = self._moteur('vue')['profil'] or {}
        with self._dossier() as d:
            return radar.tableau(d, self.comptes.config, profil.get('city', ''))

    @pas_pour_un_temoin
    def analyser(self) -> dict[str, Any]:
        with self._verrou(), self._dossier() as d:
            return radar.analyser(d, self.comptes.config)

    @pas_pour_un_temoin
    def signaler(self, url: str, titre: str, contenus: list[str], a_moi: bool = False) -> None:
        with self._dossier() as d:
            radar.signaler(d, url, titre, contenus, a_moi and self.genre == 'personne', '' if self.genre == 'personne' else 'Signalée par votre ' + self.acteur)
            d.noter(self.acteur, 'page signalée au radar')

    @pas_pour_un_temoin
    def conseiller(self, constat: int, choix: str, motif: str) -> None:
        with self._dossier() as d:
            radar.conseiller(d, constat, choix, motif)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def trier(self, constat: int, moi: bool | None) -> None:
        with self._dossier() as d:
            radar.trier(d, constat, moi)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def decider(self, constat: int, choix: str) -> str:
        """Rend la suite : le nom du courtier dont la lettre vient d'être préparée, ou vide."""
        with self._dossier() as d:
            ligne = radar.decider(d, constat, choix)
        if choix != 'demander' or ligne['source'] != radar.A_LA_MAIN or not self._moteur('vue')['profil']:
            return ''
        courtier = self._moteur('courtier_du_site', domaine=urlsplit(ligne['lien']).hostname or '')
        if courtier:
            self.preparer(cles=[courtier['cle']])
        return str(courtier.get('nom', ''))

    @pas_pour_un_temoin
    def lettre_page(self, constat: int) -> str:
        """Le texte à envoyer soi-même au site."""
        c = next((c for c in self.radar()['constats'] if c['id'] == constat), None)
        if not c or c['source'] != radar.A_LA_MAIN or c['tri'] != 'moi':  # un registre ou un compte à soi a sa propre démarche
            raise Souci('Aucune lettre pour ce constat.')
        profil = self._moteur('vue')['profil'] or {}
        return lettres_fr.page(profil.get('name') or self.compte.nom, c['lien'], c['donnees'])

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def supprimer_page(self, constat: int) -> None:
        with self._dossier() as d:
            radar.supprimer(d, constat)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def surveiller(self, genre: str, valeur: str = '', naissance: str = '') -> None:
        with self._dossier() as d:
            radar.ajouter(d, self.comptes.config, genre, valeur, naissance)
            d.noter(self.acteur, 'surveillance demandée', genre)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def prouver(self, surveille: int, code: str = '') -> None:
        with self._verrou(), self._dossier() as d:
            radar.prouver(d, self.comptes.config, surveille, code)
            d.noter(self.acteur, 'possession prouvée')

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def accorder(self, surveille: int, accord: bool) -> None:
        with self._dossier() as d:
            radar.accorder(d, surveille, accord)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def ne_plus_surveiller(self, surveille: int) -> None:
        with self._dossier() as d:
            radar.retirer(d, surveille)

    @reserve_a_la_personne
    @pas_pour_un_temoin
    def traiter(self, constat: int, traite: bool) -> None:
        with self._dossier() as d:
            radar.traiter(d, constat, traite)
