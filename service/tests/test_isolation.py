"""Deux personnes sur le même service. Aucune ne voit ni ne touche ce qui est à l'autre, sur le web comme en MCP.

Tout est découvert dans web.PAGES, web.ACTIONS et mcp.OUTILS : une page, une action ou un outil nouveau est essayé
d'office. S'il demande un champ ou un paramètre inconnu, le test dit où le déclarer."""

from __future__ import annotations

from typing import Any
from unittest import mock

from starlette.datastructures import ImmutableMultiDict
from starlette.testclient import TestClient

from famille import mcp, web
from famille.actions import Actions
from famille.erreurs import Souci
from famille.radar import service
from soutien import ARGUMENTS, CHAMPS, URL, Essai, arguments, concret

A_LA_FIN = '/reglages/supprimer'  # il ferme la session : après lui, plus rien à rejouer


class Voisins(Essai):
    def setUp(self) -> None:
        super().setUp()
        sans_reseau = mock.patch.object(service, 'actives', lambda config: [])
        sans_reseau.start()
        self.addCleanup(sans_reseau.stop)
        self.a = self.habitant('camille', 'Camille Exemple')
        self.b = self.habitant('dominique', 'Dominique Modele')

    def rien_de_camille(self, texte: str, ou: str) -> None:
        for secret in self.a.secrets:
            self.assertNotIn(secret.lower(), texte.lower(), ou)

    def test_aucune_page_ne_montre_l_autre(self) -> None:
        for chemin in web.PAGES:
            with self.subTest(chemin):
                reponse = self.b.n.web.get(concret(chemin, self.a.valeurs))
                self.assertLess(reponse.status_code, 500)
                self.rien_de_camille(reponse.text, chemin)
        self.assertEqual(self.b.n.web.get('/demandes/' + self.a.valeurs['ref']).status_code, 400)
        self.assertIn('Camille', self.a.n.lire('/demandes/' + self.a.valeurs['ref']))

    def test_aucune_action_web_n_atteint_l_autre(self) -> None:
        """Dominique rejoue chaque action avec les identifiants de Camille : l'espace de Camille reste identique."""
        champs: dict[str, Any] = {**CHAMPS, **self.a.valeurs, 'nom': 'Dominique Modele', 'courriel': 'dominique@example.com'}
        lus: set[str] = set()

        def espionner(methode: str) -> Any:
            origine = getattr(ImmutableMultiDict, methode)

            def lire(formulaire: Any, cle: str, *reste: Any) -> Any:
                lus.add(cle)
                return origine(formulaire, cle, *reste)
            return mock.patch.object(ImmutableMultiDict, methode, lire)

        avant, partis = self.photo('camille'), len(self.messagerie.recus)
        for chemin in sorted(web.ACTIONS, key=lambda c: c == A_LA_FIN):
            with self.subTest(chemin):
                lus.clear()
                with espionner('get'), espionner('getlist'):
                    reponse = self.b.n.poster(concret(chemin, self.a.valeurs), champs)
                self.assertNotIn(reponse.status_code, (401, 403, 404, 405, 500), 'l’action n’a pas été jouée')
                self.assertEqual(sorted(lus - {'csrf', *champs}), [], 'champ nouveau : déclarez-le dans CHAMPS (soutien.py)')
                self.attendre()
        self.assertEqual(self.photo('camille'), avant)
        self.assertNotIn('camille@example.com', [str(m['From']) for m in self.messagerie.recus[partis:]])
        self.assertEqual(self.a.agent.brut('tools/list').status_code, 200)

    def test_aucun_outil_mcp_n_atteint_l_autre(self) -> None:
        self.assertIn('Camille', self.a.agent.appeler('lire_demande', ref=self.a.valeurs['ref'])['corps'])
        avant, partis = self.photo('camille'), len(self.messagerie.recus)
        for nom in mcp.OUTILS:
            with self.subTest(nom):
                reponse = self.b.agent.brut('tools/call', {'name': nom, 'arguments': arguments(nom, {**ARGUMENTS, **self.a.valeurs})})
                self.assertIn('result', reponse.json())
                self.rien_de_camille(reponse.text, nom)
                self.attendre()
        self.assertEqual(self.photo('camille'), avant)
        self.assertNotIn('camille@example.com', [str(m['From']) for m in self.messagerie.recus[partis:]])

    def test_aucun_outil_ne_prend_de_compte_en_parametre(self) -> None:
        for nom in mcp.OUTILS:
            for args in ({'compte': self.compte('camille').id}, {'personne': 'camille'}):
                with self.subTest(nom, args=list(args)):
                    reponse = self.b.agent.brut('tools/call', {'name': nom, 'arguments': {**arguments(nom, {**ARGUMENTS, **self.a.valeurs}), **args}})
                    self.assertTrue(reponse.json()['result']['isError'])

    def test_les_listes_d_agents_restent_chez_soi(self) -> None:
        """Le même agent chez deux personnes : couper ou révoquer chez l'une ne coupe rien chez l'autre."""
        page = self.b.n.lire('/agents')
        for valeur in (self.a.valeurs['jeton'], self.a.valeurs['accord']):
            self.assertNotIn(valeur, page)

    def test_la_note_partagee_est_sans_auteur(self) -> None:
        fiche = self.b.n.lire('/courtiers/' + self.a.valeurs['cle'])
        self.assertIn('girafe', fiche)
        self.rien_de_camille(fiche, 'fiche')

    def test_un_mot_de_passe_copie_ne_s_ouvre_pas(self) -> None:
        with self.service.comptes.dossier(self.compte('camille').id) as d:
            boite = d.reglage('messagerie')
        with self.service.comptes.dossier(self.compte('dominique').id) as d:
            d.regler('messagerie', boite)
        with self.assertRaisesRegex(Souci, 'ne sont pas les vôtres'):
            Actions(self.service.comptes, self.compte('dominique'), 'personne')._messagerie()

    def test_jeton_d_agent_sans_valeur_sur_le_web(self) -> None:
        jeton = self.a.agent.jeton
        nu = TestClient(self.service.public, base_url=URL, cookies={'__Host-session': jeton})
        self.assertNotIn('Camille', nu.get('/', headers={'authorization': 'Bearer ' + jeton}).text)

    def test_suppression(self) -> None:
        dossier = self.dossier('camille')
        self.assertIn('Écrivez SUPPRIMER', self.a.n.faire('/reglages/supprimer', {'mot': 'non'}))
        self.assertIn('Votre espace est supprimé', self.a.n.faire('/reglages/supprimer', {'mot': 'supprimer'}))
        self.assertFalse(dossier.exists())
        self.assertEqual(self.a.agent.brut('tools/list').status_code, 401)
        self.assertEqual(self.a.n.web.get('/demandes').status_code, 401)
        self.assertNotIn('girafe', self.b.n.lire('/courtiers/' + self.a.valeurs['cle']))
        self.assertIn('Dominique', self.b.n.lire('/demandes/' + self.b.valeurs['ref']))
