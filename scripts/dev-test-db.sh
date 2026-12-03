#!/bin/bash
cd '/Users/nanditotulakvarela/Desktop/Work/Website & App Development/Mr. Loriku/Website' || exit 1
T=$(grep '^MYSQL_TEST_DATABASE_URL=' .env.local | cut -d= -f2-)
case "$T" in *mrloriku_showcase_test*) ;; *) echo 'test DB URL missing'; exit 1;; esac
export MYSQL_DATABASE_URL="$T" DATABASE_URL="$T" MIGRATION_DATABASE_URL="$T" STAGING_DATABASE_URL= STAGING_MIGRATION_DATABASE_URL= RESEND_API_KEY=
echo "Starting on port 3000 against the TEST database"
exec npx next dev --turbopack -p 3000
