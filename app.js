'use strict';
/* Which Memo — 모든 데이터는 이 기기의 IndexedDB에만 저장됩니다. */

// ───────── 기본 도구 ─────────
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const pad = n => String(n).padStart(2, '0');
const won = n => Math.abs(n).toLocaleString('ko-KR');
const DAYS = '일월화수목금토';
const KINDS = { input: 'Input', output: 'Output', scratch: 'Scratching', spend: 'Spending log' };
const FOLDERS = { inout: 'In & Out', scratch: 'Scratching', spend: 'Spending log' };
const folderOf = k => (k === 'input' || k === 'output' ? 'inout' : k);
const REF = 'Reference link';

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
function icon(d) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d); s.append(p); return s;
}
const I = { plus: 'M12 5v14M5 12h14', dots: 'M5 12h.01M12 12h.01M19 12h.01', back: 'M15 5l-7 7 7 7' };
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
const monthTitle = m => `${m.year}년 ${m.month}월`;
function stamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const sumOf = m => m.entries.reduce((s, e) => s + (e.type === 'in' ? e.amount : -e.amount), 0);
const signed = n => (n < 0 ? '-' : n > 0 ? '+' : '') + won(n) + ' KRW';
function entryParts(e) {
  const d = new Date(e.at);
  return [`${d.getDate()} (${DAYS[d.getDay()]}) / ${pad(d.getHours())}:${pad(d.getMinutes())} / `,
    e.type === 'in' ? '[수입]' : '[지출]', ` ${won(e.amount)} KRW` + (e.note ? ` (${e.note})` : '')];
}
function safeUrl(s) {
  s = String(s || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : null; } catch { return null; }
}

// ───────── 저장소 (기기 내부) ─────────
let db;
const S = { memos: new Map(), tags: new Map() };
function openDB() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('which-memo', 1);
    r.onupgradeneeded = () => ['memos', 'tags', 'photos'].forEach(n => r.result.createObjectStore(n, { keyPath: 'id' }));
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
function tx(stores, mode, fn) {
  return new Promise((ok, no) => {
    const t = db.transaction(stores, mode);
    const out = fn(...[].concat(stores).map(s => t.objectStore(s)));
    t.oncomplete = () => ok(out && 'result' in out ? out.result : undefined);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const saveFail = e => { console.error(e); toast('저장하지 못했어요. 기기의 남은 공간을 확인해주세요.'); throw e; };
const put = (s, v) => tx(s, 'readwrite', o => { o.put(v); }).catch(saveFail);
const del = (s, id) => tx(s, 'readwrite', o => { o.delete(id); }).catch(saveFail);
const getPhoto = id => tx('photos', 'readonly', o => o.get(id));

const isEmpty = m => m.kind === 'spend' ? false
  : m.kind === 'scratch' ? !m.items.some(i => i.text.trim() || i.links.length)
  : !m.body.trim() && !m.photos.length;

const dirty = new Map();
let saveT;
function touch(m) {
  m.updated = Date.now(); dirty.set(m.id, m);
  clearTimeout(saveT); saveT = setTimeout(flush, 300);
}
function flush() {
  clearTimeout(saveT);
  const jobs = [];
  for (const [id, m] of dirty) {
    dirty.delete(id);
    if (S.memos.has(id) && !isEmpty(m)) jobs.push(put('memos', m).catch(() => dirty.set(id, m)));
  }
  return Promise.all(jobs);
}
function newMemo(kind) {
  const now = Date.now();
  const m = { id: uid(), kind, created: now, updated: now, tags: [] };
  if (kind === 'scratch') m.items = [newItem(null)];
  else Object.assign(m, { body: '', photos: [] });
  S.memos.set(m.id, m);
  return m;
}
const newItem = parent => ({ id: uid(), parent, text: '', state: 'idea', done: false, links: [] });
async function removeMemo(m) {
  S.memos.delete(m.id); dirty.delete(m.id);
  await tx(['memos', 'photos'], 'readwrite', (a, b) => { a.delete(m.id); (m.photos || []).forEach(p => b.delete(p)); }).catch(saveFail);
}
function monthMemo() {
  const d = new Date(), year = d.getFullYear(), month = d.getMonth() + 1, id = `spend-${year}-${pad(month)}`;
  let m = S.memos.get(id);
  if (!m) {
    m = { id, kind: 'spend', year, month, entries: [], tags: [], created: +d, updated: +d };
    S.memos.set(id, m); touch(m);
  }
  return m;
}
const tagsOf = kind => [...S.tags.values()].filter(t => t.kind === kind).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
const linksOf = m => m.kind === 'scratch' ? m.items.flatMap(i => i.links.map(l => ({ ...l, item: i, memo: m }))) : [];

// 사진: 긴 변 2048px JPEG로 줄여 저장
async function storePhoto(file) {
  let blob = file;
  try {
    const img = await loadImg(file);
    const k = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .88)) || file;
  } catch { throw new Error('image'); }
  const p = { id: uid(), type: blob.type, data: await blob.arrayBuffer() };
  await put('photos', p);
  return p.id;
}
function loadImg(blob) {
  return new Promise((ok, no) => {
    const u = URL.createObjectURL(blob), i = new Image();
    i.onload = () => { ok(i); setTimeout(() => URL.revokeObjectURL(u), 1000); };
    i.onerror = () => { URL.revokeObjectURL(u); no(new Error('image')); };
    i.src = u;
  });
}
function photoEl(id) {
  const img = h('img', { alt: '첨부 사진' });
  getPhoto(id).then(p => {
    if (!p) return;
    const u = URL.createObjectURL(new Blob([p.data], { type: p.type }));
    img.onload = () => URL.revokeObjectURL(u); img.src = u;
  });
  return img;
}

// ───────── 질문창 ─────────
function closeLayer() { const l = $('#layer'); l.replaceChildren(); l.className = ''; }
/* fields: [{label, value, num, placeholder}], options: [{label, cls, fn}] */
function ask({ title, text, options = [], fields = [], submit, submitLabel = '완료', close = '취소', onClose, launch, extra }) {
  const L = $('#layer');
  const inputs = fields.map(f => {
    const el = h('input', { type: 'text', value: f.value || '', placeholder: f.placeholder, autocomplete: 'off', class: f.num && 'num', 'aria-label': f.label || title,
      inputmode: f.num ? 'numeric' : f.url ? 'url' : null, enterkeyhint: 'done' });
    if (f.num) el.addEventListener('input', () => {
      const d = el.value.replace(/\D/g, '').slice(0, 12); el.value = d ? Number(d).toLocaleString('ko-KR') : '';
    });
    return el;
  });
  const send = () => submit(...inputs.map((el, i) => fields[i].num ? Number(el.value.replace(/\D/g, '')) : el.value.trim()));
  inputs.forEach((el, i) => el.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault(); inputs[i + 1] ? inputs[i + 1].focus() : send();
  }));
  L.className = launch ? 'launch' : '';
  L.replaceChildren(h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h3', {}, title), text && h('p', {}, text),
    inputs.map((el, i) => h('label', { class: 'field' }, fields[i].label && h('span', {}, fields[i].label), el)),
    submit && h('button', { class: 'opt main', onclick: send }, submitLabel),
    extra,
    options.map(o => h('button', { class: 'opt ' + (o.cls || ''), onclick: () => { if (!o.keep) closeLayer(); o.fn(); } }, o.label)),
    close && h('button', { class: 'close', onclick: () => { closeLayer(); onClose && onClose(); } }, close)));
  L.scrollTop = 0;
  if (inputs[0]) inputs[0].focus();
}

