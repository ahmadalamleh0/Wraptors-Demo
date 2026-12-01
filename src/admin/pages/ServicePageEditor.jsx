import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../context';
import { CONFIG } from '../config';
import { SCHEMAS } from '../schemas';
import { FIXED_ROUTES, TYPES } from '../types';
import { Field } from '../forms';
import { BUNDLED_IMAGE_KEYS, setField, useOptions } from '../formUtils';
import { SeoPanel } from '../seo';
import { HeadingOutline, SectionsEditor } from '../servicePageForm';
import { Modal, Notice, PageHeader, Spinner, StateBadge } from '../ui';
import { errorText, formatDate } from '../format';
import History from './History';
import PreviewModal from './PreviewModal';
import { HERO_FIELDS, SERVICE_PAGE_DEFS, validateServicePage } from '../../data/servicePageSections';

// One screen for a whole service page: the page record (hero + sections)
// together with the records that also appear on it, each saved as its own
// versioned record: the FAQs, the "in Dubai" section (five core pages) and
// the page's SEO title/description. Save saves whichever of them changed;
// Publish publishes those with unpublished changes.
const PARTS = ['page', 'details', 'faqs', 'seo'];
const PART_LABEL = { page: 'the page', details: 'the "in Dubai" section', faqs: 'the FAQs', seo: 'the SEO title and description' };
const json = (v) => JSON.stringify(v);
const isDirty = (p) => p && json(p.data) !== json(p.saved);

