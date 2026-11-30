import { useState } from 'react';
import { Modal } from './ui';
import { errorText } from './format';
import { ACCEPTED_IMAGES, BUNDLED_IMAGE_KEYS, imageUrl, move, setField, uploadImage, withLibraryAlt } from './formUtils';
import { SERVICE_LABELS } from './types';

export function ImagePicker({ ctx, onPick, onClose }) {
  const [tab, setTab] = useState('site');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const uploads = ctx.media?.uploads ?? [];
  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setError('');
    try {
      const r = await uploadImage(file, ctx.api, ctx.run);
      await ctx.reloadMedia();
      onPick(r.key);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Choose an image" onClose={onClose} wide>
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'site'} className={`tab${tab === 'site' ? ' is-active' : ''}`} onClick={() => setTab('site')}>Site photos ({BUNDLED_IMAGE_KEYS.length})</button>
        <button type="button" role="tab" aria-selected={tab === 'uploads'} className={`tab${tab === 'uploads' ? ' is-active' : ''}`} onClick={() => setTab('uploads')}>Uploads ({uploads.length})</button>
        <label className="btn btn-sm btn-primary upload-btn">
          {busy ? 'Uploading…' : 'Upload new'}
          <input type="file" accept={ACCEPTED_IMAGES.join(',')} onChange={onFile} disabled={busy} hidden />
        </label>
      </div>
      {error && <p className="field-error">{error}</p>}
      <div className="image-grid">
        {(tab === 'site' ? BUNDLED_IMAGE_KEYS : uploads.map((u) => u.key)).map((key) => (
          <button type="button" key={key} className="image-tile" onClick={() => onPick(key)}>
            <img src={imageUrl(key, ctx.media, ctx.api)} alt="" loading="lazy" />
            <span>{key}</span>
          </button>
        ))}
        {tab === 'uploads' && uploads.length === 0 && <p className="muted">No uploads yet.</p>}
      </div>
    </Modal>
  );
}

// ── Inputs ────────────────────────────────────────────────────────────────────
function Label({ field, htmlFor, locked }) {
  return (
    <label className="field-label" htmlFor={htmlFor}>
      {field.label}
      {field.optional && <span className="muted"> (optional)</span>}
      {locked && <span className="lock" title="Only an administrator can change this"> · admin only</span>}
    </label>
  );
}

function ImageField({ field, value, onChange, disabled, ctx }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="image-field">
      {value ? <img className="image-field__thumb" src={imageUrl(value, ctx.media, ctx.api)} alt="" /> : <div className="image-field__thumb is-empty">No image</div>}
      <div className="stack-sm">
        <code className="muted">{value || '—'}</code>
        {!disabled && (
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>{value ? 'Change' : 'Choose image'}</button>
            {value && field.optional && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange('')}>Remove</button>}
          </div>
        )}
      </div>
      {open && <ImagePicker ctx={ctx} onClose={() => setOpen(false)} onPick={(k) => { onChange(k); setOpen(false); }} />}
    </div>
  );
}

function RouteInput({ id, value, onChange, disabled, ctx }) {
  return (
    <>
      <input id={id} className="input" list="cms-routes" value={value ?? ''} disabled={disabled}
        placeholder="/services/ppf/ or https://…" onChange={(e) => onChange(e.target.value)} />
      {value && !/^https:\/\//.test(value) && !ctx.routes.has(value) && (
        <p className="field-warning">Not a page on the site{ctx.routes.has(`${value}/`) ? ' (add the trailing "/")' : ''}.</p>
      )}
    </>
  );
}