// 앱을 열면 가장 먼저 나오는 질문
function question(launch) {
  const back = view().v === 'memo' ? '보던 메모로 돌아가기' : '메모 보기';
  const again = () => question(launch);
  const start = kind => go({ v: 'memo', id: newMemo(kind).id });
  ask({ title: 'Which memo is this about?', launch, close: back, options: [
    { label: 'In & Out', cls: 'b-inout', keep: true, fn: () => ask({ title: 'In & Out', launch, close: '뒤로', onClose: again, options: [
      { label: 'Input', cls: 'b-inout', fn: () => start('input') },
      { label: 'Output', cls: 'b-inout', fn: () => start('output') }] }) },
    { label: 'Scratching', cls: 'b-scratch', fn: () => start('scratch') },
    { label: 'Spending log', cls: 'b-spend', keep: true, fn: () => askSpend(launch, again) }] });
}
function askSpend(launch, onClose) {
  const again = () => askSpend(launch, onClose);
  ask({ title: 'Spending log', launch, close: '뒤로', onClose, options: [
    { label: '새로운 달', cls: 'b-spend', fn: () => go({ v: 'memo', id: monthMemo().id }) },
    { label: '지출', cls: 'b-spend', keep: true, fn: () => askAmount('out', launch, again) },
    { label: '수입', cls: 'b-spend', keep: true, fn: () => askAmount('in', launch, again) }] });
}
function askAmount(type, launch, onClose, value) {
  ask({ title: '금액을 입력해주세요', launch, close: '뒤로', onClose, submitLabel: '다음',
    fields: [{ num: true, placeholder: '0', value: value ? value.toLocaleString('ko-KR') : '' }],
    submit: amount => {
      if (!amount) return toast('금액을 숫자로 입력해주세요.');
      ask({ title: type === 'in' ? '어떤 수입인가요?' : '어떤 지출인가요?', launch, close: '뒤로',
        onClose: () => askAmount(type, launch, onClose, amount),
        fields: [{ placeholder: type === 'in' ? '예: 아르바이트' : '예: 아이스크림' }],
        submit: note => {
          const m = monthMemo();
          m.entries.push({ id: uid(), type, amount, note, at: Date.now() });
          touch(m); flush(); closeLayer(); go({ v: 'memo', id: m.id });
        } });
    } });
}

// ───────── 화면 이동 ─────────
const view = () => (history.state && history.state.r) || { v: 'home' };
let current = null; // 열려 있는 메모
function go(r) { history.pushState({ r, d: ((history.state && history.state.d) || 0) + 1 }, ''); render(); }
function back() { if (history.state && history.state.d > 0) history.back(); else { history.replaceState({ r: { v: 'home' }, d: 0 }, ''); render(); } }
function setView(patch) { history.replaceState({ r: { ...view(), ...patch }, d: history.state.d }, ''); render(true); }
function leave() {
  const m = current; current = null;
  if (!m || !S.memos.has(m.id)) return;
  if (m.kind === 'scratch') {
    const n = m.items.length;
    for (let i = m.items.length - 1; i >= 0; i--) {
      const it = m.items[i];
      if (!it.text.trim() && !it.links.length && !m.items.some(x => x.parent === it.id)) m.items.splice(i, 1);
    }
    if (n !== m.items.length && m.items.length) { dirty.set(m.id, m); }
  }
  if (isEmpty(m)) removeMemo(m); else flush();
}
window.addEventListener('popstate', () => { closeLayer(); render(); });

function render(keepScroll) {
  const r = view();
  if (current && !(r.v === 'memo' && r.id === current.id)) leave();
  const A = $('#app');
  const page = { home, folder, tag: tagView, links: linksView, memo: memoView, backup: backupView }[r.v] || home;
  A.replaceChildren(...[].concat(page(r)).flat(9).filter(Boolean));
  if (r.v !== 'memo' && r.v !== 'backup') A.append(h('button', { class: 'add', 'aria-label': '새 메모', onclick: () => question(false) }, icon(I.plus)));
  A.querySelectorAll('textarea').forEach(grow);
  if (!keepScroll) scrollTo(0, 0);
  if (r.v === 'memo' && current && isEmpty(current)) { const t = A.querySelector('textarea'); t && t.focus(); }
}
const bar = (...right) => h('div', { class: 'bar' }, h('button', { onclick: back, 'aria-label': '뒤로' }, icon(I.back)), h('div', { class: 'sp' }), right);
function grow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }

