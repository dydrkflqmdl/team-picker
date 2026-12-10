// 스톱워치·타이머 화면(timer.html). 관리자 페이지 맨 위 단추로만 열린다. DB 는 쓰지 않고 입구 확인에만 board_state 를 부른다.
//  - 입구: visit.js 와 같은 방식(기억 키만 timer-gate). 비밀번호를 넣기 전에는 본 화면이 <template id="appTpl"> 안에만 있고, 브금 <audio> 도 통과한 뒤에만 만든다(그 전엔 mp3 를 받지 않음).
//  - 시간은 now()(= performance.now())의 시작 시각·누적 경과 차이로만 계산한다(횟수를 세지 않음 → 탭이 뒤로 가도 안 틀림).
//  - 브금: audio/stopwatch-bgm.mp3 를 화면에 안 보이는 <audio id="bgmAudio" loop> 로 재생. 처음엔 꺼짐, 켜기 클릭 안에서 play(). 끄기 = pause()(위치 유지). 켜고 끈 상태는 기억하지 않음.
//  - 탭: 스톱워치·타이머 패널은 hidden 으로만 가리고 시계는 계속 돈다. <audio> 는 패널 밖에 한 번만 만들고 탭을 바꿔도 옮기지 않는다(끊김 없음).
//  - 시험용 관측: window.__timer(gate · sw · tm · bgm · audio · tab · titleDone · now · tick).

