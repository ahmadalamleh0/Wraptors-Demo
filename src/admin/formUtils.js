import { useMemo } from 'react';
import { ARTICLE_IMAGES } from '../data/articleImages';

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

// Sets a key, or removes it when an optional field is cleared (so untouched
// content keeps exactly its original keys).
export function setField(obj, field, value) {
  const next = { ...obj };
  if (field.optional && isEmpty(value)) delete next[field.key];
  else next[field.key] = value;
  return next;
}

// When an image is chosen and its alt-text field is still empty, suggest the
// alt text saved for that image in the media library (D6). It is copied into
// the field, so the content stays self-contained and versioned.
export function withLibraryAlt(obj, field, siblings, value, ctx) {
  const altField = siblings.find((f) => f.altFor === field.key);
  if (field.kind !== 'image' || !altField || !value || obj[altField.key]) return obj;
  const alt = ctx.libraryAlt?.(value);
  return alt ? { ...obj, [altField.key]: alt } : obj;
}

export const move = (arr, i, d) => {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const next = [...arr];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

export const BUNDLED_IMAGE_KEYS = Object.keys(ARTICLE_IMAGES).filter((k) => !k.startsWith('cms-'));

export function imageUrl(key, media, api) {
  if (!key) return '';
  if (ARTICLE_IMAGES[key]) return ARTICLE_IMAGES[key];
  const m = media?.uploads?.find((u) => u.key === key);
  return m ? api.publicUrl(m.storagePath) : '';
}

export const ACCEPTED_IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 10 * 1024 * 1024;

// Uploads one image: checked here for a quick message, and again by Storage
// itself (type and size limits on the bucket) and by the database.
export async function uploadImage(file, api, run) {
  if (!ACCEPTED_IMAGES.includes(file.type)) throw new Error('Use a JPEG, PNG or WebP image.');
  if (file.size > MAX_BYTES) throw new Error('Images can be at most 10 MB.');
  let width = null;
  let height = null;
  try {
    const bmp = await createImageBitmap(file);
    width = bmp.width; height = bmp.height; bmp.close();
  } catch { /* dimensions are optional */ }
  const name = file.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 100) || 'image';
  const path = `${crypto.randomUUID()}/${name}`;
  await run(() => api.upload(path, file));
  return run(() => api.rpc('cms_register_media', {
    p_storage_path: path, p_original_filename: file.name, p_mime: file.type, p_bytes: file.size,
    p_width: width, p_height: height, p_alt_text: '',
  }));
}

// Option lists the forms need, built from the other records.
export function useOptions(lists) {
  return useMemo(() => ({
    articles: (lists.article ?? []).map((r) => ({ value: r.key, label: r.title })),
    categories: (lists.article_category ?? []).map((r) => ({ value: r.key, label: r.title })),
    locations: (lists.location ?? []).map((r) => ({ value: r.key, label: r.title })),
  }), [lists]);
}
