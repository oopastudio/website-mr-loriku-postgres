#!/bin/bash
cd '/Users/nanditotulakvarela/Desktop/Work/Website & App Development/Mr. Loriku/Website' || exit 1
T=$(grep '^TEST_DATABASE_URL=' .env.local | cut -d= -f2-)
case "$T" in *_test*) ;; *) echo 'TEST_DATABASE_URL missing in .env.local'; exit 1;; esac
export DATABASE_URL="$T" MIGRATION_DATABASE_URL="$T" STAGING_DATABASE_URL= STAGING_MIGRATION_DATABASE_URL= RESEND_API_KEY=
echo "Starting on port 3000 against the TEST database"
exec npx next dev --turbopack -p 3000
