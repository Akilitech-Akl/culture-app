import { sb } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isAdmin } from '../core/state.js';
import { avatar, pill, openModal, confirmBox, field, select, segmented, pageHeader, emptyState, toast, fail, poleDot, userName, poleName, loadingBlock } from '../core/ui.js';
import { fmtDateTime, debounce, copyText, groupBy } from '../core/util.js';
import { go } from '../core/router.js';

const ROLE_TONE = { admin: 'danger', ceo: 'gold', assistant: 'info', pole_head: 'primary', member: 'neutral' };
const STATUS_TONE = { available: 'ok', field: 'info', busy: 'warn', away: 'neutral' };
const PALETTE = ['#2f6b49', '#1c4a32', '#b8893a', '#7a5c2e', '#2d6a8a', '#8a3a5c', '#5c4a8a', '#a8503a'];

async function callAdmin(body) {
  const { data, error } = await sb.functions.invoke('admin-users', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.error || msg; } catch { /* ignore */ }
    const e = new Error(msg); e.adminCode = msg; throw e;
  }
  if (data?.error) { const e = new Error(data.error); e.adminCode = data.error; throw e; }
  return data;
}
const adminErr = (e) => (e.adminCode && /^[a-z_]+$/.test(e.adminCode) ? t(`team.err.${e.adminCode}`) : t('err.generic'));

function grantableRoles() {
  return isAdmin() ? ['admin', 'ceo', 'assistant', 'pole_head', 'member'] : ['assistant', 'pole_head', 'member'];
}

function showCredentials(email, password, title) {
  openModal({ title, content: h('div', { class: 'stack' },
    h('p', { class: 'muted' }, t('team.cred.text')),
    h('div', { class: 'cred' }, h('div', {}, h('small', {}, t('login.email')), h('strong', {}, email)), h('div', {}, h('small', {}, t('team.cred.temp')), h('code', {}, password))),
    h('div', { class: 'form-note' }, t('team.cred.warn'))),
  actions: [{ label: t('common.copy'), kind: 'ghost', keepOpen: true, onClick: async () => { await copyText(`${email}\n${password}`); toast(t('common.copied'), 'success'); return false; } }, { label: t('common.ok'), kind: 'primary' }] });
}

function openCreate(done) {
  const f = {
    name: h('input', { class: 'input', maxlength: 120, placeholder: t('team.name.ph') }),
    email: h('input', { class: 'input', type: 'email', placeholder: 'prenom@exemple.com', autocapitalize: 'none' }),
    role: select(grantableRoles().map((r) => ({ value: r, label: t(`role.${r}`) })), 'member'),
    pole: select([{ value: '', label: t('common.noPole') }, ...S.poles.map((p) => ({ value: p.id, label: p.name }))], ''),
    title: h('input', { class: 'input', maxlength: 120, placeholder: t('team.title.ph') }),
    fin: h('input', { type: 'checkbox' }),
    mode: select([{ value: 'password', label: t('team.mode.password') }, { value: 'invite', label: t('team.mode.invite') }], 'password'),
  };
  openModal({ title: t('team.add'), content: h('div', {},
    field(t('team.name'), f.name), field(t('login.email'), f.email),
    h('div', { class: 'field-row' }, field(t('team.role'), f.role), field(t('task.pole'), f.pole)),
    field(t('team.jobtitle'), f.title), h('label', { class: 'check' }, f.fin, t('team.canfinance')),
    field(t('team.mode'), f.mode, t('team.mode.hint'))),
  actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('team.create'), kind: 'primary', onClick: async () => {
    if (f.name.value.trim().length < 2 || !f.email.value.includes('@')) { toast(t('team.invalid'), 'error'); return false; }
    try {
      const r = await callAdmin({ action: 'create', email: f.email.value.trim(), full_name: f.name.value.trim(), role: f.role.value, pole_id: f.pole.value || null, title: f.title.value.trim() || null, can_finance: f.fin.checked, mode: f.mode.value });
      done();
      if (r.temp_password) setTimeout(() => showCredentials(f.email.value.trim().toLowerCase(), r.temp_password, t('team.created')), 250);
      else toast(t('team.invited'), 'success');
    } catch (e) { toast(adminErr(e), 'error'); return false; }
  } }] });
}

