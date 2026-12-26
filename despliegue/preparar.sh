#!/bin/sh
# Crea .env con el dominio y claves al azar. Uso: ./preparar.sh ensayo.ejemplo.org
set -eu
cd "$(dirname "$0")"
[ $# -eq 1 ] || { echo "Uso: ./preparar.sh <dominio>"; exit 2; }
[ ! -e .env ] || { echo "Ya existe despliegue/.env. No lo reemplazo: tiene las claves de la base."; exit 1; }
azar() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
cat > .env <<FIN
DOMINIO=$1
CLAVE_BD=$(azar)
CLAVE_IDENTIDAD=$(azar)
CLAVE_VOTACION=$(azar)
FIN
echo "Listo. Ahora: docker compose up -d --build"
