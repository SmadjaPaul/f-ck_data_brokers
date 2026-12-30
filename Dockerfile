# syntax=docker/dockerfile:1
# Étiquette précise, la même aux deux endroits ; Dependabot propose les suivantes.

# Construit sur la machine qui compile : better-sqlite3 arrive déjà compilé pour toutes les architectures dans son
# paquet npm. Aucun script d'installation n'est donc nécessaire (et npm ne tente pas de le recompiler sans Python).
FROM --platform=$BUILDPLATFORM node:26.15.1-trixie-slim AS construction
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src src
RUN npm run build && npm prune --omit=dev && mkdir /vide

FROM node:26.15.1-trixie-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=construction /app/package.json ./
COPY --from=construction /app/node_modules node_modules
COPY --from=construction /app/dist dist
# Les feuilles de style et images des pages, que le service lit au fil des demandes.
COPY statique statique
# Tout ce qui s'écrit va dans /data, le seul volume. Le reste peut être en lecture seule.
COPY --from=construction --chown=10001:10001 --chmod=0700 /vide /data
USER 10001:10001
VOLUME /data
EXPOSE 8080 9090
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT_INTERNE || 9090}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "dist/index.js"]
