'use client';

import { useEffect, useId, useRef, useState } from 'react';

// "Leave your embroidery order?" (Han, 3 Dec 2026): asked before the customer loses what they've entered in the
// embroidery order flow or the product page's Customize studio.

export function LeaveConfirm({ open, title, text = 'What you’ve entered so far will be lost.', stayLabel = 'Keep editing', leaveLabel = 'Leave', onStay, onLeave }: {
  open: boolean; title: string; text?: string; stayLabel?: string; leaveLabel?: string; onStay: () => void; onLeave: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="ml-leave"
      aria-labelledby={id}
      // Stop here: inside the cart drawer or the studio, React would pass Esc and clicks on to that dialog too
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onStay();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onStay();
      }}
    >
      <h2 id={id} className="ml-leave__title">{title}</h2>
      <p className="ml-leave__text">{text}</p>
      <div className="ml-leave__actions">
        <button type="button" className="ml-leave__btn ml-leave__btn--stay" onClick={onStay} autoFocus>
          {stayLabel}
        </button>
        <button type="button" className="ml-leave__btn" onClick={onLeave}>
          {leaveLabel}
        </button>
      </div>
    </dialog>
  );
}

/**
 * While `dirty`, asks before the page is left: links (in-app and external), the browser back button, and
 * reloading or closing the tab (the browser's own prompt; its wording can't be changed).
 */
export function useLeaveGuard(dirty: boolean) {
  const [pending, setPending] = useState<null | (() => void)>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    // Links: capture phase, so this runs before Next's router and the drawers' own link handlers
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (!/^https?:$/.test(url.protocol)) return; // tel:, mailto:, whatsapp
      if (url.pathname === window.location.pathname && url.search === window.location.search) return; // same page / #anchor
      e.preventDefault();
      e.stopPropagation();
      setPending(() => () => window.location.assign(url.href));
    };
    // Back button: a guard entry in the history; going back from it asks first
    window.history.pushState(window.history.state, '', window.location.href);
    const onPop = () => {
      if (!dirtyRef.current) return;
      window.history.pushState(window.history.state, '', window.location.href);
      setPending(() => () => window.history.go(-2));
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPop);
    };
  }, [dirty]);

  return {
    asking: pending != null,
    stay: () => setPending(null),
    leave: () => {
      const go = pending;
      dirtyRef.current = false;
      setPending(null);
      go?.();
    },
  };
}
