#!/bin/sh
# Crea .env para uno de los dos servicios. Los dominios van en el mismo orden en los dos servidores.
# Uso: ./preparar.sh <identidad|votacion> <dominio de identidad> <dominio de votación>
set -eu
cd "$(dirname "$0")"
[ $# -eq 3 ] || { echo "Uso: ./preparar.sh <identidad|votacion> <dominio de identidad> <dominio de votación>"; exit 2; }
case "$1" in
  identidad) propio=$2 ;;
  votacion) propio=$3 ;;
  *) echo "El primer dato tiene que ser identidad o votacion."; exit 2 ;;
esac
# La sesión solo funciona entre subdominios del mismo dominio, como id.ejemplo.org y votar.ejemplo.org.
[ "$2" != "$3" ] && [ "${2#*.}" = "${3#*.}" ] && [ "${2#*.*.}" != "$2" ] ||
  { echo "Usá dos subdominios distintos del mismo dominio, por ejemplo id.ejemplo.org y votar.ejemplo.org."; exit 2; }
[ ! -e .env ] || { echo "Ya existe despliegue/.env. No lo reemplazo: tiene la clave de la base."; exit 1; }
azar() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
cat > .env <<FIN
ROL=$1
DOMINIO=$propio
DOMINIO_IDENTIDAD=$2
DOMINIO_VOTACION=$3
CLAVE_BD=$(azar)
CLAVE_SERVICIO=$(azar)
FIN
echo "Listo. Ahora: docker compose up -d --build"
