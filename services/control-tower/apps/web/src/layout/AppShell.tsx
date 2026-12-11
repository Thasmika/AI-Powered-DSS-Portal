import { type FormEvent, useEffect, useRef, useState } from 'react';
import { IN_PORTAL, PORTAL_HOME_URL } from '../api/base.ts';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { PERMISSIONS } from '@dss/shared';
import logoMark from '../assets/efl-mark.png';
import { useAuth, useCan, useCurrentUser } from '../auth/auth-context.ts';
import { Icon } from '../components/Icon.tsx';
import { canSee, enabledModules } from '../modules/registry.ts';
import type { ModuleLink } from '../modules/types.ts';
import { clearGlobalFilters } from '../widgets/filter-params.ts';
import { NotificationBell } from './NotificationBell.tsx';
import { SessionWarning } from './SessionWarning.tsx';

/** Teams with a queue of stages (the internal reviewers have none). */
const STAGE_TEAM_KEYS: readonly string[] = ['DSS', 'MBD', 'OPS'];

const COLLAPSED_KEY = 'dss.navCollapsed';

/**
 * Top bar and fixed left navigation (Step 2 guide 12.2). Each switched-on module
 * (PLT-02) has its own group of pages, built from the module registry, so a new
 * module appears without changing this file.
 */
export function AppShell() {
  const user = useCurrentUser();
  const can = useCan();
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem(COLLAPSED_KEY);
    return saved === null ? window.innerWidth <= 1024 : saved === '1';
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setMenuOpen(false);
  }

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
  }

  const modules = enabledModules(user).map((m) => ({
    ...m,
    nav: m.nav.filter((link) => canSee(link, user.permissions)),
    admin: m.admin.filter((link) => canSee(link, user.permissions)),
  }));
  const search = modules
    .map((m) => m.search)
    .find((s) => s && user.permissions.includes(s.permission));
  const hasQueue = can(PERMISSIONS.TASKS_REASSIGN) || STAGE_TEAM_KEYS.includes(user.team.key);
  const platformLinks: ModuleLink[] = [
    { to: '/', label: 'Home', icon: 'home', end: true },
    { to: '/tasks', label: 'My tasks', icon: 'tasks', end: true },
    ...(hasQueue ? [{ to: '/tasks/team', label: 'Team queue', icon: 'queue' as const }] : []),
    { to: '/reports', label: 'Reports', icon: 'reports', end: true },
  ];
  const visible = (links: ModuleLink[]) => links.filter((link) => canSee(link, user.permissions));
  const referenceLinks = visible([
    { to: '/clients', label: 'Clients', icon: 'clients', permission: PERMISSIONS.CLIENTS_VIEW },
    {
      to: '/warehouses',
      label: 'Warehouses',
      icon: 'warehouse',
      permission: PERMISSIONS.WAREHOUSES_VIEW,
    },
    { to: '/holidays', label: 'Holidays', icon: 'calendar' },
  ]);
  const adminLinks = visible([
    { to: '/admin/users', label: 'Users', icon: 'users', permission: PERMISSIONS.USERS_VIEW },
    { to: '/admin/teams', label: 'Teams', icon: 'team', permission: PERMISSIONS.REFERENCE_MANAGE },
    {
      to: '/admin/settings',
      label: 'Settings',
      icon: 'settings',
      permission: [PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.SLA_SETTINGS_MANAGE],
    },
    {
      to: '/admin/workflows',
      label: 'Workflows',
      icon: 'workflow',
      permission: PERMISSIONS.WORKFLOWS_MANAGE,
    },
    {
      to: '/admin/notice-templates',
      label: 'Notice templates',
      icon: 'notice',
      permission: PERMISSIONS.NOTIFICATIONS_MANAGE,
    },
    {
      to: '/admin/modules',
      label: 'Modules',
      icon: 'modules',
      permission: PERMISSIONS.MODULES_MANAGE,
    },
    {
      to: '/admin/system',
      label: 'System status',
      icon: 'status',
      permission: PERMISSIONS.SYSTEM_STATUS,
    },
  ]);
  adminLinks.push(...modules.flatMap((m) => m.admin));
  const reportLinks: (ModuleLink & { key: string })[] = [
    { to: '/reports/audit', label: 'Audit log', icon: 'reports', key: 'audit' },
    { to: '/reports/users', label: 'User access list', icon: 'reports', key: 'users' },
  ];
  adminLinks.push(...reportLinks.filter((link) => user.reports.includes(link.key)));

  return (
    <div className={`shell${collapsed ? ' nav-collapsed' : ''}`}>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <header className="topbar">
        <Link to="/" className="topbar-brand">
          <img src={logoMark} alt="efl" />
          <span className="topbar-name">DSS Operations Control Tower</span>
        </Link>
        {search && <GlobalSearch path={search.path} placeholder={search.placeholder} />}
        <div className="topbar-tools">
          <button
            type="button"
            className="button-secondary menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            Menu
          </button>
          {IN_PORTAL && (
            <a className="button-secondary" href={PORTAL_HOME_URL}>
              DSS Portal
            </a>
          )}
          <NotificationBell />
          <UserMenu />
        </div>
      </header>
      <nav id="main-nav" className={`sidenav${menuOpen ? ' nav-open' : ''}`} aria-label="Main">
        {platformLinks.map((link) => (
          <NavItem key={link.to} link={link} />
        ))}
        {modules
          .filter((m) => m.nav.length > 0)
          .map((m) => (
            <NavGroup key={m.key} title={m.name} links={m.nav} />
          ))}
        {referenceLinks.length > 0 && <NavGroup title="Reference data" links={referenceLinks} />}
        {adminLinks.length > 0 && (
          <NavGroup title="Administration" links={adminLinks} className="sidenav-admin" />
        )}
        <button
          type="button"
          className="sidenav-toggle"
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
        >
          <Icon name={collapsed ? 'expand' : 'collapse'} />
          <span className="nav-label">{collapsed ? 'Expand menu' : 'Collapse menu'}</span>
        </button>
      </nav>
      <main className="content" id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <SessionWarning />
    </div>
  );
}

