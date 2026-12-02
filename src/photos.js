// Meal photos on THIS device (IndexedDB "gt-photos"), shrunk to 1024 px JPEG (~100-200 KB: enough detail for
// Claude to estimate the plate). They never go into gym-tracker.json; the meal says photo: true, and
// photo_drive: <id> once "Enregistrer sur Drive" uploaded it to gym-tracker-photos/AAAA-MM/.

const DB = 'gt-photos', STORE = 'photos';
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req?.result); t.onerror = () => rej(t.error);
  });
};

/** Shrink an image File to a JPEG Blob, longest side <= max px. */
export async function shrink(file, max = 1024, quality = 0.8) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
}

export const putPhoto = (id, blob) => tx('readwrite', (s) => s.put(blob, id));
export const getPhoto = (id) => tx('readonly', (s) => s.get(id));
export const deletePhoto = (id) => tx('readwrite', (s) => s.delete(id));
export const photoIds = () => tx('readonly', (s) => s.getAllKeys());
