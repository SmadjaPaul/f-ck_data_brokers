"""Le kit de départ : la personne seule coche, chacune pour soi, et rien de ce qu'elle copie n'est gardé."""

from __future__ import annotations

import re

from soutien import Agent, Essai

from famille import pivots
from famille.actions import Actions
from famille.erreurs import Interdit


class Kit(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.n = self.navigateur()
        self.agent = Agent(self.service, re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0))  # type: ignore[union-attr]

    def faites(self) -> set[str]:
        return {e['cle'] for e in self.agent.appeler('pivots')['kit_de_depart']['etapes'] if e['faite']}

    def test_la_personne_avance_et_l_agent_regarde(self) -> None:
        agent = Actions(self.service.comptes, self.compte('camille'), 'agent', 'essai')
        for etape in pivots.KIT:
            page = self.n.lire('/pivots/kit')
            self.assertIn(pivots.KIT[etape], page)
            self.assertEqual(len(re.findall(r'<button class="">', page)), 1, 'une action principale par écran')
            self.assertRaises(Interdit, agent.cocher_kit, etape, True)
            self.assertIn('href="/pivots/kit"', self.n.lire('/pivots'))
            self.n.faire('/pivots/kit', {'etape': etape, 'faite': '1'})
            self.assertIn(etape, self.faites())
        self.assertNotIn('href="/pivots/kit"', self.n.lire('/pivots'))
        self.assertEqual(self.faites(), set(pivots.KIT))
        autre = self.navigateur('dominique', 'Dominique Modele')
        self.assertIn('href="/pivots/kit"', autre.lire('/pivots'))

    def test_le_nom_tire_n_est_pas_garde(self) -> None:
        pseudo = re.search(r'Pseudo : (\w+)', self.n.lire('/pivots/kit?etape=nom')).group(1)  # type: ignore[union-attr]
        self.n.faire('/pivots/kit', {'etape': 'nom', 'faite': '1'})
        for fichier in self.dossier('camille').rglob('*'):
            if fichier.is_file():
                self.assertNotIn(pseudo.encode(), fichier.read_bytes(), fichier.name)
