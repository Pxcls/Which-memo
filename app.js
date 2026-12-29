'use strict';
/* Which Memo — 모든 데이터는 이 기기의 IndexedDB에만 저장됩니다.

   파일 순서 (검색해서 이동: "───────── 이름")
     기본 도구 · 화면 상태 · 저장소 · 메모 · 삭제와 휴지통 이동 · 태그 · 검색 · 사진
     질문창 · 화면 이동 · 여러 개 선택 · 메인과 폴더 · 메모 화면 · 태그 선택창 · Scratching · 휴지통 화면
     내보내기 · PDF · 복원용 파일 · 시작

   저장 모양 (바꾸면 이미 쌓인 메모를 못 읽을 수 있으니 주의)
     memos  { id, kind, created, updated, tags:[태그 id], deleted? }   deleted가 있으면 휴지통
            input·output: body, photos:[사진 id]
            scratch:      items:[{ id, parent, text, state: idea|todo|drop|later, done, links:[{url,name}] }]
            spend:        year, month, entries:[{ id, type: in|out, amount, note, at }]   id = spend-연-월
     tags   { id, kind, name, used }     photos { id, type, data }

   규칙
     · 메모 내용을 바꾸면 touch(m)을 부릅니다(0.3초 뒤 저장). 바로 저장하려면 이어서 flush().
     · 화면을 옮길 땐 go(), 같은 화면의 조건만 바꿀 땐 setView().
     · 새 화면은 PAGES에 등록합니다.
     · 이 파일을 고쳐 올릴 땐 sw.js의 숫자도 올립니다. */

// ───────── 기본 도구 ─────────
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const pad = n => String(n).padStart(2, '0');
const won = n => Math.abs(n).toLocaleString('ko-KR');
const DAYS = '일월화수목금토';
const KINDS = { input: 'Input', output: 'Output', scratch: 'Scratching', spend: 'Spending log' };
const FOLDERS = { inout: 'In & Out', scratch: 'Scratching', spend: 'Spending log' };
const folderOf = k => (k === 'input' || k === 'output' ? 'inout' : k);
const URL_TAG = 'URL', NO_TAG = '태그 없음'; // 자동으로 붙는 태그. 저장하지 않고 메모 상태로 판단합니다.
const RECENT = 5, TRASH_MAX = 20;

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
// 도트 그림. size칸 격자에 [색, 모양]을 겹쳐 그립니다. 색 'currentColor'는 글자색을 따릅니다.
function pixels(cls, w, hgt, layers) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', `0 0 ${w} ${hgt}`); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.setAttribute('shape-rendering', 'crispEdges');
  for (const [fill, d] of layers) { const p = document.createElementNS(NS, 'path'); p.setAttribute('fill', fill); p.setAttribute('d', d); s.append(p); }
  return s;
}
const icon = d => pixels('px', 10, 10, [['currentColor', d]]);
const I = {
  plus: 'M4 1h2v3h3v2H6v3H4V6H1V4h3z', dots: 'M1 4h2v2H1zM4 4h2v2H4zM7 4h2v2H7z', back: 'M6 1h2v1H7v1H6v1H5v2h1v1h1v1h1v1H6V8H5V7H4V6H3V4h1V3h1V2h1z',
  down: 'M1 3h8v1H8v1H7v1H6v1H4V6H3V5H2V4H1z', right: 'M3 1h1v1h1v1h1v1h1v2H6v1H5v1H4v1H3z', check: 'M8 1h2v2H9v1H8v1H7v1H6v1H5v1H4v1H3V8H2V7H1V6H0V4h2v1h1v1h1V5h1V4h1V3h1V2h1z'
};
// 폴더 그림: [바탕, 밝은 면, 그늘]
const FOLD = { inout: ['#3399ff', '#8cc8ff', '#1f6fc4'], scratch: ['#f5be8c', '#ffe3c4', '#c08450'], spend: ['#9c9ceb', '#d6d6ff', '#6060b4'] };
const folderIcon = f => pixels('fold', 20, 18, [['#100a10', 'M2 1h7v1h1v1h8v1h1v12h-1v1H2v-1H1V2h1z'], ['#ffffff', 'M3 2h5v1h1v1h8v2H2V3h1z'],
  [FOLD[f][0], 'M2 7h16v9H2z'], [FOLD[f][1], 'M2 7h16v1H2zM2 8h1v8H2z'], [FOLD[f][2], 'M3 15h15v1H3zM17 8h1v8h-1z']]);
const checkBox = () => h('i', { class: 'check', 'aria-hidden': 'true' }, icon(I.check));
const square = () => h('i', { class: 'sq', 'aria-hidden': 'true' });
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
// 입력칸에서 Enter를 눌렀을 때. 한글을 조합하는 중의 Enter는 무시합니다.
const onEnter = fn => e => { if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; e.preventDefault(); fn(); };
const ignore = () => {}; // 저장 실패 안내는 saveFail이 이미 띄웠으므로 더 할 일이 없을 때
const monthTitle = m => `${m.year}년 ${m.month}월`;
function stamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthId = (y, m) => `spend-${y}-${pad(m)}`;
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

// ───────── 화면 상태 ─────────
const S = { memos: new Map(), tags: new Map(), trash: new Map() }; // 불러온 데이터. trash: deleted 시각이 찍힌 메모
let current = null;    // 열려 있는 메모
let liveQ = null;      // 메모 검색창에 입력 중인 글자. 화면을 옮기기 직전에 기록해 뒤로 왔을 때 검색 결과를 되살립니다.
let sel = null;        // 선택한 메모 id의 Set. 선택 중이 아니면 null
const removed = new WeakSet(); // 삭제한 메모. 사진을 처리하는 사이 삭제된 메모가 되살아나지 않게 합니다
let held = false;      // 방금 꾹 눌러 선택을 시작했는지
let homing = false;    // '홈으로'를 눌러 돌아가는 중인지
let leftByApp = 0;     // 링크·공유처럼 앱이 스스로 화면을 벗어난 시각
let hiddenAt = 0, byApp = false; // 앱이 가려진 시각, 앱이 스스로 벗어난 것인지

// ───────── 저장소 ─────────
let db;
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

// ───────── 메모 ─────────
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
function monthMemo() {
  const d = new Date(), year = d.getFullYear(), month = d.getMonth() + 1, id = monthId(year, month);
  let m = S.memos.get(id);
  if (!m) {
    m = { id, kind: 'spend', year, month, entries: [], tags: [], created: +d, updated: +d };
    S.memos.set(id, m); touch(m);
  }
  return m;
}
// 목록에 보일 메모. 최근에 고친 순(달 메모끼리는 최근 달 순)
const sorted = f => [...S.memos.values()].filter(m => !isEmpty(m) && f(m)).sort((a, b) =>
  a.kind === 'spend' && b.kind === 'spend' ? b.id.localeCompare(a.id) : b.updated - a.updated);
const linksOf = m => m.kind === 'scratch' ? m.items.flatMap(i => i.links.map(l => ({ ...l, item: i, memo: m }))) : [];
// Scratching 항목을 가지 순서대로 훑습니다. fn(항목, 깊이)
function walk(m, fn, parent = null, depth = 0) { m.items.filter(i => i.parent === parent).forEach(i => { fn(i, depth); walk(m, fn, i.id, depth + 1); }); }
const MARK = i => i.state === 'todo' ? (i.done ? '[x] ' : '[ ] ') : i.state === 'drop' ? '- (취소) ' : i.state === 'later' ? '- (나중) ' : '- ';

