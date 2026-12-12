import { sb } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isAssistant } from '../core/state.js';
import { card, pill, pageHeader, emptyState, toast, fail, loadingBlock, userName } from '../core/ui.js';
import { fmtDate, fmtTime, addDays, startOfDay, debounce, isoDay } from '../core/util.js';
import { fetchTasks, taskRow, openTaskDetail, openTaskEditor } from './tasks.js';
import { openEventEditor } from './calendar.js';
import { openComposer } from './announcements.js';

export default async function render(container) {
  const grid = h('div', { class: 'grid grid--main' });
  const left = h('div', { class: 'stack' }); const right = h('div', { class: 'stack' });
  grid.append(left, right);

  mount(container,
    pageHeader(t('nav.office'), isAssistant() ? t('office.subtitle.assistant') : t('office.subtitle'), [
      h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openTaskEditor(null, { visibility: 'ceo_office', pole_id: '' }) }, icon('plus', 18), t('office.newtask')),
      h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => openEventEditor(null, { scope: 'ceo' }) }, icon('calendar', 18), t('office.newevent')),
      h('button', { class: 'btn btn--ghost', type: 'button', onclick: openComposer }, icon('megaphone', 18), t('office.announce'))]),
    grid);
  mount(left, loadingBlock());

  async function load() {
    const now = new Date(); const day0 = startOfDay(now);
    const [tasks, ev, req] = await Promise.all([
      fetchTasks().catch(() => []),
      sb.from('events').select('*').in('scope', ['ceo', 'company']).gte('starts_at', day0.toISOString()).lt('starts_at', addDays(day0, 8).toISOString()).order('starts_at'),
      sb.from('requests').select('id,status,requester,pole_id').in('status', ['pending', 'forwarded']),
    ]);
    const office = tasks.filter((k) => k.visibility === 'ceo_office');
    const open = office.filter((k) => k.status !== 'done');
    const done = office.filter((k) => k.status === 'done').slice(0, 5);
    const today = isoDay();
    const pending = (req.data || []).length;
    const events = ev.data || [];
    const byDay = new Map();
    events.forEach((e) => { const k = isoDay(e.starts_at); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); });

    mount(left,
      card([h('div', { class: 'card__head' }, h('h3', {}, t('office.agenda')), h('a', { class: 'link-btn', href: '#/calendar' }, t('common.seeall'))),
        events.length ? h('div', { class: 'agenda' }, [...byDay.entries()].map(([k, list]) => h('div', { class: 'agenda__day' },
          h('div', { class: 'agenda__date' }, h('strong', {}, k === today ? t('common.today') : fmtDate(k, { weekday: 'long', day: 'numeric', month: 'short' }))),
          h('div', { class: 'list' }, list.map((e) => h('a', { class: 'list__item', href: '#/calendar' }, h('i', { class: `bar bar--${e.scope}` }),
            h('span', { class: 'list__main' }, h('strong', {}, e.title), h('small', {}, (e.all_day ? t('cal.allday') : fmtTime(e.starts_at)) + (e.location ? ` · ${e.location}` : ''))),
            e.scope === 'ceo' ? pill(t('cal.scope.ceo'), 'gold') : null)))))) : h('p', { class: 'muted pad' }, t('office.noevents'))]),
      card([h('div', { class: 'card__head' }, h('h3', {}, `${t('office.tasks')} (${open.length})`), h('a', { class: 'link-btn', href: '#/tasks' }, t('common.seeall'))),
        open.length ? h('div', { class: 'task-list' }, open.sort((a, b) => (a.due_date || '9') < (b.due_date || '9') ? -1 : 1).map((k) => taskRow(k, { onOpen: openTaskDetail, onChange: load }))) : emptyState('check', t('office.notasks'), t('office.notasks.sub')),
        done.length ? h('details', { class: 'done-box' }, h('summary', {}, `${t('task.status.done')} (${done.length})`), h('div', { class: 'task-list' }, done.map((k) => taskRow(k, { onOpen: openTaskDetail, onChange: load })))) : null]));

    const s = S.settings || {};
    const sw = (key, label, hint) => h('label', { class: 'switch' }, h('span', { class: 'switch__txt' }, h('strong', {}, label), h('small', {}, hint)),
      h('input', { type: 'checkbox', checked: !!s[key], disabled: !isManager(), onchange: async (e) => {
        const { error } = await sb.from('org_settings').update({ [key]: e.target.checked }).eq('id', 1);
        if (error) { fail(error); e.target.checked = !e.target.checked; } else { S.settings[key] = e.target.checked; toast(t('common.saved'), 'success'); } } }));
    const assistants = S.users.filter((u) => u.active && u.role === 'assistant');
    mount(right,
      card([h('div', { class: 'card__head' }, h('h3', {}, t('office.requests'))),
        h('div', { class: 'big-num' }, pending), h('p', { class: 'muted' }, pending ? t('office.requests.pending') : t('office.requests.none')),
        h('a', { class: 'btn btn--soft btn--sm', href: '#/requests?tab=review' }, t('office.requests.open'))]),
      card([h('div', { class: 'card__head' }, h('h3', {}, t('office.delegation'))),
        h('p', { class: 'muted small' }, isManager() ? t('office.delegation.hint') : t('office.delegation.readonly')),
        assistants.length ? h('div', { class: 'row row--wrap' }, assistants.map((u) => pill(u.full_name, 'primary'))) : h('p', { class: 'muted small' }, t('office.noassistant')),
        h('hr', { class: 'divider' }),
        h('ul', { class: 'perm-list' },
          [['check', t('office.perm.tasks')], ['check', t('office.perm.agenda')], ['check', t('office.perm.announce')], ['check', t('office.perm.requests.view')], ['check', t('office.perm.files')]].map(([i, txt]) => h('li', {}, icon(i, 15), txt))),
        sw('assistant_can_approve', t('office.deleg.approve'), t('office.deleg.approve.hint')),
        sw('assistant_can_finance', t('office.deleg.finance'), t('office.deleg.finance.hint'))]));
  }

  try { await load(); } catch (e) { console.error(e); mount(left, emptyState('alert', t('err.view'), t('err.generic'))); }
  const refresh = debounce(() => load().catch(() => {}), 500);
  const offs = [bus.on('rt:tasks', refresh), bus.on('local:tasks', refresh), bus.on('rt:events', refresh), bus.on('rt:requests', refresh), bus.on('rt:org_settings', refresh)];
  return () => offs.forEach((f) => f());
}
