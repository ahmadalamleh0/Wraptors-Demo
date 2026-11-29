import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context';
import { FIXED_ROUTES } from '../types';
import { Modal, Notice, PageHeader, Spinner, StateBadge } from '../ui';
import { errorText } from '../format';

const GROUPS = [
  { source: 'manual', title: 'Redirects', hint: 'Added here.' },
  { source: 'auto', title: 'From URL changes', hint: 'Created automatically when a published page got a new address.' },
  { source: 'legacy', title: 'Legacy redirects', hint: 'Old addresses from the previous website. Only an administrator can change these.' },
];

function RedirectForm({ initial, routes, onSubmit, onCancel, busy, lockFrom }) {
  const [v, setV] = useState(initial);
  return (
    <form className="redirect-form" onSubmit={(e) => { e.preventDefault(); onSubmit(v); }}>
      <div className="field">
        <label className="field-label" htmlFor="rd-from">Old address</label>
        <input id="rd-from" className="input" required placeholder="/old-page/" value={v.from} disabled={lockFrom}
          onChange={(e) => setV({ ...v, from: e.target.value.trim() })} />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="rd-to">New address</label>
        <input id="rd-to" className="input" required list="rd-routes" placeholder="/services/ppf/" value={v.to}
          onChange={(e) => setV({ ...v, to: e.target.value.trim() })} />
        <datalist id="rd-routes">{routes.map((r) => <option key={r} value={r} />)}</datalist>
        {v.to && !/^https:\/\//.test(v.to) && !routes.includes(v.to) && <p className="field-warning">Not a page on the site.</p>}
      </div>
      <div className="field">
        <label className="field-label" htmlFor="rd-status">Type</label>
        <select id="rd-status" className="input input--short" value={v.status} onChange={(e) => setV({ ...v, status: Number(e.target.value) })}>
          <option value={301}>301 permanent</option>
          <option value={302}>302 temporary</option>
        </select>
      </div>
      <div className="row">
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save redirect'}</button>
      </div>
    </form>
  );
}

export default function Redirects() {
  const { api, run, isAdmin } = useApp();
  const [rows, setRows] = useState(null);
  const [routes, setRoutes] = useState(FIXED_ROUTES);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [bulk, setBulk] = useState('');
  const [bulkResult, setBulkResult] = useState(null);

  const fetchAll = useCallback(() => Promise.all(['redirect', 'article', 'article_category', 'location', 'focus_page']
    .map((t) => api.rpc('cms_list_records', { p_type: t }))), [api]);
  const apply = ([r, a, c, l, f]) => {
    setRows(r);
    setRoutes([...FIXED_ROUTES, ...[...a, ...c, ...l, ...f].filter((x) => x.state !== 'archived').map((x) => x.path).filter(Boolean)].sort());
  };
  const load = async () => apply(await fetchAll());
  useEffect(() => {
    let live = true;
    fetchAll().then((r) => { if (live) apply(r); }).catch((e) => { if (live) setMessage({ tone: 'error', text: errorText(e) }); });
    return () => { live = false; };
  }, [fetchAll]);

  const grouped = useMemo(() => GROUPS.map((g) => ({ ...g, rows: (rows ?? []).filter((r) => r.data?.source === g.source) })), [rows]);

  async function act(op, text) {
    setBusy(true); setMessage(null);
    try { await run(op); await load(); setMessage({ tone: 'success', text }); return true; }
    catch (e) { setMessage({ tone: 'error', text: errorText(e) }); return false; }
    finally { setBusy(false); }
  }
  const create = (v) => act(() => api.rpc('cms_create', { p_type: 'redirect', p_data: { from: v.from, to: v.to, status: v.status, force: false, active: true } }),
    `Redirect ${v.from} → ${v.to} saved. It goes live when you publish.`);
  const save = (row, v) => act(() => api.rpc('cms_save', { p_record_id: row.id, p_data: { ...row.data, ...v }, p_expected_revision: row.revisionId }),
    'Saved. It goes live when you publish.').then((ok) => ok && setEditing(null));

  async function runBulk() {
    const lines = bulk.split('\n').map((l) => l.trim()).filter(Boolean);
    const results = [];
    setBusy(true);
    for (const line of lines) {
      const [from, to, status] = line.split(/\s+/);
      if (!from || !to) { results.push({ line, error: 'Write the old and the new address, separated by a space.' }); continue; }
      try {
        await run(() => api.rpc('cms_create', { p_type: 'redirect', p_data: { from, to, status: status === '302' ? 302 : 301, force: false, active: true } }));
        results.push({ line, ok: true });
      } catch (e) { results.push({ line, error: errorText(e) }); }
    }
    setBusy(false);
    setBulkResult(results);
    if (results.some((r) => r.ok)) setBulk(results.filter((r) => !r.ok).map((r) => r.line).join('\n'));
    await load();
  }

  if (!rows) return message ? <Notice tone={message.tone}>{message.text}</Notice> : <Spinner />;

  return (
    <div>
      <PageHeader title="Redirects" subtitle="Old addresses that forward to a current page. Checked for chains, loops and missing pages; live after publishing." />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <div className="grid-2">
        <section className="card">
          <h2 className="card-title">Add a redirect</h2>
          <RedirectForm key={rows.length} initial={{ from: '', to: '', status: 301 }} routes={routes} onSubmit={create} busy={busy} />
        </section>
        <section className="card">
          <h2 className="card-title">Add several</h2>
          <p className="field-hint">One per line: old address, a space, new address, and optionally 302.</p>
          <textarea className="input mono" rows={6} aria-label="Redirects, one per line" placeholder={'/old-blog/ /learn/\n/summer-offer/ /book/ 302'} value={bulk} onChange={(e) => setBulk(e.target.value)} />
          <button type="button" className="btn top-gap" disabled={busy || !bulk.trim()} onClick={runBulk}>Add all</button>
          {bulkResult && (
            <ul className="plain-list small top-gap">
              {bulkResult.map((r, i) => <li key={i} className={r.ok ? 'ok-text' : 'field-error'}>{r.ok ? '✓' : '✗'} <code>{r.line}</code>{r.error && ` — ${r.error}`}</li>)}
            </ul>
          )}
        </section>
      </div>

      {grouped.map((g) => (
        <section className="card table-card" key={g.source}>
          <h2 className="card-title">{g.title} <span className="muted">({g.rows.length})</span></h2>
          <p className="field-hint">{g.hint}</p>
          {g.rows.length === 0 ? <p className="muted">None.</p> : (
            <table className="table">
              <thead><tr><th>Old address</th><th>New address</th><th>Type</th><th>Status</th><th /></tr></thead>
              <tbody>
                {g.rows.map((r) => {
                  const editable = isAdmin || !r.locked;
                  return (
                    <tr key={r.id} className={r.data.active ? '' : 'is-inactive'}>
                      <td><code>{r.data.from}</code></td>
                      <td><code>{r.data.to}</code></td>
                      <td>{r.data.status}</td>
                      <td>
                        <StateBadge state={r.state} pending={r.pending} live={r.live} />
                        {!r.data.active && <span className="badge">Off</span>}
                      </td>
                      <td className="nowrap">
                        {editable ? (
                          <span className="row-actions">
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(r)}>Edit</button>
                            <button type="button" className="btn btn-sm btn-ghost" disabled={busy}
                              onClick={() => save(r, { active: !r.data.active })}>{r.data.active ? 'Turn off' : 'Turn on'}</button>
                            {r.state === 'archived'
                              ? <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => act(() => api.rpc('cms_unarchive', { p_record_id: r.id, p_expected_revision: r.revisionId }), 'Restored.')}>Restore</button>
                              : <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => window.confirm('Remove this redirect at the next publish?') && act(() => api.rpc('cms_archive', { p_record_id: r.id, p_expected_revision: r.revisionId }), 'Archived. It stops at the next publish.')}>Archive</button>}
                          </span>
                        ) : <span className="lock small">Admin only</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      ))}

      {editing && (
        <Modal title="Edit redirect" onClose={() => setEditing(null)}>
          {editing.locked && <Notice tone="info">This is a legacy redirect. Changing it asks for your second factor again.</Notice>}
          <RedirectForm initial={{ from: editing.data.from, to: editing.data.to, status: editing.data.status }} routes={routes}
            busy={busy} lockFrom={editing.data.source === 'auto'} onCancel={() => setEditing(null)} onSubmit={(v) => save(editing, v)} />
        </Modal>
      )}
    </div>
  );
}