const sorted = f => [...S.memos.values()].filter(m => !isEmpty(m) && f(m)).sort((a, b) =>
  a.kind === 'spend' && b.kind === 'spend' ? b.id.localeCompare(a.id) : b.updated - a.updated);

function home() {
  const names = new Map();
  for (const t of S.tags.values()) {
    const n = sorted(m => m.tags.includes(t.id)).length;
    names.set(t.name, (names.get(t.name) || 0) + n);
  }
  const nLinks = sorted(() => true).flatMap(linksOf).length;
  return [
    h('div', { class: 'bar' }, h('div', { class: 'sp' }), h('button', { onclick: () => go({ v: 'backup' }) }, '백업')),
    h('div', {}, Object.keys(FOLDERS).map(f => h('button', { class: 'folder b-' + f, onclick: () => go({ v: 'folder', f }) },
      FOLDERS[f], h('span', {}, String(sorted(m => folderOf(m.kind) === f).length))))),
    h('h2', {}, '전체 폴더 태그'),
    names.size || nLinks ? h('div', { class: 'chips' },
      [...names].sort((a, b) => a[0].localeCompare(b[0], 'ko')).map(([n, c]) => h('button', { class: 'chip', onclick: () => go({ v: 'tag', name: n }) }, `#${n} ${c}`)),
      nLinks > 0 && h('button', { class: 'chip', onclick: () => go({ v: 'links' }) }, `${REF} ${nLinks}`))
      : h('p', { class: 'note' }, '메모에 태그를 달면 여기서 한꺼번에 모아볼 수 있어요.')
  ];
}
function memoRow(m) {
  const names = m.tags.map(id => S.tags.get(id)).filter(Boolean).map(t => '#' + t.name).join(' ');
  if (m.kind === 'spend') return h('button', { class: 'row', onclick: () => go({ v: 'memo', id: m.id }) },
    h('div', { class: 'tx' }, h('b', {}, monthTitle(m)), h('small', {}, `합계 ${signed(sumOf(m))}`)));
  const first = m.kind === 'scratch' ? (m.items.find(i => i.text.trim()) || { text: '(링크만 있는 메모)' }).text
    : m.body.trim().split('\n')[0] || '(사진만 있는 메모)';
  return h('button', { class: 'row', onclick: () => go({ v: 'memo', id: m.id }) },
    h('div', { class: 'tx' }, h('b', {}, first), h('small', {}, h('span', { class: 'k-' + m.kind }, KINDS[m.kind]), ' ', stamp(m.updated)), names && h('small', {}, names)),
    m.photos && m.photos[0] && photoEl(m.photos[0]));
}
const listOf = ms => ms.length ? h('div', { class: 'list' }, ms.map(memoRow)) : h('p', { class: 'empty' }, '아직 메모가 없어요. 오른쪽 아래 + 버튼으로 적어보세요.');

function folder({ f, sub, tag }) {
  const kinds = f === 'inout' ? (sub ? [sub] : ['input', 'output']) : [f];
  const tags = kinds.flatMap(tagsOf);
  if (tag && !tags.some(t => t.id === tag)) tag = null;
  const ms = sorted(m => kinds.includes(m.kind) && (!tag || m.tags.includes(tag)));
  const refs = f === 'scratch' && sorted(m => m.kind === 'scratch').some(m => linksOf(m).length);
  return [bar(), h('h1', {}, FOLDERS[f]),
    f === 'inout' && h('div', { class: 'seg' }, [[null, '전체'], ['input', 'Input'], ['output', 'Output']].map(([k, n]) =>
      h('button', { class: (sub || null) === k && 'on', 'aria-pressed': String((sub || null) === k), onclick: () => setView({ sub: k, tag: null }) }, n))),
    (tags.length > 0 || refs) && h('div', { class: 'chips' },
      tags.map(t => h('button', { class: 'chip' + (tag === t.id ? ' on' : ''), 'aria-pressed': String(tag === t.id), onclick: () => setView({ tag: tag === t.id ? null : t.id }) },
        '#' + t.name + (f === 'inout' && !sub ? ` · ${KINDS[t.kind]}` : ''))),
      refs && h('button', { class: 'chip', onclick: () => go({ v: 'links' }) }, REF)),
    listOf(ms)];
}
function tagView({ name }) {
  const ids = [...S.tags.values()].filter(t => t.name === name).map(t => t.id);
  const ms = sorted(m => m.tags.some(t => ids.includes(t)));
  const groups = Object.keys(FOLDERS).map(f => [f, ms.filter(m => folderOf(m.kind) === f)]).filter(g => g[1].length);
  return [bar(), h('h1', {}, '#' + name), groups.length ? groups.map(([f, g]) => [h('h2', {}, FOLDERS[f]), listOf(g)])
    : h('p', { class: 'empty' }, '이 태그가 달린 메모가 없어요.')];
}
function linksView() {
  const ls = sorted(() => true).flatMap(linksOf);
  return [bar(), h('h1', {}, REF), ls.length ? h('div', { class: 'list' }, ls.map(l => h('div', { class: 'linkrow' }, linkEl(l),
    h('button', { onclick: () => go({ v: 'memo', id: l.memo.id }) }, (l.item.text.trim() || '적어둔 메모') + ' 열기'))))
    : h('p', { class: 'empty' }, '아직 걸어둔 링크가 없어요.')];
}
let leftByApp = 0; // 링크·공유처럼 앱이 스스로 화면을 벗어난 시각
const linkEl = l => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => { leftByApp = Date.now(); } }, l.name || l.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''));

