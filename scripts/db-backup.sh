#!/usr/bin/env bash
# Database backup and restore (brief rule A1.6: back up before every migration). MySQL / MariaDB showcase build.
#
#   scripts/db-backup.sh backup  [staging]          -> backups/<database>-<UTC time>.sql.gz
#   scripts/db-backup.sh restore <file> [staging]   -> replaces that database's contents with the dump
#   scripts/db-backup.sh list
#
# Reads MYSQL_DATABASE_URL, else DATABASE_URL (with "staging": STAGING_MYSQL_DATABASE_URL, else STAGING_DATABASE_URL)
# from the environment or .env.local. Dumps are gzipped mysqldump SQL files; backups/ is git-ignored.
set -euo pipefail
cd "$(dirname "$0")/.."

# MySQL / MariaDB client tools: on PATH, or Homebrew's install (local Mac)
for dir in "" /opt/homebrew/bin/ /usr/local/bin/ /opt/homebrew/opt/mysql-client/bin/ /opt/homebrew/opt/mariadb/bin/; do
  if command -v "${dir}mysqldump" >/dev/null 2>&1; then MY="$dir"; break; fi
done
: "${MY?mysqldump not found: install the MySQL or MariaDB client tools}"

env_value() { # env_value NAME: from the environment, else from .env.local
  local v="${!1:-}"
  if [[ -z "$v" && -f .env.local ]]; then v="$(grep -E "^$1=" .env.local | tail -1 | cut -d= -f2-)"; fi
  printf '%s' "$v"
}

url_for() {
  local u
  if [[ "${1:-}" == "staging" ]]; then
    u="$(env_value STAGING_MYSQL_DATABASE_URL)"; [[ -n "$u" ]] || u="$(env_value STAGING_DATABASE_URL)"
  else
    u="$(env_value MYSQL_DATABASE_URL)"; [[ -n "$u" ]] || u="$(env_value DATABASE_URL)"
  fi
  printf '%s' "$u"
}

urldecode() { local s="${1//+/ }"; printf '%b' "${s//%/\\x}"; }

# Splits mysql://user:password@host:port/database into the variables below
parse_url() {
  local url="$1" rest auth hostport
  [[ "$url" =~ ^(mysql|mariadb):// ]] || { echo "Not a mysql:// URL" >&2; exit 1; }
  rest="${url#*://}"; rest="${rest%%\?*}"
  auth="${rest%@*}"; [[ "$auth" == "$rest" ]] && auth=""
  hostport="${rest##*@}"; hostport="${hostport%%/*}"
  DB="${rest##*/}"
  DB_USER="$(urldecode "${auth%%:*}")"
  DB_PASS=""; [[ "$auth" == *:* ]] && DB_PASS="$(urldecode "${auth#*:}")"
  DB_HOST="${hostport%%:*}"
  DB_PORT="3306"; [[ "$hostport" == *:* ]] && DB_PORT="${hostport##*:}"
  # The password goes to the client in a temporary options file, not on the command line
  OPTS="$(mktemp)"; trap 'rm -f "$OPTS"' EXIT
  printf '[client]\nuser=%s\npassword="%s"\nhost=%s\nport=%s\n' "$DB_USER" "${DB_PASS//\"/\\\"}" "$DB_HOST" "$DB_PORT" > "$OPTS"
}

mkdir -p backups
case "${1:-}" in
  backup)
    url="$(url_for "${2:-}")"; [[ -n "$url" ]] || { echo "No database URL set" >&2; exit 1; }
    parse_url "$url"
    file="backups/${DB}-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
    "${MY}mysqldump" --defaults-extra-file="$OPTS" --single-transaction --routines --triggers --no-tablespaces --default-character-set=utf8mb4 "$DB" | gzip > "$file"
    echo "Backed up $DB to $file ($(du -h "$file" | cut -f1))"
    ;;
  restore)
    file="${2:-}"; [[ -f "$file" ]] || { echo "Usage: $0 restore <file> [staging]" >&2; exit 1; }
    url="$(url_for "${3:-}")"; [[ -n "$url" ]] || { echo "No database URL set" >&2; exit 1; }
    parse_url "$url"
    read -r -p "Replace the contents of database '$DB' with $file? Type the database name to confirm: " answer
    [[ "$answer" == "$DB" ]] || { echo "Cancelled"; exit 1; }
    # mysqldump writes DROP TABLE IF EXISTS before each table, so loading the dump replaces the tables it holds
    if [[ "$file" == *.gz ]]; then gunzip -c "$file"; else cat "$file"; fi | "${MY}mysql" --defaults-extra-file="$OPTS" --default-character-set=utf8mb4 "$DB"
    echo "Restored $file into $DB"
    ;;
  list)
    ls -lh backups/ 2>/dev/null || true
    ;;
  *)
    sed -n '2,9p' "$0"; exit 1
    ;;
esac
