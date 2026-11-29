import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../context';
import { TYPES } from '../types';
import { Notice, PageHeader, Spinner, StateBadge } from '../ui';
import { errorText, formatDate } from '../format';

export default function ContentList() {
  const { type } = useParams();
  const { api } = useApp();
  const meta = TYPES[type];
  // Rows are kept with the type they belong to, so switching type shows the
  // spinner until that type's list has arrived.
  const [result, setResult] = useState({ type: null, rows: null, error: '' });
  const rows = result.type === type ? result.rows : null;
  const error = result.type === type ? result.error : '';
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    let live = true;
    api.rpc('cms_list_records', { p_type: type })
      .then((r) => { if (live) setResult({ type, rows: r, error: '' }); })
      .catch((e) => { if (live) setResult({ type, rows: [], error: errorText(e) }); });
    return () => { live = false; };
  }, [api, type]);

  const visible = useMemo(() => (rows ?? [])
    .filter((r) => showArchived || r.state !== 'archived')
    .filter((r) => !q || `${r.title} ${r.key} ${r.seoTitle ?? ''}`.toLowerCase().includes(q.toLowerCase())), [rows, q, showArchived]);

  if (!meta) return <Notice tone="error" title="Unknown content type" />;
  // New pages can be created for articles (both roles). The other types are
  // the site's fixed set of pages; adding one is a website change.
  const canCreate = type === 'article';

  return (
    <div>
      <PageHeader title={meta.label} subtitle={meta.description}
        actions={canCreate && <Link className="btn btn-primary" to={`/content/${type}/new`}>New {meta.singular}</Link>} />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="toolbar">
        <input className="input" type="search" placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        {rows?.some((r) => r.state === 'archived') && (
          <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /><span>Show archived</span></label>
        )}
      </div>
      {!rows ? <Spinner /> : (
        <div className="card table-card">
          <table className="table">
            <thead><tr><th>Title</th><th>Address</th><th>Status</th><th>Last change</th></tr></thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/content/${type}/${r.id}`}>{r.title}</Link></td>
                  <td><code className="small">{r.path ?? r.key}</code></td>
                  <td><StateBadge state={r.state} pending={r.pending} live={r.live} /></td>
                  <td className="muted small">{formatDate(r.updatedAt)} · {r.updatedBy}</td>
                </tr>
              ))}
              {visible.length === 0 && <tr><td colSpan={4} className="muted">Nothing found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