function ListControls({ i, n, onMove, onRemove, canRemove, disabled }) {
  if (disabled) return null;
  return (
    <span className="row-actions">
      <button type="button" className="icon-btn" onClick={() => onMove(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
      <button type="button" className="icon-btn" onClick={() => onMove(i, 1)} disabled={i === n - 1} aria-label="Move down">↓</button>
      {canRemove && <button type="button" className="icon-btn danger" onClick={() => onRemove(i)} aria-label="Remove">×</button>}
    </span>
  );
}

function optionList(field, ctx) {
  if (Array.isArray(field.options)) {
    return field.options.map((o) => (typeof o === 'string' ? { value: o, label: SERVICE_LABELS[o] ?? o } : o));
  }
  return ctx.options[field.options] ?? [];
}

export function Field({ field, value, onChange, ctx, disabled, canRemove = true, idPrefix = '' }) {
  const id = `f-${idPrefix}${field.key}`;
  const locked = disabled && ctx.lockedTop?.has(field.key);
  const wrap = (input) => (
    <div className="field">
      <Label field={field} htmlFor={id} locked={locked} />
      {input}
      {field.hint && <p className="field-hint">{field.hint}</p>}
    </div>
  );

  switch (field.kind) {
    case 'text':
      return wrap(<input id={id} className="input" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} />);
    case 'textarea':
      return wrap(<textarea id={id} className="input" rows={field.rows ?? 3} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} />);
    case 'date':
      return wrap(<input id={id} type="date" className="input input--short" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} />);
    case 'number':
      return wrap(<input id={id} type="number" className="input input--short" value={value ?? ''} disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? (field.nullable ? null : 0) : Number(e.target.value))} />);
    case 'boolean':
      return (
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={Boolean(value)} disabled={disabled} onChange={(e) => onChange(field.optional && !e.target.checked ? undefined : e.target.checked)} />
            <span>{field.label}{locked && <span className="lock"> · admin only</span>}</span>
          </label>
          {field.hint && <p className="field-hint">{field.hint}</p>}
        </div>
      );
    case 'select': {
      const opts = optionList(field, ctx);
      return wrap(
        <select id={id} className="input" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {(field.optional || !opts.some((o) => o.value === value)) && <option value="">{field.optional ? 'None' : 'Choose…'}</option>}
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>,
      );
    }
    case 'route':
      return wrap(<RouteInput id={id} value={value} onChange={onChange} disabled={disabled} ctx={ctx} />);
    case 'image':
      return wrap(<ImageField field={field} value={value} onChange={onChange} disabled={disabled} ctx={ctx} />);
    case 'paragraphs':
    case 'tags': {
      const items = value ?? [];
      const multiline = field.kind === 'paragraphs';
      return wrap(
        <div className="stack-sm">
          {items.map((item, i) => (
            <div className="list-row" key={i}>
              {multiline
                ? <textarea className="input" rows={3} value={item} disabled={disabled} aria-label={`${field.label} ${i + 1}`} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
                : <input className="input" value={item} disabled={disabled} aria-label={`${field.label} ${i + 1}`} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />}
              <ListControls i={i} n={items.length} disabled={disabled} canRemove={canRemove}
                onMove={(a, d) => onChange(move(items, a, d))} onRemove={(a) => onChange(items.filter((_, j) => j !== a))} />
            </div>
          ))}
          {!disabled && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([...items, ''])}>+ Add {multiline ? 'paragraph' : 'item'}</button>}
        </div>,
      );
    }
    case 'ordered': {
      const items = value ?? [];
      const opts = optionList(field, ctx).filter((o) => o.value !== ctx.selfKey);
      const label = (v) => opts.find((o) => o.value === v)?.label ?? `${v} (missing)`;
      const available = opts.filter((o) => !items.includes(o.value));
      return wrap(
        <div className="stack-sm">
          {items.map((v, i) => (
            <div className="list-row chip-row" key={v}>
              <span className={`chip${opts.some((o) => o.value === v) ? '' : ' chip--bad'}`}>{label(v)}</span>
              <ListControls i={i} n={items.length} disabled={disabled} canRemove
                onMove={(a, d) => onChange(move(items, a, d))} onRemove={(a) => onChange(items.filter((_, j) => j !== a))} />
            </div>
          ))}
          {!disabled && available.length > 0 && (
            <select className="input" value="" aria-label={`Add to ${field.label}`} onChange={(e) => e.target.value && onChange([...items, e.target.value])}>
              <option value="">+ Add…</option>
              {available.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          )}
        </div>,
      );
    }
    case 'links': {
      const items = value ?? [];
      return wrap(
        <div className="stack-sm">
          {items.map((l, i) => (
            <div className="list-row link-row" key={i}>
              <input className="input" placeholder="Link text" value={l.label ?? ''} disabled={disabled} aria-label="Link text"
                onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <div className="grow"><RouteInput id={`${id}-${i}`} value={l.to} disabled={disabled} ctx={ctx}
                onChange={(to) => onChange(items.map((x, j) => (j === i ? { ...x, to } : x)))} /></div>
              <ListControls i={i} n={items.length} disabled={disabled} canRemove
                onMove={(a, d) => onChange(move(items, a, d))} onRemove={(a) => onChange(items.filter((_, j) => j !== a))} />
            </div>
          ))}
          {!disabled && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([...items, { label: '', to: '' }])}>+ Add link</button>}
        </div>,
      );
    }
    case 'object': {
      if (value === undefined && field.optional) {
        return wrap(disabled ? <p className="muted">None</p>
          : <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(Object.fromEntries(field.fields.map((f) => [f.key, f.kind === 'list' ? [] : ''])))}>+ Add {field.label.toLowerCase()}</button>);
      }
      return (
        <fieldset className="fieldset">
          <legend>{field.label}{locked && <span className="lock"> · admin only</span>}</legend>
          {field.fields.map((f) => (
            <Field key={f.key} field={f} value={value?.[f.key]} ctx={ctx} disabled={disabled} idPrefix={`${idPrefix}${field.key}-`}
              onChange={(v) => onChange(setField(value ?? {}, f, v))} />
          ))}
          {field.optional && !disabled && <button type="button" className="btn btn-sm btn-ghost danger" onClick={() => onChange(undefined)}>Remove {field.label.toLowerCase()}</button>}
        </fieldset>
      );
    }
    case 'list':
      return <ListField field={field} value={value} onChange={onChange} ctx={ctx} disabled={disabled} canRemove={canRemove} idPrefix={idPrefix} locked={locked} />;
    case 'alts': {
      // One alt text per photo; the photos themselves are fixed in the page
      // design, so the list can't grow, shrink or be reordered.
      const items = value ?? [];
      const labels = field.altLabels ?? items.map((_, i) => `Photo ${i + 1}`);
      return wrap(
        <div className="stack-sm">
          {labels.map((l, i) => (
            <div className="alt-row" key={i}>
              <label className="alt-row__label" htmlFor={`${id}-${i}`}>{l}</label>
              <input id={`${id}-${i}`} className="input" value={items[i] ?? ''} disabled={disabled} placeholder="Decorative (no alt text)"
                onChange={(e) => onChange(labels.map((_, j) => (j === i ? e.target.value : items[j] ?? '')))} />
            </div>
          ))}
        </div>,
      );
    }
    case 'blocks':
      return wrap(<BlocksField id={id} value={value} onChange={onChange} ctx={ctx} disabled={disabled} />);
    default:
      return null;
  }
}

