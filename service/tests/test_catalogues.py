"""Les règles qui valent pour tout ce qui est au catalogue : routes web, pages, actions réservées, outils MCP, niveaux, données livrées.

Rien n'est recopié : les listes sont lues dans le code. Ce qui ne suit pas la règle commune se déclare ici, avec sa raison."""

from __future__ import annotations

import inspect
import json
import re
import unittest
from datetime import date
from pathlib import Path
from typing import Any
from unittest import mock

from starlette.testclient import TestClient

from famille import bouclier, courtiers, fiches, mcp, web
from famille.actions import Actions
from famille.erreurs import Interdit
from famille.radar import service
from soutien import ARGUMENTS, NIVEAU_PLEIN, SIGLES, URL, Agent, Client, Essai, arguments, concret, visible

# Les routes qui répondent sans session : l'entrée, et ce qui n'a rien de personnel.
PUBLIQUES = {'/connexion': 'entrée', '/retour': 'entrée', '/oauth/autoriser': 'vérifie la demande avant la connexion', '/.well-known/oauth-authorization-server': 'découverte',
             '/.well-known/oauth-protected-resource': 'découverte', '/.well-known/oauth-protected-resource/mcp': 'découverte'}
# Les envois sans formulaire : un programme s'y présente avec son propre secret, jamais avec le cookie de la personne.
MACHINES = {'/mcp': 'jeton porteur', '/oauth/inscrire': 'inscription ouverte (RFC 7591)', '/oauth/jeton': 'code ou jeton de renouvellement', '/oauth/revoquer': 'jeton à révoquer'}
# Pages qui nomment un sigle à dessein, hors d'un <details>.
SIGLES_PERMIS = {'/demandes/{ref}/plainte': 'la plainte part à la CNIL, nommée en toutes lettres', '/demandes/{ref}/recommande': 'idem, dans le texte à poster',
                 '/courtiers/{cle}': 'parades et sources parlent de la CNIL', '/messagerie': 'les noms des serveurs à recopier',
                 '/radar/{constat:int}/lettre': 'le texte à envoyer au site cite la loi'}


class Routes(Essai):
    def setUp(self) -> None:
        super().setUp()
        sans_reseau = mock.patch.object(service, 'actives', lambda config: [])
        sans_reseau.start()
        self.addCleanup(sans_reseau.stop)
        self.a = self.habitant()

    def routes(self, methode: str) -> list[str]:
        app = self.service.public.app
        return sorted({r.path for r in app.routes if methode in (getattr(r, 'methods', None) or ())})

    def test_le_catalogue_est_bien_servi(self) -> None:
        self.assertLessEqual(set(web.PAGES), set(self.routes('GET')))
        self.assertLessEqual(set(web.ACTIONS), set(self.routes('POST')))
        for chemin, (_, retour) in web.ACTIONS.items():
            self.assertIn(retour, web.PAGES, chemin + ' : revient à une page inconnue')

    def test_toute_page_sans_session_renvoie_a_la_porte(self) -> None:
        nu = TestClient(self.service.public, base_url=URL, follow_redirects=False)
        for chemin in set(self.routes('GET')) - set(PUBLIQUES):
            with self.subTest(chemin):
                reponse = nu.get(concret(chemin, self.a.valeurs))
                self.assertEqual(reponse.status_code, 200 if chemin == '/' else 401, 'page publique ? déclarez-la dans PUBLIQUES')
                self.assertIn('href="/connexion"', reponse.text)
                self.assertNotIn('Camille', reponse.text)

    def test_tout_envoi_exige_session_jeton_et_origine(self) -> None:
        nu = TestClient(self.service.public, base_url=URL, follow_redirects=False)
        champs, avant = {**self.a.valeurs, 'relu': '1', 'choix': 'oui', 'mot': 'supprimer', 'plafond': '3'}, self.photo('camille')
        for chemin in set(self.routes('POST')) - set(MACHINES):
            url = concret(chemin, self.a.valeurs)
            with self.subTest(chemin):
                self.assertEqual(nu.post(url, data={**champs, 'csrf': self.a.n.csrf}).status_code, 401, 'envoi sans session : déclarez-le dans MACHINES')
                for faux in ('', 'faux'):
                    self.assertEqual(self.a.n.poster(url, {**champs, 'csrf': faux}).status_code, 403)
                for origine in ('https://pirate.example.net', 'null', URL + '.example.net'):
                    self.assertEqual(self.a.n.poster(url, champs, headers={'origin': origine}).status_code, 403, origine)
        self.assertEqual(self.photo('camille'), avant)
        self.assertEqual(self.a.n.poster('/reglages', {'plafond': '3'}, headers={'origin': URL}).status_code, 303)

    def test_le_mcp_refuse_l_origine_etrangere(self) -> None:
        self.assertEqual(self.a.agent.brut('tools/list', origin='https://pirate.example.net').status_code, 403)
        self.assertEqual(self.a.agent.brut('tools/list', origin=URL).status_code, 200)

    def test_chaque_page_suit_les_regles_de_l_interface(self) -> None:
        for chemin in web.PAGES:
            with self.subTest(chemin):
                reponse = self.a.n.web.get(concret(chemin, self.a.valeurs))
                self.assertLess(reponse.status_code, 500)
                for nom, valeur in web.ENTETES.items():
                    self.assertEqual(reponse.headers[nom], valeur, nom)
                # Avec « no-referrer », un vrai navigateur envoie « Origin: null » et chaque bouton est refusé.
                self.assertEqual(reponse.headers['referrer-policy'], 'same-origin')
                self.assertNotRegex(reponse.text, r'<script|<style|\sstyle="|\son[a-z]+="')
                if chemin not in SIGLES_PERMIS:
                    self.assertIsNone(SIGLES.search(visible(reponse.text)))


