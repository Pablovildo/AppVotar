#!/bin/sh
# Restaura una copia en una instalación nueva, sin datos. Uso: ./restaurar.sh <carpeta de la copia>
set -eu
[ $# -eq 1 ] || { echo "Uso: ./restaurar.sh <carpeta de la copia>"; exit 2; }
copia=$(cd "$1" && pwd)
cd "$(dirname "$0")"
[ -e .env ] || { cp "$copia/env" .env; chmod 600 .env; }
rol=$(sed -n 's/^ROL=//p' .env)
[ "$rol" = "$(sed -n 's/^ROL=//p' "$copia/env")" ] || { echo "La copia es del otro servicio. No la uso."; exit 1; }
docker compose up -d --wait bd
[ "$(docker compose exec -T bd psql -U postgres -d "$rol" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" = 0 ] ||
  { echo "La base ya tiene datos. No la toco."; exit 1; }
docker compose exec -T bd pg_restore -U postgres --exit-on-error -d "$rol" < "$copia/base.dump"
docker compose run --rm -T --no-deps app sh -c '[ ! -e /datos/secretos.json ] && tar -C /datos -xf -' < "$copia/datos.tar"
echo "Restaurado el servicio de $rol. Para revisar la copia sin encender el servicio: docker compose run --rm --build app npm run -s ensayo -- estado"
echo "Para reemplazar al servidor anterior, ya apagado: docker compose up -d --build"
