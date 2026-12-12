import { CONFIG } from '../../config.js';

export const configured =
  !!CONFIG.SUPABASE_URL && !!CONFIG.SUPABASE_ANON_KEY &&
  !/VOTRE|YOUR/i.test(CONFIG.SUPABASE_URL + CONFIG.SUPABASE_ANON_KEY);

export const sb = (configured && window.supabase)
  ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'culture-auth',
      },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null;

export const BUCKET = 'culture-files';

const urlCache = new Map();   // path -> {url, exp}

// URL signée (valable 1 h), mise en cache
export async function signedUrl(path, opts) {
  const key = path + (opts?.download ? '|dl' : '');
  const hit = urlCache.get(key);
  if (hit && hit.exp > Date.now() + 60_000) return hit.url;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600, opts);
  if (error) throw error;
  urlCache.set(key, { url: data.signedUrl, exp: Date.now() + 3600_000 });
  return data.signedUrl;
}

export async function uploadFile(path, file) {
  const { error } = await sb.storage.from(BUCKET).upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false,
    cacheControl: '3600',
  });
  if (error) throw error;
  return path;
}

export async function removeFile(path) {
  const { error } = await sb.storage.from(BUCKET).remove([path]);
  if (error) throw error;
}
