import { sb, signedUrl, uploadFile, removeFile } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, isManager, isFinanceHead } from '../core/state.js';
import { pill, openModal, confirmBox, field, select, segmented, pageHeader, emptyState, toast, fail, userName, poleName, poleDot, loadingBlock } from '../core/ui.js';
import { money, fmtDate, isoDay, parseDay, downloadCSV, debounce, uuid, safeFileName, fmtMonth, bytes } from '../core/util.js';

const CAT_IN = ['sales', 'grant', 'other_income'];
const CAT_OUT = ['supply', 'refund', 'investment', 'salaries', 'inputs', 'labor', 'transport', 'equipment', 'energy', 'packaging', 'marketing', 'admin', 'taxes', 'other'];
const NS = 'http://www.w3.org/2000/svg';
const canDelete = () => isManager() || isFinanceHead();
const FUND_OUT = ['avail_supply', 'avail_transport', 'avail_other'];
const FUND_KEEP = ['reserve_salary', 'reserve_supply', 'reserve_security'];
const sumOf = (row, keys) => keys.reduce((s, k) => s + Number(row?.[k] || 0), 0);
const monthKey = (d) => isoDay(new Date(d.getFullYear(), d.getMonth(), 1));
const ddmm = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

function openFundsEditor(month, cur, existing, suggested, done) {
  const inputs = {};
  const total = h('strong', {});
  const num = (k) => {
    const v = existing ? existing[k] : '';
    return (inputs[k] = h('input', { class: 'input', type: 'number', min: '0', step: '0.01', inputmode: 'decimal', value: v ?? '', placeholder: '0', oninput: refresh }));
  };
  const group = (title, keys) => h('fieldset', { class: 'funds-group' }, h('legend', {}, title), keys.map((k) => field(t(`fin.fund.${k}`), num(k))));
  const note = h('input', { class: 'input', maxlength: 300, value: existing?.note || '', placeholder: t('fin.fund.note.ph') });
  function refresh() {
    const row = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, Number(el.value) || 0]));
    total.textContent = money(sumOf(row, [...FUND_OUT, ...FUND_KEEP]), cur);
  }
  const hint = !existing && suggested != null
    ? h('p', { class: 'muted small' }, t('fin.fund.suggest', { amount: money(suggested, cur) })) : null;
  const d = parseDay(month);
  openModal({
    title: t('fin.fund.edit', { date: `${ddmm(d)}/${d.getFullYear()}` }),
    content: h('div', {}, hint, group(t('fin.fund.out'), FUND_OUT), group(t('fin.fund.keep'), FUND_KEEP),
      field(t('fin.fund.note'), note),
      h('div', { class: 'funds-total' }, h('span', {}, t('fin.fund.total')), total)),
    actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.save'), kind: 'primary', onClick: async () => {
      const row = { month, currency: cur, note: note.value.trim() };
      for (const [k, el] of Object.entries(inputs)) {
        const v = Number(el.value || 0);
        if (!(v >= 0)) { toast(t('fin.fund.invalid'), 'error'); return false; }
        row[k] = v;
      }
      const { error } = await sb.from('finance_months').upsert(row, { onConflict: 'month,currency' });
      if (error) throw error;
      toast(t('common.saved'), 'success'); done();
    } }],
  });
  refresh();
}

function periodRange(p) {
  const n = new Date(); const y = n.getFullYear(); const m = n.getMonth();
  if (p === 'month') return [isoDay(new Date(y, m, 1)), isoDay(new Date(y, m + 1, 0))];
  if (p === 'last') return [isoDay(new Date(y, m - 1, 1)), isoDay(new Date(y, m, 0))];
  if (p === 'year') return [`${y}-01-01`, `${y}-12-31`];
  return [null, null];
}

