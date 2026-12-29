"""Ce que l'adaptateur attend du moteur d'origine, et ce que disent les textes français. À relancer après chaque mise à jour."""

from __future__ import annotations

import ast
import inspect
import json
import re
import subprocess
import sys
import unittest
from datetime import date
from pathlib import Path

from famille import actions, adaptateur, courtiers, lettres_fr, ouvrier, reponses_fr

PROFIL = {'name': 'Camille Exemple', 'email': 'camille@example.com', 'email2': 'c.exemple@example.org', 'city': 'Lyon', 'region': '', 'country': 'France', 'place': 'france'}
COURTIER = {'name': 'Société Exemple', 'website': 'https://www.example.com', 'email': 'dpo@example.com'}
DEMANDE = {'ref': 'req-0123abcd', 'subject': 'Demande [req-0123abcd]', 'sent_at': 1767225600, 'state': 'sent'}


class Contrat(unittest.TestCase):
    def test_fonctions_remplacees(self) -> None:
        for module, nom, attendus in adaptateur.CONTRAT:
            with self.subTest(module.__name__ + '.' + nom):
                self.assertEqual(list(inspect.signature(getattr(module, nom)).parameters)[:len(attendus)], attendus)

    def test_fonctions_appelees(self) -> None:
        """Tout nom `module.fonction` du moteur utilisé par l'ouvrier existe encore."""
        import fuck_data_brokers
        for fichier in (ouvrier, adaptateur, lettres_fr):
            arbre = ast.parse(Path(fichier.__file__).read_text())
            modules = {a.name for n in ast.walk(arbre) if isinstance(n, ast.ImportFrom) and n.module == 'fuck_data_brokers' for a in n.names}
            for noeud in ast.walk(arbre):
                if isinstance(noeud, ast.Attribute) and isinstance(noeud.value, ast.Name) and noeud.value.id in modules:
                    module = __import__('fuck_data_brokers.' + noeud.value.id, fromlist=['x'])
                    self.assertTrue(hasattr(module, noeud.attr), noeud.value.id + '.' + noeud.attr)
        self.assertTrue(fuck_data_brokers)

    def test_arguments_d_envoi(self) -> None:
        from fuck_data_brokers import outbound, tracker
        self.assertEqual(list(inspect.signature(outbound.smtp_send).parameters), ['profile', 'items', 'password', 'sent'])
        self.assertIn('outbound.smtp_send(profile, items, password, accepted)', inspect.getsource(tracker.send_all))
        self.assertIn('send_queue(state, limit', inspect.getsource(tracker.send_all))

    def test_actions_reservees(self) -> None:
        """Toute action nouvelle doit être classée : préparation, permise à un agent, ou décision, réservée à la personne."""
        permises = {'etat', 'demande', 'plainte', 'chercher', 'definir_profil', 'preparer', 'ecarter', 'relancer', 'lire_boite', 'envoyer', 'plafond', 'noter', 'radar', 'analyser', 'signaler', 'conseiller', 'lettre_page', 'recommande', 'demander_preuves', 'fiche_courtier', 'noter_obstacle', 'protections', 'proposer_protection', 'fils', 'proposer_coupure', 'noter_remplacement', 'temoin', 'refuser_au_temoin'}
        libres = {n for n, f in vars(actions.Actions).items() if inspect.isfunction(f) and not n.startswith('_') and not hasattr(f, '__wrapped__')}
        self.assertLessEqual(libres, permises)


class Lettres(unittest.TestCase):
    def test_articles(self) -> None:
        objet, corps = lettres_fr.premiere(PROFIL, COURTIER, 'fr_gdpr', 'req-0123abcd')
        for attendu in ('article 15', 'article 17', 'article 21', 'article 12', 'un mois', 'Camille Exemple', 'c.exemple@example.org', 'Lyon', 'req-0123abcd'):
            self.assertIn(attendu.lower(), (objet + corps).lower())

    def test_aucun_texte_vide_ni_oublie(self) -> None:
        textes = [lettres_fr.relance(PROFIL, COURTIER, 'fr_gdpr', DEMANDE), lettres_fr.dernier_avis(PROFIL, COURTIER, 'fr_gdpr', DEMANDE), lettres_fr.partielle(PROFIL, COURTIER, DEMANDE, 'done', ['c.exemple@example.org']),
                  lettres_fr.chercher_encore(PROFIL, COURTIER, DEMANDE, ['Lyon']), *[lettres_fr.reponse(PROFIL, COURTIER, 'fr_gdpr', DEMANDE, g) for g in lettres_fr.REPONSES]]
        for objet, corps in textes:
            self.assertTrue(objet.startswith('Re: '))
            self.assertIn('1er janvier 2026', corps)
            self.assertNotRegex(corps, r'None|\{|\}|  ')

    def test_genres_du_moteur_couverts(self) -> None:
        from fuck_data_brokers import templates
        self.assertEqual(set(templates.ANSWERS) - set(lettres_fr.REPONSES), set())


