// Runs once when the Next.js server starts. The import sits inside the runtime check (Next's documented
// pattern) so webpack drops it from the edge build; an early return isn't enough and pulls the Postgres
// driver into the edge bundle ("Can't resolve 'stream'").
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { loadCatalog } = await import('./instrumentation-node');
    await loadCatalog();
  }
}
