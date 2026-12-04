// Playwright 도우미: 브라우저에서 나가는 모든 요청을 가로채 운영 DB 로는 한 건도 못 나가게 한다.
//  - https://*.supabase.co/** → 로컬 대리 서버(server.mjs)로 보내 답을 받아 페이지에 돌려줌(운영 주소로는 연결하지 않음)
//  - 로컬 대리 서버 주소(127.0.0.1/localhost)·data:·blob:·about: → 통과
//  - 그 밖의 외부 주소 → 막고(abort) 기록. guard.assertClean() 이 기록이 있으면 시험을 실패시킨다.
//  - 방어를 한 겹 더: Chrome 이 127.0.0.1 말고는 이름 풀이를 아예 못 하게 한다(웹소켓처럼 route 에 안 잡히는 것도 막힘).
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { ADMIN_CODE } from './db.mjs';

/** Chrome(설치된 것) 우선, 없으면 playwright 가 받은 chromium. 외부 이름 풀이는 막는다. */
export async function launchBrowser(opts = {}) {
  const args = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'];
  try { return await chromium.launch({ channel: 'chrome', args, ...opts }); }
  catch { return await chromium.launch({ args, ...opts }); }
}

/**
 * context(또는 page)에 대리 라우팅을 건다.
 * @param target   BrowserContext 또는 Page
 * @param serverUrl 대리 서버 주소(예: http://127.0.0.1:54330)
 * @returns {{ blocked: string[], proxied: {method,url,status}[], assertClean(): void }}
 */
export async function guardNetwork(target, serverUrl) {
  const local = new URL(serverUrl);
  const blocked = [];
  const proxied = [];
  await target.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (['data:', 'blob:', 'about:'].includes(u.protocol)) return route.continue();
    if (u.origin === local.origin) return route.continue();
    if (u.protocol === 'https:' && u.hostname.endsWith('.supabase.co')) {
      // 운영 주소의 경로·본문만 로컬 서버에 그대로 넘긴다(운영 쪽으로는 연결하지 않음)
      const hdr = { ...req.headers() };
      for (const k of ['host', 'origin', 'referer', 'content-length', 'accept-encoding']) delete hdr[k];
      let resp;
      try {
        resp = await fetch(local.origin + u.pathname + u.search, { method: req.method(), headers: hdr, body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() ?? undefined });
      } catch (e) { blocked.push(`대리 서버 연결 실패: ${req.method()} ${req.url()} (${e.message})`); return route.abort(); }
      const headers = Object.fromEntries(resp.headers);
      delete headers['content-encoding']; delete headers['content-length'];
      proxied.push({ method: req.method(), url: req.url(), status: resp.status });
      return route.fulfill({ status: resp.status, headers: { ...headers, 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await resp.arrayBuffer()) });
    }
    blocked.push(`${req.method()} ${req.url()}`);
    return route.abort('blockedbyclient');
  });
  return {
    blocked, proxied,
    assertClean() {
      if (blocked.length) throw new Error('허용되지 않은 외부 요청이 있었어요(운영 DB 접근 포함 가능):\n  ' + blocked.join('\n  '));
    },
  };
}

/** 새 context + 가드(기본 1280x900·ko-KR). 끝에 ctx.close() */
export async function guardedContext(browser, serverUrl, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ko-KR', ...ctxOpts });
  return { ctx, guard: await guardNetwork(ctx, serverUrl) };
}

