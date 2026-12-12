import { sb } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, role, isPoleHead, canReviewRequests, myPole } from '../core/state.js';
import { avatar, pill, openModal, field, select, segmented, pageHeader, emptyState, toast, userOf, userName, poleName, loadingBlock } from '../core/ui.js';
import { fmtDate, fmtDateTime, money, debounce, relTime } from '../core/util.js';

const TONE = { pending: 'warn', forwarded: 'info', approved: 'ok', rejected: 'danger', cancelled: 'neutral' };
const KINDS = ['leave', 'purchase', 'expense', 'other'];

function openNew(done) {
  const f = {
    kind: select(KINDS.map((k) => ({ value: k, label: t(`req.kind.${k}`) })), 'leave'),
    title: h('input', { class: 'input', maxlength: 200, placeholder: t('req.title.ph') }),
    details: h('textarea', { class: 'input', rows: 4, placeholder: t('req.details.ph') }),
    amount: h('input', { class: 'input', type: 'number', min: '0', step: '0.01', inputmode: 'decimal' }),
    currency: select([{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'CDF' }], 'USD'),
    start: h('input', { class: 'input', type: 'date' }), end: h('input', { class: 'input', type: 'date' }),
  };
  const money_ = h('div', { class: 'field-row' }, field(t('req.amount'), f.amount), field(t('fin.currency'), f.currency));
  const dates = h('div', { class: 'field-row' }, field(t('req.from'), f.start), field(t('req.to'), f.end));
  const sync = () => { const k = f.kind.value; money_.hidden = !['purchase', 'expense'].includes(k); dates.hidden = k !== 'leave'; };
  f.kind.addEventListener('change', sync); sync();
  openModal({ title: t('req.new'), content: h('div', {}, field(t('req.kind'), f.kind), field(t('req.title'), f.title), dates, money_, field(t('req.details'), f.details)),
    actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('req.submit'), kind: 'primary', onClick: async () => {
      if (!f.title.value.trim()) { toast(t('task.title.required'), 'error'); return false; }
      const k = f.kind.value;
      if (k === 'leave' && (!f.start.value || !f.end.value || f.end.value < f.start.value)) { toast(t('req.dates.invalid'), 'error'); return false; }
      if (['purchase', 'expense'].includes(k) && !(Number(f.amount.value) > 0)) { toast(t('req.amount.required'), 'error'); return false; }
      const { error } = await sb.from('requests').insert({ kind: k, title: f.title.value.trim(), details: f.details.value.trim(),
        amount: ['purchase', 'expense'].includes(k) ? Number(f.amount.value) : null, currency: f.currency.value,
        start_date: k === 'leave' ? f.start.value : null, end_date: k === 'leave' ? f.end.value : null });
      if (error) throw error;
      toast(t('req.sent'), 'success'); done();
    } }] });
}

function decide(r, status, done) {
  const note = h('textarea', { class: 'input', rows: 3, placeholder: t('req.note.ph') });
  openModal({ title: t(`req.action.${status}`), content: h('div', {}, h('p', { class: 'muted' }, r.title), field(t('req.note'), note)),
    actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t(`req.action.${status}`), kind: status === 'rejected' ? 'danger' : 'primary', onClick: async () => {
      const { error } = await sb.from('requests').update({ status, review_note: note.value.trim() || null }).eq('id', r.id);
      if (error) throw error; toast(t('common.saved'), 'success'); done();
    } }] });
}

export default async function render(container, route) {
  const reviewer = canReviewRequests();
  const st = { tab: route.query?.tab === 'review' && reviewer ? 'review' : 'mine', rows: [], filter: 'open' };
  const list = h('div', {});
  const tabs = reviewer ? segmented([{ value: 'review', label: t('req.tab.review') }, { value: 'mine', label: t('req.tab.mine') }, { value: 'all', label: t('req.tab.all') }], st.tab, (v) => { st.tab = v; draw(); }) : null;
  mount(container, pageHeader(t('nav.requests'), t('req.subtitle'), h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openNew(load) }, icon('plus', 18), t('req.new'))),
    tabs ? h('div', { class: 'toolbar' }, tabs) : null, list);
  mount(list, loadingBlock());

  async function load() {
    const { data, error } = await sb.from('requests').select('*').order('created_at', { ascending: false }).limit(300);
    if (error) { mount(list, emptyState('alert', t('err.view'), t('err.generic'))); return; }
    st.rows = data || []; draw();
  }

  function canDecide(r) {
    if (r.requester === S.me.id) return false;
    if (['admin', 'ceo'].includes(role())) return ['pending', 'forwarded'].includes(r.status);
    if (role() === 'assistant') return S.settings?.assistant_can_approve && ['pending', 'forwarded'].includes(r.status);
    if (isPoleHead()) return r.status === 'pending' && r.pole_id === myPole();
    return false;
  }

  function draw() {
    let rows = st.rows;
    if (st.tab === 'mine') rows = rows.filter((r) => r.requester === S.me.id);
    else if (st.tab === 'review') rows = rows.filter((r) => r.requester !== S.me.id && ['pending', 'forwarded'].includes(r.status));
    else rows = rows.filter((r) => r.requester !== S.me.id || true);
    if (!rows.length) { mount(list, emptyState('inbox', st.tab === 'review' ? t('req.empty.review') : t('req.empty'), st.tab === 'mine' ? t('req.empty.sub') : '')); return; }
    mount(list, h('div', { class: 'stack' }, rows.map((r) => {
      const requester = userOf(r.requester);
      return h('article', { class: 'card req' },
        h('div', { class: 'row row--between' },
          h('div', { class: 'row' }, avatar(requester, 38), h('div', { class: 'list__main' }, h('strong', {}, r.title), h('small', {}, `${userName(r.requester)} · ${poleName(r.pole_id)} · ${relTime(r.created_at)}`))),
          pill(t(`req.status.${r.status}`), TONE[r.status])),
        h('div', { class: 'row row--wrap rep__facts' }, pill(t(`req.kind.${r.kind}`), 'primary'),
          r.amount != null ? h('span', { class: 'fact fact--strong' }, money(r.amount, r.currency)) : null,
          r.start_date ? h('span', { class: 'fact' }, icon('calendar', 14), `${fmtDate(r.start_date)} → ${fmtDate(r.end_date)}`) : null),
        r.details ? h('p', { class: 'pre muted' }, r.details) : null,
        r.review_note ? h('div', { class: 'review-note' }, h('strong', {}, `${userName(r.reviewer)} :`), ' ', r.review_note) : null,
        h('div', { class: 'row row--wrap' },
          canDecide(r) ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => decide(r, 'approved', load) }, icon('check', 16), t('req.action.approved')) : null,
          canDecide(r) ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => decide(r, 'rejected', load) }, icon('x', 16), t('req.action.rejected')) : null,
          (canDecide(r) && isPoleHead() && r.status === 'pending') ? h('button', { class: 'btn btn--soft btn--sm', type: 'button', onclick: () => decide(r, 'forwarded', load) }, icon('send', 16), t('req.action.forwarded')) : null,
          (r.requester === S.me.id && r.status === 'pending') ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: async () => {
            const { error } = await sb.from('requests').update({ status: 'cancelled' }).eq('id', r.id); if (error) toast(t('err.forbidden'), 'error'); else load(); } }, t('req.cancel')) : null));
    })));
  }

  await load();
  const refresh = debounce(load, 400);
  const offs = [bus.on('rt:requests', refresh)];
  return () => offs.forEach((f) => f());
}
