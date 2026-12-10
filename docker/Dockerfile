FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py telegram_bot.py backup.py ha_sensors.py index.html style.css holidays.js sw.js manifest.webmanifest ./
COPY vendor ./vendor
COPY icons ./icons
COPY js ./js

EXPOSE 8000

# Ein Worker mit mehreren Threads: reicht für eine Person und hält die Login-Sperre konsistent
CMD ["gunicorn", "-b", "0.0.0.0:8000", "-w", "1", "--threads", "4", "app:app"]
