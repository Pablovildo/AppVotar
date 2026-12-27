#!/bin/sh
# Guarda las dos bases y las claves del servidor en una carpeta. Uso: ./copiar.sh <carpeta nueva>
set -eu
[ $# -eq 1 ] || { echo "Uso: ./copiar.sh <carpeta nueva>"; exit 2; }
umask 077
mkdir "$1"
destino=$(cd "$1" && pwd)
cd "$(dirname "$0")"
# Primero votación: si alguien entra y vota en el medio, la copia no puede quedar con un voto sin cuenta.
for b in votacion identidad; do docker compose exec -T bd pg_dump -U postgres -Fc "$b" > "$destino/$b.dump"; done
docker compose exec -T app cat /datos/secretos.json > "$destino/secretos.json"
cp .env "$destino/env"
echo "Copia guardada en $destino. Contiene claves: guardala fuera del servidor y no la compartas."
