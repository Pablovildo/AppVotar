#!/bin/sh
# Solo la base de este servicio, con un usuario que no administra el motor.
set -eu
psql -v ON_ERROR_STOP=1 -U postgres <<SQL
CREATE USER $ROL PASSWORD '$CLAVE_SERVICIO';
CREATE DATABASE $ROL OWNER $ROL;
REVOKE CONNECT ON DATABASE $ROL FROM PUBLIC;
SQL
