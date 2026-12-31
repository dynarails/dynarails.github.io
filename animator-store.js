/* DYNARAIL Animator: saved choices (localStorage) and the last six files (IndexedDB), kept in this browser only. */
const AnimatorStore = (() => {
  const KEY = 'dynarail-animator';
  const open = () => new Promise((ok, no) => { const r = indexedDB.open(KEY, 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const act = async (mode, f) => { const db = await open(); try { return await new Promise((ok, no) => { const t = db.transaction('files', mode), r = f(t.objectStore('files')); t.oncomplete = () => ok(r && r.result); t.onabort = t.onerror = () => no(t.error || new Error('storage is full')); }); } finally { db.close(); } };
  return {
    settings() { try { const s = JSON.parse(localStorage.getItem(KEY)); return s && typeof s === 'object' && !Array.isArray(s) ? s : null; } catch (e) { return null; } },
    save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; } },
    put: (key, value) => act('readwrite', s => s.put(value, key)),
    get: key => act('readonly', s => s.get(key)),
    drop: key => act('readwrite', s => s.delete(key)),
    async clear() { localStorage.removeItem(KEY); await act('readwrite', s => s.clear()); },
  };
})();
