#!/usr/bin/env bash
# Essaie une image construite comme elle sera lancée : sans droits, disque en lecture seule, un seul volume.
# Usage : .github/essai-image.sh <image>
set -euo pipefail
image=$1
nom="essai-$$"
trap 'code=$?; [ $code -eq 0 ] || docker logs "$nom" || true; docker rm -f "$nom" >/dev/null 2>&1 || true; docker volume rm "$nom" >/dev/null 2>&1 || true; exit $code' EXIT

reglages=(--read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp -v "$nom:/data"
  -e URL_PUBLIQUE=http://localhost:8080 -e "CLE=$(openssl rand -base64 32)")

saine() {
  for _ in $(seq 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$nom")" = healthy ] && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$nom")" = true ] || break
    sleep 1
  done
  echo "Le service n'est pas devenu sain." >&2
  return 1
}
# Arrêt demandé par SIGTERM : sortie propre, avant que Docker ne tue (ce qui donnerait 137).
arreter() {
  docker stop -t 30 "$nom" >/dev/null
  [ "$(docker inspect -f '{{.State.ExitCode}}' "$nom")" = 0 ] || { echo "Arrêt brutal ou en erreur." >&2; return 1; }
}

docker run -d --name "$nom" "${reglages[@]}" "$image" >/dev/null
saine
[ "$(docker exec "$nom" id -u)" = 10001 ]
docker exec "$nom" node -e "fetch('http://127.0.0.1:9090/healthz').then((r) => process.exit(r.ok ? 0 : 1))"
docker exec "$nom" node dist/commandes.js sauvegarder /data/copie.db
arreter

echo "Redémarrage sur le même volume"
docker start "$nom" >/dev/null
saine
docker exec "$nom" node -e "for (const f of ['/data/service.db', '/data/copie.db', '/data/repere']) require('node:fs').statSync(f)"
arreter

echo "Restauration, service arrêté"
docker run --rm "${reglages[@]}" --entrypoint node "$image" dist/commandes.js restaurer /data/copie.db
docker start "$nom" >/dev/null
saine
arreter
echo "Image essayée."
