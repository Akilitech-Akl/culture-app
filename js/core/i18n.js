import { S } from './state.js';
import fr from '../i18n/fr.js';
import en from '../i18n/en.js';

const DICT = { fr, en };

export function t(key, vars) {
  let s = DICT[S.lang]?.[key] ?? DICT.fr[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return s;
}

export function setLang(lang) {
  S.lang = lang === 'en' ? 'en' : 'fr';
  try { localStorage.setItem('culture.lang', S.lang); } catch { /* ignore */ }
  document.documentElement.lang = S.lang;
  document.title = t('app.title');
}

export function initLang() {
  let l = 'fr';
  try { l = localStorage.getItem('culture.lang') || 'fr'; } catch { /* ignore */ }
  setLang(l);
}

export const hasKey = (k) => k in fr && k in en;