class Niveaux(Essai):
    def setUp(self) -> None:
        super().setUp()
        sans_reseau = mock.patch.object(service, 'actives', lambda config: [])
        sans_reseau.start()
        self.addCleanup(sans_reseau.stop)
        self.a = self.habitant()
        self.valeurs = {**ARGUMENTS, **self.a.valeurs}
        self.lectures = {nom for nom, outil in mcp.OUTILS.items() if outil[3]}

    def test_regarder_refuse_tout_outil_de_preparation(self) -> None:
        """Que l'agent soit entré par un jeton collé ou par OAuth."""
        client = Client(self)
        par_oauth = Agent(self.service, client.echanger(client.code(self.a.n, 'lire')).json()['access_token'])
        for entree, agent in (('jeton', self.agent(self.a.n, 'lire')), ('oauth', par_oauth)):
            self.assertEqual({o['name'] for o in agent.brut('tools/list').json()['result']['tools']}, self.lectures)
            avant, partis = self.photo('camille'), len(self.messagerie.recus)
            for nom in set(mcp.OUTILS) - self.lectures:
                with self.subTest(nom, entree=entree):
                    reponse = agent.brut('tools/call', {'name': nom, 'arguments': arguments(nom, self.valeurs)})
                    self.assertEqual(reponse.status_code, 403)
                    self.assertIn('error="insufficient_scope"', reponse.headers['www-authenticate'])
            self.attendre()
            self.assertEqual((self.photo('camille'), len(self.messagerie.recus)), (avant, partis))
            self.assertTrue(agent.appeler('etat'))

    def test_un_outil_de_lecture_ne_change_rien(self) -> None:
        avant, partis = self.photo('camille'), len(self.messagerie.recus)
        with mock.patch.object(self.service.fond, 'lancer') as lancer:
            for nom in self.lectures:
                with self.subTest(nom):
                    self.assertIn('result', self.a.agent.brut('tools/call', {'name': nom, 'arguments': arguments(nom, self.valeurs)}).json())
                    self.assertEqual((self.photo('camille'), len(self.messagerie.recus)), (avant, partis))
        lancer.assert_not_called()

    def test_chaque_outil_est_bien_decrit_et_verifie_ses_parametres(self) -> None:
        for outil in self.a.agent.brut('tools/list').json()['result']['tools']:
            nom, schema = outil['name'], outil['inputSchema']
            with self.subTest(nom):
                self.assertTrue(outil['description'])
                self.assertFalse(schema['additionalProperties'])
                self.assertLessEqual(set(schema['required']), set(schema['properties']))
                self.assertFalse(outil['annotations']['openWorldHint'] and outil['annotations']['readOnlyHint'], 'sortir de la maison n’est pas lire')
                bons = arguments(nom, self.valeurs)
                faux = [{**bons, 'inconnu': 'x'}, *[{c: v for c, v in bons.items() if c != requis} for requis in schema['required']]]
                for cle, forme in schema['properties'].items():
                    faux.append({**bons, cle: None})
                    faux.append({**bons, cle: {'string': 'x' * 1001, 'integer': True, 'boolean': 1, 'array': ['x'] * 201}[forme['type']]})
                    if forme['type'] == 'array':
                        faux += [{**bons, cle: [1]}, {**bons, cle: ['x' * 200]}]
                for args in faux:
                    reponse = self.a.agent.brut('tools/call', {'name': nom, 'arguments': args}).json()
                    self.assertTrue(reponse['result']['isError'], args)
                    self.assertIn('aramètre', reponse['result']['structuredContent']['erreur'], args)

    def test_toute_action_reservee_refuse_agent_et_tache(self) -> None:
        reservees = {nom: f for nom, f in vars(Actions).items() if inspect.isfunction(f) and hasattr(f, '__wrapped__')}
        self.assertTrue(reservees)
        avant = self.photo('camille')
        for nom, fonction in reservees.items():
            vides = [None for p in list(inspect.signature(fonction).parameters.values())[1:] if p.default is p.empty]
            for genre in ('agent', 'tache'):
                with self.subTest(nom, genre=genre), self.assertRaisesRegex(Interdit, 'personne elle-même'):
                    getattr(self.actions(genre=genre), nom)(*vides)
        self.assertEqual(self.photo('camille'), avant)
        self.assertFalse(set(reservees) & set(mcp.OUTILS), 'un outil porte le nom d’une décision')
        self.assertFalse([n for n in mcp.OUTILS if re.search('confirmer|messagerie|jeton|supprimer|partag', n) and n != 'envoyer_confirmes'])

    def test_le_niveau_plein_voit_tout_le_catalogue(self) -> None:
        self.assertEqual(len(self.agent(self.a.n, NIVEAU_PLEIN).brut('tools/list').json()['result']['tools']), len(mcp.OUTILS))


