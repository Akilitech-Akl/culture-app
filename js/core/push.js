import { CONFIG } from '../../config.js';
import { sb } from './supabase.js';
import { S } from './state.js';
import { isIOS, isStandalone } from './util.js';

function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

export const vapidReady = () => !!CONFIG.VAPID_PUBLIC_KEY && !/VOTRE|YOUR/i.test(CONFIG.VAPID_PUBLIC_KEY);

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// 'unsupported' | 'ios-install' | 'not-configured' | 'denied' | 'off' | 'on'
export async function pushState() {
  if (isIOS() && !isStandalone()) return 'ios-install';
  if (!pushSupported()) return 'unsupported';
  if (!vapidReady()) return 'not-configured';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') return 'on';
  } catch { /* ignore */ }
  return 'off';
}

async function saveSubscription(sub) {
  const json = sub.toJSON();
  const row = {
    user_id: S.me.id, endpoint: json.endpoint,
    p256dh: json.keys?.p256dh || b64(sub.getKey('p256dh')),
    auth: json.keys?.auth || b64(sub.getKey('auth')),
    user_agent: navigator.userAgent.slice(0, 200),
  };
  let { error } = await sb.from('push_subscriptions').upsert(row, { onConflict: 'endpoint' });
  if (error) {                 // l'appareil appartenait à un autre compte : on repart d'un abonnement neuf
    await sub.unsubscribe().catch(() => {});
    const reg = await navigator.serviceWorker.ready;
    const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(CONFIG.VAPID_PUBLIC_KEY) });
    const j = fresh.toJSON();
    ({ error } = await sb.from('push_subscriptions').insert({
      user_id: S.me.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200),
    }));
    if (error) throw error;
  }
}

export async function enablePush() {
  if (!pushSupported() || !vapidReady()) throw new Error('push-unavailable');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(CONFIG.VAPID_PUBLIC_KEY) });
  }
  await saveSubscription(sub);
  return 'on';
}

export async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
  } catch { /* ignore */ }
}

// À appeler à chaque démarrage : réenregistre l'abonnement si la permission est déjà accordée
export async function syncPushOnStart() {
  try {
    if (!pushSupported() || !vapidReady() || Notification.permission !== 'granted' || !S.me) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await saveSubscription(sub);
  } catch { /* ignore */ }
}

export async function localTest(title, body) {
  const reg = await navigator.serviceWorker.ready;
  await reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/favicon-32.png', tag: 'culture-test' });
}

export function setAppBadge(n) {
  try {
    if (!navigator.setAppBadge) return;
    if (n > 0) navigator.setAppBadge(n); else navigator.clearAppBadge?.();
  } catch { /* ignore */ }
}

// Retire cet appareil des notifications (utilisé avant « déconnexion partout »)
export const detachDevice = disablePush;
