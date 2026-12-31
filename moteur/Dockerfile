# syntax=docker/dockerfile:1
# Le moteur de « Mes adresses » : OpenOSINT (MIT), holehe (GPL-3.0) et sherlock (MIT) derrière un serveur HTTP de 100 lignes, sans autre rôle.
# Licences : holehe est sous GPL-3.0. Le code source de cette image (ce dépôt, dossier moteur/ et requirements.txt) est public, les versions
# de chaque paquet sont verrouillées ; le texte de licence de chaque paquet est dans son dossier dist-info de /venv.
# Dépendances verrouillées avec leurs empreintes (requirements.txt, produit par `uv pip compile --generate-hashes`).
FROM python:3.13-slim-trixie AS construction
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1
RUN python -m venv /venv
COPY moteur/requirements.txt /requirements.txt
RUN /venv/bin/pip install --require-hashes --no-deps -r /requirements.txt

FROM python:3.13-slim-trixie
# Active : holehe et sherlock envoient la valeur aux sites tiers ; c'est dit à la personne avant la recherche.
ENV PATH=/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONSAFEPATH=1 \
    OPENOSINT_ALLOW_ACTIVE=1 OPENOSINT_INVESTIGATION_ONLY=1 HOME=/tmp
COPY --from=construction /venv /venv
WORKDIR /app
COPY moteur/serveur.py .
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/sante').status==200 else 1)"]
ENTRYPOINT ["python", "serveur.py"]
