import { sb } from '../core/supabase.js';
import { h, mount, clear } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isCeoStaff, isPoleHead, isAssistant, myPole } from '../core/state.js';
import { pill, openModal, confirmBox, field, select, pageHeader, emptyState, toast, userName, poleName, poleDot, loadingBlock } from '../core/ui.js';
import { fmtMonth, fmtTime, fmtDate, fmtWeekday, isoDay, parseDay, startOfDay, addDays, toLocalInput, sameDay, debounce, linkify } from '../core/util.js';
import { fetchTasks, openTaskDetail } from './tasks.js';

const canEditEvent = (e) => e.created_by === S.me.id || isManager() || (isPoleHead() && e.pole_id && e.pole_id === myPole()) || (isAssistant() && ['ceo', 'company'].includes(e.scope));

// Couleur unique par élément : l'angle d'or (137,5°) écarte au maximum les teintes de deux éléments qui se suivent.
const hueColor = (i) => `hsl(${Math.round((i * 137.508) % 360)} ${[72, 62, 78][i % 3]}% ${[46, 52, 40][i % 3]}%)`;
const dayNum = (key) => Math.floor(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 86400000);
const softBg = (c) => `color-mix(in srgb, ${c} 20%, var(--surface))`;
const strongTx = (c) => `color-mix(in srgb, ${c} 62%, var(--text))`;

function scopeOptions() {
  const o = [{ value: 'private', label: t('cal.scope.private') }];
  if (isCeoStaff() || isPoleHead()) o.push({ value: 'pole', label: t('cal.scope.pole') });
  if (isCeoStaff()) { o.push({ value: 'company', label: t('cal.scope.company') }); o.push({ value: 'ceo', label: t('cal.scope.ceo') }); }
  return o;
}

export function openEventEditor(ev, defaults = {}) {
  const editing = !!ev;
  const day = defaults.day ? new Date(defaults.day) : new Date();
  const startDefault = new Date(day); if (!defaults.day) { startDefault.setMinutes(0, 0, 0); startDefault.setHours(startDefault.getHours() + 1); } else startDefault.setHours(9, 0, 0, 0);
  const base = ev || { title: '', description: '', starts_at: startDefault.toISOString(), ends_at: new Date(startDefault.getTime() + 3600_000).toISOString(), all_day: false, location: '', scope: defaults.scope || 'private', pole_id: myPole() || '' };
  const poleOpts = isCeoStaff() ? S.poles.map((p) => ({ value: p.id, label: p.name })) : S.poles.filter((p) => p.id === myPole()).map((p) => ({ value: p.id, label: p.name }));
  const f = {
    title: h('input', { class: 'input', value: base.title, maxlength: 200, placeholder: t('cal.title.ph') }),
    description: h('textarea', { class: 'input', rows: 3 }, base.description || ''),
    all_day: h('input', { type: 'checkbox', checked: base.all_day }),
    starts: h('input', { class: 'input', type: base.all_day ? 'date' : 'datetime-local', value: base.all_day ? isoDay(base.starts_at) : toLocalInput(base.starts_at) }),
    ends: h('input', { class: 'input', type: base.all_day ? 'date' : 'datetime-local', value: base.ends_at ? (base.all_day ? isoDay(base.ends_at) : toLocalInput(base.ends_at)) : '' }),
    location: h('input', { class: 'input', value: base.location || '', maxlength: 160, placeholder: t('cal.location.ph') }),
    scope: select(scopeOptions(), base.scope),
    pole: select(poleOpts, base.pole_id || poleOpts[0]?.value || ''),
  };
  f.all_day.addEventListener('change', () => {
    const ad = f.all_day.checked;
    [f.starts, f.ends].forEach((i) => { const v = i.value; i.type = ad ? 'date' : 'datetime-local'; i.value = v ? (ad ? v.slice(0, 10) : `${v.slice(0, 10)}T09:00`) : ''; });
  });
  const poleField = field(t('task.pole'), f.pole);
  const syncPole = () => { poleField.hidden = f.scope.value !== 'pole'; };
  f.scope.addEventListener('change', syncPole); syncPole();
  openModal({
    title: editing ? t('cal.edit') : t('cal.new'),
    content: h('div', {},
      field(t('cal.title'), f.title),
      h('label', { class: 'check' }, f.all_day, t('cal.allday')),
      h('div', { class: 'field-row' }, field(t('cal.start'), f.starts), field(t('cal.end'), f.ends)),
      field(t('cal.location'), f.location),
      field(t('task.desc'), f.description),
      field(t('cal.scope'), f.scope, t('cal.scope.hint')), poleField),
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.save'), kind: 'primary', onClick: async () => {
        if (!f.title.value.trim()) { toast(t('task.title.required'), 'error'); return false; }
        if (!f.starts.value) { toast(t('cal.start.required'), 'error'); return false; }
        const ad = f.all_day.checked;
        const starts = ad ? new Date(`${f.starts.value}T00:00:00`) : new Date(f.starts.value);
        const ends = f.ends.value ? (ad ? new Date(`${f.ends.value}T23:59:00`) : new Date(f.ends.value)) : null;
        if (ends && ends < starts) { toast(t('cal.end.invalid'), 'error'); return false; }
        const row = { title: f.title.value.trim(), description: f.description.value.trim(), all_day: ad, starts_at: starts.toISOString(), ends_at: ends ? ends.toISOString() : null,
          location: f.location.value.trim() || null, scope: f.scope.value, pole_id: f.scope.value === 'pole' ? f.pole.value : null };
        const { error } = editing ? await sb.from('events').update(row).eq('id', ev.id) : await sb.from('events').insert(row);
        if (error) throw error;
        toast(t('common.saved'), 'success'); bus.emit('local:events');
      } },
    ],
  });
}

