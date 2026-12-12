import { sb } from '../core/supabase.js';
import { h, mount, clear } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isCeoStaff, canFinance, canReviewRequests } from '../core/state.js';
import { totalUnread } from '../core/data.js';
import { card, pill, avatar, emptyState, loadingBlock, poleDot, userName, poleName } from '../core/ui.js';
import { fmtDate, fmtTime, relTime, money, isoDay, startOfDay, addDays, debounce, fmtWeekday } from '../core/util.js';
import { fetchTasks, taskRow, openTaskDetail, openTaskEditor } from './tasks.js';
import { installCard } from '../core/install.js';
import { go } from '../core/router.js';

export default async function render(container) {
  const greetKey = () => { const hr = new Date().getHours(); return hr < 12 ? 'home.hello.morning' : hr < 18 ? 'home.hello.afternoon' : 'home.hello.evening'; };
  const first = (S.me.full_name || '').split(' ')[0] || '';

  const hero = h('section', { class: 'hero' },
    h('div', { class: 'hero__txt' },
      h('small', {}, fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })),
      h('h1', {}, `${t(greetKey())}${first ? `, ${first}` : ''}`),
      h('p', {}, t(`home.tag.${S.me.role}`))));
  const kpis = h('div', { class: 'grid grid--4 kpis' });
  const body = h('div', { class: 'grid grid--main' });
  const left = h('div', { class: 'stack' });
  const right = h('div', { class: 'stack' });
  body.append(left, right);
  mount(container, hero, installCard({ compact: true }), kpis, body);
  mount(left, loadingBlock());

  const kpi = (iconName, label, value, tone, href) => h('a', { class: `kpi kpi--${tone || 'default'}`, href },
    h('span', { class: 'kpi__ic' }, icon(iconName, 22)), h('span', { class: 'kpi__v' }, value), h('span', { class: 'kpi__l' }, label));

  async function load() {
    const now = new Date();
    const dayStart = startOfDay(now).toISOString();
    const [tasks, events, anns, reqs, reads] = await Promise.all([
      fetchTasks().catch(() => []),
      sb.from('events').select('*').gte('starts_at', dayStart).lte('starts_at', addDays(now, 14).toISOString()).order('starts_at').limit(8),
      sb.from('announcements').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(3),
      canReviewRequests() ? sb.from('requests').select('id,status,requester,pole_id').in('status', ['pending', 'forwarded']) : Promise.resolve({ data: [] }),
      sb.from('announcement_reads').select('announcement_id').eq('user_id', S.me.id),
    ]);

    const mine = tasks.filter((k) => k.assigned_to === S.me.id && k.status !== 'done');
    const today = isoDay();
    const overdue = mine.filter((k) => k.due_date && k.due_date < today);
    const dueToday = mine.filter((k) => k.due_date === today);
    const pending = (reqs.data || []).filter((r) => r.requester !== S.me.id).length;
    const readSet = new Set((reads.data || []).map((r) => r.announcement_id));
    const unreadAnn = (anns.data || []).filter((a) => !readSet.has(a.id)).length;

    mount(kpis,
      kpi('tasks', t('home.kpi.mytasks'), mine.length, 'default', '#/tasks'),
      kpi('alert', t('home.kpi.overdue'), overdue.length, overdue.length ? 'danger' : 'default', '#/tasks'),
      kpi('chat', t('home.kpi.unread'), totalUnread(), totalUnread() ? 'gold' : 'default', '#/chat'),
      canReviewRequests() ? kpi('inbox', t('home.kpi.requests'), pending, pending ? 'gold' : 'default', '#/requests?tab=review')
        : kpi('megaphone', t('home.kpi.announcements'), unreadAnn, unreadAnn ? 'gold' : 'default', '#/announcements'));

    // --- colonne gauche : mes tâches ---
    const focus = [...overdue, ...dueToday, ...mine.filter((k) => !k.due_date || k.due_date > today).sort((a, b) => (a.due_date || '9') < (b.due_date || '9') ? -1 : 1)].slice(0, 6);
    mount(left,
      card([
        h('div', { class: 'card__head' }, h('h3', {}, t('home.mytasks')), h('div', { class: 'row' },
          h('button', { class: 'btn btn--soft btn--sm', type: 'button', onclick: () => openTaskEditor() }, icon('plus', 16), t('task.new')),
          h('a', { class: 'link-btn', href: '#/tasks' }, t('common.seeall')))),
        focus.length ? h('div', { class: 'task-list' }, focus.map((k) => taskRow(k, { onOpen: openTaskDetail, onChange: load }))) : emptyState('check', t('home.notasks'), t('home.notasks.sub')),
      ]),
      isManager() ? await poleOverview(tasks) : null,
      canFinance() ? await financeCard() : null);

    // --- colonne droite : agenda + annonces ---
    mount(right,
      card([
        h('div', { class: 'card__head' }, h('h3', {}, t('home.upcoming')), h('a', { class: 'link-btn', href: '#/calendar' }, t('common.seeall'))),
        (events.data || []).length ? h('div', { class: 'list' }, events.data.slice(0, 5).map((e) => h('a', { class: 'list__item', href: '#/calendar' },
          h('span', { class: 'datebox' }, h('b', {}, new Date(e.starts_at).getDate()), h('small', {}, fmtWeekday(e.starts_at))),
          h('span', { class: 'list__main' }, h('strong', {}, e.title), h('small', {}, e.all_day ? t('cal.allday') : fmtTime(e.starts_at) + (e.location ? ` · ${e.location}` : '')))))) : h('p', { class: 'muted pad' }, t('home.noevents')),
      ]),
      card([
        h('div', { class: 'card__head' }, h('h3', {}, t('nav.announcements')), h('a', { class: 'link-btn', href: '#/announcements' }, t('common.seeall'))),
        (anns.data || []).length ? h('div', { class: 'list' }, anns.data.map((a) => h('a', { class: 'list__item', href: '#/announcements' },
          h('span', { class: 'list__main' }, h('strong', {}, (a.pinned ? '📌 ' : '') + a.title), h('small', {}, `${userName(a.created_by)} · ${relTime(a.created_at)}`)),
          readSet.has(a.id) ? null : pill(t('ann.new'), 'gold')))) : h('p', { class: 'muted pad' }, t('home.noann')),
      ]),
      isCeoStaff() ? card([h('div', { class: 'card__head' }, h('h3', {}, t('nav.office'))), h('p', { class: 'muted' }, t('home.office.text')), h('a', { class: 'btn btn--soft btn--sm', href: '#/office' }, t('home.office.open'))]) : null);
  }

  async function poleOverview(tasks) {
    const today = isoDay();
    const rows = S.poles.map((p) => {
      const pt = tasks.filter((k) => k.pole_id === p.id);
      const done = pt.filter((k) => k.status === 'done').length;
      const open = pt.length - done;
      const late = pt.filter((k) => k.status !== 'done' && k.due_date && k.due_date < today).length;
      const pct = pt.length ? Math.round((done / pt.length) * 100) : 0;
      const members = S.users.filter((u) => u.active && u.pole_id === p.id).length;
      return { p, open, late, pct, members, total: pt.length };
    });
    return card([
      h('div', { class: 'card__head' }, h('h3', {}, t('home.poles')), h('a', { class: 'link-btn', href: '#/team' }, t('common.seeall'))),
      rows.length ? h('div', { class: 'pole-grid' }, rows.map((r) => h('div', { class: 'pole-card' },
        h('div', { class: 'row' }, poleDot(r.p.id), h('strong', {}, r.p.name), h('span', { class: 'grow' }), h('small', { class: 'muted' }, `${r.members} ${t('team.members.short')}`)),
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': r.pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i', { class: 'progress__bar', dataset: { pct: r.pct }, style: { width: `${r.pct}%`, background: r.p.color } })),
        h('div', { class: 'row row--between small' }, h('span', { class: 'muted' }, `${r.open} ${t('home.open')}`), r.late ? h('span', { class: 'neg' }, `${r.late} ${t('home.late')}`) : h('span', { class: 'muted' }, `${r.pct}%`))))) : null,
    ]);
  }

  async function financeCard() {
    const from = isoDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const { data } = await sb.from('finance_transactions').select('kind,amount,currency').gte('tx_date', from);
    const tot = {};
    (data || []).forEach((x) => { tot[x.currency] ||= { income: 0, expense: 0 }; tot[x.currency][x.kind] += Number(x.amount); });
    const cur = Object.keys(tot);
    return card([
      h('div', { class: 'card__head' }, h('h3', {}, t('home.finance')), h('a', { class: 'link-btn', href: '#/finance' }, t('common.seeall'))),
      cur.length ? h('div', { class: 'grid grid--2' }, cur.map((c) => h('div', { class: 'mini-fin' },
        h('small', { class: 'muted' }, `${c} · ${t('fin.balance')}`), h('strong', { class: tot[c].income - tot[c].expense >= 0 ? 'pos' : 'neg' }, money(tot[c].income - tot[c].expense, c)),
        h('small', { class: 'muted' }, `↑ ${money(tot[c].income, c)}  ↓ ${money(tot[c].expense, c)}`)))) : h('p', { class: 'muted' }, t('fin.empty.month')),
    ]);
  }

  try { await load(); } catch (e) { console.error(e); mount(left, emptyState('alert', t('err.view'), t('err.generic'))); }
  const refresh = debounce(() => load().catch(() => {}), 600);
  const offs = [bus.on('rt:tasks', refresh), bus.on('rt:events', refresh), bus.on('rt:announcements', refresh), bus.on('rt:requests', refresh), bus.on('local:tasks', refresh), bus.on('overview', refresh)];
  return () => offs.forEach((f) => f());
}
