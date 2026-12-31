import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import serveur

CLE = "c" * 40
HOLEHE = "OSINT results for 'a@b.fr':\n\n[+] twitter.com\n[+] twitter.com\n[+] example.org\n\nSources: holehe"
SHERLOCK = "[+] GitHub: https://github.com/ana\n[+] Reddit: https://www.reddit.com/user/ana\n[-] Autre: Not Found!"


class Moteur(unittest.TestCase):
    def serveur(self, chercher):
        s = ThreadingHTTPServer(("127.0.0.1", 0), serveur.fabrique(CLE, chercher))
        threading.Thread(target=s.serve_forever, daemon=True).start()
        self.addCleanup(s.shutdown)
        return f"http://127.0.0.1:{s.server_address[1]}"

    def appel(self, base, corps, cle=CLE, chemin="/sonder"):
        r = urllib.request.Request(base + chemin, data=json.dumps(corps).encode(), headers={"authorization": f"Bearer {cle}"})
        try:
            with urllib.request.urlopen(r) as f:
                return f.status, json.load(f)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_lecture(self):
        self.assertEqual([t["lien"] for t in serveur.lire_courriel(HOLEHE)], ["https://twitter.com", "https://example.org"])
        self.assertEqual([t["lien"] for t in serveur.lire_pseudo(SHERLOCK)], ["https://github.com/ana", "https://www.reddit.com/user/ana"])

    def test_erreurs_de_l_outil_ne_passent_pas_pour_un_vide(self):
        self.assertTrue(serveur.en_erreur("Scan error: boom"))
        self.assertTrue(serveur.en_erreur("no site gave an answer, so nothing is known"))
        self.assertFalse(serveur.en_erreur(HOLEHE))

    def test_http(self):
        async def ok(sorte, valeur):
            return serveur.lire_courriel(HOLEHE) if sorte == "courriel" else serveur.lire_pseudo(SHERLOCK)
        base = self.serveur(ok)
        statut, corps = self.appel(base, {"sorte": "courriel", "valeur": "a@b.fr"})
        self.assertEqual((statut, len(corps["traces"])), (200, 2))
        self.assertEqual(self.appel(base, {"sorte": "pseudo", "valeur": "ana"})[0], 200)
        self.assertEqual(self.appel(base, {"sorte": "courriel", "valeur": "a@b.fr"}, cle="x" * 40)[0], 401)
        self.assertEqual(self.appel(base, {"sorte": "domaine", "valeur": "b.fr"})[0], 400)
        self.assertEqual(self.appel(base, {"sorte": "courriel", "valeur": "a\nb"})[0], 400)
        self.assertEqual(self.appel(base, {"sorte": "courriel"})[0], 400)
        self.assertEqual(self.appel(base, {}, chemin="/autre")[0], 404)

    def test_panne_et_aucune_fuite_de_la_valeur(self):
        async def casse(sorte, valeur):
            raise RuntimeError(f"échec sur {valeur}")
        statut, corps = self.appel(self.serveur(casse), {"sorte": "courriel", "valeur": "secret@b.fr"})
        self.assertEqual(statut, 502)
        self.assertNotIn("secret", json.dumps(corps))


if __name__ == "__main__":
    unittest.main()