function openEdit(u, done) {
  const self = u.id === S.me.id;
  const roles = grantableRoles(); if (!roles.includes(u.role)) roles.push(u.role);
  const locked = u.role === 'admin' && !isAdmin();
  const f = {
    name: h('input', { class: 'input', value: u.full_name, maxlength: 120 }),
    title: h('input', { class: 'input', value: u.title || '', maxlength: 120 }),
    phone: h('input', { class: 'input', value: u.phone || '', maxlength: 40, inputmode: 'tel' }),
    role: select(roles.map((r) => ({ value: r, label: t(`role.${r}`) })), u.role, { disabled: self || locked }),
    pole: select([{ value: '', label: t('common.noPole') }, ...S.poles.map((p) => ({ value: p.id, label: p.name }))], u.pole_id || '', { disabled: locked }),
    fin: h('input', { type: 'checkbox', checked: u.can_finance, disabled: locked }),
  };
  const actions = [{ label: t('common.cancel'), kind: 'ghost' }];
  if (!self && !locked) {
    actions.unshift({ label: u.active ? t('team.deactivate') : t('team.activate'), kind: u.active ? 'danger' : 'soft', keepOpen: true, onClick: async (c) => {
      if (u.active && !(await confirmBox({ message: t('team.deactivate.confirm', { name: u.full_name }), danger: true, confirmLabel: t('team.deactivate') }))) return false;
      try { await callAdmin({ action: 'set_active', user_id: u.id, active: !u.active }); c.close(); done(); } catch (e) { toast(adminErr(e), 'error'); } return false; } });
    actions.splice(1, 0, { label: t('team.reset'), kind: 'ghost', keepOpen: true, onClick: async () => {
      if (!(await confirmBox({ message: t('team.reset.confirm', { name: u.full_name }), confirmLabel: t('team.reset') }))) return false;
      try { const r = await callAdmin({ action: 'reset_password', user_id: u.id }); showCredentials(u.email, r.temp_password, t('team.reset.done')); } catch (e) { toast(adminErr(e), 'error'); } return false; } });
  }
  if (!locked) actions.push({ label: t('common.save'), kind: 'primary', onClick: async () => {
    const patch = { full_name: f.name.value.trim(), title: f.title.value.trim() || null, phone: f.phone.value.trim() || null };
    if (!self) { patch.role = f.role.value; patch.pole_id = f.pole.value || null; patch.can_finance = f.fin.checked; }
    const { error } = await sb.from('profiles').update(patch).eq('id', u.id); if (error) throw error;
    toast(t('common.saved'), 'success'); done();
  } });
  openModal({ title: u.full_name, content: h('div', {},
    h('div', { class: 'row pad-b' }, avatar(u, 52, { noTitle: true }), h('div', { class: 'list__main' }, h('strong', {}, u.email), !u.active ? pill(t('team.inactive'), 'danger') : null)),
    field(t('team.name'), f.name), h('div', { class: 'field-row' }, field(t('team.jobtitle'), f.title), field(t('team.phone'), f.phone)),
    h('div', { class: 'field-row' }, field(t('team.role'), f.role), field(t('task.pole'), f.pole)),
    h('label', { class: 'check' }, f.fin, t('team.canfinance')), h('p', { class: 'muted small' }, t('team.canfinance.hint'))), actions });
}

function openPoleEditor(p, done) {
  const f = {
    name: h('input', { class: 'input', value: p?.name || '', maxlength: 60 }),
    desc: h('input', { class: 'input', value: p?.description || '', maxlength: 200 }),
    color: h('input', { type: 'color', class: 'colorpick', value: p?.color || PALETTE[0] }),
    fin: h('input', { type: 'checkbox', checked: !!p?.is_finance }),
  };
  const sw = h('div', { class: 'swatches' }, PALETTE.map((c) => h('button', { class: 'swatch', type: 'button', 'aria-label': c, dataset: { c }, style: { background: c }, onclick: () => { f.color.value = c; } }, '')));
  sw.querySelectorAll('.swatch').forEach((b) => { b.style.background = b.dataset.c; });
  const actions = [{ label: t('common.cancel'), kind: 'ghost' }];
  if (p) actions.unshift({ label: t('common.delete'), kind: 'danger', keepOpen: true, onClick: async (c) => {
    if (!(await confirmBox({ message: t('team.pole.delete.confirm', { name: p.name }), danger: true, confirmLabel: t('common.delete') }))) return false;
    const { error } = await sb.from('poles').delete().eq('id', p.id); if (error) { fail(error); return false; } c.close(); done(); return false; } });
  actions.push({ label: t('common.save'), kind: 'primary', onClick: async () => {
    if (f.name.value.trim().length < 2) { toast(t('team.invalid'), 'error'); return false; }
    const row = { name: f.name.value.trim(), description: f.desc.value.trim() || null, color: f.color.value, is_finance: f.fin.checked };
    const { error } = p ? await sb.from('poles').update(row).eq('id', p.id) : await sb.from('poles').insert(row);
    if (error) { if (error.code === '23505') { toast(t('err.duplicate'), 'error'); return false; } throw error; }
    toast(t('common.saved'), 'success'); done();
  } });
  openModal({ title: p ? t('team.pole.edit') : t('team.pole.new'), content: h('div', {}, field(t('team.pole.name'), f.name), field(t('team.pole.desc'), f.desc),
    field(t('team.pole.color'), h('div', { class: 'row' }, f.color, sw)), h('label', { class: 'check' }, f.fin, t('team.pole.finance')), h('p', { class: 'muted small' }, t('team.pole.finance.hint'))), actions });
}

