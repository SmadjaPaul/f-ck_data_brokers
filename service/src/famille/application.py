"""Assemble le service : l'application publique d'un côté, la santé et les métriques de l'autre."""

from __future__ import annotations

import contextlib
import logging
import tempfile
import time
from collections.abc import AsyncIterator
from typing import Any

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import PlainTextResponse, Response
from starlette.routing import Route

from .autorisation import Autorisation
from .comptes import Comptes
from .config import Config
from .fond import Fond
from .identite import Identite
from .mcp import Mcp
from .metriques import Metriques
from .taches import Planificateur
from .web import ENTETES, Web

CORPS_MAX = 1 << 20
PARCOURS_ACCORD = ('/oauth/autoriser', '/connexion', '/retour')
SILENCE_MAX = 1800  # la plus longue tâche s'arrête à 900 secondes


class Garde:
    """Autour de toute l'application : taille des corps, en-têtes de sécurité, comptage, et aucune trace d'erreur bavarde."""

    def __init__(self, app: Any, metriques: Metriques, securise: bool) -> None:
        self.app, self.metriques = app, metriques
        self.entetes = {**ENTETES, **({'strict-transport-security': 'max-age=31536000'} if securise else {})}

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        recu = 0
        annonce = next((v for n, v in scope['headers'] if n == b'content-length'), b'0')
        surface = 'mcp' if scope['path'] == '/mcp' else 'web'
        # L'agent ouvre souvent l'accord dans une petite fenêtre qui doit encore le connaître au retour.
        entetes = {**self.entetes, 'cross-origin-opener-policy': 'unsafe-none'} if scope['path'] in PARCOURS_ACCORD else self.entetes

        async def lire() -> Any:
            nonlocal recu
            message = await receive()
            recu += len(message.get('body', b''))
            if recu > CORPS_MAX:
                raise _TropGros
            return message

        async def ecrire(message: Any) -> None:
            if message['type'] == 'http.response.start':
                presents = {nom.lower() for nom, _ in message['headers']}
                message = {**message, 'headers': [*message['headers'], *[(n.encode(), v.encode()) for n, v in entetes.items() if n.encode() not in presents]]}
                self.metriques.compter('famille_requetes_total', surface=surface, classe=f"{message['status'] // 100}xx")
            await send(message)

        if not annonce.isdigit() or int(annonce) > CORPS_MAX:
            return await PlainTextResponse('Demande trop volumineuse.', 413, {'connection': 'close'})(scope, receive, ecrire)
        try:
            await self.app(scope, lire, ecrire)
        except _TropGros:  # corps envoyé sans annoncer sa taille : la réponse d'erreur est déjà partie
            pass
        except Exception as souci:  # le type et l'endroit seulement : le message peut contenir une donnée personnelle
            trace = souci.__traceback__
            while trace and trace.tb_next:
                trace = trace.tb_next
            logging.getLogger('famille').error('%s dans %s:%s', type(souci).__name__, trace.tb_frame.f_code.co_filename.rsplit('/', 1)[-1] if trace else '?', trace.tb_lineno if trace else 0)


class _TropGros(Exception):
    pass


async def _panne(request: Request, souci: Exception) -> Response:
    return PlainTextResponse('Une erreur est survenue. Revenez à l’accueil et réessayez.', 500)


class Service:
    def __init__(self, config: Config, identite: Identite | None = None) -> None:
        self.config = config
        self.metriques, self.fond, self.comptes = Metriques(), Fond(), Comptes(config)
        self.identite = identite or Identite(config)
        self.planificateur = Planificateur(self.comptes, self.metriques)
        parties = (config, self.comptes, self.identite, self.metriques, self.fond)
        web = Web(*parties)
        autorisation = self.autorisation = Autorisation(web)
        mcp = self.mcp = Mcp(*parties, autorisation)
        self.public = Garde(Starlette(routes=[*mcp.routes(), *autorisation.routes(), *web.routes()], lifespan=self._vie, exception_handlers={Exception: _panne}), self.metriques, config.securise)
        self.interne = Starlette(routes=[Route('/healthz', self._vivant), Route('/readyz', self._pret), Route('/metrics', self._metriques)])

    @contextlib.asynccontextmanager
    async def _vie(self, app: Any) -> AsyncIterator[None]:
        if self.config.planificateur:
            self.planificateur.demarrer()
        yield
        self.planificateur.arreter()
        self.fond.arreter()

    def _vivant(self, request: Request) -> Response:
        bien = self.planificateur.vivant and (not self.config.planificateur or time.monotonic() - self.planificateur.battement < SILENCE_MAX)
        return PlainTextResponse('ok' if bien else 'planificateur arrêté', 200 if bien else 503)

    def _pret(self, request: Request) -> Response:
        """Prêt : la base répond et le volume accepte une écriture. L'émetteur OIDC n'en fait pas partie : sa panne ne doit pas couper les sessions ouvertes."""
        try:
            self.comptes.base.execute('SELECT count(*) FROM comptes').fetchone()
            with tempfile.NamedTemporaryFile(dir=self.config.donnees) as essai:
                essai.write(b'ok')
                essai.flush()
        except Exception:
            return PlainTextResponse('stockage indisponible', 503)
        return PlainTextResponse('ok')

    def _metriques(self, request: Request) -> Response:
        return PlainTextResponse(self.metriques.texte(), media_type='text/plain; version=0.0.4')
