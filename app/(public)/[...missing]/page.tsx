import { notFound } from 'next/navigation';

// Any URL no other route matches: render the public 404 page inside the public layout. (With separate
// root layouts for the public site and the back office there is no shared app/not-found.tsx.)
export default function Missing() {
  notFound();
}
