"""« Protéger la maison » : des gestes bien formés, un choix qui reste à la personne et à elle seule."""

from __future__ import annotations

import json
import re
from datetime import date

from soutien import Agent, Essai, champ

from famille import bouclier, fiches


class Gestes(Essai):
    def test_les_donnees_sont_bien_formees(self) -> None:
        brut = json.loads(bouclier.FICHIER.read_text(encoding='utf-8'))['gestes']
        self.assertEqual(len({g['cle'] for g in brut}), len(brut))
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
        self.assistant = self.agent(self.n)
        self.cles = list(bouclier.gestes())  # aucun geste nommé : la liste livrée peut changer

    def etats(self, agent: Agent) -> dict[str, str]:
        return {g['cle']: g['etat'] for g in agent.appeler('bouclier')['gestes']}

    def propose(self) -> tuple[str, str]:
        """Le geste mis en avant : son titre et sa clé, lus dans la page."""
        section = self.n.lire('/bouclier').split('<section class="suite">', 1)[1]
        return re.search(r'<h3>(.*?)</h3>', section).group(1), champ(section, 'cle')  # type: ignore[union-attr]

    def refuse(self, **args: str) -> bool:
        return self.assistant.brut('tools/call', {'name': 'proposer_protection', 'arguments': args}).json()['result']['isError']

    def test_chacun_chez_soi(self) -> None:
        autre = self.navigateur('dominique', 'Dominique Modele')
        self.assertIn('<strong>1</strong>', self.n.faire('/bouclier', {'cle': self.cles[0], 'choix': 'pose'}))
        self.assistant.appeler('proposer_protection', cle=self.cles[-1], motif='Un motif propre à Camille')
        page = autre.lire('/bouclier')
        self.assertIn('<strong>0</strong>', page)
        self.assertNotIn('propre à Camille', page)

    def test_un_agent_propose_mais_ne_coche_pas(self) -> None:
        geste = self.cles[-1]
        self.assistant.appeler('proposer_protection', cle=geste, motif='Vous aimez bricoler.')
        page = self.n.lire('/bouclier')
        for attendu in ('essai', 'Vous aimez bricoler.', '<strong>0</strong>'):
            self.assertIn(attendu, page)
        self.assertEqual(self.etats(self.assistant)[geste], 'a_faire')
        for args in ({'cle': self.cles[0], 'motif': 'Voir https://exemple.example.org'}, {'cle': 'inconnu', 'motif': 'x'}, {'cle': self.cles[0], 'motif': ''},
                     {'cle': self.cles[0], 'motif': 'x' * (bouclier.MOTIF_MAX + 1)}):
            self.assertTrue(self.refuse(**args), args)

    def test_un_geste_ecarte_ne_revient_pas(self) -> None:
        titre, geste = self.propose()
        self.n.faire('/bouclier', {'cle': geste, 'choix': 'ecarte'})
        self.assertNotEqual(self.propose()[0], titre)
        self.assertTrue(self.refuse(cle=geste, motif='Quand même.'))
        self.assertEqual(self.etats(self.assistant)[geste], 'ecarte')
        self.assertNotEqual(self.propose()[0], titre)
        self.n.faire('/bouclier', {'cle': geste, 'choix': ''})
        self.assertEqual(self.propose()[0], titre)
