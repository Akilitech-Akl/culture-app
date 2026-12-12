import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { openModal, toast } from './ui.js';
import { isIOS, isStandalone } from './util.js';
import { bus } from './state.js';

let deferred = null;

export function initInstall() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; bus.emit('install'); });
  window.addEventListener('appinstalled', () => { deferred = null; bus.emit('install'); toast(t('install.done'), 'success'); });
}

export const onInstallChange = (fn) => bus.on('install', fn);
export const canInstall = () => !isStandalone() && (!!deferred || isIOS());
export const isInstalled = () => isStandalone();

export async function promptInstall() {
  if (deferred) {
    deferred.prompt();
    try { await deferred.userChoice; } catch { /* ignore */ }
    deferred = null; bus.emit('install');
    return;
  }
  showInstallHelp();
}

export function showInstallHelp() {
  const ios = isIOS();
  const steps = ios
    ? [t('install.ios1'), t('install.ios2'), t('install.ios3')]
    : [t('install.gen1'), t('install.gen2')];
  openModal({
    title: t('install.title'),
    content: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, t('install.intro')),
      h('ol', { class: 'steps' }, steps.map((s) => h('li', {}, s))),
      ios ? h('p', { class: 'hint' }, icon('share', 16), ' ', t('install.iosHint')) : null),
    actions: [{ label: t('common.close'), kind: 'primary' }],
  });
}

// Carte d'installation (écran de connexion / bandeau de l'accueil)
export function installCard(compact = false) {
  if (!canInstall()) return null;
  return h('div', { class: `install-card ${compact ? 'install-card--compact' : ''}` },
    h('img', { src: 'icons/icon-192.png', alt: '', width: 44, height: 44 }),
    h('div', { class: 'install-card__txt' }, h('strong', {}, t('install.cta')), h('span', {}, t('install.sub'))),
    h('button', { class: 'btn btn--gold', type: 'button', onclick: promptInstall }, icon('download', 18), t('install.btn')));
}
