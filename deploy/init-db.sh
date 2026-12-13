#!/usr/bin/env bash
set -euo pipefail

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv app_password DB_PASSWORD
\getenv pii_password PII_DB_PASSWORD
CREATE ROLE sport_app LOGIN PASSWORD :'app_password';
CREATE ROLE sport_pii LOGIN PASSWORD :'pii_password';
CREATE DATABASE sport_main OWNER sport_app;
CREATE DATABASE sport_pii OWNER sport_pii;
REVOKE ALL ON DATABASE sport_main FROM PUBLIC;
REVOKE ALL ON DATABASE sport_pii FROM PUBLIC;
SQL
