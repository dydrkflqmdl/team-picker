// 스톱워치·타이머 화면(timer.html + timer.js + timer.css) 시험. 관리자 비밀번호 없이 바로 열린다(입구·잠그기 없음).
// 사용: node run.mjs timer [시나리오 번호 ...]   (DB 올리기 → 시나리오 → DB 끄기). 운영 DB 에는 닿지 않음(모든 브라우저 context 에 guardNetwork).
// 이 화면은 DB 를 전혀 쓰지 않는다(대리 서버 호출 기록 0건). 시간은 page.clock(가짜 시계)으로 흘려 보며, 실제로 기다리는 시간은 최소.
// 화면은 [스톱워치][타이머] 탭 두 개, 브금은 화면이 열릴 때 만드는 숨은 <audio id="bgmAudio" preload=none>(audio/stopwatch-bgm.mp3). 실제 소리는 절대 안 낸다:
//   모든 context 에 addInitScript 로 HTMLMediaElement.prototype.play/pause/load 를 가짜로 바꾼다(원본 호출 없음). 호출은 window.__audioCalls({fn, src, t})에 쌓고,
//   window.__audioMode('ok'|'notallowed'|'error'|'pending')가 play() 의 결과를 정하며, window.__audioPend(resolve·reject)·__audioPlaying()·__audioFail() 로 이벤트를 흉내 낸다.
//   mp3·유튜브 요청은 context 의 request 이벤트로 세어(ctx.net) 켜기 전·가짜 재생 중에는 0건인지 본다.
// 예외: 시나리오 17 만 가짜 audio 없이 실제 <audio> 를 두고 mp3 요청을 route 로 404 응답한다(서버에 파일이 있든 없든 같음, 소리가 날 데이터가 없음).
// 시나리오: 1 비밀번호 없이 열림·입구/잠그기 없음 / 2 스톱워치 / 3 타이머 / 4 브금 켜기·끄기 / 5 화면 크기(탭마다) / 6 두 탭(브라우저 탭) 안 간섭 / 7 브금 실패 / 8 DB 호출 0건 / 9 100분 이상
//   10 탭 구조·접근성 / 11 탭을 바꿔도 시간이 감 / 12 오디오가 탭을 바꿔도 이어짐 / 13 다른 탭에서 타이머 종료 / 14 탭 기억 / 15 프로젝터 크기·상태 / 16 유튜브 흔적 없음 / 17 음원 파일이 실제로 없을 때(404)
//   18 숫자가 단추를 안 가림(단추 안 9점 elementFromPoint, 글자 상자가 큰 글꼴 흉내 포함)
import { ADMIN_CODE, connect } from './db.mjs';
import { startServer } from './server.mjs';
import { guardedContext, openTestBrowser, passCounter, rememberAdmin, sleep, tid } from './helpers.mjs';

// 가짜 audio: 소리는 절대 안 남(원본 play/pause/load 를 부르지 않음). paused 는 보조 상태로 흉내. pause 횟수는 새로 고침을 넘어서도 세려고 sessionStorage 에도 적음
const FAKE_AUDIO = `(() => {
  window.__audioCalls = []; window.__audioMode = 'ok'; window.__audioPend = null;
  const P = HTMLMediaElement.prototype, st = new WeakMap();
  Object.defineProperty(P, 'paused', { configurable: true, get() { return st.has(this) ? st.get(this) : true; } });
  const log = (el, fn) => {
    window.__audioCalls.push({ fn, src: el.getAttribute('src'), t: performance.now() });
    if (fn === 'pause') { try { sessionStorage.setItem('__audioPause', String(Number(sessionStorage.getItem('__audioPause') || 0) + 1)); } catch {} }
  };
  const fire = (el, type) => el.dispatchEvent(new Event(type));
  P.load = function () { log(this, 'load'); };
  P.pause = function () { log(this, 'pause'); st.set(this, true); };
  P.play = function () {
    log(this, 'play');
    const el = this, m = window.__audioMode;
    if (m === 'notallowed') return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
    if (m === 'error') { Promise.resolve().then(() => fire(el, 'error')); return Promise.reject(new DOMException('bad file', 'NotSupportedError')); }
    if (m === 'pending') return new Promise((resolve, reject) => { window.__audioPend = { resolve: () => { st.set(el, false); fire(el, 'playing'); resolve(); }, reject: (n) => reject(new DOMException('late', n || 'NotAllowedError')) }; });
    st.set(el, false); Promise.resolve().then(() => fire(el, 'playing')); return Promise.resolve();
  };
  window.__audioPlaying = () => fire(document.getElementById('bgmAudio'), 'playing');
  window.__audioFail = () => fire(document.getElementById('bgmAudio'), 'error');
})();`;

// 가짜 AudioContext: 만든 횟수·resume 부른 횟수만 센다(소리는 안 남). 브라우저처럼 처음엔 suspended
const FAKE_AC = `window.__ac = 0; window.__acResume = 0;
window.AudioContext = class { constructor() { window.__ac++; this.state = 'suspended'; } resume() { window.__acResume++; this.state = 'running'; return Promise.resolve(); } get currentTime() { return 0; } get destination() { return {}; }
  createOscillator() { return { frequency: {}, connect() {}, start() {}, stop() {} }; }
  createGain() { return { gain: { setValueAtTime() {} }, connect() {} }; } close() { return Promise.resolve(); } };
window.webkitAudioContext = window.AudioContext;`;

const YT_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|ytimg\.com|googlevideo\.com|ggpht\.com)$/;
const swMs = (t) => { const m = /^(\d+):(\d\d)\.(\d\d)$/.exec(t.trim()); return m ? (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3]) * 10 : NaN; };
const tmMs = (t) => { const m = /^(\d+):(\d\d)$/.exec(t.trim()); return m ? (Number(m[1]) * 60 + Number(m[2])) * 1000 : NaN; };

