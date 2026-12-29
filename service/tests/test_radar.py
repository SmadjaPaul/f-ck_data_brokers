"""Le radar, avec de fausses données : possession prouvée, tri des homonymes, conseil de l'agent, décision de la personne."""

from __future__ import annotations

import json
import re
import unittest
from typing import Any
from unittest import mock

import httpx
from soutien import PASSE, Agent, Essai

from famille.radar import service, sources
from famille.radar.sources import Cible, Constat


def client(repondre: Any) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(repondre))


class Fausse:
    """Une source de test : elle rend ce qu'on lui dit et note qui l'on cherche."""

    nom, genres, envoie, credit = 'Fausse', frozenset({'courriel', 'nom', 'pseudo'}), 'rien', ''

    def __init__(self) -> None:
        self.vues: list[str] = []
        self.constats: list[Constat] | None = []

    def chercher(self, cible: Cible) -> list[Constat]:
        self.vues.append(cible.valeur)
        if self.constats is None:
            raise sources.SourceIndisponible('en panne')
        return self.constats


class Radar(Essai):
    def setUp(self) -> None:
        super().setUp()
        self.source = Fausse()
        correctif = mock.patch.object(service, 'actives', lambda config: [self.source])
        correctif.start()
        self.addCleanup(correctif.stop)
        self.n = self.navigateur()

    def constats(self) -> list[dict[str, Any]]:
        with self.service.comptes.dossier(self.compte('camille').id) as d:
            return service.tableau(d, self.config)['constats']

    def analyser(self, avance: int = 0) -> dict[str, Any]:
        with self.service.comptes.dossier(self.compte('camille').id) as d:
            d.base.execute('UPDATE analyses SET quand = quand - ?', (avance,))
            return service.analyser(d, self.config)

    def surveiller(self, genre: str, **champs: str) -> str:
        page = self.n.faire('/radar/ajouter', {'genre': genre, **champs})
        numero = re.findall(r'name="surveille" value="(\d+)"', page)
        return numero[-1] if numero else page

    def test_rien_sans_preuve_ni_accord(self) -> None:
        self.assertIn('Seule l’adresse', self.surveiller('courriel', valeur='voisin@example.com'))
        n = self.surveiller('courriel', valeur='camille@example.com')
        self.assertEqual((self.analyser()['analyses'], self.source.vues), (0, []))  # prouvée, mais pas encore d'accord
        self.n.faire('/radar/accorder', {'surveille': n, 'accord': '1'})
        self.attendre()
        self.assertEqual(self.source.vues, ['camille@example.com'])

    def test_une_adresse_non_verifiee_par_l_emetteur_ne_prouve_rien(self) -> None:
        self.n.personne = {**self.n.personne, 'email': 'voisin@example.com', 'email_verified': False}
        self.n.entrer()
        self.assertIn('Seule l’adresse', self.surveiller('courriel', valeur='voisin@example.com'))

    def test_le_nom_vient_du_compte(self) -> None:
        n = self.surveiller('nom', valeur='Dominique Modele', naissance='1985-07')
        self.n.faire('/radar/accorder', {'surveille': n, 'accord': '1'})
        self.attendre()
        self.assertEqual(self.source.vues, ['Camille Exemple'])
        self.assertIn('AAAA-MM', self.n.faire('/radar/ajouter', {'genre': 'nom', 'naissance': 'juillet'}))
        # Le compte change de nom : l'ancien n'est plus cherché.
        self.n.personne = {**self.n.personne, 'name': 'Camille Modele'}
        self.n.entrer()
        self.analyser(10**6)
        self.assertEqual(self.source.vues, ['Camille Exemple'])

    def test_homonyme_puis_conseil_puis_decision(self) -> None:
        self.source.constats = [Constat('1', 'presence', 'Gérant·e : Société Une', 1, ['conseil'], detail='né·e en 1950-01', choix='garder'),
                                Constat('2', 'presence', 'Gérant·e : Société Deux', 2, ['conseil'], detail='né·e en 1985-07', choix='demander', lien='https://deux.example.org/')]
        n = self.surveiller('nom')
        self.n.faire('/radar/accorder', {'surveille': n, 'accord': '1'})
        self.attendre()
        self.assertEqual([c['etape'] for c in self.constats()], ['trier', 'trier'])
        deux, une = self.constats()
        jeton = re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0)  # type: ignore[union-attr]
        agent = Agent(self.service, jeton)
        with self.assertRaisesRegex(AssertionError, 'n’a pas encore dit'):
            agent.appeler('conseiller', constat=deux['id'], choix='effacer', motif='x')
        self.n.faire('/radar/trier', {'constat': une['id'], 'tri': 'homonyme'})
        self.n.faire('/radar/trier', {'constat': deux['id'], 'tri': 'moi'})
        self.assertNotIn('Société Une', json.dumps(agent.appeler('radar'), ensure_ascii=False))
        agent.appeler('conseiller', constat=deux['id'], choix='demander', motif='La page montre votre adresse.')
        page = self.n.lire('/radar')
        self.assertIn('Votre agent conseille : demander la suppression.', page)
        self.assertIn('La page montre votre adresse.', page)
        self.assertEqual(self.constats()[0]['decision'], '')  # un conseil ne décide rien
        # Une nouvelle analyse ne ramène pas l'homonyme et garde le tri.
        self.analyser(10**6)
        self.assertEqual([c['etape'] for c in self.constats()], ['decider', 'homonyme'])
        self.n.faire('/radar/decider', {'constat': deux['id'], 'choix': 'demander'})
        self.assertNotIn('/lettre', self.n.lire('/radar'))  # un registre officiel a sa propre démarche
        self.n.faire('/radar/traiter', {'constat': deux['id'], 'traite': '1'})
        self.assertEqual(self.constats()[0]['etape'], 'regle')

    def test_suivi_dans_le_temps(self) -> None:
        self.source.constats = [Constat('A', 'fuite', 'Fuite A', 1, ['conseil'])]
        self.n.faire('/radar/accorder', {'surveille': self.surveiller('courriel', valeur='camille@example.com'), 'accord': '1'})
        self.attendre()
        self.n.faire('/radar/traiter', {'constat': self.constats()[0]['id'], 'traite': '1'})
        self.source.constats = None  # une panne n'efface rien et ne rassure pas
        self.assertEqual(self.analyser(10**6)['echecs'], 1)
        self.assertEqual(self.constats()[0]['disparu_le'], None)
        self.assertIn('On ne sait donc rien', self.n.lire('/radar'))
        self.source.constats = [Constat('A', 'fuite', 'Fuite A', 3, ['conseil'])]  # plus grave : le constat se rouvre
        self.analyser(10**6)
        self.assertEqual(self.constats()[0]['etape'], 'faire')
        self.source.constats = []
        self.analyser(10**6)
        self.assertIsNotNone(self.constats()[0]['disparu_le'])
        self.assertEqual(self.analyser()['analyses'], 0)  # pas deux analyses dans la même heure

    def test_page_signalee_par_un_agent(self) -> None:
        jeton = re.search(r'fam_[\w-]+', self.n.faire('/agents', {'nom': 'essai', 'niveau': 'lire preparer'})).group(0)  # type: ignore[union-attr]
        Agent(self.service, jeton).appeler('signaler_page', url='https://forum.example.org/42', titre='Un sujet', contenus=['telephone'])
        page, c = self.n.lire('/radar'), self.constats()[0]
        self.assertEqual(c['etape'], 'trier')  # l'agent trouve, la personne dit si c'est elle
        self.assertIn('Signalée par votre agent essai', page)
        self.assertIn('Voir la page sur forum.example.org', page)
        self.n.faire('/radar/trier', {'constat': c['id'], 'tri': 'moi'})
        self.n.faire('/radar/decider', {'constat': c['id'], 'choix': 'demander'})
        lettre = self.n.lire(f"/radar/{c['id']}/lettre")
        self.assertIn('https://forum.example.org/42', lettre)
        self.assertIn('article 21', lettre)

    def test_page_signalee_chez_un_courtier_connu(self) -> None:
        self.n.remplir_profil()
        self.assertIn('Page ajoutée', self.n.faire('/radar/signaler', {'url': 'https://www.mediaposte.fr/fiche/1', 'titre': 'Ma fiche', 'contenu': ['adresse', 'telephone']}))
        c = self.constats()[0]
        self.assertEqual((c['gravite'], c['choix'], c['etape']), (3, 'demander', 'decider'))
        self.assertIn('est un courtier connu', self.n.faire('/radar/decider', {'constat': c['id'], 'choix': 'demander'}))
        self.assertEqual(len(self.lettres(self.n)), 1)  # préparée, et à confirmer comme toute lettre
        for mauvaise in ('javascript:alert(1)', 'https://localhost/x', 'https://a.example.org/"><script>'):
            self.assertIn('Collez l’adresse complète', self.n.faire('/radar/signaler', {'url': mauvaise, 'titre': 'x'}))

    def test_une_page_mene_a_la_demarche_du_site(self) -> None:
        self.n.faire('/radar/signaler', {'url': 'https://www.pappers.fr/dirigeant/x', 'titre': 'Ma fiche', 'contenu': ['adresse']})
        constat = re.search(r'name="constat" value="(\d+)"', self.n.lire('/radar')).group(1)  # type: ignore[union-attr]
        self.n.faire('/radar/decider', {'constat': constat, 'choix': 'demander'})
        self.assertIn('/courtiers/site-pappers.fr', self.n.lire('/radar'))