export default function ServicePageEditor() {
  const { id } = useParams();
  const { api, run, isAdmin, confirmPublish } = useApp();
  const [parts, setParts] = useState(null);
  const [lists, setLists] = useState({});
  const [media, setMedia] = useState(null);
  const [overview, setOverview] = useState([]);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [panel, setPanel] = useState(null); // 'history' | 'preview'
  const [conflict, setConflict] = useState(null); // part name

  // Loads the page and its companion records. `keep` lists parts whose
  // unsaved edits should survive the reload (after a partial save).
  const loadParts = useCallback(async (keep = {}) => {
    const page = await api.rpc('cms_get_record', { p_id: id });
    const [details, faqs, seo] = await Promise.all(['service_details', 'service_faqs', 'page_seo']
      .map((t) => api.rpc('cms_list_records', { p_type: t })));
    const find = (rows, key) => rows.find((r) => r.key === key && r.state !== 'archived')?.id;
    const ids = { page: id, details: find(details, page.key), faqs: find(faqs, page.key), seo: find(seo, `/services/${page.key}/`) };
    const next = {};
    await Promise.all(Object.entries(ids).filter(([, v]) => v).map(async ([name, recId]) => {
      const r = name === 'page' ? page : await api.rpc('cms_get_record', { p_id: recId });
      next[name] = keep[name] ? { ...keep[name] } : { rec: r, data: r.data, saved: r.data };
    }));
    setParts(next);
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
        await loadParts();
      } catch (e) {
        if (!cancelled) setLoadError(errorText(e));
      }
    })();
    return () => { cancelled = true; };
  }, [api, loadParts]);

  const dirty = parts && PARTS.some((n) => isDirty(parts[n]));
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
  const imageKeys = useMemo(() => new Set([...BUNDLED_IMAGE_KEYS, ...(media?.uploads ?? []).map((u) => u.key)]), [media]);
  const key = parts?.page.rec.key;
  const problems = useMemo(() => (parts ? validateServicePage(key, parts.page.data, { routes, imageKeys }) : []),
    [parts, key, routes, imageKeys]);

  if (loadError) return <Notice tone="error" title="Could not open this page">{loadError}</Notice>;
  if (!parts) return <Spinner />;

  const { page, details, faqs, seo } = parts;
  const def = SERVICE_PAGE_DEFS[key];
  const rec = page.rec;
  const setPart = (name, update) => setParts((p) => ({ ...p, [name]: { ...p[name], data: update(p[name].data) } }));
  const canEdit = (part) => Boolean(part?.rec.policy?.canEdit);
  const canEditField = (part, k) => canEdit(part)
    && (part.rec.policy.allFieldsEditable || (part.rec.policy.editorFields ?? []).includes(k));
  const libraryAlt = (k) => media?.bundledAlts?.[k] || media?.uploads?.find((u) => u.key === k)?.altText || '';
  const ctx = { api, run, media, reloadMedia, options, routes, selfKey: key, lockedTop: new Set(), libraryAlt };
  const pending = PARTS.filter((n) => parts[n]?.rec.pending);
  const heroFields = HERO_FIELDS.filter((f) => f.key !== 'imageAlt' || def?.heroImage !== false);

  async function save() {
    if (problems.length) {
      setMessage({ tone: 'error', text: 'Nothing was saved. Fix the problems listed under "Check before saving" first.' });
      return;
    }
    setBusy(true); setMessage(null);
    const keep = {};
    let failed = null;
    for (const name of PARTS) {
      const p = parts[name];
      if (!isDirty(p)) continue;
      if (failed) { keep[name] = p; continue; }
      try {
        await run(() => api.rpc('cms_save', { p_record_id: p.rec.id, p_data: p.data, p_expected_revision: p.rec.revisionId }));
      } catch (e) {
        failed = { name, error: e };
        keep[name] = p;
      }
    }
    try {
      await loadParts(keep);
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) });
    }
    if (failed?.error.conflict) setConflict(failed.name);
    else if (failed) setMessage({ tone: 'error', text: `Could not save ${PART_LABEL[failed.name]}: ${errorText(failed.error)}` });
    else setMessage({ tone: 'success', text: 'Saved as a draft. Nothing changes on the website until it is published.' });
    setBusy(false);
  }

  async function publish() {
    if (!(await confirmPublish())) return;
    setBusy(true); setMessage(null);
    try {
      await run(() => api.publish(pending.map((n) => parts[n].rec.id), ''));
      await loadParts();
      setMessage({ tone: 'success', text: 'Publish requested. The website rebuilds with these changes.' });
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const actions = (
    <>
      <button type="button" className="btn" onClick={() => setPanel('preview')}>Preview</button>
      <button type="button" className="btn" onClick={() => setPanel('history')}>History</button>
      {pending.length > 0 && !dirty && <button type="button" className="btn" disabled={busy} onClick={publish}>Publish</button>}
      <button type="button" className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : 'Save draft'}</button>
    </>
  );

  return (
    <div className="editor">
      <PageHeader
        back={<Link className="back-link" to="/content/service_page">← {TYPES.service_page.label}</Link>}
        title={page.data.serviceName || key}
        subtitle={(
          <span className="row wrap">
            <StateBadge state={rec.state} pending={pending.length > 0} live={rec.liveRevisionId != null} />
            {dirty && <span className="badge badge--unsaved">Unsaved changes</span>}
            <code>{rec.path}</code>
            <a className="muted" href={`${CONFIG.siteUrl}${rec.path}`} target="_blank" rel="noreferrer">View live page ↗</a>
          </span>
        )}
        actions={actions}
      />
      <p className="muted small">Page last saved {formatDate(rec.updatedAt)} by {rec.updatedBy}</p>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!canEdit(page) && <Notice tone="info">Only an administrator can change this page.</Notice>}

      <div className="editor-grid">
        <div className="editor-main">
          <section className="card">
            <h2 className="card-title">Hero</h2>
            {heroFields.map((f) => (
              <Field key={f.key} field={f} value={page.data.hero?.[f.key]} ctx={ctx} disabled={!canEdit(page)} idPrefix="hero-"
                onChange={(v) => setPart('page', (d) => ({ ...d, hero: setField(d.hero ?? {}, f, v) }))} />
            ))}
            <Field field={{ key: 'serviceName', label: 'Service name', kind: 'text',
              hint: 'The page’s name in the CMS; also the service name in structured data on pages without an "in Dubai" section.' }}
              value={page.data.serviceName} ctx={ctx} disabled={!canEdit(page)}
              onChange={(v) => setPart('page', (d) => ({ ...d, serviceName: v }))} />
          </section>

          <section className="card">
            <h2 className="card-title">Page sections</h2>
            <p className="field-hint section-intro">
              In page order. Open a section to edit its headings, text and photo descriptions. Use the arrows to move sections.
              {isAdmin ? ' "Hide" takes a built-in section off the page without deleting it.' : ' Built-in sections can be edited and moved; an administrator can hide them.'}
            </p>
            <SectionsEditor pageKey={key} sections={page.data.sections ?? []} ctx={ctx} disabled={!canEdit(page)} isAdmin={isAdmin}
              onChange={(sections) => setPart('page', (d) => ({ ...d, sections }))} />
          </section>

          {faqs && (
            <section className="card" id="faqs">
              <h2 className="card-title">FAQs</h2>
              <Field field={{ key: '__faqs', kind: 'list', ...SCHEMAS.service_faqs.rootList }} value={faqs.data} ctx={ctx}
                disabled={!canEdit(faqs)} canRemove={faqs.rec.policy.canRemoveListItems !== false}
                onChange={(v) => setPart('faqs', () => v)} />
              {faqs.rec.policy.canRemoveListItems === false && <p className="field-hint">Removing a question needs an administrator.</p>}
            </section>
          )}

          {details && (
            <section className="card" id="details">
              <h2 className="card-title">"In Dubai" section</h2>
              {SCHEMAS.service_details.groups.flatMap((g) => g.fields).map((f) => (
                <Field key={f.key} field={f} value={details.data[f.key]} ctx={{ ...ctx, lockedTop: new Set(canEditField(details, f.key) ? [] : [f.key]) }}
                  disabled={!canEditField(details, f.key)} idPrefix="details-"
                  onChange={(v) => setPart('details', (d) => setField(d, f, v))} />
              ))}
            </section>
          )}
        </div>

        <aside className="editor-side">
          {seo && (
            <SeoPanel type="page_seo" data={seo.data} seo={SCHEMAS.page_seo.seo} path={rec.path} others={overview} selfId={seo.rec.id}
              onField={(k, v) => setPart('seo', (d) => ({ ...d, [k]: v }))} canEdit={(k) => canEditField(seo, k)} />
          )}
          <section className="card" aria-labelledby="checks-heading">
            <h2 id="checks-heading" className="card-title">Check before saving</h2>
            {problems.length === 0
              ? <p className="seo-ok">No problems found.</p>
              : <ul className="seo-warnings">{problems.map((p, i) => <li key={i} className="seo-warning seo-warning--bad">{p.replace(/^service page [a-z-]+:?\s*/, '')}</li>)}</ul>}
          </section>
          <HeadingOutline pageKey={key} page={page.data} details={details?.data} faqs={faqs?.data} />
        </aside>
      </div>

      {panel === 'history' && (
        <History recordId={rec.id} current={rec} onClose={() => setPanel(null)} isAdmin={isAdmin}
          onRestored={async (text) => { await loadParts(); setPanel(null); setMessage({ tone: 'success', text }); }} />
      )}
      {panel === 'preview' && (
        <PreviewModal type="service_page" recordKey={key} onClose={() => setPanel(null)}
          data={{ page: page.data, details: details?.data, faqs: faqs?.data }} />
      )}
      {conflict && (
        <Modal title="Someone else saved first" onClose={() => setConflict(null)} footer={(
          <><button type="button" className="btn" onClick={() => setConflict(null)}>Keep editing</button>
            <button type="button" className="btn btn-primary" onClick={async () => {
              const keep = Object.fromEntries(PARTS.filter((n) => n !== conflict && isDirty(parts[n])).map((n) => [n, parts[n]]));
              await loadParts(keep); setConflict(null);
            }}>Load their version</button></>
        )}>
          <p>{PART_LABEL[conflict][0].toUpperCase() + PART_LABEL[conflict].slice(1)} was changed by someone else after you opened it, so your change to it was not saved. Load their version (your unsaved changes to it are lost), or keep editing and copy your text somewhere first.</p>
        </Modal>
      )}
    </div>
  );
}
