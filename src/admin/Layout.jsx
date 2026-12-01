import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useApp } from './context';
import { useCmsAuth } from './authContext';
import { TYPES } from './types';

const ROLE_LABEL = { admin: 'Administrator', seo_editor: 'SEO editor' };

export default function Layout({ children }) {
  const { role } = useApp();
  const auth = useCmsAuth();
  const [open, setOpen] = useState(false);

  const link = (to, label, end) => (
    <NavLink to={to} end={end} className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>{label}</NavLink>
  );

  return (
    <div className="admin-shell">
      {auth.testBanner && <div className="test-banner">{auth.testBanner}</div>}
      <button type="button" className="menu-toggle" aria-expanded={open} aria-controls="admin-nav" onClick={() => setOpen((o) => !o)}>
        <span className="sr-only">Menu</span><span /><span /><span />
      </button>
      {open && <div className="nav-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />}
      <aside id="admin-nav" className={`sidebar${open ? ' is-open' : ''}`}>
        <div className="brand">WRAPTORS<span>CMS · Dubai</span></div>
        <nav className="nav" onClick={(e) => { if (e.target.closest('a')) setOpen(false); }}>
          {link('/', 'Dashboard', true)}
          <div className="nav-group">Content</div>
          {Object.entries(TYPES).map(([type, t]) => <span key={type}>{link(`/content/${type}`, t.nav)}</span>)}
          <div className="nav-group">Site</div>
          {link('/redirects', 'Redirects')}
          {link('/media', 'Media')}
          {link('/publish', 'Publish')}
          {link('/activity', 'Activity')}
        </nav>
        <div className="sidebar__footer">
          <div className="whoami">
            <span className="whoami__name">{auth.displayName}</span>
            <span className="whoami__role">{ROLE_LABEL[role] ?? role}</span>
          </div>
          <div className="row">
            {(auth.mode === 'clerk' || auth.mode === 'supabase') && <button type="button" className="btn btn-sm btn-ghost" onClick={auth.openAccount}>Account</button>}
            <button type="button" className="btn btn-sm btn-ghost" onClick={auth.signOut}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
