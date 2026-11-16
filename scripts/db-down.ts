// Rolled back the most recently applied migration on the PostgreSQL build (brief A1.6).
//
// The MySQL / MariaDB showcase build (m8) has no down migrations: its schema is generated in one go into
// lib/db/mysql-migrations, and MySQL DDL isn't transactional, so a half-applied down file can't be undone.
// To go back, restore a backup taken before the change: `npm run db:backup`, then
// `scripts/db-backup.sh restore <file>`.
console.error(
  'db:down is not used in the MySQL showcase build: there are no down migrations. ' +
    'Restore a backup instead (scripts/db-backup.sh restore <file>).',
);
process.exit(1);
