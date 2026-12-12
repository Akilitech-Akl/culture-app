import { sb } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, isManager, isCeoStaff, isPoleHead, myPole } from '../core/state.js';
import { avatar, openModal, confirmBox, field, select, pageHeader, emptyState, toast, userOf, userName, poleName, poleDot, loadingBlock } from '../core/ui.js';
import { fmtDate, isoDay, addDays, num, downloadCSV, debounce, linkify } from '../core/util.js';

const UNITS = ['kg', 't', 'L', 'pcs', 'bags', 'crates', 'ha'];
const canEdit = (r) => r.author === S.me.id || isManager() || (isPoleHead() && r.pole_id === myPole());

function openEditor(r, done) {
  const base = r || { report_date: isoDay(), title: '', product: '', quantity: '', unit: 'kg', location: '', notes: '', pole_id: myPole() || '' };
  const f = {
    date: h('input', { class: 'input', type: 'date', value: base.report_date, max: isoDay() }),
    title: h('input', { class: 'input', maxlength: 200, value: base.title, placeholder: t('rep.title.ph') }),
    product: h('input', { class: 'input', maxlength: 100, value: base.product || '', placeholder: t('rep.product.ph') }),
    quantity: h('input', { class: 'input', type: 'number', min: '0', step: '0.01', inputmode: 'decimal', value: base.quantity ?? '' }),
    unit: select(UNITS.map((u) => ({ value: u, label: t(`unit.${u}`) })), base.unit || 'kg'),
    location: h('input', { class: 'input', maxlength: 160, value: base.location || '', placeholder: t('rep.location.ph') }),
    notes: h('textarea', { class: 'input', rows: 4, placeholder: t('rep.notes.ph') }, base.notes || ''),
    pole: select(S.poles.map((p) => ({ value: p.id, label: p.name })), base.pole_id || S.poles[0]?.id || ''),
  };
  openModal({
    title: r ? t('rep.edit') : t('rep.new'),
    content: h('div', {}, field(t('rep.date'), f.date), field(t('rep.title'), f.title), isCeoStaff() && !S.me.pole_id ? field(t('task.pole'), f.pole) : null,
      h('div', { class: 'field-row' }, field(t('rep.product'), f.product), h('div', { class: 'field-row' }, field(t('rep.quantity'), f.quantity), field(t('rep.unit'), f.unit))),
      field(t('rep.location'), f.location), field(t('rep.notes'), f.notes)),
    actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.save'), kind: 'primary', onClick: async () => {
      if (!f.title.value.trim()) { toast(t('task.title.required'), 'error'); return false; }
      const row = { report_date: f.date.value || isoDay(), title: f.title.value.trim(), product: f.product.value.trim() || null,
        quantity: f.quantity.value === '' ? null : Number(f.quantity.value), unit: f.unit.value, location: f.location.value.trim() || null, notes: f.notes.value.trim() };
      if (!r) row.pole_id = (isCeoStaff() && !S.me.pole_id) ? f.pole.value : S.me.pole_id;
      if (!row.pole_id && !r) { toast(t('task.pole.required'), 'error'); return false; }
      const { error } = r ? await sb.from('field_reports').update(row).eq('id', r.id) : await sb.from('field_reports').insert(row);
      if (error) throw error;
      toast(t('common.saved'), 'success'); done();
    } }],
  });
}

