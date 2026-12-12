import { sb } from '../core/supabase.js';
import { h, mount, clear } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isCeoStaff, isPoleHead, isAssistant, myPole } from '../core/state.js';
import { activeUsers } from '../core/data.js';
import { swr } from '../core/cache.js';
import { avatar, pill, openModal, confirmBox, field, select, segmented, pageHeader, emptyState, fail, toast, userName, userOf, poleName, poleDot, loadingBlock, openMenu } from '../core/ui.js';
import { fmtDate, isoDay, parseDay, relTime, debounce, linkify, startOfDay } from '../core/util.js';

// ---------- Règles (miroir de la base ; la base reste l'autorité) ----------
export const canEditTask = (k) =>
  k.created_by === S.me.id || isManager() || (isPoleHead() && k.pole_id && k.pole_id === myPole()) || (isAssistant() && k.visibility !== 'private');
export const canStatusTask = (k) => canEditTask(k) || k.assigned_to === S.me.id;
export const canDeleteTask = (k) => k.created_by === S.me.id || isManager() || (isAssistant() && k.visibility === 'ceo_office');

export function assignableUsers() {
  const r = S.me.role;
  if (['admin', 'ceo', 'assistant'].includes(r)) return activeUsers();
  if (r === 'pole_head') return activeUsers().filter((u) => u.id === S.me.id || (u.pole_id && u.pole_id === S.me.pole_id));
  return [S.me];
}
function visibilityOptions() {
  const o = [{ value: 'private', label: t('task.vis.private') }, { value: 'pole', label: t('task.vis.pole') }];
  if (['admin', 'ceo', 'assistant', 'pole_head'].includes(S.me.role)) o.push({ value: 'company', label: t('task.vis.company') });
  if (isCeoStaff()) o.push({ value: 'ceo_office', label: t('task.vis.ceo_office') });
  return o;
}
function poleOptions() {
  const none = { value: '', label: t('common.noPole') };
  if (isCeoStaff()) return [none, ...S.poles.map((p) => ({ value: p.id, label: p.name }))];
  return S.me.pole_id ? [none, { value: S.me.pole_id, label: poleName(S.me.pole_id) }] : [none];
}

export const PRIO = { low: 'ok', normal: 'neutral', high: 'warn', urgent: 'danger' };
export const priorityPill = (p) => pill(t(`task.prio.${p}`), PRIO[p] || 'neutral');
export const statusPill = (s) => pill(t(`task.status.${s}`), s === 'done' ? 'ok' : s === 'doing' ? 'info' : 'neutral');

export function dueInfo(task) {
  if (!task.due_date) return null;
  const d = parseDay(task.due_date);
  const today = startOfDay(new Date());
  const diff = Math.round((d - today) / 86400000);
  const late = task.status !== 'done' && diff < 0;
  const label = diff === 0 ? t('common.today') : diff === 1 ? t('common.tomorrow') : fmtDate(d, { day: 'numeric', month: 'short' });
  return { late, soon: !late && diff <= 1 && task.status !== 'done', label };
}

export async function fetchTasks() {
  const { data, error } = await sb.from('tasks').select('*').order('created_at', { ascending: false }).limit(600);
  if (error) throw error;
  return data || [];
}

export async function setTaskStatus(task, status) {
  const { error } = await sb.from('tasks').update({ status }).eq('id', task.id);
  if (error) throw error;
  task.status = status;
}

// ---------- Ligne de tâche réutilisable ----------
export function taskRow(task, { onOpen, onChange } = {}) {
  const due = dueInfo(task);
  const done = task.status === 'done';
  const check = h('button', {
    class: `check-circle ${done ? 'is-done' : ''}`, type: 'button', 'aria-label': done ? t('task.reopen') : t('task.complete'),
    disabled: !canStatusTask(task),
    onclick: async (e) => {
      e.stopPropagation();
      try { await setTaskStatus(task, done ? 'todo' : 'done'); onChange?.(); } catch (err) { fail(err); }
    },
  }, done ? icon('check', 14) : null);
  const assignee = task.assigned_to ? userOf(task.assigned_to) : null;
  return h('div', { class: `task-row ${done ? 'is-done' : ''}`, role: 'button', tabindex: '0',
    onclick: () => onOpen?.(task), onkeydown: (e) => { if (e.key === 'Enter') onOpen?.(task); } },
  check,
  h('div', { class: 'task-row__main' },
    h('strong', {}, task.title),
    h('div', { class: 'task-row__meta' },
      due ? h('span', { class: `due ${due.late ? 'is-late' : due.soon ? 'is-soon' : ''}` }, icon('clock', 13), due.label) : null,
      task.priority !== 'normal' ? priorityPill(task.priority) : null,
      task.pole_id ? h('span', { class: 'meta-pole' }, poleDot(task.pole_id), poleName(task.pole_id)) : null,
      task.visibility === 'private' ? h('span', { class: 'meta-pole' }, icon('lock', 12), t('task.vis.private')) : null,
      task.visibility === 'ceo_office' ? pill(t('task.vis.ceo_office'), 'gold') : null)),
  assignee ? avatar(assignee, 28) : null);
}

