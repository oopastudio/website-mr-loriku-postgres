'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BarChart3, Bell, Boxes, ChevronsUpDown, Landmark, Lock, ChevronDown, CircleCheckBig, Receipt, Wallet, ClipboardCheck, ExternalLink, FolderTree, History, Languages, Package, LayoutDashboard, LogOut, Menu, MonitorSmartphone,
  PanelLeft, ScrollText, Settings, ShieldCheck, Users, X, Truck, FileText, Undo2, ArrowLeftRight, RefreshCw, Building2, Coins, FileDown, ShoppingCart, FileSignature, PackageCheck, RotateCcw, Scissors, BadgePercent, Gavel, Ship, School, CalendarClock, TrendingUp, RefreshCcwDot, ChartLine, type LucideIcon,
} from 'lucide-react';

// The back-office frame: sidebar (collapsible on desktop, a drawer on phones) and the content panel.
// The server decides which items this role may see; this component only lays them out.

export const ICONS = { dashboard: LayoutDashboard, staff: Users, roles: ShieldCheck, devices: MonitorSmartphone, settings: Settings, audit: ScrollText, products: Package, categories: FolderTree, stock: Boxes, counts: ClipboardCheck, ledger: History, approvals: CircleCheckBig, notifications: Bell, orders: Receipt, cash: Wallet, reports: BarChart3, bank: Landmark, periods: Lock, suppliers: Truck, purchaseOrders: ShoppingCart, bills: FileText, returns: Undo2, transfers: ArrowLeftRight, replenishment: RefreshCw, accounts: Building2, rates: Coins, export: FileDown, quotes: FileSignature, dockets: PackageCheck, customerReturns: RotateCcw, customisation: Scissors, promotions: BadgePercent, tenders: Gavel, shipments: Ship, schools: School, fulfilment: CalendarClock, reorder: TrendingUp, accounting: RefreshCcwDot, insights: ChartLine } satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;
export type NavItem = { href: string; label: string; icon: IconName; badge?: number };
export type NavGroup = { label: string | null; items: NavItem[] };

type Props = {
  groups: NavGroup[];
  bottom: NavItem[];
  path: string;
  initialCollapsed: boolean;
  user: { name: string; initials: string; role: string; unread: number };
  // newCount and unreadCount keep a {n} for the number
  labels: { notifications: string; website: string; signOut: string; language: string; menu: string; collapse: string; close: string; nav: string; home: string; newCount: string; unreadCount: string; skip: string };
  nextLang: string;
  signOut: (f: FormData) => void;
  switchLanguage: (f: FormData) => void;
  children: React.ReactNode;
};

// The most specific menu item wins: /admin/inventory/counts/4 lights up "Stock counts", not "Stock".
const isCurrent = (href: string, path: string, all: string[]) => {
  const match = (h: string) => (h === '/admin' ? path === '/admin' : path === h || path.startsWith(`${h}/`));
  return match(href) && !all.some((h) => h !== href && h.startsWith(`${href}/`) && match(h));
};

export function Shell({ groups, bottom, path, initialCollapsed, user, labels, nextLang, signOut, switchLanguage, children }: Props) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [open, setOpen] = useState(false); // phone drawer
  const [closedGroups, setClosedGroups] = useState<string[]>([]); // groups folded in the full sidebar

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

  const allHrefs = [...groups.flatMap((g) => g.items), ...bottom].map((n) => n.href);
  const link = (n: NavItem, inMenu = false) => {
    const Icon = ICONS[n.icon];
    return (
      <a key={n.href} href={n.href} className="adm-nav-link" aria-current={isCurrent(n.href, path, allHrefs) ? 'page' : undefined} title={collapsed && !inMenu ? n.label : undefined}>
        <Icon size={20} strokeWidth={2} aria-hidden />
        <span>{n.label}</span>
        {!!n.badge && <b className="adm-badge" aria-label={labels.newCount.replace('{n}', String(n.badge))}>{n.badge > 99 ? '99+' : n.badge}</b>}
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
          <a href="/admin" className="adm-logo" aria-label={labels.home}>
            <img className="adm-logo-wide" src="/assets/ml-logo-footer-wide.png" alt="" width={1200} height={305} />
            <img className="adm-logo-mark" src="/shop-images/2025.10.23_Mr._Loriko_Official_logo_redesign_files_LF_v1.png" alt="" width={1000} height={879} />
          </a>
          <button className="adm-icon-btn adm-collapse" onClick={toggle} aria-label={labels.collapse} aria-pressed={collapsed}><PanelLeft size={20} strokeWidth={2} /></button>
          <button className="adm-icon-btn adm-close" onClick={() => setOpen(false)} aria-label={labels.close}><X size={20} /></button>
        </div>

        <nav className="adm-nav" aria-label={labels.nav}>
          {groups.map((g, i) =>
            g.label ? (
              // The icon-only sidebar has no group headings to unfold, so it always shows every icon
              <details key={g.label} className="adm-group" open={collapsed || !closedGroups.includes(g.label)}
                onToggle={(e) => { if (collapsed) return; const isOpen = e.currentTarget.open; const label = g.label!; setClosedGroups((c) => (isOpen ? c.filter((x) => x !== label) : c.includes(label) ? c : [...c, label])); }}>
                <summary>{g.label}<ChevronDown size={14} aria-hidden /></summary>
                {g.items.map((n) => link(n))}
              </details>
            ) : (
              <div key={i} className="adm-group">{g.items.map((n) => link(n))}</div>
            ),
          )}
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
            <a className="adm-icon-btn adm-bell" href="/admin/notifications" aria-current={path.startsWith('/admin/notifications') ? 'page' : undefined} title={labels.notifications} aria-label={`${labels.notifications}${user.unread ? `, ${labels.unreadCount.replace('{n}', String(user.unread))}` : ''}`}>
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
              <form action={switchLanguage}>
                <input type="hidden" name="lang" value={nextLang} />
                <input type="hidden" name="back" value={path} />
                <button className="adm-nav-link">
                  <Languages size={20} strokeWidth={2} aria-hidden />
                  <span>{labels.language}</span>
                </button>
              </form>
              <hr />
              <form action={signOut}>
                <button className="adm-nav-link">
                  <LogOut size={20} strokeWidth={2} aria-hidden />
                  <span>{labels.signOut}</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </aside>

      <main className="adm-main" id="adm-main" tabIndex={-1}>
        <div className="adm-panel">{children}</div>
      </main>
    </div>
  );
}
