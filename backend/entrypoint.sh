#!/bin/sh
set -e

if [ "${RUN_MIGRATIONS_ON_START:-true}" = "true" ]; then
  echo "Running database migrations"
  alembic upgrade head
fi

if [ "${RUN_SEED_ON_START:-true}" = "true" ]; then
  echo "Running seed"
  python -m app.seed.seed || echo "Seed failed, continuing so the API can report the problem"
fi

exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips="*"
