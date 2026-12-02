// Storage = ONE file gym-tracker.json that the user opens and saves (Google Drive on the phone through the
// file picker / share sheet). No OAuth, no background sync. The browser keeps a working copy
// (localStorage gt.working = { data, dirty, base_revision, name, saved_at }) so the page opens instantly.

import { validate } from './schema.js';
import { crossCheck, isoNow } from './model.js';

export const FILE_NAME = 'gym-tracker.json';
const KEY = 'gt.working';

let schema = null;
export async function loadSchema(base = '.') {
  schema ??= await (await fetch(`${base}/schema/gym-tracker.schema.json`, { cache: 'no-store' })).json();
  return schema;
}

/** Schema errors + cross-check errors, as French strings. */
export function check(data) {
  const errs = validate(schema, data).map((e) => `${e.path} : ${e.message}`);
  return errs.length ? errs : crossCheck(data);
}

export function readWorking() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
export function writeWorking(w) { localStorage.setItem(KEY, JSON.stringify(w)); }

/** Start: working copy if any, else the repo's sample file. */
export async function boot() {
  await loadSchema();
  const w = readWorking();
  if (w?.data) return w;
  const data = await (await fetch(`data/${FILE_NAME}`, { cache: 'no-store' })).json();
  const fresh = { data, dirty: false, base_revision: data.revision, name: null, saved_at: null };
  writeWorking(fresh);
  return fresh;
}

/** Parse an opened file. Returns { data, errors, warnings } -- warnings need a confirm before replacing. */
export function readOpened(text, current) {
  let data;
  try { data = JSON.parse(text); } catch (e) { return { errors: [`JSON illisible : ${e.message}`] }; }
  if (data?.format !== 'gym-tracker/1') return { errors: ['Ce fichier n’est pas un gym-tracker.json (champ « format »).'] };
  const errors = check(data);
  if (errors.length) return { errors };
  const warnings = [];
  if (current?.dirty) warnings.push('Des modifications faites sur cet appareil ne sont pas enregistrées : elles seront perdues.');
  if (current?.data && !current.data.sample_data && data.revision < current.data.revision)
    warnings.push(`Ce fichier est plus ancien (révision ${data.revision}) que la copie affichée (révision ${current.data.revision}).`);
  return { data, errors: [], warnings };
}

/** File text to save: revision + 1, updated_at now. Returns { text, data }. */
export function prepareSave(w, now = new Date()) {
  const data = structuredClone(w.data);
  data.revision = (w.data.revision ?? 0) + 1;
  data.updated_at = isoNow(now);
  return { data, text: JSON.stringify(data, null, 2) + '\n' };
}

/** Has the Drive copy changed since we opened / last saved it? Compares the CONTENT checksum (Drive bumps
 *  `version` on its own for metadata changes). No checksum known -> compare modifiedTime. */
export function remoteChanged(remote, w) {
  if (!remote || !w?.drive_id) return false;
  if (remote.id !== w.drive_id) return true;
  if (w.drive_md5 && remote.md5Checksum) return remote.md5Checksum !== w.drive_md5;
  return !!w.drive_modified && remote.modifiedTime !== w.drive_modified;
}
export const driveMeta = (m) => ({ drive_id: m.id, drive_md5: m.md5Checksum ?? null, drive_modified: m.modifiedTime ?? null, drive_parent: m.parents?.[0] ?? null });

export const isPhone =() => matchMedia('(pointer: coarse)').matches && !!navigator.canShare;

/** Save: share sheet on a phone ("Enregistrer dans Drive"), else download. Returns 'shared' | 'downloaded' | 'cancelled'. */
export async function saveOut(text) {
  const file = new File([text], FILE_NAME, { type: 'application/json' });
  if (isPhone() && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Gym Tracker' }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = FILE_NAME; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return 'downloaded';
}
