"""Connexion OIDC, sessions, jetons et refus de tout ce qui n'est pas prévu."""

from __future__ import annotations

import base64
import json
import re
import time

from soutien import CLIENT, EMETTEUR, URL, Agent, Essai, Navigateur
from starlette.testclient import TestClient

from famille.config import ConfigInvalide, charger


class Identites(Essai):
    env = {'MCP_AUDIENCE': URL + '/mcp'}  # les jetons de l'émetteur au MCP se demandent expressément

    def essayer(self, **fausses: object) -> int:
        n = Navigateur(self.service, self.emetteur, 'camille', 'Camille Exemple')
        self.emetteur.fausser = fausses
        try:
            return n.entrer().status_code
        finally:
            self.emetteur.fausser = {}

    def test_jetons_d_identite_refuses(self) -> None:
        self.assertEqual(self.essayer(), 303)
        maintenant = int(time.time())
        for cas in ({'nonce': 'autre'}, {'aud': 'un-autre-client'}, {'iss': 'https://pirate.example.net'}, {'exp': maintenant - 600}, {'groups': ['voisins']}, {'aud': [CLIENT, 'autre'], 'azp': 'autre'}):
            with self.subTest(cas):
                self.assertEqual(self.essayer(**cas), 403)

    def test_etat_code_et_navigateur(self) -> None:
        n, autre = (Navigateur(self.service, self.emetteur, s, s) for s in ('camille', 'dominique'))
        self.emetteur.personne = n.personne
        retour = self.emetteur.autoriser(n.web.get('/connexion').headers['location'])
        self.assertEqual(autre.web.get(retour).status_code, 403)  # le retour ouvert ailleurs que là où il a commencé
        self.assertEqual(n.web.get(re.sub('state=.*', 'state=faux', retour)).status_code, 403)
        self.assertEqual(n.web.get(retour).status_code, 403)  # une connexion entamée ne sert qu'une fois

    def test_sans_session(self) -> None:
        nu = TestClient(self.service.public, base_url=URL, follow_redirects=False)
        self.assertEqual(nu.get('/demandes').status_code, 401)
        self.assertEqual(nu.post('/envois/confirmer', data={'relu': '1'}).status_code, 401)
        self.assertEqual(nu.post('/mcp', json={}).status_code, 401)
        self.assertIn('resource_metadata=', nu.post('/mcp', json={}).headers['www-authenticate'])
        self.assertEqual(nu.get('/.well-known/oauth-protected-resource').json()['authorization_servers'], [URL, EMETTEUR])

    def test_cookies_et_en_tetes(self) -> None:
        n = Navigateur(self.service, self.emetteur, 'camille', 'Camille')
        self.emetteur.personne = n.personne
        cookies = n.web.get(self.emetteur.autoriser(n.web.get('/connexion').headers['location'])).headers.get_list('set-cookie')
        session = next(c for c in cookies if c.startswith('__Host-session='))
        for marque in ('HttpOnly', 'Secure', 'SameSite=lax', 'Path=/'):
            self.assertIn(marque, session)
        page = n.web.get('/')
        self.assertIn("default-src 'none'", page.headers['content-security-policy'])
        self.assertEqual(page.headers['cache-control'], 'no-store')
        self.assertIn('max-age', page.headers['strict-transport-security'])

    def test_requetes_forgees(self) -> None:
        n = self.navigateur()
        self.assertEqual(n.poster('/reglages', {'plafond': '3', 'csrf': 'faux'}).status_code, 403)
        self.assertEqual(n.poster('/reglages', {'plafond': '3'}, headers={'origin': 'https://pirate.example.net'}).status_code, 403)
        self.assertEqual(n.poster('/reglages', {'plafond': '3'}, headers={'origin': URL}).status_code, 303)

    def test_deconnexion(self) -> None:
        n = self.navigateur()
        cookie = dict(n.web.cookies)
        n.poster('/deconnexion')
        rejoue = TestClient(self.service.public, base_url=URL, cookies=cookie)
        self.assertEqual(rejoue.get('/demandes').status_code, 401)

    def test_jetons_d_agent(self) -> None:
        n = self.navigateur()
        jeton = re.search(r'fam_[\w-]+', n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0)  # type: ignore[union-attr]
        self.assertNotIn(jeton, n.lire('/agents'))
        self.assertEqual(Agent(self.service, jeton).brut('tools/list').status_code, 200)
        self.assertEqual(Agent(self.service, jeton).brut('tools/list', origin='https://pirate.example.net').status_code, 403)
        for fichier in self.dossier('camille').parent.parent.rglob('*'):
            if fichier.is_file():
                self.assertNotIn(jeton.encode(), fichier.read_bytes())
        base = self.service.comptes.base
        base.execute('UPDATE comptes SET vu = vu - 91 * 86400')  # plus de connexion depuis trois mois
        self.assertEqual(Agent(self.service, jeton).brut('tools/list').status_code, 401)
        n.entrer()
        self.assertEqual(Agent(self.service, jeton).brut('tools/list').status_code, 200)
        n.faire('/agents/revoquer', {'jeton': re.search(r'name="jeton" value="([^"]+)"', n.lire('/agents')).group(1)})  # type: ignore[union-attr]
        self.assertEqual(Agent(self.service, jeton).brut('tools/list').status_code, 401)

    def test_jeton_oidc_au_mcp(self) -> None:
        self.navigateur()
        audience = URL + '/mcp'
        bon = self.emetteur.signer({'aud': audience, 'sub': 'camille'})
        self.assertEqual(Agent(self.service, bon).brut('tools/list').status_code, 200)
        entete, corps, signature = bon.split('.')
        sans = base64.urlsafe_b64encode(json.dumps({'alg': 'none', 'kid': 'essai'}).encode()).rstrip(b'=').decode()
        for mauvais in (self.emetteur.signer({'aud': CLIENT, 'sub': 'camille'}), self.emetteur.signer({'aud': audience, 'sub': 'inconnu'}), self.emetteur.signer({'aud': audience, 'sub': 'camille', 'exp': 1}),
                        f'{sans}.{corps}.', f'{entete}.{corps}.AAAA', self.emetteur.signer({'aud': audience, 'sub': 'camille'}, 'x' * 40, 'HS256')):
            self.assertEqual(Agent(self.service, mauvais).brut('tools/list').status_code, 401)

    def test_protocole_mcp(self) -> None:
        self.navigateur()
        agent = Agent(self.service, self.emetteur.signer({'aud': URL + '/mcp', 'sub': 'camille'}))
        debut = agent.brut('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'essai', 'version': '1'}}).json()['result']
        self.assertEqual(debut['protocolVersion'], '2025-06-18')
        self.assertEqual(agent.brut('initialize', {'protocolVersion': '1999-01-01'}).json()['result']['protocolVersion'], '2025-11-25')
        self.assertEqual(agent.web.post('/mcp', json={'jsonrpc': '2.0', 'method': 'notifications/initialized'}, headers={'authorization': 'Bearer ' + agent.jeton}).status_code, 202)
        self.assertEqual(agent.brut('inconnue').json()['error']['code'], -32601)
        self.assertEqual(agent.brut('tools/call', {'name': 'confirmer'}).json()['error']['code'], -32602)
        self.assertEqual(agent.web.get('/mcp').status_code, 405)

    def test_corps_trop_gros(self) -> None:
        n = self.navigateur()
        self.assertEqual(n.poster('/profil', {'nom': 'x' * (2 << 20)}).status_code, 413)


class Configuration(Essai):
    def test_refus_de_demarrer(self) -> None:
        bon = {'FAMILLE_URL': URL, 'FAMILLE_CLE': self.cle, 'OIDC_EMETTEUR': EMETTEUR, 'OIDC_CLIENT_ID': CLIENT, 'OIDC_CLIENT_SECRET': 'x', 'OIDC_GROUPES': 'famille'}
        charger(bon)
        for change in ({'FAMILLE_URL': 'http://famille.example.org'}, {'FAMILLE_CLE': 'court'}, {'OIDC_GROUPES': ''}, {'MCP_AUDIENCE': CLIENT}, {'OIDC_EMETTEUR': 'http://connexion.example.org'}, {'PLAFOND_MAX': '0'}, {'SERVICE_SMTP_HOTE': 'localhost'}):
            with self.subTest(change), self.assertRaises(ConfigInvalide):
                charger({**bon, **change})
        self.assertNotIn(self.cle, repr(charger(bon)))


class Sante(Essai):
    def test_sondes_et_metriques(self) -> None:
        n = self.navigateur('camille', 'Camille Exemple')
        n.remplir_profil()
        self.service.planificateur.passer()
        interne = TestClient(self.service.interne)
        self.assertEqual((interne.get('/healthz').status_code, interne.get('/readyz').status_code), (200, 200))
        texte = interne.get('/metrics').text
        self.assertIn('famille_connexions_total{issue="succes"} 1', texte)
        for secret in ('Camille', 'camille', self.compte('camille').id, 'example'):
            self.assertNotIn(secret, texte)
        for chemin in ('/healthz', '/readyz', '/metrics'):
            self.assertEqual(TestClient(self.service.public, base_url=URL).get(chemin).status_code, 404)
        self.service.planificateur.battement -= 3600
        self.assertEqual(interne.get('/healthz').status_code, 200)  # planificateur coupé dans ce test