// ---------- Création / édition ----------
export function openTaskEditor(task, defaults = {}) {
  const editing = !!task;
  const base = task || { title: '', description: '', priority: 'normal', due_date: '', status: 'todo',
    assigned_to: S.me.id, pole_id: myPole() || '', visibility: myPole() ? 'pole' : 'private', ...defaults };
  const users = assignableUsers();
  const f = {
    title: h('input', { class: 'input', value: base.title, maxlength: 200, placeholder: t('task.title.ph'), required: true }),
    description: h('textarea', { class: 'input', rows: 4, placeholder: t('task.desc.ph') }, base.description || ''),
    assigned_to: select([{ value: '', label: t('task.unassigned') }, ...users.map((u) => ({ value: u.id, label: u.full_name || u.email }))], base.assigned_to || '', {
      onchange: (e) => {          // l'assigné détermine le pôle (et la visibilité) quand rien n'est choisi
        const u = S.userMap.get(e.target.value);
        if (u?.pole_id && !f.pole_id.value) f.pole_id.value = u.pole_id;
        if (u && u.id !== S.me.id && f.visibility.value === 'private' && f.pole_id.value) f.visibility.value = 'pole';
      } }),
    priority: select(['low', 'normal', 'high', 'urgent'].map((p) => ({ value: p, label: t(`task.prio.${p}`) })), base.priority),
    due_date: h('input', { class: 'input', type: 'date', value: base.due_date || '' }),
    pole_id: select(poleOptions(), base.pole_id || ''),
    visibility: select(visibilityOptions(), base.visibility),
  };
  const ctl = openModal({
    title: editing ? t('task.edit') : t('task.new'),
    content: h('form', { onsubmit: (e) => e.preventDefault() },
      field(t('task.title'), f.title),
      field(t('task.desc'), f.description),
      h('div', { class: 'field-row' }, field(t('task.assignee'), f.assigned_to), field(t('task.due'), f.due_date)),
      h('div', { class: 'field-row' }, field(t('task.priority'), f.priority), field(t('task.pole'), f.pole_id)),
      field(t('task.visibility'), f.visibility, t('task.visibility.hint'))),
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.save'), kind: 'primary', keepOpen: true,
        onClick: async (c) => {
          const title = f.title.value.trim();
          if (!title) { toast(t('task.title.required'), 'error'); f.title.focus(); return false; }
          const row = {
            title, description: f.description.value.trim(),
            assigned_to: f.assigned_to.value || null, priority: f.priority.value,
            due_date: f.due_date.value || null, pole_id: f.pole_id.value || null, visibility: f.visibility.value,
          };
          if (row.visibility === 'pole' && !row.pole_id) { toast(t('task.pole.required'), 'error'); return false; }
          const q = editing ? sb.from('tasks').update(row).eq('id', task.id).select().single() : sb.from('tasks').insert(row).select().single();
          const { data, error } = await q;
          if (error) throw error;
          toast(t('common.saved'), 'success');
          c.close(data);
          bus.emit('local:tasks', data);
          return false;
        } },
    ],
  });
  return ctl;
}