function describeAudit(a) {
  const m = a.meta || {};
  switch (a.entity) {
    case 'profiles': return m.new ? `${m.name || ''} → ${t(`role.${m.new.role}`)}${m.new.pole_id ? ` · ${poleName(m.new.pole_id)}` : ''}${m.new.active === false ? ` · ${t('team.inactive')}` : ''}${m.new.can_finance ? ' · 💰' : ''}` : (m.name || '');
    case 'finance_transactions': return `${t(`fin.${m.kind}`)} ${m.amount} ${m.currency} · ${m.category ? t(`fin.cat.${m.category}`) : ''}`;
    case 'requests': return `${m.title || ''} → ${t(`req.status.${m.status}`)}`;
    case 'poles': return m.row?.name || '';
    case 'org_settings': return `${t('office.deleg.approve')}: ${m.row?.assistant_can_approve ? '✓' : '✗'} · ${t('office.deleg.finance')}: ${m.row?.assistant_can_finance ? '✓' : '✗'}`;
    default: return '';
  }
}

export default async function render(container) {
  const st = { tab: 'dir', q: '', inactive: false };
  const body = h('div', {});
  const tabsDef = [{ value: 'dir', label: t('team.tab.dir'), icon: 'users' }];
  if (isManager()) tabsDef.push({ value: 'poles', label: t('team.tab.poles'), icon: 'folder' }, { value: 'audit', label: t('team.tab.audit'), icon: 'shield' });
  const tabs = segmented(tabsDef, st.tab, (v) => { st.tab = v; draw(); });
  const head = h('div', {});
  mount(container, head, h('div', { class: 'toolbar' }, tabs), body);

  function drawHead() {
    mount(head, pageHeader(t('nav.team'), t('team.subtitle'), isManager() ? [
      st.tab === 'poles' ? h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openPoleEditor(null, refreshAll) }, icon('plus', 18), t('team.pole.new')) : h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openCreate(refreshAll) }, icon('plus', 18), t('team.add'))] : null));
  }
  async function refreshAll() {
    const { loadDirectory } = await import('../core/data.js');
    await loadDirectory(); bus.emit('directory'); draw();
  }

  function draw() { drawHead(); if (st.tab === 'dir') drawDir(); else if (st.tab === 'poles') drawPoles(); else drawAudit(); }

  function drawDir() {
    const search = h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), value: st.q, 'aria-label': t('common.search'), oninput: debounce(() => { st.q = search.value.trim().toLowerCase(); fill(); }, 150) });
    const grid = h('div', {});
    mount(body, h('div', { class: 'toolbar toolbar--grow' }, search, isManager() ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.inactive, onchange: (e) => { st.inactive = e.target.checked; fill(); } }), t('team.showinactive')) : null), grid);
    function fill() {
      const users = S.users.filter((u) => (u.active || (isManager() && st.inactive)) && (!st.q || `${u.full_name} ${u.title || ''} ${u.email}`.toLowerCase().includes(st.q)));
      if (!users.length) { mount(grid, emptyState('users', t('common.noresult'), '')); return; }
      const rank = { ceo: 0, assistant: 1, admin: 2, pole_head: 3, member: 4 };
      const groups = groupBy(users, (u) => (['ceo', 'assistant', 'admin'].includes(u.role) ? '__dir' : u.pole_id || '__none'));
      const order = ['__dir', ...S.poles.map((p) => p.id), '__none'];
      mount(grid, order.filter((k) => groups.has(k)).map((k) => h('section', { class: 'team-group' },
        h('h3', { class: 'team-group__title' }, k === '__dir' ? t('team.direction') : k === '__none' ? t('team.nopole') : [poleDot(k), poleName(k)]),
        h('div', { class: 'grid grid--3' }, groups.get(k).sort((a, b) => rank[a.role] - rank[b.role] || a.full_name.localeCompare(b.full_name)).map(personCard)))));
    }
    fill();
  }

  function personCard(u) {
    const me = u.id === S.me.id;
    return h('article', { class: `card person ${u.active ? '' : 'is-inactive'}` },
      h('div', { class: 'row' }, avatar(u, 50, { presence: true, noTitle: true }), h('div', { class: 'list__main' }, h('strong', {}, u.full_name + (me ? ` (${t('team.you')})` : '')), h('small', {}, u.title || t(`role.${u.role}`)))),
      h('div', { class: 'row row--wrap' }, pill(t(`role.${u.role}`), ROLE_TONE[u.role]), u.status && u.status !== 'available' ? pill(t(`status.${u.status}`), STATUS_TONE[u.status]) : null, !u.active ? pill(t('team.inactive'), 'danger') : null),
      h('div', { class: 'row person__actions' },
        !me && u.active ? h('button', { class: 'btn btn--soft btn--sm', type: 'button', onclick: async () => { try { const { data, error } = await sb.rpc('get_or_create_dm', { other: u.id }); if (error) throw error; go(`chat/${data}`); } catch (e) { fail(e); } } }, icon('chat', 16), t('team.message')) : null,
        u.phone ? h('a', { class: 'icon-btn icon-btn--sm', href: `tel:${u.phone.replace(/[^\d+]/g, '')}`, 'aria-label': t('team.call') }, icon('phone', 17)) : null,
        h('a', { class: 'icon-btn icon-btn--sm', href: `mailto:${u.email}`, 'aria-label': 'E-mail' }, icon('mail', 17)),
        isManager() ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.edit'), onclick: () => openEdit(u, refreshAll) }, icon('edit', 17)) : null));
  }

  function drawPoles() {
    if (!isManager()) return;
    if (!S.poles.length) { mount(body, emptyState('folder', t('team.pole.empty'), '')); return; }
    mount(body, h('div', { class: 'grid grid--3' }, S.poles.map((p) => {
      const members = S.users.filter((u) => u.active && u.pole_id === p.id);
      const head = members.find((u) => u.role === 'pole_head');
      return h('article', { class: 'card pole' },
        h('div', { class: 'row row--between' }, h('div', { class: 'row' }, h('i', { class: 'dot dot--lg', style: { background: p.color } }), h('h3', {}, p.name)),
          h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.edit'), onclick: () => openPoleEditor(p, refreshAll) }, icon('edit', 17))),
        p.description ? h('p', { class: 'muted small' }, p.description) : null,
        h('div', { class: 'row row--wrap' }, pill(`${members.length} ${t('team.members.short')}`, 'neutral'), p.is_finance ? pill(t('team.pole.financetag'), 'gold') : null),
        h('div', { class: 'row small' }, h('span', { class: 'muted' }, `${t('role.pole_head')}:`), head ? h('span', { class: 'row' }, avatar(head, 22, { noTitle: true }), head.full_name) : h('span', { class: 'warn-text' }, t('team.pole.nohead'))),
        h('div', { class: 'avatars' }, members.slice(0, 7).map((u) => avatar(u, 28))));
    })));
  }

  async function drawAudit() {
    mount(body, loadingBlock());
    const { data, error } = await sb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) { mount(body, emptyState('alert', t('err.view'), t('err.generic'))); return; }
    if (!data.length) { mount(body, emptyState('shield', t('team.audit.empty'), '')); return; }
    mount(body, h('p', { class: 'muted small pad-b' }, t('team.audit.hint')), h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('files.date')), h('th', {}, t('team.audit.actor')), h('th', {}, t('team.audit.action')), h('th', {}, t('team.audit.detail')))),
      h('tbody', {}, data.map((a) => h('tr', {}, h('td', { class: 'nowrap' }, fmtDateTime(a.created_at)), h('td', {}, a.actor ? userName(a.actor) : t('team.audit.system')),
        h('td', {}, pill(`${t(`audit.${a.action}`)} · ${t(`audit.entity.${a.entity}`)}`, a.entity === 'finance_transactions' ? 'gold' : 'neutral')), h('td', {}, describeAudit(a))))))));
  }

  draw();
  const refresh = debounce(() => { if (st.tab !== 'audit') draw(); }, 600);
  const offs = [bus.on('directory', refresh)];
  return () => offs.forEach((f) => f());
}