// ───────── 삭제와 휴지통 이동 ─────────
// 휴지통으로 이동. 달 메모는 같은 달을 새로 만들 수 있도록 번호를 바꿔 보관합니다.
async function trashMemos(ms) {
  const now = Date.now(), moved = ms.map(m => [m, { ...m, id: m.kind === 'spend' ? 'trash-' + uid() : m.id, deleted: now }]);
  for (const [m, t] of moved) { S.memos.delete(m.id); dirty.delete(m.id); removed.add(m); S.trash.set(t.id, t); }
  try { await tx('memos', 'readwrite', o => { for (const [m, t] of moved) { if (t.id !== m.id) o.delete(m.id); o.put(t); } }); }
  catch (e) { for (const [m, t] of moved) { S.trash.delete(t.id); S.memos.set(m.id, m); dirty.set(m.id, m); removed.delete(m); } saveFail(e); }
}
// 원래 폴더로. 같은 달 메모가 이미 있으면 되돌리지 않고 휴지통에 둡니다. 되돌리지 못한 메모를 돌려줍니다.
async function untrashMemos(ts) {
  const kept = [], moved = [], taken = new Set(S.memos.keys());
  for (const t of ts) {
    const { deleted, ...m } = t;
    if (m.kind === 'spend') m.id = monthId(m.year, m.month);
    if (taken.has(m.id)) { kept.push(t); continue; }
    taken.add(m.id); moved.push([t, m]);
  }
  await tx('memos', 'readwrite', o => { for (const [t, m] of moved) { if (t.id !== m.id) o.delete(t.id); o.put(m); } }).catch(saveFail);
  for (const [t, m] of moved) { S.trash.delete(t.id); S.memos.set(m.id, m); }
  return kept;
}
async function purge(...ms) { // 완전히 삭제
  for (const m of ms) { S.memos.delete(m.id); S.trash.delete(m.id); dirty.delete(m.id); }
  await tx(['memos', 'photos'], 'readwrite', (memos, photos) => {
    for (const m of ms) { memos.delete(m.id); (m.photos || []).forEach(p => photos.delete(p)); }
  }).catch(saveFail);
  pruneTags();
}
// 어떤 메모에도(휴지통 포함) 달려 있지 않은 태그를 지웁니다.
function pruneTags() {
  const used = new Set([...S.memos.values(), ...S.trash.values()].flatMap(m => m.tags));
  for (const id of [...S.tags.keys()]) if (!used.has(id)) { S.tags.delete(id); del('tags', id).catch(ignore); }
}
// ───────── 태그 ─────────
// 태그의 '최근' = 메모에 마지막으로 단 시각. 기록이 없는 예전 태그는 달린 메모의 작성 시각으로 봅니다.
const usedAt = t => t.used || Math.max(0, ...[...S.memos.values()].filter(m => m.tags.includes(t.id)).map(m => m.created));
const byRecent = ts => ts.map(t => [usedAt(t), t]).sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name, 'ko')).map(x => x[1]);
// 휴지통 메모에만 남은 태그는 목록에서 숨깁니다.
const isLive = t => [...S.memos.values()].some(m => m.tags.includes(t.id) && (m === current || !isEmpty(m)));
const tagsOf = kind => byRecent([...S.tags.values()].filter(t => t.kind === kind && isLive(t)));
const namesOf = m => m.tags.map(t => S.tags.get(t)).filter(Boolean).map(t => '#' + t.name);
const autoTags = m => m.kind === 'spend' ? [] : linksOf(m).length ? [URL_TAG] : namesOf(m).length ? [] : [NO_TAG];
const isUntagged = m => autoTags(m)[0] === NO_TAG;
const reserved = n => ['태그없음', 'url'].includes(n.replace(/\s/g, '').toLowerCase());

// ───────── 검색 ─────────
// 완성된 글자 그대로 들어 있는지 비교합니다(영문 대소문자는 구분하지 않음).
const plain = s => s.normalize('NFC').toLowerCase().trim();
const norm = s => plain(s).replace(/^#+/, '').replace(/\s/g, '');
const hasText = (m, q) => m.kind === 'scratch' ? m.items.some(i => plain(i.text).includes(q)) : m.kind !== 'spend' && plain(m.body).includes(q);
function searchInput(label, value, oninput) {
  const inp = h('input', { type: 'text', class: 'search', value, placeholder: label, autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'search', 'aria-label': label,
    oninput, onkeydown: onEnter(() => inp.blur()) });
  return inp;
}

// ───────── 사진 ─────────
// 긴 변 2048px JPEG로 줄여 저장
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
function showPhoto(img) {
  getPhoto(img.dataset.photo).then(p => {
    if (!p) return;
    const u = URL.createObjectURL(new Blob([p.data], { type: p.type }));
    img.onload = () => URL.revokeObjectURL(u); img.src = u;
  });
}
// 목록의 사진은 화면 가까이 왔을 때만 읽습니다(사진이 많아도 메모리를 아끼도록).
const nearScreen = new IntersectionObserver(es => es.forEach(e => {
  if (e.isIntersecting) { nearScreen.unobserve(e.target); showPhoto(e.target); }
}), { rootMargin: '600px' });
function photoEl(id) {
  const img = h('img', { alt: '첨부 사진', 'data-photo': id });
  nearScreen.observe(img);
  return img;
}

// ───────── 질문창 ─────────
function closeLayer() { const l = $('#layer'); l.replaceChildren(); l.className = ''; }
/* 화면 위에 뜨는 창 하나를 그립니다. 이미 떠 있으면 바꿔 그립니다.
   fields: 입력칸 [{ label, value, placeholder, num(금액), url }]   submit(값…): 입력을 마쳤을 때
   options: 버튼 [{ label, cls, fn, keep }]   keep: fn이 다음 창을 띄우므로 먼저 닫지 않음
   tab: 노란 탭의 글자   icon: 버튼 앞 폴더 그림
   close: 닫기 버튼 글자(null이면 없음)   launch: 앱을 열 때처럼 배경을 가림   extra: 추가로 넣을 화면 요소 */
function ask({ title, text, options = [], fields = [], submit, submitLabel = '완료', close = '취소', onClose, launch, extra, tab }) {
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
  inputs.forEach((el, i) => el.addEventListener('keydown', onEnter(() => inputs[i + 1] ? inputs[i + 1].focus() : send())));
  L.className = launch ? 'launch' : '';
  // 고를 것이 하나뿐인 확인창과 입력창은 닫기 버튼과 나란히, 나머지는 세로로 늘어놓습니다.
  const press = o => () => { if (!o.keep) closeLayer(); o.fn(); };
  const main = submit ? { label: submitLabel, fn: send, keep: true } : !extra && options.length === 1 ? options[0] : null;
  const list = main === options[0] ? [] : options;
  const shut = () => { closeLayer(); onClose && onClose(); };
  L.replaceChildren(h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'tab' }, square(), tab || (main && main.cls === 'danger' ? main.label : 'Which Memo')),
    h('div', { class: 'win' }, h('h3', {}, title), text && h('p', {}, text),
      inputs.map((el, i) => h('label', { class: 'field' }, fields[i].label && h('span', {}, fields[i].label), el)),
      extra,
      list.map(o => h('button', { class: 'opt ' + (o.cls || ''), onclick: press(o) }, o.icon && folderIcon(o.icon), o.label)),
      main ? h('div', { class: 'foot' }, close && h('button', { class: 'btn', onclick: shut }, close), h('button', { class: 'btn ok', onclick: press(main) }, main.label))
        : close && h('button', { class: 'close', onclick: shut }, close))));
  L.scrollTop = 0;
  if (inputs[0]) inputs[0].focus();
}

