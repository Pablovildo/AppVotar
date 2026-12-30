#!/bin/sh
# Guarda la base y las claves de este servicio en una carpeta. Uso: ./copiar.sh <carpeta nueva>
set -eu
[ $# -eq 1 ] || { echo "Uso: ./copiar.sh <carpeta nueva>"; exit 2; }
if grep -qx "ROL=pagina" "$(dirname "$0")/.env"; then echo "La página no guarda datos: no hace falta copiarla. Se vuelve a instalar desde el proyecto."; exit 0; fi
umask 077
mkdir "$1"
destino=$(cd "$1" && pwd)
cd "$(dirname "$0")"
rol=$(sed -n 's/^ROL=//p' .env)
# La copia guarda las filas en su orden interno: primero se borra el orden de llegada.
docker compose exec -T app npm run -s ensayo -- mezclar
docker compose exec -T bd pg_dump -U postgres -Fc "$rol" > "$destino/base.dump"
# Las claves propias y la del otro servicio, que no se vuelve a pedir.
docker compose exec -T app tar -C /datos -cf - . > "$destino/datos.tar"
cp .env "$destino/env"
echo "Copia de $rol guardada en $destino. Contiene claves: guardala fuera del servidor y no la compartas, tampoco con quien opera el otro servicio."