// ───────── 메모 ─────────
function memoView({ id }) {
  const m = S.memos.get(id);
  if (!m) return [bar(), h('p', { class: 'empty' }, '삭제되었거나 비어 있던 메모예요.')];
  current = m;
  const menu = h('button', { 'aria-label': '메모 메뉴', onclick: () => ask({ title: m.kind === 'spend' ? monthTitle(m) : '이 메모', close: '닫기', options: [
    { label: '내보내기', cls: 'small', keep: true, fn: () => isEmpty(m) ? (closeLayer(), toast('아직 내용이 없어요.')) : askFormat([m]) },
    { label: '메모 삭제', cls: 'small danger', keep: true, fn: () => ask({ title: '이 메모를 삭제할까요?', text: '삭제하면 되돌릴 수 없어요.', options: [
      { label: '삭제', cls: 'danger', fn: () => { current = null; removeMemo(m); back(); } }] }) }] }) }, icon(I.dots));
  if (m.kind === 'spend') return [bar(menu), h('h1', {}, monthTitle(m)), h('p', { class: 'note' }, '합계'), h('p', { class: 'total' }, signed(sumOf(m))),
    m.entries.length ? h('div', { class: 'list' }, m.entries.map(e => {
      const [a, b, c] = entryParts(e);
      return h('button', { class: 'entry', onclick: () => editEntry(m, e) }, a, h('span', { class: e.type }, b), c);
    })) : h('p', { class: 'empty' }, '아직 기록이 없어요. 지출이나 수입을 적으면 여기에 쌓여요.'),
    h('button', { class: 'add', 'aria-label': '새 메모', onclick: () => question(false) }, icon(I.plus))];

  const tagRow = h('div', { class: 'chips' });
  const drawTags = () => tagRow.replaceChildren(
    ...m.tags.map(t => S.tags.get(t)).filter(Boolean).map(t => h('button', { class: 'chip', onclick: () => tagSheet(m, drawTags) }, '#' + t.name)),
    ...(linksOf(m).length ? [h('button', { class: 'chip', onclick: () => go({ v: 'links' }) }, REF)] : []));
  drawTags();
  const tagBtn = h('button', { onclick: () => tagSheet(m, drawTags) }, '태그');
  const head = [h('p', { class: 'meta' }, h('span', { class: 'k-' + m.kind }, KINDS[m.kind]), ' ', stamp(m.created)), tagRow];
  if (m.kind === 'scratch') return [bar(tagBtn, menu), head, scratchBody(m, drawTags)];

  const grid = h('div', { class: 'photos' });
  const drawPhotos = () => { grid.hidden = !m.photos.length; grid.replaceChildren(...m.photos.map(p => h('button', { 'aria-label': '사진 크게 보기', onclick: () => viewer(m, p, drawPhotos) }, photoEl(p)))); if (grid.previousElementSibling) grow(grid.previousElementSibling); };
  drawPhotos();
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const fs = [...file.files]; file.value = '';
    for (const f of fs) {
      try { const p = await storePhoto(f); m.photos.push(p); S.memos.set(m.id, m); touch(m); drawPhotos(); }
      catch (e) { if (e.message === 'image') toast('이 사진은 읽을 수 없었어요.'); }
    }
    flush();
  } });
  const ta = h('textarea', { class: 'paper', value: m.body, 'aria-label': '메모 내용', placeholder: m.kind === 'input' ? '무엇을 보고, 듣고, 읽었나요?' : '오늘 무엇을 했나요?',
    oninput: () => { m.body = ta.value; grow(ta); touch(m); } });
  return [bar(h('button', { onclick: () => file.click() }, '사진'), tagBtn, menu), head, ta, grid, file];
}
function viewer(m, p, redraw) {
  const L = $('#layer'); L.className = '';
  L.replaceChildren(h('div', { class: 'viewer' }, photoEl(p),
    h('button', { class: 'opt danger', onclick: () => ask({ title: '이 사진을 뺄까요?', text: '되돌릴 수 없어요.', options: [{ label: '사진 삭제', cls: 'danger', fn: () => {
      m.photos = m.photos.filter(x => x !== p); touch(m); flush().then(() => del('photos', p)); redraw();
    } }] }) }, '사진 삭제'),
    h('button', { class: 'opt main', onclick: closeLayer }, '닫기')));
}
function editEntry(m, e) {
  ask({ title: e.type === 'in' ? '수입 수정' : '지출 수정', submitLabel: '저장',
    fields: [{ label: '금액', num: true, value: e.amount.toLocaleString('ko-KR') }, { label: '메모', value: e.note }],
    submit: (amount, note) => {
      if (!amount) return toast('금액을 숫자로 입력해주세요.');
      e.amount = amount; e.note = note; touch(m); flush(); closeLayer(); render(true);
    },
    options: [{ label: '이 기록 삭제', cls: 'small danger', keep: true, fn: () => ask({ title: '이 기록을 삭제할까요?', text: entryParts(e).join(''), options: [
      { label: '삭제', cls: 'danger', fn: () => { m.entries = m.entries.filter(x => x !== e); touch(m); flush(); render(true); } }] }) }] });
}

