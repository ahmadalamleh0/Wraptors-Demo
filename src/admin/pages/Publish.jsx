import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context';
import { TYPES } from '../types';
import { Modal, Notice, PageHeader, Spinner } from '../ui';
import { errorText, formatDate } from '../format';

const STATUS = {
  requested: 'Publish requested', queued: 'Waiting for the current build', building: 'Build running',
  succeeded: 'Deployed, checking the live site', verified: 'Published and live', failed: 'Build failed (website unchanged)', superseded: 'Included in a later build',
};
const CHANGE = { add: 'New', update: 'Changed', remove: 'Removed' };
const KIND = { seed: 'Initial import', publish: 'Publish', republish_revision: 'Version put back live', restore_snapshot: 'Site restored' };
const typeLabel = (t) => (t === 'redirect' ? 'Redirect' : TYPES[t]?.singular ?? t);

export default function Publish() {
  const { api, run, isAdmin, confirmPublish } = useApp();
  const [pending, setPending] = useState(null);
  const [requests, setRequests] = useState([]);
  const [pubs, setPubs] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [restore, setRestore] = useState(null);

  const fetchAll = useCallback(() => Promise.all([api.rpc('cms_pending_changes'), api.rpc('cms_dashboard'), api.rpc('cms_list_publications')]), [api]);
  const apply = ([p, d, l]) => {
    setPending(p); setRequests(d.requests); setPubs(l);
    setSelected(new Set(p.filter((x) => !x.caused_by_record_id).map((x) => x.record_id)));
  };
  const load = async () => apply(await fetchAll());
  useEffect(() => {
    let live = true;
    fetchAll().then((r) => { if (live) apply(r); }).catch((e) => { if (live) setMessage({ tone: 'error', text: errorText(e) }); });
    return () => { live = false; };
  }, [fetchAll]);

  const linked = useMemo(() => new Set((pending ?? []).filter((x) => x.caused_by_record_id).map((x) => x.record_id)), [pending]);

  // While a build is on its way, refresh its status every few seconds.
  const active = requests.some((r) => ['requested', 'queued', 'building', 'succeeded'].includes(r.status));
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => {
      api.rpc('cms_dashboard').then((d) => setRequests(d.requests)).catch(() => {});
    }, 8000);
    return () => clearInterval(t);
  }, [active, api]);

  const others = (r) => (r.leftForOthers ? ` ${r.leftForOthers} change(s) by other people were left for an administrator to publish.` : '');
  const describe = (r) => (r.nothingToPublish ? { tone: 'info', text: `Nothing of yours to publish.${others(r)}` }
    : r.status === 'duplicate' ? { tone: 'info', text: 'Already requested a moment ago.' }
      : r.status === 'queued' ? { tone: 'success', text: 'Publish requested. It builds right after the build that is running now.' }
        : { tone: 'success', text: `Publish requested. The website is rebuilding; this usually takes a few minutes.${others(r)}` });

  async function publish(all) {
    if (!(await confirmPublish())) return;
    setBusy(true); setMessage(null);
    try {
      const r = await run(() => api.publish(all ? null : [...selected], note));
      setNote('');
      setMessage(describe(r));
    } catch (e) { setMessage({ tone: 'error', text: errorText(e) }); } finally {
      await load().catch(() => {});
      setBusy(false);
    }
  }

  async function rebuild() {
    setBusy(true); setMessage(null);
    try { setMessage(describe(await run(() => api.action('rebuild')))); }
    catch (e) { setMessage({ tone: 'error', text: errorText(e) }); }
    finally { await load().catch(() => {}); setBusy(false); }
  }

  async function checkLive() {
    setBusy(true); setMessage(null);
    try {
      const r = await api.action('check_live');
      setMessage(!r.checked ? { tone: 'info', text: r.message }
        : r.verified ? { tone: 'success', text: 'Confirmed: the live website shows this publication.' }
          : { tone: 'info', text: 'The live website does not show it yet. Netlify may still be updating; check again in a minute.' });
    } catch (e) { setMessage({ tone: 'error', text: errorText(e) }); } finally { await load().catch(() => {}); setBusy(false); }
  }

  async function openRestore(p) {
    try { setRestore({ pub: p, diff: await api.rpc('cms_publication_diff', { p_publication_id: p.id }), keep: true }); }
    catch (e) { setMessage({ tone: 'error', text: errorText(e) }); }
  }
  async function doRestore() {
    setBusy(true);
    try {
      await run(() => api.action('restore_publication', { publicationId: restore.pub.id, keepNewerDrafts: restore.keep }));
      setRestore(null);
      await load();
      setMessage({ tone: 'success', text: `The website is going back to publication ${restore.pub.id}.` });
    } catch (e) { setMessage({ tone: 'error', text: errorText(e) }); await load().catch(() => {}); } finally { setBusy(false); }
  }

  if (!pending) return message ? <Notice tone={message.tone}>{message.text}</Notice> : <Spinner />;
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div>
      <PageHeader title="Publish" subtitle="Saved changes reach the website only when they are published. Each publish rebuilds the site." />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <section className="card">
        <h2 className="card-title">Unpublished changes <span className="muted">({pending.length})</span></h2>
        {pending.length === 0 ? <p className="muted">Everything saved is live.</p> : (
          <>
            <table className="table">
              <thead><tr><th /><th>Item</th><th>Type</th><th>Change</th><th>By</th></tr></thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p.record_id}>
                    <td>{linked.has(p.record_id)
                      ? <span className="muted small" title="Published together with the page whose URL changed">linked</span>
                      : <input type="checkbox" aria-label={`Publish ${p.record_key}`} checked={selected.has(p.record_id)} onChange={() => toggle(p.record_id)} />}</td>
                    <td>{p.content_type === 'redirect' ? <code>{p.record_key}</code>
                      : <Link to={p.content_type === 'redirect' ? '/redirects' : `/content/${p.content_type}/${p.record_id}`}>{p.record_key}</Link>}</td>
                    <td>{typeLabel(p.content_type)}</td>
                    <td>{CHANGE[p.change] ?? p.change}</td>
                    <td className="muted small">{p.updated_by?.startsWith('user_') ? '' : p.updated_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="field top-gap">
              <label className="field-label" htmlFor="pub-note">Note <span className="muted">(optional)</span></label>
              <input id="pub-note" className="input" placeholder="What changed, for the history" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="row wrap">
              <button type="button" className="btn" disabled={busy || selected.size === 0} onClick={() => publish(false)}>Publish selected ({selected.size})</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => publish(true)}>Publish all</button>
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2 className="card-title">Builds</h2>
        {requests.length === 0 ? <p className="muted">No publishes yet.</p> : (
          <ul className="plain-list">
            {requests.map((r) => (
              <li key={r.id}><span className={`status status--${r.status}`}>{STATUS[r.status] ?? r.status}</span>
                <span className="muted small"> · {formatDate(r.requestedAt)} · {r.requestedBy}</span>
                {r.error && <div className="field-error small">{r.error}</div>}</li>
            ))}
          </ul>
        )}
        {requests[0]?.status === 'failed' && (
          <Notice tone="info">The last build failed, so the website still shows the version before it. Nothing published is lost:
            fix the problem named above if there is one, then {isAdmin ? 'rebuild' : 'ask an administrator to rebuild'}.</Notice>
        )}
        <div className="row wrap top-gap">
          {requests[0]?.status === 'succeeded' && <button type="button" className="btn btn-sm" disabled={busy} onClick={checkLive}>Check the live site</button>}
          {isAdmin && <button type="button" className="btn btn-sm" disabled={busy || active}
            title={active ? 'A build is already on its way' : 'Build the website again from what is published now'} onClick={rebuild}>Rebuild the site</button>}
        </div>
      </section>

      <section className="card table-card">
        <h2 className="card-title">Published versions of the site</h2>
        <p className="field-hint">Each publish keeps a complete snapshot. {isAdmin ? 'You can put the whole site back to any of them.' : 'An administrator can put the whole site back to any of them.'}</p>
        <table className="table">
          <thead><tr><th>#</th><th>What</th><th>When</th><th>Items</th><th /></tr></thead>
          <tbody>
            {pubs.map((p, i) => (
              <tr key={p.id}>
                <td>{p.id}</td>
                <td>{KIND[p.kind] ?? p.kind}{p.note && <span className="muted small"> · {p.note}</span>}{i === 0 && <span className="badge badge--published">Current</span>}</td>
                <td className="muted small">{formatDate(p.createdAt)} · {p.createdBy}</td>
                <td>{p.records}</td>
                <td>{isAdmin && i > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => openRestore(p)}>Restore…</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {restore && (
        <Modal title={`Restore publication ${restore.pub.id}`} onClose={() => setRestore(null)} footer={(
          <><button type="button" className="btn" onClick={() => setRestore(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={doRestore}>Restore the site to this version</button></>
        )}>
          <p>Compared with what is live now:</p>
          <ul className="plain-list">
            <li><strong>{restore.diff.changed.length}</strong> item{restore.diff.changed.length === 1 ? '' : 's'} go back to an earlier version{restore.diff.changed.length ? `: ${restore.diff.changed.map((x) => x.title).slice(0, 8).join(', ')}${restore.diff.changed.length > 8 ? '…' : ''}` : ''}</li>
            <li><strong>{restore.diff.added.length}</strong> come back: {restore.diff.added.map((x) => x.title).slice(0, 8).join(', ') || 'none'}</li>
            <li><strong>{restore.diff.removed.length}</strong> leave the website: {restore.diff.removed.map((x) => x.title).slice(0, 8).join(', ') || 'none'}</li>
          </ul>
          <label className="check"><input type="checkbox" checked={restore.keep} onChange={(e) => setRestore({ ...restore, keep: e.target.checked })} />
            <span>Keep newer unpublished edits as drafts</span></label>
          <p className="field-hint">The website rebuilds from that version. Nothing is deleted: you can restore the current version again later.</p>
        </Modal>
      )}
    </div>
  );
}
