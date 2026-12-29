"""Au-delà de l'e-mail : preuves de l'effacement, mise en demeure en recommandé, nouveau tour des courtiers."""

from __future__ import annotations

import re
import time

from soutien import Agent, Essai


class Escalade(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.n = self.navigateur()
        self.n.remplir_profil()
        self.relier(self.n)
        self.n.faire('/preparer')
        lettre = self.lettres(self.n)[0]
        self.ref = lettre.split('|')[0]
        self.n.faire('/envois/confirmer', {'lettre': lettre, 'relu': '1'})
        self.lancer('envoi')
        self.premiere = self.messagerie.recus[0]

    def lancer(self, operation: str) -> None:
        self.n.faire('/lancer', {'operation': operation})
        self.attendre()

    def test_preuves_puis_recommande_puis_plainte(self) -> None:
        self.messagerie.repondre('camille@example.com', self.premiere, 'Bonjour,\n\nVos données ont été supprimées.\n\nCordialement')
        self.lancer('lecture')
        self.assertIn('Demander des preuves', self.n.lire('/demandes/' + self.ref))
        jeton = re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0)  # type: ignore[union-attr]
        Agent(self.service, jeton).appeler('demander_preuves', ref=self.ref)  # un agent prépare
        self.lancer('envoi')
        self.assertEqual(len(self.messagerie.recus), 1)  # rien ne part sans la personne
        lettre = next(v for v in self.lettres(self.n) if v.startswith(self.ref + '|preuves|'))
        self.n.faire('/envois/confirmer', {'lettre': lettre, 'relu': '1'})
        self.lancer('envoi')
        texte = self.messagerie.recus[1].get_content()
        self.assertIn('sauvegardes', texte)
        self.assertIn('article 19', texte)
        self.assertIn('se fait une fois', self.n.faire(f'/demandes/{self.ref}/preuves'))
        self.assertIn('trop tôt', self.n.lire(f'/demandes/{self.ref}/recommande'))

        # Un mois de silence : la mise en demeure, puis la plainte qui la cite.
        self.vieillir('camille', 32)
        with self.service.comptes.dossier(self.compte('camille').id) as d:
            d.base.execute('UPDATE reponses SET recu = recu - ?', (33 * 86400,))
        page = self.n.lire(f'/demandes/{self.ref}/recommande')
        self.assertIn('Lettre recommandée avec avis de réception', page)
        self.assertIn('[Adresse du siège]', page)  # jamais devinée
        self.assertIn('vous ne m’avez pas dit quelles mesures', page)
        hier = time.strftime('%Y-%m-%d', time.gmtime(time.time() - 86400))
        self.assertIn('Vérifiez la date', self.n.faire(f'/demandes/{self.ref}/recommande', {'jour': '2099-01-01'}))
        self.assertIn('1A23456789', self.n.faire(f'/demandes/{self.ref}/recommande', {'jour': hier, 'numero': '1A 234 567 89'}))
        plainte = self.n.lire(f'/demandes/{self.ref}/plainte')
        self.assertIn('mise en demeure par lettre recommandée n° 1A23456789', plainte)
        self.assertIn('Je ne peux donc pas savoir si mes données ont été effacées', plainte)

    def test_une_reponse_aux_preuves_arrete_l_escalade(self) -> None:
        self.messagerie.repondre('camille@example.com', self.premiere, 'Vos données ont été supprimées.')
        self.lancer('lecture')
        self.n.faire(f'/demandes/{self.ref}/preuves')
        self.n.faire('/envois/confirmer', {'lettre': next(v for v in self.lettres(self.n) if '|preuves|' in v), 'relu': '1'})
        self.lancer('envoi')
        self.vieillir('camille', 32)
        self.messagerie.repondre('camille@example.com', self.messagerie.recus[1], 'Effacement fait le 3 mars. Sauvegardes purgées le 3 avril. Aucun destinataire.')
        self.lancer('lecture')
        self.assertIn('trop tôt', self.n.lire(f'/demandes/{self.ref}/plainte'))

    def test_societe_deja_sanctionnee(self) -> None:
        self.n.faire('/preparer', {'cle': 'more-kaspr'})
        lettre = next(v for v in self.lettres(self.n) if v.split('|')[0] != self.ref and 'Kaspr' in self.n.lire('/demandes/' + v.split('|')[0]))
        ref = lettre.split('|')[0]
        self.assertIn('Déjà sanctionnée (CNIL, 2024)', self.n.lire('/demandes/' + ref))
        self.n.faire('/envois/confirmer', {'lettre': lettre, 'relu': '1'})
        self.lancer('envoi')
        self.assertNotIn('Passer aux grands moyens', self.n.lire('/demandes/' + ref))  # le délai d'un mois vaut aussi pour elle
        self.vieillir('camille', 32)
        page = self.n.lire('/demandes/' + ref)
        self.assertIn('Passer aux grands moyens', page)
        self.assertNotIn('attendre l’effet d’une relance', page)

    def test_nouveau_tour_apres_six_mois(self) -> None:
        self.messagerie.repondre('camille@example.com', self.premiere, 'Vos données ont été supprimées.')
        self.lancer('lecture')
        avant = len(self.lettres(self.n))
        self.service.planificateur.passer()
        self.assertEqual(len(self.lettres(self.n)), avant)
        self.vieillir('camille', 181)
        self.service.planificateur.passer(time.time() + 40 * 86400)
        self.assertEqual(len(self.lettres(self.n)), avant + 1)  # préparée de nouveau, à confirmer
        self.assertEqual(len(self.messagerie.recus), 1)