function openEventDetail(ev) {
  const actions = [{ label: t('common.close'), kind: 'ghost' }];
  if (canEditEvent(ev)) {
    actions.unshift({ label: t('common.delete'), kind: 'danger', keepOpen: true, onClick: async (c) => {
      if (!(await confirmBox({ message: t('cal.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return false;
      const { error } = await sb.from('events').delete().eq('id', ev.id); if (error) throw error;
      c.close(); bus.emit('local:events'); return false; } });
    actions.push({ label: t('common.edit'), kind: 'primary', keepOpen: true, onClick: (c) => { c.close(); openEventEditor(ev); return false; } });
  }
  const when = ev.all_day ? fmtDate(ev.starts_at, { weekday: 'long', day: 'numeric', month: 'long' })
    : `${fmtDate(ev.starts_at, { weekday: 'long', day: 'numeric', month: 'long' })} · ${fmtTime(ev.starts_at)}${ev.ends_at ? ` – ${fmtTime(ev.ends_at)}` : ''}`;
  openModal({ title: ev.title, actions, content: h('div', { class: 'stack' },
    h('div', { class: 'row row--wrap' }, pill(t(`cal.scope.${ev.scope}`), ev.scope === 'ceo' ? 'gold' : 'primary'), ev.pole_id ? h('span', { class: 'meta-pole' }, poleDot(ev.pole_id), poleName(ev.pole_id)) : null),
    h('div', { class: 'row' }, icon('clock', 18), h('span', {}, when)),
    ev.location ? h('div', { class: 'row' }, icon('mapPin', 18), h('span', {}, ev.location)) : null,
    ev.description ? h('p', { class: 'pre' }, linkify(ev.description)) : null,
    h('small', { class: 'muted' }, `${t('task.createdBy')}: ${userName(ev.created_by)}`)) });
}

export default async function render(container) {
  const st = { colors: new Map(), month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), selected: new Date(), events: [], tasks: [] };
  const grid = h('div', { class: 'cal__grid' });
  const dayPanel = h('div', { class: 'cal__day' });
  const title = h('h2', { class: 'cal__title' });
  const nav = h('div', { class: 'row' },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('common.prev'), onclick: () => shift(-1) }, icon('back', 22)),
    title,
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('common.next'), onclick: () => shift(1) }, icon('chevronRight', 22)),
    h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => { const n = new Date(); st.month = new Date(n.getFullYear(), n.getMonth(), 1); st.selected = n; load(); } }, t('common.today')));
  mount(container,
    pageHeader(t('nav.calendar'), t('cal.subtitle'), h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openEventEditor(null, { day: st.selected }) }, icon('plus', 18), t('cal.new'))),
    h('div', { class: 'cal' }, h('section', { class: 'card cal__main' }, nav, h('div', { class: 'cal__dow' }, [0, 1, 2, 3, 4, 5, 6].map((i) => h('span', {}, fmtWeekday(new Date(2024, 0, 1 + i), 'short')))), grid), dayPanel));
  mount(grid, loadingBlock());

  function shift(n) { st.month = new Date(st.month.getFullYear(), st.month.getMonth() + n, 1); load(); }

  async function load() {
    const from = addDays(st.month, -7); const to = addDays(new Date(st.month.getFullYear(), st.month.getMonth() + 1, 1), 7);
    const [ev, tasks] = await Promise.all([
      sb.from('events').select('*').gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at'),
      st.tasks.length ? Promise.resolve(st.tasks) : fetchTasks().catch(() => []),
    ]);
    st.events = ev.data || []; st.tasks = tasks;
    // un index par jour + rang dans la journée => couleur stable et différente d'un jour (ou d'un élément) à l'autre
    st.colors = new Map(); const perDay = new Map();
    const place = (id, key) => { const n = perDay.get(key) || 0; perDay.set(key, n + 1); st.colors.set(id, hueColor(dayNum(key) * 5 + n)); };
    [...st.events].sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1)).forEach((e) => place(e.id, isoDay(e.starts_at)));
    [...st.tasks].filter((k) => k.due_date).sort((a, b) => (a.id < b.id ? -1 : 1)).forEach((k) => place(k.id, k.due_date));
    draw();
  }

  const colOf = (it) => st.colors.get(it.id) || 'var(--primary)';
  const itemsOn = (d) => {
    const key = isoDay(d);
    const evs = st.events.filter((e) => isoDay(e.starts_at) === key || (e.ends_at && e.all_day && key >= isoDay(e.starts_at) && key <= isoDay(e.ends_at)));
    const tks = st.tasks.filter((k) => k.due_date === key && k.assigned_to === S.me.id && k.status !== 'done');
    return { evs, tks };
  };

  function draw() {
    title.textContent = fmtMonth(st.month);
    const first = st.month; const offset = (first.getDay() + 6) % 7;      // lundi = 0
    const start = addDays(first, -offset);
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      if (i >= 35 && d.getMonth() !== first.getMonth()) break;
      const { evs, tks } = itemsOn(d);
      const cls = ['cal__cell', d.getMonth() !== first.getMonth() ? 'is-out' : '', sameDay(d, new Date()) ? 'is-today' : '', sameDay(d, st.selected) ? 'is-sel' : ''].join(' ');
      cells.push(h('button', { class: cls, type: 'button', onclick: () => { st.selected = d; draw(); }, ondblclick: () => openEventEditor(null, { day: d }), 'aria-label': fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' }) },
        h('span', { class: 'cal__num' }, d.getDate()),
        h('span', { class: 'cal__marks' }, evs.slice(0, 2).map((e) => h('i', { class: 'mk', style: { background: colOf(e) } })), tks.slice(0, 2).map((k) => h('i', { class: 'mk', style: { background: colOf(k) } })), evs.length > 2 ? h('small', {}, `+${evs.length - 2}`) : null),
        h('span', { class: 'cal__titles' }, evs.slice(0, 2).map((e) => h('span', { class: 'cal__ev', style: { background: softBg(colOf(e)), color: strongTx(colOf(e)), borderLeft: `3px solid ${colOf(e)}` } }, e.title)))));
    }
    mount(grid, cells);
    drawDay();
  }

  function drawDay() {
    const { evs, tks } = itemsOn(st.selected);
    mount(dayPanel, h('section', { class: 'card' },
      h('div', { class: 'card__head' }, h('h3', {}, fmtDate(st.selected, { weekday: 'long', day: 'numeric', month: 'long' })),
        h('button', { class: 'btn btn--soft btn--sm', type: 'button', onclick: () => openEventEditor(null, { day: st.selected }) }, icon('plus', 16), t('common.add'))),
      (evs.length || tks.length) ? h('div', { class: 'list' },
        evs.map((e) => h('button', { class: 'list__item', type: 'button', onclick: () => openEventDetail(e) },
          h('i', { class: 'bar', style: { background: colOf(e) } }),
          h('span', { class: 'list__main' }, h('strong', {}, e.title), h('small', {}, (e.all_day ? t('cal.allday') : `${fmtTime(e.starts_at)}${e.ends_at ? ` – ${fmtTime(e.ends_at)}` : ''}`) + (e.location ? ` · ${e.location}` : ''))),
          pill(t(`cal.scope.${e.scope}`), e.scope === 'ceo' ? 'gold' : 'neutral'))),
        tks.map((k) => h('button', { class: 'list__item', type: 'button', onclick: () => openTaskDetail(k) }, h('i', { class: 'bar', style: { background: colOf(k) } }), h('span', { class: 'list__main' }, h('strong', {}, k.title), h('small', {}, t('cal.taskdue'))), icon('tasks', 16)))) : emptyState('calendar', t('cal.noevents'), t('cal.noevents.sub'))));
  }

  await load();
  const refresh = debounce(() => { st.tasks = []; load(); }, 400);
  const offs = [bus.on('rt:events', refresh), bus.on('local:events', refresh), bus.on('rt:tasks', refresh)];
  return () => offs.forEach((f) => f());
}
