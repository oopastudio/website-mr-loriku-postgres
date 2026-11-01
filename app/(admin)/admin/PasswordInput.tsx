'use client';

import { useState } from 'react';

export function PasswordInput({ showLabel, hideLabel }: { showLabel: string; hideLabel: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="adm-pw">
      <input name="password" type={shown ? 'text' : 'password'} autoComplete="current-password" required />
      <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown}>
        {shown ? hideLabel : showLabel}
      </button>
    </span>
  );
}
