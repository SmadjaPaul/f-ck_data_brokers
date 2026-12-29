"""Deux personnes sur le même service. Aucune ne voit ni ne touche ce qui est à l'autre, sur le web comme en MCP."""

from __future__ import annotations

import json
import re

from famille import web
from famille.actions import Actions
from famille.erreurs import Interdit, Souci
from famille.mcp import OUTILS
from soutien import PASSE, URL, Agent, Essai


class Isolation(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.a, self.b = self.navigateur('camille', 'Camille Exemple'), self.navigateur('dominique', 'Dominique Modele')
        for n in (self.a, self.b):
            n.remplir_profil()
            self.cle = self.cle_courtier(n)  # le même pour les deux ; le bouton disparaît une fois la demande préparée
            n.faire('/preparer', {'cle': self.cle})
        self.ref_a, self.ref_b = (self.lettres(n)[0].split('|')[0] for n in (self.a, self.b))
        self.agents = [Agent(self.service, self.jeton(n)) for n in (self.a, self.b)]

    def cle_courtier(self, n: object) -> str:
        return next(iter(re.findall(r'name="cle" value="([^"]+)"', n.lire('/courtiers?q=mediaposte'))))  # type: ignore[attr-defined]

    def jeton(self, n: object) -> str:
        return re.search(r'fam_[\w-]+', n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0)  # type: ignore[attr-defined, union-attr]

    def test_aucune_page_ne_montre_l_autre(self) -> None:
        self.relier(self.a)
        for chemin in web.PAGES:
            for ref in (self.ref_a, self.ref_b):
                page = self.b.lire(chemin.replace('{ref}', ref).replace('{constat:int}', '1').replace('{cle}', self.cle))
                for secret in ('Camille', 'camille@example.com', PASSE):
                    self.assertNotIn(secret, page, chemin)
        self.assertEqual(self.b.web.get('/demandes/' + self.ref_a).status_code, 400)
        self.assertIn('Camille', self.a.lire('/demandes/' + self.ref_a))

    def test_aucune_action_web_n_atteint_l_autre(self) -> None:
        """Dominique rejoue chaque action avec les identifiants de Camille : l'espace de Camille reste identique."""
        self.relier(self.a)
        self.a.faire('/radar/ajouter', {'genre': 'courriel', 'valeur': 'camille@example.com'})
        self.a.faire('/radar/signaler', {'url': 'https://forum.example.org/camille', 'titre': 'Une page', 'contenu': 'photo'})
        jeton_a = re.search(r'name="jeton" value="([^"]+)"', self.a.lire('/agents')).group(1)  # type: ignore[union-attr]
        lettre_a = self.lettres(self.a)[0]
        avant = self.photo('camille')
        champs = {'ref': self.ref_a, 'lettre': lettre_a, 'relu': '1', 'libelle': 'request', 'jeton': jeton_a, 'envoi': '1', 'parti': '1', 'reponse': '1', 'surveille': '1', 'accord': '0', 'constat': '1', 'note': '1',
                  'traite': '1', 'issue': 'done', 'operation': 'envoi', 'nom': 'Dominique Modele', 'courriel': 'dominique@example.com', 'lieu': 'france', 'plafond': '3', 'genre': 'courriel', 'valeur': 'x@example.com', 'choix': 'garder', 'tri': 'homonyme', 'url': 'https://forum.example.org/x', 'titre': 'x', 'jour': '2026-12-01', 'numero': '1A'}
        for chemin in web.ACTIONS:
            self.b.poster(chemin.replace('{ref}', self.ref_a).replace('{cle}', self.cle), champs)
        self.attendre()
        self.assertEqual(self.photo('camille'), avant)
        self.assertEqual(self.messagerie.recus, [])
        self.assertTrue(self.agents[0].appeler('etat')['profil_rempli'])  # le jeton de Camille marche toujours

    def test_le_navigateur_garde_l_origine_des_formulaires(self) -> None:
        """Avec « no-referrer », un vrai navigateur envoie « Origin: null » et chaque bouton est refusé."""
        self.assertEqual(self.a.web.get('/').headers['referrer-policy'], 'same-origin')

    def test_un_mot_de_passe_copie_ne_s_ouvre_pas(self) -> None:
        self.relier(self.a)
        with self.service.comptes.dossier(self.compte('camille').id) as d:
            boite = d.reglage('messagerie')
        with self.service.comptes.dossier(self.compte('dominique').id) as d:
            d.regler('messagerie', boite)
        with self.assertRaisesRegex(Souci, 'ne sont pas les vôtres'):
            Actions(self.service.comptes, self.compte('dominique'), 'personne')._messagerie()

    def photo(self, sujet: str) -> str:
        with self.service.comptes.dossier(self.compte(sujet).id) as d:
            tables = [r['name'] for r in d.lignes("SELECT name FROM sqlite_master WHERE type = 'table'")]
            contenu = {t: d.lignes('SELECT * FROM ' + t) for t in tables}
        return json.dumps(contenu, sort_keys=True) + (self.dossier(sujet) / 'moteur' / 'state.json').read_text()

    def test_mcp(self) -> None:
        agent_a, agent_b = self.agents
        self.assertIn('Camille', agent_a.appeler('lire_demande', ref=self.ref_a)['corps'])
        for outil in ('lire_demande', 'texte_plainte'):
            reponse = agent_b.brut('tools/call', {'name': outil, 'arguments': {'ref': self.ref_a}})
            self.assertTrue(reponse.json()['result']['isError'])
            self.assertNotIn('Camille', reponse.text)
        avant = self.photo('camille')
        for nom, (_, permis, _, _, _) in OUTILS.items():
            args = {c: v for c, v in {'ref': self.ref_a, 'texte': 'camille', 'cle': 'x', 'nom': 'Dominique Modele', 'courriel': 'dominique@example.com', 'lieu': 'france'}.items() if c in permis}
            self.assertNotIn('camille@', agent_b.brut('tools/call', {'name': nom, 'arguments': args}).text.lower(), nom)
        self.attendre()
        self.assertEqual(self.photo('camille'), avant)

    def test_mcp_ne_prend_aucun_compte_en_parametre(self) -> None:
        for args in ({'compte': self.compte('camille').id}, {'personne': 'camille'}):
            self.assertTrue(self.agents[1].brut('tools/call', {'name': 'etat', 'arguments': args}).json()['result']['isError'])

    def test_un_agent_ne_decide_rien(self) -> None:
        noms = set(OUTILS)
        self.assertFalse([n for n in noms if 'confirmer' in n or 'messagerie' in n or 'jeton' in n or 'supprimer' in n or 'partag' in n])
        actions = Actions(self.service.comptes, self.compte('camille'), 'agent', 'essai')
        for nom, args in {'confirmer': [[]], 'retirer_confirmation': ['x', 'y'], 'ecarter_courrier': ['x', 'y'], 'marquer_envoye': ['x'], 'trancher': [1, True], 'classer': ['x', 'done'], 'marquer_lu': [1],
                          'plainte_deposee': ['x'], 'regler': [1, True, False], 'relier_messagerie': ['h', 1, 'h', 1, 'u', 'p'], 'oublier_messagerie': [], 'tout_supprimer': [], 'surveiller': ['courriel', 'x@example.com'],
                          'prouver': [1], 'accorder': [1, True], 'ne_plus_surveiller': [1], 'traiter': [1, True], 'trier': [1, True], 'decider': [1, 'garder'], 'supprimer_page': [1], 'recommande_poste': ['x', '2026-12-01'],
                          'partager_note': ['x', 1], 'reprendre_note': ['x', 1], 'supprimer_note': ['x', 1], 'choisir_protection': ['cookies', 'pose']}.items():
            with self.subTest(nom), self.assertRaises(Interdit):
                getattr(actions, nom)(*args)

    def test_jeton_d_agent_sans_valeur_sur_le_web(self) -> None:
        page = self.a.web.__class__(self.service.public, base_url=URL).get('/', headers={'authorization': 'Bearer ' + self.agents[0].jeton}, cookies={self.service_cookie(): self.agents[0].jeton})
        self.assertNotIn('Camille', page.text)

    def service_cookie(self) -> str:
        return '__Host-session'

    def test_suppression(self) -> None:
        dossier = self.dossier('camille')
        self.assertIn('Écrivez SUPPRIMER', self.a.faire('/reglages/supprimer', {'mot': 'non'}))
        self.assertIn('Votre espace est supprimé', self.a.faire('/reglages/supprimer', {'mot': 'supprimer'}))
        self.assertFalse(dossier.exists())
        self.assertEqual(self.agents[0].brut('tools/list').status_code, 401)
        self.assertIn('Se connecter', self.a.lire('/demandes'))
        self.assertIn('Dominique', self.b.lire('/demandes/' + self.ref_b))
