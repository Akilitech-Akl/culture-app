import { S, bus } from './state.js';

// Routes hash : #/chat/<id>?x=y
export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name: parts[0] || 'home', id: parts[1] || null, query };
}

export function go(path, replace = false) {
  const target = '#/' + path.replace(/^#?\/?/, '');
  if (replace) history.replaceState(null, '', target);
  else if (location.hash !== target) { location.hash = target; return; }
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function startRouter(onRoute) {
  const handler = () => {
    S.route = parseHash();
    onRoute(S.route);
    bus.emit('route', S.route);
  };
  window.addEventListener('hashchange', handler);
  handler();
  return () => window.removeEventListener('hashchange', handler);
}
