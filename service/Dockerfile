# À construire depuis la racine du dépôt : docker build -f service/Dockerfile -t famille .
# L'image de base est figée par son empreinte ; les dépendances le sont par service/requirements.txt.
ARG BASE=python:3.13-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f
FROM ${BASE} AS construction
WORKDIR /source
COPY service/requirements.txt service/
RUN python -m venv /app && /app/bin/pip install --no-cache-dir --require-hashes -r service/requirements.txt
COPY pyproject.toml README.md LICENSE ./
COPY src src
COPY service service
RUN /app/bin/pip install --no-cache-dir --no-deps --no-build-isolation . ./service \
 && /app/bin/pip uninstall -y hatchling hatch-fancy-pypi-readme pip && /app/bin/python -m compileall -q /app

FROM ${BASE}
COPY --from=construction /app /app
# Tout ce qui s'écrit va dans /data, le seul volume. Le reste peut être en lecture seule.
ENV PATH=/app/bin:/usr/local/bin:/usr/bin:/bin PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/data TMPDIR=/data
RUN install -d -o 10001 -g 10001 -m 0700 /data
USER 10001:10001
VOLUME /data
EXPOSE 8080 9090
HEALTHCHECK CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:9090/readyz', timeout=4)"]
ENTRYPOINT ["python", "-m", "famille"]
