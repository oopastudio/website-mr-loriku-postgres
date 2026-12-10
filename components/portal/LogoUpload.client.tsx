'use client';

import { useRef, useState, type FormEvent } from 'react';

// (Han, 4 Dec 2026) Saving a logo on an account: the file goes to the embroidery logo upload (PNG only, up to
// 15 MB, checked by its bytes), then the form's action saves it on the account with its name. Used on the
// customer's account page and, with an owner field and "already set up", by staff.

type Props = {
  action: (f: FormData) => Promise<void>;
  submit: string;
  ownerField?: boolean; // staff: the customer's email or code
  setUpField?: boolean; // staff: the logo is already digitised
  admin?: boolean; // back-office styles
};

export function LogoUpload({ action, submit, ownerField, setUpField, admin }: Props) {
  const field = admin ? undefined : 'ml-co__field';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const file = fileRef.current?.files?.[0];
    if (ownerField && !String(fd.get('owner') ?? '').trim()) return setError('Enter the customer’s email or code.');
    if (!String(fd.get('name') ?? '').trim()) return setError('Give the logo a name, like “Company logo”.');
    if (!file) return setError('Choose the logo file.');
    setBusy(true);
    setError('');
    try {
      const up = new FormData();
      up.set('logo', file);
      const r = await fetch('/api/embroidery/upload', { method: 'POST', body: up });
      const d = await r.json().catch(() => ({}));
      if (!d.ok) { setError(d.error ?? 'The upload didn’t work. Try again.'); return; }
      fd.delete('file');
      fd.set('path', d.url);
      await action(fd);
    } catch (err) {
      // A redirect from the action is how it finishes
      if (err && typeof err === 'object' && 'digest' in err && String((err as { digest?: string }).digest).startsWith('NEXT_REDIRECT')) throw err;
      setError('The upload didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={admin ? 'adm-form ml-logo-up' : 'ml-portal__form ml-co ml-logo-up'} style={admin ? { marginTop: 16 } : undefined} onSubmit={onSubmit} noValidate>
      {ownerField && <label className={field}>Customer email or code<input name="owner" autoComplete="off" maxLength={200} placeholder="C-000123 or name@company.tl" /></label>}
      <label className={field}>Logo name<input name="name" maxLength={80} autoComplete="off" placeholder="Company logo" /></label>
      <div className="ml-logo-up__file">
        <label className={field}>Logo file (PNG, up to 15 MB)
          <input ref={fileRef} name="file" type="file" accept="image/png,.png" hidden={!!preview} onChange={(e) => { const f = e.target.files?.[0]; setPreview(f ? URL.createObjectURL(f) : null); setFileName(f?.name ?? ''); }} />
        </label>
        {preview && (
          <div className="ml-logo-up__preview">
            <img src={preview} alt="Chosen logo" width={96} height={96} />
            <button type="button" className="ml-logo-up__clear" aria-label="Remove this file" onClick={() => { if (fileRef.current) fileRef.current.value = ''; setPreview(null); setFileName(''); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
            {fileName && <p className="ml-logo-up__name" title={fileName}>{fileName}</p>}
          </div>
        )}
      </div>
      {setUpField && <label className={admin ? 'adm-check' : 'ml-acct__check'}><input type="checkbox" name="setUp" value="yes" defaultChecked /><span>Already set up (digitised), so orders pay no setup fee</span></label>}
      {error && <p className={admin ? 'adm-msg bad' : 'ml-portal__msg ml-portal__msg--bad'} role="alert">{error}</p>}
      <button className={admin ? 'adm-btn' : 'ml-portal__btn ml-portal__btn--dark'} disabled={busy}>{busy ? 'Saving…' : submit}</button>
    </form>
  );
}