class Reponses(unittest.TestCase):
    CAS = {
        'done': ['Nous vous confirmons que vos données ont été supprimées.', 'Vos informations personnelles ont bien été effacées de notre base.', 'Nous avons procédé à la suppression de l’ensemble de vos données.'],
        'no_record': ['Nous ne détenons aucune donnée vous concernant.', 'Après recherche, aucune information vous concernant n’a été trouvée.', 'Vous ne figurez pas dans nos fichiers.'],
        'wants_id': ['Merci de joindre une copie de votre carte d’identité.', 'Vos données ont été supprimées si vous nous envoyez un justificatif d’identité.'],
        'refused': ['Nous ne pouvons pas donner suite à votre demande.', 'Votre demande a été rejetée.'],
        'use_form': ['Merci de remplir le formulaire disponible sur notre site.'],
        'suppressed': ['Votre opposition a bien été prise en compte.'],
        'received': ['Nous accusons réception de votre demande.', 'Votre demande sera traitée dans les meilleurs délais.', 'Vos données seront supprimées sous 30 jours. Nous avons bien reçu votre message.'],
        'unclear': ['Bonjour, bonne journée.', 'Vos données n’ont pas été supprimées.', 'Vos données ont été supprimées, sauf votre adresse postale.', 'Vos données ont été partiellement supprimées.'],
    }

    def test_classement(self) -> None:
        for genre, textes in self.CAS.items():
            for texte in textes:
                with self.subTest(texte):
                    self.assertEqual(reponses_fr.lire(texte), genre)

    def test_jamais_de_faux_c_est_fait(self) -> None:
        for texte in ('Vos données seront effacées.', 'Vos données ont été supprimées dès que vous confirmez.', 'Aucune donnée n’a été supprimée.', '> Vos données ont été supprimées.', 'Si vos données ont été supprimées, ignorez ce message.',
                      'Nous n’avons pas supprimé vos données.', 'Pour que vos données soient effacées, merci de remplir le formulaire.', 'La suppression de vos données est en cours.', 'Vos données ont-elles été supprimées ?'):
            with self.subTest(texte):
                self.assertNotIn(reponses_fr.lire(texte), ('done', 'no_record', 'suppressed'))


class Adaptateur(unittest.TestCase):
    def test_une_reponse_ne_change_jamais_le_destinataire(self) -> None:
        """Le moteur suivrait « écrivez plutôt à telle adresse ». Le service laisse la personne lire."""
        essai = '''
from fuck_data_brokers import formcheck, replies
from famille import adaptateur
texte = 'This mailbox is no longer monitored. Please send your request to privacy@broker.example.com instead.'
avant = replies.classify(texte)
adaptateur.installer()
print(avant, replies.classify(texte), repr(formcheck.form_link('https://broker.example.com/form', {}, {})))
'''
        fini = subprocess.run([sys.executable, '-I', '-c', essai], capture_output=True, text=True, check=True)
        self.assertEqual(fini.stdout.split(), ['moved', 'unclear', "''"])


class Catalogue(unittest.TestCase):
    """Chaque fiche ajoutée porte sa source officielle et sa date ; rien n'est deviné."""

    def test_fiches(self) -> None:
        from fuck_data_brokers import laws, registry
        brut = json.loads(courtiers.FICHIER.read_text())
        cles = [f['cle'] for f in brut['courtiers']]
        self.assertEqual(len(cles), len(set(cles)))
        connus = {re.sub(r'^www\.', '', str(b.get('website', '')).split('//')[-1].split('/')[0]) for b in registry.read_more().values()}
        for f in brut['courtiers']:
            with self.subTest(f['cle']):
                self.assertRegex(f['source'], r'^https://')
                self.assertLessEqual(date.fromisoformat(f['verifie_le']), date.today())
                self.assertTrue(f.get('courriel') or f.get('page_droits'), 'ni adresse ni page : à mettre dans « non_trouves »')
                self.assertLessEqual(set(f['lieux']), set(laws.PLACES))
                self.assertNotIn(re.sub(r'^www\.', '', f['site'].split('//')[-1].split('/')[0]), connus, 'déjà dans la liste d’origine')
        for s in json.loads(courtiers.SANCTIONS.read_text())['sanctions']:
            self.assertRegex(s['source'], r'^https://')
            self.assertLessEqual(date.fromisoformat(s['date']), date.today())
        for f in brut.get('non_trouves', []):
            self.assertTrue(f['nom'] and f['raison'] and f['verifie_le'])
