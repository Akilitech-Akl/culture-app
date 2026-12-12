import { S } from './state.js';
import { t } from './i18n.js';
import { h } from './dom.js';

export const loc = () => (S.lang === 'en' ? 'en-GB' : 'fr-FR');

export const fmtDate = (d, opts = { day: '2-digit', month: 'short', year: 'numeric' }) =>
  new Intl.DateTimeFormat(loc(), opts).format(new Date(d));
export const fmtTime = (d) =>
  new Intl.DateTimeFormat(loc(), { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
export const fmtDateTime = (d) =>
  new Intl.DateTimeFormat(loc(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
export const fmtMonth = (d) =>
  new Intl.DateTimeFormat(loc(), { month: 'long', year: 'numeric' }).format(new Date(d));
export const fmtWeekday = (d, style = 'short') =>
  new Intl.DateTimeFormat(loc(), { weekday: style }).format(new Date(d));

export function isoDay(d = new Date()) {
  const x = new Date(d);
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${x.getFullYear()}-${m}-${day}`;
}
// 'YYYY-MM-DD' -> Date locale à minuit (évite le décalage UTC)
export function parseDay(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const sameDay = (a, b) => isoDay(a) === isoDay(b);

export function toLocalInput(d) {      // -> 'YYYY-MM-DDTHH:mm' pour <input type="datetime-local">
  const x = new Date(d);
  return `${isoDay(x)}T${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
}

export function relTime(d) {
  const diff = (new Date(d).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(loc(), { numeric: 'auto' });
  if (abs < 45) return t('time.now');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return fmtDate(d);
}

export function dayLabel(d) {
  const x = startOfDay(d);
  const today = startOfDay(new Date());
  const diff = Math.round((today - x) / 86400000);
  if (diff === 0) return t('common.today');
  if (diff === 1) return t('common.yesterday');
  return fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' });
}

export function money(amount, cur = 'USD') {
  return new Intl.NumberFormat(loc(), {
    style: 'currency', currency: cur,
    maximumFractionDigits: cur === 'CDF' ? 0 : 2,
  }).format(Number(amount) || 0);
}
export const num = (n, max = 2) => new Intl.NumberFormat(loc(), { maximumFractionDigits: max }).format(Number(n) || 0);

export const initials = (name = '') =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export function hueFrom(str = '') {
  let hsh = 0;
  for (let i = 0; i < str.length; i++) hsh = (hsh * 31 + str.charCodeAt(i)) % 360;
  return hsh;
}

export function bytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function debounce(fn, ms = 250) {
  let id;
  const wrapped = (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); };
  wrapped.cancel = () => clearTimeout(id);
  return wrapped;
}

export function groupBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

export const uuid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

export function safeFileName(name) {
  const base = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(-80);
  return base || 'file';
}

// Texte -> nœuds (liens http(s) cliquables, retours à la ligne conservés par CSS), sans innerHTML
const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;
export function linkify(text, highlightNames = []) {
  const out = [];
  let last = 0;
  const s = String(text ?? '');
  const pushPlain = (str) => {
    if (!str) return;
    if (!highlightNames.length) { out.push(str); return; }
    const esc = highlightNames.filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!esc.length) { out.push(str); return; }
    const re = new RegExp(`(@(?:${esc.join('|')}))`, 'gi');
    str.split(re).forEach((part, i) => {
      if (i % 2 === 1) out.push(h('span', { class: 'mention' }, part)); else if (part) out.push(part);
    });
  };
  for (const m of s.matchAll(URL_RE)) {
    pushPlain(s.slice(last, m.index));
    out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer nofollow' }, m[0]));
    last = m.index + m[0].length;
  }
  pushPlain(s.slice(last));
  return out;
}

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;            // neutralise les formules Excel
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function downloadCSV(filename, rows) {
  const body = '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
  return Promise.resolve();
}

export function errMsg(e) {
  const m = String(e?.message || e || '');
  if (e?.code === '42501' || /row-level security|permission denied|forbidden/i.test(m)) return t('err.forbidden');
  if (/Failed to fetch|NetworkError|network|offline/i.test(m) || !navigator.onLine) return t('err.network');
  if (e?.code === '23505') return t('err.duplicate');
  if (/Invalid login/i.test(m)) return t('login.invalid');
  return t('err.generic');
}

export const isCoarse = () => matchMedia('(pointer: coarse)').matches;
export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