const start = kind => go({ v: 'memo', id: newMemo(kind).id });
// 폴더 안의 + 버튼: 종류를 묻는 질문은 건너뛰고 그다음 단계부터
const addIn = { inout: () => askInout(false), scratch: () => start('scratch'), spend: () => askSpend(false) };
const addButton = fn => h('button', { class: 'add', 'aria-label': '새 메모', onclick: fn }, icon(I.plus));

// 앱을 열면 가장 먼저 나오는 질문
function question(launch) {
  const close = view().v === 'memo' ? '보던 메모로 돌아가기' : '메모 보기';
  const again = () => question(launch);
  ask({ title: 'Which memo is this about?', launch, close, options: [
    { label: 'In & Out', icon: 'inout', keep: true, fn: () => askInout(launch, again) },
    { label: 'Scratching', icon: 'scratch', fn: () => start('scratch') },
    { label: 'Spending log', icon: 'spend', keep: true, fn: () => askSpend(launch, again) }] });
}
// onClose가 있으면 앞 질문으로 돌아가고, 없으면(폴더에서 시작) 닫습니다.
function askInout(launch, onClose) {
  ask({ title: 'In & Out', launch, close: onClose ? '뒤로' : '취소', onClose, options: [
    { label: 'Input', fn: () => start('input') },
    { label: 'Output', fn: () => start('output') }] });
}
function askSpend(launch, onClose) {
  const again = () => askSpend(launch, onClose);
  ask({ title: 'Spending log', launch, close: onClose ? '뒤로' : '취소', onClose, options: [
    { label: '새로운 달', fn: () => go({ v: 'memo', id: monthMemo().id }) },
    { label: '지출', keep: true, fn: () => askAmount('out', launch, again) },
    { label: '수입', keep: true, fn: () => askAmount('in', launch, again) }] });
}
function askAmount(type, launch, onClose, value) {
  ask({ title: '금액을 입력해주세요', tab: type === 'in' ? '수입' : '지출', launch, close: '뒤로', onClose, submitLabel: '다음',
    fields: [{ num: true, placeholder: '0', value: value ? value.toLocaleString('ko-KR') : '' }],
    submit: amount => {
      if (!amount) return toast('금액을 숫자로 입력해주세요.');
      ask({ title: type === 'in' ? '어떤 수입인가요?' : '어떤 지출인가요?', tab: type === 'in' ? '수입' : '지출', launch, close: '뒤로',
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
// 주소 기록(history)에 { r: 화면, d: 메인에서 몇 번째 화면인지 }를 남겨, 뒤로가기와 밀어서 돌아가기가 같이 동작합니다.
const HOME = { v: 'home' };
const view = () => (history.state && history.state.r) || HOME;
const depth = () => (history.state && history.state.d) || 0;
const replaceView = (r, d = depth()) => history.replaceState({ r, d }, '');
function commitQ() { if (liveQ !== null) { replaceView({ ...view(), q: liveQ }); liveQ = null; } }
function go(r) { commitQ(); history.pushState({ r, d: depth() + 1 }, ''); render(); }
function back() { if (depth() > 0) history.back(); else { replaceView(HOME, 0); render(); } }
function setView(patch, keepSel) { commitQ(); replaceView({ ...view(), ...patch }); render(true, keepSel); }
function goHome() { if (!depth()) return; homing = true; history.go(-depth()); }
// 메모 화면을 떠날 때: 빈 항목과 빈 메모를 정리하고 저장
function leave() {
  const m = current; current = null;
  if (!m || !S.memos.has(m.id)) return;
  if (m.kind === 'scratch') {
    const before = m.items.length;
    for (let i = m.items.length - 1; i >= 0; i--) {
      const it = m.items[i];
      if (!it.text.trim() && !it.links.length && !m.items.some(x => x.parent === it.id)) m.items.splice(i, 1);
    }
    if (m.items.length && m.items.length !== before) dirty.set(m.id, m);
  }
  if (isEmpty(m)) {
    purge(m).catch(ignore);
    if (['tag', 'links'].includes(view().v)) { // 빈 메모에서 태그를 보러 간 경우, 뒤로 오면 이어 쓸 수 있게
      if (m.kind === 'scratch' && !m.items.length) m.items.push(newItem(null));
      S.memos.set(m.id, m);
    }
  } else flush();
  pruneTags();
}
window.addEventListener('popstate', () => {
  closeLayer();
  if (homing) { homing = false; replaceView(HOME, 0); }
  render();
});

// 화면 목록. draw: 그리는 함수, add: + 버튼을 눌렀을 때(없으면 버튼도 없음)
const PAGES = {
  home: { draw: home, add: () => question(false) },
  folder: { draw: folder, add: r => addIn[r.f]() },
  tag: { draw: tagView, add: () => question(false) },
  links: { draw: linksView, add: () => question(false) },
  memo: { draw: memoView }, // 달 메모의 + 버튼은 memoView가 직접 넣습니다
  backup: { draw: backupView },
  trash: { draw: trashView },
  trashed: { draw: trashedView }
};
function render(keepScroll, keepSel) {
  const r = view();
  liveQ = null;
  if (!keepSel) sel = null;
  if (current && !(r.v === 'memo' && r.id === current.id)) leave();
  const A = $('#app'), page = PAGES[r.v] || PAGES.home;
  A.replaceChildren(...page.draw(r).flat(9).filter(Boolean));
  if (page.add) A.append(addButton(() => page.add(r)));
  A.append(pickBar());
  paintSel();
  A.querySelectorAll('textarea').forEach(grow);
  if (!keepScroll) scrollTo(0, 0);
  if (r.v === 'memo' && current && isEmpty(current)) { const t = A.querySelector('textarea'); t && t.focus(); }
}
// 화면 하나 = 노란 탭(뒤로가기·제목) + 오른쪽 버튼 + 회색 창
const frame = (title, right, ...body) => [
  h('div', { class: 'bar' },
    h('div', { class: 'tab' }, view().v === 'home' ? square() : h('button', { class: 'home', onclick: back, 'aria-label': '뒤로' }, h('span', { class: 'sq' }, icon(I.back))), h('h1', {}, title)),
    h('div', { class: 'tools' }, right)),
  h('div', { class: 'win' }, body)];
const btn = (label, onclick, cls = '') => h('button', { class: ('btn ' + cls).trim(), onclick }, label);
function grow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }

// ───────── 여러 개 선택 ─────────
// 화면을 다시 그리지 않고 표시만 바꿉니다(꾹 누르는 도중 화면이 바뀌면 손을 뗄 때 오작동할 수 있어서).
const rowsOn = () => [...document.querySelectorAll('#app .row[data-id]')];
const startSel = (...ids) => { sel = new Set(ids); if (document.activeElement) document.activeElement.blur(); paintSel(); };
const endSel = () => { if (sel) { sel = null; paintSel(); } };
const pickBtn = () => btn('선택', () => startSel(), 'pickbtn');
function paintSel() {
  const rows = rowsOn(), A = $('#app');
  if (sel) { // 화면에 안 보이는 메모는 선택에서 제외
    const shown = new Set(rows.map(x => x.dataset.id));
    for (const id of sel) if (!shown.has(id)) sel.delete(id);
  }
  A.classList.toggle('picking', !!sel);
  for (const x of rows) {
    const on = !!sel && sel.has(x.dataset.id);
    x.classList.toggle('on', on);
    if (sel) x.setAttribute('aria-pressed', String(on)); else x.removeAttribute('aria-pressed');
  }
  const n = $('#pickn'); if (n) n.textContent = `${sel ? sel.size : 0}개 선택`;
  A.querySelectorAll('.pickact').forEach(b => { b.disabled = !sel || !sel.size; });
}
function holdable(el, id) {
  let t, x, y;
  const stop = () => clearTimeout(t);
  el.addEventListener('pointerdown', e => {
    held = false; stop(); if (sel || e.button) return;
    x = e.clientX; y = e.clientY; t = setTimeout(() => { held = true; startSel(id); }, 500);
  });
  el.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => el.addEventListener(n, stop));
  el.addEventListener('contextmenu', e => e.preventDefault());
}
function pickBar() {
  const inTrash = view().v === 'trash', act = (label, cls, fn) => btn(label, fn, 'pickact ' + cls);
  const picked = () => [...sel].map(id => (inTrash ? S.trash : S.memos).get(id)).filter(Boolean);
  return h('div', { class: 'pickbar' },
    h('div', { class: 'pickrow' }, h('b', { id: 'pickn', 'aria-live': 'polite' }), h('div', { class: 'sp' }),
      btn('전체 선택', () => { sel = new Set(rowsOn().map(x => x.dataset.id)); paintSel(); }), btn('취소', endSel)),
    h('div', { class: 'pickrow' }, inTrash ? [act('복원', 'ok', () => restorePicked(picked())), act('완전히 삭제', '', () => purgePicked(picked()))]
      : act('삭제', 'ok', () => trashPicked(picked()))));
}
const redrawList = () => { commitQ(); render(true); };
const TO_TRASH = '휴지통으로 옮겨져요. 휴지통에서 되돌릴 수 있어요.';
function trashPicked(ms) {
  if (S.trash.size + ms.length > TRASH_MAX) return askFull(`휴지통에 ${S.trash.size}개가 있어서 ${ms.length}개를 더 담을 수 없어요. ${TRASH_MAX}개까지만 보관할 수 있어 하나도 삭제하지 않았어요.`);
  ask({ title: `메모 ${ms.length}개를 삭제할까요?`, text: TO_TRASH, options: [{ label: '삭제', cls: 'danger', fn: async () => {
    try { await trashMemos(ms); toast(`메모 ${ms.length}개를 휴지통으로 옮겼어요.`); } catch { ignore(); }
    redrawList();
  } }] });
}
async function restorePicked(ms) {
  try {
    const kept = await untrashMemos(ms), n = ms.length - kept.length;
    redrawList();
    if (kept.length) askKept(kept, n); else toast(`메모 ${n}개를 원래 폴더로 되돌렸어요.`);
  } catch { ignore(); }
}
function purgePicked(ms) {
  ask({ title: `메모 ${ms.length}개를 완전히 삭제할까요?`, text: '되돌릴 수 없어요.', options: [{ label: '완전히 삭제', cls: 'danger', fn: async () => {
    await purge(...ms).catch(ignore); redrawList();
  } }] });
}
const askKept = (kept, n) => ask({ title: '같은 달의 메모가 이미 있어요', close: '닫기',
  text: (n ? `다른 메모 ${n}개는 되돌렸어요.\n` : '') + `${[...new Set(kept.map(monthTitle))].join(', ')} 메모는 휴지통에 그대로 두었어요.` });
const askFull = text => ask({ title: '휴지통의 용량을 확인해주세요', text, close: '닫기', options: [{ label: '휴지통 열기', cls: 'main', fn: () => go({ v: 'trash' }) }] });

// ───────── 메인과 폴더 ─────────
// 태그 찾기: 평소엔 최근 5개, 검색하면 전체에서. items: [{ text, label, on, fn }] (최근순)
function tagFinder(items, autos) {
  const box = h('div', { class: 'chips' });
  const inp = searchInput('태그 검색', '', () => draw());
  const chip = (x, auto) => h('button', { class: 'chip' + (auto ? ' auto' : '') + (x.on ? ' on' : ''), 'aria-pressed': x.on == null ? null : String(x.on), onclick: x.fn }, x.label);
  function draw() {
    const q = norm(inp.value), hit = x => norm(x.text).includes(q);
    const shown = q ? items.filter(hit) : [...items.filter(x => x.on), ...items.filter(x => !x.on)].slice(0, RECENT);
    const extra = q ? autos.filter(hit) : autos;
    box.replaceChildren(...shown.map(x => chip(x)), ...extra.map(x => chip(x, true)),
      ...(q && !shown.length && !extra.length ? [h('p', { class: 'note' }, '찾는 태그가 없어요.')] : []));
  }
  draw();
  return items.length || autos.length ? [items.length > 0 && inp, box] : null;
}

// 메모 검색: 본문과 Scratching 항목에서 찾습니다. draw(q)는 결과를 그리는 함수
function memoSearch(q, draw) {
  const inp = searchInput('메모 검색', q || '', () => { endSel(); liveQ = inp.value; draw(plain(inp.value)); });
  draw(plain(inp.value));
  return inp;
}
const noHit = () => h('p', { class: 'empty' }, '찾는 메모가 없어요.');

function home({ q }) {
  const all = sorted(() => true), names = new Map();
  for (const t of byRecent([...S.tags.values()])) names.set(t.name, (names.get(t.name) || 0) + all.filter(m => m.tags.includes(t.id)).length);
  for (const [n, c] of names) if (!c) names.delete(n);
  const none = all.filter(isUntagged).length, urls = all.flatMap(linksOf).length;
  const found = h('div'), rest = h('div', { class: 'stack' },
    h('div', { class: 'stack' }, Object.keys(FOLDERS).map(f => h('button', { class: 'folder b-' + f, onclick: () => go({ v: 'folder', f }) },
      folderIcon(f), h('b', {}, FOLDERS[f]), h('span', {}, String(sorted(m => folderOf(m.kind) === f).length))))),
    h('h2', {}, '전체 폴더 태그'),
    tagFinder([...names].map(([n, c]) => ({ text: n, label: `#${n} ${c}`, fn: () => go({ v: 'tag', name: n }) })), [
      none && { text: NO_TAG, label: `${NO_TAG} ${none}`, fn: () => go({ v: 'tag', none: true }) },
      urls && { text: URL_TAG, label: `${URL_TAG} ${urls}`, fn: () => go({ v: 'links' }) }].filter(Boolean))
      || h('p', { class: 'note' }, '메모에 태그를 달면 여기서 한꺼번에 모아볼 수 있어요.'));
  const search = memoSearch(q, s => {
    rest.hidden = !!s;
    const hits = s ? all.filter(m => hasText(m, s)) : [];
    found.replaceChildren(...(s ? [hits.length ? listOf(hits) : noHit()] : []));
  });
  return frame('Which Memo', [btn('휴지통', () => go({ v: 'trash' })), btn('백업', () => go({ v: 'backup' }))], search, found, rest);
}
function memoRow(m, open = () => go({ v: 'memo', id: m.id }), when = stamp(m.updated)) {
  const names = [...namesOf(m), ...autoTags(m)].join(' ');
  const first = m.kind === 'spend' ? monthTitle(m)
    : m.kind === 'scratch' ? (m.items.find(i => i.text.trim()) || { text: '(링크만 있는 메모)' }).text
    : m.body.trim().split('\n')[0] || '(사진만 있는 메모)';
  const lines = m.kind === 'spend' && !m.deleted ? [`합계 ${signed(sumOf(m))}`] : [when, KINDS[m.kind] + (names && ' · ' + names)];
  const row = h('button', { class: 'row', 'data-id': m.id, onclick: () => {
    if (held) { held = false; return; } // 꾹 눌러 선택을 시작한 손을 뗄 때
    if (!sel) return open();
    sel.has(m.id) ? sel.delete(m.id) : sel.add(m.id); paintSel();
  } }, checkBox(),
    h('div', { class: 'tx' }, h('b', {}, first), lines.map(l => h('small', {}, l))),
    m.photos && m.photos[0] && photoEl(m.photos[0]));
  holdable(row, m.id);
  return row;
}
const listOf = ms => ms.length ? h('div', { class: 'list' }, ms.map(m => memoRow(m))) : h('p', { class: 'empty' }, '아직 메모가 없어요. 오른쪽 아래 + 버튼으로 적어보세요.');

function folder({ f, sub, tag, years, q }) {
  const tools = sorted(m => folderOf(m.kind) === f).length > 0 && pickBtn();
  if (f === 'spend') return frame(FOLDERS.spend, tools, yearList(years || {}));
  const kinds = f === 'inout' ? (sub ? [sub] : ['input', 'output']) : [f];
  const tags = byRecent(kinds.flatMap(tagsOf));
  if (tag !== 'none' && !tags.some(t => t.id === tag)) tag = null;
  const all = sorted(m => kinds.includes(m.kind));
  const pick = id => () => setView({ tag: tag === id ? null : id });
  const urls = all.flatMap(linksOf).length;
  const ms = all.filter(m => !tag || (tag === 'none' ? isUntagged(m) : m.tags.includes(tag))), box = h('div', {});
  const search = memoSearch(q, s => { const hits = s ? ms.filter(m => hasText(m, s)) : ms; box.replaceChildren(s && !hits.length ? noHit() : listOf(hits)); });
  return frame(FOLDERS[f], tools,
    f === 'inout' && h('div', { class: 'seg' }, [[null, '전체'], ['input', 'Input'], ['output', 'Output']].map(([k, n]) =>
      h('button', { class: (sub || null) === k && 'on', 'aria-pressed': String((sub || null) === k), onclick: () => setView({ sub: k, tag: null }) }, n))),
    tagFinder(tags.map(t => ({ text: t.name, label: '#' + t.name + (f === 'inout' && !sub ? ` · ${KINDS[t.kind]}` : ''), on: tag === t.id, fn: pick(t.id) })), [
      (tag === 'none' || all.some(isUntagged)) && { text: NO_TAG, label: NO_TAG, on: tag === 'none', fn: pick('none') },
      urls && { text: URL_TAG, label: `${URL_TAG} ${urls}`, fn: () => go({ v: 'links' }) }].filter(Boolean)),
    (ms.length > 0 || q) && search, box);
}
// Spending log: 연도별로 묶어 펼치고 접기. 처음엔 올해(없으면 가장 최근 연도)만 펼칩니다.
function yearList(open) {
  const ms = sorted(m => m.kind === 'spend'), ys = [...new Set(ms.map(m => m.year))];
  if (!ms.length) return listOf(ms);
  const first = ys.includes(new Date().getFullYear()) ? new Date().getFullYear() : ys[0];
  return ys.map(y => {
    const on = open[y] ?? y === first, g = ms.filter(m => m.year === y);
    return h('section', { class: 'year' },
      h('button', { class: 'yhead', 'aria-expanded': String(on), onclick: () => setView({ years: { ...open, [y]: !on } }, true) }, icon(on ? I.down : I.right), `${y}년`, h('span', {}, String(g.length))),
      on && listOf(g));
  });
}
const homeBtn = () => btn('홈으로', goHome);
function tagView({ name, none }) {
  const ids = [...S.tags.values()].filter(t => t.name === name).map(t => t.id);
  const ms = sorted(m => none ? isUntagged(m) : m.tags.some(t => ids.includes(t)));
  const groups = Object.keys(FOLDERS).map(f => [f, ms.filter(m => folderOf(m.kind) === f)]).filter(g => g[1].length);
  return frame(none ? NO_TAG : '#' + name, homeBtn(), groups.length ? groups.map(([f, g]) => [h('h2', {}, FOLDERS[f]), listOf(g)])
    : h('p', { class: 'empty' }, '여기에 해당하는 메모가 없어요.'));
}
function linksView() {
  const ls = sorted(() => true).flatMap(linksOf);
  return frame(URL_TAG, homeBtn(), ls.length ? h('div', { class: 'list' }, ls.map(l => h('div', { class: 'linkrow' }, linkEl(l),
    h('button', { onclick: () => go({ v: 'memo', id: l.memo.id }) }, (l.item.text.trim() || '적어둔 메모') + ' 열기'))))
    : h('p', { class: 'empty' }, '아직 걸어둔 링크가 없어요.'));
}
const linkEl = l => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => { leftByApp = Date.now(); } }, l.name || l.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''));

// ───────── 메모 화면 ─────────
function askDelete(m) {
  const gone = job => { current = null; job.catch(ignore); back(); };
  if (isEmpty(m)) { closeLayer(); removed.add(m); return gone(purge(m)); } // 아직 아무것도 안 쓴 메모
  if (S.trash.size >= TRASH_MAX) return askFull(`휴지통에는 메모를 ${TRASH_MAX}개까지 보관할 수 있어요. 이 메모는 삭제되지 않았어요.`);
  ask({ title: '이 메모를 삭제할까요?', text: TO_TRASH, options: [{ label: '삭제', cls: 'danger', fn: () => gone(trashMemos([m])) }] });
}
// 달 메모의 합계·기록. edit이 있으면 기록을 눌러 고칠 수 있습니다.
function monthBody(m, edit) {
  return [h('div', { class: 'well total' }, h('span', { class: 'note' }, '합계'), h('b', {}, signed(sumOf(m)))),
    m.entries.length > 0 && h('div', { class: 'list' }, m.entries.map(e => {
      const [when, type, rest] = entryParts(e);
      return h(edit ? 'button' : 'div', { class: 'entry', onclick: edit && (() => edit(e)) }, when, h('span', { class: e.type }, type), rest);
    }))];
}
function memoView({ id }) {
  const m = S.memos.get(id);
  if (!m) return frame('메모', null, h('p', { class: 'empty' }, '삭제되었거나 비어 있던 메모예요.'));
  current = m;
  const menu = h('button', { class: 'btn ico', 'aria-label': '메모 메뉴', onclick: () => ask({ title: m.kind === 'spend' ? monthTitle(m) : '이 메모', close: '닫기', options: [
    { label: '내보내기', cls: 'small', keep: true, fn: () => isEmpty(m) ? (closeLayer(), toast('아직 내용이 없어요.')) : askFormat([m]) },
    { label: '메모 삭제', cls: 'small danger', keep: true, fn: () => askDelete(m) }] }) }, icon(I.dots));
  if (m.kind === 'spend') return [frame(monthTitle(m), menu, monthBody(m, e => editEntry(m, e)),
    !m.entries.length && h('p', { class: 'empty' }, '아직 기록이 없어요. 지출이나 수입을 적으면 여기에 쌓여요.')),
    addButton(addIn.spend)];

  const tagRow = h('div', { class: 'chips' });
  const drawTags = () => tagRow.replaceChildren(
    ...m.tags.map(t => S.tags.get(t)).filter(Boolean).map(t => h('button', { class: 'chip', onclick: () => go({ v: 'tag', name: t.name }) }, '#' + t.name)),
    ...autoTags(m).map(n => h('button', { class: 'chip auto', onclick: () => go(n === URL_TAG ? { v: 'links' } : { v: 'tag', none: true }) }, n)));
  drawTags();
  const tagBtn = btn('태그', () => tagSheet(m, drawTags));
  const head = h('div', { class: 'head' }, tagRow, h('p', { class: 'meta' }, stamp(m.created)));
  if (m.kind === 'scratch') return frame(KINDS.scratch, [tagBtn, menu], head, scratchBody(m, drawTags));

  const grid = h('div', { class: 'photos' });
  const drawPhotos = () => {
    grid.hidden = !m.photos.length;
    grid.replaceChildren(...m.photos.map(p => photoButton(p, () => viewer(m, p, drawPhotos))));
    if (grid.previousElementSibling) grow(grid.previousElementSibling); // 사진이 생기면 글 칸의 높이가 달라집니다
  };
  drawPhotos();
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const fs = [...file.files]; file.value = '';
    for (const f of fs) {
      try {
        const p = await storePhoto(f);
        if (removed.has(m)) { del('photos', p).catch(ignore); break; } // 처리하는 사이 메모를 삭제했으면 사진도 넣지 않음
        m.photos.push(p); S.memos.set(m.id, m); touch(m); drawPhotos();
      }
      catch (e) { if (e.message === 'image') toast('이 사진은 읽을 수 없었어요.'); }
    }
    flush();
  } });
  const ta = h('textarea', { class: 'paper', value: m.body, 'aria-label': '메모 내용', placeholder: m.kind === 'input' ? '무엇을 보고, 듣고, 읽었나요?' : '오늘 무엇을 했나요?',
    oninput: () => { m.body = ta.value; grow(ta); touch(m); } });
  return frame(KINDS[m.kind], [btn('사진', () => file.click()), tagBtn, menu], head, h('div', { class: 'well sheet', onclick: e => { if (e.target === e.currentTarget) ta.focus(); } }, ta, grid), file);
}
const photoButton = (id, onclick) => h('button', { 'aria-label': '사진 크게 보기', onclick }, photoEl(id));
function viewer(m, p, redraw) { // redraw가 없으면 보기 전용(휴지통)
  const L = $('#layer'); L.className = '';
  L.replaceChildren(h('div', { class: 'dlg viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '사진' },
    h('div', { class: 'tab' }, square(), '사진'),
    h('div', { class: 'win' }, photoEl(p),
      h('div', { class: 'foot' }, redraw && btn('사진 삭제', () => ask({ title: '이 사진을 뺄까요?', text: '되돌릴 수 없어요.', options: [{ label: '사진 삭제', cls: 'danger', fn: () => {
        m.photos = m.photos.filter(x => x !== p); touch(m); flush().then(() => del('photos', p)); redraw();
      } }] })), btn('닫기', closeLayer, 'ok')))));
}
function editEntry(m, e) {
  ask({ title: e.type === 'in' ? '수입 수정' : '지출 수정', submitLabel: '저장', tab: e.type === 'in' ? '수입' : '지출',
    fields: [{ label: '금액', num: true, value: e.amount.toLocaleString('ko-KR') }, { label: '메모', value: e.note }],
    submit: (amount, note) => {
      if (!amount) return toast('금액을 숫자로 입력해주세요.');
      e.amount = amount; e.note = note; touch(m); flush(); closeLayer(); render(true);
    },
    options: [{ label: '이 기록 삭제', cls: 'small danger', keep: true, fn: () => ask({ title: '이 기록을 삭제할까요?', text: entryParts(e).join(''), options: [
      { label: '삭제', cls: 'danger', fn: () => { m.entries = m.entries.filter(x => x !== e); touch(m); flush(); render(true); } }] }) }] });
}

// ───────── 태그 선택창 ─────────
// 태그 선택·검색·생성 (종류별로 분리)
function tagSheet(m, redraw) {
  const kind = m.kind, again = () => tagSheet(m, redraw);
  const order = tagsOf(kind); // 고르는 동안 순서가 바뀌지 않도록 열 때 한 번만 정렬
  const box = h('div', { class: 'stack' }), inp = h('input', { type: 'text', placeholder: '태그 검색 또는 새로 만들기', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'done', 'aria-label': '태그 검색 또는 새로 만들기', oninput: () => draw() });
  const clean = s => s.replace(/^[\s#]+/, '').trim();
  const hidden = name => [...S.tags.values()].find(x => x.kind === kind && x.name === name && !order.includes(x)); // 휴지통 메모에만 남은 태그
  const attach = t => { S.tags.set(t.id, t); if (!m.tags.includes(t.id)) m.tags.push(t.id); t.used = Date.now(); put('tags', t).catch(ignore); touch(m); };
  const create = () => {
    const name = clean(inp.value); if (!name) return;
    let t = order.find(x => x.name === name) || hidden(name);
    if (!t) {
      if (reserved(name)) return toast('자동으로 붙는 태그라 직접 만들 수 없어요.');
      t = { id: uid(), kind, name }; S.tags.set(t.id, t);
    }
    if (!order.includes(t)) order.unshift(t);
    attach(t); inp.value = ''; draw(); redraw();
  };
  inp.addEventListener('keydown', onEnter(create));
  const removeTag = t => {
    S.tags.delete(t.id); del('tags', t.id).catch(ignore);
    const strip = x => { x.tags = x.tags.filter(i => i !== t.id); };
    for (const x of S.memos.values()) if (x.tags.includes(t.id)) { strip(x); dirty.set(x.id, x); }
    for (const x of S.trash.values()) if (x.tags.includes(t.id)) { strip(x); put('memos', x).catch(ignore); }
    flush(); redraw(); again();
  };
  const edit = t => ask({ title: '태그 수정', close: '뒤로', onClose: again, submitLabel: '이름 저장', fields: [{ value: t.name }],
    submit: v => {
      v = clean(v); if (!v) return;
      if (v !== t.name && reserved(v)) return toast('자동으로 붙는 태그라 쓸 수 없는 이름이에요.');
      if (order.some(x => x !== t && x.name === v)) return toast('같은 이름의 태그가 이미 있어요.');
      if (hidden(v)) return toast('휴지통에 있는 메모가 쓰고 있는 이름이에요.');
      t.name = v; put('tags', t).catch(ignore); redraw(); again();
    },
    options: [{ label: '태그 삭제', cls: 'small danger', keep: true, fn: () => ask({ title: '이 태그가 적용된 메모상에서 지워집니다, 괜찮으십니까?', text: `#${t.name}`, tab: '태그 삭제', close: '아니요', onClose: again,
      options: [{ label: '예', cls: 'danger', keep: true, fn: () => removeTag(t) }] }) }] });
  const draw = () => {
    const q = norm(inp.value), on = t => m.tags.includes(t.id);
    const shown = order.filter((t, i) => q ? norm(t.name).includes(q) : i < RECENT || on(t));
    box.replaceChildren(...shown.map(t => h('div', { class: 'tagline' },
      h('button', { class: 'opt small tagopt' + (on(t) ? ' on' : ''), 'aria-pressed': String(on(t)), onclick: () => {
        if (on(t)) { m.tags = m.tags.filter(x => x !== t.id); touch(m); } else attach(t);
        draw(); redraw();
      } }, '#' + t.name),
      h('button', { class: 'more', 'aria-label': t.name + ' 태그 수정', onclick: () => edit(t) }, icon(I.dots)))));
  };
  draw();
  ask({ title: `${KINDS[kind]} 태그`, tab: '태그', close: '닫기', extra: [h('label', { class: 'field' }, inp), btn('태그 추가', create, 'ok'), box] });
}

// ───────── Scratching ─────────
// 항목과 가지
function scratchBody(m, redrawTags) {
  const wrap = h('div', { class: 'stack' });
  const kidsOf = id => m.items.filter(i => i.parent === id);
  const find = id => m.items.find(i => i.id === id);
  const subtree = it => [it, ...kidsOf(it.id).flatMap(subtree)];
  const focus = id => { const t = wrap.querySelector(`textarea[data-id="${id}"]`); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } };
  const update = fid => { touch(m); draw(); redrawTags(); if (fid) focus(fid); };
  const addAfter = (it, text) => { const n = newItem(it.parent); n.text = text; m.items.splice(m.items.indexOf(it) + 1, 0, n); return n; };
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
          ? h('button', { class: 'mark box' + (it.done ? ' done' : ''), role: 'checkbox', 'aria-checked': String(it.done), 'aria-label': '완료', onclick: () => { it.done = !it.done; update(); } }, checkBox())
          : h('span', { class: 'mark' }, icon(I.right)),
        h('div', { class: 'body' }, ta, it.links.map(linkEl)),
        h('button', { class: 'more', 'aria-label': '항목 메뉴', onclick: () => itemMenu(it) }, icon(I.dots))),
      kids.length > 0 && h('div', { class: 'kids' }, kids.map(row)));
  }
  function draw() {
    const later = m.items.filter(i => i.state === 'later');
    wrap.replaceChildren(
      h('div', { class: 'well' }, kidsOf(null).filter(i => i.state !== 'later').map(row),
        btn('+ 항목 추가', () => { const n = newItem(null); m.items.push(n); update(n.id); }, 'addrow')),
      ...(later.length ? [h('section', { class: 'laterbox' }, h('h2', {}, '나중으로 보관'), h('div', { class: 'well' }, later.map(i => [
        i.parent && find(i.parent) && h('p', { class: 'from' }, (find(i.parent).text.trim() || '항목') + '의 가지'), row(i)])))] : []));
    wrap.querySelectorAll('textarea').forEach(grow);
  }
  draw();
  return wrap;
}

