"""Le moteur de « Mes adresses » : un petit serveur HTTP devant OpenOSINT (MIT), sans autre rôle.

POST /sonder  {"sorte": "courriel"|"pseudo", "valeur": "..."}  avec  Authorization: Bearer <SONDE_CLE>
→ {"traces": [{"titre", "lien", "detail", "source"}]}

Il ne garde rien : ni valeur, ni résultat, ni journal de ce qu'il cherche (le journal est celui du service).
Il tourne sans identifiant, sans accès au cluster ni à la base. holehe et sherlock envoient la valeur à des sites
tiers : c'est dit à la personne avant la recherche.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LIMITE_CORPS = 2048
DELAI = 80  # secondes ; le service attend 90 s
SIMULTANES = int(os.environ.get("SIMULTANES", "2"))
_places = threading.BoundedSemaphore(SIMULTANES)
_LIGNE_COURRIEL = re.compile(r"^\[\+\] (?P<site>[a-z0-9.-]+\.[a-z]{2,})\s*$", re.I | re.M)
_LIGNE_PSEUDO = re.compile(r"^\[\+\] (?P<site>[^:\n]{1,80}): ?(?P<lien>https?://\S+)\s*$", re.M)
MAX_TRACES = 150


def lire_courriel(texte: str) -> list[dict]:
    vus, traces = set(), []
    for m in _LIGNE_COURRIEL.finditer(texte):
        site = m["site"].lower()
        if site in vus:
            continue
        vus.add(site)
        traces.append({"titre": f"Un compte existe chez {site}", "lien": f"https://{site}",
                       "detail": "Le site répond qu’un compte est ouvert avec cette adresse.", "source": "holehe"})
    return traces[:MAX_TRACES]


def lire_pseudo(texte: str) -> list[dict]:
    vus, traces = set(), []
    for m in _LIGNE_PSEUDO.finditer(texte):
        if m["lien"] in vus:
            continue
        vus.add(m["lien"])
        traces.append({"titre": f"Un profil « {m['site'].strip()} » porte ce pseudo", "lien": m["lien"],
                       "detail": "Le profil existe ; il n’est pas forcément le vôtre.", "source": "sherlock"})
    return traces[:MAX_TRACES]


def en_erreur(texte: str) -> bool:
    return texte.startswith(("Scan error:", "Internal error:")) or "no site gave an answer" in texte


async def sonder(sorte: str, valeur: str) -> list[dict]:
    """Appelle OpenOSINT ; une erreur de l'outil lève, pour ne pas faire passer une panne pour « rien trouvé »."""
    if sorte == "courriel":
        from openosint.tools.search_email import run_email_osint
        texte = await run_email_osint(valeur, timeout_seconds=DELAI - 5)
        lecteur = lire_courriel
    elif sorte == "pseudo":
        from openosint.tools.search_username import run_username_osint
        texte = await run_username_osint(valeur)
        lecteur = lire_pseudo
    else:
        raise ValueError("sorte non prise en charge")
    if en_erreur(texte):
        raise RuntimeError(texte[:200])
    return lecteur(texte)


def fabrique(cle: str, chercher=sonder):
    class Gestionnaire(BaseHTTPRequestHandler):
        server_version = "moteur"
        sys_version = ""

        def log_message(self, *_):  # rien dans les journaux : ni valeur ni résultat
            pass

        def _repondre(self, statut: int, corps: dict) -> None:
            donnees = json.dumps(corps, ensure_ascii=False).encode()
            self.send_response(statut)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(donnees)))
            self.send_header("cache-control", "no-store")
            self.end_headers()
            self.wfile.write(donnees)

        def do_GET(self):
            self._repondre(200, {"ok": True}) if self.path == "/sante" else self._repondre(404, {"erreur": "inconnu"})

        def do_POST(self):
            if self.path != "/sonder":
                return self._repondre(404, {"erreur": "inconnu"})
            donne = (self.headers.get("authorization") or "").removeprefix("Bearer ").strip()
            if not cle or not hmac.compare_digest(donne.encode(), cle.encode()):
                return self._repondre(401, {"erreur": "clé refusée"})
            try:
                n = int(self.headers.get("content-length") or "0")
                if not 0 < n <= LIMITE_CORPS:
                    return self._repondre(413, {"erreur": "corps trop grand"})
                corps = json.loads(self.rfile.read(n))
                sorte, valeur = corps["sorte"], corps["valeur"]
                if not (isinstance(sorte, str) and isinstance(valeur, str) and 0 < len(valeur) <= 200 and "\n" not in valeur):
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                return self._repondre(400, {"erreur": "requête illisible"})
            if sorte not in ("courriel", "pseudo"):
                return self._repondre(400, {"erreur": "sorte non prise en charge"})
            if not _places.acquire(blocking=False):
                return self._repondre(429, {"erreur": "occupé"})
            try:
                traces = asyncio.run(asyncio.wait_for(chercher(sorte, valeur), DELAI))
                self._repondre(200, {"traces": traces})
            except Exception:  # noqa: BLE001 : le détail ne sort pas, il pourrait contenir la valeur
                self._repondre(502, {"erreur": "recherche impossible"})
            finally:
                _places.release()

    return Gestionnaire


def main() -> None:
    cle = os.environ.get("SONDE_CLE", "")
    if len(cle) < 32:
        sys.exit("SONDE_CLE : 32 caractères au moins")
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), fabrique(cle)).serve_forever()


if __name__ == "__main__":
    main()
