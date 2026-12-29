"""Démarre le service : l'application sur 8080, la santé et les métriques sur 9090."""

from __future__ import annotations

import asyncio
import logging
import os
import sys

import uvicorn

from .application import Service
from .config import ConfigInvalide, charger


async def _tourner(service: Service, hote: str) -> None:
    # Pas de journal d'accès : une adresse peut contenir un code de connexion ou une recherche.
    commun = {'host': hote, 'access_log': False, 'log_level': 'warning', 'proxy_headers': False, 'server_header': False, 'timeout_graceful_shutdown': 20}
    public = uvicorn.Server(uvicorn.Config(service.public, port=int(os.environ.get('PORT') or 8080), lifespan='on', **commun))
    interne = uvicorn.Server(uvicorn.Config(service.interne, port=int(os.environ.get('PORT_INTERNE') or 9090), lifespan='off', **commun))
    taches = [asyncio.create_task(public.serve()), asyncio.create_task(interne.serve())]
    await asyncio.wait(taches, return_when=asyncio.FIRST_COMPLETED)
    public.should_exit = interne.should_exit = True
    await asyncio.gather(*taches)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(name)s %(message)s')
    logging.getLogger('httpx').setLevel(logging.WARNING)  # il écrirait les adresses interrogées, donc les pseudos et les e-mails
    os.umask(0o077)
    try:
        service = Service(charger())
    except ConfigInvalide as souci:
        sys.exit('Configuration : ' + str(souci))
    asyncio.run(_tourner(service, os.environ.get('HOTE') or '0.0.0.0'))


if __name__ == '__main__':
    main()
