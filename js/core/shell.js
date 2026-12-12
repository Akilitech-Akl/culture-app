import { S, bus, isCeoStaff, canFinance, canReviewRequests, isManager } from './state.js';
import { t, setLang } from './i18n.js';
import { h, mount, clear } from './dom.js';
import { icon } from './icons.js';
import { avatar, openMenu, toast, emptyState, openModal } from './ui.js';
import { relTime } from './util.js';
import { notifState, loadNotifications, markNotifRead, markAllNotifsRead, totalUnread } from './data.js';
import { sb } from './supabase.js';
import { applyTheme, currentTheme } from './theme.js';
import { canInstall, promptInstall } from './install.js';
import { signOut } from './auth.js';
import { pushState, enablePush, setAppBadge } from './push.js';

export const NAV = [
  { id: 'home', icon: 'home', label: 'nav.home', show: () => true, main: true },
  { id: 'chat', icon: 'chat', label: 'nav.chat', show: () => true, main: true, badge: 'chat' },
  { id: 'tasks', icon: 'tasks', label: 'nav.tasks', show: () => true, main: true },
  { id: 'calendar', icon: 'calendar', label: 'nav.calendar', show: () => true, main: true },
  { id: 'announcements', icon: 'megaphone', label: 'nav.announcements', show: () => true },
  { id: 'files', icon: 'folder', label: 'nav.files', show: () => true },
  { id: 'reports', icon: 'wheat', label: 'nav.reports', show: () => true },
  { id: 'requests', icon: 'inbox', label: 'nav.requests', show: () => true, badge: 'requests' },
  { id: 'finance', icon: 'wallet', label: 'nav.finance', show: () => canFinance(), lock: true },
  { id: 'office', icon: 'briefcase', label: 'nav.office', show: () => isCeoStaff(), lock: true },
  { id: 'team', icon: 'users', label: 'nav.team', show: () => true },
  { id: 'settings', icon: 'settings', label: 'nav.settings', show: () => true },
];
export const visibleNav = () => NAV.filter((n) => n.show());