// 태그 선택·생성 (종류별로 분리)
function tagSheet(m, redraw) {
  const kind = m.kind, again = () => tagSheet(m, redraw);
  const box = h('div', {}), inp = h('input', { type: 'text', placeholder: '새 태그 이름', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': '새 태그 이름' });
  const clean = s => s.replace(/^#+/, '').trim();
  const create = () => {
    const name = clean(inp.value); if (!name) return;
    let t = tagsOf(kind).find(x => x.name === name);
    if (!t) { t = { id: uid(), kind, name }; S.tags.set(t.id, t); put('tags', t).catch(() => {}); }
    if (!m.tags.includes(t.id)) m.tags.push(t.id);
    touch(m); inp.value = ''; draw(); redraw();
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); create(); } });
  const draw = () => box.replaceChildren(...tagsOf(kind).map(t => h('div', { class: 'tagline' },
    h('button', { class: 'opt small' + (m.tags.includes(t.id) ? ' on' : ''), 'aria-pressed': String(m.tags.includes(t.id)), onclick: () => {
      m.tags = m.tags.includes(t.id) ? m.tags.filter(x => x !== t.id) : [...m.tags, t.id]; touch(m); draw(); redraw();
    } }, '#' + t.name),
    h('button', { class: 'more', 'aria-label': t.name + ' 태그 수정', onclick: () => ask({ title: '태그 수정', close: '뒤로', onClose: again, submitLabel: '이름 저장',
      fields: [{ value: t.name }], submit: v => {
        v = clean(v); if (!v) return;
        if (tagsOf(kind).some(x => x !== t && x.name === v)) return toast('같은 이름의 태그가 이미 있어요.');
        t.name = v; put('tags', t).catch(() => {}); redraw(); again();
      },
      options: [{ label: '태그 삭제', cls: 'small danger', keep: true, fn: () => ask({ title: `#${t.name} 태그를 삭제할까요?`, text: '메모는 그대로 남고 태그만 사라져요.', close: '뒤로', onClose: again, options: [
        { label: '삭제', cls: 'danger', keep: true, fn: () => {
          S.tags.delete(t.id); del('tags', t.id).catch(() => {});
          for (const x of S.memos.values()) if (x.tags.includes(t.id)) { x.tags = x.tags.filter(i => i !== t.id); dirty.set(x.id, x); }
          flush(); redraw(); again();
        } }] }) }] }) }, icon(I.dots)))));
  draw();
  ask({ title: `${KINDS[kind]} 태그`, close: '닫기', extra: [h('label', { class: 'field' }, inp), h('button', { class: 'opt small main', onclick: create }, '태그 추가'), box] });
}

// Scratching: 항목과 가지
function scratchBody(m, redrawTags) {
  const wrap = h('div', {});
  const kidsOf = id => m.items.filter(i => i.parent === id);
  const find = id => m.items.find(i => i.id === id);
  const subtree = it => [it, ...kidsOf(it.id).flatMap(subtree)];
  const focus = id => { const t = wrap.querySelector(`textarea[data-id="${id}"]`); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } };
  const update = fid => { touch(m); draw(); redrawTags(); if (fid) focus(fid); };
  const addAfter = (it, text = '') => { const n = newItem(it.parent); n.text = text; m.items.splice(m.items.indexOf(it) + 1, 0, n); return n; };
  const siblings = it => m.items.filter(i => i.parent === it.parent && (i.state === 'later') === (it.state === 'later'));
  const move = (it, d) => {
    const s = siblings(it), o = s[s.indexOf(it) + d]; if (!o) return;
    const a = m.items.indexOf(it), b = m.items.indexOf(o); m.items[a] = o; m.items[b] = it; update();
  };
  const set = (it, state) => { it.state = state; it.done = false; update(); };

  function itemMenu(it) {
    const s = siblings(it), i = s.indexOf(it), n = subtree(it).length - 1;
    ask({ title: it.text.trim().slice(0, 40) || '이 항목', close: '닫기', options: [
      { label: '가지 아이디어 추가', fn: () => { const k = newItem(it.id); m.items.push(k); update(k.id); } },
      it.state !== 'todo' ? { label: '해보기 (체크박스로)', fn: () => set(it, 'todo') } : { label: '체크박스 해제', fn: () => set(it, 'idea') },
      it.state !== 'drop' ? { label: '별로예요 (취소줄)', fn: () => set(it, 'drop') } : { label: '취소줄 해제', fn: () => set(it, 'idea') },
      it.state !== 'later' ? { label: '나중으로 보관', fn: () => set(it, 'later') } : { label: '목록으로 되돌리기', fn: () => set(it, 'idea') },
      { label: 'Reference link 걸기', keep: true, fn: () => linkSheet(it) },
      i > 0 && { label: '위로 옮기기', fn: () => move(it, -1) },
      i < s.length - 1 && { label: '아래로 옮기기', fn: () => move(it, 1) },
      { label: '항목 삭제', cls: 'danger', keep: true, fn: () => ask({ title: '이 항목을 삭제할까요?', text: n ? `아래에 달린 가지 ${n}개도 함께 사라져요.` : '되돌릴 수 없어요.', options: [
        { label: '삭제', cls: 'danger', fn: () => { const x = new Set(subtree(it)); m.items = m.items.filter(y => !x.has(y)); update(); } }] }) }
    ].filter(Boolean).map(o => ({ ...o, cls: 'small ' + (o.cls || '') })) });
  }
  function linkSheet(it) {
    ask({ title: 'Reference link', submitLabel: '링크 걸기', close: '닫기',
      fields: [{ label: '주소', url: true, placeholder: 'https://' }, { label: '표시할 이름 (비워두면 주소로 보여요)' }],
      submit: (u, name) => {
        const url = safeUrl(u); if (!url) return toast('웹 주소를 다시 확인해주세요.');
        it.links.push({ url, name }); closeLayer(); update();
      },
      options: it.links.map(l => ({ label: `삭제: ${l.name || l.url}`, cls: 'small danger', fn: () => { it.links = it.links.filter(x => x !== l); update(); } })) });
  }
  function row(it) {
    const ta = h('textarea', { rows: 1, value: it.text, 'data-id': it.id, 'aria-label': '아이디어', placeholder: '떠오른 것을 적어보세요',
      oninput: () => {
        if (ta.value.includes('\n')) { // 줄을 바꾸면 새 항목으로
          const lines = ta.value.split('\n'); it.text = lines.shift(); let last = it;
          for (const l of lines) last = addAfter(last, l);
          return update(last.id);
        }
        it.text = ta.value; grow(ta); touch(m);
      },
      onpaste: e => {
        const t = ((e.clipboardData && e.clipboardData.getData('text')) || '').trim();
        if (/^https?:\/\/\S+$/i.test(t) && safeUrl(t)) { e.preventDefault(); it.links.push({ url: safeUrl(t), name: '' }); update(it.id); }
      },
      onkeydown: e => {
        if (e.key !== 'Backspace' || ta.value || it.links.length || kidsOf(it.id).length || m.items.length < 2) return;
        e.preventDefault();
        const all = [...wrap.querySelectorAll('textarea')], prev = all[all.indexOf(ta) - 1];
        m.items = m.items.filter(x => x !== it); update(prev && prev.dataset.id);
      } });
    const kids = kidsOf(it.id).filter(k => k.state !== 'later');
    return h('div', {},
      h('div', { class: 'item ' + it.state },
        it.state === 'todo'
          ? h('button', { class: 'mark box' + (it.done ? ' done' : ''), role: 'checkbox', 'aria-checked': String(it.done), 'aria-label': '완료', onclick: () => { it.done = !it.done; update(); } }, h('i'))
          : h('span', { class: 'mark' }, h('i')),
        h('div', { class: 'body' }, ta, it.links.map(linkEl)),
        h('button', { class: 'more', 'aria-label': '항목 메뉴', onclick: () => itemMenu(it) }, icon(I.dots))),
      kids.length > 0 && h('div', { class: 'kids' }, kids.map(row)));
  }
  function draw() {
    const later = m.items.filter(i => i.state === 'later');
    wrap.replaceChildren(
      ...kidsOf(null).filter(i => i.state !== 'later').map(row),
      h('button', { class: 'addrow', onclick: () => { const n = newItem(null); m.items.push(n); update(n.id); } }, '+ 항목 추가'),
      ...(later.length ? [h('section', { class: 'laterbox' }, h('h2', {}, '나중으로 보관'), later.map(i => [
        i.parent && find(i.parent) && h('p', { class: 'from' }, (find(i.parent).text.trim() || '항목') + '의 가지'), row(i)]))] : []));
    wrap.querySelectorAll('textarea').forEach(grow);
  }
  draw();
  return wrap;
}

