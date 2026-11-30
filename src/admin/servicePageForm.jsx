import { useState } from 'react';
import { Field } from './forms';
import { setField } from './formUtils';
import { Notice } from './ui';
import {
  ADDABLE_TYPES, SECTION_TYPES, builtinSection, isAddedSection, newSection, sectionFields,
} from '../data/servicePageSections';

// The service page's sections, in page order: open one to edit its text,
// move it, add a new one. Built-in sections can't be removed (an
// administrator can hide them); added sections can be removed by anyone who
// edits the page. The database enforces the same rules.

const oneLine = (t) => String(t ?? '').replace(/\s*\n\s*/g, ' ').trim();
function sectionSummary(s) {
  return oneLine(s.heading || [s.kicker, s.statement].filter(Boolean).join(' ') || s.text || s.caption
    || s.title || s.subtitle || s.imageAlt || '');
}
const TAIL = ['details', 'quote', 'aftercare', 'faq', 'insights'];

// Field definitions for one section: alt-text labels per photo, and lists
// tied to photos/icons marked fixed.
function fieldFor(f, def) {
  if (f.kind === 'alts') return { ...f, altLabels: def?.alts };
  if (f.kind === 'list' && def?.counts?.[f.key]) return { ...f, fixed: true };
  return f;
}