function NavItem({ link }: { link: ModuleLink }) {
  return (
    <NavLink to={link.to} end={link.end}>
      <Icon name={link.icon} />
      <span className="nav-label">{link.label}</span>
    </NavLink>
  );
}

function NavGroup({
  title,
  links,
  className,
}: {
  title: string;
  links: ModuleLink[];
  className?: string;
}) {
  return (
    <div
      className={`sidenav-group${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={title}
    >
      <div className="sidenav-heading" aria-hidden="true">
        {title}
      </div>
      {links.map((link) => (
        <NavItem key={link.to} link={link} />
      ))}
    </div>
  );
}

/** Finds an SOP by its ID, title or client, from any page. */
function GlobalSearch({ path, placeholder }: { path: string; placeholder: string }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const query = text.trim();
    navigate(query ? `${path}?search=${encodeURIComponent(query)}` : path);
  }

  return (
    <form className="topbar-search" role="search" onSubmit={submit}>
      <label className="visually-hidden" htmlFor="global-search">
        {placeholder}
      </label>
      <input
        id="global-search"
        type="search"
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
      />
    </form>
  );
}

/** Name and team, with My account and Sign out. Closes on Escape, outside click or navigation. */
function UserMenu() {
  const user = useCurrentUser();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    menu.current?.removeAttribute('open');
  }, [pathname]);

  useEffect(() => {
    function close(event: MouseEvent | KeyboardEvent) {
      const details = menu.current;
      if (!details?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        details.open = false;
        details.querySelector('summary')?.focus();
      } else if (!details.contains(event.target as Node)) {
        details.open = false;
      }
    }
    document.addEventListener('click', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  async function handleSignOut() {
    await signOut().catch(() => undefined);
    clearGlobalFilters();
    navigate('/login', { replace: true });
  }

  const initials = user.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (
    <details className="user-menu" ref={menu}>
      <summary aria-label={`${user.fullName}, ${user.team.name}. Account menu`}>
        <span className="user-initials" aria-hidden="true">
          {initials}
        </span>
        <span className="user-name" aria-hidden="true">
          {user.fullName}
          <small>{user.team.name}</small>
        </span>
      </summary>
      <div className="user-menu-panel">
        <Link to="/account">My account</Link>
        <button type="button" onClick={() => void handleSignOut()}>
          Sign out
        </button>
      </div>
    </details>
  );
}
