#!/bin/sh
# Una base y un usuario por servicio. Ninguno puede entrar a la base del otro.
set -eu
for s in identidad votacion; do
  [ "$s" = identidad ] && clave=$CLAVE_IDENTIDAD || clave=$CLAVE_VOTACION
  psql -v ON_ERROR_STOP=1 -U postgres <<SQL
CREATE USER $s PASSWORD '$clave';
CREATE DATABASE $s OWNER $s;
REVOKE CONNECT ON DATABASE $s FROM PUBLIC;
SQL
done
