import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context';
import { TYPES } from '../types';
import { SCHEMAS } from '../schemas';
import { seoWarnings } from '../seoRules';
import { Notice, PageHeader, Spinner } from '../ui';
import { ACTION_LABEL, errorText, formatDate } from '../format';

const STATUS = {
  requested: 'Publish requested', queued: 'Waiting for the current build', building: 'Build running',
  succeeded: 'Deployed, checking the live site', verified: 'Published and live', failed: 'Build failed (website unchanged)', superseded: 'Included in a later build',
};
const TYPE_KEY = { article: 'article', location: 'location', focus_page: 'focus_page', page_seo: 'page_seo' };

export default function Dashboard() {
  const { api } = useApp();
  const [d, setD] = useState(null);
  const [seo, setSeo] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api.rpc('cms_dashboard'), api.rpc('cms_seo_overview')])
      .then(([dash, ov]) => { setD(dash); setSeo(ov); })
      .catch((e) => setError(errorText(e)));
  }, [api]);

  // SEO notes across every page with an SEO title (same checks as the editor).
  const seoIssues = useMemo(() => seo.filter((o) => SCHEMAS[TYPE_KEY[o.type]]?.seo).map((o) => ({
    ...o,
    warnings: seoWarnings({
      type: o.type,
      data: o.type === 'page_seo' ? { title: o.seoTitle, description: o.metaDescription } : { seoTitle: o.seoTitle, metaDescription: o.metaDescription },
      seo: o.type === 'page_seo' ? { title: 'title', description: 'description' } : { title: 'seoTitle', description: 'metaDescription' },
      others: seo, selfId: o.id,
    }).filter((w) => w.tone === 'bad'),
  })).filter((o) => o.warnings.length), [seo]);

  if (error) return <Notice tone="error" title="Could not load the dashboard">{error}</Notice>;
  if (!d) return <Spinner />;
  const req = d.requests?.[0];

  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Content for wraptorsdubai.com. Changes go live when they are published." />
      <div className="grid-3">
        <section className="card stat-card">
          <h2 className="card-title">Unpublished changes</h2>
          <div className="stat">{d.pendingCount}</div>
          <Link to="/publish" className="btn btn-sm">{d.pendingCount ? 'Review and publish' : 'Publishing'}</Link>
        </section>
        <section className="card stat-card">
          <h2 className="card-title">Website</h2>
          {req ? (
            <>
              <div className={`status status--${req.status}`}>{STATUS[req.status] ?? req.status}</div>
              <p className="muted small">{formatDate(req.requestedAt)} · {req.requestedBy}</p>
              {req.error && <p className="field-error small">{req.error}</p>}
            </>
          ) : <p className="muted">Published from the initial import{d.latestPublication ? ` on ${formatDate(d.latestPublication.createdAt)}` : ''}.</p>}
        </section>
        <section className="card stat-card">
          <h2 className="card-title">SEO checks</h2>
          <div className="stat">{seoIssues.length}</div>
          <p className="muted small">{seoIssues.length ? 'pages with an empty or duplicate title or description' : 'No empty or duplicate titles and descriptions.'}</p>
        </section>
      </div>

      <section className="card">
        <h2 className="card-title">Content</h2>
        <table className="table">
          <thead><tr><th>Type</th><th>Live</th><th>Drafts</th><th>Archived</th></tr></thead>
          <tbody>
            {Object.entries(TYPES).map(([type, t]) => {
              const c = d.types[type] ?? {};
              return (
                <tr key={type}>
                  <td><Link to={`/content/${type}`}>{t.label}</Link></td>
                  <td>{c.live ?? 0}</td><td>{c.drafts ?? 0}</td><td>{c.archived ?? 0}</td>
                </tr>
              );
            })}
            <tr><td><Link to="/redirects">Redirects</Link></td><td>{d.types.redirect?.live ?? 0}</td><td>{d.types.redirect?.drafts ?? 0}</td><td>{d.types.redirect?.archived ?? 0}</td></tr>
          </tbody>
        </table>
      </section>

      {seoIssues.length > 0 && (
        <section className="card">
          <h2 className="card-title">SEO to fix</h2>
          <ul className="plain-list">
            {seoIssues.slice(0, 10).map((o) => (
              <li key={o.id}><Link to={`/content/${o.type}/${o.id}`}>{o.title}</Link> <span className="muted small">— {o.warnings.map((w) => w.text).join(' ')}</span></li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <div className="row space-between"><h2 className="card-title">Recent activity</h2><Link to="/activity" className="small">All activity</Link></div>
        {d.recent.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <ul className="activity">
            {d.recent.map((a) => (
              <li key={a.id}>
                <span>{a.actor}</span> <span className="muted">{ACTION_LABEL[a.action] ?? a.action}</span>
                {a.title && <> <strong>{a.title}</strong></>}
                <span className="muted small"> · {formatDate(a.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