// ───────── 백업 ─────────
function backupView() {
  const all = sorted(() => true);
  const pick = (label, ms) => h('button', { class: 'row', onclick: () => ms.length ? askFormat(ms) : toast('내보낼 메모가 없어요.') },
    h('div', { class: 'tx' }, h('b', {}, label), h('small', {}, `메모 ${ms.length}개`)));
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => { const f = file.files[0]; file.value = ''; if (f) restore(f); } });
  return [bar(), h('h1', {}, '백업'),
    h('h2', {}, '내보내기'),
    h('div', { class: 'list' }, pick('전체', all), Object.keys(FOLDERS).map(f => pick(FOLDERS[f], all.filter(m => folderOf(m.kind) === f)))),
    h('h2', {}, '복원'),
    h('p', { class: 'note' }, '홈 화면에서 이 앱을 지우면 메모도 함께 지워져요. 복원용 파일을 따로 보관해두면 다시 설치하거나 폰을 바꿔도 사진과 태그까지 되살릴 수 있어요.'), h('br'),
    h('div', { class: 'list' },
      h('button', { class: 'row', onclick: () => all.length ? make('복원용 파일', () => jsonFile()) : toast('내보낼 메모가 없어요.') }, h('div', { class: 'tx' }, h('b', {}, '복원용 파일 만들기'))),
      h('button', { class: 'row', onclick: () => file.click() }, h('div', { class: 'tx' }, h('b', {}, '복원용 파일 불러오기')))), file];
}
function askFormat(ms) {
  ms = ms.slice().sort((a, b) => Object.keys(KINDS).indexOf(a.kind) - Object.keys(KINDS).indexOf(b.kind) || a.created - b.created);
  const d = new Date(), base = `WhichMemo_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  ask({ title: '어떤 형식으로 내보낼까요?', close: '닫기', options: [
    { label: '아이폰 메모 앱', cls: 'small', keep: true, fn: () => {
      const text = ms.map(memoText).join('\n\n――――――――\n\n');
      if (!navigator.share) return ask({ title: '이 기기에서는 공유 창을 열 수 없어요', text: '아이폰에서 열거나 텍스트 파일로 저장해주세요.', close: '닫기' });
      closeLayer(); leftByApp = Date.now();
      navigator.share({ text }).catch(e => { if (e.name !== 'AbortError') toast('공유 창을 열지 못했어요.'); });
    } },
    { label: '텍스트 파일', cls: 'small', keep: true, fn: () => make('텍스트 파일', async () => new File(['\ufeff' + ms.map(memoText).join('\n\n――――――――\n\n') + '\n'], base + '.txt', { type: 'text/plain' })) },
    { label: 'PDF 파일', cls: 'small', keep: true, fn: () => make('PDF 파일', async () => new File([await pdf(ms)], base + '.pdf', { type: 'application/pdf' })) }] });
}
async function make(label, fn) {
  ask({ title: `${label} 만드는 중`, close: null, text: '잠시만 기다려주세요.' });
  let f;
  try { await flush(); f = await fn(); } catch (e) { console.error(e); return ask({ title: '파일을 만들지 못했어요', text: '폴더별로 나눠서 다시 시도해주세요.', close: '닫기' }); }
  // iOS는 손가락으로 누른 직후에만 공유 창을 허용하므로 완성 후 한 번 더 누르게 합니다.
  ask({ title: `${label} 준비 완료`, text: f.name, close: '닫기', options: [{ label: '저장 위치 고르기', cls: 'main', keep: true, fn: () => {
    leftByApp = Date.now();
    if (navigator.canShare && navigator.canShare({ files: [f] }))
      navigator.share({ files: [f] }).then(closeLayer, e => { if (e.name !== 'AbortError') download(f); });
    else download(f);
  } }] });
}
function download(f) {
  const u = URL.createObjectURL(f), a = h('a', { href: u, download: f.name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); closeLayer();
}
const MARK = i => i.state === 'todo' ? (i.done ? '[x] ' : '[ ] ') : i.state === 'drop' ? '- (취소) ' : i.state === 'later' ? '- (나중) ' : '- ';
function walk(m, fn, parent = null, depth = 0) { m.items.filter(i => i.parent === parent).forEach(i => { fn(i, depth); walk(m, fn, i.id, depth + 1); }); }
const tagText = m => [...m.tags.map(t => S.tags.get(t)).filter(Boolean).map(t => '#' + t.name), ...(linksOf(m).length ? [REF] : [])].join('  ');
const titleOf = m => m.kind === 'spend' ? `[${monthTitle(m)}]` : `[${KINDS[m.kind]}] ${stamp(m.created)}`;
function memoText(m) {
  const out = [titleOf(m)];
  if (tagText(m)) out.push('태그: ' + tagText(m));
  out.push('');
  if (m.kind === 'spend') out.push(...m.entries.map(e => entryParts(e).join('')), '', '합계 ' + signed(sumOf(m)));
  else if (m.kind === 'scratch') walk(m, (i, d) => {
    const p = '    '.repeat(d); out.push(p + MARK(i) + i.text);
    i.links.forEach(l => out.push(p + '    링크: ' + (l.name ? l.name + ' ' : '') + l.url));
  });
  else { out.push(m.body.trim()); if (m.photos.length) out.push('', `(사진 ${m.photos.length}장)`); }
  return out.join('\n');
}

// PDF: 화면 글꼴로 A4에 그린 뒤 묶습니다. 외부 라이브러리·글꼴을 받지 않습니다.
async function pdf(ms) {
  const W = 1240, H = 1754, M = 110, K = 595.28 / W;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), pages = []; let y, links;
  const start = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); y = M; links = []; };
  const end = async () => { const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); pages.push({ jpg: new Uint8Array(await b.arrayBuffer()), links }); };
  const need = async n => { if (y + n > H - M && y > M) { await end(); start(); } };
  const wrapLine = (s, w) => {
    const out = []; let line = '';
    for (const tok of s.match(/[A-Za-z0-9.,!?'"():;%-]+|\s|[^]/gu) || ['']) {
      if (g.measureText(line + tok).width <= w) { line += tok; continue; }
      if (g.measureText(tok).width > w) for (const ch of tok) { if (g.measureText(line + ch).width > w) { out.push(line); line = ''; } line += ch; }
      else { out.push(line); line = tok.trim() ? tok : ''; }
    }
    out.push(line); return out;
  };
  const text = async (s, { size = 27, bold, color = '#14171d', x = 0, strike, url } = {}) => {
    const font = `${bold ? 700 : 400} ${size}px -apple-system, "Apple SD Gothic Neo", "Noto Sans CJK KR", "Noto Sans KR", sans-serif`, lh = Math.round(size * 1.6);
    for (const para of String(s).split('\n')) {
      g.font = font;
      for (const l of wrapLine(para, W - 2 * M - x)) {
        await need(lh); g.font = font; g.fillStyle = color; g.textBaseline = 'middle'; g.fillText(l, M + x, y + lh / 2);
        const w = g.measureText(l).width;
        if (strike || url) g.fillRect(M + x, y + lh / 2 + (url ? size * .55 : 0), w, 2);
        if (url) links.push({ url, r: [M + x, y, M + x + w, y + lh] });
        y += lh;
      }
    }
  };
  const COLOR = { input: '#2b47cf', output: '#2b47cf', scratch: '#a83806', spend: '#0b6e4c' };
  start();
  for (let n = 0; n < ms.length; n++) {
    const m = ms[n];
    if (n) { await need(230); if (y > M) { y += 34; g.fillStyle = '#d3d8e0'; g.fillRect(M, y, W - 2 * M, 2); y += 36; } }
    await text(titleOf(m), { size: 32, bold: true, color: COLOR[m.kind] });
    if (tagText(m)) await text(tagText(m), { size: 23, color: '#5d6573' });
    y += 14;
    if (m.kind === 'spend') {
      for (const e of m.entries) await text(entryParts(e).join(''));
      y += 12; await text('합계 ' + signed(sumOf(m)), { size: 30, bold: true });
    } else if (m.kind === 'scratch') {
      const list = []; walk(m, (i, d) => list.push([i, Math.min(d, 12)]));
      for (const [i, d] of list) {
        const x = d * 42;
        await text(MARK(i) + i.text, { x, strike: i.state === 'drop', color: i.state === 'drop' ? '#8b929e' : undefined });
        for (const l of i.links) await text(l.name || l.url, { x: x + 42, size: 24, color: '#2b47cf', url: l.url });
      }
    } else {
      if (m.body.trim()) await text(m.body.trim());
      for (const id of m.photos) {
        const p = await getPhoto(id); if (!p) continue;
        const img = await loadImg(new Blob([p.data], { type: p.type }));
        const k = Math.min((W - 2 * M) / img.naturalWidth, 900 / img.naturalHeight, 1.6), w = img.naturalWidth * k, hh = img.naturalHeight * k;
        await need(hh + 20); g.drawImage(img, M, y + 14, w, hh); y += hh + 20;
      }
    }
  }
  await end();
  const enc = new TextEncoder(), parts = [], off = []; let pos = 0;
  const w = b => { if (typeof b === 'string') b = enc.encode(b); parts.push(b); pos += b.length; };
  const obj = (n, body) => { off[n] = pos; w(`${n} 0 obj\n`); w(body); w('\nendobj\n'); };
  w('%PDF-1.4\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  pages.forEach((p, i) => {
    const a = 3 + i * 3, f = v => v.toFixed(2);
    const an = p.links.map(l => `<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${f(l.r[0] * K)} ${f(842 - l.r[3] * K)} ${f(l.r[2] * K)} ${f(842 - l.r[1] * K)}]/A<</S/URI/URI(${l.url.replace(/[\\()]/g, '\\$&')})>>>>`).join('');
    obj(a, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 842]/Resources<</XObject<</I ${a + 1} 0 R>>>>/Contents ${a + 2} 0 R/Annots[${an}]>>`);
    off[a + 1] = pos; w(`${a + 1} 0 obj\n<</Type/XObject/Subtype/Image/Width ${W}/Height ${H}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.jpg.length}>>\nstream\n`);
    w(p.jpg); w('\nendstream\nendobj\n');
    const s = 'q 595.28 0 0 842 0 0 cm /I Do Q';
    obj(a + 2, `<</Length ${s.length}>>\nstream\n${s}\nendstream`);
  });
  const x = pos, n = off.length;
  w(`xref\n0 ${n}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
  w(`trailer\n<</Size ${n}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

// 복원용 파일
function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }
async function jsonFile() {
  const ms = sorted(() => true), parts = [`{"app":"which-memo","v":1,"tags":${JSON.stringify([...S.tags.values()])},"memos":${JSON.stringify(ms)},"photos":[`];
  let first = true;
  for (const m of ms) for (const id of m.photos || []) {
    const p = await getPhoto(id); if (!p) continue;
    parts.push((first ? '' : ',') + JSON.stringify({ id: p.id, type: p.type, data: b64(p.data) })); first = false;
  }
  parts.push(']}');
  const d = new Date();
  return new File(parts, `WhichMemo_복원용_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`, { type: 'application/json' });
}
async function restore(file) {
  let d;
  try {
    d = JSON.parse(await file.text());
    if (d.app !== 'which-memo' || !Array.isArray(d.memos) || !Array.isArray(d.tags) || !Array.isArray(d.photos)) throw 0;
    d.memos.forEach(m => {
      if (!KINDS[m.kind] || typeof m.id !== 'string' || !Array.isArray(m.tags)) throw 0;
      if (m.kind === 'spend' ? !Array.isArray(m.entries) : m.kind === 'scratch' ? !Array.isArray(m.items) : typeof m.body !== 'string' || !Array.isArray(m.photos)) throw 0;
      if (m.items) m.items.forEach(i => { i.links = i.links.filter(l => safeUrl(l.url)); });
    });
  } catch { return ask({ title: '복원용 파일이 아니에요', text: '이 앱에서 만든 .json 파일을 골라주세요.', close: '닫기' }); }
  ask({ title: `메모 ${d.memos.length}개를 불러올까요?`, text: '지금 있는 메모는 지워지지 않고 합쳐져요. 같은 메모가 있으면 더 최근에 고친 쪽이 남아요.', options: [{ label: '불러오기', cls: 'main', keep: true, fn: async () => {
    ask({ title: '불러오는 중', close: null });
    try {
      const map = new Map(), newTags = [];
      for (const t of d.tags) {
        const same = [...S.tags.values()].find(x => x.kind === t.kind && x.name === t.name);
        if (same) map.set(t.id, same.id); else { const n = { id: S.tags.has(t.id) ? uid() : t.id, kind: t.kind, name: String(t.name) }; map.set(t.id, n.id); newTags.push(n); }
      }
      const keep = [];
      for (const m of d.memos) {
        m.tags = [...new Set(m.tags.map(t => map.get(t)).filter(Boolean))];
        const old = S.memos.get(m.id);
        if (old && m.kind === 'spend') { // 같은 달은 기록을 합칩니다
          const [a, b] = old.updated >= m.updated ? [old, m] : [m, old], ids = new Set(a.entries.map(e => e.id));
          m.entries = [...a.entries, ...b.entries.filter(e => !ids.has(e.id))].sort((p, q) => p.at - q.at); m.updated = a.updated;
        } else if (old && old.updated >= m.updated) continue;
        keep.push(m);
      }
      const want = new Set(keep.flatMap(m => m.photos || []));
      const photos = d.photos.filter(p => want.has(p.id)).map(p => ({ id: p.id, type: String(p.type), data: Uint8Array.from(atob(p.data), ch => ch.charCodeAt(0)).buffer }));
      await tx(['memos', 'tags', 'photos'], 'readwrite', (a, b, c) => { keep.forEach(m => a.put(m)); newTags.forEach(t => b.put(t)); photos.forEach(p => c.put(p)); });
      newTags.forEach(t => S.tags.set(t.id, t)); keep.forEach(m => S.memos.set(m.id, m));
      closeLayer(); render(); toast('불러왔어요.');
    } catch (e) { console.error(e); ask({ title: '불러오지 못했어요', text: '지금 있던 메모는 그대로예요.', close: '닫기' }); }
  } }] });
}

