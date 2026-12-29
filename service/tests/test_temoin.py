"""L'espace témoin : un nom inventé, une boîte neuve, une question, et aucune suite."""

from __future__ import annotations

import html
import re
import time

from soutien import Agent, Essai

from famille import dossier
from famille.actions import Actions
from famille.erreurs import Interdit, Souci

SUPPRIME, RIEN = 'Vos données ont été supprimées.', 'Nous ne détenons aucune donnée vous concernant.'
PIECE = 'Merci de nous envoyer une copie de votre pièce d’identité.'


class Temoin(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.n = self.navigateur()

    def devenir(self, n=None) -> str:
        return (n or self.n).faire('/temoin', {'neuve': '1', 'definitif': '1'})

    def lancer(self, operation: str = 'envoi') -> None:
        self.n.faire('/lancer', {'operation': operation})
        self.attendre()

    def agent(self) -> Agent:
        return Agent(self.service, re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0))  # type: ignore[union-attr]

    def actions(self, genre: str = 'personne') -> Actions:
        return Actions(self.service.comptes, self.compte('camille'), genre)  # type: ignore[arg-type]

    def installer(self) -> None:
        self.assertIn('maintenant un témoin', self.devenir())
        self.n.faire('/profil', {'nom': 'Zébulon Tartempion', 'courriel': 'camille@example.com', 'lieu': 'france'})
        self.relier(self.n)
        self.n.faire('/preparer')

    def confirmer(self, combien: int) -> list[str]:
        lettres = self.lettres(self.n)[:combien]
        self.n.faire('/envois/confirmer', {'lettre': lettres, 'relu': '1'})
        return [v.split('|')[0] for v in lettres]

    def verdicts(self) -> dict[str, str]:
        return {d['ref']: d['verdict'] for d in self.actions().etat()['demandes']}

    def test_reserve_a_la_personne_et_seulement_avant_tout_envoi(self) -> None:
        for genre in ('agent', 'tache'):
            with self.assertRaises(Interdit):
                self.actions(genre).devenir_temoin()
        self.n.remplir_profil()
        self.relier(self.n)
        self.n.faire('/preparer')
        self.assertIn('Cochez les deux cases', self.n.faire('/temoin', {'neuve': '1'}))
        self.confirmer(1)
        self.lancer()
        self.assertIn('déjà parties', self.devenir())
        self.assertFalse(self.actions().temoin())

    def test_ce_qui_etait_prepare_est_efface(self) -> None:
        self.n.remplir_profil()
        self.relier(self.n)
        self.n.faire('/preparer')
        self.devenir()
        etat = self.actions().etat()
        self.assertEqual((etat['profil'], etat['demandes'], etat['messagerie_prete']), ({}, [], False))
        self.assertIn('déjà un témoin', self.devenir())
        with self.assertRaisesRegex(Souci, 'une adresse'):
            self.actions().definir_profil(nom='Zébulon Tartempion', courriel='camille@example.com', autres='c@example.org', lieu='france')
        with self.assertRaises(Interdit):
            self.actions('agent').definir_profil(nom='Autre', courriel='camille@example.com', lieu='france')

    def test_la_lettre_demande_sans_rien_affirmer(self) -> None:
        self.installer()
        self.confirmer(5)
        self.lancer()
        for lettre in self.messagerie.recus:
            tout = str(lettre['Subject']) + lettre.get_content()
            self.assertIn('camille@example.com', tout)
            for absent in ('effac', 'Effac', 'eras', 'delet', 'opposition', 'mes données', 'my data', 'my own', 'Tartempion'):
                self.assertNotIn(absent, tout)
        textes = [f['texte'] for f in self.actions()._moteur('vue')['formulaires']]
        for texte in textes:
            self.assertNotIn('effac', texte)

    def test_verdicts_aucune_suite_et_interdictions_apres_un_mois(self) -> None:
        self.installer()
        refs = self.confirmer(4)
        self.lancer()
        recus = {re.search(r'req-[0-9a-f]{8}', str(m['Subject'])).group(0): m for m in self.messagerie.recus}  # type: ignore[union-attr]
        self.assertEqual(set(self.verdicts()[r] for r in refs), {'attente'})
        for ref, texte in zip(refs, (SUPPRIME, RIEN, PIECE)):
            self.messagerie.repondre('camille@example.com', recus[ref], texte)
        self.lancer('lecture')
        self.vieillir('camille', 32)
        self.assertEqual([self.verdicts()[r] for r in refs], ['suspecte', 'coherente', 'piece', 'silence'])
        self.assertEqual({i['label'] for i in self.actions()._moteur('vue')['file']} - {'request'}, set())
        page = html.unescape(self.n.lire('/demandes'))
        for mot in ('Réponse suspecte', 'Réponse cohérente', 'Demande une pièce', 'Silence'):
            self.assertIn(mot, page)

        partis = len(self.messagerie.recus)
        for _ in range(2):
            self.service.planificateur.passer(time.time() + 40 * 86400)
            self.vieillir('camille', 200)
        self.assertEqual(len(self.messagerie.recus), partis)  # ni relance, ni réponse, ni nouveau tour
        etat = self.actions().etat()
        self.assertEqual({d['plainte'] for d in etat['demandes']}, {''})
        self.assertNotIn('echec', str([t['resultat'] for t in etat['taches']]))

        ref, agent = refs[3], self.agent()
        for outil, args in (('relancer', {}), ('demander_preuves', {'ref': refs[0]}), ('texte_recommande', {'ref': ref}), ('texte_plainte', {'ref': ref}), ('analyser_radar', {}),
                            ('signaler_page', {'url': 'https://forum.example.org/1', 'titre': 'x', 'contenus': []}), ('lettre_page', {'constat': 1})):
            with self.assertRaisesRegex(AssertionError, 'témoin'):
                agent.appeler(outil, **args)
        for action, args in (('plainte_deposee', (ref,)), ('recommande_poste', (ref, '2026-01-01')), ('surveiller', ('courriel', 'camille@example.com'))):
            with self.assertRaisesRegex(Interdit, 'témoin'):
                getattr(self.actions(), action)(*args)
        with self.assertRaisesRegex(Interdit, 'témoin'):
            self.actions('tache').preparer()
        for action in ('relancer', 'plainte', 'recommande', 'demander_preuves'):  # le sous-processus refuse aussi
            with self.assertRaisesRegex(Souci, 'témoin'):
                self.actions()._moteur(action, **({} if action == 'relancer' else {'ref': ref}))
        for chemin in ('/demandes/' + ref, '/demandes/' + refs[0]):
            page = self.n.lire(chemin)
            for absent in ('grands moyens', 'mise en demeure', 'Demander des preuves'):
                self.assertNotIn(absent, page)
        etat_agent = agent.appeler('etat')
        self.assertTrue(etat_agent['espace_temoin'])
        self.assertIn('suspecte', [d['verdict'] for d in etat_agent['demandes']])
        self.assertIn('témoin', self.n.lire('/radar'))

    def test_un_renvoi_vers_le_formulaire_reste_sans_suite(self) -> None:
        self.installer()
        ref = self.confirmer(1)[0]
        self.lancer()
        for texte in ('Merci d’utiliser notre formulaire en ligne pour exercer vos droits.', PIECE, 'Nous refusons votre demande.'):
            self.messagerie.repondre('camille@example.com', self.messagerie.recus[0], texte)
        self.lancer('lecture')
        vue = self.actions()._moteur('vue')
        self.assertEqual([i['label'] for i in vue['file'] if i['ref'] == ref], [])
        self.assertNotIn(ref, [f['ref'] for f in vue['formulaires']])

    def test_les_reglages_suivent(self) -> None:
        self.installer()
        self.assertIn('Entre 1 et 5.', self.n.lire('/reglages'))
        self.assertNotIn('relances après un mois', self.n.lire('/reglages'))

    def test_le_signal_passe_par_une_note_partagee_sans_nom(self) -> None:
        self.installer()
        ref = self.confirmer(1)[0]
        self.lancer()
        self.assertIn('Aucun signal', self.n.faire(f'/demandes/{ref}/signal'))
        self.messagerie.repondre('camille@example.com', self.messagerie.recus[0], SUPPRIME)
        self.lancer('lecture')
        with self.assertRaises(Interdit):
            self.actions('agent').noter_signal(ref)
        self.assertIn('Noter ce signal', self.n.lire('/demandes/' + ref))
        cle = self.actions().demande(ref)['cle']
        page = '/courtiers/' + cle
        autre = self.navigateur('dominique', 'Dominique Exemple')
        self.assertIn('Signal noté', self.n.faire(f'/demandes/{ref}/signal'))
        self.assertNotIn('déjà vue comme automatique</h3><p>Signal', autre.lire(page))  # rien ne sort sans la personne
        note = self.actions().fiche_courtier(cle)['notes'][0]
        self.n.faire(page + '/partager', {'note': note['id']})
        vue = html.unescape(autre.lire(page))
        self.assertIn('Réponse déjà vue comme automatique', vue)
        self.assertIn('pas une preuve', vue)
        for absent in ('Camille', 'Tartempion', 'camille', 'fraude'):
            self.assertNotIn(absent, vue.split('<main')[1])

    def test_une_seule_demande_par_societe(self) -> None:
        """Vrai quelle que soit la longueur de la liste : on part de quelques sociétés, loin du maximum."""
        self.devenir()
        self.n.faire('/profil', {'nom': 'Zébulon Tartempion', 'courriel': 'camille@example.com', 'lieu': 'france'})
        cles = [c['cle'] for c in self.actions().chercher()['courtiers'][:3]]
        for _ in range(2):
            self.actions().preparer(cles=cles)
            self.assertCountEqual([d['cle'] for d in self.actions().etat()['demandes']], cles)

    def test_peu_de_lettres(self) -> None:
        self.installer()
        etat = self.actions().etat()
        self.assertLessEqual(len(etat['demandes']), dossier.TEMOIN_EN_TOUT)
        self.assertEqual(etat['plafond'], 5)
        self.confirmer(8)
        self.lancer()
        self.assertEqual(len(self.messagerie.recus), 5)
        self.vieillir('camille', 2)
        with self.service.comptes.dossier(self.compte('camille').id) as d:  # 30 déjà parties : plus rien ne sort
            for i in range(25):
                d.base.execute("INSERT INTO envois (ref, libelle, destinataire, empreinte, debut, etat) VALUES (?, 'request', 'x', 'x', 0, 'parti')", (f'ancien{i}',))
        self.lancer()
        self.assertEqual(len(self.messagerie.recus), 5)

    def test_la_politique_de_referent_laisse_partir_l_origine(self) -> None:
        self.assertEqual(self.n.web.get('/').headers['referrer-policy'], 'same-origin')

    def test_un_compte_ordinaire_n_est_pas_touche(self) -> None:
        self.n.remplir_profil()
        self.relier(self.n)
        self.n.faire('/preparer')
        etat = self.actions().etat()
        self.assertEqual((etat['temoin'], etat['plafond'], {d['verdict'] for d in etat['demandes']}), (False, 20, {''}))
        self.assertTrue(any('effac' in i['body'].lower() or 'delet' in i['body'].lower() or 'eras' in i['body'].lower() for i in etat['file']))
        self.assertNotIn('Espace témoin</p>', self.n.lire('/'))
