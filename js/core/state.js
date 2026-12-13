// État global + petit bus d'événements + aides de permissions (miroir UI des règles serveur)
export const S = {
  session: null,
  me: null,
  poles: [],
  poleMap: new Map(),
  users: [],
  userMap: new Map(),
  settings: {},
  lang: 'fr',
  theme: 'auto',
  overview: new Map(),   // channel_id -> {unread,last_at,last_body,last_user}
  online: null,          // Set des user_id connectés en ce moment (présence temps réel), null tant qu'inconnu
  route: { name: 'home', id: null, query: {} },
};

const listeners = new Map();
export const bus = {
  on(evt, fn) {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt).add(fn);
    return () => listeners.get(evt)?.delete(fn);
  },
  emit(evt, data) {
    listeners.get(evt)?.forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });
  },
};

// --- permissions (l'application serveur reste l'autorité) ---
export const role = () => S.me?.role;
export const isAdmin = () => role() === 'admin';
export const isCEO = () => role() === 'ceo';
export const isManager = () => ['admin', 'ceo'].includes(role());
export const isCeoStaff = () => ['admin', 'ceo', 'assistant'].includes(role());
export const isPoleHead = () => role() === 'pole_head';
export const isAssistant = () => role() === 'assistant';
export const myPole = () => S.me?.pole_id || null;
export const canCreateGroup = () => ['admin', 'ceo', 'assistant', 'pole_head'].includes(role());
export const canBroadcast = () => ['admin', 'ceo', 'assistant'].includes(role());
export function canFinance() {
  const m = S.me;
  if (!m) return false;
  if (['admin', 'ceo'].includes(m.role) || m.can_finance) return true;
  if (m.role === 'assistant' && S.settings?.assistant_can_finance) return true;
  return !!(m.pole_id && S.poleMap.get(m.pole_id)?.is_finance);
}
export function isFinanceHead() {
  return isPoleHead() && !!S.poleMap.get(S.me?.pole_id)?.is_finance;
}
export function canReviewRequests() {
  if (['admin', 'ceo'].includes(role())) return true;
  if (role() === 'assistant') return !!S.settings?.assistant_can_approve;
  return role() === 'pole_head';
}