class Codes(Essai):
    """La preuve par code, envoyée par la messagerie du service."""

    def setUp(self) -> None:
        super().setUp()
        self.env = {'SERVICE_SMTP_HOTE': 'localhost', 'SERVICE_SMTP_PORT': str(self.messagerie.port_smtp), 'SERVICE_SMTP_EXPEDITEUR': 'service@example.org', 'SERVICE_SMTP_UTILISATEUR': 'service',
                    'SERVICE_SMTP_MOT_DE_PASSE': PASSE, 'RADAR_DEMO': '1'}
        self.demarrer()

    def test_code(self) -> None:
        n = self.navigateur()
        page = n.faire('/radar/ajouter', {'genre': 'courriel', 'valeur': 'Autre@Example.org'})
        numero = re.search(r'name="surveille" value="(\d+)"', page).group(1)  # type: ignore[union-attr]
        lettre = self.messagerie.recus[0]
        self.assertEqual(str(lettre['To']), 'autre@example.org')
        code = re.search(r'\d{8}', lettre.get_content()).group(0)  # type: ignore[union-attr]
        self.assertNotIn(code, page)
        for _ in range(5):
            self.assertIn('pas le bon code', n.faire('/radar/prouver', {'surveille': numero, 'code': '0'}))
        self.assertIn('plus valable', n.faire('/radar/prouver', {'surveille': numero, 'code': code}))  # cinq essais, puis il faut un autre code
        n.faire('/radar/ajouter', {'genre': 'courriel', 'valeur': 'autre@example.org'})
        code = re.search(r'\d{8}', self.messagerie.recus[1].get_content()).group(0)  # type: ignore[union-attr]
        self.assertIn('C’est prouvé', n.faire('/radar/prouver', {'surveille': numero, 'code': code}))
        n.faire('/radar/accorder', {'surveille': numero, 'accord': '1'})
        self.attendre()
        self.assertIn('Boutique Exemple', n.lire('/radar'))
        for _ in range(4):
            page = n.faire('/radar/ajouter', {'genre': 'courriel', 'valeur': 'encore@example.org'})
        self.assertIn('Cinq codes au plus', page)

    def test_pseudo_par_la_bio(self) -> None:
        n = self.navigateur()
        page = n.faire('/radar/ajouter', {'genre': 'pseudo', 'valeur': 'camille-exemple'})
        code = re.search(r'famille-[0-9a-f]{12}', page).group(0)  # type: ignore[union-attr]
        with mock.patch.object(service, 'lire_bio', lambda pseudo: 'Bonjour'):
            self.assertIn('pas encore dans votre bio', n.faire('/radar/prouver', {'surveille': '1'}))
        with mock.patch.object(service, 'lire_bio', lambda pseudo: 'Bonjour ' + code):
            self.assertIn('C’est prouvé', n.faire('/radar/prouver', {'surveille': '1'}))


