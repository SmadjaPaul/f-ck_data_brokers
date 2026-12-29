"""L'interface « chasse aux fantômes » : les mots des états, la prochaine action, une confirmation honnête, aucun sigle à l'écran."""

from __future__ import annotations

import html
import re
from typing import Any

from soutien import Essai

from famille import ouvrier, web

SIGLES = re.compile(r'\b(SMTP|IMAP|RGPD|MCP|CNIL)\b')


def demande(code: str, **autres: Any) -> dict[str, Any]:
    return {'code_etat': code, 'etat': '', 'plainte_deposee_le': 0, 'plainte': '', 'envoyee_le': 0, 'en_retard': False, 'attend_confirmation': False, 'attend_envoi': False, **autres}


def visible(page: str) -> str:
    while (court := re.sub(r'<details(?:(?!<details).)*?</details>', '', page, flags=re.S)) != page:
        page = court
    return html.unescape(re.sub(r'<[^>]+>', ' ', page))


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
            return re.search(r'<section class="suite"><h2>(.*?)</h2>', n.lire('/')).group(1)  # type: ignore[union-attr]
        self.assertEqual(suite(), 'Commencez par votre profil')
        n.remplir_profil()
        self.assertEqual(suite(), 'Reliez votre boîte mail')
        self.relier(n)
        self.assertEqual(suite(), 'Repérez les fantômes')
        n.faire('/preparer')
        self.assertEqual(suite(), 'Confirmez la chasse')
        lettres = self.lettres(n)
        n.faire('/envois/confirmer', {'lettre': lettres, 'relu': '1'})
        for f in re.findall(r'name="ref" value="([^"]+)"', n.lire('/formulaires')):
            n.faire('/formulaires/fait', {'ref': f})
        self.assertEqual(suite(), 'Rien à faire, la maison est calme')
        n.faire('/lancer', {'operation': 'envoi'})
        self.attendre()
        self.vieillir('camille', 32)
        ref = lettres[0].split('|')[0]
        n.faire(f'/demandes/{ref}/classer', {'issue': 'refused'})
        self.assertEqual(suite(), 'Un fantôme coriace')
        n.faire(f'/demandes/{ref}/classer', {'issue': 'done'})
        self.assertIn('<strong>1</strong> attrapé sur', n.lire('/'))

    def test_la_confirmation_reste_honnete_et_les_sigles_en_coulisses(self) -> None:
        n = self.navigateur()
        n.remplir_profil()
        n.faire('/preparer')
        lettre = self.lettres(n)[0]
        ref = lettre.split('|')[0]
        nom = html.unescape(re.search(r'<h1>(.*?)</h1>', n.lire('/demandes/' + ref)).group(1))  # type: ignore[union-attr]
        page = visible(n.lire('/envois'))
        for attendu in ('e-mails partiront', 'camille@example.com', 'Camille Exemple', nom, 'J’ai relu la liste'):
            self.assertIn(attendu, page)
        n.faire('/radar/signaler', {'url': 'https://forum.example.org/1', 'titre': 'Une page', 'contenu': ['adresse']})
        for chemin in ('/', '/demandes', '/demandes/' + ref, '/radar'):
            self.assertIsNone(SIGLES.search(visible(n.lire(chemin))), chemin)

    def test_le_navigateur_garde_l_origine_des_formulaires(self) -> None:
        """Avec « no-referrer », un vrai navigateur envoie « Origin: null » et tous les boutons sont refusés."""
        self.assertEqual(self.navigateur().web.get('/').headers['referrer-policy'], 'same-origin')