function openEditor(tx, defaults, done) {
  const base = tx || { kind: defaults.kind || 'expense', amount: '', currency: defaults.currency || 'USD', category: 'other', tx_date: isoDay(), pole_id: '', description: '', reference: '', attachment_path: null };
  const f = {
    kind: select([{ value: 'income', label: t('fin.income') }, { value: 'expense', label: t('fin.expense') }], base.kind),
    amount: h('input', { class: 'input', type: 'number', min: '0.01', step: '0.01', inputmode: 'decimal', value: base.amount }),
    currency: select([{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'CDF' }], base.currency),
    category: select([], base.category), date: h('input', { class: 'input', type: 'date', value: base.tx_date }),
    pole: select([{ value: '', label: t('common.noPole') }, ...S.poles.map((p) => ({ value: p.id, label: p.name }))], base.pole_id || ''),
    description: h('input', { class: 'input', maxlength: 300, value: base.description, placeholder: t('fin.desc.ph') }),
    reference: h('input', { class: 'input', maxlength: 100, value: base.reference || '', placeholder: t('fin.ref.ph') }),
    file: h('input', { class: 'input', type: 'file', accept: 'image/*,application/pdf' }),
  };
  const fillCats = () => {
    const cats = f.kind.value === 'income' ? CAT_IN : CAT_OUT;
    const cur = cats.includes(f.category.value) ? f.category.value : cats[cats.length - 1];
    f.category.replaceChildren(...cats.map((c) => h('option', { value: c, selected: c === cur }, t(`fin.cat.${c}`))));
  };
  f.category.value = base.category; f.kind.addEventListener('change', fillCats); fillCats();
  if (CAT_IN.concat(CAT_OUT).includes(base.category)) f.category.value = base.category;
  openModal({
    title: tx ? t('fin.edit') : t('fin.new'), wide: false,
    content: h('div', {}, h('div', { class: 'field-row' }, field(t('fin.type'), f.kind), field(t('fin.date'), f.date)),
      h('div', { class: 'field-row' }, field(t('fin.amount'), f.amount), field(t('fin.currency'), f.currency)),
      h('div', { class: 'field-row' }, field(t('fin.category'), f.category), field(t('task.pole'), f.pole)),
      field(t('fin.desc'), f.description), field(t('fin.ref'), f.reference),
      field(t('fin.receipt'), f.file, tx?.attachment_path ? t('fin.receipt.keep') : t('fin.receipt.hint'))),
    actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.save'), kind: 'primary', onClick: async () => {
      const amount = Number(f.amount.value);
      if (!(amount > 0)) { toast(t('fin.amount.required'), 'error'); return false; }
      const row = { kind: f.kind.value, amount, currency: f.currency.value, category: f.category.value, tx_date: f.date.value || isoDay(),
        pole_id: f.pole.value || null, description: f.description.value.trim(), reference: f.reference.value.trim() || null };
      const file = f.file.files[0];
      if (file) {
        if (file.size > 10 * 1024 * 1024) { toast(t('chat.file.toobig'), 'error'); return false; }
        const path = `finance/${uuid()}-${safeFileName(file.name)}`;
        await uploadFile(path, file);
        row.attachment_path = path;
        if (tx?.attachment_path) removeFile(tx.attachment_path).catch(() => {});
      }
      const { error } = tx ? await sb.from('finance_transactions').update(row).eq('id', tx.id) : await sb.from('finance_transactions').insert(row);
      if (error) throw error;
      toast(t('common.saved'), 'success'); done();
    } }],
  });
}

function barChart(months, cur) {
  const W = 560; const H = 200; const pad = { l: 8, r: 8, t: 14, b: 26 };
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]));
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'chart'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('fin.chart.title'));
  const iw = (W - pad.l - pad.r) / months.length; const bw = Math.min(26, iw / 3);
  const add = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); if (text != null) e.textContent = text; svg.appendChild(e); return e; };
  [0.25, 0.5, 0.75, 1].forEach((g) => add('line', { x1: pad.l, x2: W - pad.r, y1: pad.t + (H - pad.t - pad.b) * (1 - g), y2: pad.t + (H - pad.t - pad.b) * (1 - g), class: 'chart__grid' }));
  months.forEach((m, i) => {
    const x = pad.l + i * iw + iw / 2;
    [['income', -bw - 1], ['expense', 1]].forEach(([k, dx]) => {
      const hh = ((H - pad.t - pad.b) * m[k]) / max;
      const r = add('rect', { x: x + dx, y: H - pad.b - hh, width: bw, height: Math.max(hh, 0), rx: 4, class: `chart__bar chart__bar--${k}` });
      const ttl = document.createElementNS(NS, 'title'); ttl.textContent = `${t(`fin.${k}`)} · ${m.label}: ${money(m[k], cur)}`; r.appendChild(ttl);
    });
    add('text', { x, y: H - 8, class: 'chart__lbl', 'text-anchor': 'middle' }, m.label);
  });
  return svg;
}

