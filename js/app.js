import { sb, configured } from './core/supabase.js';
import { S, bus, isCeoStaff, canFinance } from './core/state.js';
import { initLang, setLang, t } from './core/i18n.js';
import { initTheme, applyTheme } from './core/theme.js';
import { initInstall } from './core/install.js';
import { h, mount } from './core/dom.js';
import { loadingBlock, emptyState, btn, toastAction, toast, refreshPresenceDots } from './core/ui.js';
import { debounce } from './core/util.js';
import { cache } from './core/cache.js';
import {
  renderLogin, renderSetPassword, renderBlocked, renderNotConfigured, signOut,
} from './core/auth.js';
import {
  loadMe, loadDirectory, startRealtime, stopRealtime, startPresence, stopPresence,
  loadNotifications, refreshOverview, setupResync,
} from './core/data.js';
import {
  buildShell, parseHash, setActiveNav, NAV, refreshRequestBadge, foregroundToast, updateBadges, navigate, closeDrawer,
} from './core/shell.js';
import { syncPushOnStart } from './core/push.js';
import { runAlerts, showUnreadAnnouncements } from './core/alerts.js';

const VIEWS = {
  home: () => import('./views/home.js'),
  chat: () => import('./views/chat.js'),
  tasks: () => import('./views/tasks.js'),
  calendar: () => import('./views/calendar.js'),
  announcements: () => import('./views/announcements.js'),
  files: () => import('./views/files.js'),
  reports: () => import('./views/reports.js'),
  requests: () => import('./views/requests.js'),
  finance: () => import('./views/finance.js'),
  office: () => import('./views/office.js'),
  team: () => import('./views/team.js'),
  settings: () => import('./views/settings.js'),
};

const root = document.getElementById('app');
let viewEl = null;
let cleanup = null;
let routeToken = 0;
let bootedFor = null;          // id utilisateur dont l'app est démarrée
let recovery = false;          // flux "mot de passe oublié"
let unsubs = [];
let currentView = null;
let chatMod = null;

// ---------------- Service worker ----------------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      if (!reg) return;
      const watch = (worker) => worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          toastAction(t('app.update'), t('app.reload'), () => worker.postMessage('SKIP_WAITING'));
        }
      });
      if (reg.waiting && navigator.serviceWorker.controller) {
        toastAction(t('app.update'), t('app.reload'), () => reg.waiting.postMessage('SKIP_WAITING'));
      }
      reg.addEventListener('updatefound', () => watch(reg.installing));
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    } catch (e) { console.warn('SW', e); }
  });
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'navigate' && typeof e.data.url === 'string' && e.data.url.startsWith('#/')) navigate(e.data.url);
  });
}

// ---------------- Routage ----------------
async function route() {
  if (!viewEl || !S.me) return;
  const r = parseHash();
  let name = r.name;
  if (!VIEWS[name]) name = 'home';
  if (name === 'finance' && !canFinance()) name = 'home';
  if (name === 'office' && !isCeoStaff()) name = 'home';
  if (name !== r.name) { history.replaceState(null, '', `#/${name}`); }
  if (name === 'chat' && currentView === 'chat' && chatMod?.update && viewEl.querySelector('.chat')) {
    setActiveNav(name); chatMod.update({ ...r, name }); return;      // même vue : on change seulement de conversation
  }
  const token = ++routeToken;
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  closeDrawer();
  document.body.dataset.route = name;
  delete document.body.dataset.thread;
  setActiveNav(name);
  mount(viewEl, loadingBlock());
  try {
    const mod = await VIEWS[name]();
    if (token !== routeToken) return;
    currentView = name; chatMod = name === 'chat' ? mod : null;
    const container = h('div', { class: 'view__inner' });
    mount(viewEl, container);
    const render = mod.default || mod.render;
    const c = await render(container, { ...r, name });
    if (token !== routeToken) { try { c?.(); } catch { /* ignore */ } return; }
    cleanup = c || null;
    if (!r.query?.keep) viewEl.scrollTop = 0;
  } catch (e) {
    console.error(e);
    if (token !== routeToken) return;
    mount(viewEl, emptyState('alert', t('err.view'), t('err.generic'), btn(t('common.retry'), 'primary', () => route(), 'refresh')));
  }
}

// ---------------- Démarrage de l'application (utilisateur connecté) ----------------
function teardown() {
  unsubs.forEach((u) => u()); unsubs = [];
  stopRealtime(); stopPresence();
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  closeDrawer();
  bootedFor = null; viewEl = null; S.me = null; S.session = null; currentView = null; chatMod = null;
  delete document.body.dataset.route; delete document.body.dataset.thread;
}