# Chaque fichier livré : sa liste d'entrées, leurs sources et leurs dates.
LIVREES: dict[str, tuple[str, Any, Any]] = {
    'bouclier.json': ('gestes', lambda e, d: [lien['url'] for lien in e['liens']], lambda e, d: [e['verifie_le']]),
    'courtiers_europe.json': ('courtiers', lambda e, d: [e['source'], e['site']], lambda e, d: [e['verifie_le']]),
    'fiches.json': ('fiches', lambda e, d: [s['url'] for s in e['sources']], lambda e, d: [s['lu_le'] for s in e['sources']]),
    'sanctions.json': ('sanctions', lambda e, d: [e['source']], lambda e, d: [e['date']]),
    'adresses_postales.json': ('adresses', lambda e, d: [e['source']], lambda e, d: [d['copie_le']]),
}


class Donnees(unittest.TestCase):
    def test_toute_donnee_livree_a_source_et_date(self) -> None:
        dossier = Path(courtiers.FICHIER).parent
        self.assertEqual({f.name for f in dossier.glob('*.json')}, set(LIVREES), 'déclarez le nouveau fichier dans LIVREES')
        for fichier, (liste, sources, dates) in LIVREES.items():
            donnees = json.loads((dossier / fichier).read_text(encoding='utf-8'))
            listes = {c for c, v in donnees.items() if isinstance(v, (list, dict))}
            self.assertLessEqual(listes, {liste, 'non_trouves'}, fichier + ' : liste non déclarée')
            entrees = donnees[liste]
            self.assertTrue(entrees, fichier)
            for entree in entrees.values() if isinstance(entrees, dict) else entrees:
                with self.subTest(fichier, entree=entree.get('cle') or entree.get('nom') or entree.get('domaines')):
                    adresses, jours = sources(entree, donnees), dates(entree, donnees)
                    self.assertTrue(adresses and all(fiches.https(u) for u in adresses), adresses)
                    self.assertTrue(jours and all(date.fromisoformat(j) <= date.today() for j in jours), jours)
            for absent in donnees.get('non_trouves', []):
                self.assertTrue(absent['nom'] and absent['raison'], fichier)

    def test_les_listes_fermees_se_repondent(self) -> None:
        self.assertLessEqual(set(fiches.ARTICLES), set(fiches.OBSTACLES))
        self.assertLessEqual(set(fiches.DU_GENRE.values()), set(fiches.OBSTACLES))
        self.assertEqual({g['niveau'] for g in bouclier.gestes().values()}, set(bouclier.NIVEAUX), 'un niveau sans geste, ou un geste sans niveau')
