"""Le parcours complet d'une personne, avec un faux fournisseur de messagerie."""

from __future__ import annotations

from soutien import PASSE, Essai


class Parcours(Essai):
    def test_du_profil_a_la_plainte(self) -> None:
        n = self.navigateur()
        self.assertIn('Commencez par votre profil', n.lire('/'))
        self.assertIn('Profil enregistré', n.remplir_profil())
        page = n.faire('/preparer')
        self.assertIn('Rien n’est parti', page)
        lettres = self.lettres(n)
        self.assertGreater(len(lettres), 10)

        # Un mauvais mot de passe est refusé, et n'est jamais réaffiché.
        refus = self.relier(n, 'mauvais-secret')
        self.assertIn('refuse ce mot de passe', refus)
        self.assertNotIn('mauvais-secret', refus)
        self.assertIn('Messagerie reliée', self.relier(n))

        # Sans confirmation, « envoyer » ne fait rien partir.
        n.faire('/lancer', {'operation': 'envoi'})
        self.attendre()
        self.assertEqual(self.messagerie.recus, [])

        # Deux lettres confirmées : deux lettres partent, pas une de plus.
        self.assertIn('2 lettre(s) confirmées', n.faire('/envois/confirmer', {'lettre': lettres[:2], 'relu': '1'}))
        n.faire('/lancer', {'operation': 'envoi'})
        self.attendre()
        self.assertEqual(len(self.messagerie.recus), 2)
        n.faire('/lancer', {'operation': 'envoi'})
        self.attendre()
        self.assertEqual(len(self.messagerie.recus), 2)
        self.assertEqual(str(self.messagerie.recus[0]['From']), 'camille@example.com')

        # Une réponse arrive en français ; l'autre société se tait.
        premiere, muette = self.messagerie.recus
        self.messagerie.repondre('camille@example.com', premiere, 'Bonjour,\n\nVos données ont été supprimées de nos fichiers.\n\nCordialement')
        n.faire('/lancer', {'operation': 'lecture'})
        self.attendre()
        self.assertIn('dit avoir supprimé vos données', n.lire('/reponses'))

        # Un mois plus tard : une seule relance, seule à partir sans nouvelle confirmation.
        self.vieillir('camille', 33)
        self.service.planificateur.passer()
        self.assertEqual(len(self.messagerie.recus), 3)
        relance = self.messagerie.recus[2]
        self.assertEqual(relance['To'], muette['To'])

        # Puis la plainte.
        ref = lettres[1].split('|')[0] if lettres[1].split('|')[0] in str(muette['Subject']) else lettres[0].split('|')[0]
        self.vieillir('camille', 33)
        plainte = n.lire('/demandes/' + ref + '/plainte')
        self.assertIn('www.cnil.fr/fr/plaintes', plainte)
        self.assertIn('envoi d’une relance', plainte)
        self.assertIn('notée comme déposée', n.faire('/demandes/' + ref + '/plainte'))

        # Le mot de passe n'est écrit en clair nulle part sur le volume.
        for fichier in self.dossier('camille').parent.parent.rglob('*'):
            if fichier.is_file():
                self.assertNotIn(PASSE.encode(), fichier.read_bytes(), fichier.name)

    def test_lettre_en_francais(self) -> None:
        n = self.navigateur()
        n.remplir_profil()
        n.faire('/preparer')
        page = n.lire('/envois')
        self.assertIn('Demande d’accès, d’opposition et d’effacement (RGPD, articles 15, 17 et 21)', page)
        self.assertIn('Je m’oppose', page)
