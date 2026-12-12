import { sb, signedUrl, uploadFile, removeFile } from '../core/supabase.js';
import { h, mount } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, isCeoStaff, isPoleHead, myPole } from '../core/state.js';
import { avatar, segmented, confirmBox, pageHeader, emptyState, toast, fail, userOf, userName, poleName, loadingBlock } from '../core/ui.js';
import { bytes, fmtDate, uuid, safeFileName, debounce } from '../core/util.js';

const MAX = 25 * 1024 * 1024;

export default async function render(container) {
  // dossiers accessibles : « Entreprise » + pôle(s)
  const folders = [{ value: 'company', label: t('files.company'), pole: null }];
  const polesVisible = isCeoStaff() ? S.poles : S.poles.filter((p) => p.id === myPole());
  polesVisible.forEach((p) => folders.push({ value: p.id, label: p.name, pole: p.id }));
  const st = { folder: folders.find((f) => f.value === myPole())?.value || 'company', q: '', files: [] };

  const canUpload = () => (st.folder === 'company' ? (isCeoStaff() || isPoleHead()) : (isCeoStaff() || st.folder === myPole()));
  const body = h('div', {});
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true });
  const search = h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), 'aria-label': t('common.search'), oninput: debounce(() => { st.q = search.value.trim().toLowerCase(); draw(); }, 150) });
  const seg = segmented(folders.map((f) => ({ value: f.value, label: f.label })), st.folder, (v) => { st.folder = v; uploadBtn.hidden = !canUpload(); load(); });
  const uploadBtn = h('button', { class: 'btn btn--primary', type: 'button', onclick: () => fileInput.click() }, icon('upload', 18), t('files.upload'));
  uploadBtn.hidden = !canUpload();
  const drop = h('div', { class: 'dropzone', hidden: true }, icon('upload', 28), t('files.drop'));

  mount(container, pageHeader(t('nav.files'), t('files.subtitle'), [uploadBtn, fileInput]), h('div', { class: 'toolbar' }, seg), h('div', { class: 'toolbar toolbar--grow' }, search), drop, body);
  mount(body, loadingBlock());

  async function load() {
    const q = sb.from('files').select('*').order('created_at', { ascending: false }).limit(300);
    const { data, error } = await (st.folder === 'company' ? q.is('pole_id', null) : q.eq('pole_id', st.folder));
    if (error) { mount(body, emptyState('alert', t('err.view'), t('err.generic'))); return; }
    st.files = data || []; draw();
  }

  function draw() {
    const rows = st.files.filter((f) => !st.q || f.name.toLowerCase().includes(st.q));
    if (!rows.length) { mount(body, emptyState('folder', t('files.empty'), canUpload() ? t('files.empty.sub') : '')); return; }
    const poleHeadOf = (f) => isPoleHead() && f.pole_id && f.pole_id === myPole();
    mount(body, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('files.name')), h('th', {}, t('files.by')), h('th', {}, t('files.date')), h('th', { class: 'num' }, t('files.size')), h('th', {}, ''))),
      h('tbody', {}, rows.map((f) => h('tr', {},
        h('td', {}, h('button', { class: 'filelink', type: 'button', onclick: () => openFile(f) }, icon((f.mime || '').startsWith('image/') ? 'image' : 'file', 18), h('span', {}, f.name))),
        h('td', {}, h('span', { class: 'row' }, avatar(userOf(f.uploaded_by), 24, { noTitle: true }), userName(f.uploaded_by))),
        h('td', { class: 'nowrap' }, fmtDate(f.created_at)),
        h('td', { class: 'num' }, bytes(f.size)),
        h('td', { class: 'num nowrap' },
          h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('files.download'), onclick: () => openFile(f, true) }, icon('download', 17)),
          (f.uploaded_by === S.me.id || isManager() || poleHeadOf(f)) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.delete'), onclick: () => del(f) }, icon('trash', 17)) : null)))))));
  }

  async function openFile(f, download) {
    try {
      const url = await signedUrl(f.path, download ? { download: f.name } : undefined);
      const a = h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', download: download ? f.name : null });
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { fail(e); }
  }
  async function del(f) {
    if (!(await confirmBox({ message: t('files.delete.confirm', { name: f.name }), danger: true, confirmLabel: t('common.delete') }))) return;
    const { error } = await sb.from('files').delete().eq('id', f.id);
    if (error) { fail(error); return; }
    removeFile(f.path).catch(() => {});
    toast(t('common.deleted'), 'success'); load();
  }

  async function upload(list) {
    if (!canUpload()) { toast(t('err.forbidden'), 'error'); return; }
    let ok = 0;
    for (const file of list) {
      if (file.size > MAX) { toast(`${file.name}: ${t('chat.file.toobig')}`, 'error'); continue; }
      const scope = st.folder === 'company' ? 'company' : st.folder;
      const path = `docs/${scope}/${uuid()}-${safeFileName(file.name)}`;
      try {
        await uploadFile(path, file);
        const { error } = await sb.from('files').insert({ name: file.name, path, size: file.size, mime: file.type || null, pole_id: st.folder === 'company' ? null : st.folder });
        if (error) { removeFile(path).catch(() => {}); throw error; }
        ok++;
      } catch (e) { fail(e); }
    }
    if (ok) { toast(t('files.uploaded', { n: ok }), 'success'); load(); }
  }
  fileInput.addEventListener('change', () => { upload([...fileInput.files]); fileInput.value = ''; });
  const over = (e) => { if (canUpload() && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); drop.hidden = false; } };
  const leave = (e) => { if (!e.relatedTarget) drop.hidden = true; };
  const dropped = (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); drop.hidden = true; upload([...e.dataTransfer.files]); } };
  window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', dropped);

  await load();
  const refresh = debounce(load, 500);
  return () => { window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', dropped); };
}
