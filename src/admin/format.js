export function formatDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Turns database errors into plain sentences.
export function errorText(e) {
  if (!e) return '';
  if (e.code === '42501' && e.hint === 'reverify') return 'This action needs your second factor again.';
  if (e.code === '42501') return e.message === 'Not authorized.' ? 'You do not have permission to do that.' : e.message;
  return e.message || String(e);
}

export const ACTION_LABEL = {
  save: 'saved', create: 'created', archive: 'archived', unarchive: 'restored from the archive', delete: 'deleted',
  slug_change: 'changed the URL of', publish: 'published changes', republish_revision: 'put an earlier version back live of',
  restore_revision: 'restored an earlier version of', restore_snapshot: 'restored an earlier published version of the site',
  media_upload: 'uploaded an image', media_alt: 'changed image alt text', image_alt: 'changed site photo alt text',
  media_delete: 'deleted an image', deploy_event: 'reported a build', seed_import: 'imported the website content',
  export_floor: 'changed an export minimum', user_upsert: 'changed a CMS user', user_activate: 'activated a CMS user',
  user_deactivate: 'deactivated a CMS user', user_remove: 'removed a CMS user', deploy_secret_set: 'set the deploy secret',
};
