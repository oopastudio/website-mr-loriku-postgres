'use client';
import { useEffect, useRef } from 'react';

/** The message itself: brought into view when it arrives, so a save at the foot of a long form still shows its result. */
export function FlashMessage({ tone, text }: { tone: 'ok' | 'bad'; text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' });
  }, [text]);
  return <p ref={ref} className={`adm-msg ${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>{text}</p>;
}