(() => {
  if (typeof rpc !== 'function') return; // common.js 를 못 받았으면 안내는 common.js 가 띄움

  const BGM_SRC = 'audio/stopwatch-bgm.mp3'; // 파일을 바꾸려면 같은 이름으로 덮어쓰기(캐시가 남으면 이 값 뒤에 ?v=2 처럼 붙임)
  const BGM_LOADING = '브금을 불러오는 중이에요…';
  const BGM_FILE_FAIL = '브금 파일을 불러오지 못했어요. 브금 없이 쓰세요. 단추를 다시 누르면 다시 불러 봐요.';
  const BGM_BLOCKED = '브금을 시작하지 못했어요. 단추를 다시 눌러 주세요.';
  const now = () => performance.now(); // 시간 읽기는 여기 하나만
  const TAB_KEY = 'timer-tab'; // localStorage: 'sw' | 'tm'
  const DONE_TITLE = '⏰ 시간 종료 · 스톱워치 · 타이머';

  // ── 입구(visit.js 와 같은 방식) ─────────────────────────────────
  const GATE_KEY = 'timer-gate';
  const GATE_NOTE_KEY = 'timer-gate-note';
  const sess = sessionSlot(GATE_KEY);
  const gate = { state: 'idle', busy: false, retry: null, retryAuto: false };
  let app = null;
  let locking = false;
  let stopApp = () => {};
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
    gateUi('checking', '', auto ? '이 탭에서 확인한 비밀번호를 서버에 다시 확인하고 있어요…' : '확인하고 있어요…');
    try {
      const d = await rpc('board_state', { p_code: c });
      if (!d || !Array.isArray(d.people)) throw new Error('서버 답을 제대로 받지 못했어요.');
    } catch (e) {
      gate.busy = false;
      const msg = String((e && e.message) || '');
      if (/비밀번호/.test(msg)) {
        sess.clear();
        gate.retry = null;
        return gateUi('wrong', /틀렸/.test(msg) ? (auto ? '관리자 비밀번호가 바뀌었어요. 새 비밀번호를 넣어 주세요.' : '비밀번호가 맞지 않아요. 다시 넣어 주세요.') : msg);
      }
      gate.retry = c;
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
    app = startApp();
  }
  function gateSubmit() {
    if (gate.busy || app) return;
    const c = $('#code').value;
    $('#code').value = '';
    if (!c.trim()) return gateUi('idle', '관리자 비밀번호를 넣어 주세요.');
    check(c, false);
  }
  $('#code').addEventListener('keydown', (e) => {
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
    if (saved) return check(saved, true);
    if (note === 'auth') return gateUi('wrong', '관리자 비밀번호가 바뀌었어요. 새 비밀번호를 넣어 주세요.');
    gateUi('idle', '', note === 'lock' ? '화면을 잠갔어요. 다시 열려면 관리자 비밀번호를 넣어 주세요.' : '');
  }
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

  Object.defineProperty(window, '__timer', { // 시험용 관측(읽기 전용)
    configurable: false,
    enumerable: false,
    get() {
      return Object.freeze({
        gate: () => gate.state,
        sw: () => (app ? app.sw() : null),
        tm: () => (app ? app.tm() : null),
        bgm: () => (app ? app.bgm() : null),
        audio: () => (app ? app.audio() : null),
        tab: () => (app ? app.tab() : null),
        titleDone: () => document.title === DONE_TITLE,
        now,
        tick: () => { if (app) app.tick(); },
      });
    },
  });

  // ── 본 화면 ─────────────────────────────────
  function startApp() {
    $('#stage').append($('#appTpl').content.cloneNode(true));
    $('#loginView').hidden = true;
    $('#stage').dataset.view = 'app';
    document.body.dataset.phase = 'app';
    const q = (s) => document.querySelector('#timerApp ' + s);
    const pad = (n, w = 2) => String(n).padStart(w, '0');

    // 시계 하나: running 이면 경과 = acc + (now - startAt). 멈추면 acc 에 더해 둠
    const clock = () => ({
      running: false, startAt: 0, acc: 0,
      elapsed() { return this.acc + (this.running ? now() - this.startAt : 0); },
      start() { if (!this.running) { this.startAt = now(); this.running = true; } },
      stop() { if (this.running) { this.acc = this.elapsed(); this.running = false; } },
      reset() { this.running = false; this.acc = 0; },
    });

    // ── 탭 ──
    const TABS = ['sw', 'tm'];
    const tabBtn = { sw: $('#tabSw'), tm: $('#tabTm') }, tabPanel = { sw: $('#swCard'), tm: $('#tmCard') };
    const tabBadge = $('.tab-badge'), baseTitle = document.title;
    let tab = 'sw', bgDone = false; // bgDone: 타이머 탭이 아닌 곳에 있을 때 끝나서 아직 못 본 상태
    const srDone = $('#tmSrDone');
    const doneUi = () => { tabBadge.hidden = !bgDone; document.title = bgDone ? DONE_TITLE : baseTitle; srDone.textContent = bgDone ? '타이머 시간 종료' : ''; };
    function selectTab(t, opt = {}) {
      tab = t;
      for (const k of TABS) { tabBtn[k].setAttribute('aria-selected', String(k === t)); tabBtn[k].tabIndex = k === t ? 0 : -1; tabPanel[k].hidden = k !== t; }
      if (t === 'tm') bgDone = false;
      doneUi();
      if (opt.focus) tabBtn[t].focus();
      if (opt.save) try { localStorage.setItem(TAB_KEY, t); } catch {}
    }
    for (const k of TABS) tabBtn[k].addEventListener('click', () => selectTab(k, { save: true }));
    $('[role="tablist"]').addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt+← 뒤로 가기 등은 막지 않음
      const i = TABS.indexOf(tab);
      const to = e.key === 'ArrowRight' ? TABS[(i + 1) % TABS.length] : e.key === 'ArrowLeft' ? TABS[(i + TABS.length - 1) % TABS.length] : e.key === 'Home' ? TABS[0] : e.key === 'End' ? TABS[TABS.length - 1] : null;
      if (!to) return;
      e.preventDefault();
      selectTab(to, { focus: true, save: true });
    });
    try { if (localStorage.getItem(TAB_KEY) === 'tm') selectTab('tm'); } catch {} // 기억을 못 읽어도 기본(스톱워치)

    // ── 브금: 보이는 재생기 없이 <audio> 하나(패널 밖, 한 번만 만듦) ──
    const bgm = { on: false, ready: false, error: false };
    const bgmBtn = $('#bgmToggle'), bgmMsg = $('#bgmMsg');
    const audio = document.createElement('audio');
    audio.id = 'bgmAudio';
    audio.preload = 'none'; // 켜기 전에는 4MB 를 받지 않음
    audio.loop = true;
    audio.src = BGM_SRC;
    $('#stage').append(audio);
    let seq = 0, needLoad = false; // seq: 누른 차례(끄기·다시 켜기 뒤에 늦게 온 play 결과는 무시), needLoad: 파일 오류 뒤 다시 켤 때 load()
    const bgmUi = () => {
      bgmBtn.setAttribute('aria-pressed', String(bgm.on));
      bgmBtn.textContent = bgm.on ? '🔊 브금 켜짐' : '🔇 브금 꺼짐';
    };
    const bgmFail = (msg, file) => { seq++; bgm.error = true; bgm.on = false; needLoad = !!file; bgmMsg.textContent = msg; bgmUi(); };
    audio.addEventListener('canplay', () => { bgm.ready = true; });
    audio.addEventListener('playing', () => { bgm.ready = true; bgm.error = false; bgmMsg.textContent = ''; }); // 불러오는 중·실패 안내를 지움
    audio.addEventListener('pause', () => { // 바깥 원인(미디어 키·OS·bfcache)으로 멈춤 → 켜진 척하지 않고 꺼짐 표시. 우리 쪽 pause() 는 bgm.on=false 를 먼저 해서 여기 안 옴
      if (!bgm.on) return;
      seq++; bgm.on = false; bgmMsg.textContent = ''; bgmUi();
    });
    audio.addEventListener('error', () => { if (!bgm.on) return; bgm.ready = false; bgmFail(BGM_FILE_FAIL, true); });
    bgmBtn.addEventListener('click', () => {
      if (bgm.on) { // 끄기 = 멈춤(위치 유지). 대기 중이던 play 의 결과는 seq 로 무시
        seq++;
        bgm.on = false;
        bgmMsg.textContent = '';
        audio.pause();
        return bgmUi();
      }
      const my = ++seq;
      bgm.on = true;
      bgm.error = false;
      bgmMsg.textContent = audio.readyState >= 3 ? '' : BGM_LOADING;
      bgmUi();
      if (needLoad || audio.error) { needLoad = false; bgm.ready = false; audio.load(); } // 파일을 못 받았던 뒤: 다시 받기
      const p = audio.play(); // 클릭 안에서 바로(자동 재생 제한). 오래 걸려도 끄기 단추는 계속 눌림
      if (p && p.then) p.then(() => {
        if (!bgm.on) return audio.pause(); // 기다리는 동안 껐으면 멈춘 채로
        if (my === seq) bgm.ready = true;
      }, (e) => {
        if (my !== seq || !bgm.on || (e && e.name === 'AbortError')) return; // 끄거나 다시 눌러서 끊긴 것
        if (e && e.name === 'NotAllowedError') bgmFail(BGM_BLOCKED);
        else bgmFail(BGM_FILE_FAIL, true);
      });
    });
    bgmUi();

    // 알림음(파일 없이 오실레이터). 브금이 꺼짐이면 내지 않음
    function beep() {
      if (!bgm.on) return;
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ac = new Ctx();
        if (ac.state === 'suspended') ac.resume().catch(() => {}); // 소리 허용 전에는 멈춰 있을 수 있음
        for (let i = 0; i < 3; i++) {
          const o = ac.createOscillator(), g = ac.createGain();
          o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
          const t = ac.currentTime + i * 0.35;
          g.gain.setValueAtTime(0.2, t); g.gain.setValueAtTime(0, t + 0.2);
          o.start(t); o.stop(t + 0.25);
        }
        setTimeout(() => ac.close().catch(() => {}), 1500);
      } catch {}
    }

    // ── 스톱워치 ──
    const sw = clock(), laps = [];
    const swDisp = q('#swDisplay'), swBtn = q('#swToggle'), swLap = q('#swLap'), swLapsEl = q('#swLaps');
    const fmtSw = (ms) => { const c = Math.floor(ms / 10); return `${pad(Math.floor(c / 6000))}:${pad(Math.floor(c / 100) % 60)}.${pad(c % 100)}`; };
    const swState = () => (sw.running ? 'running' : sw.acc > 0 ? 'paused' : 'idle');
    function swRender() {
      const ms = sw.elapsed(), st = swState();
      const t = fmtSw(ms);
      swDisp.textContent = t;
      swDisp.classList.toggle('long', t.length > 8); // 100분 이상은 글자를 줄여 칸 안에
      swBtn.dataset.state = st;
      swBtn.textContent = st === 'running' ? '멈춤' : st === 'paused' ? '이어서' : '시작';
      swLap.disabled = st !== 'running';
    }
    swBtn.addEventListener('click', () => { if (sw.running) sw.stop(); else sw.start(); swRender(); });
    swLap.addEventListener('click', () => {
      if (!sw.running) return;
      const t = sw.elapsed(), prev = laps.length ? laps[laps.length - 1].total : 0;
      laps.push({ total: t, split: t - prev });
      const li = document.createElement('li');
      li.textContent = `${fmtSw(t - prev)} (누적 ${fmtSw(t)})`;
      li.dataset.testid = 'timer-sw-lap-item';
      li.value = laps.length; // 최근 것이 위, 번호는 최신이 가장 큼
      swLapsEl.prepend(li);
      swLapsEl.scrollTop = 0;
    });
    q('#swReset').addEventListener('click', () => { sw.reset(); laps.length = 0; swLapsEl.textContent = ''; swRender(); });

    // ── 타이머 ──
    const tm = clock();
    let tmTotal = 5 * 60000, tmFinished = false;
    const tmHint = q('#tmHint');
    let hintT = 0;
    const hintOff = () => { clearTimeout(hintT); tmHint.textContent = ''; };
    const tmDisp = q('#tmDisplay'), tmBtn = q('#tmToggle'), tmDone = q('#tmDone'), minIn = q('#tmMin'), secIn = q('#tmSec');
    const clamp = (v, max) => Math.min(max, Math.max(0, parseInt(String(v).replace(/\D/g, ''), 10) || 0));
    const readInputs = () => (clamp(minIn.value, 99) * 60 + clamp(secIn.value, 59)) * 1000;
    const normInputs = () => { minIn.value = clamp(minIn.value, 99); secIn.value = clamp(secIn.value, 59); };
    const tmRemain = () => Math.max(0, tmTotal - tm.elapsed());
    const tmState = () => (tmFinished ? 'done' : tm.running ? 'running' : tm.acc > 0 ? 'paused' : 'idle');
    function tmRender() {
      if (tm.running && tmRemain() === 0 && !tmFinished) { // 0 도달: 한 번만 종료 처리
        tm.stop();
        tm.acc = tmTotal;
        tmFinished = true;
        if (tab !== 'tm' || document.hidden) { bgDone = true; doneUi(); } // 다른 탭이거나 브라우저 탭·창이 가려져 있을 때
        beep();
      }
      if (bgDone && !tmFinished) { bgDone = false; doneUi(); } // 초기화·다시 시작·값 바꿈
      const st = tmState(), rem = st === 'idle' ? readInputs() : tmRemain();
      const sec = Math.ceil(rem / 1000);
      tmDisp.textContent = `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
      tmDisp.dataset.state = st;
      tmBtn.dataset.state = st;
      tmBtn.textContent = st === 'running' ? '멈춤' : st === 'paused' ? '이어서' : '시작';
      tmDone.hidden = st !== 'done';
      const lock = st === 'running' || st === 'paused';
      minIn.disabled = secIn.disabled = lock;
      for (const b of document.querySelectorAll('#tmCard .presets button')) b.disabled = lock;
    }
    tmBtn.addEventListener('click', () => {
      const st = tmState();
      if (st === 'running') tm.stop();
      else if (st === 'paused') tm.start();
      else { // idle · done: 입력한 값으로 새로 시작
        normInputs();
        tmTotal = readInputs();
        if (tmTotal <= 0) { // 0분 0초: 시작하지 않고 잠깐 안내(몇 초 뒤·값이 바뀌면 사라짐)
          tmHint.textContent = '시간을 넣어 주세요';
          clearTimeout(hintT);
          hintT = setTimeout(hintOff, 3000);
          return;
        }
        hintOff();
        tmFinished = false;
        tm.reset();
        tm.start();
      }
      tmRender();
    });
    q('#tmReset').addEventListener('click', () => { hintOff(); tm.reset(); tmFinished = false; tmRender(); });
    for (const b of document.querySelectorAll('#tmCard .presets button')) {
      b.addEventListener('click', () => { hintOff(); minIn.value = b.dataset.min; secIn.value = '0'; if (tmState() === 'done') { tm.reset(); tmFinished = false; } tmRender(); });
    }
    for (const el of [minIn, secIn]) {
      el.addEventListener('input', () => { hintOff(); el.value = el.value.replace(/\D/g, ''); if (tmState() === 'done') { tm.reset(); tmFinished = false; } tmRender(); });
      el.addEventListener('change', () => { normInputs(); tmRender(); });
    }

    // ── 화면 갱신: 값은 매번 시각 차이에서 계산. 탭이 돌아오면 바로 한 번 더 ──
    const tick = () => { swRender(); tmRender(); };
    const timerId = setInterval(tick, 30);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && tab === 'tm' && bgDone) { bgDone = false; doneUi(); } tick(); });
    tick();

    document.querySelector('#lockBtn').addEventListener('click', () => {
      const busy = sw.acc > 0 || sw.running || tm.running || tm.acc > 0; // 돌고 있거나 값이 있으면 잠글 때 지워지므로 확인(visit.js 와 같은 방식)
      if (busy && !confirm('스톱워치·타이머가 지워져요. 잠글까요?')) return;
      lockNow('lock');
    });
    stopApp = () => { clearInterval(timerId); try { audio.pause(); } catch {} };

    return {
      tick,
      sw: () => ({ running: sw.running, elapsedMs: sw.elapsed(), laps: laps.map((l) => ({ ...l })) }),
      tm: () => ({ running: tm.running, remainingMs: tmRemain(), finished: tmFinished, totalMs: tmTotal }),
      bgm: () => ({ on: bgm.on, ready: bgm.ready, error: bgm.error }),
      audio: () => ({ src: audio.getAttribute('src'), loop: audio.loop, paused: audio.paused, preload: audio.preload }),
      tab: () => tab,
    };
  }

  gateInit();
})();
