import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '../context';
import { CONFIG } from '../config';
import { SCHEMAS, newArticle } from '../schemas';
import { TYPES, FIXED_ROUTES, ROUTE_PREFIX } from '../types';
import { Field } from '../forms';
import { useOptions, withLibraryAlt } from '../formUtils';
import { SeoPanel } from '../seo';
import { seoWarnings } from '../seoRules';
import { Modal, Notice, PageHeader, Spinner, StateBadge } from '../ui';
import { errorText, formatDate } from '../format';
import History from './History';
import PreviewModal from './PreviewModal';
import ServicePageEditor from './ServicePageEditor';

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’"]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

// Service pages have their own editor (the page plus its FAQs, "in Dubai"
// section and SEO in one screen); every other type uses the record editor.
export default function Editor({ isNew = false }) {
  const { type } = useParams();
  return type === 'service_page' && !isNew ? <ServicePageEditor /> : <RecordEditor isNew={isNew} />;
}

function RecordEditor({ isNew }) {
  const { type, id } = useParams();
  const navigate = useNavigate();
  const { api, run, isAdmin, confirmPublish } = useApp();
  const schema = SCHEMAS[type];
  const meta = TYPES[type];

  const [rec, setRec] = useState(null);
  const [data, setData] = useState(null);
  const [saved, setSaved] = useState(null);
  const [lists, setLists] = useState({});
  const [media, setMedia] = useState(null);
  const [overview, setOverview] = useState([]);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [panel, setPanel] = useState(null); // 'history' | 'preview' | 'slug' | 'conflict'
  const [newSlug, setNewSlug] = useState('');

  const loadRecord = useCallback(async () => {
    const r = await api.rpc('cms_get_record', { p_id: id });
    setRec(r); setData(r.data); setSaved(r.data);
    return r;
  }, [api, id]);
  const reloadMedia = useCallback(async () => setMedia(await api.rpc('cms_list_media')), [api]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [art, cats, locs, focus, med, ov] = await Promise.all(
          ['article', 'article_category', 'location', 'focus_page'].map((t) => api.rpc('cms_list_records', { p_type: t }))
            .concat([api.rpc('cms_list_media'), api.rpc('cms_seo_overview')]),
        );
        if (cancelled) return;
        setLists({ article: art, article_category: cats, location: locs, focus_page: focus });
        setMedia(med); setOverview(ov);
        if (isNew) {
          const blank = newArticle(cats, locs);
          setRec({ policy: { canEdit: true, allFieldsEditable: true, canRemoveListItems: true }, state: 'draft' });
          setData(blank); setSaved(null);
        } else {
          await loadRecord();
        }
      } catch (e) {
        if (!cancelled) setLoadError(errorText(e));
      }
    })();
    return () => { cancelled = true; };
  }, [api, id, isNew, loadRecord]);

  const dirty = data && JSON.stringify(data) !== JSON.stringify(saved);
  useEffect(() => {
    if (!dirty) return undefined;
    const onLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  const options = useOptions(lists);
  const routes = useMemo(() => new Set([
    ...FIXED_ROUTES,
    ...(lists.article ?? []).map((r) => `/learn/${r.key}/`),
    ...(lists.article_category ?? []).map((r) => `/learn/category/${r.key}/`),
    ...(lists.location ?? []).map((r) => `/areas/${r.key}/`),
    ...(lists.focus_page ?? []).map((r) => `/services/${r.key}/`),
  ]), [lists]);

  if (!schema) return <Notice tone="error" title="Unknown content type" />;
  if (loadError) return <Notice tone="error" title="Could not open this item">{loadError}</Notice>;
  if (!data || !rec) return <Spinner />;

  const policy = rec.policy ?? {};
  const keyField = policy.keyField ?? (type === 'article' ? 'slug' : null);
  const adminOnlyNow = (key) => !isAdmin && (key === 'noindex' || (type === 'focus_page' && key === 'published' && rec.data?.published === true));
  const canEditField = (key) => Boolean(policy.canEdit) && key !== keyField && !adminOnlyNow(key)
    && (policy.allFieldsEditable || (policy.editorFields ?? []).includes(key));
  const lockedTop = new Set([...Object.keys(data), ...schema.groups.flatMap((g) => g.fields.map((f) => f.key))].filter((k) => !canEditField(k)));
  const libraryAlt = (key) => media?.bundledAlts?.[key] || media?.uploads?.find((u) => u.key === key)?.altText || '';
  const ctx = { api, run, media, reloadMedia, options, routes, selfKey: rec.key ?? data.slug, lockedTop, libraryAlt };
  const allTopFields = schema.groups.flatMap((g) => g.fields);
  const setTop = (field, value) => setData((d) => {
    let next = { ...d };
    if (field.optional && (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length))) delete next[field.key];
    else next[field.key] = value;
    if (field.kind === 'image') next = withLibraryAlt(next, field, allTopFields, value, ctx);
    return next;
  });
  const onSeoField = (key, value, optional) => setTop({ key, optional }, value);

  const path = isNew ? `/learn/${data.slug || '…'}/` : (rec.path ?? (type === 'page_seo' ? rec.key : null));
  const title = (schema.titleKey && data[schema.titleKey]) || rec.key || 'New article';
  const warnings = schema.seo ? seoWarnings({ type, data, seo: schema.seo, others: overview, selfId: rec.id }) : [];

  async function save() {
    setBusy(true); setMessage(null);
    try {
      if (isNew) {
        if (!data.slug) throw new Error('Give the article a URL slug.');
        const r = await run(() => api.rpc('cms_create', { p_type: type, p_data: { ...data, seoTitle: data.seoTitle || data.title } }));
        navigate(`/content/${type}/${r.id}`, { replace: true });
        return;
      }
      const r = await run(() => api.rpc('cms_save', { p_record_id: rec.id, p_data: data, p_expected_revision: rec.revisionId }));
      await loadRecord();
      setMessage({ tone: 'success', text: r.changed ? 'Saved. The change goes live when it is published.' : 'Nothing to save.' });
    } catch (e) {
      if (e.conflict) setPanel('conflict');
      else setMessage({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function act(label, op, after) {
    setBusy(true); setMessage(null);
    try {
      const r = await run(op);
      if (after) await after(r);
      else await loadRecord();
      setMessage({ tone: 'success', text: label });
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const publishThis = async () => {
    if (!(await confirmPublish())) return;
    act('Publish requested. The website rebuilds with this change.', () => api.publish([rec.id], ''));
  };
  const archive = () => window.confirm('Archive this item? It is removed from the website at the next publish, and can be restored.')
    && act('Archived. It leaves the website at the next publish.', () => api.rpc('cms_archive', { p_record_id: rec.id, p_expected_revision: rec.revisionId }));
  const unarchive = () => act('Restored from the archive.', () => api.rpc('cms_unarchive', { p_record_id: rec.id, p_expected_revision: rec.revisionId }));
  const remove = () => window.confirm('Delete this item permanently? Its history is kept, but it can only come back through a snapshot restore.')
    && act('Deleted.', () => api.rpc('cms_delete', { p_record_id: rec.id, p_expected_revision: rec.revisionId }), () => navigate(`/content/${type}`));

  async function changeSlug() {
    const s = slugify(newSlug);
    if (!s) return;
    setPanel(null);
    await act(rec.liveRevisionId != null ? `URL changed. A 301 redirect from ${rec.path} is created and published together with this change.` : 'URL changed.',
      () => api.rpc('cms_change_slug', { p_record_id: rec.id, p_new_key: s, p_expected_revision: rec.revisionId }));
  }

  const actions = (
    <>
      {meta.previewable && <button type="button" className="btn" onClick={() => setPanel('preview')}>Preview</button>}
      {!isNew && <button type="button" className="btn" onClick={() => setPanel('history')}>History</button>}
      {!isNew && rec.pending && !dirty && <button type="button" className="btn" disabled={busy} onClick={publishThis}>Publish</button>}
      <button type="button" className="btn btn-primary" disabled={busy || !dirty || !policy.canEdit} onClick={save}>{busy ? 'Saving…' : isNew ? 'Create draft' : 'Save'}</button>
    </>
  );

  return (
    <div className="editor">
      <PageHeader
        back={<Link className="back-link" to={`/content/${type}`}>← {meta.label}</Link>}
        title={title}
        subtitle={(
          <span className="row wrap">
            {!isNew && <StateBadge state={rec.state} pending={rec.pending} live={rec.liveRevisionId != null} />}
            {isNew && <span className="badge badge--draft">New</span>}
            {dirty && <span className="badge badge--unsaved">Unsaved changes</span>}
            {path && <code>{path}</code>}
            {!isNew && rec.liveRevisionId != null && path && path.startsWith('/') && (
              <a className="muted" href={`${CONFIG.siteUrl}${path}`} target="_blank" rel="noreferrer">View live page ↗</a>
            )}
          </span>
        )}
        actions={actions}
      />
      {!isNew && <p className="muted small">Last saved {formatDate(rec.updatedAt)} by {rec.updatedBy}</p>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!policy.canEdit && <Notice tone="info">Only an administrator can change this item.</Notice>}
      <datalist id="cms-routes">{[...routes].map((r) => <option key={r} value={r} />)}</datalist>

      <div className="editor-grid">
        <div className="editor-main">
          {isNew && (
            <section className="card">
              <h2 className="card-title">Address</h2>
              <div className="field">
                <label className="field-label" htmlFor="new-slug">URL slug</label>
                <div className="row">
                  <span className="muted">/learn/</span>
                  <input id="new-slug" className="input" value={data.slug} onChange={(e) => setData((d) => ({ ...d, slug: slugify(e.target.value) }))} />
                  <button type="button" className="btn btn-sm" onClick={() => setData((d) => ({ ...d, slug: slugify(d.title) }))}>From title</button>
                </div>
              </div>
            </section>
          )}
          {schema.rootList && (
            <section className="card">
              <Field field={{ key: '__root', kind: 'list', ...schema.rootList }} value={data} ctx={ctx}
                disabled={!policy.canEdit} canRemove={policy.canRemoveListItems !== false} onChange={setData} />
              {policy.canRemoveListItems === false && <p className="field-hint">Removing a question needs an administrator.</p>}
            </section>
          )}
          {schema.groups.map((g) => (
            <section className="card" key={g.title}>
              <h2 className="card-title">{g.title}</h2>
              {g.fields.map((f) => (
                <Field key={f.key} field={f} value={data[f.key]} ctx={ctx} disabled={!canEditField(f.key)}
                  canRemove={policy.canRemoveListItems !== false} onChange={(v) => setTop(f, v)} />
              ))}
            </section>
          ))}
        </div>

        <aside className="editor-side">
          {schema.seo && (
            <SeoPanel type={type} data={data} seo={schema.seo} path={path} others={overview} selfId={rec.id}
              onField={onSeoField} canEdit={(k) => (isNew ? true : canEditField(k))} />
          )}
          {!isNew && (
            <section className="card">
              <h2 className="card-title">Item</h2>
              {ROUTE_PREFIX[type] && (
                <div className="stack-sm">
                  <div className="muted small">Address</div>
                  <code>{rec.path}</code>
                  {policy.canChangeKey
                    ? <button type="button" className="btn btn-sm" onClick={() => { setNewSlug(rec.key); setPanel('slug'); }} disabled={dirty}>Change URL…</button>
                    : <p className="field-hint">Only an administrator can change this address.</p>}
                </div>
              )}
              <div className="row wrap top-gap">
                {rec.state === 'archived'
                  ? <button type="button" className="btn btn-sm" onClick={unarchive} disabled={busy}>Restore from archive</button>
                  : policy.canArchive && <button type="button" className="btn btn-sm" onClick={archive} disabled={busy || dirty}>Archive</button>}
                {policy.canDelete && <button type="button" className="btn btn-sm btn-danger" onClick={remove} disabled={busy}>Delete</button>}
              </div>
              {warnings.length > 0 && <p className="field-hint top-gap">{warnings.length} SEO note{warnings.length > 1 ? 's' : ''} above.</p>}
            </section>
          )}
        </aside>
      </div>

      {panel === 'history' && (
        <History recordId={rec.id} current={rec} onClose={() => setPanel(null)} isAdmin={isAdmin}
          onRestored={async (text) => { await loadRecord(); setPanel(null); setMessage({ tone: 'success', text }); }} />
      )}
      {panel === 'preview' && <PreviewModal type={type} recordKey={rec.key ?? data.slug} data={data} onClose={() => setPanel(null)} />}
      {panel === 'slug' && (
        <Modal title="Change URL" onClose={() => setPanel(null)} footer={(
          <><button type="button" className="btn" onClick={() => setPanel(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={changeSlug} disabled={!slugify(newSlug) || slugify(newSlug) === rec.key}>Change URL</button></>
        )}>
          <div className="field">
            <label className="field-label" htmlFor="slug-input">New slug</label>
            <div className="row"><span className="muted">{ROUTE_PREFIX[type]}</span>
              <input id="slug-input" className="input" value={newSlug} onChange={(e) => setNewSlug(e.target.value)} /></div>
            <p className="field-hint">New address: <code>{ROUTE_PREFIX[type]}{slugify(newSlug) || '…'}/</code></p>
          </div>
          {rec.liveRevisionId != null
            ? <Notice tone="info">This page is live. A permanent (301) redirect from <code>{rec.path}</code> to the new address is created, and links to it from other content are updated. Both go live when you publish.</Notice>
            : <Notice tone="info">This page has never been published, so no redirect is needed.</Notice>}
        </Modal>
      )}
      {panel === 'conflict' && (
        <Modal title="Someone else saved first" onClose={() => setPanel(null)} footer={(
          <><button type="button" className="btn" onClick={() => setPanel(null)}>Keep editing</button>
            <button type="button" className="btn btn-primary" onClick={async () => { await loadRecord(); setPanel(null); }}>Load their version</button></>
        )}>
          <p>This item was changed by someone else after you opened it, so your save was not applied. Load their version (your unsaved changes are lost), or keep editing and copy your text somewhere first.</p>
        </Modal>
      )}
    </div>
  );
}
