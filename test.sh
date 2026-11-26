#!/usr/bin/env sh
log () {
  echo "- XAPI SERVICE LOG: $1"
}

log "Running conformance tests."

# conformanceServer vide la base : elle doit être une base de test (nom commençant par ll_test).
export MONGO_URL="${MONGO_URL:-mongodb://localhost:27017/ll_test_conformance}"

log "Starting the server on port $EXPRESS_PORT."
SERVICE_AWAIT_UPDATES=true node dist/conformanceServer.js &

log "Cloning the ADL conformance test suite."
# Version épinglée (master au 4 septembre 2025), la même que scripts/conformance-in-docker.sh.
ADL_COMMIT="${ADL_COMMIT:-5bc232d349c60faded8240da698f195106091638}"
git clone https://github.com/adlnet/lrs-conformance-test-suite ../conformance
cd ../conformance
git checkout -q "$ADL_COMMIT"

log "Installing dependencies for the ADL conformance test suite."
npm install --no-audit --no-fund

log "Running the ADL conformance test suite."
node bin/console_runner.js -x 1.0.3 -e "http://localhost:$EXPRESS_PORT/data/xAPI" -a -u "AAA" -p "BBB"
exitCode=$?

log "Stopping the server."
ps aux | grep [n]ode\ dist\/conformanceServer | awk '{print $2}' | xargs kill

cat /root/conformance/logs/*

log "Completed conformance tests."
exit $exitCode