// ───────── 휴지통 화면 ─────────
const deletedAt = m => stamp(m.deleted) + ' 삭제';
function trashView() {
  const ms = [...S.trash.values()].sort((a, b) => b.deleted - a.deleted);
  const empty = btn('비우기', () => ask({ title: '휴지통을 비울까요?', text: `메모 ${ms.length}개가 완전히 삭제되고 되돌릴 수 없어요.`, options: [
    { label: '비우기', cls: 'danger', fn: async () => { await purge(...ms).catch(ignore); render(); } }] }), 'pickbtn');
  return frame('휴지통', ms.length > 0 && [pickBtn(), empty], h('p', { class: 'note' }, `${ms.length} / ${TRASH_MAX}개`),
    ms.length ? h('div', { class: 'list' }, ms.map(m => memoRow(m, () => go({ v: 'trashed', id: m.id }), deletedAt(m)))) : h('p', { class: 'empty' }, '휴지통이 비어 있어요.'));
}
function trashedView({ id }) { // 보기 전용
  const m = S.trash.get(id);
  if (!m) return frame('휴지통', null, h('p', { class: 'empty' }, '휴지통에 없는 메모예요.'));
  const body = m.kind === 'spend' ? monthBody(m)
    : h('div', { class: 'well sheet trashed-sheet' }, m.kind === 'scratch' ? trashedItems(m) : [h('div', { class: 'read' }, m.body), m.photos.length > 0 && h('div', { class: 'photos' }, m.photos.map(p => photoButton(p, () => viewer(m, p))))]);
  return frame(m.kind === 'spend' ? monthTitle(m) : KINDS[m.kind], null, h('p', { class: 'meta' }, deletedAt(m)),
    m.kind !== 'spend' && h('div', { class: 'chips' }, namesOf(m).map(n => h('span', { class: 'chip' }, n)), autoTags(m).map(n => h('span', { class: 'chip auto' }, n))),
    body,
    btn('원래 폴더로 되돌리기', async () => {
      try { const kept = await untrashMemos([m]); if (kept.length) return askKept(kept); back(); toast(`${FOLDERS[folderOf(m.kind)]} 폴더로 되돌렸어요.`); } catch { ignore(); }
    }, 'ok'),
    btn('완전히 삭제', () => ask({ title: '완전히 삭제할까요?', text: '되돌릴 수 없어요.', options: [
      { label: '완전히 삭제', cls: 'danger', fn: () => { purge(m).catch(ignore); back(); } }] })));
}
function trashedItems(m) {
  const out = [];
  walk(m, (i, d) => out.push(h('div', { class: 'read ' + i.state, 'data-d': Math.min(d, 6) }, MARK(i) + i.text, i.links.map(l => [' ', linkEl(l)]))));
  return h('div', {}, out);
}

