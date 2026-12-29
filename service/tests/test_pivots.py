"""« Couper les fils » : la liste reste chez chacun, un agent prépare sans décider, rien de secret n'y entre."""

from __future__ import annotations

import re

from soutien import Agent, Essai

from famille import pivots
from famille.config import ConfigInvalide


class Fils(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.n = self.navigateur()
        self.agent = Agent(self.service, re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0))  # type: ignore[union-attr]

    def ajouter(self, service: str, sorte: str = 'libre', pivot: str = 'adresse') -> str:
        return self.n.faire('/pivots/ajouter', {'service': service, 'pivot': pivot, 'sorte': sorte})

    def propose(self) -> str:
        return re.search(r'<section class="suite"><h2>(.*?)</h2>', self.n.lire('/pivots')).group(1)  # type: ignore[union-attr]

    def refus(self, outil: str, **args: object) -> bool:
        return self.agent.brut('tools/call', {'name': outil, 'arguments': args}).json()['result']['isError']

    def test_l_important_d_abord_et_l_agent_ne_coche_pas(self) -> None:
        self.ajouter('Forum')
        self.ajouter('Banque Exemple', 'important')
        self.assertEqual(self.propose(), 'Banque Exemple')
        self.assertIn('gardez la vraie information', self.n.lire('/pivots'))
        ids = {c['service']: c['id'] for g in self.agent.appeler('pivots')['fils'] for c in g['comptes']}
        self.assertTrue(self.refus('proposer_coupure', fil=ids['Banque Exemple'], motif='x'))
        self.assertTrue(self.refus('noter_remplacement_pret', fil=ids['Banque Exemple']))
        self.assertTrue(self.refus('proposer_coupure', fil=ids['Forum'], motif='Voir https://exemple.example.org'))
        self.agent.appeler('noter_remplacement_pret', fil=ids['Forum'])
        self.assertEqual(self.propose(), 'Forum')
        self.assertIn('<strong>0</strong> fil coupé', self.n.lire('/pivots'))
        self.assertIn('<strong>1</strong> fil coupé', self.n.faire('/pivots', {'fil': ids['Forum'], 'etat': 'change'}))
        self.assertTrue(self.refus('noter_remplacement_pret', fil=ids['Forum']))

    def test_chacun_chez_soi_et_tout_part_avec_l_espace(self) -> None:
        self.ajouter('Service de Camille')
        autre = self.navigateur('dominique', 'Dominique Modele')
        self.assertNotIn('Service de Camille', autre.lire('/pivots'))
        autre.faire('/pivots', {'fil': 1, 'etat': 'change'})
        autre.faire('/pivots/retirer', {'fil': 1})
        self.assertIn('<strong>0</strong> fil coupé', self.n.lire('/pivots'))
        self.n.faire('/reglages/supprimer', {'mot': 'SUPPRIMER'})
        self.assertNotIn('Service de Camille', self.navigateur().lire('/pivots'))

    def test_ni_adresse_ni_numero(self) -> None:
        for saisie in ('camille@example.com', '06 00 00 00 00', 'https://exemple.example.org', ''):
            self.ajouter(saisie)
        self.assertEqual(self.agent.appeler('pivots')['fils'], [])

    def test_noms_d_emprunt(self) -> None:
        for nom in pivots.pseudonymes(50):
            self.assertRegex(nom['pseudo'], r'^[a-z]+\d{3}$')
        self.assertIn('Jamais le nom d’une vraie personne', self.n.lire('/pivots/pseudo'))


class Guide(Essai):
    def test_sans_variable_un_seul_parcours(self) -> None:
        page = self.navigateur().lire('/pivots/guide?chemin=famille')
        self.assertIn('Prenez un service d’alias', page)
        self.assertNotIn('domaine de la famille', page)

    def test_avec_variable(self) -> None:
        self.env = {'ALIAS_NOM': 'Alias de la maison', 'ALIAS_URL': 'https://alias.example.org'}
        self.demarrer()
        page = self.navigateur().lire('/pivots/guide?chemin=famille')
        self.assertIn('<a href="https://alias.example.org"', page)
        for faux in ({'ALIAS_NOM': 'x'}, {'ALIAS_NOM': 'x', 'ALIAS_URL': 'javascript:alert(1)'}):
            self.env = faux
            self.assertRaises(ConfigInvalide, self.demarrer)
