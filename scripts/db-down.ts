// Rolls back the most recent migration (brief A1.6).
//
// The PostgreSQL build has one generated migration set in lib/db/migrations (drizzle-kit generate) and no
// down files. Each migration runs in a transaction, so a failed one leaves nothing half-applied. To go back
// after a migration that did apply, restore the backup taken before it: `npm run db:backup` before migrating,
// then `scripts/db-backup.sh restore <file>`.
console.error(
  'db:down has no down migrations to run. Restore the backup taken before the change instead (scripts/db-backup.sh restore <file>).',
);
process.exit(1);
