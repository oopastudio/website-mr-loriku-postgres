'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BarChart3, Bell, Boxes, ChevronDown, ChevronsUpDown, Landmark, Lock, CircleCheckBig, Receipt, Wallet, ClipboardCheck, ExternalLink, FolderTree, History, Package, LayoutDashboard, LogOut, Menu, MonitorSmartphone,
  PanelLeft, ScrollText, Settings, ShieldCheck, Users, X, Truck, FileText, Undo2, ArrowLeftRight, RefreshCw, Building2, Coins, FileDown, ShoppingCart, FileSignature, PackageCheck, RotateCcw, Scissors, BadgePercent, Gavel, Ship, CalendarClock, TrendingUp, RefreshCcwDot, ChartLine, UserRound, type LucideIcon,
  Mail,
} from 'lucide-react';

// The back-office frame: sidebar (collapsible on desktop, a drawer on phones) and the content panel.
// The server decides which items this role may see; this component only lays them out.

export const ICONS = { dashboard: LayoutDashboard, staff: Users, roles: ShieldCheck, devices: MonitorSmartphone, settings: Settings, audit: ScrollText, products: Package, categories: FolderTree, stock: Boxes, counts: ClipboardCheck, ledger: History, approvals: CircleCheckBig, notifications: Bell, orders: Receipt, cash: Wallet, reports: BarChart3, bank: Landmark, periods: Lock, suppliers: Truck, purchaseOrders: ShoppingCart, bills: FileText, returns: Undo2, transfers: ArrowLeftRight, replenishment: RefreshCw, accounts: Building2, rates: Coins, export: FileDown, quotes: FileSignature, dockets: PackageCheck, customerReturns: RotateCcw, customisation: Scissors, promotions: BadgePercent, tenders: Gavel, shipments: Ship, fulfilment: CalendarClock, reorder: TrendingUp, accounting: RefreshCcwDot, insights: ChartLine, customers: UserRound, mail: Mail } satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;
export type NavItem = { href: string; label: string; icon: IconName; badge?: number };
/** A top-level menu link (the section's first page) and the section's other pages, shown under it while you are in the section. */
export type NavSection = NavItem & { items: NavItem[] };

type Props = {
  sections: NavSection[];
  bottom: NavItem[];
  path: string;
  initialCollapsed: boolean;
  user: { name: string; initials: string; role: string; unread: number };
  // newCount and unreadCount keep a {n} for the number
  labels: { notifications: string; website: string; signOut: string; language: string; menu: string; collapse: string; close: string; nav: string; home: string; newCount: string; unreadCount: string; skip: string; signOutTitle: string; signOutBody: string; cancel: string };
  signOut: (f: FormData) => void;
  children: React.ReactNode;
};

// The most specific menu item wins: /admin/inventory/counts/4 lights up "Stock counts", not "Stock".
const isCurrent = (href: string, path: string, all: string[]) => {
  const match = (h: string) => (h === '/staff' ? path === '/staff' : path === h || path.startsWith(`${h}/`));
  return match(href) && !all.some((h) => h !== href && h.startsWith(`${href}/`) && match(h));
};

