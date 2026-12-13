import { h, clear, append } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { initials, hueFrom, errMsg } from './util.js';
import { S } from './state.js';
import { isOnline } from './data.js';

// ---------- Toasts ----------
export function toast(msg, type = 'info', ms = 3600) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = h('div', { class: `toast toast--${type}`, role: type === 'error' ? 'alert' : 'status' }, msg);
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 250); }, ms);
}
export function toastAction(msg, label, onClick) {
  const host = document.getElementById('toasts');
  const el = h('div', { class: 'toast toast--info in', role: 'status' }, h('span', {}, msg),
    h('button', { class: 'toast__btn', onclick: () => { onClick(); el.remove(); } }, label));
  host.appendChild(el);
}
export const fail = (e) => { console.error(e); toast(errMsg(e), 'error'); };

// ---------- Modales ----------
let modalDepth = 0;
export function openModal({ title, content, actions = [], wide = false, sheet = true, onClose, className = '' }) {
  const prevFocus = document.activeElement;
  const body = h('div', { class: 'modal__body' }, content);
  const footer = h('div', { class: 'modal__foot' });
  const ctl = { el: null, body, close: null, setBusy: null };
  const btns = [];
  const dlg = h('div', { class: `modal ${wide ? 'modal--wide' : ''} ${sheet ? 'modal--sheet' : ''} ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '' },
    h('div', { class: 'modal__head' },
      h('h2', { class: 'modal__title' }, title || ''),
      h('button', { class: 'icon-btn', 'aria-label': t('common.close'), onclick: () => ctl.close() }, icon('x', 20))),
    body, actions.length ? footer : null);
  const backdrop = h('div', { class: 'backdrop', onmousedown: (e) => { if (e.target === backdrop) ctl.close(); } }, dlg);
  ctl.el = dlg;
  ctl.close = (result) => {
    document.removeEventListener('keydown', onKey, true);
    backdrop.classList.remove('in');
    setTimeout(() => backdrop.remove(), 180);
    modalDepth = Math.max(0, modalDepth - 1);
    if (!modalDepth) document.body.classList.remove('noscroll');
    if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch { /* ignore */ }
    onClose?.(result);
  };
  ctl.setBusy = (busy) => btns.forEach((b) => { b.disabled = busy; b.classList.toggle('is-busy', busy); });
  actions.forEach((a) => {
    const b = h('button', {
      class: `btn btn--${a.kind || 'ghost'}`, type: 'button',
      onclick: async () => {
        if (!a.onClick) { ctl.close(false); return; }
        ctl.setBusy(true);
        try { const r = await a.onClick(ctl); if (r !== false && !a.keepOpen) ctl.close(r); } catch (e) { fail(e); } finally { ctl.setBusy(false); }
      },
    }, a.label);
    btns.push(b); footer.appendChild(b);
  });
  function onKey(e) {
    if (e.key === 'Escape' && backdrop === lastBackdrop()) { e.stopPropagation(); ctl.close(); }
    if (e.key === 'Tab') {                        // piège le focus dans la modale
      const f = dlg.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (!f.length) return;
      const first = f[0]; const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  const lastBackdrop = () => { const all = document.querySelectorAll('.backdrop'); return all[all.length - 1]; };
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(backdrop);
  document.body.classList.add('noscroll');
  modalDepth++;
  requestAnimationFrame(() => {
    backdrop.classList.add('in');
    const first = dlg.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea, select');
    (first || dlg.querySelector('.btn--primary') || dlg).focus?.();
  });
  return ctl;
}

export function confirmBox({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    openModal({
      title: title || t('common.confirm'),
      content: h('p', { class: 'modal__text' }, message),
      sheet: true,
      actions: [
        { label: t('common.cancel'), kind: 'ghost', onClick: () => { done(false); } },
        { label: confirmLabel || t('common.confirm'), kind: danger ? 'danger' : 'primary', onClick: () => { done(true); } },
      ],
      onClose: () => done(false),
    });
  });
}

// ---------- Menu contextuel ----------
export function openMenu(anchor, items) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const menu = h('div', { class: 'menu', role: 'menu' },
    items.filter(Boolean).map((it) => it.divider
      ? h('div', { class: 'menu__sep' })
      : h('button', {
        class: `menu__item ${it.danger ? 'is-danger' : ''}`, role: 'menuitem', type: 'button',
        onclick: () => { close(); it.onClick?.(); },
      }, it.icon ? icon(it.icon, 18) : null, h('span', {}, it.label))));
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth; const mh = menu.offsetHeight;
  let left = Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8);
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
  function close() { menu.remove(); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('resize', close); }
  function outside(e) { if (!menu.contains(e.target)) close(); }
  function esc(e) { if (e.key === 'Escape') close(); }
  setTimeout(() => {
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', esc, true);
    window.addEventListener('resize', close);
  }, 0);
  menu.querySelector('button')?.focus();
  return close;
}

// ---------- Petits composants ----------
export function avatar(user, size = 36, opts = {}) {
  const name = user?.full_name || user?.name || '?';
  const el = h('span', {
    class: `avatar ${opts.class || ''}`,
    style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(11, Math.round(size * 0.38))}px` },
    title: opts.noTitle ? null : name,
    'aria-hidden': 'true',
  });
  if (user?.avatar_url) {
    const img = h('img', { src: user.avatar_url, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => { img.remove(); fallback(); });
    el.appendChild(img);
  } else fallback();
  function fallback() {
    el.style.background = `hsl(${hueFrom(name)} 32% 38%)`;
    el.appendChild(document.createTextNode(initials(name)));
  }
  if (opts.presence) {
    el.appendChild(h('i', { class: `presence ${isOnline(user) ? 'on' : ''}`, dataset: { uid: user?.id || '' } }));
  }
  return el;
}

