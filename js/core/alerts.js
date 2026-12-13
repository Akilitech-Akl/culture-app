// Alertes qui ne doivent pas passer inaperçues :
//  - les annonces non lues s'affichent en grand jusqu'au « J'ai lu » ;
//  - l'activation des notifications est proposée dès la connexion (au lieu d'être cachée dans Réglages).
import { sb } from './supabase.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { S } from './state.js';
import { openModal, avatar, userOf, userName, toast } from './ui.js';
import { fmtDateTime, linkify } from './util.js';
import { pushState, enablePush } from './push.js';

const ASK_KEY = 'culture-push-asked';
const ASK_EVERY = 20 * 3600 * 1000;          // on redemande au plus une fois par jour
const MAX_AGE = 30 * 24 * 3600 * 1000;       // annonces de moins de 30 jours
let showing = false;
let wired = false;

function modal(opts) {
  return new Promise((resolve) => openModal({ ...opts, onClose: resolve }));
}

// Affiche une à une les annonces non lues (hors les siennes), de la plus ancienne à la plus récente.
// Fermée sans « J'ai lu », l'annonce revient à la prochaine ouverture de l'application.
export async function showUnreadAnnouncements() {
  if (showing || !S.me) return;
  showing = true;
  try {
    const since = new Date(Date.now() - MAX_AGE).toISOString();
    const [a, r] = await Promise.all([
      sb.from('announcements').select('*').neq('created_by', S.me.id).gte('created_at', since)
        .order('created_at', { ascending: false }).limit(10),
      sb.from('announcement_reads').select('announcement_id').eq('user_id', S.me.id),
    ]);
    if (a.error || r.error) return;
    const read = new Set((r.data || []).map((x) => x.announcement_id));
    const unread = (a.data || []).filter((x) => !read.has(x.id)).reverse();
    for (const ann of unread) {
      const ok = await modal({
        title: t('ann.popup.title'),
        className: 'modal--alert',
        content: h('div', { class: 'stack' },
          h('div', { class: 'row' }, avatar(userOf(ann.created_by), 38),
            h('div', { class: 'list__main' }, h('strong', {}, userName(ann.created_by)), h('small', {}, fmtDateTime(ann.created_at)))),
          h('h3', { class: 'ann__title' }, ann.title),
          ann.body ? h('p', { class: 'pre' }, linkify(ann.body)) : null),
        actions: [{ label: t('ann.markread'), kind: 'primary', onClick: async () => {
          const { error } = await sb.from('announcement_reads').insert({ announcement_id: ann.id });
          if (error && error.code !== '23505') throw error;
          return true;
        } }],
      });
      if (ok !== true) break;
    }
    if (unread.length && location.hash.startsWith('#/announcements')) window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch (e) {
    console.warn('annonces', e);
  } finally {
    showing = false;
  }
}

// Propose d'activer les notifications sur cet appareil tant qu'elles ne le sont pas.
export async function promptPush() {
  let st;
  try { st = await pushState(); } catch { return; }
  if (st === 'on' || st === 'unsupported' || st === 'not-configured') return;
  try {
    if (Date.now() - (Number(localStorage.getItem(ASK_KEY)) || 0) < ASK_EVERY) return;
    localStorage.setItem(ASK_KEY, String(Date.now()));
  } catch { /* stockage indisponible : on demande quand même */ }
  const text = st === 'ios-install' ? t('push.ask.ios') : st === 'denied' ? t('push.ask.denied') : t('push.ask.text');
  const actions = st === 'off'
    ? [{ label: t('push.ask.later') },
       { label: t('push.enable'), kind: 'primary', onClick: async () => {
         const res = await enablePush();
         toast(res === 'on' ? t('push.enabled') : t('push.denied'), res === 'on' ? 'success' : 'error');
       } }]
    : [{ label: t('common.ok'), kind: 'primary' }];
  await modal({
    title: t('push.ask.title'),
    className: 'modal--alert',
    content: h('div', { class: 'stack' }, h('div', { class: 'alert-ic' }, icon('bell', 28)), h('p', {}, text)),
    actions,
  });
}

// Au démarrage : d'abord les annonces, ensuite la demande de notifications.
export async function runAlerts() {
  if (!wired) {
    wired = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && S.me) showUnreadAnnouncements();
    });
  }
  await showUnreadAnnouncements();
  await promptPush();
}