// ───────── 내보내기 ─────────
function backupView() {
  const all = sorted(() => true);
  const pick = (label, ms) => h('button', { class: 'row', onclick: () => ms.length ? askFormat(ms) : toast('내보낼 메모가 없어요.') },
    h('div', { class: 'tx' }, h('b', {}, label), h('small', {}, `메모 ${ms.length}개`)));
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => { const f = file.files[0]; file.value = ''; if (f) restore(f); } });
  return frame('백업', null,
    h('h2', {}, '내보내기'),
    h('div', { class: 'list' }, pick('전체', all), Object.keys(FOLDERS).map(f => pick(FOLDERS[f], all.filter(m => folderOf(m.kind) === f)))),
    h('h2', {}, '복원'),
    h('p', { class: 'note' }, '홈 화면에서 이 앱을 지우면 메모도 함께 지워져요. 복원용 파일을 따로 보관해두면 다시 설치하거나 폰을 바꿔도 사진, 태그, 휴지통까지 되살릴 수 있어요.'),
    h('div', { class: 'list' },
      h('button', { class: 'row', onclick: () => all.length || S.trash.size ? make('복원용 파일', () => jsonFile()) : toast('내보낼 메모가 없어요.') }, h('div', { class: 'tx' }, h('b', {}, '복원용 파일 만들기'))),
      h('button', { class: 'row', onclick: () => file.click() }, h('div', { class: 'tx' }, h('b', {}, '복원용 파일 불러오기')))), file);
}
function askFormat(ms) {
  ms = ms.slice().sort((a, b) => Object.keys(KINDS).indexOf(a.kind) - Object.keys(KINDS).indexOf(b.kind) || a.created - b.created);
  const base = `WhichMemo_${ymd()}`, allText = () => ms.map(memoText).join('\n\n――――――――\n\n');
  ask({ title: '어떤 형식으로 내보낼까요?', close: '닫기', options: [
    { label: '아이폰 메모 앱', cls: 'small', keep: true, fn: () => {
      if (!navigator.share) return ask({ title: '이 기기에서는 공유 창을 열 수 없어요', text: '아이폰에서 열거나 텍스트 파일로 저장해주세요.', close: '닫기' });
      closeLayer(); leftByApp = Date.now();
      navigator.share({ text: allText() }).catch(e => { if (e.name !== 'AbortError') toast('공유 창을 열지 못했어요.'); });
    } },
    { label: '텍스트 파일', cls: 'small', keep: true, fn: () => make('텍스트 파일', async () => new File(['\ufeff' + allText() + '\n'], base + '.txt', { type: 'text/plain' })) },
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
const tagText = m => [...namesOf(m), ...autoTags(m)].join('  ');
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

// ───────── PDF ─────────
// 화면 글꼴로 A4에 그린 뒤 묶습니다. 외부 라이브러리·글꼴을 받지 않습니다.
async function pdf(ms) {
  const W = 1240, H = 1754, M = 110, K = 595.28 / W;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), pages = []; let y, links;
  const newPage = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); y = M; links = []; };
  const endPage = async () => { const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); pages.push({ jpg: new Uint8Array(await b.arrayBuffer()), links }); };
  const need = async n => { if (y + n > H - M && y > M) { await endPage(); newPage(); } };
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
  newPage();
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
  await endPage();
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

// ───────── 복원용 파일 ─────────
function b64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return btoa(s);
}
const unb64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0)).buffer;
async function jsonFile() {
  const ms = [...sorted(() => true), ...S.trash.values()], parts = [`{"app":"which-memo","v":2,"tags":${JSON.stringify([...S.tags.values()])},"memos":${JSON.stringify(ms)},"photos":[`];
  let first = true;
  for (const m of ms) for (const id of m.photos || []) {
    const p = await getPhoto(id); if (!p) continue;
    parts.push((first ? '' : ',') + JSON.stringify({ id: p.id, type: p.type, data: b64(p.data) })); first = false;
  }
  parts.push(']}');
  return new File(parts, `WhichMemo_복원용_${ymd()}.json`, { type: 'application/json' });
}
function checkBackup(d) { // 이 앱의 파일이 아니거나 모양이 다르면 오류를 냅니다
  if (d.app !== 'which-memo' || !Array.isArray(d.memos) || !Array.isArray(d.tags) || !Array.isArray(d.photos)) throw new Error('backup');
  for (const m of d.memos) {
    const ok = m.kind === 'spend' ? Array.isArray(m.entries) : m.kind === 'scratch' ? Array.isArray(m.items) : typeof m.body === 'string' && Array.isArray(m.photos);
    if (!KINDS[m.kind] || typeof m.id !== 'string' || !Array.isArray(m.tags) || !ok) throw new Error('backup');
    if (m.items) m.items.forEach(i => { i.links = i.links.filter(l => safeUrl(l.url)); });
  }
  return d;
}
async function restore(file) {
  let d;
  try { d = checkBackup(JSON.parse(await file.text())); }
  catch { return ask({ title: '복원용 파일이 아니에요', text: '이 앱에서 만든 .json 파일을 골라주세요.', close: '닫기' }); }
  const nTrash = d.memos.filter(m => m.deleted).length;
  ask({ title: `메모 ${d.memos.length - nTrash}개를 불러올까요?`,
    text: (nTrash ? `휴지통에 있던 메모 ${nTrash}개도 휴지통으로 함께 불러와요.\n` : '') + '지금 있는 메모는 지워지지 않고 합쳐져요. 같은 메모가 있으면 더 최근에 고친 쪽이 남아요.',
    options: [{ label: '불러오기', cls: 'main', keep: true, fn: async () => {
      ask({ title: '불러오는 중', close: null });
      try { await mergeBackup(d); closeLayer(); render(); toast('불러왔어요.'); }
      catch (e) { console.error(e); ask({ title: '불러오지 못했어요', text: '지금 있던 메모는 그대로예요.', close: '닫기' }); }
    } }] });
}
async function mergeBackup(d) {
  // 태그: 종류와 이름이 같으면 이 기기의 태그를 씁니다. tagId: 파일의 태그 id → 이 기기의 태그 id
  const tagId = new Map(), newTags = [];
  for (const t of d.tags) {
    const same = [...S.tags.values()].find(x => x.kind === t.kind && x.name === t.name);
    if (same) { tagId.set(t.id, same.id); continue; }
    const n = { id: S.tags.has(t.id) ? uid() : t.id, kind: t.kind, name: String(t.name) };
    if (t.used > 0) n.used = +t.used;
    tagId.set(t.id, n.id); newTags.push(n);
  }
  // 메모
  const keep = [];
  for (const m of d.memos) {
    m.tags = [...new Set(m.tags.map(t => tagId.get(t)).filter(Boolean))];
    const old = S.memos.get(m.id), binned = S.trash.get(m.id);
    if (m.deleted) { // 휴지통 메모는 이 기기에 없을 때만 추가
      if (!old && !binned) keep.push(m);
    } else if (old && m.kind === 'spend') { // 같은 달은 기록을 합칩니다
      const [a, b] = old.updated >= m.updated ? [old, m] : [m, old];
      m.entries = mergeEntries(a.entries, b.entries); m.updated = a.updated;
      keep.push(m);
    } else if (old) { // 같은 메모는 더 최근에 고친 쪽
      if (m.updated > old.updated) keep.push(m);
    } else if (binned && binned.updated > m.updated) { // 휴지통에 더 최근 내용이 있으면 그 내용으로 되살립니다
      const { deleted, ...rest } = binned; keep.push(rest);
    } else keep.push(m);
  }
  // 사진: 남길 메모에 쓰인 것만
  const want = new Set(keep.flatMap(m => m.photos || []));
  const newPhotos = d.photos.filter(p => want.has(p.id)).map(p => ({ id: p.id, type: String(p.type), data: unb64(p.data) }));
  // 한 번에 저장(중간에 실패하면 아무것도 바뀌지 않음)한 뒤 화면 상태에 반영
  await tx(['memos', 'tags', 'photos'], 'readwrite', (memos, tags, photos) => {
    keep.forEach(m => memos.put(m)); newTags.forEach(t => tags.put(t)); newPhotos.forEach(p => photos.put(p));
  });
  newTags.forEach(t => S.tags.set(t.id, t));
  for (const m of keep) {
    if (m.deleted) { S.trash.set(m.id, m); continue; }
    S.trash.delete(m.id); dirty.delete(m.id); S.memos.set(m.id, m);
  }
  pruneTags();
}
function mergeEntries(a, b) { const ids = new Set(a.map(e => e.id)); return [...a, ...b.filter(e => !ids.has(e.id))].sort((p, q) => p.at - q.at); }

