'use client';

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export function PasswordInput({ showLabel, hideLabel }: { showLabel: string; hideLabel: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="adm-pw">
      <input name="password" type={shown ? 'text' : 'password'} autoComplete="current-password" required />
      <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label={shown ? hideLabel : showLabel} title={shown ? hideLabel : showLabel}>
        {shown ? <EyeOff size={18} strokeWidth={1.8} aria-hidden /> : <Eye size={18} strokeWidth={1.8} aria-hidden />}
      </button>
    </span>
  );
}
