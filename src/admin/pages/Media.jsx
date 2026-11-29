import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context';
import { BUNDLED_IMAGE_KEYS, imageUrl, uploadImage } from '../formUtils';
import { Notice, PageHeader, Spinner } from '../ui';
import { errorText, formatDate } from '../format';

function AltInput({ value, onSave, label }) {
  const [v, setV] = useState(value ?? '');
  const [state, setState] = useState('');
  return (
    <div className="alt-input">
      <input className="input input--sm" aria-label={label} placeholder="Describe the photo" value={v}
        onChange={(e) => { setV(e.target.value); setState(''); }}
        onBlur={async () => {
          if (v === (value ?? '')) return;
          try { await onSave(v); setState('Saved'); } catch (e) { setState(errorText(e)); }
        }} />
      {state && <span className={`small ${state === 'Saved' ? 'ok-text' : 'field-error'}`}>{state}</span>}
    </div>
  );
}

export default function Media() {
  const { api, run, isAdmin } = useApp();
  const [media, setMedia] = useState(null);
  const [tab, setTab] = useState('uploads');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setMedia(await api.rpc('cms_list_media')), [api]);
  useEffect(() => {
    let live = true;
    api.rpc('cms_list_media').then((m) => { if (live) setMedia(m); })
      .catch((e) => { if (live) setMessage({ tone: 'error', text: errorText(e) }); });
    return () => { live = false; };
  }, [api]);

  async function onFiles(e) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    setBusy(true); setMessage(null);
    const failed = [];
    for (const f of files) {
      try { await uploadImage(f, api, run); } catch (err) { failed.push(`${f.name}: ${errorText(err)}`); }
    }
    await load();
    setBusy(false);
    setMessage(failed.length ? { tone: 'error', text: failed.join(' ') } : { tone: 'success', text: `${files.length} image${files.length > 1 ? 's' : ''} uploaded. Add alt text below.` });
  }

  async function remove(u) {
    if (!window.confirm(`Delete ${u.filename || u.key}?`)) return;
    setBusy(true); setMessage(null);
    try {
      const r = await run(() => api.rpc('cms_delete_media', { p_media_id: u.id }));
      if (r.fileRemovable) await run(() => api.removeFile(r.storagePath));
      await load();
      setMessage({ tone: 'success', text: r.fileRemovable ? 'Deleted.' : 'Removed from the library. The file is kept because an earlier published version used it.' });
    } catch (e) { setMessage({ tone: 'error', text: errorText(e) }); } finally { setBusy(false); }
  }

  if (!media) return message ? <Notice tone={message.tone}>{message.text}</Notice> : <Spinner />;

  return (
    <div>
      <PageHeader title="Media" subtitle="Site photos come with the website and stay optimised. Uploads go through the same optimisation when published."
        actions={(
          <label className="btn btn-primary">
            {busy ? 'Working…' : 'Upload images'}
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={busy} onChange={onFiles} />
          </label>
        )} />
      <p className="field-hint">JPEG, PNG or WebP, up to 10 MB each. Alt text set here is suggested when the image is chosen in an article.</p>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'uploads'} className={`tab${tab === 'uploads' ? ' is-active' : ''}`} onClick={() => setTab('uploads')}>Uploads ({media.uploads.length})</button>
        <button type="button" role="tab" aria-selected={tab === 'site'} className={`tab${tab === 'site' ? ' is-active' : ''}`} onClick={() => setTab('site')}>Site photos ({BUNDLED_IMAGE_KEYS.length})</button>
      </div>

      {tab === 'uploads' && (media.uploads.length === 0 ? <p className="muted">No uploads yet.</p> : (
        <div className="media-grid">
          {media.uploads.map((u) => (
            <div className="media-card" key={u.id}>
              <img src={api.publicUrl(u.storagePath)} alt={u.altText} loading="lazy" />
              <div className="media-card__body">
                <code className="small">{u.key}</code>
                <span className="muted small">{u.filename} · {u.width && `${u.width}×${u.height} · `}{Math.round(u.bytes / 1024)} KB · {formatDate(u.createdAt)}</span>
                <AltInput label={`Alt text for ${u.key}`} value={u.altText} onSave={(v) => run(() => api.rpc('cms_set_media_alt', { p_media_id: u.id, p_alt_text: v }))} />
                <span className="small">{u.usedBy.length ? `Used by: ${u.usedBy.join(', ')}` : <span className="muted">Not used</span>}</span>
                {isAdmin && <button type="button" className="btn btn-sm btn-ghost danger" disabled={busy || u.usedBy.length > 0}
                  title={u.usedBy.length ? 'Remove it from the content first' : ''} onClick={() => remove(u)}>Delete</button>}
              </div>
            </div>
          ))}
        </div>
      ))}

      {tab === 'site' && (
        <div className="media-grid">
          {BUNDLED_IMAGE_KEYS.map((key) => (
            <div className="media-card" key={key}>
              <img src={imageUrl(key, media, api)} alt={media.bundledAlts[key] ?? ''} loading="lazy" />
              <div className="media-card__body">
                <code className="small">{key}</code>
                <AltInput label={`Alt text for ${key}`} value={media.bundledAlts[key]} onSave={(v) => run(() => api.rpc('cms_set_image_alt', { p_image_key: key, p_alt_text: v }))} />
                <span className="muted small">{media.bundledUsage[key] ? `Used ${media.bundledUsage[key]}×` : 'Not used by articles'}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
