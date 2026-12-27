#!/bin/sh
# Crea .env para uno de los tres servidores. Los dominios van siempre en el mismo orden.
# Uso: ./preparar.sh <identidad|votacion|pagina> <dominio de identidad> <dominio de votación> <dominio de la página>
set -eu
cd "$(dirname "$0")"
[ $# -eq 4 ] || { echo "Uso: ./preparar.sh <identidad|votacion|pagina> <dominio de identidad> <dominio de votación> <dominio de la página>"; exit 2; }
case "$1" in
  identidad) propio=$2 ;;
  votacion) propio=$3 ;;
  pagina) propio=$4 ;;
  *) echo "El primer dato tiene que ser identidad, votacion o pagina."; exit 2 ;;
esac
# La sesión solo funciona entre subdominios del mismo dominio, como id.ejemplo.org y votar.ejemplo.org.
[ "$2" != "$3" ] && [ "$2" != "$4" ] && [ "$3" != "$4" ] && [ "${2#*.}" = "${3#*.}" ] && [ "${2#*.}" = "${4#*.}" ] && [ "${2#*.*.}" != "$2" ] ||
  { echo "Usá tres subdominios distintos del mismo dominio, por ejemplo id.ejemplo.org, votos.ejemplo.org y votar.ejemplo.org."; exit 2; }
[ ! -e .env ] || { echo "Ya existe despliegue/.env. No lo reemplazo: tiene la clave de la base."; exit 1; }
azar() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
cat > .env <<FIN
ROL=$1
DOMINIO=$propio
DOMINIO_IDENTIDAD=$2
DOMINIO_VOTACION=$3
DOMINIO_PAGINA=$4
FIN
if [ "$1" = pagina ]; then echo "COMPOSE_FILE=pagina.yaml" >> .env
else printf 'CLAVE_BD=%s\nCLAVE_SERVICIO=%s\n' "$(azar)" "$(azar)" >> .env; fi
echo "Listo. Ahora: docker compose up -d --build"
