#!/bin/bash
# Alle Tests: Python (Server, Bot) und Browser.  tests/run_all.sh
S=$(cd "$(dirname "$0")" && pwd); APP=$S/../organizer/app; cd "$S"; mkdir -p out
for t in test_tg.py test_tg2.py test_tg3.py test_tg4.py test_api6.py test_api7.py test_api8.py test_api9.py test_api10.py; do
  timeout 600 python3 -B $t > out/$t.txt 2>&1; echo "$t: Exit $? $(grep -c 'FEHLER' out/$t.txt) Fehler"
done
for n in 2 3 4 5; do rm -f /tmp/org_api$n.db*
  (cd "$APP" && APP_PASSWORD=test DB_PATH=/tmp/org_api$n.db TG_THREADS=0 PYTHONPATH=. timeout 600 python3 -B "$S/test_api$n.py") > out/test_api$n.txt 2>&1
  echo "test_api$n.py: Exit $?"
done
for t in t3 t4 t5 t6 t8 t9 t10 t11 t12 t13 t14 t15 t16 t17 t18 t19 t21 t22 t23 t24; do ./run.sh $t.js | head -1; done
APP_USERNAME=Max ./run.sh t20.js | head -1
TG=1 ./run.sh t7.js | head -1
