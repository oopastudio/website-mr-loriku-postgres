import { redirect } from 'next/navigation';

// No customer sessions yet (TODO(backend)), so the account link always lands on the log in page.
export default function AccountPage() {
  redirect('/account/login');
}