// ---------- Détail + commentaires ----------
export async function openTaskDetail(task) {
  const list = h('div', { class: 'comments' });
  const input = h('textarea', { class: 'input', rows: 2, maxlength: 2000, placeholder: t('task.comment.ph') });
  const statusSeg = segmented(['todo', 'doing', 'done'].map((s) => ({ value: s, label: t(`task.status.${s}`) })), task.status, async (s) => {
    try { await setTaskStatus(task, s); bus.emit('local:tasks', task); } catch (e) { fail(e); statusSeg.set(task.status); }
  });
  if (!canStatusTask(task)) statusSeg.querySelectorAll('button').forEach((b) => { b.disabled = true; });

  async function loadComments() {
    const { data, error } = await sb.from('task_comments').select('*').eq('task_id', task.id).order('created_at');
    if (error) return;
    clear(list);
    if (!data.length) { list.appendChild(h('p', { class: 'muted small' }, t('task.comment.none'))); return; }
    data.forEach((c) => list.appendChild(h('div', { class: 'comment' },
      avatar(userOf(c.user_id), 30),
      h('div', { class: 'comment__body' },
        h('div', { class: 'row' }, h('strong', {}, userName(c.user_id)), h('small', { class: 'muted' }, relTime(c.created_at)),
          (c.user_id === S.me.id || isManager()) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.delete'),
            onclick: async () => { await sb.from('task_comments').delete().eq('id', c.id); loadComments(); } }, icon('trash', 15)) : null),
        h('p', { class: 'pre' }, linkify(c.body))))));
  }

  const meta = (label, value) => h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, label), h('span', { class: 'kv__v' }, value));
  const due = dueInfo(task);
  const content = h('div', { class: 'stack' },
    h('div', { class: 'row row--wrap' }, priorityPill(task.priority),
      task.visibility === 'ceo_office' ? pill(t('task.vis.ceo_office'), 'gold') : pill(t(`task.vis.${task.visibility}`), 'neutral')),
    h('div', {}, statusSeg),
    task.description ? h('p', { class: 'pre' }, linkify(task.description)) : h('p', { class: 'muted' }, t('task.nodesc')),
    h('div', { class: 'kv-grid' },
      meta(t('task.assignee'), task.assigned_to ? h('span', { class: 'row' }, avatar(userOf(task.assigned_to), 22), userName(task.assigned_to)) : t('task.unassigned')),
      meta(t('task.due'), due ? h('span', { class: due.late ? 'neg' : '' }, fmtDate(parseDay(task.due_date))) : '—'),
      meta(t('task.pole'), task.pole_id ? h('span', { class: 'row' }, poleDot(task.pole_id), poleName(task.pole_id)) : '—'),
      meta(t('task.createdBy'), `${userName(task.created_by)} · ${relTime(task.created_at)}`)),
    h('hr', { class: 'divider' }),
    h('h3', {}, t('task.comments')), list,
    h('div', { class: 'comment-form' }, input,
      h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: async () => {
        const body = input.value.trim(); if (!body) return;
        const { error } = await sb.from('task_comments').insert({ task_id: task.id, body });
        if (error) { fail(error); return; }
        input.value = ''; loadComments();
      } }, icon('send', 16), t('common.send'))));

  const actions = [{ label: t('common.close'), kind: 'ghost' }];
  if (canDeleteTask(task)) actions.unshift({ label: t('common.delete'), kind: 'danger', keepOpen: true, onClick: async (c) => {
    if (!(await confirmBox({ message: t('task.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return false;
    const { error } = await sb.from('tasks').delete().eq('id', task.id);
    if (error) throw error;
    c.close(); bus.emit('local:tasks'); toast(t('common.deleted'), 'success'); return false;
  } });
  if (canEditTask(task)) actions.push({ label: t('common.edit'), kind: 'primary', keepOpen: true, onClick: (c) => { c.close(); openTaskEditor(task); return false; } });

  const ctl = openModal({ title: task.title, content, actions, wide: true });
  const off = bus.on('rt:task_comments', (p) => { if ((p.new?.task_id || p.old?.task_id) === task.id) loadComments(); });
  const origClose = ctl.close; ctl.close = (r) => { off(); origClose(r); };
  loadComments();
  return ctl;
}

// ---------- Vue principale ----------
export default async function render(container, route) {
  let tasks = [];
  const st = { mode: 'list', scope: 'mine', q: '', pole: '', status: 'open' };
  try { Object.assign(st, JSON.parse(sessionStorage.getItem('culture.tasks.filters') || '{}')); } catch { /* ignore */ }
  if (isManager() && !sessionStorage.getItem('culture.tasks.filters')) st.scope = 'all';

  const body = h('div', {});
  const scopes = [{ value: 'mine', label: t('task.scope.mine') }, { value: 'created', label: t('task.scope.created') }];
  if (S.me.pole_id || isCeoStaff()) scopes.push({ value: 'pole', label: t('task.scope.pole') });
  scopes.push({ value: 'all', label: t('task.scope.all') });

  const search = h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), value: st.q, 'aria-label': t('common.search'),
    oninput: debounce(() => { st.q = search.value.trim().toLowerCase(); draw(); }, 200) });
  const scopeSeg = segmented(scopes, st.scope, (v) => { st.scope = v; save(); draw(); });
  const statusSeg = segmented([{ value: 'open', label: t('task.filter.open') }, { value: 'done', label: t('task.status.done') }, { value: 'all', label: t('common.all') }], st.status, (v) => { st.status = v; save(); draw(); });
  const modeSeg = segmented([{ value: 'list', icon: 'list', label: t('task.view.list') }, { value: 'board', icon: 'columns', label: t('task.view.board') }], st.mode, (v) => { st.mode = v; save(); draw(); });
  const poleSel = isCeoStaff() ? select([{ value: '', label: t('task.allPoles') }, ...S.poles.map((p) => ({ value: p.id, label: p.name }))], st.pole, { onchange: () => { st.pole = poleSel.value; save(); draw(); }, 'aria-label': t('task.pole') }) : null;
  const save = () => { try { sessionStorage.setItem('culture.tasks.filters', JSON.stringify({ mode: st.mode, scope: st.scope, pole: st.pole, status: st.status })); } catch { /* ignore */ } };

  mount(container,
    pageHeader(t('nav.tasks'), t('task.subtitle'), h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openTaskEditor() }, icon('plus', 18), t('task.new'))),
    h('div', { class: 'toolbar' }, scopeSeg, statusSeg, modeSeg),
    h('div', { class: 'toolbar toolbar--grow' }, search, poleSel),
    body);

  const open = (task) => openTaskDetail(task);
  const filtered = () => tasks.filter((k) => {
    if (st.scope === 'mine' && k.assigned_to !== S.me.id) return false;
    if (st.scope === 'created' && k.created_by !== S.me.id) return false;
    if (st.scope === 'pole' && k.pole_id !== (st.pole || S.me.pole_id) && !(isCeoStaff() && !st.pole && k.pole_id)) return false;
    if (st.pole && k.pole_id !== st.pole) return false;
    if (st.status === 'open' && k.status === 'done') return false;
    if (st.status === 'done' && k.status !== 'done') return false;
    if (st.q && !(`${k.title} ${k.description}`.toLowerCase().includes(st.q))) return false;
    return true;
  });
  const sortFn = (a, b) => {
    const pr = { urgent: 0, high: 1, normal: 2, low: 3 };
    const da = a.due_date || '9999'; const db = b.due_date || '9999';
    return da === db ? pr[a.priority] - pr[b.priority] : da < db ? -1 : 1;
  };

  function draw() {
    const rows = filtered().sort(sortFn);
    if (st.mode === 'board') return drawBoard(rows);
    clear(body);
    if (!rows.length) { body.appendChild(emptyState('tasks', t('task.empty'), t('task.empty.sub'))); return; }
    const groups = [['doing', 'task.status.doing'], ['todo', 'task.status.todo'], ['done', 'task.status.done']];
    groups.forEach(([s, label]) => {
      const part = rows.filter((k) => k.status === s);
      if (!part.length) return;
      body.appendChild(h('section', { class: 'task-group' },
        h('h3', { class: 'task-group__title' }, t(label), h('span', { class: 'count count--soft' }, part.length)),
        h('div', { class: 'card card--flat task-list' }, part.map((k) => taskRow(k, { onOpen: open, onChange: draw })))));
    });
  }

  function drawBoard(rows) {
    clear(body);
    const cols = ['todo', 'doing', 'done'].map((s) => {
      const part = rows.filter((k) => k.status === s);
      const list = h('div', { class: 'board__list', dataset: { status: s } });
      part.forEach((k) => {
        const card = taskRow(k, { onOpen: open, onChange: draw });
        card.classList.add('task-card'); card.draggable = canStatusTask(k);
        card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', k.id); e.dataTransfer.effectAllowed = 'move'; card.classList.add('is-drag'); });
        card.addEventListener('dragend', () => card.classList.remove('is-drag'));
        list.appendChild(card);
      });
      if (!part.length) list.appendChild(h('p', { class: 'muted small board__empty' }, t('task.board.empty')));
      const col = h('div', { class: `board__col board__col--${s}` },
        h('div', { class: 'board__head' }, h('strong', {}, t(`task.status.${s}`)), h('span', { class: 'count count--soft' }, part.length)), list);
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('is-over'); });
      col.addEventListener('dragleave', () => col.classList.remove('is-over'));
      col.addEventListener('drop', async (e) => {
        e.preventDefault(); col.classList.remove('is-over');
        const id = e.dataTransfer.getData('text/plain');
        const k = tasks.find((x) => x.id === id);
        if (!k || k.status === s) return;
        if (!canStatusTask(k)) { toast(t('err.forbidden'), 'error'); return; }
        const prev = k.status;
        try { k.status = s; draw(); await setTaskStatus(k, s); } catch (err) { k.status = prev; draw(); fail(err); }
      });
      return col;
    });
    body.appendChild(h('div', { class: 'board' }, cols));
  }

  mount(body, loadingBlock());
  const reload = async () => {
    try {
      tasks = await swr('tasks', fetchTasks, (data) => { tasks = data; draw(); });
      draw();
    } catch (e) { mount(body, emptyState('alert', t('err.view'), t('err.generic'))); fail(e); }
  };
  await reload();
  if (route.query?.open) {
    let k = tasks.find((x) => x.id === route.query.open);
    if (!k) { const { data } = await sb.from('tasks').select('*').eq('id', route.query.open).maybeSingle(); k = data; }
    if (k) openTaskDetail(k);
    history.replaceState(null, '', '#/tasks');
  }
  const refresh = debounce(reload, 300);
  const offs = [bus.on('rt:tasks', refresh), bus.on('local:tasks', refresh), bus.on('directory', draw)];
  return () => offs.forEach((f) => f());
}
