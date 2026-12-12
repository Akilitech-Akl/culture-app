import { S } from './state.js';

let mq;
function resolve(pref) {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(pref = S.theme) {
  S.theme = ['light', 'dark', 'auto'].includes(pref) ? pref : 'auto';
  const r = resolve(S.theme);
  document.documentElement.dataset.theme = r;
  document.getElementById('theme-color')?.setAttribute('content', r === 'dark' ? '#0e1712' : '#1f4d36');
  try { localStorage.setItem('culture.theme', S.theme); } catch { /* ignore */ }
}

export function initTheme() {
  let p = 'auto';
  try { p = localStorage.getItem('culture.theme') || 'auto'; } catch { /* ignore */ }
  applyTheme(p);
  mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener?.('change', () => { if (S.theme === 'auto') applyTheme('auto'); });
}

export const currentTheme = () => document.documentElement.dataset.theme;