export async function timerTests(only = []) {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const guards = [env.guard];
  const ctxs = [];
  const nets = [];
  const counter = passCounter();
  const { ok, eq } = counter;
  const errors = [];
  const consoles = [];
  async function until(fn, msg, ms = 8000) {
    const t0 = Date.now();
    let last;
    for (;;) {
      try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
      if (Date.now() - t0 > ms) throw new Error(`기다리다 시간 초과: ${msg} (마지막 값: ${JSON.stringify(last)})`);
      await sleep(25);
    }
  }

  // ── 브라우저 도우미 ──
  async function newCtx(opts = {}) {
    // board: true 면 관리자 페이지에 비밀번호를 저장해 둔 기기처럼(timer.html 은 이것을 읽지 않아야 함)
    // ctx.net: 이 context 가 보낸 mp3 요청·유튜브 쪽 요청(guard 가 막기 전에 request 이벤트로 셈)
    const { board = false, init = null, realAudio = false, ...rest } = opts; // realAudio: 가짜 audio 를 안 깔고 실제 HTMLMediaElement(시나리오 17 만; 파일 요청은 route 로 404)
    const { ctx, guard } = await guardedContext(env.browser, server.url, rest);
    guards.push(guard);
    ctx.net = { mp3: [], yt: [] };
    nets.push(ctx.net);
    ctx.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.endsWith('.mp3')) ctx.net.mp3.push(u.pathname);
      if (YT_HOST.test(u.hostname) || /youtube|googlevideo|ytimg/i.test(u.hostname)) ctx.net.yt.push(u.href);
    });
    await ctx.addInitScript(FAKE_AC);
    if (!realAudio) await ctx.addInitScript(FAKE_AUDIO);
    if (init) await ctx.addInitScript(init);
    if (board) await rememberAdmin(ctx);
    ctxs.push(ctx);
    return ctx;
  }
  const watch = (page) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => consoles.push(m.text())); };
  // timer.html 을 열고 본 화면이 뜰 때까지 기다림(비밀번호 없음). clock: 가짜 시계를 깔고 멈춰 둠(runFor 로만 흐름)
  async function openTimer(ctx, { clock = false } = {}) {
    const page = await ctx.newPage();
    watch(page);
    if (clock) await page.clock.install();
    await page.goto(`${server.url}/timer.html`);
    await page.locator('#timerApp').waitFor({ timeout: 10000 });
    if (clock) await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500); // 이 뒤로는 runFor/fastForward 로만 시간이 감
    return page;
  }
  const closeAll = async () => { for (const c of ctxs.splice(0)) await c.close().catch(() => {}); };
  const txt = (page, id) => tid(page, id).innerText();
  const showTab = (page, t) => tid(page, `timer-tab-${t}`).click(); // 'sw' | 'tm'. 클릭하면 localStorage 에 기억되므로 같은 context 의 다음 페이지는 그 탭으로 열림
  const calls = (page, fn) => page.evaluate((x) => window.__audioCalls.filter((c) => c.fn === x), fn);
  const tick = (page) => page.evaluate(() => window.__timer.tick());
  const swNow = async (page) => { await tick(page); return page.evaluate(() => window.__timer.sw()); };
  const tmNow = async (page) => { await tick(page); return page.evaluate(() => window.__timer.tm()); };
  async function setTm(page, min, sec) {
    await tid(page, 'timer-tm-min').fill(String(min));
    await tid(page, 'timer-tm-sec').fill(String(sec));
    await tid(page, 'timer-tm-sec').blur();
  }

  const scenarios = {};

  // ── 1. 비밀번호 없이 열림: 입구·잠그기 없음, DB 호출 0건 ──
  scenarios[1] = async () => {
    // 관리자 페이지에 저장된 비밀번호가 없는 새 브라우저에서도 바로 열림
    const ctx = await newCtx({});
    const base = server.calls.length;
    const page = await openTimer(ctx);
    await page.waitForTimeout(500);
    const d = await page.evaluate(() => ({
      n: ['#timerApp', '#swCard', '#tmCard', '#bgmCard', '#swDisplay', '#tmDisplay', '#bgmAudio'].map((x) => document.querySelectorAll(x).length),
      gone: ['#loginView', '#code', '#loginBtn', '#reconnectBtn', '#gateInfo', '#loginErr', '#lockBtn', '[data-testid="timer-lock"]', 'input[type=password]', 'template#appTpl'].map((x) => document.querySelectorAll(x).length),
      html: document.documentElement.outerHTML,
      keys: [...Object.keys(sessionStorage), ...Object.keys(localStorage)],
      gate: typeof window.__timer.gate, sw: window.__timer.sw(), view: document.querySelector('#stage').dataset.view,
    }));
    eq(d.n, [1, 1, 1, 1, 1, 1, 1], '[열림] 비밀번호 없이 열자마자 본 화면(#timerApp·스톱워치·타이머·브금 독·#bgmAudio)이 1개씩');
    eq(d.gone, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], '[열림] 입구(#loginView·비밀번호 칸·들어가기·다시 연결)·잠그기 단추·password 입력·appTpl 템플릿이 DOM 에 0개');
    eq([/관리자 비밀번호|담당자 확인|잠그기/.test(d.html), d.keys.some((k) => /gate/.test(k)), d.gate, d.view], [false, false, 'undefined', 'app'], '[열림] 화면에 비밀번호·잠그기 글자가 없고 저장소에 timer-gate 가 없음·__timer.gate 없음');
    ok(d.sw && d.sw.running === false, '[열림] 열자마자 스톱워치가 동작 가능한 상태(__timer.sw())');
    eq([ctx.net.mp3.length, await page.locator('audio').count(), server.calls.length - base], [0, 1, 0], '[열림] mp3 요청 0건(preload=none)·audio 1개·대리 서버(DB) 호출 0건(board_state 도 없음)');
    // 새로 고침·새 탭도 그대로 바로 열림
    await page.reload();
    await page.locator('#timerApp').waitFor({ timeout: 10000 });
    const other = await openTimer(ctx);
    eq([await page.locator('#lockBtn').count(), await other.locator('#timerApp').isVisible(), await other.locator('#loginView').count(), server.calls.length - base], [0, true, 0, 0], '[열림] 새로 고침·같은 브라우저의 새 탭도 바로 열림·DB 호출 0건');
    await other.close();
    await page.close();

    // timer.html noindex
    const rawTimer = await (await fetch(`${server.url}/timer.html`)).text();
    ok(/<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(rawTimer), '[timer.html] <meta name="robots" content="noindex"> 가 있음');
    ok(!/youtube|iframe_api/i.test(rawTimer), '[timer.html] 문서 원문에 유튜브 글자·스크립트 주소가 없음');

    // 관리자 페이지: timer.js·timer.css 없이 #timerLink(→ timer.html)만, #scoreLink 바로 뒤
    const rawBoard = await (await fetch(`${server.url}/board.html`)).text();
    ok(!/timer\.js|timer\.css|timerApp|__timer|swDisplay|iframe_api|bgmAudio/.test(rawBoard), '[관리자 페이지] board.html 에 timer.js·timer.css·스톱워치 요소·유튜브 글자가 없음');
    const bp = await (await newCtx({ board: true })).newPage();
    watch(bp);
    await bp.goto(`${server.url}/board.html`);
    await bp.locator('#timerLink').waitFor({ state: 'attached', timeout: 10000 });
    eq([await bp.locator('#timerApp').count(), await bp.locator('script[src*="timer"]').count(), await bp.locator('link[href*="timer"]').count(), await bp.evaluate(() => typeof window.__timer)], [0, 0, 0, 'undefined'], '[관리자 페이지] #timerApp·timer 스크립트·timer 스타일 링크·__timer 가 없음');
    const tl = bp.locator('#timerLink');
    eq([await tl.count(), await tl.getAttribute('href'), await tl.evaluate((e) => e.tagName), await tl.evaluate((e) => e.classList.contains('admin-only')), await bp.locator('#scoreLink + #timerLink').count()], [1, 'timer.html', 'A', true, 1], '[관리자 페이지] #timerLink 는 timer.html 을 가리키는 admin-only 링크 하나이고 #scoreLink 바로 뒤');
    await bp.locator('#bar').waitFor({ state: 'visible', timeout: 10000 });
    ok(await tl.isVisible(), '[관리자 페이지] 비밀번호를 넣어 둔 관리자에게는 스톱워치·타이머 링크가 보임');
    await Promise.all([bp.waitForURL(/timer\.html/), tl.click()]);
    await bp.locator('#timerApp').waitFor({ timeout: 10000 });
    eq([await bp.locator('#loginView').count(), await bp.locator('#lockBtn').count()], [0, 0], '[관리자 페이지] 링크를 눌러 들어가면 입구 없이 바로 본 화면');
    await bp.close();
    const np = await (await newCtx({})).newPage();
    watch(np);
    await np.goto(`${server.url}/board.html`);
    await np.locator('#code').waitFor({ timeout: 10000 });
    await np.waitForTimeout(500);
    eq(await np.locator('#timerLink').isVisible(), false, '[관리자 페이지] 비밀번호 화면에서는 스톱워치 링크가 안 보임');
    await np.goto(`${server.url}/timer.html`);
    await np.locator('#timerApp').waitFor({ timeout: 10000 });
    eq([await np.locator('#loginView').count(), await np.locator('#lockBtn').count()], [0, 0], '[관리자 페이지] 비밀번호 없이 주소로 열어도 입구 없이 바로 본 화면');
    await np.close();
    // 프로젝터 보기(?tv=1)에서는 링크가 숨겨짐
    const tvp = await (await newCtx({ board: true })).newPage();
    watch(tvp);
    await tvp.goto(`${server.url}/board.html?tv=1`);
    await tvp.locator('#timerLink').waitFor({ state: 'attached', timeout: 10000 });
    await tvp.waitForTimeout(500);
    eq(await tvp.locator('#timerLink').isVisible(), false, '[관리자 페이지] 프로젝터 보기(?tv=1)에서는 스톱워치 링크가 숨겨짐');
    await tvp.close();

    // 다른 화면에는 timer 링크·스크립트 없음
    const ctx3 = await newCtx({});
    for (const f of ['index.html', 'draw.html', 'score.html']) {
      const p = await ctx3.newPage();
      watch(p);
      const res = await p.goto(`${server.url}/${f}`);
      const html = await (await fetch(`${server.url}/${f}`)).text();
      ok(res.status() === 200 && !/timer\.js|timer\.css|timer\.html|timerLink|timerApp|__timer/.test(html), `[다른 화면] ${f} 에 timer.js·timer.css·timer.html 링크·#timerApp 글자가 없음`);
      eq([await p.locator('a[href*="timer"]').count(), await p.locator('script[src*="timer"]').count(), await p.evaluate(() => typeof window.__timer)], [0, 0, 'undefined'], `[다른 화면] ${f} 에 timer 링크·스크립트·__timer 가 없음`);
      await p.close();
    }
    eq(ctx.net.yt, [], '[열림] 유튜브 쪽 요청 0건');
  };

  // ── 2. 스톱워치 ──
  scenarios[2] = async () => {
    const page = await openTimer(await newCtx(), { clock: true });
    const D = (await txt(page, 'timer-sw-display')).trim();
    ok(/^\d\d:\d\d\.\d\d$/.test(D) && D === '00:00.00', `[스톱워치] 처음 표시는 00:00.00(형식 MM:SS.cc): "${D}"`);
    // page.clock 과 performance.now() 연동
    const n0 = await page.evaluate(() => window.__timer.now());
    await page.clock.runFor(1000);
    const n1 = await page.evaluate(() => window.__timer.now());
    ok(Math.abs(n1 - n0 - 1000) < 5, `[시계] page.clock.runFor(1000) 에 __timer.now() 가 ${(n1 - n0).toFixed(1)}ms 움직임(performance.now 와 연동)`);
    eq([(await txt(page, 'timer-sw-display')).trim(), await tid(page, 'timer-sw-toggle').innerText(), await tid(page, 'timer-sw-lap').isDisabled()], ['00:00.00', '시작', true], '[스톱워치] 시작 전에는 시간이 안 흐르고 단추는 "시작"·랩은 못 누름');
    // 시작 → 증가
    await tid(page, 'timer-sw-toggle').click();
    await page.clock.runFor(1230);
    let s = await swNow(page);
    ok(s.running && Math.abs(s.elapsedMs - 1230) < 20, `[스톱워치] 시작 후 1.23초: 경과 ${s.elapsedMs.toFixed(0)}ms`);
    ok(Math.abs(swMs(await txt(page, 'timer-sw-display')) - 1230) <= 20, `[스톱워치] 표시도 1.23초 근처: "${(await txt(page, 'timer-sw-display')).trim()}"`);
    eq([await tid(page, 'timer-sw-toggle').innerText(), await tid(page, 'timer-sw-lap').isDisabled()], ['멈춤', false], '[스톱워치] 달리는 중: 단추 "멈춤"·랩 누를 수 있음');
    // 랩 두 번: 최근 것이 위
    await tid(page, 'timer-sw-lap').click();
    await page.clock.runFor(500);
    await tid(page, 'timer-sw-lap').click();
    const items = await tid(page, 'timer-sw-lap-item').allInnerTexts();
    const totals = items.map((t) => swMs(/누적 (\d+:\d\d\.\d\d)/.exec(t)?.[1] ?? ''));
    ok(items.length === 2 && totals[0] > totals[1] && Math.abs(totals[0] - 1730) < 30 && Math.abs(totals[1] - 1230) < 30, `[랩] 두 번 누르면 두 줄, 최근 것이 위: ${JSON.stringify(items)}`);
    ok((await swNow(page)).laps.length === 2, '[랩] 상태에도 랩 2개');
    eq(await page.locator('[data-testid="timer-sw-laps"] > li').evaluateAll((l) => l.map((e) => e.value)), [2, 1], '[랩] 최근 랩이 위에 있어도 번호는 최신이 가장 큼(2, 1)');
    await tid(page, 'timer-sw-lap').click();
    eq(await page.locator('[data-testid="timer-sw-laps"] > li').evaluateAll((l) => l.map((e) => e.value)), [3, 2, 1], '[랩] 세 번째 랩은 맨 위에 3 번');
    // 멈춤: 값 고정
    await tid(page, 'timer-sw-toggle').click();
    const v1 = (await swNow(page)).elapsedMs;
    const d1 = (await txt(page, 'timer-sw-display')).trim();
    await page.clock.runFor(2000);
    const s2 = await swNow(page);
    eq([s2.running, s2.elapsedMs, (await txt(page, 'timer-sw-display')).trim(), await tid(page, 'timer-sw-toggle').innerText(), await tid(page, 'timer-sw-lap').isDisabled()], [false, v1, d1, '이어서', true], '[스톱워치] 멈추면 2초가 지나도 값 고정·단추 "이어서"·랩 못 누름');
    // 이어서
    await tid(page, 'timer-sw-toggle').click();
    await page.clock.runFor(1000);
    s = await swNow(page);
    ok(s.running && Math.abs(s.elapsedMs - v1 - 1000) < 20, `[스톱워치] 이어서: 멈춘 값에서 1초 더(${(s.elapsedMs - v1).toFixed(0)}ms)`);
    // 분 자리: 1분 넘김은 빨리 감기 한 번으로
    await page.clock.fastForward(65000);
    s = await swNow(page);
    ok(Math.abs(swMs(await txt(page, 'timer-sw-display')) - s.elapsedMs) <= 20 && s.elapsedMs > 65000, `[스톱워치] 65초 건너뛰어도 표시가 경과와 맞음: "${(await txt(page, 'timer-sw-display')).trim()}"`);
    // 초기화
    await tid(page, 'timer-sw-reset').click();
    s = await swNow(page);
    eq([(await txt(page, 'timer-sw-display')).trim(), await tid(page, 'timer-sw-lap-item').count(), s.running, s.elapsedMs, s.laps.length, await tid(page, 'timer-sw-toggle').innerText()], ['00:00.00', 0, false, 0, 0, '시작'], '[스톱워치] 초기화: 00:00.00·랩 비움·멈춤·단추 "시작"');
    await page.clock.runFor(1000);
    eq((await swNow(page)).elapsedMs, 0, '[스톱워치] 초기화 뒤에는 시간이 흘러도 0');
  };

  // ── 3. 타이머 ──
  scenarios[3] = async () => {
    const page = await openTimer(await newCtx(), { clock: true });
    await showTab(page, 'tm');
    const disp = async () => (await txt(page, 'timer-tm-display')).trim();
    const min = tid(page, 'timer-tm-min'), sec = tid(page, 'timer-tm-sec');
    let t;
    // 빠른 단추·직접 입력
    eq([await disp(), await min.inputValue(), await sec.inputValue()], ['05:00', '5', '0'], '[타이머] 처음 5분');
    await tid(page, 'timer-tm-preset-1').click();
    eq([await min.inputValue(), await sec.inputValue(), await disp()], ['1', '0', '01:00'], '[타이머] 1분 단추 → 입력칸 1·0, 표시 01:00');
    await tid(page, 'timer-tm-preset-10').click();
    eq([await min.inputValue(), await disp()], ['10', '10:00'], '[타이머] 10분 단추');
    await min.fill('');
    await min.pressSequentially('a1b2');
    eq(await min.inputValue(), '12', '[타이머] 분 칸: 숫자 아닌 글자("a","b")는 지워짐');
    await sec.fill('');
    await sec.pressSequentially('7x5');
    await sec.blur();
    eq([await sec.inputValue(), await disp()], ['59', '12:59'], '[타이머] 초 75 는 59 로 보정, 표시 12:59');
    // 0분 0초로 시작: 시작하지 않고 짧은 안내(몇 초 뒤·값이 바뀌면 사라짐)
    const hint = tid(page, 'timer-tm-hint');
    eq([await hint.getAttribute('role'), (await hint.innerText()).trim()], ['status', ''], '[타이머] 안내 칸(role=status)은 처음엔 비어 있음');
    await setTm(page, 0, 0);
    await tid(page, 'timer-tm-toggle').click();
    t = await tmNow(page);
    eq([(await hint.innerText()).trim(), t.running, await tid(page, 'timer-tm-toggle').innerText()], ['시간을 넣어 주세요', false, '시작'], '[타이머] 0분 0초에서 시작을 누르면 "시간을 넣어 주세요" 안내가 뜨고 시작하지 않음');
    await page.clock.runFor(3500);
    eq((await hint.innerText()).trim(), '', '[타이머] 안내는 몇 초 뒤 사라짐');
    await tid(page, 'timer-tm-toggle').click();
    ok((await hint.innerText()).trim() !== '', '[타이머] 다시 누르면 안내가 다시 뜸');
    await tid(page, 'timer-tm-preset-1').click();
    eq((await hint.innerText()).trim(), '', '[타이머] 값을 바꾸면(빠른 단추) 안내가 바로 사라짐');
    await setTm(page, 0, 0);
    await tid(page, 'timer-tm-toggle').click();
    await sec.pressSequentially('3');
    eq((await hint.innerText()).trim(), '', '[타이머] 값을 바꾸면(직접 입력) 안내가 바로 사라짐');
    await setTm(page, 0, 3);
    eq([await min.inputValue(), await sec.inputValue(), await disp()], ['0', '3', '00:03'], '[타이머] 0분 3초 → 00:03');
    // 시작 → 감소
    await tid(page, 'timer-tm-toggle').click();
    await page.clock.runFor(1000);
    t = await tmNow(page);
    ok(t.running && Math.abs(t.remainingMs - 2000) < 20 && (await disp()) === '00:02', `[타이머] 시작 1초 뒤 남은 ${t.remainingMs.toFixed(0)}ms, 표시 ${await disp()}`);
    eq([await tid(page, 'timer-tm-toggle').innerText(), await min.isDisabled(), await sec.isDisabled(), await tid(page, 'timer-tm-preset-5').isDisabled()], ['멈춤', true, true, true], '[타이머] 달리는 중: 단추 "멈춤"·입력칸·빠른 단추 잠김');
    // 멈춤 → 값 고정
    await tid(page, 'timer-tm-toggle').click();
    const rem = (await tmNow(page)).remainingMs;
    await page.clock.runFor(5000);
    t = await tmNow(page);
    eq([t.running, t.remainingMs, t.finished, await disp(), await tid(page, 'timer-tm-toggle').innerText()], [false, rem, false, '00:02', '이어서'], '[타이머] 멈추면 5초가 지나도 남은 시간 고정·"이어서"');
    // 이어서
    await tid(page, 'timer-tm-toggle').click();
    await page.clock.runFor(1000);
    t = await tmNow(page);
    ok(t.running && Math.abs(t.remainingMs - (rem - 1000)) < 20 && (await disp()) === '00:01', `[타이머] 이어서 1초 뒤 남은 ${t.remainingMs.toFixed(0)}ms, 표시 ${await disp()}`);
    // 임박 표시: 30초 전 없음 → 30초부터 soon → 10초부터 초마다 0/1 → 초기화하면 없음
    await tid(page, 'timer-tm-reset').click();
    await setTm(page, 0, 40);
    await tid(page, 'timer-tm-toggle').click();
    const low = [];
    for (const ms of [1000, 9000, 20000, 1000]) { await page.clock.runFor(ms); await tick(page); low.push(await tid(page, 'timer-tm-display').getAttribute('data-low')); }
    await tid(page, 'timer-tm-reset').click();
    low.push(await tid(page, 'timer-tm-display').getAttribute('data-low'));
    eq(low, [null, 'soon', '0', '1', null], '[타이머] 임박 표시 data-low(남은 39·30·10·9초, 초기화)');
    await setTm(page, 0, 3);
    await tid(page, 'timer-tm-toggle').click();
    // 초기화
    await tid(page, 'timer-tm-reset').click();
    t = await tmNow(page);
    eq([t.running, await disp(), await tid(page, 'timer-tm-display').getAttribute('data-state'), await min.isDisabled(), await tid(page, 'timer-tm-toggle').innerText()], [false, '00:03', 'idle', false, '시작'], '[타이머] 초기화: 입력한 값(00:03)으로 돌아가고 입력칸 풀림');
    // 0 이 되면 종료(한 번만), 다시 시작 가능
    await tid(page, 'timer-tm-toggle').click();
    await page.clock.runFor(3100);
    t = await tmNow(page);
    eq([await tid(page, 'timer-tm-display').getAttribute('data-state'), await tid(page, 'timer-tm-done').isVisible(), (await txt(page, 'timer-tm-done')).trim(), t.finished, t.running, t.remainingMs, await disp()], ['done', true, '시간 종료', true, false, 0, '00:00'], '[타이머] 0 이 되면 done·"시간 종료"·finished·멈춤·00:00');
    await page.clock.runFor(3000);
    t = await tmNow(page);
    eq([t.finished, t.remainingMs, await tid(page, 'timer-tm-done').isVisible()], [true, 0, true], '[타이머] 종료 뒤 더 흘러도 그대로(종료 처리는 한 번)');
    eq(await tid(page, 'timer-tm-toggle').innerText(), '시작', '[타이머] 종료 뒤 단추는 "시작"(다시 시작 가능)');
    await tid(page, 'timer-tm-toggle').click();
    await page.clock.runFor(1000);
    t = await tmNow(page);
    ok(t.running && !t.finished && !(await tid(page, 'timer-tm-done').isVisible()) && Math.abs(t.remainingMs - 2000) < 20, `[타이머] 다시 시작: 종료 표시가 사라지고 남은 ${t.remainingMs.toFixed(0)}ms`);
    // 탭이 숨은 동안(타이머가 안 돎) 큰 시간이 건너뛰어도 시작 시각 차이로 맞음
    await tid(page, 'timer-tm-reset').click();
    await tid(page, 'timer-tm-preset-10').click();
    await tid(page, 'timer-tm-toggle').click();
    await page.clock.fastForward(250000);
    t = await tmNow(page);
    ok(Math.abs(t.remainingMs - 350000) < 50 && (await disp()) === '05:50', `[타이머] 250초를 한 번에 건너뛰어도 남은 ${t.remainingMs.toFixed(0)}ms(≈350000), 표시 ${await disp()}(횟수를 세지 않음)`);
    await page.clock.fastForward(400000);
    t = await tmNow(page);
    eq([t.finished, t.remainingMs, await tid(page, 'timer-tm-display').getAttribute('data-state')], [true, 0, 'done'], '[타이머] 남은 시간보다 크게 건너뛰면 종료 상태');
  };

  // ── 4. 브금 켜기·끄기 ──
  scenarios[4] = async () => {
    const ctx = await newCtx();
    const p = await openTimer(ctx, { clock: true });
    const btn = tid(p, 'timer-bgm-toggle');
    const state = async () => [await btn.getAttribute('aria-pressed'), (await btn.innerText()).includes('🔊') ? '🔊' : (await btn.innerText()).includes('🔇') ? '🔇' : '?'];
    eq([await p.locator('#bgmAudio').count(), ctx.net.mp3.length], [1, 0], '[브금] 열린 뒤 #bgmAudio 1개, 켜기 전에는 mp3 요청 0건(preload=none)');
    // 처음엔 꺼짐
    eq([await state(), (await calls(p, 'play')).length, await p.evaluate(() => window.__timer.bgm().on)], [['false', '🔇'], 0, false], '[브금] 처음엔 꺼짐(aria-pressed=false·🔇), play 호출 0건');
    // 꺼짐일 때 타이머 종료음은 AudioContext 를 안 만듦
    await showTab(p, 'tm');
    await setTm(p, 0, 1);
    await tid(p, 'timer-tm-toggle').click();
    await p.clock.runFor(1500);
    eq([(await tmNow(p)).finished, await p.evaluate(() => window.__ac)], [true, 0], '[브금] 꺼짐일 때 타이머가 끝나도 AudioContext 를 만들지 않음');
    // 켜기
    await btn.click();
    eq(await state(), ['true', '🔊'], '[브금] 누르면 켜짐(aria-pressed=true·🔊)');
    eq([(await calls(p, 'play')).length, (await calls(p, 'load')).length, (await p.evaluate(() => window.__timer.audio())).paused], [1, 0, false], '[브금] 켜면 play 가 한 번 불리고(load 는 안 부름), 재생 중(paused=false)');
    // 끄기 = 멈춤
    await btn.click();
    eq([await state(), (await calls(p, 'pause')).length, (await calls(p, 'play')).length, (await p.evaluate(() => window.__timer.audio())).paused], [['false', '🔇'], 1, 1, true], '[브금] 다시 누르면 꺼짐(🔇), pause 한 번·paused=true');
    // 또 켜기(이어서: load 없이 play 만)
    await btn.click();
    eq([await state(), (await calls(p, 'play')).length, (await calls(p, 'load')).length], [['true', '🔊'], 2, 0], '[브금] 또 누르면 켜짐(이어서: play 한 번 더·load 안 부름)');
    // 켜진 채 타이머 종료음: AudioContext 한 번만
    await tid(p, 'timer-tm-reset').click();
    await tid(p, 'timer-tm-toggle').click();
    await p.clock.runFor(1500);
    await p.clock.runFor(3000);
    eq([await p.evaluate(() => window.__ac), await p.evaluate(() => window.__acResume)], [1, 1], '[브금] 켜진 채 타이머가 끝나면 종료음용 AudioContext 를 한 번만 만들고, suspended 라 resume() 도 부름');
    // 화면에 재생기가 없음
    const m = await p.evaluate(() => { const a = document.getElementById('bgmAudio'); return { iframe: document.querySelectorAll('iframe').length, video: document.querySelectorAll('video').length, controls: a.controls, attr: a.hasAttribute('controls'), shown: a.getClientRects().length }; });
    eq(m, { iframe: 0, video: 0, controls: false, attr: false, shown: 0 }, '[브금] 화면에 iframe·video 가 없고 audio 에 controls 가 없으며 그려지지 않음');
    // 스톱워치는 정상
    await showTab(p, 'sw');
    await tid(p, 'timer-sw-toggle').click();
    await p.clock.runFor(500);
    ok(Math.abs((await swNow(p)).elapsedMs - 500) < 20, '[브금] 브금이 켜져 있어도 스톱워치가 정상');
    eq([ctx.net.mp3.length, ctx.net.yt.length, guards[guards.length - 1].blocked], [0, 0, []], '[브금] 가짜 audio 라 mp3 요청 0건·유튜브 요청 0건·guard 가 막은 외부 요청 0건');
  };

  // ── 5. 화면 크기: 탭마다 따로 ──
  // 눌러야 하는 것·넘침·독 겹침을 한 번에 재서 문제를 문장으로 모아 돌려줌(어디가 몇 px 넘쳤는지). 보이는 탭 하나만 잰다
  const measure = (page, strict) => page.evaluate((strictRoom) => {
    const out = [], vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const px = (n) => Math.round(n * 10) / 10;
    const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const $ = (s) => document.querySelector(s);
    const panel = $('[role="tabpanel"]:not([hidden])'), name = panel.id === 'swCard' ? '스톱워치' : '타이머';
    const disp = panel.querySelector('.big'), P = panel.getBoundingClientRect();
    const sw = document.documentElement.scrollWidth;
    if (sw > vw) out.push(`가로 넘침: scrollWidth ${sw} > clientWidth ${vw}(${sw - vw}px)`);
    const r = disp.getBoundingClientRect(), fs = parseFloat(getComputedStyle(disp).fontSize);
    if (disp.scrollWidth > disp.clientWidth) out.push(`${name} 숫자가 자기 상자 밖으로 ${disp.scrollWidth - disp.clientWidth}px 넘침`);
    if (r.right > P.right + 0.5 || r.left < P.left - 0.5) out.push(`${name} 숫자 상자가 칸을 벗어남`);
    out.push(`#info ${name} 숫자 글자 ${px(fs)}px`);
    if (panel.scrollWidth > panel.clientWidth) out.push(`${name} 칸 안 내용이 ${panel.scrollWidth - panel.clientWidth}px 넘침`);
    for (const b of document.querySelectorAll('#stage button, #stage a.btn')) {
      if (!vis(b)) continue;
      const h = b.getBoundingClientRect().height;
      if (h < 43.5) out.push(`단추 "${(b.textContent || '').trim().slice(0, 12)}" 높이 ${px(h)}px < 44`);
    }
    for (const i of document.querySelectorAll('#stage input')) if (vis(i) && parseFloat(getComputedStyle(i).fontSize) < 16) out.push(`입력칸 #${i.id} 글자 < 16`);
    const doc = document.documentElement.scrollHeight;
    out.push(`#info 문서 높이 ${doc}px / 화면 높이 ${vh}px`);
    // 화면에 재생기 없음
    const a = $('#bgmAudio');
    if (document.querySelectorAll('iframe, video').length) out.push('화면에 iframe 또는 video 가 있음');
    if (a.controls || a.hasAttribute('controls') || a.getClientRects().length) out.push('audio 가 보이거나 controls 가 있음');
    // 독: 머리 줄 안, 탭·숫자·단추를 안 가림
    const dock = $('#bgmCard'), D = dock.getBoundingClientRect(), T = $('.top').getBoundingClientRect(), TB = $('.tabs').getBoundingClientRect();
    if (D.left < T.left - 0.5 || D.right > T.right + 0.5 || D.top < T.top - 0.5 || D.bottom > T.bottom + 0.5) out.push(`독이 머리 줄 밖(독 ${px(D.top)}~${px(D.bottom)} / 머리 ${px(T.top)}~${px(T.bottom)})`);
    if (vw >= 1100) {
      const h1 = $('.top h1').getBoundingClientRect(), tr = $('.top-r').getBoundingClientRect();
      if (h1.right > D.left + 0.5 || D.right > tr.left + 0.5) out.push('독이 제목과 관리자 페이지 링크 사이에 있지 않음');
    } else if (D.bottom > TB.top + 0.5 || D.bottom > P.top + 0.5) out.push(`독이 탭·패널 위에 있지 않음(독 아래 ${px(D.bottom)} / 탭 위 ${px(TB.top)})`);
    const targets = [['스톱워치 탭', $('#tabSw')], ['타이머 탭', $('#tabTm')], [`${name} 숫자`, disp], ...[...panel.querySelectorAll('button')].map((b) => [`단추 "${b.textContent.trim().slice(0, 8)}"`, b])];
    for (const [n, e] of targets) {
      const q = e.getBoundingClientRect();
      if (q.left < D.right - 0.5 && D.left < q.right - 0.5 && q.top < D.bottom - 0.5 && D.top < q.bottom - 0.5) out.push(`독이 ${n} 와 겹침`);
      const x = q.left + q.width / 2, y = q.top + q.height / 2;
      const hit = x >= 0 && y >= 0 && x < vw && y < vh ? document.elementFromPoint(x, y) : null;
      if (hit && dock.contains(hit)) out.push(`독이 ${n} 가운데를 가림`);
    }
    if (strictRoom) {
      if (doc > vh + 2) out.push(`세로 스크롤: 문서 높이 ${doc}px > 화면 높이 ${vh}px(${doc - vh}px 넘침)`);
      for (const [n, e] of [...targets, ['독', dock]]) {
        const q = e.getBoundingClientRect();
        if (q.top < -0.5 || q.bottom > vh + 0.5 || q.height < 1) out.push(`${n} 가 화면 안에 다 안 들어옴(위 ${px(q.top)}px·아래 ${px(q.bottom)}px / 화면 ${vh}px)`);
      }
    }
    return out;
  }, strict);
  const bad = (rows) => rows.filter((x) => !x.startsWith('#info'));
  const info = (rows) => rows.filter((x) => x.startsWith('#info')).map((x) => x.slice(6)).join(' · ');
  const VPS = [
    { name: '1920×1080', viewport: { width: 1920, height: 1080 }, strict: true },
    { name: '1366×768', viewport: { width: 1366, height: 768 }, strict: true },
    { name: '1280×720', viewport: { width: 1280, height: 720 }, strict: true },
    { name: '390px 휴대폰', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  ];
  scenarios[5] = async () => {
    for (const { name, viewport, strict, ...mob } of VPS) {
      const ctx = await newCtx({ viewport, ...mob });
      const page = await openTimer(ctx);
      await page.waitForTimeout(200);
      for (const t of ['sw', 'tm']) {
        await showTab(page, t);
        const rows = await measure(page, !!strict);
        const probs = bad(rows);
        const fs = Number((/숫자 글자 ([\d.]+)px/.exec(info(rows)) || [])[1]);
        if (strict && fs < 80) probs.push(`숫자 글자 ${fs}px < 80`);
        eq(probs, [], `[${name}·${t === 'sw' ? '스톱워치' : '타이머'} 탭] 처음 상태(${info(rows)})`);
        // 브금 안내(불러오지 못했어요)가 떠 있어도 한 화면·독이 안 가림
        await page.evaluate(() => { window.__audioMode = 'error'; });
        if (t === 'sw') { await tid(page, 'timer-bgm-toggle').click(); await until(async () => /불러오지 못했어요/.test(await txt(page, 'timer-bgm-msg')), '브금 오류 안내'); }
        const rows2 = await measure(page, !!strict);
        eq(bad(rows2), [], `[${name}·${t === 'sw' ? '스톱워치' : '타이머'} 탭] 브금 오류 안내가 있을 때도 괜찮음(${info(rows2)})`);
      }
      await ctx.close();
    }
  };

  // ── 6. 브라우저 탭 두 개는 서로 안 간섭 ──
  scenarios[6] = async () => {
    const ctx = await newCtx();
    const A = await openTimer(ctx), B = await openTimer(ctx);
    await tid(A, 'timer-sw-toggle').click();
    await tid(A, 'timer-bgm-toggle').click();
    await showTab(B, 'tm');
    await tid(B, 'timer-tm-preset-1').click();
    await tid(B, 'timer-tm-toggle').click();
    await A.waitForTimeout(400);
    const a = await A.evaluate(() => ({ sw: window.__timer.sw(), tm: window.__timer.tm(), bgm: window.__timer.bgm(), tab: window.__timer.tab() }));
    const b = await B.evaluate(() => ({ sw: window.__timer.sw(), tm: window.__timer.tm(), bgm: window.__timer.bgm(), tab: window.__timer.tab() }));
    eq([a.sw.running, a.tm.running, a.bgm.on, a.tab], [true, false, true, 'sw'], '[두 탭] A: 스톱워치 달림·타이머 안 돎·브금 켬·스톱워치 탭');
    eq([b.sw.running, b.sw.elapsedMs, b.tm.running, b.bgm.on, b.tab], [false, 0, true, false, 'tm'], '[두 탭] B: 스톱워치 0·타이머만 돎·브금 꺼짐(A 의 것이 안 옮겨 옴)·타이머 탭');
    ok(a.sw.elapsedMs > 100 && b.tm.remainingMs < 60000, '[두 탭] 각자 시간이 흐름');
    eq([(await calls(B, 'play')).length, (await calls(A, 'play')).length], [0, 1], '[두 탭] 재생 호출은 A 쪽에서만');
    await showTab(B, 'sw');
    await tid(B, 'timer-sw-reset').click();
    ok((await A.evaluate(() => window.__timer.sw())).running, '[두 탭] B 에서 초기화해도 A 의 스톱워치는 계속');
  };

  // ── 7. 브금 실패: 안내·가짜 "켜짐" 없음·다시 누르면 재시도 ──
  scenarios[7] = async () => {
    const btn = (p) => tid(p, 'timer-bgm-toggle');
    const state = async (p) => [await btn(p).getAttribute('aria-pressed'), (await btn(p).innerText()).includes('🔊') ? '🔊' : '🔇'];
    const msgOf = async (p) => (await txt(p, 'timer-bgm-msg')).trim();
    const bgmOf = (p) => p.evaluate(() => window.__timer.bgm());
    const mode = (p, m) => p.evaluate((x) => { window.__audioMode = x; }, m);
    const n = async (p, fn) => (await calls(p, fn)).length;
    const swTmOk = async (p, label) => { // 스톱워치·타이머는 정상
      await showTab(p, 'sw');
      await tid(p, 'timer-sw-reset').click();
      await tid(p, 'timer-sw-toggle').click();
      await showTab(p, 'tm');
      await tid(p, 'timer-tm-reset').click();
      await setTm(p, 0, 5);
      await tid(p, 'timer-tm-toggle').click();
      await p.clock.runFor(500);
      const s = await swNow(p), t = await tmNow(p);
      ok(s.running && Math.abs(s.elapsedMs - 500) < 30 && t.running && Math.abs(t.remainingMs - 4500) < 30, `[${label}] 스톱워치·타이머는 정상으로 돎(스톱워치 ${s.elapsedMs.toFixed(0)}ms·타이머 남은 ${t.remainingMs.toFixed(0)}ms)`);
    };

    // (a) 자동 재생 제한(NotAllowedError)
    {
      const ctx = await newCtx();
      const p = await openTimer(ctx, { clock: true });
      await mode(p, 'notallowed');
      await btn(p).click();
      await until(async () => /시작하지 못했어요/.test(await msgOf(p)), 'NotAllowedError 안내');
      eq([await state(p), (await bgmOf(p)).on, (await bgmOf(p)).error, await n(p, 'play'), await n(p, 'load')], [['false', '🔇'], false, true, 1, 0], '[브금 실패] 재생이 거절되면 "시작하지 못했어요" 안내·꺼짐 유지·error·play 1번(load 안 함)');
      await swTmOk(p, '브금 거절');
      await mode(p, 'ok');
      await btn(p).click();
      await until(async () => (await msgOf(p)) === '', '안내 지워짐');
      eq([await state(p), (await bgmOf(p)).on, (await bgmOf(p)).error, await n(p, 'play'), await n(p, 'load')], [['true', '🔊'], true, false, 2, 0], '[브금 실패] 거절 뒤 다시 누르면 play 를 다시 해 켜지고 안내가 지워짐(load 는 안 부름)');
    }

    // (b) 파일 오류(error 이벤트 + NotSupportedError): 안내, 다시 누르면 load+play 재시도
    {
      const ctx = await newCtx();
      const p = await openTimer(ctx, { clock: true });
      await mode(p, 'error');
      await btn(p).click();
      await until(async () => /불러오지 못했어요/.test(await msgOf(p)), '파일 오류 안내');
      eq([await state(p), (await bgmOf(p)).on, (await bgmOf(p)).error, await n(p, 'play'), await n(p, 'load')], [['false', '🔇'], false, true, 1, 0], '[브금 오류] 파일을 못 불러오면 "불러오지 못했어요" 안내·꺼짐·error·play 1번');
      await swTmOk(p, '브금 오류');
      await btn(p).click(); // 아직 오류 모드: 재시도하지만 또 실패
      await until(async () => (await n(p, 'play')) === 2 && /불러오지 못했어요/.test(await msgOf(p)), '재시도 후 다시 실패');
      eq([await n(p, 'load'), await n(p, 'play'), await state(p)], [1, 2, ['false', '🔇']], '[브금 오류] 단추를 다시 누르면 load + play 로 재시도(또 실패하면 안내가 다시 뜨고 꺼짐)');
      await mode(p, 'ok');
      await btn(p).click();
      await until(async () => (await msgOf(p)) === '', '성공해 안내 지워짐');
      eq([await state(p), (await bgmOf(p)).error, await n(p, 'load'), await n(p, 'play')], [['true', '🔊'], false, 2, 3], '[브금 오류] 성공하면 켜짐·안내 지움·error false(load+play 다시)');
      // 켜진 뒤 error 이벤트만 와도(재생 중 파일 오류) 안내·꺼짐, 다시 누르면 load+play
      await p.evaluate(() => window.__audioFail());
      eq([await state(p), /불러오지 못했어요/.test(await msgOf(p)), (await bgmOf(p)).error], [['false', '🔇'], true, true], '[브금 오류] 켜진 뒤 error 이벤트가 오면 안내·꺼짐');
      await btn(p).click();
      await until(async () => (await msgOf(p)) === '', '재시도 성공');
      eq([await state(p), await n(p, 'load'), await n(p, 'play')], [['true', '🔊'], 3, 4], '[브금 오류] 그 뒤 다시 누르면 load + play');
    }

    // (c) 대기 중에 끄면 늦게 온 결과가 와도 꺼짐 유지(pause 다시)
    {
      const ctx = await newCtx();
      const p = await openTimer(ctx, { clock: true });
      await mode(p, 'pending');
      await btn(p).click();
      eq([await state(p), /불러오는 중/.test(await msgOf(p))], [['true', '🔊'], true], '[브금 대기] 대기 중에도 켜짐으로 보이고 "불러오는 중" 안내');
      await btn(p).click();
      eq([await state(p), await msgOf(p), await n(p, 'pause')], [['false', '🔇'], '', 1], '[브금 대기] 대기 중에 끄면 꺼짐·안내 지움·pause 1번');
      await p.evaluate(() => window.__audioPend.resolve());
      await p.waitForTimeout(100);
      eq([await state(p), (await bgmOf(p)).on, await n(p, 'pause'), (await p.evaluate(() => window.__timer.audio())).paused, await msgOf(p)], [['false', '🔇'], false, 2, true, ''], '[브금 대기] 끈 뒤 play 가 늦게 성공해도 꺼짐 유지·pause 다시 불림·paused=true');
      await btn(p).click(); // 다시 켜고 끄고, 이번엔 늦게 거절
      await btn(p).click();
      await p.evaluate(() => window.__audioPend.reject('NotAllowedError'));
      await p.waitForTimeout(100);
      eq([await state(p), await msgOf(p), (await bgmOf(p)).error], [['false', '🔇'], '', false], '[브금 대기] 끈 뒤 늦게 거절돼도 안내·error 가 안 생김(꺼짐 유지)');
    }

    // (d) "불러오는 중" 안내는 playing 이벤트에서 지워짐
    {
      const ctx = await newCtx();
      const p = await openTimer(ctx, { clock: true });
      await mode(p, 'pending');
      await btn(p).click();
      ok(/불러오는 중/.test(await msgOf(p)), '[브금 대기] 켠 직후 "불러오는 중이에요" 안내');
      await p.evaluate(() => window.__audioPlaying());
      eq([await msgOf(p), await state(p), (await bgmOf(p)).ready, (await bgmOf(p)).error], ['', ['true', '🔊'], true, false], '[브금 대기] playing 이벤트가 오면 안내가 지워지고 켜짐 유지·ready');
      await p.evaluate(() => window.__audioPend.resolve());
      await p.waitForTimeout(50);
      eq([await state(p), await msgOf(p)], [['true', '🔊'], ''], '[브금 대기] 그 뒤 play 가 성공해도 켜짐 그대로');
      eq([ctx.net.mp3.length, ctx.net.yt.length, guards[guards.length - 1].blocked], [0, 0, []], '[브금 대기] mp3·유튜브 요청·막힌 외부 요청 0건');
    }

    // (e) 바깥 원인(미디어 키·OS)으로 audio 가 멈추면 꺼짐으로 표시, 우리 쪽 끄기는 두 번 꺼지지 않음
    {
      const ctx = await newCtx();
      const p = await openTimer(ctx, { clock: true });
      const ext = () => p.evaluate(() => document.getElementById('bgmAudio').dispatchEvent(new Event('pause')));
      await btn(p).click();
      await p.waitForTimeout(50);
      eq([await state(p), await n(p, 'play')], [['true', '🔊'], 1], '[브금 바깥 멈춤] 켜면 켜짐·play 1번');
      await ext();
      eq([await state(p), (await bgmOf(p)).on, await msgOf(p)], [['false', '🔇'], false, ''], '[브금 바깥 멈춤] 켜진 채 바깥 pause 이벤트가 오면 꺼짐 표시(aria-pressed=false·🔇)');
      await btn(p).click();
      await p.waitForTimeout(50);
      eq([await state(p), await n(p, 'play'), await n(p, 'load')], [['true', '🔊'], 2, 0], '[브금 바깥 멈춤] 다시 누르면 켜짐 재시도(play 2번·load 없음)');
      await btn(p).click(); // 우리 쪽 끄기
      await ext(); // 끄기 뒤 늦게 오는 pause 이벤트
      eq([await state(p), await n(p, 'pause')], [['false', '🔇'], 1], '[브금 바깥 멈춤] 우리 쪽 끄기 뒤 pause 이벤트가 와도 꺼짐 그대로·pause 호출 1번');
      await btn(p).click();
      await p.waitForTimeout(50);
      eq(await state(p), ['true', '🔊'], '[브금 바깥 멈춤] 그 뒤 다시 누르면 정상으로 켜짐');
    }
  };


  // ── 8. 스톱워치·타이머·브금을 다 써 봐도 DB 를 안 부르고 비밀번호도 안 묻는다 ──
  scenarios[8] = async () => {
    const ctx = await newCtx({});
    const base = server.calls.length;
    const p = await openTimer(ctx);
    const dialogs = [];
    p.on('dialog', async (x) => { dialogs.push(x.message()); await x.dismiss(); });
    await showTab(p, 'sw');
    await tid(p, 'timer-sw-toggle').click();
    await tid(p, 'timer-sw-lap').click();
    await tid(p, 'timer-bgm-toggle').click();
    await showTab(p, 'tm');
    await setTm(p, 0, 5);
    await tid(p, 'timer-tm-toggle').click();
    await p.waitForTimeout(300);
    await tid(p, 'timer-tm-reset').click();
    await showTab(p, 'sw');
    await tid(p, 'timer-sw-reset').click();
    await p.reload();
    await p.locator('#timerApp').waitFor({ timeout: 10000 });
    eq(server.calls.slice(base), [], '[DB 없음] 쓰고 새로 고쳐도 대리 서버 호출 0건(board_state·admin_*·open_* 모두 없음)');
    eq([dialogs, await p.locator('input[type=password]').count(), await p.evaluate(() => Object.keys(sessionStorage).filter((k) => !k.startsWith('__')))], [[], 0, []], '[DB 없음] 확인창·비밀번호 칸·sessionStorage 기억이 없음');
    eq(ctx.net.yt, [], '[DB 없음] 유튜브 쪽 요청 0건');
  };

  // ── 9. 스톱워치 100분 이상: 숫자가 칸 안에 ──
  scenarios[9] = async () => {
    for (const [name, viewport, mob] of [['1920×1080', { width: 1920, height: 1080 }, {}], ['1100px', { width: 1100, height: 800 }, {}], ['390px 휴대폰', { width: 390, height: 844 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true }]]) {
      const ctx = await newCtx({ viewport, ...mob });
      const p = await openTimer(ctx, { clock: true });
      await tid(p, 'timer-sw-toggle').click();
      await p.clock.fastForward(100 * 60000 + 5000 + 450);
      await tick(p);
      const m = await p.evaluate(() => {
        const e = document.getElementById('swDisplay'), card = e.closest('.card').getBoundingClientRect(), rg = document.createRange();
        rg.selectNodeContents(e);
        const r = rg.getBoundingClientRect(), fs = parseFloat(getComputedStyle(e).fontSize);
        return { text: e.textContent, left: r.left - card.left, right: card.right - r.right, sw: e.scrollWidth, cw: e.clientWidth, fs, doc: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth };
      });
      ok(/^100:05\.4\d$/.test(m.text), `[100분] ${name}: 표시 "${m.text}"`);
      ok(m.left >= 0 && m.right >= 0 && m.sw <= m.cw && m.doc <= m.vw, `[100분] ${name}: 숫자가 칸 안(왼쪽 ${m.left.toFixed(1)}px·오른쪽 ${m.right.toFixed(1)}px 여유, 글자 ${m.fs.toFixed(0)}px, 가로 넘침 ${m.doc}/${m.vw})`);
      await tid(p, 'timer-sw-reset').click();
      await tick(p);
      ok(!(await p.locator('#swDisplay').evaluate((e) => e.classList.contains('long'))), `[100분] ${name}: 초기화하면 글자가 원래 크기로`);
      await ctx.close();
    }
  };


  // ── 10. 탭 구조·접근성 ──
  scenarios[10] = async () => {
    const page = await openTimer(await newCtx());
    const info = () => page.evaluate(() => {
      const g = (id) => document.getElementById(id);
      return {
        tabs: ['tabSw', 'tabTm'].map((id) => [g(id).getAttribute('role'), g(id).getAttribute('aria-selected'), g(id).tabIndex, g(id).getAttribute('aria-controls')]),
        panels: ['swCard', 'tmCard'].map((id) => [g(id).getAttribute('role'), g(id).hidden, g(id).getAttribute('aria-labelledby')]),
        focus: document.activeElement && document.activeElement.id,
      };
    });
    eq(await tid(page, 'timer-tabs').getAttribute('role'), 'tablist', '[탭] 탭 줄은 role=tablist');
    ok(!!(await tid(page, 'timer-tabs').getAttribute('aria-label')), '[탭] tablist 에 aria-label 이 있음');
    eq([(await tid(page, 'timer-tab-sw').innerText()).trim(), (await tid(page, 'timer-tab-tm').innerText()).trim().startsWith('타이머')], ['스톱워치', true], '[탭] 탭 이름 "스톱워치"·"타이머"');
    let i = await info();
    eq(i.tabs, [['tab', 'true', 0, 'swCard'], ['tab', 'false', -1, 'tmCard']], '[탭] 처음: 스톱워치 선택(aria-selected=true·tabindex 0)·타이머는 -1, aria-controls 가 패널 id');
    eq(i.panels, [['tabpanel', false, 'tabSw'], ['tabpanel', true, 'tabTm']], '[탭] 패널은 role=tabpanel·aria-labelledby 가 탭 id, 처음엔 타이머 패널이 hidden');
    eq([await tid(page, 'timer-panel-sw').isVisible(), await tid(page, 'timer-panel-tm').isVisible(), await page.evaluate(() => window.__timer.tab())], [true, false, 'sw'], '[탭] 처음 스톱워치 패널만 보임·tab()=sw');
    // 클릭 전환
    await tid(page, 'timer-tab-tm').click();
    i = await info();
    eq([i.tabs.map((t) => [t[1], t[2]]), i.panels.map((p) => p[1]), await page.evaluate(() => window.__timer.tab())], [[['false', -1], ['true', 0]], [true, false], 'tm'], '[탭] 타이머 탭을 누르면 선택·패널 전환(스톱워치 패널 hidden)·roving tabindex');
    await tid(page, 'timer-tab-sw').click();
    eq([await tid(page, 'timer-panel-sw').isVisible(), await tid(page, 'timer-panel-tm').isVisible()], [true, false], '[탭] 스톱워치 탭을 누르면 되돌아옴');
    // 화살표·Home·End: 이동과 동시에 선택·포커스, 양 끝은 순환
    await page.locator('#tabSw').focus();
    const key = async (k, label, sel, foc) => {
      await page.keyboard.press(k);
      const x = await info();
      eq([x.tabs.map((t) => t[1]), x.tabs.map((t) => t[2]), x.focus, x.panels.map((p) => p[1])], [sel === 'sw' ? ['true', 'false'] : ['false', 'true'], sel === 'sw' ? [0, -1] : [-1, 0], foc, sel === 'sw' ? [false, true] : [true, false]], `[탭] ${label}: ${sel === 'sw' ? '스톱워치' : '타이머'} 선택·포커스(${foc})·tabindex·패널`);
    };
    await key('ArrowRight', '→', 'tm', 'tabTm');
    await key('ArrowRight', '→ 끝에서 순환', 'sw', 'tabSw');
    await key('ArrowLeft', '← 처음에서 순환', 'tm', 'tabTm');
    await key('ArrowLeft', '←', 'sw', 'tabSw');
    await key('End', 'End', 'tm', 'tabTm');
    await key('Alt+ArrowLeft', 'Alt+← (뒤로 가기 키)는 탭을 안 옮김', 'tm', 'tabTm');
    await key('Control+ArrowRight', 'Ctrl+→ 도 탭을 안 옮김', 'tm', 'tabTm');
    await key('Home', 'Home', 'sw', 'tabSw');
    await key('Home', 'Home(이미 처음)', 'sw', 'tabSw');
    // Tab 키: 선택된 탭만 포커스 순서에 있음(roving)
    await page.locator('#tabTm').click();
    eq(await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].filter((t) => t.tabIndex >= 0).map((t) => t.id)), ['tabTm'], '[탭] 포커스 순서에 들어 있는 탭은 선택된 것 하나뿐');
  };

  // ── 11. 탭을 바꿔도 시간이 계속 감 ──
  scenarios[11] = async () => {
    const page = await openTimer(await newCtx(), { clock: true });
    const disp = async (id) => (await txt(page, id)).trim();
    // 스톱워치를 돌리고 타이머 탭에서 시간을 흘린 뒤 돌아오면 그만큼 늘어 있음
    await tid(page, 'timer-sw-toggle').click();
    await page.clock.runFor(1000);
    await showTab(page, 'tm');
    await page.clock.runFor(2000);
    await showTab(page, 'sw');
    let s = await swNow(page);
    ok(s.running && Math.abs(s.elapsedMs - 3000) < 30 && Math.abs(swMs(await disp('timer-sw-display')) - 3000) <= 40, `[탭 시간] 타이머 탭에 가 있던 2초도 스톱워치에 더해짐: ${s.elapsedMs.toFixed(0)}ms, 표시 ${await disp('timer-sw-display')}`);
    // 타이머는 스톱워치 탭에 있는 동안 줄어듦
    await showTab(page, 'tm');
    await setTm(page, 0, 10);
    await tid(page, 'timer-tm-toggle').click();
    await showTab(page, 'sw');
    await page.clock.runFor(4000);
    let t = await tmNow(page);
    ok(t.running && Math.abs(t.remainingMs - 6000) < 30, `[탭 시간] 스톱워치 탭에 있는 4초 동안 타이머가 줄어 남은 ${t.remainingMs.toFixed(0)}ms`);
    s = await swNow(page);
    ok(Math.abs(s.elapsedMs - 7000) < 40, `[탭 시간] 그동안 스톱워치도 계속 감: ${s.elapsedMs.toFixed(0)}ms`);
    await showTab(page, 'tm');
    eq(await disp('timer-tm-display'), '00:06', '[탭 시간] 타이머 탭으로 돌아오면 표시가 남은 시간(00:06)');
    // 멈춤 상태는 탭을 바꿔도 유지
    await showTab(page, 'sw');
    await tid(page, 'timer-sw-toggle').click();
    const v = (await swNow(page)).elapsedMs, vd = await disp('timer-sw-display');
    await showTab(page, 'tm');
    await tid(page, 'timer-tm-toggle').click();
    const r = (await tmNow(page)).remainingMs;
    await page.clock.runFor(5000);
    await showTab(page, 'sw');
    await page.clock.runFor(2000);
    s = await swNow(page);
    t = await tmNow(page);
    eq([s.running, s.elapsedMs, await disp('timer-sw-display'), await tid(page, 'timer-sw-toggle').innerText(), t.running, t.remainingMs], [false, v, vd, '이어서', false, r], '[탭 시간] 멈춘 스톱워치·타이머는 탭을 오가며 7초가 지나도 값 고정·"이어서"');
    await showTab(page, 'tm');
    eq([await tid(page, 'timer-tm-toggle').innerText(), await disp('timer-tm-display')], ['이어서', '00:06'], '[탭 시간] 멈춘 타이머 표시도 그대로');
  };

  // ── 12. 오디오는 탭을 바꿔도 이어짐 ──
  scenarios[12] = async () => {
    const ctx = await newCtx();
    const page = await openTimer(ctx);
    eq([await page.locator('#bgmAudio').count(), await page.locator('audio').count(), ctx.net.mp3.length], [1, 1, 0], '[오디오] 열린 뒤 #bgmAudio·audio 1개·mp3 요청 0건');
    const A = () => page.evaluate(() => window.__timer.audio());
    const btn = tid(page, 'timer-bgm-toggle');
    const nodeOk = () => page.evaluate(() => { const a = document.querySelectorAll('#bgmAudio'); return [a.length, document.querySelectorAll('audio').length, a[0] === window.__probeNode, a[0].dataset.probe, a[0].parentElement.id]; });
    const cnt = async () => { const c = await page.evaluate(() => window.__audioCalls.map((x) => x.fn)); return ['play', 'pause', 'load'].map((f) => c.filter((x) => x === f).length); };
    eq(await A(), { src: 'audio/stopwatch-bgm.mp3', loop: true, paused: true, preload: 'none' }, '[오디오] src=audio/stopwatch-bgm.mp3·loop·preload=none·처음엔 멈춤');
    await page.evaluate(() => { const a = document.getElementById('bgmAudio'); a.dataset.probe = 'P1'; window.__probeNode = a; });
    eq(await nodeOk(), [1, 1, true, 'P1', 'stage'], '[오디오] #bgmAudio 는 문서에 1개뿐(#stage 안)');
    eq([await btn.getAttribute('aria-pressed'), (await btn.innerText()).includes('🔇'), await cnt(), ctx.net.mp3.length], ['false', true, [0, 0, 0], 0], '[오디오] 처음엔 꺼짐(🔇)·켜기 전 play/pause/load 0건·mp3 요청 0건');
    const box = async () => JSON.stringify(await tid(page, 'timer-bgm-dock').boundingBox());
    const b0 = await box();
    await showTab(page, 'tm');
    eq(await box(), b0, '[오디오] 독이 두 탭에서 같은 자리(꺼짐)');
    await showTab(page, 'sw');
    // 켜고 탭을 오가기
    await btn.click();
    eq([(await A()).paused, await cnt()], [false, [1, 0, 0]], '[오디오] 켜면 play 1번(load 안 함)·재생 중');
    const b1 = await box();
    for (const t of ['tm', 'sw', 'tm', 'sw']) {
      await showTab(page, t);
      eq([await nodeOk(), await cnt(), await page.evaluate(() => window.__timer.bgm().on), await btn.getAttribute('aria-pressed'), (await A()).paused], [[1, 1, true, 'P1', 'stage'], [1, 0, 0], true, 'true', false], `[오디오] 켠 채 ${t === 'tm' ? '타이머' : '스톱워치'} 탭으로: 같은 노드·호출 늘지 않음·켜짐·재생 중`);
      eq(await box(), b1, `[오디오] 독 위치 그대로(${t})`);
    }
    // 끄면 pause, 다시 켜면 load 없이 play
    await showTab(page, 'tm');
    await btn.click();
    eq([await cnt(), (await A()).paused, await page.evaluate(() => window.__timer.bgm().on), await btn.getAttribute('aria-pressed')], [[1, 1, 0], true, false, 'false'], '[오디오] 끄면 pause 1번·멈춤·꺼짐(aria-pressed=false)');
    await showTab(page, 'sw');
    await showTab(page, 'tm');
    eq([await cnt(), (await nodeOk())[2]], [[1, 1, 0], true], '[오디오] 꺼진 채 탭을 바꿔도 호출이 안 늘고 같은 노드');
    await btn.click();
    eq([await cnt(), (await A()).paused, (await A()).src], [[2, 1, 0], false, 'audio/stopwatch-bgm.mp3'], '[오디오] 다시 켜면 load 없이 play 만(이어서)');
    eq([(await A()).loop, (await A()).preload, await box()], [true, 'none', b1], '[오디오] loop·preload 그대로, 독 위치도 그대로');
    eq([ctx.net.mp3.length, ctx.net.yt.length], [0, 0], '[오디오] 가짜 audio 라 mp3·유튜브 요청 0건');
  };

  // ── 13. 다른 탭에서 타이머가 끝나면 알림 ──
  scenarios[13] = async () => {
    const ctx = await newCtx();
    const page = await openTimer(ctx, { clock: true });
    const badge = tid(page, 'timer-tab-badge');
    const title = () => page.title();
    const base = await title();
    const done = async () => [await badge.isVisible(), await page.evaluate(() => window.__timer.titleDone()), (await title()) !== base && /시간 종료/.test(await title())];
    const normal = async () => [await badge.isVisible(), await page.evaluate(() => window.__timer.titleDone()), (await title()) === base];
    eq(await normal(), [false, false, true], '[종료 알림] 처음엔 배지 없음·제목 그대로');
    // 스톱워치 탭에 있는 동안 끝남
    await showTab(page, 'tm');
    await setTm(page, 0, 3);
    await tid(page, 'timer-tm-toggle').click();
    await showTab(page, 'sw');
    await page.clock.runFor(2000);
    eq(await normal(), [false, false, true], '[종료 알림] 끝나기 전에는 배지·제목 변화 없음');
    await page.clock.runFor(1500);
    await tick(page);
    eq(await done(), [true, true, true], '[종료 알림] 스톱워치 탭에 있는 동안 타이머가 끝나면 배지 보임·titleDone()·document.title 종료 표시');
    ok(/시간 종료/.test(await badge.innerText()), `[종료 알림] 배지 글자에 "시간 종료": "${(await badge.innerText()).trim()}"`);
    ok(await tid(page, 'timer-tab-tm').locator('[data-testid="timer-tab-badge"]').count() === 1, '[종료 알림] 배지는 타이머 탭 단추 안에 있음');
    // 타이머 탭을 열면 원래대로, 패널에 시간 종료
    await showTab(page, 'tm');
    eq([await normal(), await tid(page, 'timer-tm-done').isVisible(), (await txt(page, 'timer-tm-done')).trim()], [[false, false, true], true, '시간 종료'], '[종료 알림] 타이머 탭을 열면 배지·제목이 원래대로, 패널에는 "시간 종료"');
    await showTab(page, 'sw');
    eq(await normal(), [false, false, true], '[종료 알림] 본 뒤 스톱워치 탭으로 가도 배지가 다시 안 뜸');
    // 다시 시작하면 되돌아감, 타이머 탭에서 끝나면 배지 없음
    await showTab(page, 'tm');
    await tid(page, 'timer-tm-toggle').click();
    await page.clock.runFor(3500);
    await tick(page);
    eq([await normal(), await tid(page, 'timer-tm-done').isVisible()], [[false, false, true], true], '[종료 알림] 타이머 탭에서 끝나면 배지·제목 변화 없이 패널에만 "시간 종료"');
    // 스톱워치 탭에서 끝나 배지가 뜬 뒤, 타이머 탭에서 초기화·다시 시작하면 배지 없음
    await tid(page, 'timer-tm-toggle').click();
    await showTab(page, 'sw');
    await page.clock.runFor(3500);
    await tick(page);
    eq(await done(), [true, true, true], '[종료 알림] 다시 시작해 스톱워치 탭에서 끝나면 또 배지·제목 표시');
    await showTab(page, 'tm');
    await tid(page, 'timer-tm-reset').click();
    await showTab(page, 'sw');
    eq(await normal(), [false, false, true], '[종료 알림] 초기화한 뒤에는 스톱워치 탭에 가도 배지 없음');
    // 종료음은 브금 켜짐일 때만: 꺼짐이면 AudioContext 0, 켜면 1
    eq(await page.evaluate(() => window.__ac), 0, '[종료 알림] 브금이 꺼진 채 두 번 끝나도 종료음용 AudioContext 0개');
    await tid(page, 'timer-bgm-toggle').click();
    await showTab(page, 'tm');
    await tid(page, 'timer-tm-toggle').click();
    await showTab(page, 'sw');
    await page.clock.runFor(3500);
    await tick(page);
    eq([await done(), await page.evaluate(() => window.__ac)], [[true, true, true], 1], '[종료 알림] 브금이 켜진 채 다른 탭에서 끝나면 배지·제목·종료음(AudioContext 1개)');
    const sr = async () => (await txt(page, 'timer-sr-done')).trim();
    eq([await sr(), await tid(page, 'timer-sr-done').getAttribute('aria-live')], ['타이머 시간 종료', 'polite'], '[종료 알림] 다른 탭에서 끝나면 화면 읽기용 안내 "타이머 시간 종료"(aria-live=polite)');
    await showTab(page, 'tm');
    eq(await sr(), '', '[종료 알림] 타이머 탭을 열면 화면 읽기용 안내가 비워짐');

    // 타이머 탭을 보는 중에 다른 브라우저 탭·창으로 가 있다가(document.hidden) 끝남
    const setHidden = (h) => page.evaluate((v) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }, h);
    await tid(page, 'timer-tm-reset').click();
    await tid(page, 'timer-tm-toggle').click();
    await setHidden(true);
    await page.clock.runFor(3500);
    await tick(page);
    eq([await page.evaluate(() => window.__timer.titleDone()), (await title()) !== base && /시간 종료/.test(await title()), await sr()], [true, true, '타이머 시간 종료'], '[종료 알림] 타이머 탭을 보는 중 브라우저 탭이 가려진 채 끝나면 제목·읽기용 안내 표시');
    await tick(page);
    eq(await page.evaluate(() => window.__timer.titleDone()), true, '[종료 알림] 가려진 동안은 계속 종료 제목(틱이 돌아도 안 사라짐)');
    await setHidden(false);
    eq([await normal(), await sr(), await tid(page, 'timer-tm-done').isVisible()], [[false, false, true], '', true], '[종료 알림] 다시 보이면 제목·배지·읽기용 안내가 원래대로(제목은 한 번 복원), 패널에는 "시간 종료"');
    await setHidden(false);
    eq((await title()) === base, true, '[종료 알림] 보임 이벤트가 또 와도 제목은 원래 그대로(분실·중복 없음)');
  };

  // ── 14. 탭 기억(localStorage timer-tab) ──
  scenarios[14] = async () => {
    const ctx = await newCtx();
    const page = await openTimer(ctx);
    const after = async () => { await page.reload(); await page.locator('#timerApp').waitFor({ timeout: 10000 }); return [await page.evaluate(() => window.__timer.tab()), await tid(page, 'timer-panel-sw').isVisible(), await tid(page, 'timer-panel-tm').isVisible(), await tid(page, 'timer-tab-tm').getAttribute('aria-selected')]; };
    eq(await page.evaluate(() => localStorage.getItem('timer-tab')), null, '[탭 기억] 탭을 고르기 전에는 기억 없음');
    await showTab(page, 'tm');
    eq(await page.evaluate(() => localStorage.getItem('timer-tab')), 'tm', '[탭 기억] 타이머 탭을 고르면 localStorage timer-tab=tm');
    eq(await after(), ['tm', false, true, 'true'], '[탭 기억] 새로 고침 뒤에도 타이머 탭');
    await showTab(page, 'sw');
    eq(await after(), ['sw', true, false, 'false'], '[탭 기억] 스톱워치 탭으로 바꾸고 새로 고치면 스톱워치 탭');
    await page.evaluate(() => localStorage.setItem('timer-tab', 'x'));
    eq(await after(), ['sw', true, false, 'false'], '[탭 기억] 잘못된 저장값("x")은 기본(스톱워치)');
    // 새 탭(같은 context)에서도 localStorage 라 이어짐
    await showTab(page, 'tm');
    const other = await openTimer(ctx);
    eq(await other.evaluate(() => window.__timer.tab()), 'tm', '[탭 기억] 같은 브라우저의 새 탭도 기억한 탭');
    // localStorage 접근이 막힌 환경: 오류 없이 동작, 기본 스톱워치
    const bctx = await newCtx({ init: `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });` });
    const bp = await openTimer(bctx);
    eq([await bp.evaluate(() => window.__timer.tab()), await tid(bp, 'timer-panel-sw').isVisible()], ['sw', true], '[탭 기억] localStorage 가 막혀도 열리고 기본은 스톱워치');
    await showTab(bp, 'tm');
    eq([await bp.evaluate(() => window.__timer.tab()), await tid(bp, 'timer-panel-tm').isVisible(), await tid(bp, 'timer-panel-sw').isVisible()], ['tm', true, false], '[탭 기억] 저장이 안 돼도 탭 전환은 됨');
    await tid(bp, 'timer-tm-toggle').click();
    await bp.reload();
    await bp.locator('#timerApp').waitFor({ timeout: 10000 });
    eq(await bp.evaluate(() => window.__timer.tab()), 'sw', '[탭 기억] 저장이 안 되면 새로 고침 뒤 기본(스톱워치)');
  };

  // ── 15. 프로젝터(1920×1080) 크기·상태 ──
  scenarios[15] = async () => {
    const ctx = await newCtx({ viewport: { width: 1920, height: 1080 } });
    const page = await openTimer(ctx);
    const pos = () => page.evaluate(() => ['#swCard', '#tmCard', '#bgmCard', '.tabs', '#swDisplay'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.top, r.height, r.left, r.width].map(Math.round); }));
    const m = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return { fs: parseFloat(getComputedStyle(e).fontSize), sw: e.scrollWidth, cw: e.clientWidth }; }, sel);
    // 스톱워치 탭: 숫자 ≥ 200px·단추 ≥ 64px·가로 넘침 0
    await showTab(page, 'sw');
    const d = await m('#swDisplay');
    ok(d.fs >= 200 && d.sw <= d.cw, `[프로젝터] 스톱워치 숫자 글자 ${d.fs.toFixed(0)}px ≥ 200·숫자가 상자 안(${d.sw}/${d.cw})`);
    for (const id of ['timer-sw-toggle', 'timer-sw-lap', 'timer-sw-reset']) ok((await tid(page, id).boundingBox()).height >= 64, `[프로젝터] ${id} 높이 ≥ 64px`);
    const ov = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    eq(await ov(), 0, '[프로젝터] 스톱워치 탭 가로 넘침 0');
    eq(bad(await measure(page, true)), [], '[프로젝터] 스톱워치 탭 처음 상태가 한 화면(세로 스크롤 없음)');
    // 랩 8줄
    await tid(page, 'timer-sw-toggle').click();
    for (let i = 0; i < 8; i++) { await tid(page, 'timer-sw-lap').click(); await page.waitForTimeout(30); }
    eq([await page.locator('[data-testid="timer-sw-laps"] > li').count(), bad(await measure(page, true))], [8, []], '[프로젝터] 랩 8줄이 있어도 스톱워치 탭이 한 화면(목록은 안에서 스크롤)');
    // 타이머 탭
    await showTab(page, 'tm');
    for (const id of ['timer-tm-toggle', 'timer-tm-reset', 'timer-tm-preset-1', 'timer-tm-preset-10']) ok((await tid(page, id).boundingBox()).height >= 64, `[프로젝터] ${id} 높이 ≥ 64px`);
    ok((await tid(page, 'timer-tm-min').boundingBox()).height >= 64, '[프로젝터] 분 입력칸 높이 ≥ 64px');
    eq([await ov(), bad(await measure(page, true))], [0, []], '[프로젝터] 타이머 탭 가로 넘침 0·한 화면');
    // 브금 오류 안내와 "시간 종료"가 함께 있어도 한 화면, 안내가 나와도 레이아웃이 안 튐
    const before = await pos();
    await page.evaluate(() => { window.__audioMode = 'error'; });
    await tid(page, 'timer-bgm-toggle').click();
    await until(async () => /불러오지 못했어요/.test(await txt(page, 'timer-bgm-msg')), '브금 오류 안내');
    await page.waitForTimeout(100);
    eq(await pos(), before, '[프로젝터] 브금 오류 안내가 나와도 패널·탭·숫자의 위치와 크기가 그대로(머리 줄 높이가 안 변함)');
    await setTm(page, 0, 1);
    await tid(page, 'timer-tm-toggle').click();
    await until(async () => (await page.evaluate(() => window.__timer.tm().finished)), '타이머 종료', 4000);
    await page.waitForTimeout(150);
    eq([bad(await measure(page, true)), await tid(page, 'timer-tm-done').isVisible()], [[], true], '[프로젝터] "시간 종료"·브금 오류 안내가 함께 있어도 타이머 탭이 한 화면');
    await showTab(page, 'sw');
    eq(bad(await measure(page, true)), [], '[프로젝터] 그 상태에서 스톱워치 탭도 한 화면');
  };

  // ── 16. 유튜브 흔적 없음 ──
  scenarios[16] = async () => {
    const ctx = await newCtx();
    const page = await openTimer(ctx);
    const trace = () => page.evaluate(() => [...document.querySelectorAll('script, iframe, link, embed, object')].filter((e) => /youtube|youtu\.be|ytimg|googlevideo|iframe_api/i.test(e.outerHTML)).map((e) => e.tagName));
    const raw = async (f) => (await (await fetch(`${server.url}/${f}`)).text());
    eq([/youtube|youtu\.be|ytimg|googlevideo|iframe_api|YT\.Player/i.test(await raw('timer.html')), /youtube|youtu\.be|ytimg|googlevideo|iframe_api|YT\.Player/i.test(await raw('timer.js'))], [false, false], '[유튜브 없음] timer.html·timer.js 원문에 유튜브 글자가 없음');
    eq(await trace(), [], '[유튜브 없음] 열린 직후: 유튜브가 든 script/iframe 이 없음');
    await showTab(page, 'tm');
    await tid(page, 'timer-bgm-toggle').click();
    await tid(page, 'timer-bgm-toggle').click();
    await showTab(page, 'sw');
    await page.waitForTimeout(500);
    eq([await trace(), await page.locator('iframe').count(), await page.evaluate(() => typeof window.YT), await page.evaluate(() => typeof window.onYouTubeIframeAPIReady)], [[], 0, 'undefined', 'undefined'], '[유튜브 없음] 브금 켜고 끈 뒤에도 유튜브 script/iframe 없음·window.YT 없음');
    eq([ctx.net.yt, guards[guards.length - 1].blocked], [[], []], '[유튜브 없음] youtube·googlevideo·ytimg 요청 0건(guard 가 막은 외부 요청도 0건)');
  };

  // ── 17. 음원 파일이 실제로 없을 때(404) ──
  scenarios[17] = async () => {
    const ctx = await newCtx({ realAudio: true });
    await ctx.route('**/audio/stopwatch-bgm.mp3', (r) => r.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' })); // 외부로 안 나감
    const page = await openTimer(ctx);
    eq(ctx.net.mp3.length, 0, '[음원 없음] 켜기 전에는 mp3 요청 0건');
    const btn = tid(page, 'timer-bgm-toggle');
    await btn.click();
    await until(async () => /브금 파일을 불러오지 못했어요/.test(await txt(page, 'timer-bgm-msg')), '파일 없음 안내');
    eq([await btn.getAttribute('aria-pressed'), (await btn.innerText()).includes('🔇')], ['false', true], '[음원 없음] 안내가 뜨고 단추는 꺼짐(🔇·aria-pressed=false) 그대로');
    ok((await page.evaluate(() => window.__timer.bgm())).error === true, '[음원 없음] __timer.bgm().error 가 true');
    const n1 = ctx.net.mp3.length;
    ok(n1 >= 1, `[음원 없음] 켜기에서 mp3 요청이 나감(${n1}건, 404)`);
    // 스톱워치·타이머는 정상
    await tid(page, 'timer-sw-toggle').click();
    await page.waitForTimeout(300);
    await tid(page, 'timer-sw-toggle').click();
    const sw = await swNow(page);
    ok(!sw.running && sw.elapsedMs > 100, `[음원 없음] 스톱워치가 시작·멈춤 됨(${Math.round(sw.elapsedMs)}ms)`);
    await showTab(page, 'tm');
    await setTm(page, 0, 5);
    await tid(page, 'timer-tm-toggle').click();
    await page.waitForTimeout(1200);
    const tm = await tmNow(page);
    ok(tm.running && tm.remainingMs < 5000, `[음원 없음] 타이머가 시작돼 줄어듦(${(await txt(page, 'timer-tm-display')).trim()})`);
    await tid(page, 'timer-tm-reset').click();
    // 다시 누르면 재시도
    await btn.click();
    await until(() => ctx.net.mp3.length > n1, '재시도 요청');
    await until(async () => /불러오지 못했어요/.test(await txt(page, 'timer-bgm-msg')), '재시도 뒤에도 안내');
    eq([await btn.getAttribute('aria-pressed'), (await page.evaluate(() => window.__timer.bgm())).error], ['false', true], '[음원 없음] 다시 눌러 재시도 요청이 나가고(요청 증가) 끝내 없으면 꺼짐·안내 유지');
    await showTab(page, 'sw');
    eq(await page.evaluate(() => window.__timer.tab()), 'sw', '[음원 없음] 탭 전환이 정상');
  };

  // ── 18. 숫자가 단추를 안 가림 ──
  // Windows(맑은 고딕 약 1.33em)·Noto Sans KR(약 1.45em)은 글자 상자가 .big 의 line-height(1.05)보다 커서 위아래 단추의 클릭을 가로챌 수 있음.
  // 맥에서 재현하려고 같은 메트릭을 덮어쓴 글꼴(Sim)을 씌운다.
  const TALL_FONT = `@font-face{font-family:Sim;font-weight:100 900;src:local('Arial');ascent-override:116%;descent-override:28.8%;line-gap-override:0%} body,body *{font-family:Sim!important}`;
  const covered = (page) => page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, a[href], input')) {
      if (!el.getClientRects().length) continue;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect(), d = 5; // 5px 안쪽: 둥근 귀퉁이 바깥을 안 찍게
      const bad = [];
      for (const [yn, y] of [['위', r.top + d], ['가운데', r.top + r.height / 2], ['아래', r.bottom - d]]) for (const [xn, x] of [['왼', r.left + d], ['중', r.left + r.width / 2], ['오른', r.right - d]]) {
        const hit = document.elementFromPoint(x, y);
        if (!el.contains(hit)) bad.push(`${yn}${xn}>${hit && (hit.id || hit.tagName)}`);
      }
      if (bad.length) out.push(`${el.id || el.textContent.trim()}: ${bad.join(' ')}`);
    }
    window.scrollTo(0, 0);
    return out;
  });
  scenarios[18] = async () => {
    for (const [name, viewport, mob] of [['1920×1080', { width: 1920, height: 1080 }, {}], ['1920×937', { width: 1920, height: 937 }, {}], ['1366×768', { width: 1366, height: 768 }, {}], ['390×844', { width: 390, height: 844 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true }]]) {
      for (const font of ['기본 글꼴', '큰 글자 상자']) {
        const ctx = await newCtx({ viewport, ...mob });
        const p = await openTimer(ctx, { clock: true });
        if (font !== '기본 글꼴') {
          await p.addStyleTag({ content: TALL_FONT });
          await p.evaluate(() => document.fonts.load('800 100px Sim'));
          const ratio = await p.evaluate(() => { const rg = document.createRange(), e = document.getElementById('swDisplay'); rg.selectNodeContents(e); return rg.getBoundingClientRect().height / parseFloat(getComputedStyle(e).fontSize); });
          ok(ratio > 1.4, `[가림] ${name}: 큰 글자 상자 흉내가 걸림(글자 상자 ${ratio.toFixed(2)}em)`);
        }
        const check = async (state) => eq(await covered(p), [], `[가림] ${name}·${font}·${state}: 모든 단추의 9점에서 그 단추가 눌림`);
        await check('스톱워치 처음');
        await tid(p, 'timer-sw-toggle').click();
        await p.clock.fastForward(100 * 60000 + 5000);
        for (let i = 0; i < 8; i++) await tid(p, 'timer-sw-lap').click();
        await tick(p);
        await check('스톱워치 100분 이상·랩 8줄');
        await showTab(p, 'tm');
        await check('타이머 05:00');
        await setTm(p, 99, 59);
        eq(await txt(p, 'timer-tm-display'), '99:59', `[가림] ${name}: 타이머 가장 긴 값`);
        await check('타이머 99:59');
        await setTm(p, 0, 1);
        await tid(p, 'timer-tm-toggle').click();
        await p.clock.runFor(1500);
        ok(await tid(p, 'timer-tm-done').isVisible(), `[가림] ${name}: 시간 종료 상태`);
        await check('타이머 시간 종료');
        await ctx.close();
      }
    }
  };

  const nums = Object.keys(scenarios).map(Number);
  const picked = only.length ? only.map(Number).filter((n) => nums.includes(n)) : nums;
  const failed = [];
  try {
    for (const n of picked) {
      console.log(`■ 시나리오 ${n}`);
      const before = counter.pass;
      try { await scenarios[n](); console.log(`  → 시나리오 ${n} 통과(확인 ${counter.pass - before}개)`); }
      catch (e) { failed.push(n); console.log(`  실패: 시나리오 ${n}: ${e.message}`); if (process.env.TIMER_STACK) console.log(e.stack); }
      await closeAll();
    }
    const blocked = guards.flatMap((g) => g.blocked);
    const proxied = guards.reduce((s, g) => s + g.proxied.length, 0);
    try { eq(blocked, [], `허용되지 않은 외부 요청 0건(가드 ${guards.length}개, 로컬 대리 서버로 돌린 supabase 요청 ${proxied}건, 운영 주소로는 연결 안 함)`); } catch (e) { failed.push('가드'); console.log('  실패: ' + e.message); }
    try { eq(nets.flatMap((y) => y.yt), [], `유튜브 쪽 요청 0건(mp3 요청 ${nets.reduce((s, y) => s + y.mp3.length, 0)}건: 가짜 audio 라 받지 않고, 시나리오 17 은 404 로 막음)`); } catch (e) { failed.push('유튜브'); console.log('  실패: ' + e.message); }
    try { eq(errors, [], '페이지 오류 없음'); } catch (e) { failed.push('페이지 오류'); console.log('  실패: ' + e.message); }
    try { eq(consoles.filter((t) => t.includes(ADMIN_CODE)), [], '콘솔에 관리자 비밀번호가 안 나옴'); } catch (e) { failed.push('콘솔'); console.log('  실패: ' + e.message); }
    return { ok: failed.length === 0, pass: counter.pass, failed };
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
}
