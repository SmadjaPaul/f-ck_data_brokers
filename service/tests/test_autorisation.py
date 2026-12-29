"""Le serveur d'autorisation OAuth : un agent entre par l'accord d'une personne, avec le niveau qu'elle choisit, et rien d'autre."""

from __future__ import annotations

import base64
import hashlib
import html
import re
import secrets
import time
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
from soutien import URL, Agent, Essai, Navigateur
from starlette.testclient import TestClient

from famille.config import CLAUDE, ConfigInvalide, charger
from famille.mcp import OUTILS

RETOUR = CLAUDE[0]
RESSOURCE = URL + '/mcp'
ECRITURES = [nom for nom, outil in OUTILS.items() if not outil[3]]


class Client:
    """Un agent : il s'inscrit, envoie la personne à la page d'accord, puis échange le code."""

    def __init__(self, essai: Essai, retour: str = RETOUR, nom: str = 'Claude') -> None:
        self.web, self.retour = TestClient(essai.service.public, base_url=URL, follow_redirects=False), retour
        self.inscription = self.web.post('/oauth/inscrire', json={'client_name': nom, 'redirect_uris': [retour]})
        self.id = self.inscription.json().get('client_id', '')
        self.verifieur = secrets.token_urlsafe(48)

    def demande(self, **autres: str) -> dict[str, str]:
        defi = base64.urlsafe_b64encode(hashlib.sha256(self.verifieur.encode()).digest()).rstrip(b'=').decode()
        champs = {'response_type': 'code', 'client_id': self.id, 'redirect_uri': self.retour, 'code_challenge': defi, 'code_challenge_method': 'S256',
                  'resource': RESSOURCE, 'state': 'etat-1', 'scope': 'lire preparer', **autres}
        return {c: v for c, v in champs.items() if v}

    def code(self, n: Navigateur, niveau: str = 'lire preparer') -> str:
        reponse = n.poster('/oauth/autoriser', {**self.demande(), 'niveau': niveau, 'choix': 'oui'})
        return parametres(reponse)['code']

    def echanger(self, code: str, **autres: str) -> httpx.Response:
        return self.web.post('/oauth/jeton', data={'grant_type': 'authorization_code', 'client_id': self.id, 'code': code, 'redirect_uri': self.retour,
                                                   'code_verifier': self.verifieur, 'resource': RESSOURCE, **autres})

    def renouveler(self, jeton: str) -> httpx.Response:
        return self.web.post('/oauth/jeton', data={'grant_type': 'refresh_token', 'client_id': self.id, 'refresh_token': jeton, 'resource': RESSOURCE})


def parametres(reponse: httpx.Response) -> dict[str, str]:
    return {c: v[0] for c, v in parse_qs(urlsplit(reponse.headers['location']).query).items()}