// ───────── 시작 ─────────
let hiddenAt = 0, byApp = false;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { flush(); hiddenAt = Date.now(); byApp = hiddenAt - leftByApp < 2000; return; }
  // 아이콘으로 다시 열었을 때도 질문부터. 쓰는 중에 잠깐 다녀온 경우는 방해하지 않습니다.
  if (byApp || !hiddenAt || !db || $('#layer').firstChild) return;
  if (view().v === 'memo' && Date.now() - hiddenAt < 60000) return;
  if (document.activeElement) document.activeElement.blur();
  question(true);
});
window.addEventListener('pagehide', flush);

(async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    db = await openDB();
    db.onversionchange = () => db.close();
    (await tx('memos', 'readonly', o => o.getAll())).forEach(m => S.memos.set(m.id, m));
    (await tx('tags', 'readonly', o => o.getAll())).forEach(t => S.tags.set(t.id, t));
  } catch (e) {
    console.error(e);
    return ask({ title: '저장 공간을 열 수 없어요', text: '개인정보 보호 브라우징이 아닌지 확인하고 앱을 다시 열어주세요.', close: null, launch: true });
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  history.replaceState({ r: { v: 'home' }, d: 0 }, '');
  render();
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (installed) question(true);
  else ask({ title: '홈 화면에 추가해주세요', launch: true, close: '브라우저에서 미리 써보기', onClose: () => question(true),
    text: 'Safari의 공유 버튼을 누르고 "홈 화면에 추가"를 고르면 앱으로 설치돼요.\n\n여기서 쓴 메모는 설치한 앱으로 옮겨지지 않으니, 실제 메모는 설치한 뒤에 시작해주세요.' });
})();
