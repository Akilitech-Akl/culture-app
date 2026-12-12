import { sb } from './supabase.js';
import { S } from './state.js';
import { t, setLang } from './i18n.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';
import { toast, passwordProblems, fail } from './ui.js';
import { installCard } from './install.js';
import { applyTheme, currentTheme } from './theme.js';
import { cache } from './cache.js';
import { disablePush } from './push.js';

function langThemeSwitch(rerender) {
  return h('div', { class: 'auth-tools' },
    h('button', { class: 'chip', type: 'button', onclick: () => { setLang(S.lang === 'fr' ? 'en' : 'fr'); rerender(); }, 'aria-label': t('settings.language') },
      icon('globe', 16), S.lang === 'fr' ? 'FR' : 'EN'),
    h('button', { class: 'chip', type: 'button', 'aria-label': t('settings.theme'), onclick: () => { applyTheme(currentTheme() === 'dark' ? 'light' : 'dark'); rerender(); } },
      icon(currentTheme() === 'dark' ? 'sun' : 'moon', 16)));
}

function shell(children, rerender) {
  return h('div', { class: 'auth' },
    h('div', { class: 'auth__bg', 'aria-hidden': 'true' }),
    langThemeSwitch(rerender),
    h('div', { class: 'auth__card' }, children));
}

function pwInput(id, label, autocomplete) {
  const input = h('input', { class: 'input', id, type: 'password', autocomplete, required: true, minlength: 8, 'aria-label': label, placeholder: label });
  const toggle = h('button', { type: 'button', class: 'input-suffix', 'aria-label': t('login.showPw'), onclick: () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.replaceChildren(icon(show ? 'eyeOff' : 'eye', 18));
  } }, icon('eye', 18));
  return { input, node: h('div', { class: 'input-wrap' }, input, toggle) };
}

function brand() {
  return h('div', { class: 'auth__brand' },
    h('img', { src: 'assets/logo.jpg', alt: 'Culture', class: 'auth__logo', width: 220, height: 172 }));
}

// ---------------- Connexion ----------------
export function renderLogin(root, { notice } = {}) {
  const rerender = () => renderLogin(root, { notice });
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', required: true, placeholder: t('login.email'), 'aria-label': t('login.email'), inputmode: 'email', autocapitalize: 'none', spellcheck: 'false' });
  const pw = pwInput('pw', t('login.password'), 'current-password');
  const err = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, t('login.submit'));
  const form = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!email.value.trim() || !pw.input.value) { err.textContent = t('login.invalid'); return; }
    submit.disabled = true; submit.classList.add('is-busy');
    const { error } = await sb.auth.signInWithPassword({ email: email.value.trim().toLowerCase(), password: pw.input.value });
    submit.disabled = false; submit.classList.remove('is-busy');
    if (error) err.textContent = /rate|too many/i.test(error.message) ? t('login.tooMany') : t('login.invalid');
  } },
  h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('login.email')), email),
  h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('login.password')), pw.node),
  err, submit,
  h('button', { class: 'link-btn', type: 'button', onclick: () => renderForgot(root) }, t('login.forgot')));

  mount(root, shell([
    brand(),
    h('h1', { class: 'auth__title' }, t('login.title')),
    h('p', { class: 'muted auth__sub' }, t('login.sub')),
    notice ? h('div', { class: 'notice' }, notice) : null,
    form,
    installCard(),
    h('p', { class: 'auth__foot' }, icon('lock', 14), ' ', t('login.private')),
  ], rerender));
  email.focus();
}

// ---------------- Mot de passe oublié ----------------
export function renderForgot(root) {
  const rerender = () => renderForgot(root);
  const email = h('input', { class: 'input', type: 'email', required: true, autocomplete: 'username', placeholder: t('login.email'), 'aria-label': t('login.email') });
  const msg = h('div', { class: 'notice', hidden: true });
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, t('forgot.send'));
  mount(root, shell([
    brand(),
    h('h1', { class: 'auth__title' }, t('forgot.title')),
    h('p', { class: 'muted auth__sub' }, t('forgot.sub')),
    h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault(); submit.disabled = true;
      await sb.auth.resetPasswordForEmail(email.value.trim().toLowerCase(), { redirectTo: location.origin + location.pathname }).catch(() => {});
      msg.hidden = false; msg.textContent = t('forgot.sent');     // réponse identique que le compte existe ou non
      submit.disabled = false;
    } }, email, msg, submit,
    h('button', { class: 'link-btn', type: 'button', onclick: () => renderLogin(root) }, t('forgot.back'))),
  ], rerender));
}

// ---------------- Nouveau mot de passe (récupération, invitation, premier accès) ----------------
export function renderSetPassword(root, { forced = false, onDone } = {}) {
  const rerender = () => renderSetPassword(root, { forced, onDone });
  const a = pwInput('np1', t('pw.new'), 'new-password');
  const b = pwInput('np2', t('pw.confirm'), 'new-password');
  const err = h('div', { class: 'form-error', role: 'alert' });
  const rules = h('ul', { class: 'pw-rules' }, h('li', {}, t('pw.len')), h('li', {}, t('pw.mix')));
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, t('pw.save'));
  const update = () => {
    const probs = passwordProblems(a.input.value);
    [...rules.children].forEach((li, i) => li.classList.toggle('ok', !probs.includes(i === 0 ? 'pw.len' : 'pw.mix')));
  };
  a.input.addEventListener('input', update);
  mount(root, shell([
    brand(),
    h('h1', { class: 'auth__title' }, forced ? t('pw.firstTitle') : t('pw.title')),
    h('p', { class: 'muted auth__sub' }, forced ? t('pw.firstSub') : t('pw.sub')),
    h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (passwordProblems(a.input.value).length) { err.textContent = t('pw.weak'); return; }
      if (a.input.value !== b.input.value) { err.textContent = t('pw.mismatch'); return; }
      submit.disabled = true; submit.classList.add('is-busy');
      const { error } = await sb.auth.updateUser({ password: a.input.value });
      if (error) { submit.disabled = false; submit.classList.remove('is-busy'); err.textContent = /same|different/i.test(error.message) ? t('pw.same') : t('pw.weak'); return; }
      if (S.me) await sb.from('profiles').update({ must_change_password: false }).eq('id', S.me.id);
      toast(t('pw.done'), 'success');
      onDone?.();
    } },
    h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('pw.new')), a.node),
    h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('pw.confirm')), b.node),
    rules, err, submit,
    h('button', { class: 'link-btn', type: 'button', onclick: () => signOut() }, t('nav.signout'))),
  ], rerender));
}

// ---------------- Écrans d'état ----------------
export function renderBlocked(root) {
  mount(root, shell([
    brand(),
    h('h1', { class: 'auth__title' }, t('blocked.title')),
    h('p', { class: 'muted auth__sub' }, t('blocked.text')),
    h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => signOut() }, t('nav.signout')),
  ], () => renderBlocked(root)));
}

export function renderNotConfigured(root) {
  mount(root, shell([
    brand(),
    h('h1', { class: 'auth__title' }, t('cfg.title')),
    h('p', { class: 'muted auth__sub' }, t('cfg.text')),
    h('pre', { class: 'code' }, 'config.js\n  SUPABASE_URL\n  SUPABASE_ANON_KEY\n  VAPID_PUBLIC_KEY'),
  ], () => renderNotConfigured(root)));
}

export async function signOut(scope = 'local') {
  try { await disablePush(); } catch { /* ignore */ }
  try { await sb.auth.signOut({ scope }); } catch (e) { fail(e); }
  cache.clearAll();
}