class Autorisations(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.n = self.navigateur()
        self.n.remplir_profil()
        # La limite de débit a son propre test ; ailleurs elle ne doit pas répondre à la place de ce qu'on vérifie.
        self.service.autorisation.LIMITES = dict.fromkeys(self.service.autorisation.LIMITES, 10_000)

    def relie(self, niveau: str = 'lire preparer', n: Navigateur | None = None) -> tuple[Client, dict[str, Any]]:
        client = Client(self)
        return client, client.echanger(client.code(n or self.n, niveau)).json()

    def ouvre(self, jeton: str) -> int:
        return Agent(self.service, jeton).brut('tools/list').status_code

    def test_parcours_complet(self) -> None:
        nu = TestClient(self.service.public, base_url=URL, follow_redirects=False)
        ressource = nu.get('/.well-known/oauth-protected-resource/mcp').json()
        self.assertEqual((ressource['resource'], ressource['authorization_servers']), (RESSOURCE, [URL]))
        serveur = nu.get('/.well-known/oauth-authorization-server').json()
        self.assertEqual((serveur['issuer'], serveur['code_challenge_methods_supported']), (URL, ['S256']))
        self.assertIn('scope="lire preparer"', nu.post('/mcp', json={}).headers['www-authenticate'])

        client = Client(self)
        self.assertEqual((client.inscription.status_code, client.inscription.json()['token_endpoint_auth_method']), (201, 'none'))
        # Sans session : la connexion, puis retour à la page d'accord, et nulle part ailleurs.
        autre = Navigateur(self.service, self.emetteur, 'camille', 'Camille Exemple')
        vers = autre.web.get('/oauth/autoriser', params=client.demande())
        self.assertTrue(vers.headers['location'].startswith('https://connexion.example.org/auth'))
        self.emetteur.personne = autre.personne
        retour = autre.web.get(self.emetteur.autoriser(vers.headers['location']))
        self.assertTrue(retour.headers['location'].startswith('/oauth/autoriser?'))
        page = autre.web.get(retour.headers['location'])
        self.assertIn('<strong>Claude</strong>', page.text)
        csp = page.headers['content-security-policy']
        self.assertIn("form-action 'self' https://claude.ai https://claude.com;", csp)
        self.assertIn("frame-ancestors 'none'", csp)

        accord = self.n.poster('/oauth/autoriser', {**client.demande(), 'niveau': 'lire preparer', 'choix': 'oui'})
        self.assertTrue(accord.headers['location'].startswith(RETOUR + '?'))
        recu = parametres(accord)
        self.assertEqual((recu['state'], recu['iss']), ('etat-1', URL))
        reponse = client.echanger(recu['code'])
        self.assertEqual(reponse.headers['cache-control'], 'no-store')
        jetons = reponse.json()
        self.assertEqual((jetons['expires_in'], jetons['scope']), (3600, 'lire preparer'))
        self.assertTrue(Agent(self.service, jetons['access_token']).appeler('etat')['profil_rempli'])
        self.assertEqual(self.ouvre(jetons['refresh_token']), 401)  # un jeton de renouvellement n'ouvre pas le MCP
        suite = client.renouveler(jetons['refresh_token']).json()
        self.assertNotEqual(suite['refresh_token'], jetons['refresh_token'])
        self.assertEqual(self.ouvre(suite['access_token']), 200)
        for fichier in self.dossier('camille').parent.parent.rglob('*'):
            if fichier.is_file():
                for secret in (recu['code'], suite['access_token'], suite['refresh_token']):
                    self.assertNotIn(secret.encode(), fichier.read_bytes())
        page_agents = self.n.lire('/agents')
        self.assertIn('Regarder et préparer · claude.ai', page_agents)
        self.assertNotIn('Leurs derniers gestes', page_agents)
        cle = next(iter(re.findall(r'name="cle" value="([^"]+)"', self.n.lire('/courtiers?q=mediaposte'))))
        Agent(self.service, suite['access_token']).appeler('ecarter', cle=cle)
        self.assertIn('Courtier écarté', self.n.lire('/agents'))

    def test_deux_personnes(self) -> None:
        d = self.navigateur('dominique', 'Dominique Modele')
        d.remplir_profil()
        (_, a), (_, b) = self.relie(), self.relie(n=d)
        cle = next(iter(re.findall(r'name="cle" value="([^"]+)"', self.n.lire('/courtiers?q=mediaposte'))))
        self.n.faire('/preparer', {'cle': cle})
        ref = self.lettres(self.n)[0].split('|')[0]
        self.assertIn('Camille', Agent(self.service, a['access_token']).appeler('lire_demande', ref=ref)['corps'])
        rejet = Agent(self.service, b['access_token']).brut('tools/call', {'name': 'lire_demande', 'arguments': {'ref': ref}})
        self.assertNotIn('Camille', rejet.text)
        self.assertNotIn('claude.ai', re.sub(r'<ol class="etapes">.*?</ol>', '', self.navigateur('alix', 'Alix Essai').lire('/agents'), flags=re.S).split('Déjà reliés')[1])
        # Le code de Camille ne sert pas au client de Dominique, et couper chez l'autre ne coupe rien.
        client_a, client_b = Client(self), Client(self)
        code = client_a.code(self.n)
        self.assertEqual(client_b.echanger(code, code_verifier=client_a.verifieur).json(), {'error': 'invalid_grant'})
        accord = re.search(r'name="accord" value="([^"]+)"', self.n.lire('/agents')).group(1)  # type: ignore[union-attr]
        d.faire('/agents/couper', {'accord': accord})
        self.assertEqual(self.ouvre(a['access_token']), 200)

    def test_adresses_de_retour(self) -> None:
        for mauvaise in ('https://pirate.example.net/cb', RETOUR + '/', RETOUR + '?x=1', 'https://claude.ai.example.net/api/mcp/auth_callback', 'http://localhost.example.net/cb',
                         'http://localhost:1@pirate.example.net/cb', 'http://127.0.0.1:80/cb\r\nx', 'https://localhost/cb', 'javascript:alert(1)'):
            with self.subTest(mauvaise):
                self.assertEqual(Client(self, mauvaise).inscription.json()['error'], 'invalid_redirect_uri')
        client = Client(self)
        for change in ({'redirect_uri': 'https://pirate.example.net/cb'}, {'redirect_uri': CLAUDE[1]}, {'redirect_uri': ''}, {'client_id': 'inconnu'}):
            for reponse in (self.n.web.get('/oauth/autoriser', params=client.demande(**change)), self.n.poster('/oauth/autoriser', {**client.demande(**change), 'choix': 'oui'})):
                self.assertEqual((reponse.status_code, reponse.headers.get('location')), (400, None), change)
        local = Client(self, 'http://localhost:3118/callback')
        local.retour = 'http://localhost:5999/callback'  # le port change à chaque fois
        page = self.n.web.get('/oauth/autoriser', params=local.demande())
        self.assertIn('un programme de cet appareil', page.text)
        self.assertIn("form-action 'self' http://localhost:5999;", page.headers['content-security-policy'])
        self.assertIn('access_token', local.echanger(local.code(self.n)).json())
        local.retour = 'http://localhost:5999/autre'
        self.assertEqual(self.n.web.get('/oauth/autoriser', params=local.demande()).status_code, 400)

    def test_demandes_mal_formees(self) -> None:
        client = Client(self)
        for change, erreur in (({'code_challenge': ''}, 'invalid_request'), ({'code_challenge_method': 'plain'}, 'invalid_request'), ({'resource': ''}, 'invalid_target'),
                               ({'resource': 'https://autre.example.org/mcp'}, 'invalid_target'), ({'response_type': 'token'}, 'unsupported_response_type')):
            recu = parametres(self.n.web.get('/oauth/autoriser', params=client.demande(**change)))
            self.assertEqual((recu['error'], recu['state']), (erreur, 'etat-1'), change)
            self.assertNotIn('code', recu)
        refus = parametres(self.n.poster('/oauth/autoriser', {**client.demande(), 'choix': 'non'}))
        self.assertEqual(refus['error'], 'access_denied')
        for faux in ('x' * 43, ''):
            code = client.code(self.n)
            self.assertEqual(client.echanger(code, code_verifier=faux).json(), {'error': 'invalid_grant'})
            self.assertEqual(client.echanger(code).json(), {'error': 'invalid_grant'})  # un seul essai
        self.assertEqual(client.echanger(client.code(self.n), resource='https://autre.example.org/mcp').json(), {'error': 'invalid_target'})
        code = client.code(self.n)
        self.service.comptes.base.execute('UPDATE codes SET expire = expire - 61')
        self.assertEqual(client.echanger(code).json(), {'error': 'invalid_grant'})

    def test_accord_forge(self) -> None:
        champs = {**Client(self).demande(), 'choix': 'oui'}
        self.assertEqual(self.n.poster('/oauth/autoriser', {**champs, 'csrf': 'faux'}).status_code, 403)
        self.assertEqual(self.n.poster('/oauth/autoriser', champs, headers={'origin': 'https://pirate.example.net'}).status_code, 403)
        sans = TestClient(self.service.public, base_url=URL, follow_redirects=False)
        self.assertEqual(sans.post('/oauth/autoriser', data=champs).status_code, 401)
        self.assertEqual(self.service.comptes.base.execute('SELECT count(*) FROM accords').fetchone()[0], 0)

    def test_nom_de_client_non_fiable(self) -> None:
        client = Client(self, nom='<script>alert(1)</script>\u202e' + 'x' * 500)
        nom = client.inscription.json()['client_name']
        self.assertLessEqual(len(nom), 40)
        self.assertNotIn('\u202e', nom)
        page = self.n.web.get('/oauth/autoriser', params=client.demande()).text
        self.assertNotIn('<script>', page)
        self.assertIn('se présente sous le nom', page)
        self.assertIn(html.escape(nom)[:8], page)

    def test_code_rejoue(self) -> None:
        client = Client(self)
        code = client.code(self.n)
        jetons = client.echanger(code).json()
        self.assertEqual(client.echanger(code).json(), {'error': 'invalid_grant'})
        self.assertEqual(self.ouvre(jetons['access_token']), 401)
        self.assertEqual(client.renouveler(jetons['refresh_token']).json(), {'error': 'invalid_grant'})

    def test_renouvellement_rejoue_et_fin_absolue(self) -> None:
        client, jetons = self.relie()
        suite = client.renouveler(jetons['refresh_token']).json()
        self.assertEqual(client.renouveler(jetons['refresh_token']).json(), {'error': 'invalid_grant'})
        self.assertEqual(self.ouvre(suite['access_token']), 401)
        self.assertEqual(client.renouveler(suite['refresh_token']).json(), {'error': 'invalid_grant'})
        client, jetons = self.relie()
        base = self.service.comptes.base
        base.execute('UPDATE accords SET expire = ?', (int(time.time()) + 100,))
        self.assertLessEqual(client.renouveler(jetons['refresh_token']).json()['expires_in'], 100)
        client, jetons = self.relie()
        base.execute('UPDATE accords SET expire = 1')
        base.execute("UPDATE acces SET expire = 1 WHERE genre = 'renouvellement'")
        self.assertEqual(client.renouveler(jetons['refresh_token']).json(), {'error': 'invalid_grant'})

    def test_regarder_seulement(self) -> None:
        _, jetons = self.relie('lire')
        self.assertEqual(jetons['scope'], 'lire')
        jeton_fam = re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire'})).group(0)  # type: ignore[union-attr]
        for jeton in (jetons['access_token'], jeton_fam):
            agent = Agent(self.service, jeton)
            noms = {o['name'] for o in agent.brut('tools/list').json()['result']['tools']}
            self.assertEqual(noms, set(OUTILS) - set(ECRITURES))
            self.assertLessEqual({'lire_reponses', 'envoyer_confirmes', 'analyser_radar', 'preparer'}, set(ECRITURES))
            for nom in ECRITURES:
                reponse = agent.brut('tools/call', {'name': nom, 'arguments': {}})
                self.assertEqual(reponse.status_code, 403, nom)
                self.assertIn('error="insufficient_scope"', reponse.headers['www-authenticate'])
            self.assertTrue(agent.appeler('etat'))
        self.assertFalse([n for n in OUTILS if 'confirmer' == n or n.startswith('confirmer_')])
        client = Client(self)  # qui ne demande que « lire » ne peut pas recevoir plus
        accord = self.n.poster('/oauth/autoriser', {**client.demande(scope='lire'), 'niveau': 'lire preparer', 'choix': 'oui'})
        self.assertEqual(client.echanger(parametres(accord)['code']).json()['scope'], 'lire')

    def test_revocation_immediate(self) -> None:
        client, a = self.relie()
        client.web.post('/oauth/revoquer', data={'client_id': 'autre', 'token': a['refresh_token']})
        self.assertEqual(self.ouvre(a['access_token']), 200)
        self.assertEqual(client.web.post('/oauth/revoquer', data={'client_id': client.id, 'token': a['refresh_token']}).status_code, 200)
        self.assertEqual(self.ouvre(a['access_token']), 401)
        client, b = self.relie()
        self.n.faire('/agents/couper', {'accord': re.search(r'name="accord" value="([^"]+)"', self.n.lire('/agents')).group(1)})  # type: ignore[union-attr]
        self.assertEqual(self.ouvre(b['access_token']), 401)
        self.assertEqual(client.renouveler(b['refresh_token']).json(), {'error': 'invalid_grant'})
        client, c = self.relie()
        code = client.code(self.n)  # un code en route tombe aussi
        self.n.faire('/reglages/supprimer', {'mot': 'supprimer'})
        self.assertEqual(self.ouvre(c['access_token']), 401)
        self.assertEqual(client.echanger(code).json(), {'error': 'invalid_grant'})
        self.assertEqual(client.renouveler(c['refresh_token']).json(), {'error': 'invalid_grant'})

    def test_limite_de_debit(self) -> None:
        del self.service.autorisation.LIMITES
        _, a = self.relie()
        self.service.mcp.par_jeton = 3
        codes = [Agent(self.service, a['access_token']).brut('ping') for _ in range(5)]
        self.assertEqual([r.status_code for r in codes], [200, 200, 200, 429, 429])
        self.assertTrue(0 < int(codes[-1].headers['retry-after']) <= 60)
        _, b = self.relie()
        self.service.mcp.par_personne = 1  # changer de jeton ne contourne pas la limite de la personne
        self.assertEqual(self.ouvre(b['access_token']), 429)
        inscriptions = [Client(self).inscription.status_code for _ in range(12)]
        self.assertEqual(inscriptions[-1], 429)
        metriques = TestClient(self.service.interne).get('/metrics').text
        self.assertIn('famille_limites_total{point="mcp"}', metriques)
        self.assertNotIn(self.compte('camille').id, metriques)

    def test_inscriptions_bornees(self) -> None:
        registre = self.service.autorisation.registre
        client, _ = self.relie()
        for i in range(230):
            registre.inscrire('n' + str(i), [RETOUR])
        self.assertEqual(self.service.comptes.base.execute('SELECT count(*) FROM clients').fetchone()[0], 200)
        self.assertTrue(registre.client(client.id))  # celui qu'une personne a accepté reste

    def test_retours_de_configuration(self) -> None:
        bon = {'FAMILLE_URL': URL, 'FAMILLE_CLE': self.cle, 'OIDC_EMETTEUR': 'https://c.example.org', 'OIDC_CLIENT_ID': 'x', 'OIDC_CLIENT_SECRET': 'x', 'OIDC_OUVERT': '1'}
        self.assertEqual(charger({**bon, 'MCP_RETOURS': 'https://agent.example.org/cb'}).mcp_retours, {'https://agent.example.org/cb'})
        for mauvais in ('http://agent.example.org/cb', 'https://agent.example.org/cb; default-src *'):
            with self.assertRaises(ConfigInvalide):
                charger({**bon, 'MCP_RETOURS': mauvais})

    def test_jeton_de_l_emetteur_ferme_par_defaut(self) -> None:
        self.assertEqual(self.ouvre(self.emetteur.signer({'aud': RESSOURCE, 'sub': 'camille'})), 401)

    def test_jeton_sans_niveau_ne_fait_que_regarder(self) -> None:
        jeton = re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai'})).group(0)  # type: ignore[union-attr]
        self.assertEqual(self.service.comptes.agent(jeton)[2], 'lire')  # type: ignore[index]

    def test_ancienne_base(self) -> None:
        jeton = re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0)  # type: ignore[union-attr]
        self.service.comptes.base.execute('ALTER TABLE jetons DROP COLUMN portee')
        self.demarrer()
        self.assertEqual(len(Agent(self.service, jeton).brut('tools/list').json()['result']['tools']), len(OUTILS))
