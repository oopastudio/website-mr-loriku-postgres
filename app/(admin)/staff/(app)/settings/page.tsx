import { redirect } from 'next/navigation';

// Settings opens on General; a saved-message link to the old single page keeps its message
export default async function SettingsHome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = new URLSearchParams(await searchParams).toString();
  redirect(`/staff/settings/general${q ? `?${q}` : ''}`);
}
