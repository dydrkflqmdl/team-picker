// 스톱워치·타이머 화면(timer.html + timer.js + timer.css) 시험. 관리자 비밀번호 입구(#loginView, sessionStorage 키 timer-gate)를 통과해야 본 화면이 만들어진다.
// 사용: node run.mjs timer [시나리오 번호 ...]   (DB 올리기 → 시나리오 → DB 끄기). 운영 DB 에는 닿지 않음(모든 브라우저 context 에 guardNetwork).
// 이 화면은 DB 를 쓰지 않고 입구 확인에만 board_state 를 부른다. 시간은 page.clock(가짜 시계)으로 흘려 보며, 실제로 기다리는 시간은 최소.
// 유튜브는 실제로 부르지 않는다: https://www.youtube.com/iframe_api 요청을 context 에서 가로채 가짜 스크립트(window.YT.Player 가짜)로 답하고,
//   그 밖의 youtube·googlevideo·ytimg 요청은 막고 기록한다(ctx.yt.blocked). 가짜 route 는 guardNetwork 보다 나중에 걸어 먼저 처리되므로 guard.blocked 에는 안 잡힌다.
import { ADMIN_CODE, connect } from './db.mjs';
import { startServer } from './server.mjs';
import { guardedContext, openTestBrowser, passCounter, rememberAdmin, sleep, tid } from './helpers.mjs';

