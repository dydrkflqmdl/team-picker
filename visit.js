// 사전 답사 화면(visit.html). 12/8 오크밸리 현장 답사 때 담당자 여럿이 휴대폰으로 같은 체크리스트를 체크하고 항목을 더한다.
//  - 입구: 관리자 비밀번호를 넣어야 열린다(발표용 점수판 score.js 와 같은 방식, 기억 키만 따로 visit-gate). 비밀번호를 넣기 전에는 체크리스트가 문서에 없다(<template id="appTpl"> 에 있다가 통과한 뒤에 만들어짐).
//  - 데이터: DB 함수 visit_list · visit_add · visit_update · visit_hide · visit_title_set · visit_uncheck_all (모두 첫 인자 p_code = 관리자 비밀번호)
//  - 화면이 보이는 동안 20초마다 스스로 다시 읽는다(잠그면 멈춤).
//  - 사용자가 적은 글은 textContent·value 로만 화면에 넣는다(innerHTML 에는 고정된 틀만).
//  - 이 화면의 자료는 워크숍 참가 데이터가 아니라서 관리자 페이지의 초기화·한눈에 보기·엑셀과 무관하다(체크 모두 해제만 이 화면에 있음).
//  - 시험용 관측: window.__visit(gate · state · load · tick), window.VisitProgress(진행률 계산).

// ── 진행률 계산(순수 함수: 화면·DB 와 무관하게 시험이 부를 수 있음) ──
const VisitProgress = (() => {
  const isDone = (it) => !!it && (it.done === true || it.done === 'true' || it.done === 't' || it.done === 1);
  const isItem = (it) => !!it && typeof it === 'object' && !Array.isArray(it);
  // 퍼센트: 반올림하되, 다 끝난 때만 100·하나라도 체크했으면 최소 1·덜 끝났으면 최대 99(999/1000 이 100%, 1/300 이 0% 로 보이지 않게). 항목이 0개여도 0 으로 나누지 않음
  function pct(done, total) {
    if (!(total > 0) || !(done > 0)) return 0;
    if (done >= total) return 100;
    return Math.min(99, Math.max(1, Math.round(done * 100 / total)));
  }
  // 전체 진행률 { done, total, pct } (null·객체가 아닌 항목은 세지 않음 — groupByZone 과 같은 기준)
  function calc(items) {
    const list = (Array.isArray(items) ? items : []).filter(isItem);
    const done = list.filter(isDone).length;
    return { done, total: list.length, pct: pct(done, list.length) };
  }
  // "N / M 완료 (xx%)"
  const text = (p) => `${p.done} / ${p.total} 완료 (${p.pct}%)`;
  // 구역별로 묶기: 구역 순서 = 그 구역의 첫 항목 sort_no 순(시트 순서), 구역 안은 sort_no 순. 구역마다 { zone, items, done, total, pct }
  function groupByZone(items) {
    const key = (it) => { const n = Number(it && it.sort_no); return it && it.sort_no != null && Number.isFinite(n) ? n : Infinity; };
    const sorted = (Array.isArray(items) ? items : []).map((it, i) => ({ it, i })).filter((x) => isItem(x.it))
      .sort((a, b) => (key(a.it) === key(b.it) ? 0 : key(a.it) < key(b.it) ? -1 : 1) || a.i - b.i).map((x) => x.it);
    const zones = new Map();
    for (const it of sorted) {
      const z = String(it.zone == null ? '' : it.zone).trim();
      if (!zones.has(z)) zones.set(z, []);
      zones.get(z).push(it);
    }
    return [...zones].map(([zone, list]) => ({ zone, items: list, ...calc(list) }));
  }
  return { isDone, pct, calc, text, groupByZone };
})();
window.VisitProgress = VisitProgress;

