// 스톱워치·타이머 화면(timer.html). 관리자 페이지 맨 위 단추로만 열린다. DB 는 쓰지 않고 입구 확인에만 board_state 를 부른다.
//  - 입구: visit.js 와 같은 방식(기억 키만 timer-gate). 비밀번호를 넣기 전에는 본 화면이 <template id="appTpl"> 안에만 있고, 유튜브 스크립트도 통과한 뒤에만 불러온다.
//  - 시간은 now()(= performance.now())의 시작 시각·누적 경과 차이로만 계산한다(횟수를 세지 않음 → 탭이 뒤로 가도 안 틀림).
//  - 브금: YouTube IFrame Player API 로 재생. 처음엔 꺼짐, 켜기 클릭 안에서만 소리. 끄기 = 재생 멈춤(pauseVideo). 켜고 끈 상태는 기억하지 않음.
//  - 시험용 관측: window.__timer(gate · sw · tm · bgm · now · tick).

(() => {
  if (typeof rpc !== 'function') return; // common.js 를 못 받았으면 안내는 common.js 가 띄움

  const YT_API_URL = 'https://www.youtube.com/iframe_api'; // 시험이 가짜로 바꿀 수 있게 한 곳에만 둠
  const YT_VIDEO_ID = 'ZzHYbM0l4ec';
  const BGM_LOAD_MS = 10000; // 재생기가 이 시간 안에 준비되지 않으면 안내(시험이 page.clock 으로 건너뜀)
  const BGM_LOAD_FAIL = '브금 재생기를 불러오지 못했어요(인터넷 확인). 스톱워치·타이머는 그대로 쓸 수 있어요. 다시 누르면 다시 불러 봐요.';
  const now = () => performance.now(); // 시간 읽기는 여기 하나만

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
        now,
        bgmLoadMs: BGM_LOAD_MS,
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

    // ── 브금 ──
    const bgm = { on: false, ready: false, error: false };
    const bgmBtn = q('#bgmToggle'), bgmMsg = q('#bgmMsg');
    let player = null, scriptTried = false, loadTimer = null;
    const bgmUi = () => {
      bgmBtn.setAttribute('aria-pressed', String(bgm.on));
      bgmBtn.textContent = bgm.on ? '🔊 브금 켜짐' : '🔇 브금 꺼짐';
    };
    const bgmFail = (msg) => { clearTimeout(loadTimer); bgm.error = true; bgm.on = false; bgmMsg.textContent = msg; bgmUi(); };
    const watchLoad = () => { clearTimeout(loadTimer); loadTimer = setTimeout(() => { if (!bgm.ready) bgmFail(BGM_LOAD_FAIL); }, BGM_LOAD_MS); };
    function makePlayer() {
      if (player) return; // 느리게 온 스크립트와 다시 불러온 스크립트가 둘 다 부를 수 있음
      try {
        player = new window.YT.Player('bgmPlayer', {
          width: 240, height: 200, videoId: YT_VIDEO_ID,
          playerVars: { loop: 1, playlist: YT_VIDEO_ID, playsinline: 1, rel: 0 },
          events: {
            onReady: () => {
              clearTimeout(loadTimer);
              bgm.ready = true; bgm.error = false; bgmMsg.textContent = ''; // 불러오는 중·불러오기 실패 안내를 지움
              if (bgm.on) { player.unMute(); player.playVideo(); }
            },
            onStateChange: (e) => { if (e.data === 0 && bgm.on) { player.seekTo(0); player.playVideo(); } }, // ENDED → 처음부터 다시
            onError: (e) => bgmFail(e && (e.data === 101 || e.data === 150) ? '이 영상은 여기서 재생할 수 없어요. 브금 없이 쓰세요.' : '브금을 재생하지 못했어요. 브금 없이 쓰세요.'),
          },
        });
      } catch { bgmFail('브금 재생기를 열지 못했어요. 브금 없이 쓰세요.'); }
    }
    function loadYt() { // 입구 통과 뒤에만 부름
      if (scriptTried) return;
      scriptTried = true;
      watchLoad();
      if (window.YT && window.YT.Player) return makePlayer();
      window.onYouTubeIframeAPIReady = makePlayer;
      const s = document.createElement('script');
      s.src = YT_API_URL;
      s.async = true;
      s.onerror = () => bgmFail(BGM_LOAD_FAIL);
      document.head.append(s);
    }
    bgmBtn.addEventListener('click', () => {
      if (bgm.on) { // 끄기 = 재생 멈춤
        bgm.on = false;
        try { if (player && bgm.ready) player.pauseVideo(); } catch {}
      } else if (bgm.error && !(player && bgm.ready)) { // 재생기를 못 불러온 상태: 켜진 척하지 않고 다시 불러 봄(켜짐은 그대로 꺼짐)
        bgm.error = false;
        bgmMsg.textContent = '브금 재생기를 다시 불러오는 중이에요… 준비되면 한 번 더 눌러 주세요.';
        if (player) watchLoad(); // 만들어졌지만 준비 안 된 재생기는 기다리기만
        else { scriptTried = false; loadYt(); }
      } else if (!(player && bgm.ready)) { // 아직 준비 중: 켜 두면 준비되는 대로 재생(onReady)
        bgm.on = true;
        bgmMsg.textContent = '브금 재생기를 불러오는 중이에요…';
      } else { // 준비됨(오류 뒤 다시 누름 포함): 안내를 지우고 한 번 더 재생해 봄. 또 오류가 오면 onError 가 안내를 다시 보임
        bgm.on = true;
        bgm.error = false;
        bgmMsg.textContent = '';
        try { player.unMute(); player.playVideo(); } catch {} // 클릭 안에서 바로(자동 재생 제한)
      }
      bgmUi();
    });
    bgmUi();
    loadYt();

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
        beep();
      }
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
    document.addEventListener('visibilitychange', tick);
    tick();

    document.querySelector('#lockBtn').addEventListener('click', () => {
      const busy = sw.acc > 0 || sw.running || tm.running || tm.acc > 0; // 돌고 있거나 값이 있으면 잠글 때 지워지므로 확인(visit.js 와 같은 방식)
      if (busy && !confirm('스톱워치·타이머가 지워져요. 잠글까요?')) return;
      lockNow('lock');
    });
    stopApp = () => { clearInterval(timerId); try { if (player && bgm.ready) player.pauseVideo(); } catch {} };

    return {
      tick,
      sw: () => ({ running: sw.running, elapsedMs: sw.elapsed(), laps: laps.map((l) => ({ ...l })) }),
      tm: () => ({ running: tm.running, remainingMs: tmRemain(), finished: tmFinished, totalMs: tmTotal }),
      bgm: () => ({ on: bgm.on, ready: bgm.ready, error: bgm.error }),
    };
  }

  gateInit();
})();
