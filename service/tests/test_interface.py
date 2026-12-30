"""L'interface « chasse aux fantômes » : les mots des états, la prochaine action, une confirmation honnête, aucun sigle à l'écran."""

from __future__ import annotations

import html
import re
from typing import Any

from soutien import SIGLES, Essai, visible

from famille import ouvrier, web

def demande(code: str, **autres: Any) -> dict[str, Any]:
    return {'code_etat': code, 'etat': '', 'plainte_deposee_le': 0, 'plainte': '', 'envoyee_le': 0, 'en_retard': False, 'attend_confirmation': False, 'attend_envoi': False, **autres}


class Interface(Essai):
    def test_chaque_etat_a_son_mot(self) -> None:
        self.assertEqual(set(web.ETAT_MOT), set(ouvrier.ETATS))
        for code in ouvrier.ETATS:
            self.assertIn(web.etat_fantome(demande(code)), web.MOTS, code)
        for attendu, d in (('repere', demande('draft', attend_confirmation=True)), ('pret', demande('draft', attend_envoi=True)), ('chasse', demande('sent', envoyee_le=1)),
                           ('reponse', demande('answered', envoyee_le=1)), ('attrape', demande('no_record')), ('coriace', demande('sent', envoyee_le=1, en_retard=True)),
                           ('coriace', demande('id_wall')), ('grands', demande('refused', plainte_deposee_le=1))):
            self.assertEqual(web.etat_fantome(d), attendu, d)

    def test_la_prochaine_action_suit_le_parcours(self) -> None:
        n = self.navigateur()

        def suite() -> str:
            """La clé de l'action conseillée, après avoir vérifié que la page montre bien celle-là, et elle seule."""
            voulue = web.prochaine_action(self.actions().etat(), self.actions().radar())
            self.assertEqual([html.unescape(t) for t in re.findall(r'<section class="suite"><h2>(.*?)</h2>', n.lire('/'))], [voulue['titre']])
            return voulue['cle']
        self.assertEqual(suite(), 'profil')
        n.remplir_profil()
        self.assertEqual(suite(), 'boite')
        self.relier(n)
        self.assertEqual(suite(), 'reperer')
        n.faire('/preparer')
        self.assertEqual(suite(), 'confirmer')
        lettres = self.lettres(n)
        n.faire('/envois/confirmer', {'lettre': lettres, 'relu': '1'})
        for f in re.findall(r'name="ref" value="([^"]+)"', n.lire('/formulaires')):
            n.faire('/formulaires/fait', {'ref': f})
        self.assertEqual(suite(), 'rien')
        n.faire('/lancer', {'operation': 'envoi'})
        self.attendre()
        self.vieillir('camille', 32)
        ref = lettres[0].split('|')[0]
        n.faire(f'/demandes/{ref}/classer', {'issue': 'refused'})
        self.assertEqual(suite(), 'coriace')
        n.faire(f'/demandes/{ref}/classer', {'issue': 'done'})
        self.assertIn('<strong>1</strong> attrapé sur', n.lire('/'))

    def test_la_confirmation_reste_honnete_et_les_sigles_en_coulisses(self) -> None:
        n = self.personne(lettres=True)
        lettre = self.lettres(n)[0]
        ref = lettre.split('|')[0]
        nom = html.unescape(re.search(r'<h1>(.*?)</h1>', n.lire('/demandes/' + ref)).group(1))  # type: ignore[union-attr]
        page = visible(n.lire('/envois'))
        for attendu in ('e-mails partiront', 'camille@example.com', 'Camille Exemple', nom, 'J’ai relu la liste'):
            self.assertIn(attendu, page)
        n.faire('/radar/signaler', {'url': 'https://forum.example.org/1', 'titre': 'Une page', 'contenu': ['adresse']})
        for chemin in ('/', '/demandes', '/demandes/' + ref, '/radar'):
            self.assertIsNone(SIGLES.search(visible(n.lire(chemin))), chemin)
