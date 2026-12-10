#!/usr/bin/env bash
# Database backup and restore (brief rule A1.6: back up before every migration).
#
#   scripts/db-backup.sh backup  [staging]          -> backups/<database>-<UTC time>.dump
#   scripts/db-backup.sh restore <file> [staging]   -> replaces that database's contents with the dump
#   scripts/db-backup.sh list
#
# Reads MIGRATION_DATABASE_URL, else DATABASE_URL (with "staging": STAGING_MIGRATION_DATABASE_URL, else STAGING_DATABASE_URL)
# from the environment or .env.local.
# Dumps are PostgreSQL custom-format files (pg_dump -Fc); backups/ is git-ignored.
set -euo pipefail
cd "$(dirname "$0")/.."

# PostgreSQL tools: on PATH (the VPS) or Homebrew's keg-only install (local Mac)
for dir in "" /opt/homebrew/opt/postgresql@17/bin/ /usr/local/opt/postgresql@17/bin/; do
  if command -v "${dir}pg_dump" >/dev/null 2>&1; then PG="$dir"; break; fi
done
: "${PG?pg_dump not found: install PostgreSQL 17 client tools}"

env_value() { # env_value NAME: from the environment, else from .env.local
  local v="${!1:-}"
  if [[ -z "$v" && -f .env.local ]]; then v="$(grep -E "^$1=" .env.local | tail -1 | cut -d= -f2-)"; fi
  printf '%s' "$v"
}

# Backups run as the table owner when there is a separate migration login
url_for() {
  local u
  if [[ "${1:-}" == "staging" ]]; then
    u="$(env_value STAGING_MIGRATION_DATABASE_URL)"; [[ -n "$u" ]] || u="$(env_value STAGING_DATABASE_URL)"
  else
    u="$(env_value MIGRATION_DATABASE_URL)"; [[ -n "$u" ]] || u="$(env_value DATABASE_URL)"
  fi
  printf '%s' "$u"
}

mkdir -p backups
case "${1:-}" in
  backup)
    url="$(url_for "${2:-}")"; [[ -n "$url" ]] || { echo "No database URL set" >&2; exit 1; }
    db="${url##*/}"; db="${db%%\?*}"
    file="backups/${db}-$(date -u +%Y%m%dT%H%M%SZ).dump"
    "${PG}pg_dump" --format=custom --no-owner --file="$file" "$url"
    echo "Backed up $db to $file ($(du -h "$file" | cut -f1))"
    ;;
  restore)
    file="${2:-}"; [[ -f "$file" ]] || { echo "Usage: $0 restore <file> [staging]" >&2; exit 1; }
    url="$(url_for "${3:-}")"; [[ -n "$url" ]] || { echo "No database URL set" >&2; exit 1; }
    db="${url##*/}"; db="${db%%\?*}"
    read -r -p "Replace the contents of database '$db' with $file? Type the database name to confirm: " answer
    [[ "$answer" == "$db" ]] || { echo "Cancelled"; exit 1; }
    "${PG}pg_restore" --clean --if-exists --no-owner --dbname="$url" "$file"
    echo "Restored $file into $db"
    ;;
  list)
    ls -lh backups/ 2>/dev/null || true
    ;;
  *)
    sed -n '2,10p' "$0"; exit 1
    ;;
esac