export function SectionsEditor({ pageKey, sections, onChange, ctx, disabled, isAdmin }) {
  const [open, setOpen] = useState(null);
  const [addType, setAddType] = useState(ADDABLE_TYPES[0]);
  // Default insert position: after the last section before the shared page
  // parts (details, quote form, FAQs...), where new copy usually belongs.
  const firstTail = sections.findIndex((s) => TAIL.includes(s.type));
  const [addAfter, setAddAfter] = useState(null);
  const after = addAfter ?? (firstTail > 0 ? firstTail - 1 : sections.length - 1);

  const set = (i, s) => onChange(sections.map((x, j) => (j === i ? s : x)));
  const moveTo = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= sections.length) return;
    const next = [...sections];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const add = () => {
    const s = newSection(addType, sections.map((x) => x.id));
    const next = [...sections];
    next.splice(after + 1, 0, s);
    onChange(next);
    setOpen(s.id);
    setAddAfter(null);
  };

  return (
    <div>
      <ol className="sections" aria-label="Page sections in order">
        {sections.map((s, i) => {
          const def = builtinSection(pageKey, s.id);
          const type = SECTION_TYPES[s.type];
          const added = isAddedSection(s);
          const isOpen = open === s.id;
          const fields = sectionFields(pageKey, s);
          const label = def?.label ?? type?.label ?? s.type;
          return (
            <li key={s.id} className={`list-item section-item${isOpen ? ' is-open' : ''}${s.hidden ? ' is-hidden' : ''}`}>
              <div className="list-item__head">
                <button type="button" className="list-item__toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)}>
                  <span className="list-item__index">{i + 1}</span>
                  <span className="section-item__text">
                    <span className="section-item__label">{label}</span>
                    <span className="section-item__summary">{sectionSummary(s) || type?.label}</span>
                  </span>
                </button>
                <span className="badges">
                  {added && <span className="badge badge--draft">Added</span>}
                  {s.hidden && <span className="badge">Hidden</span>}
                </span>
                {!disabled && (
                  <span className="row-actions">
                    <button type="button" className="icon-btn" onClick={() => moveTo(i, -1)} disabled={i === 0} aria-label={`Move ${label} up`}>↑</button>
                    <button type="button" className="icon-btn" onClick={() => moveTo(i, 1)} disabled={i === sections.length - 1} aria-label={`Move ${label} down`}>↓</button>
                    {isAdmin && !added && (
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => set(i, toggleHidden(s))}>{s.hidden ? 'Show' : 'Hide'}</button>
                    )}
                    {added && (
                      <button type="button" className="icon-btn danger" aria-label={`Remove ${label}`}
                        onClick={() => { if (window.confirm(`Remove "${sectionSummary(s) || label}" from the page?`)) onChange(sections.filter((_, j) => j !== i)); }}>×</button>
                    )}
                  </span>
                )}
              </div>
              {isOpen && (
                <div className="list-item__body">
                  {type?.description && <p className="field-hint section-item__hint">{type.description}</p>}
                  {s.hidden && (
                    <Notice tone="info">Hidden: this section is not shown on the page. {isAdmin ? 'Use "Show" to bring it back.' : 'An administrator can show it again.'}</Notice>
                  )}
                  {fields.map((f) => (
                    <Field key={f.key} field={fieldFor(f, def)} value={s[f.key]} ctx={ctx} disabled={disabled} idPrefix={`${s.id}-`}
                      onChange={(v) => set(i, setField(s, f, v))} />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {!disabled && (
        <div className="add-section">
          <div className="field">
            <label className="field-label" htmlFor="add-type">Add a section</label>
            <select id="add-type" className="input" value={addType} onChange={(e) => setAddType(e.target.value)}>
              {ADDABLE_TYPES.map((k) => <option key={k} value={k}>{SECTION_TYPES[k].label}: {SECTION_TYPES[k].description}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="add-after">Position</label>
            <select id="add-after" className="input" value={after} onChange={(e) => setAddAfter(Number(e.target.value))}>
              <option value={-1}>At the top, under the hero</option>
              {sections.map((s, i) => (
                <option key={s.id} value={i}>After {i + 1}. {builtinSection(pageKey, s.id)?.label ?? SECTION_TYPES[s.type]?.label}{sectionSummary(s) ? `: ${sectionSummary(s).slice(0, 50)}` : ''}</option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-sm" onClick={add}>Add section</button>
        </div>
      )}
    </div>
  );
}

function toggleHidden(s) {
  const next = { ...s };
  if (s.hidden) delete next.hidden; else next.hidden = true;
  return next;
}

// ── Heading outline: the page's H1/H2/H3 structure as it will be published ──
function headingOutline(pageKey, page, details, faqs) {
  const out = [{ level: 1, text: oneLine(`${page.hero?.eyebrow ?? ''} ${page.hero?.headline ?? ''}`) }];
  const h = (level, t) => out.push({ level, text: oneLine(t) });
  for (const s of (page.sections ?? []).filter((x) => !x.hidden)) {
    switch (s.type) {
      case 'intro': h(2, [s.kicker, s.statement].filter(Boolean).join(' ')); break;
      case 'process': h(2, s.heading); (s.steps ?? []).forEach((st) => h(3, st.title)); break;
      case 'content': h(2, s.heading); (s.blocks ?? []).filter((b) => b.kind === 'subheading').forEach((b) => h(3, b.text)); break;
      case 'textBreak': if (!(pageKey === 'wraps' && s.id === 'brand')) h(2, s.heading); break;
      case 'cards': h(2, s.heading); (s.items ?? []).forEach((it) => h(3, it.title)); break;
      case 'filmLayers': h(2, s.heading); (s.layers ?? []).forEach((l) => h(3, l.name)); break;
      case 'coverageExplorer': h(2, s.heading); h(3, s.zones?.[0]?.title); break;
      case 'imageBanner': if (pageKey === 'starlight' && s.text) h(2, s.text); break;
      case 'quote': h(2, s.title || 'Start Your Build'); break;
      case 'details': if (details) { h(2, details.heading); (details.items ?? []).forEach((it) => h(3, it.heading)); } break;
      case 'faq': if (faqs?.length) h(2, s.heading); break;
      case 'captionedGallery': case 'widget': case 'beforeAfter': case 'cta': case 'aftercare': case 'insights':
        h(2, s.heading); break;
      default: break;
    }
  }
  return out;
}

export function HeadingOutline({ pageKey, page, details, faqs }) {
  const items = headingOutline(pageKey, page, details, faqs);
  const seen = new Map();
  items.forEach((x) => seen.set(x.text.toLowerCase(), (seen.get(x.text.toLowerCase()) ?? 0) + 1));
  const empty = items.filter((x) => !x.text).length;
  const dupes = [...seen].filter(([t, n]) => t && n > 1).map(([t]) => t);
  return (
    <section className="card" aria-labelledby="outline-heading">
      <h2 id="outline-heading" className="card-title">Heading outline</h2>
      <ol className="outline">
        {items.map((x, i) => (
          <li key={i} className={`outline__item outline__item--h${x.level}`}>
            <span className="outline__tag">H{x.level}</span>
            <span className={x.text ? '' : 'danger'}>{x.text || '(empty)'}</span>
          </li>
        ))}
      </ol>
      {empty > 0 && <p className="field-warning">{empty} heading{empty > 1 ? 's are' : ' is'} empty.</p>}
      {dupes.length > 0 && <p className="field-warning">Repeated heading{dupes.length > 1 ? 's' : ''}: {dupes.join(', ')}.</p>}
      <p className="field-hint top-gap">Unsaved changes included. The quote form’s step headings are not listed.</p>
    </section>
  );
}
