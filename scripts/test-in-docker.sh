#!/usr/bin/env bash
# Lance la suite de tests mocha d'une image xapi-service contre un MongoDB et un Redis jetables,
# sur un réseau Docker isolé. Aucune base existante n'est touchée (les tests font dropDatabase).
#
#   IMAGE=ll-legacy/xapi-service:v7.1.2 MONGO_IMAGE=mongo:4.2 ./scripts/test-in-docker.sh
#   IMAGE=xapi-service:v2026 MONGO_IMAGE=mongo:8.0 REDIS_IMAGE=redis:7-alpine ./scripts/test-in-docker.sh
#
#   L'image doit contenir dist et mocha : avec le Dockerfile du dépôt, la construire avec
#   `docker build --target test` (l'image finale ne contient pas les devDependencies).
#
# Variables : IMAGE (obligatoire), MONGO_IMAGE (mongo:8.0), REDIS_IMAGE (redis:7-alpine),
#             TEST_CMD (commande de test dans l'image), LOG (fichier de sortie).
set -euo pipefail

: "${IMAGE:?IMAGE obligatoire}"
MONGO_IMAGE=${MONGO_IMAGE:-mongo:8.0}
REDIS_IMAGE=${REDIS_IMAGE:-redis:7-alpine}
TEST_CMD=${TEST_CMD:-'npx mocha $(find dist -name "*.test.js") --timeout 20000 --exit --reporter dot'}
ID=xapi-test-$$
NET=$ID-net

cleanup() { docker rm -f "$ID-mongo" "$ID-redis" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker network create "$NET" >/dev/null
# 64000 fichiers ouverts : valeur recommandée par MongoDB (la limite par défaut provoque un WT_PANIC).
docker run -d --name "$ID-mongo" --network "$NET" --network-alias mongo --ulimit nofile=64000:64000 "$MONGO_IMAGE" >/dev/null
docker run -d --name "$ID-redis" --network "$NET" --network-alias redis "$REDIS_IMAGE" >/dev/null
until docker exec "$ID-mongo" sh -c 'mongosh --quiet --eval "1" 2>/dev/null || mongo --quiet --eval "1"' >/dev/null 2>&1; do sleep 1; done

echo "==> $IMAGE contre $MONGO_IMAGE et $REDIS_IMAGE"
docker run --rm --network "$NET" \
  -e MONGO_URL=mongodb://mongo:27017/ll_test_xapi \
  -e REDIS_URL=redis://redis:6379/0 -e REDIS_PREFIX=TESTXAPI \
  -e STORAGE_REPO=local -e FS_LOCAL_STORAGE_DIR=/tmp/xapi-test-storage \
  -e WINSTON_CONSOLE_LEVEL=error -e SERVICE_AWAIT_UPDATES=true -e AUTH_REPO=test \
  "$IMAGE" sh -c "$TEST_CMD"
