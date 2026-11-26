#!/usr/bin/env bash
# Lance la suite de conformité LRS de l'ADL contre une image xapi-service, avec MongoDB et Redis
# jetables sur un réseau Docker isolé. La version de la suite est épinglée (ADL_COMMIT).
#
#   IMAGE=xapi-service:v2026 ./scripts/conformance-in-docker.sh
#   IMAGE=ll-legacy/xapi-service:v7.1.2 ./scripts/conformance-in-docker.sh
#
# Variables : IMAGE (obligatoire), MONGO_IMAGE (mongo:8.0), REDIS_IMAGE (redis:7-alpine),
#             ADL_COMMIT, SUITE_DIR (cache du clone, défaut ~/.cache/lrs-conformance-test-suite).
set -euo pipefail

: "${IMAGE:?IMAGE obligatoire}"
MONGO_IMAGE=${MONGO_IMAGE:-mongo:8.0}
REDIS_IMAGE=${REDIS_IMAGE:-redis:7-alpine}
# adlnet/lrs-conformance-test-suite, branche master au 4 septembre 2025.
ADL_COMMIT=${ADL_COMMIT:-5bc232d349c60faded8240da698f195106091638}
SUITE_DIR=${SUITE_DIR:-$HOME/.cache/lrs-conformance-test-suite}
ID=xapi-adl-$$
NET=$ID-net

cleanup() { docker rm -f "$ID-srv" "$ID-mongo" "$ID-redis" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT

if [[ ! -d "$SUITE_DIR/.git" ]]; then
  git clone -q https://github.com/adlnet/lrs-conformance-test-suite "$SUITE_DIR"
fi
git -C "$SUITE_DIR" fetch -q origin "$ADL_COMMIT" 2>/dev/null || true
git -C "$SUITE_DIR" checkout -q "$ADL_COMMIT"
if [[ ! -d "$SUITE_DIR/node_modules" ]]; then
  docker run --rm -v "$SUITE_DIR:/suite" -w /suite node:20-bookworm sh -c 'npm install --no-audit --no-fund >/dev/null 2>&1 && chown -R '"$(id -u):$(id -g)"' node_modules'
fi

docker network create "$NET" >/dev/null
docker run -d --name "$ID-mongo" --network "$NET" --network-alias mongo --ulimit nofile=64000:64000 "$MONGO_IMAGE" >/dev/null
docker run -d --name "$ID-redis" --network "$NET" --network-alias redis "$REDIS_IMAGE" >/dev/null
until docker exec "$ID-mongo" sh -c 'mongosh --quiet --eval "1" 2>/dev/null || mongo --quiet --eval "1"' >/dev/null 2>&1; do sleep 1; done

# conformanceServer vide la base puis crée l'organisation, le store et le client AAA/BBB.
docker run -d --name "$ID-srv" --network "$NET" --network-alias xapi \
  -e MONGO_URL=mongodb://mongo:27017/ll_test_conformance \
  -e REDIS_URL=redis://redis:6379/0 -e REDIS_PREFIX=TESTXAPI \
  -e EXPRESS_PORT=8081 -e SERVICE_AWAIT_UPDATES=true \
  -e STORAGE_REPO=local -e FS_LOCAL_STORAGE_DIR=/tmp/xapi-conformance-storage \
  -e WINSTON_CONSOLE_LEVEL=error \
  "$IMAGE" node dist/conformanceServer.js >/dev/null
for _ in $(seq 1 60); do
  docker run --rm --network "$NET" curlimages/curl -fs -o /dev/null http://xapi:8081/data/xAPI/about && break
  sleep 1
done

echo "==> Suite ADL ($ADL_COMMIT) contre $IMAGE"
docker run --rm --network "$NET" -v "$SUITE_DIR:/suite" -w /suite node:20-bookworm \
  node bin/console_runner.js -x 1.0.3 -e http://xapi:8081/data/xAPI -a -u AAA -p BBB