// ── Text-section content: paragraphs, sub-headings, bullet lists, images, links
const BLOCK_LABEL = { paragraph: 'Paragraph', subheading: 'Sub-heading (H3)', list: 'Bullet list', image: 'Image', links: 'Links' };
const NEW_BLOCK = {
  paragraph: () => ({ kind: 'paragraph', text: '' }),
  subheading: () => ({ kind: 'subheading', text: '' }),
  list: () => ({ kind: 'list', items: [''] }),
  image: () => ({ kind: 'image', image: '', alt: '' }),
  links: () => ({ kind: 'links', links: [{ label: '', to: '' }] }),
};
// A decorative image has no alt text; switching back restores an alt field.
function withDecorative(block, on) {
  const next = { ...block };
  if (on) { next.decorative = true; delete next.alt; } else { delete next.decorative; next.alt = block.alt ?? ''; }
  return next;
}

function BlocksField({ id, value, onChange, ctx, disabled }) {
  const blocks = value ?? [];
  const set = (i, b) => onChange(blocks.map((x, j) => (j === i ? b : x)));
  return (
    <div className="blocks">
      {blocks.map((b, i) => (
        <div className="block" key={i}>
          <div className="block__head">
            <span className="block__kind">{BLOCK_LABEL[b.kind] ?? b.kind}</span>
            <ListControls i={i} n={blocks.length} disabled={disabled} canRemove
              onMove={(a, d) => onChange(move(blocks, a, d))}
              onRemove={(a) => { if (window.confirm(`Remove this ${(BLOCK_LABEL[b.kind] ?? 'block').toLowerCase()}?`)) onChange(blocks.filter((_, j) => j !== a)); }} />
          </div>
          {b.kind === 'paragraph' && (
            <textarea className="input" rows={4} aria-label={`Paragraph ${i + 1}`} value={b.text ?? ''} disabled={disabled}
              onChange={(e) => set(i, { ...b, text: e.target.value })} />
          )}
          {b.kind === 'subheading' && (
            <input className="input" aria-label={`Sub-heading ${i + 1}`} value={b.text ?? ''} disabled={disabled}
              onChange={(e) => set(i, { ...b, text: e.target.value })} />
          )}
          {b.kind === 'list' && (
            <Field field={{ key: `b${i}`, label: 'Bullets', kind: 'tags' }} value={b.items} ctx={ctx} disabled={disabled} idPrefix={`${id}-`}
              onChange={(items) => set(i, { ...b, items })} />
          )}
          {b.kind === 'image' && (
            <>
              <ImageField field={{ key: 'image' }} value={b.image} ctx={ctx} disabled={disabled}
                onChange={(image) => set(i, { ...b, image, ...(!b.alt && ctx.libraryAlt?.(image) ? { alt: ctx.libraryAlt(image) } : {}) })} />
              {!b.decorative && (
                <div className="field top-gap">
                  <label className="field-label" htmlFor={`${id}-alt-${i}`}>Alt text</label>
                  <input id={`${id}-alt-${i}`} className="input" value={b.alt ?? ''} disabled={disabled}
                    onChange={(e) => set(i, { ...b, alt: e.target.value })} />
                  <p className="field-hint">Describe the photo for people who cannot see it.</p>
                </div>
              )}
              <label className="check">
                <input type="checkbox" checked={Boolean(b.decorative)} disabled={disabled}
                  onChange={(e) => set(i, withDecorative(b, e.target.checked))} />
                <span>Decorative image (no alt text)</span>
              </label>
            </>
          )}
          {b.kind === 'links' && (
            <Field field={{ key: `b${i}`, label: 'Links', kind: 'links' }} value={b.links} ctx={ctx} disabled={disabled} idPrefix={`${id}-`}
              onChange={(links) => set(i, { ...b, links })} />
          )}
        </div>
      ))}
      {!disabled && (
        <div className="row wrap block-add">
          <span className="muted small">Add:</span>
          {Object.keys(NEW_BLOCK).map((k) => (
            <button type="button" key={k} className="btn btn-sm btn-ghost" onClick={() => onChange([...blocks, NEW_BLOCK[k]()])}>+ {BLOCK_LABEL[k]}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function ListField({ field, value, onChange, ctx, disabled, canRemove, idPrefix, locked }) {
  const items = value ?? [];
  const [openIndex, setOpenIndex] = useState(null);
  const empty = () => Object.fromEntries(field.itemFields.filter((f) => !f.optional).map((f) => [f.key, ['paragraphs', 'tags', 'list', 'links', 'ordered'].includes(f.kind) ? [] : '']));
  return (
    <div className="field">
      <div className="field-label">{field.label}{locked && <span className="lock"> · admin only</span>} <span className="muted">({items.length})</span></div>
      <div className="list">
        {items.map((item, i) => {
          const isOpen = openIndex === i;
          const summary = (field.summaryKey && item?.[field.summaryKey]) || `${field.itemLabel} ${i + 1}`;
          return (
            <div className={`list-item${isOpen ? ' is-open' : ''}`} key={i}>
              <div className="list-item__head">
                <button type="button" className="list-item__toggle" aria-expanded={isOpen} onClick={() => setOpenIndex(isOpen ? null : i)}>
                  <span className="list-item__index">{i + 1}</span><span className="list-item__summary">{summary}</span>
                </button>
                {/* Fixed lists are matched to photos or icons by position. */}
                <ListControls i={i} n={items.length} disabled={disabled || field.fixed} canRemove={canRemove}
                  onMove={(a, d) => { onChange(move(items, a, d)); setOpenIndex(null); }}
                  onRemove={(a) => { if (window.confirm(`Remove ${field.itemLabel.toLowerCase()} ${a + 1}?`)) onChange(items.filter((_, j) => j !== a)); }} />
              </div>
              {isOpen && (
                <div className="list-item__body">
                  {field.itemFields.filter((f) => !f.showIf || item?.[f.showIf]).map((f) => (
                    <Field key={f.key} field={f} value={item?.[f.key]} ctx={ctx} disabled={disabled} idPrefix={`${idPrefix}${field.key}-${i}-`}
                      onChange={(v) => onChange(items.map((x, j) => (j === i ? withLibraryAlt(setField(x, f, v), f, field.itemFields, v, ctx) : x)))} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!disabled && !field.fixed && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { onChange([...items, empty()]); setOpenIndex(items.length); }}>+ Add {field.itemLabel.toLowerCase()}</button>}
      {field.fixed && <p className="field-hint">Each entry belongs to a photo or icon in the page design, so entries can be edited but not added, removed or reordered.</p>}
    </div>
  );
}
