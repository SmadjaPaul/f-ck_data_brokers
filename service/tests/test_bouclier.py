"""« Protéger la maison » : des gestes bien formés, un choix qui reste à la personne et à elle seule."""

from __future__ import annotations

import json
import re
from datetime import date

from soutien import Agent, Essai

from famille import bouclier, fiches


class Gestes(Essai):
    def test_les_donnees_sont_bien_formees(self) -> None:
        brut = json.loads(bouclier.FICHIER.read_text(encoding='utf-8'))['gestes']
        self.assertEqual(len({g['cle'] for g in brut}), len(brut))
        self.assertTrue(12 <= len(brut) <= 15)
        for g in brut:
            with self.subTest(g['cle']):
                self.assertRegex(g['cle'], r'^[a-z][a-z-]+$')
                self.assertIn(g['niveau'], bouclier.NIVEAUX)
                self.assertTrue(all(g[c] for c in ('titre', 'pourquoi', 'duree', 'cout', 'source', 'liens')))
                self.assertTrue(1 <= len(g['etapes']) <= 6)
                self.assertTrue(all(lien['nom'] and fiches.https(lien['url']) for lien in g['liens']))
                self.assertLessEqual(date.fromisoformat(g['verifie_le']), date.today())
                self.assertNotIn('@', json.dumps(g))


class Choix(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.n = self.navigateur('camille', 'Camille Exemple')
        self.agent = Agent(self.service, re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0))  # type: ignore[union-attr]

    def etats(self, agent: Agent) -> dict[str, str]:
        return {g['cle']: g['etat'] for g in agent.appeler('bouclier')['gestes']}

    def test_chacun_chez_soi(self) -> None:
        autre = self.navigateur('dominique', 'Dominique Modele')
        self.assertIn('<strong>1</strong> protection posée', self.n.faire('/bouclier', {'cle': 'cookies', 'choix': 'pose'}))
        self.agent.appeler('proposer_protection', cle='alias', motif='Un motif propre à Camille')
        page = autre.lire('/bouclier')
        self.assertIn('<strong>0</strong>', page)
        self.assertNotIn('propre à Camille', page)

    def test_un_agent_propose_mais_ne_coche_pas(self) -> None:
        self.agent.appeler('proposer_protection', cle='pi-hole', motif='Vous aimez bricoler.')
        page = self.n.lire('/bouclier')
        self.assertIn('Conseil de votre agent essai : « Vous aimez bricoler. »', page)
        self.assertEqual(self.etats(self.agent)['pi-hole'], 'a_faire')
        self.assertIn('<strong>0</strong>', page)
        for args in ({'cle': 'alias', 'motif': 'Voir https://exemple.example.org'}, {'cle': 'inconnu', 'motif': 'x'}, {'cle': 'alias', 'motif': ''}):
            self.assertTrue(self.agent.brut('tools/call', {'name': 'proposer_protection', 'arguments': args}).json()['result']['isError'], args)

    def test_un_geste_ecarte_ne_revient_pas(self) -> None:
        def propose() -> str:
            return re.search(r'<section class="suite"><h3>(.*?)</h3>', self.n.lire('/bouclier')).group(1)  # type: ignore[union-attr]
        premier = propose()
        self.n.faire('/bouclier', {'cle': 'cookies', 'choix': 'ecarte'})
        self.assertNotEqual(propose(), premier)
        self.assertTrue(self.agent.brut('tools/call', {'name': 'proposer_protection', 'arguments': {'cle': 'cookies', 'motif': 'Quand même.'}}).json()['result']['isError'])
        self.assertEqual(self.etats(self.agent)['cookies'], 'ecarte')
        self.assertNotEqual(propose(), premier)
        self.n.faire('/bouclier', {'cle': 'cookies', 'choix': ''})
        self.assertEqual(propose(), premier)