(() => {
  // common.js 를 못 받았으면(통신 불안정·차단) 안내는 common.js 가 띄우고 여기서 멈춘다
  if (typeof rpc !== 'function') return;

  // ── 입구(담당자 확인) ─────────────────────────────────
  // 관리자 비밀번호를 넣어야 화면이 열린다. 맞는지는 서버가 판단한다: check_admin 은 브라우저에서 직접 부를 수 없어
  // 그것을 거치는 관리자 읽기 함수 board_state 로 확인한다(관리자 페이지·뽑기 화면·점수판과 같은 방법).
  // 기억: 이 탭의 sessionStorage(GATE_KEY)에만 — 같은 탭에서 새로 고치면 다시 묻지 않고(대신 서버에 다시 확인), 탭을 닫으면 사라진다.
  //   localStorage·쿠키에는 적지 않고, 관리자 페이지가 localStorage 에 저장한 비밀번호도 읽지 않는다(새 탭은 직접 넣음).
  // 다시 확인할 때 서버가 비밀번호를 거절하면 기억을 지우고 입구에 남고, 통신이 안 되면(틀린 것과 구분) 기억은 둔 채 '다시 연결'을 보인다.
  const GATE_KEY = 'visit-gate';
  const GATE_NOTE_KEY = 'visit-gate-note'; // 잠근 뒤 다시 열린 입구에 보일 안내('lock' | 'auth'). 비밀번호 아님, 한 번 읽고 지움
  const sess = {
    get() { try { return sessionStorage.getItem(GATE_KEY) || null; } catch { return null; } },
    set(v) { try { sessionStorage.setItem(GATE_KEY, v); } catch {} },
    clear() { try { sessionStorage.removeItem(GATE_KEY); } catch {} },
  };
  const gate = { state: 'idle', busy: false, retry: null, retryAuto: false, checks: 0 };
  let app = null; // 입구를 통과하면 startApp 이 돌려준 화면 도구({ state, load, tick })
  let locking = false;
  let stopApp = () => {}; // startApp 이 정해 두는 '주기적 읽기 멈추기'
  // state: idle · checking · wrong(비밀번호 거절) · offline(통신 오류) · server(그 밖의 서버 오류) · locked(잠가서 다시 여는 중)
  function gateUi(state, err, info) {
    gate.state = state;
    const wait = state === 'checking' || state === 'locked';
    $('#stage').dataset.view = 'login';
    document.body.dataset.phase = 'login';
    $('#code').disabled = wait;
    $('#loginBtn').disabled = wait;
    $('#reconnectBtn').hidden = !gate.retry || state === 'locked';
    $('#reconnectBtn').disabled = wait;
    $('#gateInfo').textContent = info || '';
    $('#gateInfo').hidden = !info;
    $('#loginErr').textContent = err || '';
    $('#loginErr').dataset.kind = err ? state : '';
    if (!wait) $('#code').focus();
  }
  async function check(c, auto) {
    if (gate.busy || app) return;
    gate.busy = true;
    gate.checks++;
    gateUi('checking', '', auto ? '이 탭에서 확인한 비밀번호를 서버에 다시 확인하고 있어요…' : '확인하고 있어요…');
    try {
      const d = await rpc('board_state', { p_code: c }); // 성공 = 관리자 비밀번호가 맞음
      if (!d || !Array.isArray(d.people)) throw new Error('서버 답을 제대로 받지 못했어요.');
    } catch (e) {
      gate.busy = false;
      const msg = String((e && e.message) || '');
      if (/비밀번호/.test(msg)) {
        sess.clear();
        gate.retry = null;
        return gateUi('wrong', /틀렸/.test(msg) ? (auto ? '관리자 비밀번호가 바뀌었어요. 새 비밀번호를 넣어 주세요.' : '비밀번호가 맞지 않아요. 다시 넣어 주세요.') : msg);
      }
      gate.retry = c; // 맞는지 아직 모름(기억은 그대로). '다시 연결'이 같은 값으로 다시 보냄(메모리에만)
      gate.retryAuto = auto;
      if ((e && e.retryable) || /연결이 느려요|인터넷 연결/.test(msg)) {
        return gateUi('offline', '서버와 연결이 안 돼 비밀번호를 확인하지 못했어요(비밀번호가 틀렸다는 뜻은 아니에요). 인터넷 연결을 확인한 뒤 ‘다시 연결’을 눌러 주세요.');
      }
      return gateUi('server', `서버가 확인하지 못했어요: ${msg || '알 수 없는 오류'} 잠시 뒤 ‘다시 연결’을 눌러 주세요.`);
    }
    gate.busy = false;
    gate.retry = null;
    sess.set(c);
    $('#code').value = '';
    $('#loginErr').textContent = '';
    $('#gateInfo').textContent = '';
    $('#gateInfo').hidden = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    app = startApp(c);
  }
  function gateSubmit() {
    if (gate.busy || app) return;
    const c = $('#code').value;
    $('#code').value = '';
    if (!c.trim()) return gateUi('idle', '관리자 비밀번호를 넣어 주세요.');
    check(c, false);
  }
  $('#code').addEventListener('keydown', (e) => { // 입구에서 Enter 는 비밀번호 제출로만
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) gateSubmit();
  });
  $('#loginBtn').addEventListener('click', gateSubmit);
  $('#reconnectBtn').addEventListener('click', () => { if (gate.retry) check(gate.retry, gate.retryAuto); });
  function gateInit() {
    let note = null;
    try { note = sessionStorage.getItem(GATE_NOTE_KEY); sessionStorage.removeItem(GATE_NOTE_KEY); } catch {}
    const saved = sess.get();
    if (saved) return check(saved, true); // 같은 탭에서 새로 고침: 묻지 않고 서버에 다시 확인
    if (note === 'auth') return gateUi('wrong', '관리자 비밀번호가 바뀌었어요. 새 비밀번호를 넣어 주세요.');
    gateUi('idle', '', note === 'lock' ? '화면을 잠갔어요. 다시 열려면 관리자 비밀번호를 넣어 주세요.' : '');
  }
  // 잠그기(또는 들어온 뒤 서버가 비밀번호를 거절함): 이 탭의 기억을 지우고, 화면에 남은 체크리스트 DOM 을 바로 없앤 뒤 페이지를 다시 불러 입구로.
  function lockNow(reason) {
    if (locking) return;
    locking = true;
    stopApp();
    sess.clear();
    try { sessionStorage.setItem(GATE_NOTE_KEY, reason === 'lock' ? 'lock' : 'auth'); } catch {}
    const stop = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
    for (const t of ['keydown', 'keyup', 'keypress', 'click', 'mousedown', 'input', 'change']) window.addEventListener(t, stop, true);
    for (const el of [...$('#stage').children]) if (el.id !== 'loginView' && el.id !== 'error') el.remove();
    $('#error').textContent = '';
    app = null;
    $('#loginView').hidden = false;
    gateUi('locked', '', navigator.onLine === false ? '화면을 잠갔어요. 인터넷이 연결되면 새로 고쳐 주세요.' : '잠그는 중…');
    location.reload();
  }
  Object.defineProperty(window, '__visit', { // 시험용 상태 요약·도구(읽기 전용)
    configurable: false,
    enumerable: false,
    get() {
      return Object.freeze({
        gate: () => gate.state,
        checks: () => gate.checks,
        state: () => (app ? app.state() : { gate: gate.state, loaded: false, items: [] }),
        load: () => (app ? app.load() : Promise.resolve(false)),
        tick: () => { if (app) app.tick(); },
      });
    },
  });

  function startApp(code) { // code: 서버가 맞다고 한 관리자 비밀번호
    $('#stage').append($('#appTpl').content.cloneNode(true));
    $('#loginView').hidden = true;
    $('#stage').dataset.view = 'list';
    document.body.dataset.phase = 'list';
    const card = document.querySelector('#visitCard');
    const q = (s) => card.querySelector(s);
    const errEl = q('#visitErr'), listEl = q('#visitList'), countEl = $('#visitCount');
    const titleBox = q('.visit-title'), titleText = q('#visitTitle'), titleForm = q('#visitTitleForm'), titleInput = q('#visitTitleInput');
    const progText = q('#visitProgText'), barBox = q('#visitBarBox'), bar = q('#visitBar');
    const addForm = q('#visitAdd'), addZone = q('#visitAddZone'), addNewBox = q('#visitAddZoneNewBox'), addNew = q('#visitAddZoneNew');
    const addTask = q('#visitAddTask'), addOwner = q('#visitAddOwner'), addMemo = q('#visitAddMemo'), addMsg = q('#visitAddMsg'), addBtn = q('#visitAddBtn');
    const zoneList = q('#visitZoneList'), readEl = q('#visitRead'), msgEl = q('#visitMsg'), reloadBtn = q('#visitReload'), uncheckBtn = q('#visitUncheck');
    const NEW_ZONE = '__new__';
    // 입력 글자 수 상한(DB 한도와 같게: 구역 40 · 확인 항목 300 · 담당 60 · 메모 1000 · 제목 300)
    const LIMIT = { zone: 40, task: 300, owner: 60, memo: 1000, title: 300 };
    // 앞뒤 공백을 자르고, 보이지 않는 글자(폭 없는 공백 등)만 있으면 빈 값으로 봄(DB 도 그런 값은 거부함)
    const INVISIBLE = /[\s\u00a0\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufeff]/g;
    const clean = (v) => { const t = String(v == null ? '' : v).trim(); return t.replace(INVISIBLE, '') ? t : ''; };
    const POLL_MS = 20000;
    const SAVE_DELAY = 900; // 담당·메모는 입력을 멈추고 이만큼 지나면 저장(칸을 벗어나면 바로)

    // 빈 목록 안내 줄(구역 목록 바로 앞)
    const emptyEl = document.createElement('p');
    emptyEl.className = 'visit-empty';
    emptyEl.textContent = '불러오는 중…';
    listEl.before(emptyEl);

    // ── 상태 ──
    let title = '';
    let serverMap = new Map(); // String(id) → 서버가 준 항목(마지막으로 확인된 값)
    const pendingDone = new Map(); // String(id) → { want, sending } 체크를 눌렀지만 아직 서버가 확인하지 않은 값(화면에는 이 값이 먼저 보임)
    let loaded = false;
    let loadSeq = 0;      // 읽기 요청 순번
    let appliedSeq = 0;   // 화면에 반영한 가장 새 순번(이보다 오래된 답은 버림)
    let staleBefore = 0;  // 저장이 끝난 시점의 순번: 그때까지 보낸 읽기는 저장 전 모습일 수 있어 버림(저장 직후의 새 읽기가 맞춤)
    let loadingN = 0;     // 답을 기다리는 읽기 수
    let inflight = 0;     // 답을 기다리는 저장 수
    let lastTry = 0, lastReadAt = 0, lastFail = false;
    let lastSig = '';
    let zoneKey = null;
    const errs = { save: '', poll: '' };
    const closedZones = new Set(); // 접어 둔 구역(다시 그려도 유지)
    const rowEls = new Map();  // String(id) → <li>
    const zoneEls = new Map(); // 구역 이름 → <details>

    const idOf = (it) => String(it.id);
    const effective = () => [...serverMap.values()].map((it) => (pendingDone.has(idOf(it)) ? { ...it, done: pendingDone.get(idOf(it)).want } : it));
    const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

    // ── 오류·안내 ──
    const setErr = (kind, text) => { errs[kind] = text || ''; errEl.textContent = errs.save || errs.poll; };
    errEl.addEventListener('click', () => setErr('save', '')); // 저장 오류는 눌러서 닫음(읽기 오류는 다시 읽히면 저절로 사라짐)
    let msgTimer;
    const say = (text) => { clearTimeout(msgTimer); msgEl.textContent = text || ''; if (text) msgTimer = setTimeout(() => { msgEl.textContent = ''; }, 6000); };
    // 서버가 비밀번호를 거절하면(관리자 비밀번호가 바뀜) 잠그고 입구로 돌아감
    function handleAuth(e) {
      if (!e || !String(e.message).includes('비밀번호')) return false;
      lockNow('auth');
      return true;
    }
    const failText = (e) => (e && e.code === 'PGRST202' ? '이 DB에는 사전 답사 기능이 아직 없어요. 진행자(개발 담당)에게 알려 주세요.' : (e && e.message) || '잠시 문제가 생겼어요.');

    // ── 읽기 가능한 때: 화면이 보이고, 잠그는 중이 아닐 때 ──
    const canRead = () => document.visibilityState === 'visible' && !locking && card.isConnected;
    const pad = (n) => String(n).padStart(2, '0');
    function updateRead() {
      if (!lastReadAt) { readEl.textContent = ''; return; }
      const d = new Date(lastReadAt);
      readEl.textContent = `마지막으로 읽은 시각 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${lastFail ? ' · 지금은 못 읽고 있어요' : ''}`;
    }

    // ── 그리기 ──
    const ROW_HTML = `
      <label class="visit-check"><input type="checkbox" class="visit-done" /><span class="visit-task"></span></label>
      <button type="button" class="btn sm visit-more" data-act="more" aria-expanded="false">상세 ▾</button>
      <span class="visit-sum"></span>
      <label class="visit-f visit-owner"><span class="visit-fh"><span class="visit-fl">담당</span><span class="visit-fs" aria-hidden="true"></span></span>
        <input class="visit-in" data-f="owner" maxlength="${LIMIT.owner}" autocomplete="off" enterkeyhint="done" /></label>
      <label class="visit-f visit-memo"><span class="visit-fh"><span class="visit-fl">결과·메모</span><span class="visit-fs" aria-hidden="true"></span></span>
        <textarea class="visit-in" data-f="memo" rows="1" maxlength="${LIMIT.memo}" autocomplete="off"></textarea></label>
      <div class="visit-acts"><button type="button" class="btn sm" data-act="edit">고치기</button><button type="button" class="btn sm danger" data-act="del">지우기</button></div>
      <form class="visit-edit" hidden>
        <label>구역<input class="visit-e-zone" list="visitZoneList" maxlength="${LIMIT.zone}" autocomplete="off" /></label>
        <label>확인 항목<input class="visit-e-task" maxlength="${LIMIT.task}" autocomplete="off" enterkeyhint="done" /></label>
        <p class="error visit-e-msg" role="alert"></p>
        <div class="row"><button type="submit" class="btn primary sm">저장</button><button type="button" class="btn sm" data-act="cancel">취소</button></div>
      </form>`;
    const ZONE_HTML = `
      <summary><span class="visit-zone-name"></span><span class="visit-zone-n"></span>
        <span class="visit-zone-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></span></summary>
      <ul class="visit-items"></ul>`;

    function autosize(ta) {
      if (!ta || ta.tagName !== 'TEXTAREA' || !ta.offsetParent) return; // 닫힌 칸 안에서는 크기를 잴 수 없음(열 때 다시 맞춤)
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(Math.max(ta.scrollHeight + 2, 44), 200)}px`;
    }
    const autosizeAll = () => listEl.querySelectorAll('textarea.visit-in').forEach(autosize);

    function makeRow(it) {
      const li = document.createElement('li');
      li.className = 'visit-item';
      li.dataset.id = idOf(it);
      li.innerHTML = ROW_HTML; // 고정된 틀(사용자 글 없음). 글은 아래 updateRow 가 textContent·value 로 넣음
      li._f = { owner: {}, memo: {} };
      rowEls.set(idOf(it), li);
      return li;
    }
    function makeZone(name) {
      const d = document.createElement('details');
      d.className = 'visit-zone';
      d.open = !closedZones.has(name);
      d.innerHTML = ZONE_HTML;
      d.addEventListener('toggle', () => { // toggle 은 위로 올라오지 않아 구역마다 달아 둠
        if (d.open) { closedZones.delete(name); autosizeAll(); } else closedZones.add(name);
      });
      zoneEls.set(name, d);
      return d;
    }
    function setBar(el, p) {
      el.firstElementChild.style.width = `${p.pct}%`;
      el.classList.toggle('full', p.total > 0 && p.done === p.total);
      el.setAttribute('aria-valuenow', String(p.pct));
      el.setAttribute('aria-valuetext', VisitProgress.text(p));
    }
    // 담당·메모 칸은 쓰는 중(초점이 있거나 아직 저장 안 된 글)이면 서버 값으로 덮지 않음
    function updateRow(li, it) {
      const id = li.dataset.id;
      if (li._gone) unGone(li);
      const done = pendingDone.has(id) ? pendingDone.get(id).want : VisitProgress.isDone(it);
      const cb = li.querySelector('.visit-done');
      if (cb.checked !== done) cb.checked = done;
      li.classList.toggle('done', done);
      const task = String(it.task == null ? '' : it.task);
      const taskEl = li.querySelector('.visit-task');
      if (taskEl.textContent !== task) taskEl.textContent = task;
      cb.setAttribute('aria-label', `완료 체크: ${task}`);
      li.querySelector('[data-act="edit"]').setAttribute('aria-label', `${task} 고치기`);
      li.querySelector('[data-act="del"]').setAttribute('aria-label', `${task} 지우기`);
      const o = clean(it.owner), m = clean(it.memo);
      li.querySelector('.visit-sum').textContent = [o && `담당: ${o}`, m && '메모 있음'].filter(Boolean).join(' · '); // 접힌 줄에 보이는 요약(휴대폰)
      li.querySelector('.visit-more').setAttribute('aria-label', `${task} 상세`);
      for (const f of ['owner', 'memo']) {
        const inp = li.querySelector(`[data-f="${f}"]`);
        if (document.activeElement === inp || inp.dataset.dirty) continue;
        const v = String(it[f] == null ? '' : it[f]);
        if (inp.value !== v) { inp.value = v; autosize(inp); }
      }
      syncOpen(li);
    }
    // 휴대폰에서 "상세"가 펴진 줄: 사람이 편 줄(li._open) + 접으면 안 되는 줄(쓰는 중·저장 전 글·고치기 폼이 열림·지워짐). 넓은 화면에서는 CSS 가 이 표시와 상관없이 입력을 늘 보임
    const forcedOpen = (li) => !!li._gone || !!li.querySelector('[data-dirty]') || !li.querySelector('.visit-edit').hidden
      || (li.contains(document.activeElement) && document.activeElement.matches('.visit-in, .visit-edit input'));
    function syncOpen(li) {
      const open = !!li._open || forcedOpen(li);
      li.classList.toggle('open', open);
      const b = li.querySelector('.visit-more');
      b.setAttribute('aria-expanded', String(open));
      b.textContent = open ? '상세 ▴' : '상세 ▾';
    }
    // wanted 의 차례대로 parent 안에 놓음. 이미 맞는 자리에 있는 것은 건드리지 않음(옮기면 초점을 잃을 수 있어 꼭 필요한 것만 옮김)
    function place(parent, wanted) {
      let cur = parent.firstElementChild;
      for (const el of wanted) {
        if (el === cur) cur = cur.nextElementSibling;
        else parent.insertBefore(el, cur);
      }
      while (cur) { const n = cur.nextElementSibling; if (!cur._gone && !cur.querySelector('.visit-item.gone')) cur.remove(); cur = n; } // 지워졌다고 표시한 줄(과 그 구역)은 정리 때까지 남김
    }
    const needsKeep = (li) => li.contains(document.activeElement) || !!li.querySelector('[data-dirty]') || !li.querySelector('.visit-edit').hidden;
    function markGone(li) {
      if (li._gone) return;
      li._gone = true;
      li.classList.add('gone');
      syncOpen(li);
      const msg = document.createElement('p');
      msg.className = 'error visit-gone-msg';
      msg.setAttribute('role', 'alert');
      msg.append('다른 사람이 이 항목을 지웠어요. 여기에 쓰던 글은 저장되지 않아요. ');
      const close = document.createElement('button');
      close.type = 'button'; close.className = 'btn sm'; close.dataset.act = 'dismiss'; close.textContent = '닫기';
      msg.append(close);
      li.prepend(msg);
      for (const f of ['owner', 'memo']) { const st = fstate(li, f); clearTimeout(st.timer); clearTimeout(st.tagTimer); }
      li.querySelector('.visit-done').disabled = true;
      li.querySelector('[data-act="edit"]').disabled = true;
      li.querySelector('[data-act="del"]').disabled = true;
    }
    function unGone(li) { // 같은 항목이 다시 목록에 나타남
      li._gone = false;
      li.classList.remove('gone');
      const m = li.querySelector('.visit-gone-msg'); if (m) m.remove();
      li.querySelector('.visit-done').disabled = false;
      li.querySelector('[data-act="edit"]').disabled = false;
      li.querySelector('[data-act="del"]').disabled = false;
    }
    // 지워진 줄 정리: 글을 쓰던 칸에서 초점이 나가고 고치기 폼이 닫힌 줄만(닫기·취소 단추에 초점이 있는 것은 상관없음)
    function sweepGone() {
      for (const [id, li] of rowEls) {
        if (li._gone && !(li.contains(document.activeElement) && document.activeElement.matches('input, textarea')) && li.querySelector('.visit-edit').hidden) { li.remove(); rowEls.delete(id); }
      }
    }

    function render(force) {
      const items = effective();
      const sig = JSON.stringify([loaded, title, items.map((i) => [i.id, i.zone, i.task, i.owner, i.memo, VisitProgress.isDone(i), i.sort_no])]);
      if (!force && sig === lastSig) return; // 바뀐 것이 없으면 다시 그리지 않음
      lastSig = sig;
      // 제목
      titleText.textContent = title.trim() || '(답사 제목을 적어 주세요)';
      titleText.classList.toggle('empty', !title.trim());
      // 전체 진행률 + 제목 줄의 핵심 숫자
      const p = VisitProgress.calc(items);
      if (loaded) {
        progText.textContent = VisitProgress.text(p);
        setBar(bar.parentElement, p);
        countEl.textContent = `${p.done} / ${p.total}`;
      }
      // 구역·항목 (입력 중인 칸의 초점·커서는 다시 그린 뒤에도 그대로)
      const at = document.activeElement;
      const keep = at && listEl.contains(at) ? { el: at, s: at.selectionStart, e: at.selectionEnd } : null;
      const groups = VisitProgress.groupByZone(items);
      const seen = new Set(items.map(idOf));
      // 서버에서 사라진 줄(다른 사람이 지움): 쓰던 글·초점·열린 고치기 폼이 있으면 지우지 않고 "지워졌어요" 표시만(벗어나면 정리), 아니면 바로 지움
      for (const [id, li] of rowEls) {
        if (seen.has(id)) continue;
        if (li._gone || needsKeep(li)) markGone(li);
        else { li.remove(); rowEls.delete(id); }
      }
      const sections = groups.map((g) => {
        const sec = zoneEls.get(g.zone) || makeZone(g.zone);
        sec.querySelector('.visit-zone-name').textContent = g.zone || '(구역 없음)';
        sec.querySelector('.visit-zone-n').textContent = `${g.done} / ${g.total}`;
        const zb = sec.querySelector('.visit-zone-bar');
        setBar(zb, g);
        zb.setAttribute('aria-label', `${g.zone || '구역 없음'} 진행률`);
        const rows = g.items.map((it) => {
          const li = rowEls.get(idOf(it)) || makeRow(it);
          updateRow(li, it);
          return li;
        });
        place(sec.querySelector('.visit-items'), rows);
        return sec;
      });
      for (const [name, sec] of zoneEls) {
        if (groups.some((g) => g.zone === name)) continue;
        if (sec.querySelector('.visit-item.gone')) sections.push(sec); // 지워진 줄을 아직 들고 있는 구역은 남김
        else { sec.remove(); zoneEls.delete(name); }
      }
      place(listEl, sections);
      if (keep && document.activeElement !== keep.el && keep.el.isConnected) {
        keep.el.focus({ preventScroll: true });
        try { keep.el.setSelectionRange(keep.s, keep.e); } catch {}
      }
      autosizeAll(); // 새로 붙은 줄·고친 글에 맞춰 메모 칸 높이를 맞춤(붙기 전에는 크기를 잴 수 없음)
      emptyEl.hidden = loaded && groups.length > 0;
      if (loaded) emptyEl.textContent = '아직 항목이 없어요. 아래 "항목 추가"에서 넣어 주세요.';
      syncZoneChoices(groups.map((g) => g.zone));
    }

    // 항목 추가의 구역 고르는 칸(+ 고치기의 구역 목록): 구역이 바뀐 때만 다시 만들고, 고른 값은 유지
    function syncZoneChoices(names) {
      const key = names.join('\u0001');
      if (key === zoneKey) return;
      zoneKey = key;
      const prev = addZone.value;
      addZone.textContent = '';
      for (const n of names) addZone.append(new Option(n || '(구역 없음)', n));
      addZone.append(new Option('＋ 새 구역 만들기…', NEW_ZONE));
      addZone.value = prev === NEW_ZONE && pickedNew ? NEW_ZONE : names.includes(prev) ? prev : names.length ? names[0] : NEW_ZONE; // 처음 비어 있던 선택(새 구역)은 구역이 생기면 첫 구역으로, 사람이 고른 "새 구역"은 유지
      zoneList.textContent = '';
      for (const n of names) if (n) zoneList.append(new Option(n, n));
      syncNewBox();
    }
    let pickedNew = false; // 사람이 "새 구역 만들기"를 직접 골랐는지
    function syncNewBox() { addNewBox.hidden = addZone.value !== NEW_ZONE; }
    syncZoneChoices([]); // 처음에는 "새 구역 만들기"만 있음(목록을 읽으면 구역이 채워짐)
    addZone.addEventListener('change', () => { pickedNew = addZone.value === NEW_ZONE; syncNewBox(); if (addZone.value === NEW_ZONE) addNew.focus(); });

    // ── 읽기 ──
    async function load(manual) {
      if (!canRead()) return false;
      const mine = ++loadSeq;
      loadingN++;
      lastTry = Date.now();
      try {
        const d = await rpc('visit_list', { p_code: code });
        if (mine < appliedSeq || mine <= staleBefore) return false; // 더 새 답이 이미 반영됐거나, 저장 전에 보낸 읽기라 오래된 모습일 수 있음
        if (locking) return false;
        if (!isObj(d) || !Array.isArray(d.items)) throw new Error('받은 내용을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.');
        appliedSeq = mine;
        title = String(d.title == null ? '' : d.title);
        serverMap = new Map(d.items.filter((it) => isObj(it) && it.id != null).map((it) => [idOf(it), it]));
        loaded = true;
        lastReadAt = Date.now();
        lastFail = false;
        setErr('poll', '');
        updateRead();
        render();
        return true;
      } catch (e) {
        if (handleAuth(e)) return false;
        if (mine < appliedSeq) return false;
        lastFail = true;
        setErr('poll', `사전 답사를 새로 읽지 못했어요. 연결이 다시 되면 저절로 다시 읽어요. (${failText(e)})`);
        updateRead();
        return false;
      } finally {
        loadingN--;
      }
    }

    // ── 저장 ──
    // 저장 한 건. 끝나면(실패해도) 그 시점 이전에 보낸 읽기는 버리고, 진행 중인 저장이 모두 끝났으면 바로 다시 읽음
    async function write(fn) {
      inflight++;
      try {
        const r = await fn();
        setErr('save', '');
        return r;
      } finally {
        inflight--;
        staleBefore = loadSeq;
        if (!inflight) load();
      }
    }
    // 저장 뒤 서버가 돌려준 항목(없으면 보낸 값)을 마지막으로 확인된 값에 합침
    function applyReturned(r, id, sent) {
      const old = serverMap.get(id);
      if (!old) return;
      const got = Array.isArray(r) ? r[0] : r;
      serverMap.set(id, { ...old, ...sent, ...(isObj(got) ? got : {}) });
      render();
    }
    const saveFail = (what, e) => setErr('save', `${what} 저장하지 못했어요. (${failText(e)}) — 눌러서 닫기`);

    // 체크: 누르면 곧바로 바뀌고(낙관적), 서버가 확인하면 확정, 실패하면 서버가 아는 값으로 되돌림. 같은 항목은 한 번에 하나씩만 보냄(순서가 뒤바뀌지 않게)
    async function sendDone(id) {
      const p = pendingDone.get(id);
      if (!p || p.sending) return;
      p.sending = true;
      try {
        for (;;) {
          const item = serverMap.get(id);
          if (!item) break;
          const want = p.want;
          if (want === VisitProgress.isDone(item)) break; // 눌렀다 다시 눌러 제자리로 돌아옴
          let r;
          try {
            r = await write(() => rpc('visit_update', { p_code: code, p_id: item.id, p_row: { done: want } }));
          } catch (e) {
            if (!handleAuth(e)) saveFail('체크를', e);
            pendingDone.delete(id);
            render(true); // 서버가 아는 값으로 되돌림
            return;
          }
          applyReturned(r, id, { done: want });
          if (p.want === want) break;
        }
        if (pendingDone.get(id) === p) pendingDone.delete(id);
        render(true);
      } finally {
        p.sending = false;
      }
    }
    function onDone(li, cb) {
      const id = li.dataset.id;
      if (!serverMap.has(id)) return;
      const p = pendingDone.get(id);
      if (p) p.want = cb.checked; else pendingDone.set(id, { want: cb.checked, sending: false });
      render(true); // 서버 답을 기다리지 않고 곧바로 진행률에 반영
      sendDone(id);
    }

    // 담당·메모: 입력을 멈추면(또는 칸을 벗어나면) 그 칸만 저장. 저장하는 중에 더 적어도 잃지 않고, 실패해도 적은 글은 그대로 두고 다시 시도함
    const fstate = (li, f) => li._f[f];
    const stateText = { dirty: '입력 중', saving: '저장 중…', saved: '저장됨', err: '저장 안 됨' };
    function setFieldState(li, f, kind) {
      const inp = li.querySelector(`[data-f="${f}"]`);
      const tag = inp.closest('label').querySelector('.visit-fs');
      tag.textContent = stateText[kind] || '';
      tag.classList.toggle('err', kind === 'err');
      const st = fstate(li, f);
      clearTimeout(st.tagTimer);
      if (kind === 'saved') st.tagTimer = setTimeout(() => { if (tag.textContent === stateText.saved) tag.textContent = ''; }, 2000);
    }
    async function flush(li, f) {
      const st = fstate(li, f);
      clearTimeout(st.timer);
      if (li._gone) return; // 지워진 항목은 저장도 다시 시도도 하지 않음
      if (st.saving) { st.again = true; return; }
      const id = li.dataset.id;
      const inp = li.querySelector(`[data-f="${f}"]`);
      const item = serverMap.get(id);
      if (!item) return;
      const value = inp.value;
      const send = clean(value); // 앞뒤 공백·보이지 않는 글자만 있는 값은 빈 값으로
      if (send === String(item[f] == null ? '' : item[f])) { // 서버와 같음 = 저장할 것이 없음
        delete inp.dataset.dirty;
        inp.classList.remove('visit-err');
        setFieldState(li, f, '');
        render(true); // 공백만 적은 칸은 서버 값(빈 값)으로 정리
        return;
      }
      st.saving = true;
      st.again = false;
      setFieldState(li, f, 'saving');
      let ok = false;
      try {
        const r = await write(() => rpc('visit_update', { p_code: code, p_id: item.id, p_row: { [f]: send } }));
        ok = true;
        applyReturned(r, id, { [f]: send });
        if (inp.value === value) {
          delete inp.dataset.dirty;
          inp.classList.remove('visit-err');
          setFieldState(li, f, 'saved');
          render(true);
        } else st.again = true; // 저장하는 사이에 더 적었음 → 이어서 저장
      } catch (e) {
        inp.classList.add('visit-err');
        setFieldState(li, f, 'err');
        if (!handleAuth(e)) saveFail(f === 'owner' ? '담당을' : '결과·메모를', e);
      } finally {
        st.saving = false;
      }
      if (ok && st.again) { st.again = false; flush(li, f); }
    }
    // 저장 못 하고 남은 글은 20초 확인 때 다시 시도
    function retryDirty() {
      for (const li of rowEls.values()) {
        if (li._gone) continue;
        for (const f of ['owner', 'memo']) {
          const inp = li.querySelector(`[data-f="${f}"]`);
          if (inp.dataset.dirty && !fstate(li, f).saving && document.activeElement !== inp) flush(li, f);
        }
      }
    }

    // ── 목록 안의 눌림·입력(한 곳에서 받음) ──
    listEl.addEventListener('change', (e) => {
      const li = e.target.closest('.visit-item');
      if (!li) return;
      if (e.target.matches('.visit-done')) onDone(li, e.target);
      else if (e.target.matches('.visit-in')) flush(li, e.target.dataset.f);
    });
    listEl.addEventListener('input', (e) => {
      const inp = e.target;
      const li = inp.closest('.visit-item');
      if (!li || !inp.matches('.visit-in')) return;
      if (li._gone) { autosize(inp); return; } // 지워진 항목: 적는 것은 막지 않되 저장하지 않음
      const f = inp.dataset.f;
      inp.dataset.dirty = '1';
      inp.classList.remove('visit-err');
      setFieldState(li, f, 'dirty');
      autosize(inp);
      const st = fstate(li, f);
      clearTimeout(st.timer);
      st.timer = setTimeout(() => flush(li, f), SAVE_DELAY);
    });
    listEl.addEventListener('focusout', (e) => {
      const inp = e.target;
      if (!inp.matches || !inp.matches('.visit-in')) return;
      const li = inp.closest('.visit-item');
      if (li && inp.dataset.dirty && !fstate(li, inp.dataset.f).saving) flush(li, inp.dataset.f);
      setTimeout(() => { sweepGone(); render(true); }); // 쓰는 동안 못 받아 둔 다른 사람의 값을 이제 반영
    });
    listEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('input.visit-in')) { e.preventDefault(); e.target.blur(); } // 담당 칸: 엔터 = 입력 끝(키보드가 내려가고 저장)
    });

    listEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]');
      const li = btn && btn.closest('.visit-item');
      if (!li) return;
      const id = li.dataset.id;
      const form = li.querySelector('.visit-edit');
      const act = btn.dataset.act;
      if (act === 'more') { // 휴대폰: 상세 펴기·접기(쓰는 중인 줄은 접히지 않음)
        li._open = !li._open;
        syncOpen(li);
        if (li.classList.contains('open')) li.querySelectorAll('textarea.visit-in').forEach(autosize);
      } else if (act === 'edit') { // 구역·확인 항목 문구 고치기
        const it = serverMap.get(id);
        if (!it) return;
        form.hidden = false;
        form.querySelector('.visit-e-zone').value = String(it.zone == null ? '' : it.zone);
        form.querySelector('.visit-e-task').value = String(it.task == null ? '' : it.task);
        form.querySelector('.visit-e-msg').textContent = '';
        form.querySelector('.visit-e-task').focus();
      } else if (act === 'cancel') {
        form.hidden = true;
        sweepGone();
        render(true);
      } else if (act === 'dismiss') {
        li.remove(); rowEls.delete(id);
        render(true);
      } else if (act === 'del') {
        const it = serverMap.get(id);
        if (!it) return;
        if (!confirm(`"${it.task}" 항목을 목록에서 지울까요?\n지우면 다른 담당자 화면에서도 목록에서 사라져요.`)) return;
        btn.disabled = true;
        try {
          await write(() => rpc('visit_hide', { p_code: code, p_id: it.id }));
          serverMap.delete(id);
          pendingDone.delete(id);
          render(true);
          say('항목을 지웠어요.');
        } catch (err) {
          if (!handleAuth(err)) saveFail('지우기를', err);
        } finally { btn.disabled = false; }
      }
    });
    listEl.addEventListener('submit', async (e) => {
      const form = e.target.closest('.visit-edit');
      if (!form) return;
      e.preventDefault();
      const li = form.closest('.visit-item');
      const id = li.dataset.id;
      const it = serverMap.get(id);
      const msg = form.querySelector('.visit-e-msg');
      if (!it) { form.hidden = true; sweepGone(); render(true); return; }
      const zone = clean(form.querySelector('.visit-e-zone').value);
      const task = clean(form.querySelector('.visit-e-task').value);
      if (!zone) { msg.textContent = '구역을 적어 주세요.'; return; }
      if (!task) { msg.textContent = '확인 항목을 적어 주세요.'; return; }
      const row = {};
      if (zone !== String(it.zone == null ? '' : it.zone)) row.zone = zone;
      if (task !== String(it.task == null ? '' : it.task)) row.task = task;
      if (!Object.keys(row).length) { form.hidden = true; return; } // 바뀐 것이 없음
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      msg.textContent = '';
      try {
        const r = await write(() => rpc('visit_update', { p_code: code, p_id: it.id, p_row: row }));
        applyReturned(r, id, row);
        form.hidden = true;
        render(true);
      } catch (err) {
        if (!handleAuth(err)) msg.textContent = `저장하지 못했어요. (${failText(err)})`;
      } finally { submit.disabled = false; }
    });

    // ── 제목 고치기 ──
    q('#visitTitleEdit').addEventListener('click', () => {
      titleInput.value = title;
      titleForm.hidden = false;
      titleBox.hidden = true;
      titleInput.focus();
    });
    const closeTitle = () => { titleForm.hidden = true; titleBox.hidden = false; };
    q('#visitTitleCancel').addEventListener('click', closeTitle);
    titleForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = titleInput.value.trim();
      const value = clean(raw);
      if (raw && !value) { say('제목에 보이는 글자를 적어 주세요. 비우려면 칸을 비워 주세요.'); return; }
      const btn = q('#visitTitleSave');
      btn.disabled = true;
      try {
        await write(() => rpc('visit_title_set', { p_code: code, p_title: value }));
        title = value;
        closeTitle();
        render(true);
      } catch (err) {
        if (!handleAuth(err)) saveFail('제목을', err);
      } finally { btn.disabled = false; }
    });

    // ── 항목 추가 ──
    let adding = false;
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (adding) return; // 연타 방지
      const useNew = addZone.value === NEW_ZONE;
      const zone = clean(useNew ? addNew.value : addZone.value);
      const task = clean(addTask.value);
      const owner = clean(addOwner.value), memo = clean(addMemo.value);
      if (!zone) { addMsg.textContent = '구역을 골라 주세요. 새 구역이면 이름을 적어 주세요.'; (useNew ? addNew : addZone).focus(); return; }
      if (!task) { addMsg.textContent = '확인 항목을 적어 주세요.'; addTask.focus(); return; }
      adding = true;
      addBtn.disabled = true;
      addMsg.textContent = '';
      try {
        const r = await write(() => rpc('visit_add', { p_code: code, p_zone: zone, p_task: task, p_owner: owner, p_memo: memo }));
        const got = Array.isArray(r) ? r[0] : r;
        if (isObj(got) && got.id != null) { // 분모에 바로 들어가게 먼저 넣고, 곧이어 다시 읽어 맞춤
          const last = Math.max(0, ...[...serverMap.values()].map((it) => Number(it.sort_no) || 0));
          serverMap.set(idOf(got), { zone, task, owner, memo, done: false, sort_no: last + 1, ...got });
        }
        addTask.value = ''; addOwner.value = ''; addMemo.value = ''; // 구역은 그대로(연달아 넣기 편하게)
        addNew.value = '';
        render(true);
        if ([...addZone.options].some((o) => o.value === zone)) addZone.value = zone;
        syncNewBox();
        addTask.focus(); // 키보드를 내리지 않고 다음 항목을 바로 적게
        say('항목을 추가했어요.');
      } catch (err) {
        if (!handleAuth(err)) addMsg.textContent = `추가하지 못했어요. 적은 글은 그대로 두었어요. 다시 눌러 주세요. (${failText(err)})`;
      } finally { adding = false; addBtn.disabled = false; }
    });
    addForm.addEventListener('input', () => { addMsg.textContent = ''; });

    // ── 새로 읽기 · 체크 모두 해제 ──
    reloadBtn.addEventListener('click', async () => {
      reloadBtn.disabled = true;
      try {
        if (await load(true)) say('새로 읽었어요.');
        else if (!lastFail) say('');
      } finally { reloadBtn.disabled = false; }
    });
    uncheckBtn.addEventListener('click', async () => {
      const n = VisitProgress.calc(effective()).done;
      if (!n) { say('체크된 항목이 없어요.'); return; }
      if (!confirm(`체크한 ${n}개를 모두 해제할까요?\n항목은 지워지지 않고 체크만 풀려요. 함께 쓰는 목록이라 다른 담당자 화면에서도 풀려요.`)) return;
      uncheckBtn.disabled = true;
      try {
        const r = await write(() => rpc('visit_uncheck_all', { p_code: code }));
        for (const [id, it] of serverMap) serverMap.set(id, { ...it, done: false });
        pendingDone.clear();
        render(true);
        say(`${Number.isFinite(Number(r)) && r !== null ? Number(r) : n}개의 체크를 해제했어요.`);
      } catch (err) {
        if (!handleAuth(err)) saveFail('체크 해제를', err);
      } finally { uncheckBtn.disabled = false; }
    });

    // ── 20초마다 다시 읽기: 화면이 보일 때만(1초마다 조건을 보고, 마지막 읽기에서 20초가 지났으면 읽음). 처음 열었을 때·화면이 다시 보일 때는 바로 ──
    let lastRetry = 0;
    const tick = () => {
      if (!canRead()) return;
      if (!loadingN && (!loaded || Date.now() - lastTry >= POLL_MS)) load();
      if (Date.now() - lastRetry >= POLL_MS) { lastRetry = Date.now(); retryDirty(); }
    };
    const timer = setInterval(tick, 1000);
    stopApp = () => clearInterval(timer);
    document.addEventListener('visibilitychange', () => { if (canRead() && !loadingN) load(); });
    setTimeout(tick); // 들어오자마자 처음 읽기

    // ── 잠그기(확인 한 번) ──
    $('#lockBtn').addEventListener('click', () => {
      const unsaved = inflight > 0 || !!card.querySelector('[data-dirty]');
      if (!confirm(`화면을 잠글까요?\n이 탭에 기억한 관리자 비밀번호를 지우고 비밀번호 입력 화면으로 돌아가요. 다시 열려면 비밀번호를 넣어야 해요.${unsaved ? '\n아직 저장되지 않은 글이 있어요. 잠그면 그 글은 저장되지 않아요.' : '\n저장된 체크리스트는 그대로예요.'}`)) return;
      lockNow('lock');
    });

    // 시험용: 지금 상태를 들여다보고 읽기를 바로 시킴(화면 동작에는 쓰지 않음)
    return {
      state: () => ({ gate: gate.state, title, loaded, items: effective(), pending: pendingDone.size, inflight, loading: loadingN, loadSeq, appliedSeq, lastReadAt, errors: { ...errs } }),
      load: () => load(true),
      tick,
    };
  }

  gateInit();
})();