export default async function render(container) {
  const st = { period: 'month', cur: 'USD', kind: '', cat: '', q: '', rows: [], funds: [], fundsMissing: false, month: new Date(new Date().getFullYear(), new Date().getMonth(), 1) };
  const summary = h('div', { class: 'grid grid--3' }); const fundsBox = h('div', {}); const charts = h('div', { class: 'grid grid--2' }); const table = h('div', {});
  const period = select([{ value: 'month', label: t('fin.period.month') }, { value: 'last', label: t('fin.period.last') }, { value: 'year', label: t('fin.period.year') }, { value: 'all', label: t('fin.period.all') }], st.period, { 'aria-label': t('fin.period'), onchange: () => { st.period = period.value; draw(); } });
  const curSeg = segmented([{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'CDF' }], st.cur, (v) => { st.cur = v; draw(); });
  const kindSel = select([{ value: '', label: t('common.all') }, { value: 'income', label: t('fin.income') }, { value: 'expense', label: t('fin.expense') }], '', { 'aria-label': t('fin.type'), onchange: () => { st.kind = kindSel.value; draw(); } });
  const search = h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), 'aria-label': t('common.search'), oninput: debounce(() => { st.q = search.value.trim().toLowerCase(); draw(); }, 150) });

  mount(container,
    pageHeader(t('nav.finance'), t('fin.subtitle'), [
      h('button', { class: 'btn btn--ghost', type: 'button', onclick: exportCsv }, icon('download', 18), t('common.export')),
      h('button', { class: 'btn btn--primary', type: 'button', onclick: () => openEditor(null, { currency: st.cur }, load) }, icon('plus', 18), t('fin.new'))]),
    h('div', { class: 'secure-note' }, icon('lock', 15), t('fin.secure')),
    h('div', { class: 'toolbar' }, curSeg, period), h('div', { class: 'toolbar toolbar--grow' }, kindSel, search),
    summary, fundsBox, charts, table);
  mount(table, loadingBlock());

  async function load() {
    const { data, error } = await sb.from('finance_transactions').select('*').order('tx_date', { ascending: false }).order('created_at', { ascending: false }).limit(3000);
    if (error) { mount(table, emptyState('alert', t('err.view'), t('err.generic'))); return; }
    st.rows = data || [];
    const fm = await sb.from('finance_months').select('*');
    st.fundsMissing = !!fm.error; st.funds = fm.data || [];
    if (!st.rows.some((r) => r.currency === 'USD') && st.rows.some((r) => r.currency === 'CDF')) { st.cur = 'CDF'; curSeg.set('CDF'); }
    draw();
  }

  const inPeriod = (r) => { const [a, b] = periodRange(st.period); return (!a || r.tx_date >= a) && (!b || r.tx_date <= b); };
  const filtered = () => st.rows.filter((r) => r.currency === st.cur && inPeriod(r) && (!st.kind || r.kind === st.kind)
    && (!st.q || `${r.description} ${r.reference || ''} ${t(`fin.cat.${r.category}`)}`.toLowerCase().includes(st.q)));

  function draw() {
    const rows = filtered();
    const inc = rows.filter((r) => r.kind === 'income').reduce((s, r) => s + Number(r.amount), 0);
    const exp = rows.filter((r) => r.kind === 'expense').reduce((s, r) => s + Number(r.amount), 0);
    const card = (label, value, cls, ic) => h('div', { class: `kpi kpi--fin ${cls}` }, h('span', { class: 'kpi__ic' }, icon(ic, 22)), h('span', { class: 'kpi__v' }, money(value, st.cur)), h('span', { class: 'kpi__l' }, label));
    drawFunds();
    mount(summary, card(t('fin.income'), inc, 'pos', 'download'), card(t('fin.expense'), exp, 'neg', 'upload'), card(t('fin.balance'), inc - exp, inc - exp >= 0 ? 'pos' : 'neg', 'wallet'));

    // 6 derniers mois (devise sélectionnée, indépendamment de la période)
    const months = []; const n = new Date();
    for (let i = 5; i >= 0; i--) { const d = new Date(n.getFullYear(), n.getMonth() - i, 1); months.push({ key: isoDay(d).slice(0, 7), label: new Intl.DateTimeFormat(S.lang === 'en' ? 'en-GB' : 'fr-FR', { month: 'short' }).format(d), income: 0, expense: 0 }); }
    st.rows.filter((r) => r.currency === st.cur).forEach((r) => { const m = months.find((x) => x.key === r.tx_date.slice(0, 7)); if (m) m[r.kind] += Number(r.amount); });
    const cats = new Map(); rows.filter((r) => r.kind === 'expense').forEach((r) => cats.set(r.category, (cats.get(r.category) || 0) + Number(r.amount)));
    const catList = [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    mount(charts,
      h('section', { class: 'card' }, h('div', { class: 'card__head' }, h('h3', {}, t('fin.chart.title')), h('div', { class: 'legend' }, h('span', { class: 'legend__i legend__i--income' }, t('fin.income')), h('span', { class: 'legend__i legend__i--expense' }, t('fin.expense')))), barChart(months, st.cur)),
      h('section', { class: 'card' }, h('div', { class: 'card__head' }, h('h3', {}, t('fin.bycat'))),
        catList.length ? h('div', { class: 'bars' }, catList.map(([c, v]) => h('div', { class: 'hbar' }, h('div', { class: 'row row--between small' }, h('span', {}, t(`fin.cat.${c}`)), h('strong', {}, money(v, st.cur))),
          h('div', { class: 'progress' }, h('i', { class: 'progress__bar progress__bar--expense', style: { width: `${Math.round((v / exp) * 100)}%` } }))))) : h('p', { class: 'muted pad' }, t('fin.empty.period'))));

    if (!rows.length) { mount(table, emptyState('wallet', t('fin.empty'), t('fin.empty.sub'))); return; }
    mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('fin.date')), h('th', {}, t('fin.desc')), h('th', {}, t('fin.category')), h('th', {}, t('task.pole')), h('th', { class: 'num' }, t('fin.amount')), h('th', {}, ''))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('td', { class: 'nowrap' }, fmtDate(r.tx_date)),
        h('td', {}, h('div', { class: 'list__main' }, h('strong', {}, r.description || '—'), r.reference ? h('small', {}, `#${r.reference}`) : null)),
        h('td', {}, pill(t(`fin.cat.${r.category}`), r.kind === 'income' ? 'ok' : 'neutral')),
        h('td', {}, r.pole_id ? h('span', { class: 'meta-pole' }, poleDot(r.pole_id), poleName(r.pole_id)) : '—'),
        h('td', { class: `num ${r.kind === 'income' ? 'pos' : 'neg'}` }, `${r.kind === 'income' ? '+' : '−'} ${money(r.amount, r.currency)}`),
        h('td', { class: 'num nowrap' },
          r.attachment_path ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('fin.receipt'), onclick: async () => { try { const u = await signedUrl(r.attachment_path); const a = h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }); document.body.appendChild(a); a.click(); a.remove(); } catch (e) { fail(e); } } }, icon('paperclip', 17)) : null,
          h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.edit'), onclick: () => openEditor(r, {}, load) }, icon('edit', 17)),
          canDelete() ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.delete'), onclick: async () => {
            if (!(await confirmBox({ message: t('fin.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return;
            const { error } = await sb.from('finance_transactions').delete().eq('id', r.id); if (error) { fail(error); return; }
            if (r.attachment_path) removeFile(r.attachment_path).catch(() => {}); load(); } }, icon('trash', 17)) : null)))))));
  }

  function monthFlows(d, cur) {
    const key = monthKey(d).slice(0, 7);
    let inc = 0; let exp = 0;
    st.rows.forEach((r) => { if (r.currency === cur && r.tx_date.slice(0, 7) === key) { if (r.kind === 'income') inc += Number(r.amount); else exp += Number(r.amount); } });
    return { inc, exp };
  }
  const fundsOf = (d, cur) => st.funds.find((f) => f.month === monthKey(d) && f.currency === cur);

  function drawFunds() {
    const d = st.month; const cur = st.cur;
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const shift = (n) => { st.month = new Date(d.getFullYear(), d.getMonth() + n, 1); drawFunds(); };
    const head = h('div', { class: 'card__head funds-head' },
      h('h3', {}, t('fin.fund.title')),
      h('div', { class: 'funds-nav' },
        h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('fin.fund.prev'), onclick: () => shift(-1) }, icon('back', 17)),
        h('strong', { class: 'funds-month' }, fmtMonth(d)),
        h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('fin.fund.next'), onclick: () => shift(1) }, icon('chevronRight', 17))));
    if (st.fundsMissing) {
      mount(fundsBox, h('section', { class: 'card funds' }, head, h('p', { class: 'muted pad' }, t('fin.fund.missing'))));
      return;
    }
    const f = fundsOf(d, cur);
    const { inc, exp } = monthFlows(d, cur);
    const prevD = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    const prevF = fundsOf(prevD, cur);
    let suggested = null;
    if (prevF) { const p = monthFlows(prevD, cur); suggested = sumOf(prevF, [...FUND_OUT, ...FUND_KEEP]) + p.inc - p.exp; }
    const edit = () => openFundsEditor(monthKey(d), cur, f, suggested, load);
    if (!f) {
      mount(fundsBox, h('section', { class: 'card funds' }, head,
        h('div', { class: 'funds-empty' },
          h('p', { class: 'muted' }, t('fin.fund.none', { date: ddmm(d) })),
          h('button', { class: 'btn btn--primary', type: 'button', onclick: edit }, icon('plus', 18), t('fin.fund.set')))));
      return;
    }
    const out = sumOf(f, FUND_OUT); const keep = sumOf(f, FUND_KEEP); const start = out + keep; const close = start + inc - exp;
    const line = (label, v, cls = '') => h('div', { class: `funds-line ${cls}` }, h('span', {}, label), h('strong', {}, v));
    const block = (title, keys, subtotal) => h('div', { class: 'funds-block' },
      line(title, money(subtotal, cur), 'funds-line--sub'),
      keys.map((k) => line(t(`fin.fund.${k}`), money(Number(f[k] || 0), cur))));
    mount(fundsBox, h('section', { class: 'card funds' }, head,
      h('div', { class: 'funds-grid' },
        h('div', {},
          line(t('fin.fund.start', { date: ddmm(d) }), money(start, cur), 'funds-line--big'),
          block(t('fin.fund.out'), FUND_OUT, out),
          block(t('fin.fund.keep'), FUND_KEEP, keep)),
        h('div', {},
          line(t('fin.fund.start.short'), money(start, cur)),
          line(t('fin.fund.inc'), `+ ${money(inc, cur)}`, 'pos'),
          line(t('fin.fund.exp'), `− ${money(exp, cur)}`, 'neg'),
          line(t('fin.fund.end', { date: ddmm(end) }), money(close, cur), `funds-line--big ${close >= 0 ? 'pos' : 'neg'}`),
          h('p', { class: 'muted small' }, t('fin.fund.formula')),
          f.note ? h('p', { class: 'small' }, f.note) : null,
          h('button', { class: 'btn btn--ghost', type: 'button', onclick: edit }, icon('edit', 17), t('fin.fund.change'))))));
  }

  function exportCsv() {
    const rows = filtered();
    downloadCSV(`finance-culture-${isoDay()}.csv`, [[t('fin.date'), t('fin.type'), t('fin.category'), t('task.pole'), t('fin.desc'), t('fin.ref'), t('fin.amount'), t('fin.currency'), t('files.by')],
      ...rows.map((r) => [r.tx_date, t(`fin.${r.kind}`), t(`fin.cat.${r.category}`), poleName(r.pole_id), r.description, r.reference, r.amount, r.currency, userName(r.created_by)])]);
  }
  await load();
}
