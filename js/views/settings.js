import { sb } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus } from '../core/state.js';
import { avatar, card, field, select, segmented, pageHeader, toast, fail, pill, confirmBox, passwordProblems, poleName } from '../core/ui.js';
import { changeLang, changeTheme } from '../core/shell.js';
import { pushState, enablePush, disablePush, localTest, detachDevice } from '../core/push.js';
import { canInstall, promptInstall, isInstalled, onInstallChange } from '../core/install.js';
import { isIOS } from '../core/util.js';

const TYPES = ['chat', 'task', 'announcement', 'request', 'event'];

async function resizeImage(file, size = 256) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
  canvas.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('image'))), 'image/jpeg', 0.86));
}

export default async function render(container) {
  const me = S.me;
  const root = h('div', { class: 'grid grid--2 settings' });
  const colA = h('div', { class: 'stack' }); const colB = h('div', { class: 'stack' });
  root.append(colA, colB);
  mount(container, pageHeader(t('nav.settings'), t('settings.subtitle')), root);

  const saveProfile = async (patch) => {
    const { error } = await sb.from('profiles').update(patch).eq('id', me.id);
    if (error) { fail(error); return false; }
    Object.assign(S.me, patch); const u = S.userMap.get(me.id); if (u) Object.assign(u, patch); bus.emit('directory'); return true;
  };

  // ---------- Profil ----------
  const avatarHolder = h('div', {}); const drawAvatar = () => mount(avatarHolder, avatar(S.me, 72, { noTitle: true }));
  drawAvatar();
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0]; fileInput.value = ''; if (!f) return;
    try {
      const blob = await resizeImage(f);
      const path = `${me.id}/${Date.now()}.jpg`;
      const { error } = await sb.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
      if (error) throw error;
      const old = S.me.avatar_url?.split('/avatars/')[1]?.split('?')[0];
      const url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
      if (await saveProfile({ avatar_url: url })) { drawAvatar(); toast(t('common.saved'), 'success'); if (old) sb.storage.from('avatars').remove([old]).catch(() => {}); }
    } catch (e) { fail(e); }
  });
  const f = {
    name: h('input', { class: 'input', value: me.full_name, maxlength: 120 }),
    title: h('input', { class: 'input', value: me.title || '', maxlength: 120, placeholder: t('team.title.ph') }),
    phone: h('input', { class: 'input', value: me.phone || '', maxlength: 40, inputmode: 'tel', placeholder: '+243 …' }),
    status: select(['available', 'field', 'busy', 'away'].map((s) => ({ value: s, label: t(`status.${s}`) })), me.status),
  };
  mount(colA, card([
    h('div', { class: 'card__head' }, h('h3', {}, t('settings.profile'))),
    h('div', { class: 'row pad-b' }, avatarHolder, h('div', { class: 'stack stack--tight' },
      h('div', { class: 'row row--wrap' }, pill(t(`role.${me.role}`), 'gold'), me.pole_id ? pill(poleName(me.pole_id), 'primary') : null),
      h('div', { class: 'row' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => fileInput.click() }, icon('image', 16), t('settings.photo')), fileInput))),
    field(t('team.name'), f.name), h('div', { class: 'field-row' }, field(t('team.jobtitle'), f.title), field(t('team.phone'), f.phone)),
    field(t('settings.status'), f.status), h('p', { class: 'muted small' }, `${t('login.email')}: ${me.email}`),
    h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
      if (f.name.value.trim().length < 2) { toast(t('team.invalid'), 'error'); return; }
      if (await saveProfile({ full_name: f.name.value.trim(), title: f.title.value.trim() || null, phone: f.phone.value.trim() || null, status: f.status.value })) toast(t('common.saved'), 'success'); } }, t('common.save'))]));

  // ---------- Préférences ----------
  const langSeg = segmented([{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }], S.lang, async (v) => { await changeLang(v); });
  const themeSeg = segmented([{ value: 'light', label: t('settings.theme.light'), icon: 'sun' }, { value: 'dark', label: t('settings.theme.dark'), icon: 'moon' }, { value: 'auto', label: t('settings.theme.auto') }], S.theme, async (v) => { await changeTheme(v); });
  mount(colB, card([h('div', { class: 'card__head' }, h('h3', {}, t('settings.prefs'))),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('settings.language')), langSeg),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('settings.theme')), themeSeg)]));

  // ---------- Notifications ----------
  const pushBox = h('div', { class: 'stack' });
  async function drawPush() {
    const s = await pushState();
    const txt = { unsupported: t('push.unsupported'), 'ios-install': t('push.install'), 'not-configured': t('push.novapid'), denied: t('push.denied'), off: t('push.off'), on: t('push.on') }[s];
    mount(pushBox,
      h('div', { class: `push-state push-state--${s}` }, icon(s === 'on' ? 'bell' : 'alert', 20), h('div', {}, h('strong', {}, t(`push.state.${s}`)), h('p', { class: 'muted small' }, txt))),
      h('div', { class: 'row row--wrap' },
        s === 'off' ? h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
          try { const r = await enablePush(); if (r === 'denied') toast(t('push.denied'), 'error'); else toast(t('push.enabled'), 'success'); } catch (e) { toast(e.message === 'push-unavailable' ? t('push.novapid') : t('err.generic'), 'error'); } drawPush(); } }, icon('bell', 18), t('push.enable')) : null,
        s === 'on' ? h('button', { class: 'btn btn--ghost', type: 'button', onclick: async () => { await disablePush(); toast(t('push.disabled'), 'success'); drawPush(); } }, t('push.disable')) : null,
        s === 'on' ? h('button', { class: 'btn btn--soft', type: 'button', onclick: () => localTest('Culture', t('push.test.body')).catch(fail) }, t('push.test')) : null,
        s === 'ios-install' && canInstall() ? h('button', { class: 'btn btn--primary', type: 'button', onclick: () => promptInstall() }, t('install.cta')) : null));
  }
  drawPush();
  const prefs = { ...(S.me.notif_prefs || {}) };
  mount(colB, card([h('div', { class: 'card__head' }, h('h3', {}, t('settings.notifs'))), pushBox, h('hr', { class: 'divider' }),
    h('p', { class: 'muted small' }, t('settings.notifs.types')),
    ...TYPES.map((k) => h('label', { class: 'switch' }, h('span', { class: 'switch__txt' }, h('strong', {}, t(`notif.type.${k}`)), h('small', {}, t(`notif.type.${k}.hint`))),
      h('input', { type: 'checkbox', checked: prefs[k] !== false, onchange: async (e) => {
        prefs[k] = e.target.checked; if (!(await saveProfile({ notif_prefs: { ...prefs } }))) e.target.checked = !e.target.checked; } })))]));

  // ---------- Installation ----------
  const instBox = h('div', {});
  const drawInst = () => mount(instBox, isInstalled() ? h('div', { class: 'row' }, pill(t('install.installed'), 'ok'), h('span', { class: 'muted small' }, t('install.installed.sub')))
    : h('div', { class: 'stack' }, h('p', { class: 'muted' }, isIOS() ? t('install.ios.intro') : t('install.sub')), h('button', { class: 'btn btn--primary', type: 'button', onclick: () => promptInstall() }, icon('download', 18), t('install.cta'))));
  drawInst(); const offInst = onInstallChange(drawInst);
  mount(colB, card([h('div', { class: 'card__head' }, h('h3', {}, t('install.title'))), instBox]));

  // ---------- Sécurité ----------
  const pw1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: t('setpw.new') });
  const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: t('setpw.confirm') });
  mount(colA, card([h('div', { class: 'card__head' }, h('h3', {}, t('settings.security'))),
    field(t('setpw.new'), pw1), field(t('setpw.confirm'), pw2), h('ul', { class: 'rules' }, h('li', {}, t('pw.len')), h('li', {}, t('pw.mix'))),
    h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
      const p = passwordProblems(pw1.value); if (p.length) { toast(p.map((k) => t(k)).join(' · '), 'error'); return; }
      if (pw1.value !== pw2.value) { toast(t('setpw.mismatch'), 'error'); return; }
      const { error } = await sb.auth.updateUser({ password: pw1.value });
      if (error) { toast(/same/i.test(error.message) ? t('setpw.same') : /weak|pwned/i.test(error.message) ? t('setpw.weak') : t('err.generic'), 'error'); return; }
      pw1.value = ''; pw2.value = ''; toast(t('setpw.done'), 'success'); } }, t('settings.changepw')),
    h('hr', { class: 'divider' }),
    h('div', { class: 'row row--between row--wrap' }, h('div', { class: 'list__main' }, h('strong', {}, t('settings.signoutall')), h('small', {}, t('settings.signoutall.hint'))),
      h('button', { class: 'btn btn--ghost', type: 'button', onclick: async () => {
        if (!(await confirmBox({ message: t('settings.signoutall.confirm'), confirmLabel: t('settings.signoutall') }))) return;
        await detachDevice(); await sb.auth.signOut({ scope: 'global' }); } }, icon('logout', 18), t('settings.signoutall')))]));

  mount(colA, card([h('div', { class: 'card__head' }, h('h3', {}, t('settings.about'))),
    h('p', { class: 'muted small' }, `Culture · ${t('app.tagline')}`), h('p', { class: 'muted small' }, t('settings.about.privacy')),
    h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => bus.emit('logout') }, icon('logout', 16), t('nav.logout'))]));

  return () => offInst();
}