class Sources(unittest.TestCase):
    """Chaque source lit la forme documentée de sa réponse, et une panne ne passe jamais pour « rien trouvé »."""

    def test_xposedornot(self) -> None:
        fuite = {'breach': 'Boutique-Exemple', 'domain': 'boutique.example.com', 'verified': 'Yes', 'xposed_data': 'Email addresses;Passwords;Dates of birth', 'xposed_date': '2021', 'xposed_records': 12}

        def repondre(demande: httpx.Request) -> httpx.Response:
            self.assertEqual(demande.url.params['email'], 'camille+tri@example.com')
            self.assertNotIn('camille', demande.headers['user-agent'])
            return httpx.Response(200, json={'ExposedBreaches': {'breaches_details': [fuite]}})
        c = sources.XposedOrNot(client(repondre), 0).chercher(Cible('courriel', 'camille+tri@example.com'))[0]
        self.assertEqual((c.titre, c.gravite, c.date_fait, c.donnees), ('Boutique Exemple', 3, '2021', ['adresses e-mail', 'dates de naissance', 'mots de passe']))
        self.assertIn('Changez le mot de passe sur boutique.example.com', c.conseils[0])
        self.assertEqual(sources.XposedOrNot(client(lambda r: httpx.Response(200, json={'ExposedBreaches': None})), 0).chercher(Cible('courriel', 'x@example.com')), [])

    def test_have_i_been_pwned(self) -> None:
        fuite = {'Name': 'Exemple', 'Title': 'Exemple', 'Domain': 'example.com', 'BreachDate': '2020-01-02', 'DataClasses': ['Email addresses'], 'IsVerified': True, 'IsStealerLog': True}
        c = sources.HaveIBeenPwned('cle', client(lambda r: httpx.Response(200, json=[fuite])), 0).chercher(Cible('courriel', 'x@example.com'))[0]
        self.assertEqual(c.gravite, 3)
        self.assertIn('logiciel espion', c.conseils[0])
        self.assertEqual(sources.HaveIBeenPwned('cle', client(lambda r: httpx.Response(404)), 0).chercher(Cible('courriel', 'x@example.com')), [])

    def test_entreprises(self) -> None:
        def entreprise(siren: str, nom: str, prenoms: str, forme: str = '5710') -> dict[str, Any]:
            return {'siren': siren, 'nom_complet': 'SOCIETE ' + siren, 'nature_juridique': forme, 'etat_administratif': 'A', 'siege': {'libelle_commune': 'LYON'},
                    'dirigeants': [{'nom': nom, 'prenoms': prenoms, 'date_de_naissance': '1985-07', 'qualite': 'Gérant', 'type_dirigeant': 'personne physique'}]}
        pages = [[entreprise('1', 'EXEMPLE', 'CAMILLE MARIE'), entreprise('2', 'EXEMPLE', 'CAMILLA'), entreprise('3', 'EXEMPLES', 'CAMILLE')], [entreprise('4', 'MODELE (EXEMPLE)', 'Camille', '1000')]]

        def repondre(demande: httpx.Request) -> httpx.Response:
            q = demande.url.params
            self.assertEqual((q['nom_personne'], q['prenoms_personne'], q['date_naissance_personne_min']), ('Exemple', 'Camille', '1985-07'))
            return httpx.Response(200, json={'results': pages[int(q['page']) - 1], 'total_pages': 2})
        trouves = sources.Entreprises(client(repondre), 0).chercher(Cible('nom', 'Camille Exemple', 'Camille', 'Exemple', '1985-07'))
        self.assertEqual([(c.cle, c.choix, c.gravite) for c in trouves], [('1', 'garder', 1), ('4', 'demander', 2)])
        self.assertIn('né·e en 1985-07', trouves[0].detail)

    def test_comptes_publics(self) -> None:
        def repondre(demande: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={'login': 'camille', 'name': 'Camille E.'}) if demande.url.host == 'api.github.com' else httpx.Response(400, json={'error': 'InvalidRequest'})
        self.assertEqual([c.cle for c in sources.ComptesPublics(client(repondre), 0).chercher(Cible('pseudo', 'camille'))], ['GitHub'])

    def test_pannes(self) -> None:
        def couper(demande: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError('non')
        cible = Cible('courriel', 'x@example.com', 'Camille', 'Exemple')
        for repondre in (lambda r: httpx.Response(429), lambda r: httpx.Response(500), lambda r: httpx.Response(200, text='<html>'), lambda r: httpx.Response(200, json={'autre': 1}), couper):
            for fabrique in (sources.XposedOrNot, lambda c, p: sources.HaveIBeenPwned('cle', c, p), sources.Entreprises):
                with self.assertRaises(sources.SourceIndisponible):
                    fabrique(client(repondre), 0).chercher(cible)
        with self.assertRaises(sources.SourceIndisponible):  # XposedOrNot dit aussi 404 quand il est en panne
            sources.XposedOrNot(client(lambda r: httpx.Response(404)), 0).chercher(cible)

    def test_recherches_guidees(self) -> None:
        liens = sources.recherches('Camille', 'Exemple', 'Lyon')
        self.assertIn('%22Camille%20Exemple%22%20%22Lyon%22', ''.join(r['url'] for r in liens))
        self.assertTrue(all(r['url'].startswith('https://') for r in liens))