export default async function render(container) {
  const st = { days: 30, pole: '', q: '', rows: [] };
  const summary = h('div', {}); const list = h('div', {});
  const range = select([{ value: 7, label: t('rep.range.7') }, { value: 30, label: t('rep.range.30') }, { value: 90, label: t('rep.range.90') }, { value: 365, label: t('rep.range.365') }], 30, { 'aria-label': t('rep.range'), onchange: () => { st.days = Number(range.value); load(); } });
  const poleSel = isCeoStaff() ? select([{ value: '', label: t('task.allPoles') }, ...S.poles.map((p) => ({ value: p.id, label: p.name }))], '', { 'aria-label': t('task.pole'), onchange: () => { st.pole = poleSel.value; draw(); } }) : null;
  const search = h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), 'aria-label': t('common.search'), oninput: debounce(() => { st.q = search.value.trim().toLowerCase(); draw(); }, 150) });
  const canWrite = !!S.me.pole_id || isCeoStaff();
  mount(container,
    pageHeader(t('nav.reports'), t('rep.subtitle'), [
      isManager() || isPoleHead() ? h('button', { class: 'btn btn--ghost', type: 'button', onclick: exportCsv }, icon('download', 18), t('common.export')) : null,
      canWrite ? h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openEditor(null, load) }, icon('plus', 18), t('rep.new')) : null]),
    h('div', { class: 'toolbar toolbar--grow' }, range, poleSel, search), summary, list);
  mount(list, loadingBlock());

  async function load() {
    const from = isoDay(addDays(new Date(), -st.days));
    const { data, error } = await sb.from('field_reports').select('*').gte('report_date', from).order('report_date', { ascending: false }).order('created_at', { ascending: false }).limit(500);
    if (error) { mount(list, emptyState('alert', t('err.view'), t('err.generic'))); return; }
    st.rows = data || []; draw();
  }
  const filtered = () => st.rows.filter((r) => (!st.pole || r.pole_id === st.pole) && (!st.q || `${r.title} ${r.product || ''} ${r.location || ''} ${r.notes}`.toLowerCase().includes(st.q)));

  function draw() {
    const rows = filtered();
    // totaux par produit/unité
    const tot = new Map();
    rows.forEach((r) => { if (r.product && r.quantity != null) { const k = `${r.product.toLowerCase()}|${r.unit}`; const o = tot.get(k) || { product: r.product, unit: r.unit, q: 0 }; o.q += Number(r.quantity); tot.set(k, o); } });
    const totals = [...tot.values()].sort((a, b) => b.q - a.q).slice(0, 8);
    mount(summary, totals.length ? h('section', { class: 'card card--flat' }, h('h3', {}, t('rep.totals')), h('div', { class: 'chips-row' }, totals.map((x) => h('div', { class: 'stat' }, h('strong', {}, `${num(x.q)} ${t(`unit.${x.unit}`)}`), h('span', {}, x.product))))) : null);
    if (!rows.length) { mount(list, emptyState('wheat', t('rep.empty'), t('rep.empty.sub'))); return; }
    mount(list, h('div', { class: 'stack' }, rows.map((r) => h('article', { class: 'card rep' },
      h('div', { class: 'row row--between' },
        h('div', { class: 'row' }, avatar(userOf(r.author), 36), h('div', { class: 'list__main' }, h('strong', {}, r.title), h('small', {}, `${userName(r.author)} · ${fmtDate(r.report_date)}`))),
        h('div', { class: 'row' }, r.pole_id ? h('span', { class: 'meta-pole' }, poleDot(r.pole_id), poleName(r.pole_id)) : null,
          canEdit(r) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.edit'), onclick: () => openEditor(r, load) }, icon('edit', 16)) : null,
          canEdit(r) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.delete'), onclick: async () => {
            if (!(await confirmBox({ message: t('rep.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return;
            const { error } = await sb.from('field_reports').delete().eq('id', r.id); if (error) { toast(t('err.forbidden'), 'error'); return; } load(); } }, icon('trash', 16)) : null)),
      h('div', { class: 'row row--wrap rep__facts' },
        r.product ? h('span', { class: 'fact' }, icon('wheat', 14), r.product) : null,
        r.quantity != null ? h('span', { class: 'fact fact--strong' }, `${num(r.quantity)} ${t(`unit.${r.unit}`)}`) : null,
        r.location ? h('span', { class: 'fact' }, icon('mapPin', 14), r.location) : null),
      r.notes ? h('p', { class: 'pre muted' }, linkify(r.notes)) : null))));
  }

  function exportCsv() {
    const rows = filtered();
    downloadCSV(`rapports-culture-${isoDay()}.csv`, [[t('rep.date'), t('task.pole'), t('rep.title'), t('rep.product'), t('rep.quantity'), t('rep.unit'), t('rep.location'), t('rep.notes'), t('files.by')],
      ...rows.map((r) => [r.report_date, poleName(r.pole_id), r.title, r.product, r.quantity, r.unit, r.location, r.notes, userName(r.author)])]);
  }
  await load();
}