// 가짜 YT: 호출은 window.__ytCalls([메서드, ...인자])에 쌓고, 재생기 자리는 240x200 iframe(about:blank)으로 바꾼다(진짜처럼). __ytEmit(상태)·__ytErr(코드)로 알림을 흉내 낸다.
const FAKE_YT = `(() => {
  window.__ytCalls = []; window.__ytPlayers = [];
  // pauseVideo 는 새로 고침을 넘어서도 세려고 sessionStorage 에도 적음(잠그기는 pauseVideo 뒤 바로 새로 고침)
  const log = (...a) => { window.__ytCalls.push(a); if (a[0] === 'pauseVideo') { try { sessionStorage.setItem('__ytPause', String(Number(sessionStorage.getItem('__ytPause') || 0) + 1)); } catch {} } };
  function Player(id, cfg) {
    const el = document.getElementById(id), f = document.createElement('iframe');
    f.src = 'about:blank'; f.width = cfg.width; f.height = cfg.height; f.id = id;
    el.replaceWith(f);
    this.cfg = cfg; window.__ytPlayers.push(this);
    if (!window.__ytNoReady) setTimeout(() => cfg.events && cfg.events.onReady && cfg.events.onReady({ target: this }), 0); // __ytNoReady: onReady 가 안 오는 재생기
  }
  for (const m of ['playVideo', 'pauseVideo', 'unMute', 'mute', 'seekTo', 'stopVideo']) Player.prototype[m] = function (...a) { log(m, ...a); };
  window.YT = { Player, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 } };
  window.__ytEmit = (d) => window.__ytPlayers.forEach((p) => p.cfg.events.onStateChange({ data: d }));
  window.__ytErr = (d) => window.__ytPlayers.forEach((p) => p.cfg.events.onError({ data: d }));
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);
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
  const yts = [];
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
    // yt: 'ok'(가짜 재생기) · 'abort'(iframe_api 요청 실패) · 'noready'(스크립트는 오지만 onReady 가 안 옴). 시험 중에 ctx.yt.mode 를 바꿀 수 있음
    const { board = false, yt: ytMode = 'ok', ...rest } = opts;
    const { ctx, guard } = await guardedContext(env.browser, server.url, rest);
    guards.push(guard);
    ctx.yt = { api: [], blocked: [], mode: ytMode };
    yts.push(ctx.yt);
    await ctx.addInitScript(FAKE_AC);
    // guardNetwork 의 route 보다 나중에 걸어 먼저 처리됨: iframe_api 는 가짜 스크립트로, 나머지 유튜브 쪽은 막고 기록
    await ctx.route((u) => YT_HOST.test(u.hostname), (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === 'www.youtube.com' && u.pathname === '/iframe_api') {
        ctx.yt.api.push(u.href);
        if (ctx.yt.mode === 'abort') return route.abort('failed');
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: (ctx.yt.mode === 'noready' ? 'window.__ytNoReady = true;' : '') + FAKE_YT });
      }
      ctx.yt.blocked.push(`${route.request().method()} ${u.href}`);
      return route.abort('blockedbyclient');
    });
    if (board) await rememberAdmin(ctx);
    ctxs.push(ctx);
    return ctx;
  }
  const watch = (page) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => consoles.push(m.text())); };
  async function login(page, code = ADMIN_CODE) {
    await page.locator('#code').fill(code);
    await page.locator('#loginBtn').click();
  }
  // timer.html 을 열고 입구를 통과해 가짜 재생기가 준비될 때까지 기다림. clock: 가짜 시계를 깔고 멈춰 둠(runFor 로만 흐름). enter: false 면 입구에서 멈춤
  async function openTimer(ctx, { clock = false, enter = true, ready = true } = {}) {
    const page = await ctx.newPage();
    watch(page);
    if (clock) await page.clock.install();
    await page.goto(`${server.url}/timer.html`);
    await page.locator('#code').waitFor({ timeout: 10000 });
    if (!enter) return page;
    await login(page);
    if (ready) await page.waitForFunction(() => { const t = window.__timer; return t && t.bgm() && t.bgm().ready; }, null, { timeout: 15000 });
    else await page.locator('#timerApp').waitFor({ timeout: 10000 }); // 재생기가 준비 안 되는 시험(abort·noready)
    if (clock) await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500); // 이 뒤로는 runFor/fastForward 로만 시간이 감
    return page;
  }
  const closeAll = async () => { for (const c of ctxs.splice(0)) await c.close().catch(() => {}); };
  const txt = (page, id) => tid(page, id).innerText();
  const calls = (page, m) => page.evaluate((x) => window.__ytCalls.filter((c) => c[0] === x), m);
  const tick = (page) => page.evaluate(() => window.__timer.tick());
  const swNow = async (page) => { await tick(page); return page.evaluate(() => window.__timer.sw()); };
  const tmNow = async (page) => { await tick(page); return page.evaluate(() => window.__timer.tm()); };
  async function setTm(page, min, sec) {
    await tid(page, 'timer-tm-min').fill(String(min));
    await tid(page, 'timer-tm-sec').fill(String(sec));
    await tid(page, 'timer-tm-sec').blur();
  }

  const scenarios = {};

  // ── 1. 입구·권한 ──
  scenarios[1] = async () => {
    const appWords = ['timerApp', 'swDisplay', 'tmDisplay', 'bgmToggle', 'bgmPlayer'];
    const noApp = async (page, label) => {
      const d = await page.evaluate(() => ({
        html: document.documentElement.outerHTML.replace(/<template[\s\S]*?<\/template>/g, ''),
        n: ['#timerApp', '#swCard', '#tmCard', '#bgmCard', '#swDisplay', '#tmDisplay', '#lockBtn', '#bgmPlayer'].map((s) => document.querySelectorAll(s).length),
        sw: window.__timer.sw(), tm: window.__timer.tm(), bgm: window.__timer.bgm(), tpl: !!document.querySelector('template#appTpl'),
      }));
      eq(d.n, [0, 0, 0, 0, 0, 0, 0, 0], `[입구] ${label}: #timerApp·스톱워치·타이머·브금·잠그기가 DOM 에 0개`);
      eq(appWords.filter((w) => d.html.includes(w)), [], `[입구] ${label}: 템플릿 밖 HTML 에 본 화면 요소 글자가 없음(template 안에만 있음)`);
      eq([d.sw, d.tm, d.bgm, d.tpl], [null, null, null, true], `[입구] ${label}: __timer.sw()·tm()·bgm() 가 null 이고 템플릿은 그대로`);
      ok(await page.locator('#loginView').isVisible(), `[입구] ${label}: 입구 화면이 보임`);
    };

    // 비밀번호 없이 열면 입구만 보임. 관리자 페이지에 비밀번호가 저장돼 있어도 입구를 건너뛰지 않음
    const ctx = await newCtx({ board: true });
    const page = await openTimer(ctx, { enter: false });
    await page.waitForTimeout(800);
    eq(await page.evaluate(() => window.__timer.gate()), 'idle', '[입구] 비밀번호 없이 열면 입구 상태(idle)(관리자 페이지에 저장된 비밀번호가 있어도)');
    await noApp(page, '비밀번호 없이');
    eq(ctx.yt.api.length, 0, '[입구] 비밀번호 전에는 iframe_api 요청이 0건');
    // 빈 값
    await page.locator('#loginBtn').click();
    ok(/비밀번호를 넣어 주세요/.test(await page.locator('#loginErr').innerText()), '[입구] 비밀번호를 비우고 누르면 넣어 달라는 안내');
    await noApp(page, '빈 비밀번호');
    // 틀림
    await login(page, '틀린-비밀번호');
    await until(async () => (await page.evaluate(() => window.__timer.gate())) === 'wrong', '틀린 비밀번호 거절');
    ok(/맞지 않아요/.test(await page.locator('#loginErr').innerText()), '[입구] 틀린 비밀번호: 맞지 않다는 안내');
    await noApp(page, '틀린 비밀번호');
    eq([await page.evaluate(() => sessionStorage.getItem('timer-gate')), await page.locator('#code').inputValue(), ctx.yt.api.length], [null, '', 0], '[입구] 틀림: 기억(timer-gate) 없음·입력 칸 비워짐·iframe_api 0건');
    // 틀린 비밀번호를 기억시켜 두고 새로 고침해도 입구에 남고 기억이 지워짐
    await page.evaluate(() => sessionStorage.setItem('timer-gate', '틀린-비밀번호'));
    await page.reload();
    await page.locator('#code').waitFor({ timeout: 10000 });
    await until(async () => (await page.evaluate(() => window.__timer.gate())) === 'wrong', '기억한 틀린 비밀번호 거절');
    await noApp(page, '틀린 비밀번호를 기억한 채 새로 고침');
    eq([await page.evaluate(() => sessionStorage.getItem('timer-gate')), ctx.yt.api.length], [null, 0], '[입구] 서버가 거절하면 기억을 지움·iframe_api 0건');
    // 맞는 비밀번호: 본 화면·iframe_api 1건. 기억은 sessionStorage 에만. 새로 고침 유지
    await login(page);
    await page.locator('#timerApp').waitFor({ timeout: 10000 });
    await until(() => ctx.yt.api.length === 1, 'iframe_api 1건');
    ok(await page.locator('#timerApp').isVisible() && !(await page.locator('#loginView').isVisible()), '[입구] 맞는 비밀번호: 본 화면이 보이고 입구는 사라짐');
    eq([await page.evaluate(() => sessionStorage.getItem('timer-gate')), await page.evaluate(() => localStorage.getItem('timer-gate')), await page.evaluate(() => Object.keys(localStorage).some((k) => /timer/.test(k)))], [ADMIN_CODE, null, false], '[입구] 기억은 이 탭의 sessionStorage(timer-gate)에만');
    await page.reload();
    await page.locator('#timerApp').waitFor({ timeout: 10000 });
    ok(!(await page.locator('#loginView').isVisible()), '[입구] 같은 탭에서 새로 고침하면 다시 묻지 않음');
    // 새 탭은 다시 물음
    const other = await openTimer(ctx, { enter: false });
    await other.waitForTimeout(600);
    await noApp(other, '같은 브라우저의 새 탭');
    await other.close();
    // 잠그기: 입구로 복귀, 기억 삭제, 새로 고침해도 입구
    await Promise.all([page.waitForEvent('load'), page.locator('#lockBtn').click()]);
    await page.locator('#code').waitFor({ timeout: 10000 });
    await page.waitForTimeout(400);
    await noApp(page, '잠근 뒤');
    ok(/잠갔어요/.test(await page.locator('#gateInfo').innerText()), '[잠그기] 입구에 "화면을 잠갔어요" 안내');
    eq(await page.evaluate(() => sessionStorage.getItem('timer-gate')), null, '[잠그기] 이 탭의 기억(timer-gate)이 지워짐');
    await page.reload();
    await page.locator('#code').waitFor({ timeout: 10000 });
    await noApp(page, '잠근 뒤 새로 고침');
    eq(await page.evaluate(() => window.__timer.gate()), 'idle', '[잠그기] 잠근 뒤 새로 고침해도 입구');
    await page.close();

    // timer.html noindex, 원문에 본 화면이 템플릿 안에만
    const rawTimer = await (await fetch(`${server.url}/timer.html`)).text();
    ok(/<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(rawTimer), '[timer.html] <meta name="robots" content="noindex"> 가 있음');
    ok(!/iframe_api/.test(rawTimer), '[timer.html] 문서 원문에 유튜브 스크립트 주소가 없음(통과한 뒤에만 부름)');

    // 관리자 페이지: timer.js·timer.css 없이 #timerLink(→ timer.html)만, #visitLink 바로 뒤
    const rawBoard = await (await fetch(`${server.url}/board.html`)).text();
    ok(!/timer\.js|timer\.css|timerApp|__timer|swDisplay|iframe_api/.test(rawBoard), '[관리자 페이지] board.html 에 timer.js·timer.css·스톱워치 요소·유튜브 글자가 없음');
    const bp = await (await newCtx({ board: true })).newPage();
    watch(bp);
    await bp.goto(`${server.url}/board.html`);
    await bp.locator('#timerLink').waitFor({ state: 'attached', timeout: 10000 });
    eq([await bp.locator('#timerApp').count(), await bp.locator('script[src*="timer"]').count(), await bp.locator('link[href*="timer"]').count(), await bp.evaluate(() => typeof window.__timer)], [0, 0, 0, 'undefined'], '[관리자 페이지] #timerApp·timer 스크립트·timer 스타일 링크·__timer 가 없음');
    const tl = bp.locator('#timerLink');
    eq([await tl.count(), await tl.getAttribute('href'), await tl.evaluate((e) => e.tagName), await tl.evaluate((e) => e.classList.contains('admin-only')), await bp.locator('#visitLink + #timerLink').count()], [1, 'timer.html', 'A', true, 1], '[관리자 페이지] #timerLink 는 timer.html 을 가리키는 admin-only 링크 하나이고 #visitLink 바로 뒤');
    ok(await tl.isVisible(), '[관리자 페이지] 비밀번호를 넣어 둔 관리자에게는 스톱워치·타이머 링크가 보임');
    await bp.close();
    const np = await (await newCtx({})).newPage();
    watch(np);
    await np.goto(`${server.url}/board.html`);
    await np.locator('#code').waitFor({ timeout: 10000 });
    await np.waitForTimeout(500);
    eq([await np.locator('#timerLink').isVisible(), await np.locator('#visitLink').isVisible()], [true, true], '[관리자 페이지] 비밀번호 없이 열어도 스톱워치 링크와 사전 답사 링크가 둘 다 보임(링크만이라 입구가 막음)');
    await Promise.all([np.waitForURL(/timer\.html/), np.locator('#timerLink').click()]);
    await np.locator('#code').waitFor({ timeout: 10000 });
    await noApp(np, '관리자 페이지 링크로 들어갔을 때');
    await np.close();
    // 프로젝터 보기(?tv=1)에서는 두 링크가 둘 다 숨겨짐
    const tvp = await (await newCtx({ board: true })).newPage();
    watch(tvp);
    await tvp.goto(`${server.url}/board.html?tv=1`);
    await tvp.locator('#timerLink').waitFor({ state: 'attached', timeout: 10000 });
    await tvp.waitForTimeout(500);
    eq([await tvp.locator('#timerLink').isVisible(), await tvp.locator('#visitLink').isVisible()], [false, false], '[관리자 페이지] 프로젝터 보기(?tv=1)에서는 스톱워치 링크와 사전 답사 링크가 둘 다 숨겨짐');
    await tvp.close();

    // 다른 화면에는 timer 링크·스크립트 없음
    const ctx3 = await newCtx({});
    for (const f of ['index.html', 'draw.html', 'score.html', 'visit.html']) {
      const p = await ctx3.newPage();
      watch(p);
      const res = await p.goto(`${server.url}/${f}`);
      const html = await (await fetch(`${server.url}/${f}`)).text();
      ok(res.status() === 200 && !/timer\.js|timer\.css|timer\.html|timerLink|timerApp|__timer/.test(html), `[다른 화면] ${f} 에 timer.js·timer.css·timer.html 링크·#timerApp 글자가 없음`);
      eq([await p.locator('a[href*="timer"]').count(), await p.locator('script[src*="timer"]').count(), await p.evaluate(() => typeof window.__timer)], [0, 0, 'undefined'], `[다른 화면] ${f} 에 timer 링크·스크립트·__timer 가 없음`);
      await p.close();
    }
    eq(ctx.yt.blocked, [], '[입구] 유튜브 쪽 그 밖의 요청 0건');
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

  // ── 4. 브금 ──
  scenarios[4] = async () => {
    const ctx = await newCtx();
    const page = await openTimer(ctx, { enter: false });
    await page.waitForTimeout(500);
    eq(ctx.yt.api.length, 0, '[브금] 입구 통과 전에는 iframe_api 요청 0건');
    await page.close();
    const p = await ctx.newPage();
    watch(p);
    await p.clock.install();
    await p.goto(`${server.url}/timer.html`);
    await login(p);
    await p.waitForFunction(() => window.__timer.bgm() && window.__timer.bgm().ready, null, { timeout: 15000 });
    await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 500);
    eq(ctx.yt.api.length, 1, '[브금] 입구 통과 뒤 iframe_api 요청 1건');
    const btn = tid(p, 'timer-bgm-toggle');
    const state = async () => [await btn.getAttribute('aria-pressed'), (await btn.innerText()).includes('🔊') ? '🔊' : (await btn.innerText()).includes('🔇') ? '🔇' : '?'];
    // 처음엔 꺼짐
    eq([await state(), (await calls(p, 'playVideo')).length, await p.evaluate(() => window.__timer.bgm().on)], [['false', '🔇'], 0, false], '[브금] 처음엔 꺼짐(aria-pressed=false·🔇), playVideo 호출 0건');
    // 꺼짐일 때 타이머 종료음은 AudioContext 를 안 만듦
    await setTm(p, 0, 1);
    await tid(p, 'timer-tm-toggle').click();
    await p.clock.runFor(1500);
    eq([(await tmNow(p)).finished, await p.evaluate(() => window.__ac)], [true, 0], '[브금] 꺼짐일 때 타이머가 끝나도 AudioContext 를 만들지 않음');
    // 켜기
    await btn.click();
    eq(await state(), ['true', '🔊'], '[브금] 누르면 켜짐(aria-pressed=true·🔊)');
    eq([(await calls(p, 'playVideo')).length, (await calls(p, 'unMute')).length], [1, 1], '[브금] 켜면 unMute 와 playVideo 가 한 번씩 불림');
    // 끄기 = 재생 멈춤
    await btn.click();
    eq([await state(), (await calls(p, 'pauseVideo')).length, (await calls(p, 'playVideo')).length], [['false', '🔇'], 1, 1], '[브금] 다시 누르면 꺼짐(🔇), pauseVideo 한 번(재생 멈춤 방식)');
    // 꺼짐일 때 ENDED 는 반복 안 함
    await p.evaluate(() => window.__ytEmit(0));
    eq([(await calls(p, 'seekTo')).length, (await calls(p, 'playVideo')).length], [0, 1], '[브금] 꺼짐일 때 ENDED 가 와도 seekTo·playVideo 안 부름');
    // 또 켜기(이어서)
    await btn.click();
    eq([await state(), (await calls(p, 'playVideo')).length, (await calls(p, 'unMute')).length], [['true', '🔊'], 2, 2], '[브금] 또 누르면 켜짐(이어서 playVideo·unMute)');
    // ENDED → 처음부터 다시
    await p.evaluate(() => window.__ytEmit(0));
    const seeks = await calls(p, 'seekTo');
    eq([seeks.length, seeks[0] && seeks[0][1], (await calls(p, 'playVideo')).length], [1, 0, 3], '[브금] 켜진 채 ENDED 가 오면 seekTo(0) + playVideo(반복)');
    // 켜진 채 타이머 종료음: AudioContext 한 번만
    await tid(p, 'timer-tm-reset').click();
    await tid(p, 'timer-tm-toggle').click();
    await p.clock.runFor(1500);
    await p.clock.runFor(3000);
    eq([await p.evaluate(() => window.__ac), await p.evaluate(() => window.__acResume)], [1, 1], '[브금] 켜진 채 타이머가 끝나면 종료음용 AudioContext 를 한 번만 만들고, suspended 라 resume() 도 부름');
    // 재생기 상자: 크기 ≥ 200×200 이고 화면에 보임
    const box = await p.evaluate(() => {
      const el = (s) => document.querySelector(s);
      const info = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { w: r.width, h: r.height, display: cs.display, vis: cs.visibility, op: cs.opacity, top: r.top, bottom: r.bottom, vh: window.innerHeight }; };
      const wrap = el('[data-testid="timer-bgm-player"]'), fr = el('#timerApp iframe');
      return { wrap: info(wrap), iframe: fr ? info(fr) : null };
    });
    ok(box.iframe && box.wrap.w >= 200 && box.wrap.h >= 200 && box.iframe.w >= 200 && box.iframe.h >= 200, `[재생기] 재생기 상자 ${box.wrap.w}×${box.wrap.h}·재생기 ${box.iframe && box.iframe.w}×${box.iframe && box.iframe.h} 가 ≥ 200×200`);
    ok(box.wrap.display !== 'none' && box.wrap.vis !== 'hidden' && box.iframe.display !== 'none' && box.iframe.vis !== 'hidden' && Number(box.iframe.op) > 0, '[재생기] display/visibility 로 숨겨 놓지 않음');
    ok(await tid(p, 'timer-bgm-player').isVisible() && (await p.locator('#timerApp iframe').isVisible()), '[재생기] 화면에 보임(Playwright isVisible)');
    // onError 101: 안내 문구, 켬 해제, 스톱워치·타이머는 정상
    await p.evaluate(() => window.__ytErr(101));
    const msg = (await txt(p, 'timer-bgm-msg')).trim();
    ok(msg.length > 0 && /재생할 수 없어요/.test(msg), `[브금] 재생기 오류 101 이면 안내 문구가 뜸: "${msg}"`);
    eq([await state(), await p.evaluate(() => window.__timer.bgm().error)], [['false', '🔇'], true], '[브금] 오류 뒤에는 꺼짐 상태·error true');
    await tid(p, 'timer-sw-toggle').click();
    await p.clock.runFor(500);
    const sw = await swNow(p);
    ok(sw.running && Math.abs(sw.elapsedMs - 500) < 20, '[브금] 재생기 오류 뒤에도 스톱워치가 정상');
    await tid(p, 'timer-tm-reset').click();
    await setTm(p, 0, 5);
    await tid(p, 'timer-tm-toggle').click();
    await p.clock.runFor(1000);
    ok(Math.abs((await tmNow(p)).remainingMs - 4000) < 20, '[브금] 재생기 오류 뒤에도 타이머가 정상');
    // 가짜 재생기는 실제 네트워크로 나가지 않음
    eq([ctx.yt.blocked, ctx.yt.api.length, guards[guards.length - 1].blocked], [[], 1, []], '[브금] 가짜 재생기: 유튜브 쪽 그 밖의 요청 0건·iframe_api 1건(가짜가 답함)·guard 가 막은 외부 요청 0건');
  };

  // ── 5. 화면 크기 ──
  scenarios[5] = async () => {
    // 눌러야 하는 것·넘침을 한 번에 재서 문제를 문장으로 모아 돌려줌(어디가 몇 px 넘쳤는지)
    const measure = (page, strict) => page.evaluate((strictRoom) => {
      const out = [], vw = document.documentElement.clientWidth, vh = window.innerHeight;
      const px = (n) => Math.round(n * 10) / 10;
      const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
      const sw = document.documentElement.scrollWidth;
      if (sw > vw) out.push(`가로 넘침: scrollWidth ${sw} > clientWidth ${vw}(${sw - vw}px)`);
      for (const [id, name] of [['swDisplay', '스톱워치 숫자'], ['tmDisplay', '타이머 숫자']]) {
        const e = document.getElementById(id), card = e.closest('.card'), r = e.getBoundingClientRect(), c = card.getBoundingClientRect();
        if (e.scrollWidth > e.clientWidth) out.push(`${name}가 자기 상자 밖으로 ${e.scrollWidth - e.clientWidth}px 넘침(scrollWidth ${e.scrollWidth} > clientWidth ${e.clientWidth})`);
        if (r.right > c.right + 0.5 || r.left < c.left - 0.5) out.push(`${name} 상자가 칸을 벗어남(왼쪽 ${px(c.left - r.left)}px·오른쪽 ${px(r.right - c.right)}px)`);
        const fs = parseFloat(getComputedStyle(e).fontSize);
        out.push(`#info ${name} 글자 ${px(fs)}px`);
      }
      for (const card of document.querySelectorAll('#timerApp .card')) {
        if (card.scrollWidth > card.clientWidth) out.push(`#${card.id} 칸 안 내용이 ${card.scrollWidth - card.clientWidth}px 넘침`);
      }
      for (const b of document.querySelectorAll('#timerApp button, .top .btn, .top a')) {
        if (!vis(b)) continue;
        const r = b.getBoundingClientRect();
        if (r.height < 43.5) out.push(`단추 "${(b.textContent || '').trim().slice(0, 12)}" 높이 ${px(r.height)}px < 44`);
      }
      for (const i of document.querySelectorAll('#timerApp input')) {
        const fs = parseFloat(getComputedStyle(i).fontSize);
        if (fs < 16) out.push(`입력칸 #${i.id} 글자 ${px(fs)}px < 16`);
      }
      const doc = document.documentElement.scrollHeight;
      out.push(`#info 문서 높이 ${doc}px / 화면 높이 ${vh}px`);
      if (strictRoom) {
        if (doc > vh + 2) out.push(`세로 스크롤: 문서 높이 ${doc}px > 화면 높이 ${vh}px(${doc - vh}px 넘침)`);
        const fr = document.querySelector('#timerApp iframe'), fb = fr && fr.getBoundingClientRect();
        if (!fb || fb.width < 200 || fb.height < 200) out.push(`재생기가 200×200 보다 작음(${fb ? fb.width + '×' + fb.height : '없음'})`);
        for (const c of document.querySelectorAll('#timerApp .card')) { // 칸끼리 겹치지 않음
          for (const d of document.querySelectorAll('#timerApp .card')) {
            if (c.id >= d.id) continue;
            const a = c.getBoundingClientRect(), b = d.getBoundingClientRect();
            if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) out.push(`칸이 겹침: #${c.id} 와 #${d.id}`);
          }
        }
        for (const [sel, name] of [['#swDisplay', '스톱워치 숫자'], ['#tmDisplay', '타이머 숫자'], ['#bgmToggle', '브금 단추'], ['[data-testid="timer-bgm-player"]', '재생기']]) {
          const r = document.querySelector(sel).getBoundingClientRect();
          if (r.top < -0.5 || r.bottom > vh + 0.5 || r.height < 1) out.push(`${name}가 화면 안에 다 안 들어옴(위 ${px(r.top)}px·아래 ${px(r.bottom)}px / 화면 ${vh}px, 아래로 ${px(r.bottom - vh)}px 넘침)`);
        }
      }
      return out;
    }, strict);
    const bad = (rows) => rows.filter((x) => !x.startsWith('#info'));
    const info = (rows) => rows.filter((x) => x.startsWith('#info')).map((x) => x.slice(6)).join(' · ');

    const vps = [
      { name: '1920×1080', viewport: { width: 1920, height: 1080 }, strict: true },
      { name: '1366×768', viewport: { width: 1366, height: 768 }, strict: true },
      { name: '1280×720', viewport: { width: 1280, height: 720 }, strict: true },
      { name: '390px 휴대폰', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    ];
    for (const { name, viewport, strict, ...mob } of vps) {
      const ctx = await newCtx({ viewport, ...mob });
      const page = await openTimer(ctx, { enter: false });
      // 입구 화면: 입력 글자·가로 넘침
      const g = await page.evaluate(() => ({ fs: parseFloat(getComputedStyle(document.querySelector('#code')).fontSize), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.querySelector('#loginBtn').getBoundingClientRect().height }));
      eq([g.fs >= 16, g.sw <= g.cw, g.h >= 43.5], [true, true, true], `[${name}] 입구: 입력 글자 ${g.fs}px ≥ 16·가로 넘침 없음(${g.sw}/${g.cw})·들어가기 단추 높이 ${g.h}px ≥ 44`);
      await login(page);
      await page.locator('#timerApp').waitFor({ timeout: 10000 });
      await page.waitForFunction(() => window.__timer.bgm() && window.__timer.bgm().ready, null, { timeout: 15000 });
      await page.waitForTimeout(200);
      let rows = await measure(page, !!strict);
      let fs = Number((/스톱워치 숫자 글자 ([\d.]+)px/.exec(info(rows)) || [])[1]);
      const probs = bad(rows);
      if (strict && fs < 80) probs.push(`숫자 글자 ${fs}px < 80`);
      eq(probs, [], `[${name}] 처음 상태(${info(rows)})`);
      if (strict) {
        // 브금 오류 안내가 나와도 칸 높이가 튀지 않고 한 화면(안내 전후로 칸·재생기 위치가 같음)
        const pos = () => page.evaluate(() => ['#swCard', '#tmCard', '#bgmCard', '[data-testid="timer-bgm-player"]'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.top, r.height, r.left].map(Math.round); }));
        const before = await pos();
        await page.evaluate(() => window.__ytErr(150));
        await page.waitForTimeout(100);
        ok((await tid(page, 'timer-bgm-msg').innerText()).trim().length > 0, `[${name}] 브금 오류 안내가 보임`);
        eq(await pos(), before, `[${name}] 브금 오류 안내가 나와도 칸·재생기 위치와 높이가 그대로(레이아웃이 안 튐)`);
        rows = await measure(page, true);
        eq(bad(rows), [], `[${name}] 브금 오류 안내가 있을 때도 한 화면(${info(rows)})`);
        // 랩 여러 줄과 "시간 종료" 문구가 있어도 한 화면에 들어가는지
        await tid(page, 'timer-sw-toggle').click();
        for (let i = 0; i < 8; i++) { await tid(page, 'timer-sw-lap').click(); await page.waitForTimeout(30); }
        await setTm(page, 0, 1);
        await tid(page, 'timer-tm-toggle').click();
        await until(async () => (await page.evaluate(() => window.__timer.tm().finished)), '타이머 종료', 4000);
        await page.waitForTimeout(150);
        rows = await measure(page, true);
        eq(bad(rows), [], `[${name}] 랩 8줄·"시간 종료"·브금 오류 안내가 함께 있을 때도 한 화면(${info(rows)})`);
        eq(await page.locator('[data-testid="timer-sw-laps"] > li').count(), 8, `[${name}] 랩 8개가 목록에 있음(목록은 안에서 스크롤)`);
        // 입구 화면에서도 스크롤 없음은 별도 요구 아님
      }
      await ctx.close();
    }
  };

  // ── 6. 두 탭은 서로 안 간섭 ──
  scenarios[6] = async () => {
    const ctx = await newCtx();
    const A = await openTimer(ctx), B = await openTimer(ctx);
    await tid(A, 'timer-sw-toggle').click();
    await tid(A, 'timer-bgm-toggle').click();
    await tid(B, 'timer-tm-preset-1').click();
    await tid(B, 'timer-tm-toggle').click();
    await A.waitForTimeout(400);
    const a = await A.evaluate(() => ({ sw: window.__timer.sw(), tm: window.__timer.tm(), bgm: window.__timer.bgm() }));
    const b = await B.evaluate(() => ({ sw: window.__timer.sw(), tm: window.__timer.tm(), bgm: window.__timer.bgm() }));
    eq([a.sw.running, a.tm.running, a.bgm.on], [true, false, true], '[두 탭] A: 스톱워치 달림·타이머 안 돎·브금 켬');
    eq([b.sw.running, b.sw.elapsedMs, b.tm.running, b.bgm.on], [false, 0, true, false], '[두 탭] B: 스톱워치 0·타이머만 돎·브금 꺼짐(A 의 것이 안 옮겨 옴)');
    ok(a.sw.elapsedMs > 100 && b.tm.remainingMs < 60000, '[두 탭] 각자 시간이 흐름');
    eq([(await calls(B, 'playVideo')).length, (await calls(A, 'playVideo')).length], [0, 1], '[두 탭] 재생 호출은 A 쪽에서만');
    await tid(B, 'timer-sw-reset').click();
    ok((await A.evaluate(() => window.__timer.sw())).running, '[두 탭] B 에서 초기화해도 A 의 스톱워치는 계속');
  };


  // ── 7. 브금이 안 나올 때: 안내·가짜 "켜짐" 없음·다시 누르면 재시도 ──
  scenarios[7] = async () => {
    const btn = (p) => tid(p, 'timer-bgm-toggle');
    const state = async (p) => [await btn(p).getAttribute('aria-pressed'), (await btn(p).innerText()).includes('🔊') ? '🔊' : '🔇'];
    const msgOf = async (p) => (await txt(p, 'timer-bgm-msg')).trim();
    const bgmOf = (p) => p.evaluate(() => window.__timer.bgm());
    const swTmOk = async (p, label) => { // 스톱워치·타이머는 정상
      await tid(p, 'timer-sw-toggle').click();
      await tid(p, 'timer-tm-reset').click();
      await setTm(p, 0, 5);
      await tid(p, 'timer-tm-toggle').click();
      await p.clock.runFor(500);
      const s = await swNow(p), t = await tmNow(p);
      ok(s.running && Math.abs(s.elapsedMs - 500) < 30 && t.running && Math.abs(t.remainingMs - 4500) < 30, `[${label}] 스톱워치·타이머는 정상으로 돎(스톱워치 ${s.elapsedMs.toFixed(0)}ms·타이머 남은 ${t.remainingMs.toFixed(0)}ms)`);
    };

    // (a) 스크립트 로드 실패
    {
      const ctx = await newCtx({ yt: 'abort' });
      const p = await openTimer(ctx, { clock: true, ready: false });
      await until(async () => /불러오지 못했어요/.test(await msgOf(p)), '스크립트 로드 실패 안내');
      eq([await state(p), (await bgmOf(p)).error, (await bgmOf(p)).ready], [['false', '🔇'], true, false], '[브금 실패] 스크립트를 못 받으면 안내가 뜨고 꺼짐 상태');
      await btn(p).click();
      ok((await state(p))[1] === '🔇' && (await state(p))[0] === 'false' && !(await bgmOf(p)).on, '[브금 실패] 실패 뒤 누르면 가짜 "켜짐"이 되지 않음(바로 직후)');
      await until(async () => /불러오지 못했어요/.test(await msgOf(p)) && ctx.yt.api.length === 2, '다시 불러 보다가 또 실패해 안내가 다시 뜸');
      eq([await state(p), (await bgmOf(p)).on, (await bgmOf(p)).error, await p.evaluate(() => typeof window.__ytCalls)], [['false', '🔇'], false, true, 'undefined'], '[브금 실패] 누르면 스크립트를 다시 불러 보고(요청 2건) 또 실패하면 안내가 다시 보이며 꺼짐 그대로, 재생 호출 없음');
      await swTmOk(p, '브금 실패');
      // 인터넷이 돌아온 것처럼: 다시 누르면 불러와 안내가 사라지고, 그 뒤 한 번 더 누르면 켜짐
      ctx.yt.mode = 'ok';
      await btn(p).click();
      await until(async () => { await p.clock.runFor(50); return (await bgmOf(p)).ready; }, '다시 불러온 재생기 준비(가짜 시계를 조금씩 흘려야 가짜 YT 의 setTimeout 이 돎)');
      eq([await msgOf(p), await state(p), (await bgmOf(p)).error], ['', ['false', '🔇'], false], '[브금 실패] 다시 불러오는 데 성공하면 안내가 지워짐(꺼짐 그대로)');
      await btn(p).click();
      eq([await state(p), (await calls(p, 'playVideo')).length, (await calls(p, 'unMute')).length], [['true', '🔊'], 1, 1], '[브금 실패] 그 뒤 누르면 켜지고 unMute+playVideo');
      eq([ctx.yt.blocked, guards[guards.length - 1].blocked], [[], []], '[브금 실패] 유튜브 쪽 그 밖의 요청·막힌 외부 요청 0건');
    }

    // (b) 재생기가 준비되지 않음(onReady 가 안 옴): BGM_LOAD_MS 뒤 안내
    {
      const ctx = await newCtx({ yt: 'noready' });
      const p = await openTimer(ctx, { clock: true, ready: false });
      const ms = await p.evaluate(() => window.__timer.bgmLoadMs);
      ok(ms >= 1000 && ms <= 30000, `[브금 준비] BGM_LOAD_MS 는 ${ms}ms`);
      await btn(p).click();
      eq([await state(p), (await bgmOf(p)).on, /불러오는 중/.test(await msgOf(p))], [['true', '🔊'], true, true], '[브금 준비] 준비 중에 누르면 켜짐 + "불러오는 중이에요" 안내');
      await p.clock.runFor(ms - 4000);
      eq([await state(p), /불러오는 중/.test(await msgOf(p))], [['true', '🔊'], true], '[브금 준비] 제한 시간 전에는 계속 "불러오는 중"·켜짐');
      await p.clock.runFor(5000);
      eq([await state(p), (await bgmOf(p)).error, /불러오지 못했어요/.test(await msgOf(p))], [['false', '🔇'], true, true], '[브금 준비] 제한 시간이 지나도 준비가 안 되면 "불러오지 못했어요" 안내·꺼짐·error');
      await btn(p).click();
      eq([await state(p), /불러오는 중/.test(await msgOf(p)), (await calls(p, 'playVideo')).length], [['false', '🔇'], true, 0], '[브금 준비] 실패 뒤 누르면 "다시 불러오는 중" 안내(켜짐 아님)·재생 호출 없음');
      await p.clock.runFor(ms + 500);
      eq([/불러오지 못했어요/.test(await msgOf(p)), (await bgmOf(p)).on], [true, false], '[브금 준비] 또 안 오면 안내가 다시 뜸');
      await swTmOk(p, '브금 준비');
    }
    // (b2) 준비 중에 켜 두면 준비되는 대로 재생하고 안내가 지워짐
    {
      const ctx = await newCtx({ yt: 'noready' });
      const p = await openTimer(ctx, { clock: true, ready: false });
      await btn(p).click();
      eq((await calls(p, 'playVideo')).length, 0, '[브금 준비] 준비 전에는 playVideo 를 부르지 않음');
      await p.evaluate(() => window.__ytPlayers[0].cfg.events.onReady({}));
      eq([(await bgmOf(p)).ready, await msgOf(p), await state(p), (await calls(p, 'playVideo')).length, (await calls(p, 'unMute')).length], [true, '', ['true', '🔊'], 1, 1], '[브금 준비] 준비되면 안내가 지워지고 켜 둔 대로 unMute+playVideo');
      await p.clock.runFor(30000);
      eq([await msgOf(p), await state(p)], ['', ['true', '🔊']], '[브금 준비] 준비된 뒤에는 제한 시간이 지나도 오류가 안 뜸');
    }

    // (c) onError 150: 안내, 다시 누르면 재시도(또 오류면 안내 다시)
    {
      const ctx = await newCtx();
      const p = await openTimer(ctx, { clock: true });
      await btn(p).click();
      await p.evaluate(() => window.__ytErr(150));
      eq([await state(p), /재생할 수 없어요/.test(await msgOf(p)), (await bgmOf(p)).error], [['false', '🔇'], true, true], '[브금 오류] onError 150 이면 안내·꺼짐·error');
      await btn(p).click();
      eq([await state(p), (await calls(p, 'playVideo')).length, await msgOf(p)], [['true', '🔊'], 2, ''], '[브금 오류] 오류 뒤 다시 누르면 playVideo 를 한 번 더 해 보고 안내를 지움(켜짐)');
      await p.evaluate(() => window.__ytErr(150));
      eq([await state(p), /재생할 수 없어요/.test(await msgOf(p)), (await bgmOf(p)).error], [['false', '🔇'], true, true], '[브금 오류] 또 오류가 오면 안내가 다시 뜨고 꺼짐');
      await swTmOk(p, '브금 오류');
    }
  };

  // ── 8. 잠그기: 돌고 있거나 값이 있으면 확인창, 없으면 바로 ──
  scenarios[8] = async () => {
    const ctx = await newCtx();
    const MSG = '스톱워치·타이머가 지워져요. 잠글까요?';
    async function open() {
      const p = await openTimer(ctx);
      const d = { msgs: [], accept: false };
      p.on('dialog', async (x) => { d.msgs.push(x.message()); if (d.accept) await x.accept(); else await x.dismiss(); });
      return [p, d];
    }
    const locked = async (p) => { await p.locator('#code').waitFor({ timeout: 10000 }); await p.waitForFunction(() => window.__timer.gate() === 'idle', null, { timeout: 8000 }); };
    const pauses = (p) => p.evaluate(() => Number(sessionStorage.getItem('__ytPause') || 0));

    // 아무것도 안 돌고 값도 없음: 확인창 없이 바로 잠금(pauseVideo 도 불림)
    let [p, d] = await open();
    await Promise.all([p.waitForEvent('load'), tid(p, 'timer-lock').click()]);
    await locked(p);
    eq([d.msgs, await p.evaluate(() => sessionStorage.getItem('timer-gate')), await pauses(p), ((await p.locator('#gateInfo').innerText()) || '').includes('잠갔어요')], [[], null, 1, true], '[잠그기] 아무것도 안 돌면 확인창 없이 잠기고 비밀번호 기억이 지워짐·재생기에 pauseVideo');
    await p.close();

    // 스톱워치가 돌고 있음: 확인창 한 번, 취소하면 안 잠김, 수락하면 잠김
    [p, d] = await open();
    await tid(p, 'timer-sw-toggle').click();
    await tid(p, 'timer-lock').click();
    await until(() => d.msgs.length === 1, '확인창');
    await p.waitForTimeout(300);
    eq([d.msgs, await p.locator('#timerApp').isVisible(), (await p.evaluate(() => window.__timer.sw())).running, await p.evaluate(() => sessionStorage.getItem('timer-gate')), await pauses(p)], [[MSG], true, true, ADMIN_CODE, 0], '[잠그기] 스톱워치가 돌 때: 확인창 한 번(문구 일치), 취소하면 안 잠김(화면·스톱워치·기억 그대로·pauseVideo 없음)');
    d.accept = true;
    await Promise.all([p.waitForEvent('load'), tid(p, 'timer-lock').click()]);
    await locked(p);
    eq([d.msgs.length, await p.evaluate(() => sessionStorage.getItem('timer-gate')), await pauses(p), await p.locator('#timerApp').count()], [2, null, 1, 0], '[잠그기] 수락하면 잠김(확인창 두 번째)·기억 삭제·pauseVideo 호출·본 화면이 사라짐');
    await p.close();

    // 타이머가 돌고 있음 / 멈춘 채 값이 남음 / 스톱워치가 멈춘 채 값이 남음: 각각 확인창
    for (const [label, setup] of [
      ['타이머가 돌 때', async (q) => { await tid(q, 'timer-tm-toggle').click(); }],
      ['타이머가 멈춘 채 값이 남았을 때', async (q) => { await tid(q, 'timer-tm-toggle').click(); await q.waitForTimeout(60); await tid(q, 'timer-tm-toggle').click(); }],
      ['스톱워치가 멈춘 채 값이 남았을 때', async (q) => { await tid(q, 'timer-sw-toggle').click(); await q.waitForTimeout(60); await tid(q, 'timer-sw-toggle').click(); }],
    ]) {
      [p, d] = await open();
      await setup(p);
      await tid(p, 'timer-lock').click();
      await until(() => d.msgs.length === 1, `확인창(${label})`);
      await p.waitForTimeout(200);
      eq([d.msgs, await p.locator('#timerApp').isVisible()], [[MSG], true], `[잠그기] ${label}: 확인창 한 번, 취소하면 안 잠김`);
      await p.close();
    }
    // 초기화해서 비운 뒤에는 다시 확인창 없이 잠김
    [p, d] = await open();
    await tid(p, 'timer-sw-toggle').click();
    await tid(p, 'timer-sw-reset').click();
    await Promise.all([p.waitForEvent('load'), tid(p, 'timer-lock').click()]);
    await locked(p);
    eq(d.msgs, [], '[잠그기] 스톱워치를 시작했다가 초기화해 비우면 확인창 없이 잠김');
    await p.close();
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
    try { eq(yts.flatMap((y) => y.blocked), [], `유튜브 쪽 실제 요청 0건(가짜 iframe_api 응답 ${yts.reduce((s, y) => s + y.api.length, 0)}건, 그 밖의 유튜브·googlevideo 요청은 막고 기록: 0건)`); } catch (e) { failed.push('유튜브'); console.log('  실패: ' + e.message); }
    try { eq(errors, [], '페이지 오류 없음'); } catch (e) { failed.push('페이지 오류'); console.log('  실패: ' + e.message); }
    try { eq(consoles.filter((t) => t.includes(ADMIN_CODE)), [], '콘솔에 관리자 비밀번호가 안 나옴'); } catch (e) { failed.push('콘솔'); console.log('  실패: ' + e.message); }
    return { ok: failed.length === 0, pass: counter.pass, failed };
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
}