export function Shell({ sections, bottom, path, initialCollapsed, user, labels, signOut, children }: Props) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [open, setOpen] = useState(false); // phone drawer
  const signOutDlg = useRef<HTMLDialogElement>(null);

  const [menu, setMenu] = useState<{ left: number; bottom: number; width: number; keys: boolean } | null>(null); // account menu
  const userBtn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setOpen(false); setMenu(null); }, [path]);
  useEffect(() => { if (!open) setMenu(null); }, [open]); // closing the phone drawer closes the menu too

  // The account menu: opens above the user row (to its right when the sidebar is icons only), closes on a click
  // outside, Escape, or resizing. Fixed position so the sidebar's overflow can't clip it.
  const openMenu = (keys: boolean) => {
    const r = userBtn.current!.getBoundingClientRect();
    const side = collapsed && window.innerWidth > 900;
    setMenu(side ? { left: r.right + 12, bottom: window.innerHeight - r.bottom, width: 240, keys } : { left: r.left, bottom: window.innerHeight - r.top + 8, width: Math.max(r.width, 240), keys });
  };
  useEffect(() => {
    if (!menu) return;
    if (menu.keys) menuRef.current?.querySelector<HTMLElement>('a, button')?.focus(); // opened from the keyboard
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node) && !userBtn.current?.contains(e.target as Node)) {
        setMenu(null);
        if (e instanceof KeyboardEvent) userBtn.current?.focus();
      }
    };
    const shut = () => setMenu(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('resize', shut);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); window.removeEventListener('resize', shut); };
  }, [menu]);

  const toggle = () => {
    setCollapsed((c) => {
      document.cookie = `adm-collapsed=${c ? '0' : '1'}; path=/admin; max-age=31536000; samesite=lax`;
      return !c;
    });
  };

  const allHrefs = [...sections.flatMap((g) => [g, ...g.items]), ...bottom].map((n) => n.href);
  const link = (n: NavItem, inMenu = false, sub?: 'open' | 'shut') => {
    const Icon = ICONS[n.icon];
    return (
      <a key={n.href} href={n.href} className="adm-nav-link" aria-current={isCurrent(n.href, path, allHrefs) ? 'page' : undefined} title={collapsed && !inMenu ? n.label : undefined}>
        <Icon size={20} strokeWidth={2} aria-hidden />
        <span>{n.label}</span>
        {!!n.badge && <b className="adm-badge" aria-label={labels.newCount.replace('{n}', String(n.badge))}>{n.badge > 99 ? '99+' : n.badge}</b>}
        {sub && <ChevronDown className={`adm-nav-chev${sub === 'open' ? ' is-open' : ''}`} size={16} strokeWidth={2} aria-hidden />}
      </a>
    );
  };

  return (
    <div className={`adm-shell${collapsed ? ' is-collapsed' : ''}${open ? ' is-open' : ''}`}>
      <a className="adm-skip" href="#adm-main">{labels.skip}</a>
      <header className="adm-topbar">
        <button className="adm-icon-btn" onClick={() => setOpen(true)} aria-label={labels.menu}><Menu size={24} /></button>
        <img src="/assets/ml-logo-footer-wide.png" alt="Mr. Loriku" width={1200} height={305} />
      </header>
      <div className="adm-scrim" onClick={() => setOpen(false)} aria-hidden />

      <aside className="adm-side">
        <div className="adm-side-head">
          <a href="/staff" className="adm-logo" aria-label={labels.home}>
            <img className="adm-logo-wide" src="/assets/ml-logo-footer-wide.png" alt="" width={1200} height={305} />
            <img className="adm-logo-mark" src="/shop-images/2025.10.23_Mr._Loriko_Official_logo_redesign_files_LF_v1.png" alt="" width={1000} height={879} />
          </a>
          <button className="adm-icon-btn adm-collapse" onClick={toggle} aria-label={labels.collapse} aria-pressed={collapsed}><PanelLeft size={20} strokeWidth={2} /></button>
          <button className="adm-icon-btn adm-close" onClick={() => setOpen(false)} aria-label={labels.close}><X size={20} /></button>
        </div>

        <nav className="adm-nav" aria-label={labels.nav}>
          {sections.map((g) => {
            const inSection = [g, ...g.items].some((n) => isCurrent(n.href, path, allHrefs));
            return (
              <div key={g.href} className={`adm-nav-sec${inSection ? ' is-in' : ''}`}>
                {link(g, false, g.items.length > 0 ? (inSection ? 'open' : 'shut') : undefined)}
                {/* Shopify-style: the section's other pages show under it only while you are in the section */}
                {inSection && g.items.length > 0 && <div className="adm-nav-sub">{g.items.map((n) => link(n))}</div>}
              </div>
            );
          })}
        </nav>

        <div className="adm-side-foot">
          <div className="adm-user">
            <button ref={userBtn} type="button" className={`adm-user-btn${bottom.some((n) => isCurrent(n.href, path, allHrefs)) ? ' is-current' : ''}`} onClick={(e) => (menu ? setMenu(null) : openMenu(e.detail === 0))}
              aria-haspopup="true" aria-expanded={!!menu} aria-controls="adm-account-menu" title={collapsed ? `${user.name} · ${user.role}` : undefined}>
              <span className="adm-avatar" aria-hidden>{user.initials}</span>
              <span className="adm-user-text">
                <b>{user.name}</b>
                <small>{user.role}</small>
              </span>
              <ChevronsUpDown className="adm-user-chev" size={16} strokeWidth={2} aria-hidden />
            </button>
            {/* Collapsed: the bell stacks above the avatar */}
            <a className="adm-icon-btn adm-bell" href="/staff/notifications" aria-current={path.startsWith('/staff/notifications') ? 'page' : undefined} title={labels.notifications} aria-label={`${labels.notifications}${user.unread ? `, ${labels.unreadCount.replace('{n}', String(user.unread))}` : ''}`}>
              <Bell size={20} strokeWidth={2} aria-hidden />
              {user.unread > 0 && <b className="adm-bell-badge">{user.unread > 9 ? '9+' : user.unread}</b>}
            </a>
          </div>
          {menu && (
            <div ref={menuRef} id="adm-account-menu" className="adm-menu" style={{ left: menu.left, bottom: menu.bottom, width: menu.width }}>
              {bottom.map((n) => link(n, true))}
              <a href="/" target="_blank" rel="noopener" className="adm-nav-link">
                <ExternalLink size={20} strokeWidth={2} aria-hidden />
                <span>{labels.website}</span>
              </a>
              <hr />
              <button type="button" className="adm-nav-link" onClick={() => { setMenu(null); signOutDlg.current?.showModal(); }}>
                <LogOut size={20} strokeWidth={2} aria-hidden />
                <span>{labels.signOut}</span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Sign out asks first (Han, 9 Dec 2026) */}
      <dialog ref={signOutDlg} className="adm-dialog adm-confirm" aria-labelledby="adm-signout-title" onClose={() => userBtn.current?.focus()}>
        <header>
          <h2 id="adm-signout-title">{labels.signOutTitle}</h2>
          <button type="button" className="adm-dialog-x" onClick={() => signOutDlg.current?.close()} aria-label={labels.close}><X size={20} strokeWidth={2} aria-hidden /></button>
        </header>
        <div className="adm-confirm-body"><p>{labels.signOutBody}</p></div>
        <form action={signOut}>
          <footer>
            <button type="button" className="adm-btn ghost" onClick={() => signOutDlg.current?.close()} autoFocus>{labels.cancel}</button>
            <button type="submit" className="adm-btn">{labels.signOut}</button>
          </footer>
        </form>
      </dialog>

      <main className="adm-main" id="adm-main" tabIndex={-1}>
        <div className="adm-panel">{children}</div>
      </main>
    </div>
  );
}