// ---------- Routage par hash ----------
export function parseHash() {
  const raw = (location.hash || '#/home').replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const [name, id] = path.split('/');
  return { name: name || 'home', id: id || null, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export const navigate = (hash) => { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; };

const badges = { requests: 0 };
export async function refreshRequestBadge() {
  if (!canReviewRequests()) { badges.requests = 0; updateBadges(); return; }
  const { count } = await sb.from('requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'forwarded']).neq('requester', S.me.id);
  badges.requests = count || 0; updateBadges();
}

function badgeValue(kind) {
  if (kind === 'chat') return totalUnread();
  if (kind === 'requests') return badges.requests;
  return 0;
}

export function updateBadges() {
  document.querySelectorAll('[data-badge]').forEach((el) => {
    const n = badgeValue(el.dataset.badge);
    el.textContent = n > 99 ? '99+' : String(n);
    el.hidden = n === 0;
  });
  const bell = document.getElementById('bell-count');
  if (bell) { bell.textContent = notifState.unread > 99 ? '99+' : String(notifState.unread); bell.hidden = notifState.unread === 0; }
  const total = totalUnread() + notifState.unread;
  document.title = (total ? `(${total > 99 ? '99+' : total}) ` : '') + t('app.title');
  setAppBadge(Math.max(totalUnread(), 0) + notifState.items.filter((n) => !n.read_at && n.type !== 'chat').length);
}

function navButton(n, cls) {
  return h('a', { href: `#/${n.id}`, class: `${cls}`, dataset: { nav: n.id }, 'aria-label': t(n.label) },
    icon(n.icon, 22), h('span', { class: `${cls}__label` }, t(n.label)),
    n.badge ? h('b', { class: 'badge', dataset: { badge: n.badge }, hidden: true }, '0') : null,
    n.lock ? h('i', { class: 'lock-mark', title: t('common.restricted') }, icon('lock', 12)) : null);
}

export function buildShell(root) {
  const nav = visibleNav();
  const viewEl = h('main', { id: 'view', class: 'view', tabindex: '-1' });

  const side = h('aside', { class: 'sidebar', 'aria-label': 'Navigation' },
    h('a', { class: 'sidebar__brand', href: '#/home' },
      h('img', { src: 'assets/emblem.jpg', alt: '', width: 40, height: 40 }),
      h('div', {}, h('strong', {}, 'CULTURE'), h('span', {}, t('app.tagline')))),
    h('nav', { class: 'sidebar__nav' }, nav.map((n) => navButton(n, 'navlink'))),
    h('button', { class: 'sidebar__me', type: 'button', id: 'me-btn', onclick: (e) => openAvatarMenu(e.currentTarget) },
      avatar(S.me, 36, { noTitle: true }),
      h('div', { class: 'sidebar__me-t' }, h('strong', {}, S.me.full_name), h('span', {}, roleLabel(S.me))),
      icon('more', 18)));

  const top = h('header', { class: 'topbar' },
    h('a', { class: 'topbar__brand', href: '#/home' }, h('img', { src: 'assets/emblem.jpg', alt: 'Culture', width: 32, height: 32 })),
    h('h2', { class: 'topbar__title', id: 'topbar-title' }, ''),
    h('div', { class: 'topbar__sp' }),
    h('span', { id: 'install-slot' }),
    h('span', { id: 'offline-pill', class: 'pill pill--warn', hidden: true }, icon('wifiOff', 14), ' ', t('common.offline')),
    h('button', { class: 'icon-btn', type: 'button', id: 'bell-btn', 'aria-label': t('notif.title'), onclick: openNotifDrawer },
      icon('bell', 22), h('b', { class: 'badge badge--abs', id: 'bell-count', hidden: true }, '0')),
    h('button', { class: 'icon-btn topbar__me', type: 'button', 'aria-label': t('nav.settings'), onclick: (e) => openAvatarMenu(e.currentTarget) }, avatar(S.me, 30, { noTitle: true })));

  const mainNav = nav.filter((n) => n.main);
  const more = h('button', { class: 'bottomnav__item', type: 'button', onclick: openMoreSheet, dataset: { nav: 'more' }, 'aria-label': t('nav.more') },
    icon('more', 22), h('span', { class: 'bottomnav__item__label' }, t('nav.more')));
  const bottom = h('nav', { class: 'bottomnav', 'aria-label': 'Navigation' },
    mainNav.map((n) => navButton(n, 'bottomnav__item')), more);

  mount(root, h('div', { class: 'app' }, side, h('div', { class: 'main' }, top, h('div', { class: 'offline-bar', id: 'offline-bar', hidden: true }, icon('wifiOff', 16), ' ', t('common.offlineMsg')), viewEl), bottom));

  const syncOffline = () => {
    const off = !navigator.onLine;
    document.getElementById('offline-bar').hidden = !off;
    document.getElementById('offline-pill').hidden = !off;
  };
  window.addEventListener('online', syncOffline); window.addEventListener('offline', syncOffline); syncOffline();

  const refreshInstall = () => {
    const slot = document.getElementById('install-slot');
    if (!slot) return;
    clear(slot);
    if (canInstall()) slot.appendChild(h('button', { class: 'btn btn--gold btn--sm', type: 'button', onclick: promptInstall }, icon('download', 16), h('span', { class: 'hide-sm' }, t('install.btn'))));
  };
  refreshInstall(); bus.on('install', refreshInstall);
  bus.on('notifs', updateBadges); bus.on('overview', updateBadges);
  return viewEl;
}

export function setActiveNav(name) {
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === name || (a.dataset.nav === 'more' && !visibleNav().some((n) => n.main && n.id === name));
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const item = NAV.find((n) => n.id === name);
  const tt = document.getElementById('topbar-title');
  if (tt) tt.textContent = item ? t(item.label) : '';
}

export function roleLabel(u) {
  const base = t(`role.${u.role}`);
  if (u.role === 'pole_head' && u.pole_id) return `${base} · ${S.poleMap.get(u.pole_id)?.name || ''}`;
  return base;
}

// ---------- Menus ----------
function openAvatarMenu(anchor) {
  openMenu(anchor, [
    { label: t('nav.settings'), icon: 'user', onClick: () => navigate('#/settings') },
    { label: S.lang === 'fr' ? 'English' : 'Français', icon: 'globe', onClick: () => changeLang(S.lang === 'fr' ? 'en' : 'fr') },
    { label: currentTheme() === 'dark' ? t('settings.themeLight') : t('settings.themeDark'), icon: currentTheme() === 'dark' ? 'sun' : 'moon', onClick: () => changeTheme(currentTheme() === 'dark' ? 'light' : 'dark') },
    canInstall() ? { label: t('install.btn'), icon: 'download', onClick: promptInstall } : null,
    { divider: true },
    { label: t('nav.signout'), icon: 'logout', danger: true, onClick: () => signOut() },
  ]);
}

export async function changeLang(l) {
  setLang(l);
  if (S.me) { S.me.lang = l; sb.from('profiles').update({ lang: l }).eq('id', S.me.id).then(() => {}, () => {}); }
  bus.emit('lang');
}
export async function changeTheme(th) {
  applyTheme(th);
  if (S.me) { S.me.theme = th; sb.from('profiles').update({ theme: th }).eq('id', S.me.id).then(() => {}, () => {}); }
  bus.emit('theme');
}

function openMoreSheet() {
  const rest = visibleNav().filter((n) => !n.main);
  const ctl = openModal({
    title: t('nav.more'), sheet: true,
    content: h('div', { class: 'more-grid' }, rest.map((n) => h('a', { href: `#/${n.id}`, class: 'more-tile', onclick: () => ctl.close() },
      icon(n.icon, 26), h('span', {}, t(n.label)),
      n.badge ? h('b', { class: 'badge', dataset: { badge: n.badge }, hidden: true }, '0') : null))),
  });
  updateBadges();
}

// ---------- Notifications ----------
export function notifText(n) {
  if (n.type === 'chat') return { title: n.title, body: n.body };
  const sub = n.data?.sub === 'decision' ? `decision_${n.data?.status}` : (n.data?.sub || 'new');
  const phrase = t(`notif.${n.type}.${sub}`);
  const phraseIsTitle = ['due_today', 'overdue', 'decision_approved', 'decision_rejected'].includes(sub);
  return { title: phraseIsTitle ? phrase : `${n.title} ${phrase}`.trim(), body: n.body };
}
const NOTIF_ICON = { chat: 'chat', task: 'tasks', announcement: 'megaphone', request: 'inbox', event: 'calendar' };

let drawer = null;
function openNotifDrawer() {
  if (drawer) { closeDrawer(); return; }
  const list = h('div', { class: 'notif-list' });
  const pushBox = h('div', {});
  const render = () => {
    clear(list);
    if (!notifState.items.length) { list.appendChild(emptyState('bell', t('notif.empty'), t('notif.emptySub'))); return; }
    notifState.items.forEach((n) => {
      const { title, body } = notifText(n);
      list.appendChild(h('button', { class: `notif ${n.read_at ? '' : 'is-unread'}`, type: 'button', onclick: async () => {
        closeDrawer(); markNotifRead(n.id);
        if (n.link) navigate(n.link);
      } }, h('span', { class: `notif__ic notif__ic--${n.type}` }, icon(NOTIF_ICON[n.type] || 'bell', 18)),
      h('span', { class: 'notif__t' }, h('strong', {}, title), body ? h('span', {}, body) : null, h('small', {}, relTime(n.created_at)))));
    });
  };
  const off = bus.on('notifs', render);
  const panel = h('aside', { class: 'drawer', role: 'dialog', 'aria-label': t('notif.title') },
    h('div', { class: 'drawer__head' }, h('h2', {}, t('notif.title')),
      h('button', { class: 'link-btn', type: 'button', onclick: () => markAllNotifsRead() }, t('notif.markAll')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('common.close'), onclick: closeDrawer }, icon('x', 20))),
    pushBox, list);
  const back = h('div', { class: 'drawer-back', onmousedown: closeDrawer });
  drawer = { panel, back, off };
  document.body.append(back, panel);
  requestAnimationFrame(() => { panel.classList.add('in'); back.classList.add('in'); });
  document.addEventListener('keydown', escDrawer);
  render();
  loadNotifications().catch(() => {});
  pushState().then((st) => {
    if (st === 'off') {
      pushBox.appendChild(h('div', { class: 'notice notice--inline' }, h('span', {}, t('notif.enableCta')),
        h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: async () => {
          try { const r = await enablePush(); if (r === 'on') { toast(t('notif.enabled'), 'success'); clear(pushBox); } else toast(t('notif.denied'), 'error'); } catch { toast(t('notif.unavailable'), 'error'); }
        } }, t('notif.enable'))));
    }
  });
}
const escDrawer = (e) => { if (e.key === 'Escape') closeDrawer(); };
function closeDrawer() {
  if (!drawer) return;
  const d = drawer; drawer = null;
  d.off?.(); document.removeEventListener('keydown', escDrawer);
  d.panel.classList.remove('in'); d.back.classList.remove('in');
  setTimeout(() => { d.panel.remove(); d.back.remove(); }, 220);
}
export { closeDrawer };

// Notification au premier plan (toast cliquable)
export function foregroundToast(n) {
  const route = parseHash();
  if (n.type === 'chat' && route.name === 'chat' && route.id === n.data?.channel && document.visibilityState === 'visible') return;
  const { title, body } = notifText(n);
  const host = document.getElementById('toasts');
  const el = h('button', { class: 'toast toast--notif in', type: 'button', onclick: () => { el.remove(); markNotifRead(n.id); if (n.link) navigate(n.link); } },
    h('span', { class: `notif__ic notif__ic--${n.type}` }, icon(NOTIF_ICON[n.type] || 'bell', 18)),
    h('span', { class: 'notif__t' }, h('strong', {}, title), body ? h('span', {}, body) : null));
  host.appendChild(el);
  setTimeout(() => el.remove(), 6000);
}
