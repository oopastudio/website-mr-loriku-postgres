import { staffTr } from '@/lib/i18n/server';

export async function NotAllowed() {
  const tr = await staffTr();
  return (
    <>
      <h1>{tr('Not available')}</h1>
      <p className="adm-msg bad">{tr('Your role doesn’t include this page. Ask the Owner if you need it.')}</p>
    </>
  );
}
