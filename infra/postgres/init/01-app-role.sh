#!/bin/sh
# Dev/test only. Production provisions roles/passwords via IaC + secrets manager.
#
# Mirrors managed Postgres (RDS, Cloud SQL): the bootstrap superuser is used only here. The schema OWNER that
# runs migrations is a normal role (NOSUPERUSER, NOBYPASSRLS), so row-level security applies to it exactly as it
# would in production. The runtime role is unprivileged and owns nothing.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_password="$OWNER_DB_PASSWORD" -v app_password="$APP_DB_PASSWORD" -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE visapath_owner LOGIN PASSWORD :'owner_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE visapath_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER DATABASE :"db" OWNER TO visapath_owner;
ALTER SCHEMA public OWNER TO visapath_owner;
SQL
