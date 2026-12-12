// Cache de lecture hors-ligne (localStorage). Effacé à la déconnexion.
const P = 'culture.c.';
export const cache = {
  get(key) {
    try { const v = localStorage.getItem(P + key); return v ? JSON.parse(v) : null; } catch { return null; }
  },
  set(key, val) {
    try { localStorage.setItem(P + key, JSON.stringify(val)); } catch { /* quota */ }
  },
  clearAll() {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith(P) || k.startsWith('culture.outbox')).forEach((k) => localStorage.removeItem(k));
    } catch { /* ignore */ }
  },
};

// Stale-while-revalidate : renvoie le cache tout de suite (onCached) puis la donnée fraîche.
export async function swr(key, fetcher, onCached) {
  const hit = cache.get(key);
  if (hit && onCached) onCached(hit);
  try {
    const fresh = await fetcher();
    cache.set(key, fresh);
    return fresh;
  } catch (e) {
    if (hit) return hit;
    throw e;
  }
}
