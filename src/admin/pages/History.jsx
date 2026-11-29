import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context';
import { Modal, Notice, Spinner } from '../ui';
import { errorText, formatDate } from '../format';

const KIND = {
  seed: 'Imported', create: 'Created', save: 'Saved', slug_change: 'URL changed', reference_update: 'Updated automatically',
  restore: 'Restored', archive: 'Archived', unarchive: 'Restored from archive', delete: 'Deleted',
};

const short = (v) => {
  if (v === undefined) return '—';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
};

// Which top-level fields differ between two versions.
function diff(a = {}, b = {}) {
  const keys = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])];
  return keys.filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])).map((k) => ({ key: k, from: a?.[k], to: b?.[k] }));
}

export default function History({ recordId, current, onClose, onRestored, isAdmin }) {
  const { api, run } = useApp();
  const [revs, setRevs] = useState(null);
  const [sel, setSel] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.rpc('cms_record_history', { p_id: recordId }).then((r) => { setRevs(r); setSel(r[1] ?? r[0]); }).catch((e) => setError(errorText(e)));
  }, [api, recordId]);
  const changes = useMemo(() => (sel ? diff(sel.data, current.data) : []), [sel, current]);

  async function act(op, text) {
    setBusy(true); setError('');
    try { await run(op); await onRestored(text); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  return (
    <Modal title="Version history" onClose={onClose} wide>
      {error && <Notice tone="error">{error}</Notice>}
      {!revs ? <Spinner /> : (
        <div className="history">
          <ol className="history__list">
            {revs.map((r) => (
              <li key={r.id}>
                <button type="button" className={`history__item${sel?.id === r.id ? ' is-active' : ''}`} onClick={() => setSel(r)}>
                  <span className="history__kind">{KIND[r.kind] ?? r.kind}</span>
                  <span className="muted small">{formatDate(r.createdAt)} · {r.createdBy}</span>
                  <span className="badges">
                    {r.id === current.revisionId && <span className="badge">Working copy</span>}
                    {r.isLive && <span className="badge badge--published">Live</span>}
                    {!r.isLive && r.wasPublished && <span className="badge">Was live</span>}
                  </span>
                  {r.note && <span className="muted small">{r.note}</span>}
                </button>
              </li>
            ))}
          </ol>
          <div className="history__detail">
            {sel && (
              <>
                <h3 className="card-title">Version {sel.id} compared with the working copy</h3>
                {changes.length === 0 ? <p className="muted">Identical to the working copy.</p> : (
                  <table className="diff">
                    <thead><tr><th>Field</th><th>This version</th><th>Working copy</th></tr></thead>
                    <tbody>{changes.map((c) => <tr key={c.key}><td><code>{c.key}</code></td><td>{short(c.from)}</td><td>{short(c.to)}</td></tr>)}</tbody>
                  </table>
                )}
                {isAdmin ? (
                  <div className="row wrap top-gap">
                    <button type="button" className="btn" disabled={busy || sel.id === current.revisionId}
                      onClick={() => act(() => api.rpc('cms_restore_revision', { p_revision_id: sel.id, p_expected_revision: current.revisionId }),
                        `Version ${sel.id} restored as the working copy. Publish to put it live.`)}>
                      Restore as draft
                    </button>
                    {sel.wasPublished && !sel.isLive && (
                      <button type="button" className="btn btn-primary" disabled={busy || sel.key !== current.key}
                        title={sel.key !== current.key ? 'This version used another URL: restore it as a draft instead.' : ''}
                        onClick={() => window.confirm('Put this version back on the live website? The working copy is not changed.')
                          && act(() => api.rpc('cms_republish_revision', { p_revision_id: sel.id }),
                            `Version ${sel.id} is going back live. The website rebuilds shortly.`)}>
                        Put this version back live
                      </button>
                    )}
                  </div>
                ) : <p className="field-hint top-gap">Restoring an earlier version needs an administrator.</p>}
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
