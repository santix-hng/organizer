#!/bin/bash
# Baut die beiden Pakete nach dist/:
#   organizer-ha-addon-neu.zip  – Add-on zum manuellen Kopieren nach /addons (App als app.tar.gz, robust über Samba)
#   organizer-neu.zip           – Docker-Paket (z. B. Synology)
set -e
R=$(cd "$(dirname "$0")/.." && pwd); D=$R/dist; T=$(mktemp -d)
rm -rf "$D"; mkdir -p "$D"
find "$R/organizer/app" -name __pycache__ -prune -exec rm -rf {} +
APPFILES=$(cd "$R/organizer/app" && ls | grep -v '^README.md$')
# Home Assistant (lokales Add-on)
mkdir -p "$T/ha/organizer"
cp "$R/organizer/"{config.yaml,run.py,DOCS.md} "$T/ha/organizer/"
(cd "$R/organizer/app" && tar czf "$T/ha/organizer/app.tar.gz" $APPFILES)
cat > "$T/ha/organizer/Dockerfile" <<'DF'
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

# Die App liegt als ein Archiv vor (vermeidet Probleme beim Kopieren vieler Ordner über Samba)
ADD app.tar.gz /app/
COPY run.py /app/run.py
RUN pip install --no-cache-dir -r /app/requirements.txt

CMD ["python", "run.py"]
DF
cp "$R/docs/ANLEITUNG-HA-lokal.md" "$T/ha/ANLEITUNG.md"
(cd "$T/ha" && zip -qr "$D/organizer-ha-addon-neu.zip" organizer ANLEITUNG.md)
# Docker
mkdir -p "$T/docker/organizer-neu"
cp -r "$R/organizer/app/." "$T/docker/organizer-neu/"
cp "$R/docker/"{Dockerfile,docker-compose.yml} "$T/docker/organizer-neu/"
(cd "$T/docker" && zip -qr "$D/organizer-neu.zip" organizer-neu)
rm -rf "$T"
echo "Version $(sed -n 's/^version: "\(.*\)"/\1/p' "$R/organizer/config.yaml"):"; ls -la "$D"
