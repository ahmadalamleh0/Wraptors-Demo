import { useMemo } from 'react';
import { CONFIG } from './config';
import { DESC_PX, TITLE_PX, descWidth, meterTone, seoWarnings, titleWidth, truncate } from './seoRules';

function Counter({ value, min, max, px, maxPx }) {
  const tone = meterTone(value.length, min, max);
  return <span className={`counter counter--${tone}`}>{value.length} characters · {px}/{maxPx}px</span>;
}

export function SeoPanel({ type, data, seo, path, others, selfId, onField, canEdit }) {
  const title = data[seo.title] ?? '';
  const desc = data[seo.description] ?? '';
  const url = `${CONFIG.siteUrl}${path ?? '/'}`;
  const warnings = useMemo(() => seoWarnings({ type, data, seo, others, selfId }), [type, data, seo, others, selfId]);

  return (
    <section className="card seo-panel" aria-labelledby="seo-heading">
      <h2 id="seo-heading" className="card-title">Search appearance</h2>

      <div className="serp" aria-label="Search result preview">
        <div className="serp__site">Wraptors Dubai</div>
        <div className="serp__url">{url.replace(/^https:\/\//, '').replace(/\/$/, '').replace(/\//g, ' › ')}</div>
        <div className="serp__title">{truncate(title || 'Untitled', TITLE_PX, titleWidth)}</div>
        <div className="serp__desc">{truncate(desc || 'No description yet.', DESC_PX, descWidth)}</div>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="seo-title">SEO title</label>
        <input id="seo-title" className="input" value={title} disabled={!canEdit(seo.title)} onChange={(e) => onField(seo.title, e.target.value)} />
        <Counter value={title} min={30} max={60} px={titleWidth(title)} maxPx={TITLE_PX} />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="seo-desc">Meta description</label>
        <textarea id="seo-desc" className="input" rows={3} value={desc} disabled={!canEdit(seo.description)} onChange={(e) => onField(seo.description, e.target.value)} />
        <Counter value={desc} min={120} max={160} px={descWidth(desc)} maxPx={DESC_PX} />
      </div>

      {(seo.ogTitle || seo.canonical || seo.noindex) && (
        <details className="advanced">
          <summary>Social sharing, canonical and indexing</summary>
          {seo.ogTitle && (
            <div className="field">
              <label className="field-label" htmlFor="seo-ogt">Social title <span className="muted">(optional)</span></label>
              <input id="seo-ogt" className="input" placeholder={title} value={data[seo.ogTitle] ?? ''} disabled={!canEdit(seo.ogTitle)} onChange={(e) => onField(seo.ogTitle, e.target.value, true)} />
              <p className="field-hint">Shown when the page is shared. Leave empty to use the SEO title.</p>
            </div>
          )}
          {seo.ogDescription && (
            <div className="field">
              <label className="field-label" htmlFor="seo-ogd">Social description <span className="muted">(optional)</span></label>
              <textarea id="seo-ogd" className="input" rows={2} placeholder={desc} value={data[seo.ogDescription] ?? ''} disabled={!canEdit(seo.ogDescription)} onChange={(e) => onField(seo.ogDescription, e.target.value, true)} />
            </div>
          )}
          {seo.canonical && (
            <div className="field">
              <label className="field-label" htmlFor="seo-can">Canonical URL <span className="muted">(optional)</span></label>
              <input id="seo-can" className="input" placeholder={`${CONFIG.siteUrl}${path ?? ''}`} value={data[seo.canonical] ?? ''} disabled={!canEdit(seo.canonical)} onChange={(e) => onField(seo.canonical, e.target.value.trim(), true)} />
              <p className="field-hint">Only when this page duplicates another page. Leave empty to use this page's own address.</p>
            </div>
          )}
          {seo.noindex && (
            <label className="check">
              <input type="checkbox" checked={Boolean(data[seo.noindex])} disabled={!canEdit(seo.noindex)}
                onChange={(e) => {
                  if (e.target.checked && !window.confirm('Hide this page from search engines? It stays live but drops out of Google and the sitemap.')) return;
                  onField(seo.noindex, e.target.checked || undefined, true);
                }} />
              <span>Hide from search engines (noindex)</span>
            </label>
          )}
        </details>
      )}

      {warnings.length > 0 ? (
        <ul className="seo-warnings">
          {warnings.map((w, i) => <li key={i} className={`seo-warning seo-warning--${w.tone}`}>{w.text}</li>)}
        </ul>
      ) : <p className="seo-ok">No SEO issues found.</p>}
    </section>
  );
}
