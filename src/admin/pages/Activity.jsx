import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context';
import { TYPES } from '../types';
import { Notice, PageHeader, Spinner } from '../ui';
import { ACTION_LABEL, errorText, formatDate } from '../format';

export default function Activity() {
  const { api } = useApp();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(true);

  const load = useCallback(async (before) => {
    try {
      const page = await api.rpc('cms_activity', { p_before: before ?? null, p_limit: 50 });
      setRows((r) => (before ? [...(r ?? []), ...page] : page));
      setMore(page.length === 50);
    } catch (e) { setError(errorText(e)); }
  }, [api]);
  useEffect(() => {
    let live = true;
    api.rpc('cms_activity', { p_before: null, p_limit: 50 })
      .then((page) => { if (live) { setRows(page); setMore(page.length === 50); } })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [api]);

  return (
    <div>
      <PageHeader title="Activity" subtitle="Every change, who made it and when. Earlier versions of each item are in its History." />
      {error && <Notice tone="error">{error}</Notice>}
      {!rows ? <Spinner /> : (
        <div className="card table-card">
          <table className="table">
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td className="muted small nowrap">{formatDate(a.at)}</td>
                  <td>{a.actor}</td>
                  <td>{ACTION_LABEL[a.action] ?? a.action} {a.title && <strong>{a.title}</strong>}
                    {a.type && TYPES[a.type] && <span className="muted small"> ({TYPES[a.type].singular})</span>}
                    {a.action === 'deploy_event' && a.detail?.event && <span className="muted small"> ({a.detail.event})</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {more && rows.length > 0 && <button type="button" className="btn btn-sm" onClick={() => load(rows[rows.length - 1].id)}>Load older</button>}
        </div>
      )}
    </div>
  );
}