/** 한 번에: 브라우저 + 새 context(+가드) 만들기. 끝나면 await env.close() */
export async function openTestBrowser(serverUrl, ctxOpts = {}) {
  const browser = await launchBrowser();
  const { ctx: context, guard } = await guardedContext(browser, serverUrl, ctxOpts);
  return { browser, context, guard, newPage: () => context.newPage(), async close() { await browser.close(); } };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tid = (page, id) => page.locator(`[data-testid="${id}"]`);
/** page.waitForFunction 을 30ms 마다 확인으로 */
export const waitFn = (page, fn, arg, timeout = 60000) => page.waitForFunction(fn, arg, { timeout, polling: 30 });

/** 확인·입력 상자 모아 두기. 대답은 answer(d)(true 면 확인, 문자열이면 prompt 에 그 글, 아니면 취소) 또는 plan(...) 으로 미리 넣은 차례(true = 확인, false = 취소, 비면 취소) */
export function dialogs(page, answer) {
  const seen = [], queue = [];
  page.on('dialog', async (d) => {
    seen.push({ type: d.type(), msg: d.message() });
    const a = answer ? answer(d) : queue.shift();
    if (a) await d.accept(typeof a === 'string' ? a : undefined); else await d.dismiss();
  });
  return { seen, plan: (...a) => queue.push(...a) };
}

/** 확인 통과 횟수를 세며 콘솔에 "통과: …"를 적는 ok·eq(관리자·사전 답사 시험용). 실패는 assert 가 던짐 */
export function passCounter() {
  const c = { pass: 0 };
  c.ok = (cond, msg) => { assert.ok(cond, msg); c.pass++; console.log('  통과: ' + msg); };
  c.eq = (a, b, msg) => { assert.deepEqual(a, b, `${msg}\n    기대: ${JSON.stringify(b)}\n    실제: ${JSON.stringify(a)}`); c.pass++; console.log('  통과: ' + msg); };
  return c;
}

/**
 * 관리자 페이지에 들어간 적 있는 기기처럼 localStorage 에 시험 비밀번호를 미리 둔다(draw.html·score.html·visit.html 은 읽지 않음).
 * open: 칸 열림 기억('team-picker-board-open') — undefined 면 건드리지 않고, null 이면 이 탭을 처음 열 때만 지우고(앞 시험에서 연 칸이 남지 않게), 객체면 그때 그 값으로 둔다.
 */
export function rememberAdmin(target, open) {
  return target.addInitScript(({ c, o, f }) => {
    try {
      localStorage.setItem('team-picker-admin', JSON.stringify(c));
      if (f && !sessionStorage.getItem('fresh')) {
        sessionStorage.setItem('fresh', '1');
        if (o) localStorage.setItem('team-picker-board-open', JSON.stringify(o)); else localStorage.removeItem('team-picker-board-open');
      }
    } catch {}
  }, { c: ADMIN_CODE, o: open ?? null, f: open !== undefined });
}

/** 참가자 화면(index.html, goto 뒤): 이미 로그인돼 있지 않으면 부서·이름으로 로그인하고 메인 메뉴(#goMenu)가 보일 때까지 기다림 */
export async function participantLogin(page, { dept, name }) {
  if (await page.locator('#goMenu').isHidden()) {
    await page.locator('#dept option', { hasText: dept }).waitFor({ state: 'attached', timeout: 10000 });
    await page.locator('#dept').selectOption({ label: dept });
    await page.locator('#name').fill(name);
    await page.locator('#loginBtn').click();
  }
  await page.locator('#goMenu').waitFor({ state: 'visible', timeout: 10000 });
}

/**
 * 발표용 화면(draw·score)의 비밀번호 입구: 서버 확인이 끝날 때까지 기다린 뒤(같은 탭이면 저절로 들어감) 아직 입구면 비밀번호를 넣고 Enter. 직접 넣었으면 true.
 * @param opt { global: 'window 의 상태 이름(__draw·__score)', code: 비밀번호 칸 locator, err: 오류 글 locator, pw }
 */
export async function enterGate(page, { global, code, err, pw = ADMIN_CODE }) {
  const settled = () => waitFn(page, (g) => { const d = window[g]; return d && (d.view !== 'login' || (!d.busy && d.gate !== 'checking')); }, global);
  const view = () => page.evaluate((g) => window[g].view, global);
  await settled();
  if ((await view()) !== 'login') return false;
  await code.fill(pw);
  await code.press('Enter');
  await settled();
  if ((await view()) === 'login') throw new Error(`입구를 통과하지 못함: ${await err.innerText()}`);
  return true;
}

/**
 * 시나리오 하나씩 돌리고 결과를 모으는 도구(draw·score 용). 시나리오 번호를 `only` 로 거르고, 환경변수 TEST_SHARD=k/n 이면 n 몫 중 k 번째만 돌림.
 * 각 시나리오 s 는 ok·eq·note 를 쓰고, 끝날 때 외부 요청 0건·pageerror 0건·콘솔에 관리자 비밀번호 없음을 자동으로 확인한 뒤 context 를 닫는다.
 * @returns { cur: 지금 도는 시나리오, scenario(num, name, fn), newCtx(browser, serverUrl, opts) }
 */
export function scenarioRunner({ only, results, norm = JSON.stringify, realTime = new Set() }) {
  const shard = (process.env.TEST_SHARD || '').match(/^(\d+)\/(\d+)$/);
  let seq = 0;
  const r = {
    cur: null,
    async scenario(num, name, fn) {
      if (only.length && !only.includes(String(num))) return;
      if (shard && seq++ % Number(shard[2]) !== Number(shard[1]) - 1) return;
      const t0 = Date.now();
      const s = { num, name, checks: 0, fails: [], notes: [], guards: [], errors: [], ctxs: [], consoles: [] };
      s.ok = (c, msg) => { s.checks++; if (!c) s.fails.push(msg); return !!c; };
      s.eq = (a, b, msg) => s.ok(norm(a) === norm(b), `${msg}: 실제 ${JSON.stringify(a)} / 기대 ${JSON.stringify(b)}`);
      s.note = (m) => s.notes.push(m);
      r.cur = s;
      process.stdout.write(`[${num}] ${name} ... `);
      try { await fn(s); } catch (e) { s.fails.push('예외: ' + String(e.stack || e).split('\n').slice(0, 6).join(' | ')); }
      for (const g of s.guards) s.ok(g.blocked.length === 0, `허용 안 된 외부 요청: ${g.blocked.join(', ')}`); // 운영 DB 등 외부 접근 0건
      s.ok(s.errors.length === 0, `페이지 오류(pageerror): ${s.errors.join(' | ')}`);
      s.ok(!s.consoles.some((t) => t.includes(ADMIN_CODE)), '콘솔에 관리자 비밀번호가 안 나옴'); // 모든 시나리오 공통
      for (const c of s.ctxs) await c.close().catch(() => {});
      const ok = s.fails.length === 0;
      results.push({ num, name, ok, checks: s.checks, fails: s.fails, notes: s.notes, ms: Date.now() - t0 });
      console.log(`${ok ? '통과' : '실패'} (${s.checks}개 확인, ${((Date.now() - t0) / 1000).toFixed(1)}초)`);
      for (const f of s.fails) console.log('    ✗ ' + f);
      for (const n of s.notes) console.log('    · ' + n);
      r.cur = null;
    },
    /** 지금 시나리오에 딸린 새 context(+가드, 오류·콘솔 모으기, code:true 면 비밀번호 저장, realTime 에 든 시나리오가 아니면 연출 단축). 기본 1280x720 */
    async newCtx(browser, serverUrl, { code, ...rest } = {}) {
      const { ctx, guard } = await guardedContext(browser, serverUrl, { viewport: { width: 1280, height: 720 }, ...rest });
      const s = r.cur;
      s.guards.push(guard);
      s.ctxs.push(ctx);
      ctx.on('page', (p) => { p.on('pageerror', (e) => s.errors.push(e.message)); p.on('console', (m) => s.consoles.push(m.text())); });
      if (code) await rememberAdmin(ctx);
      if (!realTime.has(String(s.num))) await fastTiming(ctx);
      return { ctx, guard };
    },
  };
  return r;
}

/**
 * 시험 전용: 이 context(또는 page)에서 draw.js·score.js 의 연출 시간(설정 이름이 …Ms 인 것)을 scale 배로 줄인다.
 * 페이지는 window.__TEST_TIMING__ 함수가 있을 때만 그 값을 쓴다(addInitScript 로만 넣음, 주소로는 못 켬).
 * 시간 자체를 재는 시나리오(룰렛 최소 시간·보호 시간·점수 연출 길이 등)에는 걸지 않는다.
 * 그대로 두는 것: 폴링·저장 확인·요청 번호 기억(pollMs·verifyMs·pendMs), 소리 길이(reducedSoundMs), 룰렛 칸 간격·움직임 줄이기 시간.
 */
export function fastTiming(target, scale = 0.1) {
  return target.addInitScript((s) => {
    const keep = ['pollMs', 'verifyMs', 'pendMs', 'reducedSoundMs', 'rouletteTickMs', 'reducedSpinMs'];
    const cut = (v) => (typeof v === 'number' ? Math.round(v * s) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Math.round(x * s)])));
    window.__TEST_TIMING__ = (C) => Object.fromEntries(Object.keys(C).filter((k) => k.endsWith('Ms') && !keep.includes(k)).map((k) => [k, cut(C[k])]));
  }, scale);
}
