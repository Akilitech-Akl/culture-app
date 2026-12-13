import { sb } from './supabase.js';
import { S, bus } from './state.js';

// ---------- Chargement initial ----------
export async function loadMe(userId) {
  const { data, error } = await sb.from('profiles').select('*').eq('id', userId).maybeSingle();
  if (error) throw error;
  return data;       // null si compte inactif (RLS)
}

export async function loadDirectory() {
  const [poles, users, settings] = await Promise.all([
    sb.from('poles').select('*').order('name'),
    sb.from('profiles').select('*').order('full_name'),
    sb.from('org_settings').select('*').eq('id', 1).maybeSingle(),
  ]);
  if (poles.error) throw poles.error;
  if (users.error) throw users.error;
  S.poles = poles.data || [];
  S.poleMap = new Map(S.poles.map((p) => [p.id, p]));
  S.users = users.data || [];
  S.userMap = new Map(S.users.map((u) => [u.id, u]));
  S.settings = settings.data || {};
  if (S.me) { const fresh = S.userMap.get(S.me.id); if (fresh) S.me = fresh; }
}

export const activeUsers = () => S.users.filter((u) => u.active);

export async function refreshOverview() {
  const { data, error } = await sb.rpc('channel_overview');
  if (error) throw error;
  S.overview = new Map((data || []).map((r) => [r.channel_id, r]));
  bus.emit('overview');
  return S.overview;
}
export const totalUnread = () => {
  let n = 0; S.overview.forEach((o) => { n += Number(o.unread) || 0; }); return n;
};

// ---------- Notifications ----------
export const notifState = { items: [], unread: 0 };

export async function loadNotifications() {
  const { data, error } = await sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(60);
  if (error) throw error;
  notifState.items = data || [];
  notifState.unread = notifState.items.filter((n) => !n.read_at).length;
  bus.emit('notifs');
}
export async function markNotifRead(id) {
  const n = notifState.items.find((x) => x.id === id);
  if (n && !n.read_at) { n.read_at = new Date().toISOString(); notifState.unread = Math.max(0, notifState.unread - 1); bus.emit('notifs'); }
  await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id);
}
export async function markAllNotifsRead() {
  const now = new Date().toISOString();
  notifState.items.forEach((n) => { n.read_at = n.read_at || now; });
  notifState.unread = 0; bus.emit('notifs');
  await sb.from('notifications').update({ read_at: now }).is('read_at', null);
}
export async function markChatNotifsRead(channelId) {
  const ids = notifState.items.filter((n) => n.type === 'chat' && !n.read_at && n.data?.channel === channelId).map((n) => n.id);
  if (!ids.length) return;
  const now = new Date().toISOString();
  notifState.items.forEach((n) => { if (ids.includes(n.id)) n.read_at = now; });
  notifState.unread = notifState.items.filter((n) => !n.read_at).length; bus.emit('notifs');
  await sb.from('notifications').update({ read_at: now }).in('id', ids);
}

// ---------- Temps réel ----------
let rt = null;
const TABLES = ['messages', 'tasks', 'task_comments', 'announcements', 'requests', 'events', 'channel_members', 'profiles', 'poles', 'org_settings', 'field_reports'];

export function startRealtime() {
  stopRealtime();
  if (!sb || !S.me) return;
  rt = sb.channel(`culture-rt-${S.me.id.slice(0, 8)}`);
  TABLES.forEach((table) => {
    rt.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => bus.emit(`rt:${table}`, p));
  });
  rt.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${S.me.id}` }, (p) => {
    notifState.items.unshift(p.new); notifState.unread += 1;
    bus.emit('notifs'); bus.emit('notif:new', p.new);
  });
  rt.subscribe((status) => bus.emit('rt:status', status));
}

export function stopRealtime() {
  if (rt) { try { sb.removeChannel(rt); } catch { /* ignore */ } rt = null; }
}

// Se resynchronise quand l'application revient au premier plan / retrouve le réseau
export function setupResync(onResync) {
  const go = () => { if (document.visibilityState === 'visible' && navigator.onLine) onResync(); };
  document.addEventListener('visibilitychange', go);
  window.addEventListener('online', go);
}

// Présence : met à jour last_seen toutes les 2 minutes (repli), et annonce en direct qui a l'application ouverte
let presenceTimer = null;
let onlineCh = null;
export function startPresence() {
  stopPresence();
  const ping = () => { if (document.visibilityState === 'visible' && navigator.onLine) sb.rpc('touch_presence').then(() => {}, () => {}); };
  ping(); presenceTimer = setInterval(ping, 120_000);
  if (!sb || !S.me) return;
  onlineCh = sb.channel('culture-online', { config: { presence: { key: S.me.id } } });
  onlineCh.on('presence', { event: 'sync' }, () => {
    S.online = new Set(Object.keys(onlineCh.presenceState()));
    bus.emit('presence');
  });
  onlineCh.subscribe((status) => { if (status === 'SUBSCRIBED') onlineCh.track({ at: Date.now() }).catch(() => {}); });
}
export function stopPresence() {
  clearInterval(presenceTimer); presenceTimer = null;
  if (onlineCh) { try { sb.removeChannel(onlineCh); } catch { /* ignore */ } onlineCh = null; }
  S.online = null;
}
export const isOnline = (u) => !!u && (S.online
  ? S.online.has(u.id)
  : !!u.last_seen && Date.now() - new Date(u.last_seen).getTime() < 5 * 60_000);
