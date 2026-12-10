#!/bin/bash
# Einen Browser-Test laufen lassen:  tests/run.sh t23.js [ausgabe.txt]
#   APP=<ordner>   anderer App-Ordner (z. B. ein entpacktes Paket), Standard: organizer/app
#   TG=1           mit falschem Telegram-Server (für t7.js)
#   TEST_NOW=real  echte Uhrzeit statt der festen Testuhr (Mi, 18.11.2026, 8:07)
# Braucht Node mit Playwright/Chromium; Pfad zu Playwright über PW (Standard /opt/npm-tools/node_modules/playwright).
S=$(cd "$(dirname "$0")" && pwd); APP=${APP:-$S/../organizer/app}
TN=${TEST_NOW:-2026-11-18T08:07:00}; [ "$TN" = real ] && TN=""
export TEST_NOW="$TN" TEST_NOW_JS="${TN:+$TN+01:00}"
OUT=${2:-$S/out/${1%.js}.txt}; mkdir -p "$S/out" "$S/shots"
pkill -f "port=8766" 2>/dev/null; pkill -f tgfake.py 2>/dev/null; sleep 1
rm -rf "$S/work"; mkdir -p "$S/work"
EXTRA=""
if [ -n "$TG" ]; then (cd "$S" && nohup python3 tgfake.py >/dev/null 2>&1 &); EXTRA="TELEGRAM_API_BASE=http://127.0.0.1:9911 TG_POLL=1 TG_TICK=1"; fi
(cd "$APP" && env APP_PASSWORD=test DB_PATH="$S/work/t.db" $EXTRA nohup python3 -B -c "from app import app; app.run(port=8766)" >"$S/work/server.log" 2>&1 &)
sleep 2
(cd "$S" && timeout 600 node --require "$S/fixclock.js" "$1" "$S/shots" > "$OUT" 2>&1)
pkill -f "port=8766" 2>/dev/null; pkill -f tgfake.py 2>/dev/null
echo "$1: $(grep -c '^  ok' "$OUT") ok, $(grep -c 'FEHLER\|Testabbruch' "$OUT") Fehler"
grep -v "^  ok" "$OUT" | grep -A12 "FEHLER\|Testabbruch" | head -${3:-20}
