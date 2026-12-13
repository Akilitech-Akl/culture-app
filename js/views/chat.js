import { sb, signedUrl, uploadFile } from '../core/supabase.js';
import { h, mount, clear } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { t } from '../core/i18n.js';
import { S, bus, isManager, canCreateGroup } from '../core/state.js';
import { activeUsers, refreshOverview, isOnline } from '../core/data.js';
import { cache } from '../core/cache.js';
import { avatar, pill, openModal, confirmBox, openMenu, emptyState, loadingBlock, fail, toast, userName, userOf, poleName, field } from '../core/ui.js';
import { debounce, dayLabel, fmtTime, linkify, uuid, safeFileName, bytes, copyText, isCoarse, sameDay, relTime } from '../core/util.js';
import { go } from '../core/router.js';

const MAX_FILE = 25 * 1024 * 1024;
const PAGE = 50;
const OUTBOX_KEY = 'culture.outbox';
const VOICE_MAX = 5 * 60;                       // durée max d'une note vocale (secondes)
const VOICE_MARK = '🎤';                        // début du texte d'une note vocale (aperçus et notifications)
let ctx = null;
let pendingPrivate = null;                      // citation à préremplir après « Répondre en privé »

const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const voiceSupported = () => !!(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
function pickAudioType() {
  return ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
    .find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
}

// ---------- File d'attente hors-ligne (messages texte) ----------
const outbox = {
  all() { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; } },
  save(list) { try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(list)); } catch { /* ignore */ } },
  push(item) { const l = outbox.all(); l.push(item); outbox.save(l); },
  remove(tmpId) { outbox.save(outbox.all().filter((x) => x.tmpId !== tmpId)); },
};
let flushing = false;
export async function flushOutbox() {
  if (flushing || !navigator.onLine || !sb || !S.me) return;
  flushing = true;
  try {
    for (const it of outbox.all().filter((x) => x.user === S.me.id)) {
      const { data, error } = await sb.from('messages').insert({ channel_id: it.channel_id, body: it.body, reply_to: it.reply_to || null }).select().single();
      if (error) { if (/forbidden|row-level/i.test(error.message)) outbox.remove(it.tmpId); else break; } else { outbox.remove(it.tmpId); bus.emit('chat:sent', { tmpId: it.tmpId, row: data }); }
    }
  } finally { flushing = false; }
}
window.addEventListener('online', () => flushOutbox());

export function update(route) { ctx?.select(route.id || null); }