// Met à jour les points verts déjà affichés quand la présence change (sans redessiner les écrans)
export function refreshPresenceDots() {
  document.querySelectorAll('.presence[data-uid]').forEach((d) => d.classList.toggle('on', isOnline(S.userMap.get(d.dataset.uid))));
}

export const pill = (text, tone = 'neutral', extra = '') => h('span', { class: `pill pill--${tone} ${extra}` }, text);
export const spinner = () => h('div', { class: 'spinner', role: 'status', 'aria-label': t('common.loading') });
export const loadingBlock = () => h('div', { class: 'loading-block' }, spinner());

export function emptyState(iconName, title, text, action) {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty__ic' }, icon(iconName, 30)),
    h('h3', {}, title),
    text ? h('p', {}, text) : null,
    action || null);
}

export function field(label, control, hint) {
  return h('label', { class: 'field' },
    h('span', { class: 'field__label' }, label),
    control,
    hint ? h('span', { class: 'field__hint' }, hint) : null);
}

export function select(options, value, attrs = {}) {
  return h('select', { class: 'input', ...attrs },
    options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(value ?? '') }, o.label)));
}

export function segmented(options, value, onChange, cls = '') {
  const wrap = h('div', { class: `segmented ${cls}`, role: 'tablist' });
  const render = (val) => {
    clear(wrap);
    options.forEach((o) => append(wrap, [h('button', {
      type: 'button', role: 'tab', class: `segmented__btn ${o.value === val ? 'is-active' : ''}`,
      'aria-selected': o.value === val ? 'true' : 'false',
      onclick: () => { render(o.value); onChange(o.value); },
    }, o.icon ? icon(o.icon, 16) : null, o.label ? h('span', {}, o.label) : null, o.badge ? h('b', { class: 'count' }, o.badge) : null)]));
  };
  render(value);
  wrap.set = render;
  return wrap;
}

export function pageHeader(title, subtitle, actions) {
  return h('div', { class: 'page-head' },
    h('div', { class: 'page-head__text' }, h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null),
    actions ? h('div', { class: 'page-head__actions' }, actions) : null);
}

export function card(children, cls = '') { return h('section', { class: `card ${cls}` }, children); }

export function btn(label, kind = 'ghost', onClick, iconName, attrs = {}) {
  return h('button', { type: 'button', class: `btn btn--${kind}`, onclick: onClick, ...attrs },
    iconName ? icon(iconName, 18) : null, label ? h('span', {}, label) : null);
}

export const userOf = (id) => S.userMap.get(id);
export const userName = (id) => S.userMap.get(id)?.full_name || t('common.unknown');
export const poleOf = (id) => (id ? S.poleMap.get(id) : null);
export const poleName = (id) => poleOf(id)?.name || t('common.noPole');

export function poleDot(poleId) {
  const p = poleOf(poleId);
  return h('i', { class: 'dot', style: { background: p?.color || 'var(--muted)' } });
}

// Bouton à action asynchrone qui empêche le double-clic
export function asyncBtn(label, kind, fn, iconName) {
  const b = btn(label, kind, async () => {
    if (b.disabled) return;
    b.disabled = true; b.classList.add('is-busy');
    try { await fn(); } catch (e) { fail(e); } finally { b.disabled = false; b.classList.remove('is-busy'); }
  }, iconName);
  return b;
}

// Force du mot de passe (aide visuelle ; la règle réelle est appliquée côté Supabase)
export function passwordProblems(pw) {
  const p = [];
  if (pw.length < 10) p.push('pw.len');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) p.push('pw.mix');
  return p;
}
