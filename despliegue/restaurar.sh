#!/bin/sh
# Restaura una copia en una instalación nueva, sin datos. Uso: ./restaurar.sh <carpeta de la copia>
set -eu
[ $# -eq 1 ] || { echo "Uso: ./restaurar.sh <carpeta de la copia>"; exit 2; }
copia=$(cd "$1" && pwd)
cd "$(dirname "$0")"
[ -e .env ] || { cp "$copia/env" .env; chmod 600 .env; }
docker compose up -d --wait bd
for b in identidad votacion; do
  [ "$(docker compose exec -T bd psql -U postgres -d "$b" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" = 0 ] ||
    { echo "La base $b ya tiene datos. No la toco."; exit 1; }
done
for b in identidad votacion; do docker compose exec -T bd pg_restore -U postgres --exit-on-error -d "$b" < "$copia/$b.dump"; done
docker compose run --rm -T --no-deps app sh -c 'umask 077; [ ! -e /datos/secretos.json ] && cat > /datos/secretos.json' < "$copia/secretos.json"
echo "Restaurado. Para revisar la copia sin publicarla: docker compose up -d --build app"
echo "Para reemplazar al servidor anterior, ya apagado: docker compose up -d --build"