// ───────── 시작 ─────────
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
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(ignore);
  try {
    db = await openDB();
    db.onversionchange = () => db.close();
    (await tx('memos', 'readonly', o => o.getAll())).forEach(m => (m.deleted ? S.trash : S.memos).set(m.id, m));
    (await tx('tags', 'readonly', o => o.getAll())).forEach(t => S.tags.set(t.id, t));
  } catch (e) {
    console.error(e);
    return ask({ title: '저장 공간을 열 수 없어요', text: '개인정보 보호 브라우징이 아닌지 확인하고 앱을 다시 열어주세요.', close: null, launch: true });
  }
  const fonts = ['400', '700'].map(w => document.fonts.load(`${w} 16px Galmuri11`, '가A'));
  await Promise.race([Promise.allSettled(fonts), new Promise(ok => setTimeout(ok, 1500))]); // 글꼴이 있어야 글 칸 높이를 바르게 잽니다
  pruneTags();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(ignore);
  replaceView(HOME, 0);
  render();
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (installed) question(true);
  else ask({ title: '홈 화면에 추가해주세요', launch: true, close: '브라우저에서 미리 써보기', onClose: () => question(true),
    text: 'Safari의 공유 버튼을 누르고 "홈 화면에 추가"를 고르면 앱으로 설치돼요.\n\n여기서 쓴 메모는 설치한 앱으로 옮겨지지 않으니, 실제 메모는 설치한 뒤에 시작해주세요.' });
})();