async function boot(session) {
  S.session = session;
  mount(root, h('div', { class: 'splash' }, h('img', { src: 'assets/emblem.jpg', alt: 'Culture', width: 96, height: 96 }), h('div', { class: 'spinner' })));
  let me;
  try { me = await loadMe(session.user.id); } catch (e) { console.error(e); me = undefined; }
  if (me === undefined) {
    mount(root, h('div', { class: 'splash' }, emptyState('wifiOff', t('err.network'), t('err.networkSub'), btn(t('common.retry'), 'primary', () => boot(session), 'refresh'))));
    return;
  }
  if (!me) { renderBlocked(root); return; }
  S.me = me;
  setLang(me.lang); applyTheme(me.theme);
  if (me.must_change_password) {
    renderSetPassword(root, { forced: true, onDone: () => boot(session) });
    return;
  }
  try { await loadDirectory(); } catch (e) { console.error(e); }
  bootedFor = me.id;
  viewEl = buildShell(root);
  wire();
  startRealtime(); startPresence();
  loadNotifications().then(updateBadges, () => {});
  refreshOverview().catch(() => {});
  refreshRequestBadge().catch(() => {});
  syncPushOnStart();
  if (!location.hash || /access_token|type=|error/.test(location.hash)) history.replaceState(null, '', '#/home');
  route();
  setTimeout(() => { if (bootedFor === me.id) runAlerts(); }, 800);
}

function wire() {
  unsubs.forEach((u) => u()); unsubs = [];
  const reloadOverview = debounce(() => refreshOverview().catch(() => {}), 400);
  const reloadDirectory = debounce(async () => {
    const before = S.me ? `${S.me.role}|${S.me.pole_id}|${S.me.can_finance}|${JSON.stringify(S.settings)}` : '';
    try { await loadDirectory(); } catch { return; }
    if (S.me && !S.userMap.has(S.me.id)) { signOut(); return; }
    const after = S.me ? `${S.me.role}|${S.me.pole_id}|${S.me.can_finance}|${JSON.stringify(S.settings)}` : '';
    if (before !== after) { viewEl = buildShell(root); updateBadges(); route(); toast(t('app.permsChanged'), 'info'); }
  }, 600);
  unsubs.push(
    bus.on('rt:announcements', debounce((p) => {
      if (p?.eventType === 'INSERT' && p.new?.created_by !== S.me?.id) showUnreadAnnouncements();
    }, 800)),
    bus.on('presence', refreshPresenceDots),
    bus.on('rt:messages', reloadOverview),
    bus.on('rt:channel_members', reloadOverview),
    bus.on('rt:profiles', reloadDirectory),
    bus.on('rt:poles', reloadDirectory),
    bus.on('rt:org_settings', reloadDirectory),
    bus.on('rt:requests', debounce(() => refreshRequestBadge().catch(() => {}), 500)),
    bus.on('notif:new', (n) => { if (document.visibilityState === 'visible') foregroundToast(n); }),
    bus.on('lang', () => { viewEl = buildShell(root); updateBadges(); route(); }),
    bus.on('theme', () => { /* le thème est purement CSS */ }),
    bus.on('logout', () => signOut()),
  );
}

// ---------------- Authentification ----------------
async function onAuth(event, session) {
  if (event === 'PASSWORD_RECOVERY') {
    recovery = true;
    renderSetPassword(root, { forced: false, onDone: () => { recovery = false; history.replaceState(null, '', '#/home'); boot(session); } });
    return;
  }
  if (!session) {
    if (bootedFor || !root.querySelector('.auth')) { teardown(); recovery = false; cache.clearAll(); renderLogin(root); }
    return;
  }
  if (recovery) return;
  if (bootedFor === session.user.id) { S.session = session; return; }      // simple rafraîchissement de jeton
  if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') boot(session);
}

async function main() {
  initLang(); initTheme(); initInstall(); registerSW();
  window.addEventListener('hashchange', () => { if (bootedFor) route(); });
  window.addEventListener('unhandledrejection', (e) => console.warn('unhandled', e.reason));
  if (!configured || !sb) { renderNotConfigured(root); return; }

  // Lien d'invitation / réinitialisation expiré
  const hp = new URLSearchParams(location.hash.replace(/^#/, ''));
  const linkError = hp.get('error_description');
  if (linkError) { history.replaceState(null, '', location.pathname); renderLogin(root, { notice: t('login.linkExpired') }); }

  sb.auth.onAuthStateChange((event, session) => { setTimeout(() => onAuth(event, session), 0); });
}

main();