export default async function render(container, route) {
  const st = {
    channels: [], mine: new Map(), partner: new Map(), cur: null, msgs: [], members: [], hasMore: false,
    reply: null, files: [], filter: '', loadingMsgs: false, atBottom: true,
  };
  const listPane = h('div', { class: 'chat__list' });
  const threadPane = h('div', { class: 'chat__thread' });
  const root = h('div', { class: 'chat' }, listPane, threadPane);
  mount(container, root);
  mount(listPane, loadingBlock());

  // ----- helpers canal -----
  const chan = (id) => st.channels.find((c) => c.id === id);
  const isMember = (id) => st.mine.has(id);
  const chanName = (c) => (c.kind === 'dm' ? userName(st.partner.get(c.id)) : c.name || '');
  const canWrite = () => st.cur && isMember(st.cur);
  const ov = (id) => S.overview.get(id) || {};

  function chanIcon(c, size = 42) {
    if (c.kind === 'dm') return avatar(userOf(st.partner.get(c.id)), size, { presence: true, noTitle: true });
    const wrap = h('span', { class: `chan-ic chan-ic--${c.kind}`, style: { width: `${size}px`, height: `${size}px` } });
    wrap.appendChild(icon(c.kind === 'general' ? 'users' : c.kind === 'pole' ? 'wheat' : 'chat', Math.round(size * 0.46)));
    if (c.kind === 'pole') { const p = S.poleMap.get(c.pole_id); if (p?.color) wrap.style.background = p.color; }
    return wrap;
  }

  async function loadChannels() {
    const [ch, cm] = await Promise.all([
      sb.from('channels').select('*'),
      sb.from('channel_members').select('channel_id,last_read_at,muted').eq('user_id', S.me.id),
    ]);
    if (ch.error) throw ch.error;
    st.channels = ch.data || [];
    st.mine = new Map((cm.data || []).map((x) => [x.channel_id, x]));
    const dmIds = st.channels.filter((c) => c.kind === 'dm').map((c) => c.id);
    st.partner = new Map();
    if (dmIds.length) {
      const { data } = await sb.from('channel_members').select('channel_id,user_id').in('channel_id', dmIds).neq('user_id', S.me.id);
      (data || []).forEach((r) => st.partner.set(r.channel_id, r.user_id));
    }
    try { await refreshOverview(); } catch { /* ignore */ }
    cache.set('chat.channels', { channels: st.channels, mine: [...st.mine], partner: [...st.partner] });
  }

  // ----- liste -----
  function drawList() {
    const q = st.filter.toLowerCase();
    const items = st.channels.filter((c) => !q || chanName(c).toLowerCase().includes(q));
    const lastAt = (c) => ov(c.id).last_at || '';
    const byRecent = (a, b) => (lastAt(b) > lastAt(a) ? 1 : lastAt(b) < lastAt(a) ? -1 : chanName(a).localeCompare(chanName(b)));
    const teams = items.filter((c) => c.kind === 'general' || c.kind === 'pole').sort((a, b) => (a.kind === 'general' ? -1 : b.kind === 'general' ? 1 : chanName(a).localeCompare(chanName(b))));
    const groups = items.filter((c) => c.kind === 'group').sort(byRecent);
    const dms = items.filter((c) => c.kind === 'dm').sort(byRecent);

    const row = (c) => {
      const o = ov(c.id); const unread = Number(o.unread) || 0; const sup = !isMember(c.id);
      const preview = o.last_body ? `${o.last_user === S.me.id ? t('chat.you') + ': ' : ''}${o.last_body}` : (o.last_at ? '📎' : t('chat.nomsg'));
      return h('button', { class: `chan ${st.cur === c.id ? 'is-active' : ''} ${unread ? 'has-unread' : ''}`, type: 'button', onclick: () => go(`chat/${c.id}`) },
        chanIcon(c),
        h('span', { class: 'chan__txt' },
          h('span', { class: 'chan__top' }, h('strong', {}, chanName(c)), sup ? icon('eye', 13) : null, o.last_at ? h('small', {}, relTime(o.last_at)) : null),
          h('span', { class: 'chan__prev' }, preview)),
        unread ? h('b', { class: 'count' }, unread > 99 ? '99+' : unread) : null);
    };
    const section = (label, arr, extra) => (arr.length || extra) ? h('div', { class: 'chan-section' }, h('div', { class: 'chan-section__head' }, h('span', {}, label), extra || null), arr.map(row)) : null;

    mount(listPane,
      h('div', { class: 'chat__list-head' },
        h('h2', {}, t('nav.chat')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('chat.new'), onclick: (e) => openMenu(e.currentTarget, [
          { label: t('chat.new.dm'), icon: 'user', onClick: openNewDM },
          canCreateGroup() ? { label: t('chat.new.group'), icon: 'users', onClick: openNewGroup } : null,
        ]) }, icon('plus', 22))),
      h('div', { class: 'chat__search' }, h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), value: st.filter, 'aria-label': t('common.search'),
        oninput: debounce((e) => { st.filter = e.target.value.trim(); drawList(); }, 150) })),
      h('div', { class: 'chat__scroll' },
        section(t('chat.section.teams'), teams),
        section(t('chat.section.groups'), groups, canCreateGroup() ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('chat.new.group'), onclick: openNewGroup }, icon('plus', 16)) : null),
        section(t('chat.section.dms'), dms, h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('chat.new.dm'), onclick: openNewDM }, icon('plus', 16))),
        !items.length ? emptyState('chat', t('chat.empty'), t('chat.empty.sub')) : null));
    // conserve le focus de recherche
    if (st.filter) { const i = listPane.querySelector('input[type=search]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }

  // ----- fil de discussion -----
  const scroller = h('div', { class: 'thread__scroll' });
  const composer = buildComposer();
  let headSub = null;
  function headText(c) {
    if (c.kind === 'dm') {
      const partner = userOf(st.partner.get(c.id));
      return isOnline(partner) ? t('chat.online') : partner?.title || t(`role.${partner?.role || 'member'}`);
    }
    const on = st.members.filter((x) => x.user_id !== S.me.id && isOnline(userOf(x.user_id))).length;
    return [`${st.members.length || ''} ${t('chat.members')}`.trim(), on ? `${on} ${t('chat.online.count')}` : ''].filter(Boolean).join(' · ');
  }
  function drawThreadShell() {
    document.body.classList.toggle('chat-open', !!st.cur);
    root.classList.toggle('chat--thread', !!st.cur);
    if (!st.cur) {
      mount(threadPane, h('div', { class: 'thread__placeholder' }, emptyState('chat', t('chat.pick'), t('chat.pick.sub'))));
      return;
    }
    const c = chan(st.cur);
    if (!c) { mount(threadPane, emptyState('lock', t('chat.notfound'), '')); return; }
    const sup = !isMember(c.id);
    headSub = h('small', {}, headText(c));
    mount(threadPane,
      h('div', { class: 'thread__head' },
        h('button', { class: 'icon-btn thread__back', type: 'button', 'aria-label': t('common.back'), onclick: () => go('chat') }, icon('back', 22)),
        chanIcon(c, 38),
        h('button', { class: 'thread__title', type: 'button', onclick: openInfo }, h('strong', {}, chanName(c)), headSub),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('chat.info'), onclick: openInfo }, icon('more', 20))),
      sup ? h('div', { class: 'supervise-bar' }, icon('eye', 15), t('chat.supervision')) : null,
      scroller,
      sup ? null : composer.el);
  }

  const isVoiceMsg = (m) => (m.attachments || []).some((a) => a.voice) || (m._files || []).some((f) => f._voice);

  // Qui a lu un message : membres (hors l'auteur) dont la dernière lecture du canal est postérieure au message
  function readersOf(m) {
    const others = st.members.filter((x) => x.user_id !== m.user_id);
    const read = others.filter((x) => x.last_read_at && new Date(x.last_read_at) >= new Date(m.created_at));
    return { read, unread: others.filter((x) => !read.includes(x)) };
  }

  function msgNode(m, prev, lastMineId) {
    const mine = m.user_id === S.me.id;
    const grouped = !!prev && prev.user_id === m.user_id && (new Date(m.created_at) - new Date(prev.created_at)) < 5 * 60_000 && !prev.deleted;
    const c = chan(st.cur);
    const author = userOf(m.user_id);
    const memberNames = st.members.map((x) => userName(x.user_id));
    const quoted = m.reply_to ? st.msgs.find((x) => x.id === m.reply_to) : null;
    const bubble = h('div', { class: `bubble ${m._failed ? 'is-failed' : ''} ${m._pending ? 'is-pending' : ''}` });
    if (quoted) bubble.appendChild(h('button', { class: 'quote', type: 'button', onclick: () => jumpTo(quoted.id) }, h('strong', {}, userName(quoted.user_id)), h('span', {}, quoted.deleted ? t('chat.deleted') : (quoted.body || '📎'))));
    if (m.deleted) bubble.appendChild(h('em', { class: 'muted' }, t('chat.deleted')));
    else {
      if (m.body && !(isVoiceMsg(m) && m.body.startsWith(VOICE_MARK))) bubble.appendChild(h('div', { class: 'bubble__text' }, linkify(m.body, memberNames)));
      (m.attachments || []).forEach((a) => bubble.appendChild(attachmentNode(a)));
      if (m._files?.length) m._files.forEach((f) => bubble.appendChild(h('div', { class: 'attach attach--file' }, icon(f._voice ? 'mic' : 'upload', 16), h('span', {}, f._voice ? `${t('chat.voice.label')} · ${fmtDur(f._voice)}` : f.name))));
    }
    const meta = h('div', { class: 'bubble__meta' }, fmtTime(m.created_at), m.edited_at && !m.deleted ? ` · ${t('chat.edited')}` : '',
      m._pending ? h('span', {}, ' ', icon('clock', 12)) : null);
    bubble.appendChild(meta);
    const canMod = isManager() && c && c.kind !== 'dm';
    const live = !m.deleted && !m._pending;
    const actions = !live ? null : h('button', { class: 'msg__more icon-btn icon-btn--sm', type: 'button', 'aria-label': t('chat.actions'),
      onclick: (e) => openMenu(e.currentTarget, [
        canWrite() ? { label: t('chat.reply'), icon: 'reply', onClick: () => startReply(m) } : null,
        (!mine && c?.kind !== 'dm' && author?.active !== false) ? { label: t('chat.reply.private'), icon: 'user', onClick: () => replyPrivately(m) } : null,
        mine ? { label: t('chat.readinfo'), icon: 'eye', onClick: () => openReadInfo(m) } : null,
        m.body && !isVoiceMsg(m) ? { label: t('common.copy'), icon: 'file', onClick: () => copyText(m.body).then(() => toast(t('common.copied'), 'success')) } : null,
        mine && m.body && !isVoiceMsg(m) ? { label: t('common.edit'), icon: 'edit', onClick: () => editMessage(m) } : null,
        (mine || canMod) ? { divider: true } : null,
        (mine || canMod) ? { label: t('common.delete'), icon: 'trash', danger: true, onClick: () => deleteMessage(m, mine) } : null,
      ]) }, icon('more', 18));
    const replyBtn = (live && canWrite()) ? h('button', { class: 'msg__reply icon-btn icon-btn--sm', type: 'button', 'aria-label': t('chat.reply'), onclick: () => startReply(m) }, icon('reply', 16)) : null;
    const failedBar = m._failed ? h('button', { class: 'link-btn small', type: 'button', onclick: () => retrySend(m) }, t('chat.retry')) : null;
    let seen = null;
    if (m.id === lastMineId) {
      const { read, unread } = readersOf(m);
      if (c?.kind === 'dm') seen = read.length ? h('div', { class: 'seen' }, icon('check', 12), t('chat.seen')) : null;
      else if (read.length || unread.length) {
        seen = h('button', { class: 'seen seen--btn', type: 'button', onclick: () => openReadInfo(m) }, icon('eye', 12),
          !unread.length ? t('chat.seen.all') : `${t('chat.seen.by')} ${read.length}/${read.length + unread.length}`);
      }
    }
    const node = h('div', { class: `msg ${mine ? 'msg--me' : ''} ${grouped ? 'msg--grouped' : ''}`, dataset: { id: m.id } },
      (!mine && !grouped) ? avatar(author, 34, { presence: true }) : (!mine ? h('span', { class: 'msg__sp' }) : null),
      h('div', { class: 'msg__col' },
        (!mine && !grouped && c?.kind !== 'dm') ? h('div', { class: 'msg__author' }, h('strong', {}, userName(m.user_id)), author?.role && author.role !== 'member' ? pill(t(`role.${author.role}`), 'gold') : null) : null,
        h('div', { class: 'msg__row' }, mine ? actions : null, mine ? replyBtn : null, bubble, mine ? null : replyBtn, mine ? null : actions),
        failedBar, seen));
    if (live && canWrite()) swipeToReply(node, m);
    return node;
  }

  function startReply(m) { st.reply = m; composer.showReply(); composer.focus(); }

  // Glisser un message vers la droite (téléphone) pour y répondre
  function swipeToReply(el, m) {
    let x0 = null; let y0 = 0; let dx = 0;
    el.addEventListener('touchstart', (e) => { const p = e.touches[0]; x0 = p.clientX; y0 = p.clientY; dx = 0; }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (x0 === null) return;
      const p = e.touches[0]; dx = p.clientX - x0;
      if (Math.abs(p.clientY - y0) > 30) { x0 = null; el.style.transform = ''; return; }
      if (dx > 0) el.style.transform = `translateX(${Math.min(dx, 70)}px)`;
    }, { passive: true });
    const end = () => { el.style.transform = ''; if (x0 !== null && dx > 55) startReply(m); x0 = null; };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', () => { el.style.transform = ''; x0 = null; });
  }

  // Clic sur une citation : remonte jusqu'au message d'origine et le fait clignoter
  function jumpTo(id) {
    const el = scroller.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!el) { toast(t('chat.quote.older'), 'info'); return; }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
    setTimeout(() => el.classList.remove('is-flash'), 1600);
  }

  // Répond à l'auteur dans une conversation privée, avec une citation du message d'origine
  async function replyPrivately(m) {
    try {
      const { data, error } = await sb.rpc('get_or_create_dm', { other: m.user_id });
      if (error) throw error;
      const excerpt = (m.body || '📎').replace(/\s+/g, ' ').slice(0, 120);
      pendingPrivate = `↪ ${chanName(chan(st.cur))} : « ${excerpt}${(m.body || '').length > 120 ? '…' : ''} »\n`;
      await loadChannels(); drawList(); go(`chat/${data}`);
    } catch (e) { fail(e); }
  }

  function openReadInfo(m) {
    const { read, unread } = readersOf(m);
    const row = (x) => { const u = userOf(x.user_id); return h('div', { class: 'list__item' }, avatar(u, 34, { presence: true, noTitle: true }),
      h('div', { class: 'list__main' }, h('strong', {}, u?.full_name || '—'), h('small', {}, isOnline(u) ? t('chat.online') : [t(`role.${u?.role || 'member'}`), u?.pole_id ? poleName(u.pole_id) : ''].filter(Boolean).join(' · ')))); };
    openModal({ title: t('chat.readinfo'), content: h('div', { class: 'stack' },
      h('h3', {}, `${t('chat.read.yes')} (${read.length})`),
      read.length ? h('div', { class: 'list' }, read.map(row)) : h('p', { class: 'muted' }, t('chat.read.none')),
      h('h3', {}, `${t('chat.read.no')} (${unread.length})`),
      unread.length ? h('div', { class: 'list' }, unread.map(row)) : h('p', { class: 'muted' }, t('chat.seen.all'))),
      actions: [{ label: t('common.close'), kind: 'primary' }] });
  }

  function attachmentNode(a) {
    if (a.voice || (a.mime || '').startsWith('audio/')) {
      const audio = h('audio', { class: 'voice__audio', controls: true, preload: 'metadata' });
      signedUrl(a.path).then((u) => { audio.src = u; }).catch(() => {});
      return h('div', { class: 'voice' }, icon('mic', 16), audio, a.duration ? h('small', {}, fmtDur(a.duration)) : null);
    }
    if ((a.mime || '').startsWith('image/')) {
      const img = h('img', { class: 'attach__img', alt: a.name, loading: 'lazy' });
      signedUrl(a.path).then((u) => { img.src = u; }).catch(() => {});
      return h('button', { class: 'attach attach--img', type: 'button', onclick: async () => {
        try { const u = await signedUrl(a.path); openModal({ title: a.name, wide: true, content: h('img', { class: 'lightbox', src: u, alt: a.name }),
          actions: [{ label: t('files.download'), kind: 'primary', keepOpen: true, onClick: () => { downloadAttachment(a); return false; } }, { label: t('common.close'), kind: 'ghost' }] }); } catch (e) { fail(e); } } }, img);
    }
    return h('button', { class: 'attach attach--file', type: 'button', onclick: () => downloadAttachment(a) },
      icon('file', 18), h('span', { class: 'attach__name' }, a.name), h('small', {}, bytes(a.size)));
  }
  async function downloadAttachment(a) {
    try {
      const url = await signedUrl(a.path, { download: a.name });
      const link = h('a', { href: url, download: a.name, target: '_blank', rel: 'noopener noreferrer' });
      document.body.appendChild(link); link.click(); link.remove();
    } catch (e) { fail(e); }
  }

  function drawMessages(stick) {
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
    const keepTop = scroller.scrollHeight - scroller.scrollTop;
    clear(scroller);
    if (st.loadingMsgs && !st.msgs.length) { scroller.appendChild(loadingBlock()); return; }
    if (st.hasMore) scroller.appendChild(h('div', { class: 'center' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: loadOlder }, t('chat.older'))));
    if (!st.msgs.length) scroller.appendChild(h('div', { class: 'thread__first' }, emptyState('chat', t('chat.first'), t('chat.first.sub'))));
    const lastMine = [...st.msgs].reverse().find((m) => m.user_id === S.me.id && !m.deleted && !m._pending);
    let prev = null;
    st.msgs.forEach((m) => {
      if (!prev || !sameDay(prev.created_at, m.created_at)) scroller.appendChild(h('div', { class: 'daysep' }, h('span', {}, dayLabel(m.created_at))));
      scroller.appendChild(msgNode(m, (prev && sameDay(prev.created_at, m.created_at)) ? prev : null, lastMine?.id));
      prev = m;
    });
    if (stick || nearBottom) scroller.scrollTop = scroller.scrollHeight;
    else scroller.scrollTop = scroller.scrollHeight - keepTop;
  }

  async function loadMessages(id) {
    st.loadingMsgs = true; st.msgs = []; drawMessages(true);
    const cached = cache.get(`chat.msgs.${id}`);
    if (cached) { st.msgs = cached; st.loadingMsgs = false; drawMessages(true); }
    const [m, mem] = await Promise.all([
      sb.from('messages').select('*').eq('channel_id', id).order('created_at', { ascending: false }).limit(PAGE),
      sb.from('channel_members').select('user_id,last_read_at,muted').eq('channel_id', id),
    ]);
    if (st.cur !== id) return;
    st.loadingMsgs = false;
    if (m.error) { fail(m.error); return; }
    const fresh = (m.data || []).reverse();
    const pendingLocal = st.msgs.filter((x) => String(x.id).startsWith('tmp-'));
    st.msgs = [...fresh, ...pendingLocal];
    st.hasMore = (m.data || []).length === PAGE;
    st.members = mem.data || [];
    cache.set(`chat.msgs.${id}`, fresh.slice(-PAGE));
    drawThreadShell(); drawMessages(true); markRead();
  }

  async function loadOlder() {
    const first = st.msgs.find((x) => !String(x.id).startsWith('tmp-'));
    if (!first) return;
    const { data, error } = await sb.from('messages').select('*').eq('channel_id', st.cur).lt('created_at', first.created_at).order('created_at', { ascending: false }).limit(PAGE);
    if (error) { fail(error); return; }
    st.hasMore = data.length === PAGE;
    st.msgs = [...data.reverse(), ...st.msgs];
    drawMessages(false);
  }

  const markRead = debounce(async () => {
    if (!st.cur || !isMember(st.cur) || document.visibilityState !== 'visible') return;
    await sb.rpc('mark_channel_read', { cid: st.cur });
    refreshOverview().catch(() => {});
  }, 400);

  async function select(id) {
    st.cur = id; st.reply = null; st.files = []; st.members = []; st.hasMore = false;
    drawList(); drawThreadShell();
    if (!id) { document.body.classList.remove('chat-open'); return; }
    if (!chan(id)) { await loadChannels(); drawList(); drawThreadShell(); if (!chan(id)) return; }
    composer.reset();
    await loadMessages(id);
    drawList();
    if (pendingPrivate && st.cur === id && canWrite()) { composer.prefill(pendingPrivate); pendingPrivate = null; }
  }

  // ----- composition -----
  function buildComposer() {
    const ta = h('textarea', { class: 'composer__input', rows: 1, maxlength: 4000, placeholder: t('chat.placeholder'), 'aria-label': t('chat.placeholder') });
    const fileInput = h('input', { type: 'file', multiple: true, hidden: true });
    const replyBar = h('div', { class: 'composer__reply', hidden: true });
    const fileBar = h('div', { class: 'composer__files', hidden: true });
    const mentionBox = h('div', { class: 'mention-box', hidden: true });
    const sendBtn = h('button', { class: 'btn btn--primary composer__send', type: 'button', 'aria-label': t('common.send'), onclick: () => send() }, icon('send', 20));
    const micBtn = h('button', { class: 'btn btn--primary composer__send', type: 'button', 'aria-label': t('chat.voice.record'), title: t('chat.voice.record'), onclick: () => startRec() }, icon('mic', 20));
    const recBar = h('div', { class: 'composer__rec', hidden: true });
    const row = h('div', { class: 'composer__row' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('chat.attach'), onclick: () => fileInput.click() }, icon('paperclip', 22)),
      ta, sendBtn, micBtn, fileInput);
    // Micro quand rien n'est écrit, bouton d'envoi sinon (comme dans les messageries habituelles)
    const syncBtns = () => {
      const empty = !ta.value.trim() && !st.files.length;
      micBtn.hidden = !(empty && voiceSupported());
      sendBtn.hidden = !micBtn.hidden;
    };

    const api = {
      el: h('div', { class: 'composer' }, replyBar, fileBar, mentionBox, row, recBar),
      focus: () => ta.focus(),
      reset() { stopRec(true); ta.value = ''; ta.style.height = 'auto'; st.reply = null; st.files = []; api.showReply(); api.showFiles(); mentionBox.hidden = true; },
      prefill(text) { ta.value = text; grow(); syncBtns(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); },
      abort: () => stopRec(true),
      sync: () => syncBtns(),
      showReply() {
        replyBar.hidden = !st.reply;
        if (!st.reply) return;
        mount(replyBar, icon('reply', 16), h('div', { class: 'composer__reply-txt' }, h('strong', {}, userName(st.reply.user_id)), h('span', {}, st.reply.body || '📎')),
          h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.cancel'), onclick: () => { st.reply = null; api.showReply(); } }, icon('x', 16)));
      },
      showFiles() {
        fileBar.hidden = !st.files.length;
        mount(fileBar, st.files.map((f, i) => h('span', { class: 'fchip' }, icon(f.type.startsWith('image/') ? 'image' : 'file', 14), h('span', {}, f.name), h('small', {}, bytes(f.size)),
          h('button', { class: 'fchip__x', type: 'button', 'aria-label': t('common.remove'), onclick: () => { st.files.splice(i, 1); api.showFiles(); } }, icon('x', 12)))));
        syncBtns();
      },
    };

    // ----- notes vocales -----
    let rec = null;
    async function startRec() {
      if (rec || !canWrite()) return;
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast(t('chat.voice.denied'), 'error'); return; }
      const type = pickAudioType();
      let mr;
      try { mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { stream.getTracks().forEach((tr) => tr.stop()); toast(t('chat.voice.unsupported'), 'error'); return; }
      rec = { mr, stream, chunks: [], t0: Date.now(), cancelled: false, timer: null };
      const r = rec;
      mr.ondataavailable = (e) => { if (e.data?.size) r.chunks.push(e.data); };
      mr.onstop = () => finishRec(r);
      mr.start(250);
      const clock = h('span', { class: 'rec__time' }, '0:00');
      r.timer = setInterval(() => {
        const s = Math.floor((Date.now() - r.t0) / 1000);
        clock.textContent = fmtDur(s);
        if (s >= VOICE_MAX) stopRec(false);
      }, 250);
      mount(recBar, h('span', { class: 'rec__dot' }), clock, h('span', { class: 'rec__hint' }, t('chat.voice.recording')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('chat.voice.cancel'), title: t('chat.voice.cancel'), onclick: () => stopRec(true) }, icon('trash', 20)),
        h('button', { class: 'btn btn--primary composer__send', type: 'button', 'aria-label': t('chat.voice.send'), title: t('chat.voice.send'), onclick: () => stopRec(false) }, icon('send', 20)));
      row.hidden = true; recBar.hidden = false;
    }
    function stopRec(cancel) {
      if (!rec) return;
      rec.cancelled = cancel; clearInterval(rec.timer);
      if (rec.mr.state !== 'inactive') rec.mr.stop(); else finishRec(rec);
    }
    function finishRec(r) {
      if (rec === r) rec = null;
      r.stream.getTracks().forEach((tr) => tr.stop());
      row.hidden = false; recBar.hidden = true; clear(recBar);
      const secs = Math.max(1, Math.round((Date.now() - r.t0) / 1000));
      if (r.cancelled || !r.chunks.length || Date.now() - r.t0 < 700) return;
      const mime = (r.mr.mimeType || r.chunks[0].type || 'audio/webm').split(';')[0];
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      const file = new File(r.chunks, `note-vocale-${Date.now()}.${ext}`, { type: mime });
      file._voice = Math.min(secs, VOICE_MAX);
      send(file);
    }

    const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`; };
    ta.addEventListener('input', () => { grow(); mentionCheck(); syncBtns(); });
    syncBtns();
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !isCoarse() && mentionBox.hidden) { e.preventDefault(); send(); }
      if (e.key === 'Escape') mentionBox.hidden = true;
    });
    ta.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
    fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });
    function addFiles(fs) {
      fs.forEach((f) => { if (f.size > MAX_FILE) toast(`${f.name}: ${t('chat.file.toobig')}`, 'error'); else if (st.files.length < 6) st.files.push(f); });
      api.showFiles();
    }
    function mentionCheck() {
      const before = ta.value.slice(0, ta.selectionStart);
      const m = before.match(/(?:^|\s)@([\p{L}'’-]*)$/u);
      if (!m || chan(st.cur)?.kind === 'dm') { mentionBox.hidden = true; return; }
      const q = m[1].toLowerCase();
      const opts = st.members.map((x) => userOf(x.user_id)).filter((u) => u && u.id !== S.me.id && u.full_name.toLowerCase().includes(q)).slice(0, 5);
      if (!opts.length) { mentionBox.hidden = true; return; }
      mentionBox.hidden = false;
      mount(mentionBox, opts.map((u) => h('button', { class: 'mention-opt', type: 'button', onmousedown: (e) => {
        e.preventDefault();
        const start = ta.selectionStart - m[1].length - 1;
        ta.value = `${ta.value.slice(0, start)}@${u.full_name} ${ta.value.slice(ta.selectionStart)}`;
        mentionBox.hidden = true; ta.focus();
      } }, avatar(u, 24, { noTitle: true }), u.full_name)));
    }
    return api;
  }

  // voice : fichier audio d'une note vocale (sinon, envoie le texte et les pièces jointes du champ de saisie)
  async function send(voice) {
    if (!canWrite()) return;
    const ta = composer.el.querySelector('textarea');
    const body = voice ? `${VOICE_MARK} ${t('chat.voice.label')}` : ta.value.trim();
    const files = voice ? [voice] : st.files.slice();
    if (!body && !files.length) return;
    const tmp = { id: `tmp-${uuid()}`, channel_id: st.cur, user_id: S.me.id, body, reply_to: st.reply?.id || null, attachments: [], _files: files, created_at: new Date().toISOString(), _pending: true };
    if (!voice) { ta.value = ''; ta.style.height = 'auto'; st.files = []; }
    st.reply = null; composer.showReply(); composer.showFiles();
    st.msgs.push(tmp); drawMessages(true);
    if (!navigator.onLine && !files.length) {
      outbox.push({ tmpId: tmp.id, user: S.me.id, channel_id: tmp.channel_id, body, reply_to: tmp.reply_to });
      toast(t('chat.queued'), 'info');
      return;
    }
    await deliver(tmp);
  }

  async function deliver(tmp) {
    try {
      const attachments = [];
      for (const f of tmp._files || []) {
        const path = `chat/${tmp.channel_id}/${uuid()}-${safeFileName(f.name)}`;
        await uploadFile(path, f);
        attachments.push({ path, name: f.name, size: f.size, mime: f.type || 'application/octet-stream', ...(f._voice ? { voice: true, duration: f._voice } : {}) });
      }
      const { data, error } = await sb.from('messages').insert({ channel_id: tmp.channel_id, body: tmp.body, reply_to: tmp.reply_to, attachments }).select().single();
      if (error) throw error;
      replaceTmp(tmp.id, data);
    } catch (e) {
      tmp._failed = true; tmp._pending = false; drawMessages(false); fail(e);
    }
  }
  function replaceTmp(tmpId, row) {
    const i = st.msgs.findIndex((x) => x.id === tmpId);
    const already = st.msgs.some((x) => x.id === row.id);
    if (i >= 0) { if (already) st.msgs.splice(i, 1); else st.msgs[i] = row; }
    else if (!already && row.channel_id === st.cur) st.msgs.push(row);
    st.msgs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    drawMessages(true);
  }
  async function retrySend(m) { m._failed = false; m._pending = true; drawMessages(false); await deliver(m); }

  async function editMessage(m) {
    const ta = h('textarea', { class: 'input', rows: 4, maxlength: 4000 }, m.body);
    openModal({ title: t('common.edit'), content: ta,
      actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.save'), kind: 'primary', onClick: async () => {
        const body = ta.value.trim(); if (!body) return false;
        const { error } = await sb.from('messages').update({ body }).eq('id', m.id); if (error) throw error;
        m.body = body; m.edited_at = new Date().toISOString(); drawMessages(false);
      } }] });
  }
  async function deleteMessage(m, mine) {
    if (!(await confirmBox({ message: t('chat.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return;
    const patch = mine ? { deleted: true, body: '' } : { deleted: true };
    const { error } = await sb.from('messages').update(patch).eq('id', m.id);
    if (error) { fail(error); return; }
    m.deleted = true; if (mine) m.body = ''; drawMessages(false);
  }

  // ----- sélecteur de personnes (messages privés / groupes) -----
  function userPicker({ multi, exclude = new Set(), selected = new Set(), onPick, showQuick }) {
    const box = h('div', { class: 'picker' });
    const q = h('input', { class: 'input input--search', type: 'search', placeholder: t('common.search'), 'aria-label': t('common.search') });
    const listEl = h('div', { class: 'picker__list' });
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      let users = activeUsers().filter((u) => u.id !== S.me.id && !exclude.has(u.id) && (!term || `${u.full_name} ${u.title || ''}`.toLowerCase().includes(term)));
      const rank = (u) => (u.role === 'ceo' ? 0 : u.role === 'assistant' ? 1 : u.role === 'pole_head' ? 2 : 3);
      users = users.sort((a, b) => rank(a) - rank(b) || a.full_name.localeCompare(b.full_name));
      mount(listEl, users.length ? users.map((u) => {
        const on = selected.has(u.id);
        return h('button', { class: `picker__item ${on ? 'is-on' : ''}`, type: 'button', onclick: () => {
          if (multi) { if (on) selected.delete(u.id); else selected.add(u.id); draw(); onPick?.(selected); } else onPick(u);
        } }, avatar(u, 36, { noTitle: true, presence: true }),
        h('span', { class: 'picker__txt' }, h('strong', {}, u.full_name), h('small', {}, [t(`role.${u.role}`), u.pole_id ? poleName(u.pole_id) : ''].filter(Boolean).join(' · '))),
        multi ? h('span', { class: `box ${on ? 'is-on' : ''}` }, on ? icon('check', 14) : null) : null);
      }) : h('p', { class: 'muted center pad' }, t('common.noresult')));
    };
    q.addEventListener('input', debounce(draw, 120));
    box.append(q);
    if (showQuick) {
      const quick = h('div', { class: 'row row--wrap quick' }, h('button', { class: 'chip', type: 'button', onclick: () => { activeUsers().forEach((u) => { if (u.id !== S.me.id && !exclude.has(u.id)) selected.add(u.id); }); draw(); onPick?.(selected); } }, t('chat.group.all')),
        S.poles.map((p) => h('button', { class: 'chip', type: 'button', onclick: () => { activeUsers().filter((u) => u.pole_id === p.id && u.id !== S.me.id && !exclude.has(u.id)).forEach((u) => selected.add(u.id)); draw(); onPick?.(selected); } }, `+ ${p.name}`)));
      box.append(quick);
    }
    box.append(listEl); draw();
    return box;
  }

  function openNewDM() {
    const ctl = openModal({ title: t('chat.new.dm'), content: userPicker({ multi: false, onPick: async (u) => {
      try { const { data, error } = await sb.rpc('get_or_create_dm', { other: u.id }); if (error) throw error; ctl.close(); await loadChannels(); drawList(); go(`chat/${data}`); } catch (e) { fail(e); }
    } }), actions: [{ label: t('common.cancel'), kind: 'ghost' }] });
  }

  function openNewGroup() {
    const name = h('input', { class: 'input', maxlength: 80, placeholder: t('chat.group.name.ph'), 'aria-label': t('chat.group.name') });
    const selected = new Set();
    const counter = h('span', { class: 'muted small' }, `0 ${t('chat.selected')}`);
    openModal({ title: t('chat.new.group'), wide: true,
      content: h('div', {}, field(t('chat.group.name'), name), h('div', { class: 'row row--between' }, h('span', { class: 'field__label' }, t('chat.group.members')), counter),
        userPicker({ multi: true, selected, showQuick: true, onPick: (s) => { counter.textContent = `${s.size} ${t('chat.selected')}`; } })),
      actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('chat.group.create'), kind: 'primary', keepOpen: true, onClick: async (c) => {
        if (name.value.trim().length < 2) { toast(t('chat.group.name.required'), 'error'); return false; }
        if (!selected.size) { toast(t('chat.group.members.required'), 'error'); return false; }
        const { data, error } = await sb.rpc('create_group', { p_name: name.value.trim(), p_members: [...selected] });
        if (error) throw error;
        c.close(); await loadChannels(); drawList(); go(`chat/${data}`); return false;
      } }] });
  }

  function openInfo() {
    const c = chan(st.cur); if (!c) return;
    const mine = st.mine.get(c.id);
    const canManage = c.kind === 'group' && (c.created_by === S.me.id || isManager());
    const body = h('div', { class: 'stack' });
    const draw = () => {
      mount(body,
        c.kind === 'pole' ? pill(poleName(c.pole_id), 'primary') : null,
        c.kind === 'general' ? h('p', { class: 'muted' }, t('chat.info.general')) : null,
        c.kind === 'pole' ? h('p', { class: 'muted' }, t('chat.info.pole')) : null,
        c.kind === 'dm' ? h('p', { class: 'muted' }, t('chat.info.dm')) : null,
        mine ? h('label', { class: 'switch' }, h('span', { class: 'switch__txt' }, h('strong', {}, t('chat.mute')), h('small', {}, t('chat.mute.hint'))),
          h('input', { type: 'checkbox', checked: mine.muted, onchange: async (e) => { const { error } = await sb.from('channel_members').update({ muted: e.target.checked }).eq('channel_id', c.id).eq('user_id', S.me.id); if (error) { fail(error); e.target.checked = !e.target.checked; } else mine.muted = e.target.checked; } })) : null,
        h('h3', {}, `${t('chat.members.title')} (${st.members.length})`),
        h('div', { class: 'list' }, st.members.map((mm) => { const u = userOf(mm.user_id); return h('div', { class: 'list__item' }, avatar(u, 36, { presence: true, noTitle: true }),
          h('div', { class: 'list__main' }, h('strong', {}, u?.full_name || '—'), h('small', {}, [t(`role.${u?.role || 'member'}`), u?.pole_id ? poleName(u.pole_id) : ''].filter(Boolean).join(' · '))),
          (canManage && mm.user_id !== c.created_by) ? h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': t('common.remove'), onclick: async () => {
            const { error } = await sb.rpc('set_channel_members', { cid: c.id, p_add: null, p_remove: [mm.user_id] }); if (error) { fail(error); return; } await reloadMembers(); draw(); } }, icon('x', 16)) : null); })),
        canManage ? h('div', { class: 'row row--wrap' },
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: addMembers }, icon('plus', 16), t('chat.addmembers')),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: renameGroup }, icon('edit', 16), t('chat.rename'))) : null);
    };
    const addMembers = () => {
      const selected = new Set();
      openModal({ title: t('chat.addmembers'), content: userPicker({ multi: true, selected, exclude: new Set(st.members.map((x) => x.user_id)) }),
        actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.add'), kind: 'primary', onClick: async () => {
          if (!selected.size) return false;
          const { error } = await sb.rpc('set_channel_members', { cid: c.id, p_add: [...selected], p_remove: null }); if (error) throw error;
          await reloadMembers(); draw();
        } }] });
    };
    const renameGroup = () => {
      const i = h('input', { class: 'input', value: c.name || '', maxlength: 80 });
      openModal({ title: t('chat.rename'), content: i, actions: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.save'), kind: 'primary', onClick: async () => {
        const { error } = await sb.rpc('rename_channel', { cid: c.id, p_name: i.value }); if (error) throw error;
        c.name = i.value.trim(); drawList(); drawThreadShell(); drawMessages(false); } }] });
    };
    const actions = [{ label: t('common.close'), kind: 'ghost' }];
    if (c.kind === 'group' && mine && !canManage) actions.unshift({ label: t('chat.leave'), kind: 'danger', keepOpen: true, onClick: async (m) => {
      if (!(await confirmBox({ message: t('chat.leave.confirm'), danger: true, confirmLabel: t('chat.leave') }))) return false;
      const { error } = await sb.rpc('leave_channel', { cid: c.id }); if (error) throw error; m.close(); await loadChannels(); go('chat'); return false; } });
    if (canManage) actions.unshift({ label: t('chat.group.delete'), kind: 'danger', keepOpen: true, onClick: async (m) => {
      if (!(await confirmBox({ message: t('chat.group.delete.confirm'), danger: true, confirmLabel: t('common.delete') }))) return false;
      const { error } = await sb.rpc('delete_group', { cid: c.id }); if (error) throw error; m.close(); await loadChannels(); go('chat'); return false; } });
    draw();
    openModal({ title: chanName(c), content: body, actions });
  }
  async function reloadMembers() {
    const { data } = await sb.from('channel_members').select('user_id,last_read_at,muted').eq('channel_id', st.cur);
    st.members = data || [];
  }

  // ----- temps réel -----
  const onMsg = (p) => {
    const row = p.new; if (!row) return;
    if (row.channel_id !== st.cur) return;
    if (p.eventType === 'INSERT') {
      if (!st.msgs.some((x) => x.id === row.id)) {
        // remplace un message local « en cours » identique, sinon ajoute
        const dupe = st.msgs.findIndex((x) => String(x.id).startsWith('tmp-') && x.user_id === row.user_id && x.body === row.body && x._pending && !(x._files || []).length);
        if (dupe >= 0) st.msgs.splice(dupe, 1);
        st.msgs.push(row); drawMessages(row.user_id === S.me.id);
      }
      if (row.user_id !== S.me.id) markRead();
    } else if (p.eventType === 'UPDATE') {
      const i = st.msgs.findIndex((x) => x.id === row.id); if (i >= 0) { st.msgs[i] = { ...st.msgs[i], ...row }; drawMessages(false); }
    }
  };
  const offs = [
    bus.on('rt:messages', onMsg),
    bus.on('overview', drawList),
    bus.on('rt:channel_members', debounce(async () => { if (st.cur) { await reloadMembers(); drawMessages(false); } await loadChannels(); drawList(); }, 500)),
    bus.on('chat:sent', ({ tmpId, row }) => replaceTmp(tmpId, row)),
    bus.on('directory', () => { drawList(); }),
    bus.on('presence', () => { const c = chan(st.cur); if (headSub && c) headSub.textContent = headText(c); }),
  ];
  const onVis = () => { if (document.visibilityState === 'visible') markRead(); };
  document.addEventListener('visibilitychange', onVis);

  // ----- démarrage -----
  const cachedList = cache.get('chat.channels');
  try { await loadChannels(); } catch (e) {
    if (cachedList) { st.channels = cachedList.channels; st.mine = new Map(cachedList.mine); st.partner = new Map(cachedList.partner); } else { fail(e); }
  }
  ctx = { select };
  drawList();
  await select(route.id || null);
  flushOutbox();
  return () => {
    composer.abort();
    offs.forEach((f) => f()); document.removeEventListener('visibilitychange', onVis);
    document.body.classList.remove('chat-open'); ctx = null;
  };
}
