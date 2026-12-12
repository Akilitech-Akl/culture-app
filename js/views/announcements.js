import { sb } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isCeoStaff, isPoleHead, myPole } from '../core/state.js';
import { activeUsers } from '../core/data.js';
import { avatar, pill, openModal, confirmBox, field, select, pageHeader, emptyState, toast, userOf, userName, poleName, loadingBlock } from '../core/ui.js';
import { relTime, fmtDateTime, debounce, linkify } from '../core/util.js';

const canPost = () => isCeoStaff() || isPoleHead();

function scopeOptions() {
  const o = [];
  if (isCeoStaff()) o.push({ value: '', label: t('ann.scope.company') });
  if (isCeoStaff()) S.poles.forEach((p) => o.push({ value: p.id, label: `${t('ann.scope.pole')} · ${p.name}` }));
  else if (myPole()) o.push({ value: myPole(), label: `${t('ann.scope.pole')} · ${poleName(myPole())}` });
  return o;
}

function openEditor(a) {
  const f = {
    title: h('input', { class: 'input', maxlength: 200, value: a?.title || '', placeholder: t('ann.title.ph') }),
    body: h('textarea', { class: 'input', rows: 6, placeholder: t('ann.body.ph') }, a?.body || ''),
    scope: select(scopeOptions(), a ? a.pole_id || '' : scopeOptions()[0]?.value ?? ''),
    pinned: h('input', { type: 'checkbox', checked: !!a?.pinned }),
  };
  openModal({
    title: a ? t('ann.edit') : t('ann.new'),
    content: h('div', {}, field(t('ann.title'), f.title), field(t('ann.body'), f.body), a ? null : field(t('ann.audience'), f.scope),
      h('label', { class: 'check' }, f.pinned, t('ann.pin'))),
    actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: a ? t('common.save') : t('ann.publish'), kind: 'primary', onClick: async () => {
      if (!f.title.value.trim()) { toast(t('task.title.required'), 'error'); return false; }
      const row = { title: f.title.value.trim(), body: f.body.value.trim(), pinned: f.pinned.checked };
      if (!a) row.pole_id = f.scope.value || null;
      const { error } = a ? await sb.from('announcements').update(row).eq('id', a.id) : await sb.from('announcements').insert(row);
      if (error) throw error;
      toast(a ? t('common.saved') : t('ann.published'), 'success'); bus.emit('local:announcements');
    } }],
  });
}

export function openComposer() { openEditor(null); }

export default async function render(container) {
  const feed = h('div', { class: 'stack' });
  mount(container,
    pageHeader(t('nav.announcements'), t('ann.subtitle'), canPost() ? h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openEditor(null) }, icon('plus', 18), t('ann.new')) : null),
    feed);
  mount(feed, loadingBlock());

  async function load() {
    const [a, mine, all] = await Promise.all([
      sb.from('announcements').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(60),
      sb.from('announcement_reads').select('announcement_id').eq('user_id', S.me.id),
      sb.from('announcement_reads').select('announcement_id,user_id'),   // visible : mes lectures, ou toutes pour auteurs/direction
    ]);
    if (a.error) throw a.error;
    const readSet = new Set((mine.data || []).map((r) => r.announcement_id));
    const readers = new Map();
    (all.data || []).forEach((r) => { if (!readers.has(r.announcement_id)) readers.set(r.announcement_id, new Set()); readers.get(r.announcement_id).add(r.user_id); });
    draw(a.data || [], readSet, readers);
  }

  function audience(a) { return a.pole_id ? activeUsers().filter((u) => u.pole_id === a.pole_id) : activeUsers(); }

  function draw(items, readSet, readers) {
    if (!items.length) { mount(feed, emptyState('megaphone', t('ann.empty'), t('ann.empty.sub'))); return; }
    mount(feed, items.map((a) => {
      const read = readSet.has(a.id);
      const own = a.created_by === S.me.id;
      const showStats = own || isManager();
      const aud = audience(a).filter((u) => u.id !== a.created_by);
      const rs = readers.get(a.id) || new Set();
      const count = aud.filter((u) => rs.has(u.id)).length;
      return h('article', { class: `card ann ${a.pinned ? 'ann--pinned' : ''} ${read || own ? '' : 'ann--unread'}` },
        h('div', { class: 'row row--between' },
          h('div', { class: 'row' }, avatar(userOf(a.created_by), 38), h('div', { class: 'list__main' }, h('strong', {}, userName(a.created_by)), h('small', {}, fmtDateTime(a.created_at)))),
          h('div', { class: 'row' }, a.pinned ? pill(t('ann.pinned'), 'gold') : null, pill(a.pole_id ? poleName(a.pole_id) : t('ann.scope.company'), a.pole_id ? 'primary' : 'neutral'),
            (own || isManager()) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.edit'), onclick: () => openEditor(a) }, icon('edit', 16)) : null,
            (own || isManager()) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.delete'), onclick: async () => {
              if (!(await confirmBox({ message: t('ann.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return;
              const { error } = await sb.from('announcements').delete().eq('id', a.id); if (error) { toast(t('err.forbidden'), 'error'); return; } load();
            } }, icon('trash', 16)) : null)),
        h('h3', { class: 'ann__title' }, a.title),
        a.body ? h('p', { class: 'pre' }, linkify(a.body)) : null,
        h('div', { class: 'row row--between ann__foot' },
          showStats ? h('button', { class: 'link-btn', type: 'button', onclick: () => openReaders(a, aud, rs) }, icon('eye', 15), ` ${count}/${aud.length} ${t('ann.readby')}`) : h('span'),
          own ? null : (read ? h('span', { class: 'pill pill--ok' }, icon('check', 13), t('ann.read')) :
            h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: async () => {
              const { error } = await sb.from('announcement_reads').insert({ announcement_id: a.id }); if (error && error.code !== '23505') { toast(t('err.generic'), 'error'); return; } load();
            } }, icon('check', 16), t('ann.markread')))));
    }));
  }

  function openReaders(a, aud, rs) {
    openModal({ title: t('ann.readers'), content: h('div', { class: 'list' }, aud.map((u) => h('div', { class: 'list__item' }, avatar(u, 34, { noTitle: true }),
      h('div', { class: 'list__main' }, h('strong', {}, u.full_name), h('small', {}, poleName(u.pole_id))),
      rs.has(u.id) ? pill(t('ann.read'), 'ok') : pill(t('ann.unread'), 'warn')))), actions: [{ label: t('common.close'), kind: 'primary' }] });
  }

  try { await load(); } catch (e) { mount(feed, emptyState('alert', t('err.view'), t('err.generic'))); }
  const refresh = debounce(() => load().catch(() => {}), 400);
  const offs = [bus.on('rt:announcements', refresh), bus.on('local:announcements', refresh)];
  return () => offs.forEach((f) => f());
}
