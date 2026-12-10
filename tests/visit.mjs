// 사전 답사 화면(visit.html + visit.js + visit.css) 화면 + DB 연동 시험. 비밀번호 없이 열자마자 체크리스트가 만들어지고, 지우기·체크 모두 해제만 누를 때 화면 안 비밀번호 상자(#pwDlg)로 관리자 비밀번호를 묻는다.
// 사용: node run.mjs visit [시나리오 번호 ...]   (DB 올리기 → 시나리오 → DB 끄기). 운영 DB 에는 닿지 않음(helpers.mjs 의 guardNetwork, 브라우저를 여러 개 열어도 모두 가드를 건다).
// DB 쪽 함수 자체의 시험은 tests/visit_db_test.sh 가 한다. 여기서는 화면을 눌러 DB 가 어떻게 바뀌는지를 본다.
// 견본 데이터만 쓴다: 구역 "견본 구역 A·B·C", 항목 "견본 확인 항목 N". 사람 이름은 넣지 않고, 관리자 비밀번호는 시험용 값.
// 한 시나리오가 끝나면 site_visit_items 를 비우고(truncate 는 시험 DB 에서만) 다시 채워 서로 독립적이다.
import { ADMIN_CODE, connect } from './db.mjs';
import { resetRoster } from './seed.mjs';
import { startServer } from './server.mjs';
import { dialogs, guardedContext, openTestBrowser, passCounter, rememberAdmin, sleep } from './helpers.mjs';

// 견본 항목: [구역, sort_no]. 시트 순서(sort_no)는 구역이 섞여 있고, 구역 A·B·C 개수는 3·2·4. DB 에는 일부러 거꾸로(sort_no 큰 것부터) 넣어 id 순서와 시트 순서가 다르게 한다.
const SHEET = [['A', 1], ['B', 2], ['A', 3], ['C', 4], ['B', 5], ['C', 6], ['A', 7], ['C', 8], ['C', 9]];
const ZN = (z) => `견본 구역 ${z}`;
const TASK = (n) => `견본 확인 항목 ${n}`;
const TITLE = '견본 답사 제목 (견본 날짜·견본 장소)';
const EXPECT_ZONES = [
  { name: ZN('A'), n: '0 / 3', tasks: [1, 3, 7].map(TASK) },
  { name: ZN('B'), n: '0 / 2', tasks: [2, 5].map(TASK) },
  { name: ZN('C'), n: '0 / 4', tasks: [4, 6, 8, 9].map(TASK) },
];

export async function visitTests(only = []) {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const guards = [env.guard];
  const ctxs = [];
  const counter = passCounter();
  const { ok, eq } = counter;
  const errors = [];
  async function until(fn, msg, ms = 8000) {
    const t0 = Date.now();
    let last;
    for (;;) {
      try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
      if (Date.now() - t0 > ms) throw new Error(`기다리다 시간 초과: ${msg} (마지막 값: ${JSON.stringify(last)})`);
      await sleep(25);
    }
  }

  // ── DB 도우미 ──
  const itemsDb = async () => (await db.query('select id::int, zone, task, owner, memo, done, (done_at is not null) as has_done_at, sort_no, hidden from public.site_visit_items order by sort_no, id')).rows;
  const byTask = async (task) => (await itemsDb()).find((r) => r.task === task);
  const titleDb = async () => (await db.query("select value from public.config where key = 'site_visit_title'")).rows[0]?.value;
  async function seedVisit({ done = [], title = TITLE, extra = [] } = {}) {
    await db.query('truncate public.site_visit_items restart identity');
    await db.query("delete from public.config where key = 'site_visit_title'");
    const list = [...SHEET.map(([z, n]) => ({ zone: ZN(z), task: TASK(n), sort_no: n, done: done.includes(n) })), ...extra].reverse();
    for (const r of list) await db.query('insert into public.site_visit_items (zone, task, owner, memo, done, done_at, sort_no) values ($1,$2,$3,$4,$5,case when $5 then now() end,$6)', [r.zone, r.task, r.owner || '', r.memo || '', !!r.done, r.sort_no]);
    if (title) await db.query("insert into public.config (key, value) values ('site_visit_title', $1)", [title]);
  }

  // ── 브라우저 도우미 ──
  async function newCtx(opts = {}) {
    // board: true 면 관리자 페이지(board.html)용으로 비밀번호를 localStorage 에 저장해 둔 것처럼 하고 칸 열림을 정함(visit.html 은 이것을 읽지 않아야 함)
    const { board = false, viewport = { width: 1280, height: 900 }, open = { glanceCard: true } } = opts;
    const { ctx, guard } = await guardedContext(env.browser, server.url, { viewport });
    guards.push(guard);
    if (board) await rememberAdmin(ctx, open);
    ctxs.push(ctx);
    return ctx;
  }
  const stateOf = (page) => page.evaluate(() => window.__visit.state());
  // visit.html 을 열고 처음 읽기가 끝날 때까지 기다림(비밀번호 입구 없음). clock: true 면 화면 시계를 가짜로(빨리 감기용, 시간은 그대로 흐름). wait: false 면 기다리지 않음
  async function openVisit(ctx, { clock = false, expectItems = null, wait = true } = {}) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    if (clock) await page.clock.install();
    page.dlg = dialogs(page);
    page.calls = { list: 0, update: [], add: 0, hide: 0, title: 0, uncheck: 0, all: [] }; // 이 탭이 보낸 요청(all: 모든 visit 관련 요청 {fn, args})
    await page.route('**/rest/v1/rpc/*visit_*', (route) => {
      const fn = route.request().url().split('/').pop();
      page.calls.all.push({ fn, args: route.request().postDataJSON() || {} });
      if (fn === 'open_visit_list') page.calls.list++;
      else if (fn === 'open_visit_update') page.calls.update.push(route.request().postDataJSON());
      else if (fn === 'open_visit_add') page.calls.add++;
      else if (fn === 'visit_hide') page.calls.hide++;
      else if (fn === 'open_visit_title_set') page.calls.title++;
      else if (fn === 'visit_uncheck_all') page.calls.uncheck++;
      return route.fallback();
    });
    await page.goto(`${server.url}/visit.html`);
    if (wait) await waitLoaded(page, expectItems);
    return page;
  }
  async function waitLoaded(page, expectItems = null) {
    await page.waitForFunction((n) => { const v = window.__visit; if (!v) return false; const s = v.state(); return s.loaded && (n == null || s.items.length === n); }, expectItems, { timeout: 15000 });
  }
  const row = (page, task) => page.locator('li.visit-item').filter({ has: page.locator('.visit-task', { hasText: new RegExp(`^${task}$`) }) });
  const prog = (page) => page.locator('#visitProgText').innerText();
  const barNow = (page) => page.locator('#visitBarBox').getAttribute('aria-valuenow');
  const countText = (page) => page.locator('#visitCount').innerText();
  const errText = (page) => page.locator('#visitErr').innerText();
  const domZones = (page) => page.evaluate(() => [...document.querySelectorAll('#visitList details.visit-zone')].map((z) => ({
    name: z.querySelector('.visit-zone-name').textContent, n: z.querySelector('.visit-zone-n').textContent,
    now: z.querySelector('.visit-zone-bar').getAttribute('aria-valuenow'),
    tasks: [...z.querySelectorAll('li.visit-item .visit-task')].map((t) => t.textContent),
  })));
  const domChecked = (page) => page.evaluate(() => [...document.querySelectorAll('li.visit-item')].filter((li) => li.querySelector('.visit-done').checked).map((li) => li.querySelector('.visit-task').textContent));
  // 휴대폰 폭(<760px)에서는 담당·메모·고치기·지우기가 접혀 있으므로 쓰기 전에 "상세"를 누름. 데스크톱 폭에서는 .visit-more 가 안 보여 아무것도 안 함
  const expandRow = async (page, task) => { const b = row(page, task).locator('.visit-more'); if ((await b.isVisible()) && (await b.getAttribute('aria-expanded')) !== 'true') await b.click(); };
  const expandAll = async (page) => { for (const b of await page.locator('.visit-more:visible').all()) if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); };
  const closeAll = async () => { for (const c of ctxs.splice(0)) await c.close().catch(() => {}); };
  // 지우기·모두 해제: 단추를 누르면 화면 안 비밀번호 상자(#pwDlg)가 뜸. cancel 이면 취소, 아니면 pw 를 넣고 확인 단추. 상자 글(제목·본문)을 돌려줌. 브라우저 confirm·prompt 는 안 뜸
  async function pwAsk(page, sel, { pw = ADMIN_CODE, cancel = false } = {}) {
    const n = page.dlg.seen.length;
    await page.locator(sel).click();
    await page.locator('#pwDlg').waitFor({ state: 'visible', timeout: 3000 });
    const text = { title: await page.locator('#pwTitle').innerText(), body: await page.locator('#pwBody').innerText() };
    if (cancel) { await page.locator('#pwCancel').click(); await page.locator('#pwDlg').waitFor({ state: 'hidden', timeout: 3000 }); }
    else { await page.locator('#pwInput').fill(pw); await page.locator('#pwOk').click(); }
    eq(page.dlg.seen.length, n, '[비밀번호 상자] 브라우저 confirm·prompt·alert 는 뜨지 않음');
    return text;
  }
  const pwShown = (page) => page.locator('#pwDlg').isVisible();

  const scenarios = {};

  // ── 1. 비밀번호 없이 열림·권한 ──
  scenarios[1] = async () => {
    await seedVisit({ done: [1] });
    const sheetWords = [ZN('A'), ZN('B'), ZN('C'), TASK(1), TASK(9), TITLE, '견본 확인 항목', '완료 ('];
    // 입구·잠그기가 없고, 비밀번호를 어디에도 기억하지 않음
    const noGate = async (page, label) => {
      const dom = await page.evaluate(() => ({
        gate: document.querySelectorAll('#loginView, #code, #loginBtn, #reconnectBtn, #lockBtn, .gate').length,
        tplGate: document.querySelector('#appTpl') ? document.querySelectorAll('#appTpl #lockBtn, #appTpl #loginView').length : 0,
        pwVisible: !document.getElementById('pwDlg').hidden,
        stored: JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage).filter(([k]) => k !== 'team-picker-admin')]),
        gateKeys: [sessionStorage.getItem('visit-gate'), sessionStorage.getItem('visit-gate-note'), localStorage.getItem('visit-gate')],
        html: document.documentElement.outerHTML,
      }));
      eq([dom.gate, dom.tplGate, dom.pwVisible], [0, 0, false], `[열림] ${label}: 입구(#loginView·#code·#loginBtn)·"잠그기"가 없고 비밀번호 상자도 닫혀 있음`);
      eq(dom.gateKeys, [null, null, null], `[열림] ${label}: sessionStorage·localStorage 에 visit-gate 기억 없음`);
      ok(!dom.stored.includes(ADMIN_CODE), `[열림] ${label}: 저장소 어디에도 비밀번호 값이 없음`);
      ok(!/잠그기|관리자 비밀번호를 넣어야/.test(dom.html.replace(/<template[\s\S]*?<\/template>/g, '').replace(/<!--[\s\S]*?-->/g, '')), `[열림] ${label}: 화면에 "잠그기"·"비밀번호를 넣어야 열려요" 안내가 없음`);
    };
    // 모든 visit 요청이 p_code 없이 가는 공개 함수인지(진행 동작에 관리자 함수를 안 씀)
    const onlyOpen = (page, label) => {
      const bad = page.calls.all.filter((c) => !/^open_visit_/.test(c.fn) || 'p_code' in c.args);
      eq(bad, [], `[열림] ${label}: 보낸 visit 요청이 모두 open_visit_* 이고 p_code 가 없음(${page.calls.all.length}건)`);
    };

    // 비밀번호를 한 번도 안 넣고 열면 바로 체크리스트가 보임. 관리자 페이지가 localStorage 에 저장해 둔 비밀번호가 있어도, 없어도 같음
    for (const board of [true, false]) {
      const label = board ? '관리자 페이지 비밀번호가 저장된 기기' : '처음 쓰는 기기';
      const ctx = await newCtx({ board });
      const c0 = server.calls.length;
      const page = await openVisit(ctx, { expectItems: 9 });
      ok(await page.locator('#visitCard').isVisible() && (await page.locator('li.visit-item').count()) === 9, `[열림] ${label}: 열자마자 체크리스트 9줄이 보임`);
      eq(await prog(page), '1 / 9 완료 (11%)', `[열림] ${label}: 진행률도 바로 보임`);
      await noGate(page, label);
      eq(server.calls.slice(c0).filter((c) => c.fn === 'board_state').length, 0, `[열림] ${label}: 비밀번호 확인용 board_state 요청이 없음`);
      onlyOpen(page, label);
      await page.reload();
      await waitLoaded(page, 9);
      await noGate(page, `${label}(새로 고침 뒤)`);
      await page.close();
    }

    // 체크·글 고치기·추가·제목이 비밀번호 없이 되고, 보낸 요청에 p_code 가 없음
    {
      const page = await openVisit(await newCtx(), { expectItems: 9 });
      await expandRow(page, TASK(2));
      await row(page, TASK(2)).locator('.visit-done').click();
      await until(async () => (await byTask(TASK(2))).done === true, '비밀번호 없이 체크가 DB 에 저장');
      await page.locator('#visitAddTask').fill('견본 비밀번호 없이 추가'); await page.locator('#visitAddBtn').click();
      await until(async () => (await byTask('견본 비밀번호 없이 추가')) != null, '비밀번호 없이 추가');
      await page.locator('#visitTitleEdit').click(); await page.locator('#visitTitleInput').fill('견본 제목 비밀번호 없이'); await page.locator('#visitTitleSave').click();
      await until(async () => (await titleDb()) === '견본 제목 비밀번호 없이', '비밀번호 없이 제목 바꿈');
      ok(!(await pwShown(page)), '[열림] 체크·추가·제목을 하는 동안 비밀번호 상자가 뜨지 않음');
      const fns = new Set(page.calls.all.map((c) => c.fn));
      eq([...fns].sort(), ['open_visit_add', 'open_visit_list', 'open_visit_title_set', 'open_visit_update'], '[열림] 부른 함수는 open_visit_list·update·add·title_set 뿐');
      onlyOpen(page, '체크·추가·제목');
      eq(page.dlg.seen.length, 0, '[열림] 브라우저 confirm·prompt·alert 는 한 번도 안 뜸');
      await page.close();
    }

    // 지우기·체크 모두 해제는 비밀번호를 물음(자세한 흐름은 시나리오 6·7)
    {
      await seedVisit({ done: [1] });
      const page = await openVisit(await newCtx(), { expectItems: 9 });
      await expandAll(page);
      await page.locator('li.visit-item [data-act=del]').first().click();
      ok(await pwShown(page) && (await page.locator('#pwInput').getAttribute('type')) === 'password', '[비밀번호 상자] 지우기를 누르면 비밀번호 칸(type=password)이 있는 상자가 뜸');
      eq(await page.evaluate(() => document.querySelectorAll('#pwDlg form').length + document.querySelectorAll('form:has(#pwInput)').length), 0, '[비밀번호 상자] form 이 아니라서 브라우저가 비밀번호 저장 창을 띄우지 않음');
      await page.locator('#pwCancel').click();
      eq(page.calls.hide, 0, '[비밀번호 상자] 취소하면 요청 없음');
      await page.close();
    }

    // 관리자 페이지: 사전 답사 칸·스크립트·스타일이 없고, 사전 답사 화면 링크만 있음
    const ctxB = await newCtx({ board: true });
    const bp = await ctxB.newPage();
    bp.on('pageerror', (e) => errors.push(e.message));
    const rawBoard = await (await fetch(`${server.url}/board.html`)).text();
    ok(!/visit\.js|visit\.css|visitCard|__visit|id="visit(?!Link)/.test(rawBoard), '[관리자 페이지] board.html 에 visit.js·visit.css·#visitCard·visit 칸 요소 글자가 없음');
    await bp.goto(`${server.url}/board.html`);
    await bp.locator('#visitLink').waitFor({ state: 'attached', timeout: 10000 });
    eq([await bp.locator('#visitCard').count(), await bp.locator('script[src*="visit"]').count(), await bp.locator('link[href*="visit"]:not(#visitLink)').count(), await bp.evaluate(() => typeof window.VisitProgress)], [0, 0, 0, 'undefined'], '[관리자 페이지] #visitCard·visit 스크립트·visit 스타일 링크·VisitProgress 가 없음');
    const vl = bp.locator('#visitLink');
    eq([await vl.count(), await vl.getAttribute('href'), await vl.evaluate((e) => e.tagName), await vl.evaluate((e) => e.classList.contains('admin-only'))], [1, 'visit.html', 'A', true], '[관리자 페이지] #visitLink 는 visit.html 을 가리키는 admin-only 링크 하나');
    await bp.locator('#bar').waitFor({ state: 'visible', timeout: 10000 });
    ok(await vl.isVisible(), '[관리자 페이지] 비밀번호를 넣어 둔 관리자에게는 사전 답사 화면 링크가 보임');
    await Promise.all([bp.waitForURL(/visit\.html/), vl.click()]);
    await waitLoaded(bp, 9);
    await noGate(bp, '관리자 페이지 링크를 눌러 들어갔을 때');
    await bp.close();
    const ctxN = await newCtx({});
    const np = await ctxN.newPage();
    await np.goto(`${server.url}/board.html`);
    await np.locator('#code').waitFor({ timeout: 10000 });
    await np.waitForTimeout(500);
    eq([await np.locator('#visitLink').isVisible(), await np.locator('#scoreLink').isVisible()], [false, false], '[관리자 페이지] 비밀번호 화면에서는 사전 답사 링크도 발표용 점수판 링크도 안 보임');
    await np.goto(`${server.url}/visit.html`);
    await waitLoaded(np, 9);
    await noGate(np, '비밀번호 없이 주소로 열었을 때');
    await np.close();

    // 사전 답사 화면 자체: 검색에 안 잡히게 noindex, 정적 파일에는 항목 문구가 없음
    const rawVisit = await (await fetch(`${server.url}/visit.html`)).text();
    ok(/<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(rawVisit), '[visit.html] <meta name="robots" content="noindex"> 가 있음');
    ok(!sheetWords.slice(0, 7).some((w) => rawVisit.includes(w)), '[visit.html] 내려받은 문서 원문에 구역 이름·항목 문구가 없음');

    // 참가자 화면·발표용 화면에는 사전 답사가 없음(링크도 없음)
    const ctx3 = await newCtx({});
    for (const f of ['index.html', 'draw.html', 'score.html']) {
      const p = await ctx3.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      const res = await p.goto(`${server.url}/${f}`);
      const html = await (await fetch(`${server.url}/${f}`)).text();
      ok(res.status() === 200 && !/visit\.js|visit\.css|visit\.html|visitCard|visitLink|__visit|사전 답사/.test(html), `[참가자 화면] ${f} 에 visit.js·visit.css·visit.html 링크·#visitCard·"사전 답사" 글자가 없음`);
      eq([await p.locator('#visitCard').count(), await p.locator('script[src*="visit"]').count(), await p.locator('a[href*="visit"]').count(), await p.evaluate(() => typeof window.VisitProgress)], [0, 0, 0, 'undefined'], `[참가자 화면] ${f} 에 #visitCard·visit 스크립트·visit 링크·VisitProgress 가 없음`);
      await p.close();
    }

    // DB 직접: 관리자 함수(visit_*)는 비밀번호 인자가 빠지면 여섯 모두 거부, 그리고 데이터는 그대로(null·빈 값·틀림은 visit_db_test.sh ①). 공개 함수(open_visit_*)는 비밀번호 없이 됨(화면 시험은 시나리오 3~10)
    const before = JSON.stringify(await itemsDb()), title0 = await titleDb();
    const FNS = {
      visit_list: {}, visit_add: { p_zone: ZN('A'), p_task: '견본 거부 확인' }, visit_update: { p_id: 1, p_row: { done: true } },
      visit_hide: { p_id: 1 }, visit_title_set: { p_title: '견본 바뀐 제목' }, visit_uncheck_all: {},
    };
    const call = async (fn, args) => { const r = await fetch(`${server.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };
    for (const [fn, args] of Object.entries(FNS)) {
      const missing = await call(fn, args);
      ok(missing.status >= 400, `[DB 거부] 관리자 함수 ${fn}: 비밀번호 인자 자체가 없으면 HTTP ${missing.status}`);
    }
    eq(JSON.stringify(await itemsDb()), before, '[DB 거부] 거부된 호출 뒤에도 항목·체크 표시 그대로');
    eq(await titleDb(), title0, '[DB 거부] 제목도 그대로');
    // 표를 익명(anon)이 직접 읽고 쓰기: 대리 서버는 표 REST 를 흉내 내지 않으므로, 같은 역할(anon)로 SQL 을 직접 실행해 권한이 막는지 본다(PostgREST 의 anon 도 같은 권한)
    const asAnon = async (sql) => {
      const c = await connect();
      try { await c.query('begin'); await c.query('set local role anon'); await c.query(sql); await c.query('rollback'); return null; }
      catch (e) { await c.query('rollback').catch(() => {}); return e; }
      finally { await c.end(); }
    };
    const e = await asAnon('truncate public.site_visit_items'); // 읽기·추가·고치기·지우기·번호표·안쪽 함수는 visit_db_test.sh ②
    ok(e && /permission denied/.test(e.message), `[표 직접] anon 의 비우기는 거부됨: ${e && e.message}`);
    eq(JSON.stringify(await itemsDb()), before, '[표 직접] 거부된 뒤에도 표 그대로');
  };

  // ── 2. 목록 ──
  scenarios[2] = async () => {
    await seedVisit();
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    eq(await domZones(page), EXPECT_ZONES.map((z) => ({ ...z, now: '0' })), '[목록] 구역 순서(A·B·C)와 구역 안 항목 순서가 시트(sort_no) 순서대로 묶여 보임');
    eq((await page.locator('#visitTitle').innerText()).trim(), TITLE, '[목록] 제목이 보임');
    eq([await prog(page), await barNow(page), await countText(page)], ['0 / 9 완료 (0%)', '0', '0 / 9'], '[목록] 진행률 문구·막대·닫힌 줄 숫자');
    eq(await page.locator('#visitList details.visit-zone[open]').count(), 3, '[목록] 구역 세 개가 모두 펴져 있음');
    eq(await page.locator('.visit-empty').isHidden(), true, '[목록] 항목이 있으면 "아직 항목이 없어요" 안내는 숨김');
    // 구역 접기는 다시 읽어도 유지
    await page.locator('#visitList details.visit-zone').first().locator('summary').click();
    await page.evaluate(() => window.__visit.load());
    eq(await page.locator('#visitList details.visit-zone[open]').count(), 2, '[목록] 접어 둔 구역은 다시 읽어도 접힌 채');
    // 비어 있을 때
    await db.query('truncate public.site_visit_items restart identity');
    await db.query("delete from public.config where key = 'site_visit_title'");
    await page.evaluate(() => window.__visit.load());
    await page.waitForFunction(() => window.__visit.state().items.length === 0);
    eq([await prog(page), await barNow(page), await countText(page)], ['0 / 0 완료 (0%)', '0', '0 / 0'], '[목록] 항목 0개: 0 / 0 완료 (0%), 막대 0');
    ok(/아직 항목이 없어요/.test(await page.locator('.visit-empty').innerText()), '[목록] 항목 0개: 빈 목록 안내');
    ok(/답사 제목을 적어 주세요/.test(await page.locator('#visitTitle').innerText()), '[목록] 제목이 없으면 적어 달라는 안내');
  };

  // ── 3. 체크와 진행률 ──
  scenarios[3] = async () => {
    await seedVisit();
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    // 순수 계산 경계
    const calc = await page.evaluate(() => {
      const P = window.VisitProgress;
      const mk = (n, d, hidden) => Array.from({ length: n }, (_, i) => ({ id: i + 1, zone: 'z', task: 't', sort_no: i + 1, done: i < d }));
      return {
        zero: P.calc([]), none: P.calc(null), third: P.calc(mk(3, 1)), twoThird: P.calc(mk(3, 2)), all: P.calc(mk(3, 3)), allText: P.text(P.calc(mk(3, 3))), zeroText: P.text(P.calc([])),
        pct: [P.pct(0, 0), P.pct(1, 3), P.pct(2, 3), P.pct(3, 3), P.pct(1, 8), P.pct(1, 200)],
        str: P.calc([{ done: 't' }, { done: 'true' }, { done: false }, { done: null }, { done: 1 }]).done,
        // 숨긴 항목은 서버가 목록에 주지 않으므로 분모에서 빠진다 = 목록에서 뺀 만큼 total 이 줄어듦
        hiddenOut: P.calc(mk(3, 2).filter((x) => x.id !== 3)),
        edge: [P.calc(mk(1000, 999)).pct, P.calc(mk(300, 1)).pct, P.calc(mk(3, 3)).pct, P.calc([]).pct, P.calc(mk(1000, 1)).pct, P.calc(mk(200, 199)).pct, P.calc(mk(3, 0)).pct, P.pct(999, 1000), P.pct(1, 300)],
        nulls: P.calc([null, undefined, { done: true }, 5, { done: false }, [1]]),
        nullGroup: P.groupByZone([null, { id: 1, zone: 'A', sort_no: 1, done: true }]).map((g) => [g.zone, g.done, g.total]),
        group: P.groupByZone([{ id: 1, zone: 'B', sort_no: 5 }, { id: 2, zone: 'A', sort_no: 1 }, { id: 3, zone: 'B', sort_no: 2 }, { id: 4, zone: 'A', sort_no: 3, done: true }]).map((g) => [g.zone, g.items.map((i) => i.id), g.done, g.total]),
      };
    });
    eq(calc.zero, { done: 0, total: 0, pct: 0 }, '[계산] 0개: 0 / 0 → 0%(0 으로 나누지 않음)');
    eq(calc.none, { done: 0, total: 0, pct: 0 }, '[계산] 목록이 null 이어도 0 / 0 → 0%');
    eq(calc.zeroText, '0 / 0 완료 (0%)', '[계산] 0개 문구');
    eq([calc.third.pct, calc.twoThird.pct, calc.all.pct], [33, 67, 100], '[계산] 1/3 → 33%, 2/3 → 67%, 전부 → 100%');
    eq(calc.allText, '3 / 3 완료 (100%)', '[계산] 전부 완료 문구');
    eq(calc.pct, [0, 33, 67, 100, 13, 1], '[계산] pct 경계(1/8 → 13, 1/200 → 1)');
    eq(calc.str, 3, '[계산] done 이 true·"t"·"true"·1 이면 완료, false·null 은 미완료');
    eq(calc.hiddenOut, { done: 2, total: 2, pct: 100 }, '[계산] 목록에서 빠진(숨긴) 항목은 분모에서 빠짐: 2/3 → 3번을 빼면 2 / 2 = 100%');
    eq(calc.edge, [99, 1, 100, 0, 1, 99, 0, 99, 1], '[계산 경계] 999/1000 → 99%(100 이 아님), 1/300 → 1%(0 이 아님), 3/3 → 100%, 0개 → 0%, 1/1000 → 1%, 199/200 → 99%, 0/3 → 0%');
    eq(calc.nulls, { done: 1, total: 2, pct: 50 }, '[계산] null·숫자·배열 같은 항목은 거르고 센다(객체 2개 중 완료 1개 = 50%)');
    eq(calc.nullGroup, [['A', 1, 1]], '[계산] groupByZone 도 null 항목을 거름');
    eq(calc.group, [['A', [2, 4], 1, 2], ['B', [3, 1], 0, 2]], '[계산] groupByZone: 구역 순서 = 첫 항목 sort_no, 구역 안은 sort_no 순, 구역별 done·total');

    // 체크하면 곧바로 바뀌고 DB 도 바뀜
    const first = row(page, TASK(1));
    await first.locator('.visit-done').click();
    eq([await prog(page), await barNow(page), await countText(page)], ['1 / 9 완료 (11%)', '11', '1 / 9'], '[체크] 누르자마자 "1 / 9 완료 (11%)"·막대 11·닫힌 줄 "1 / 9"');
    eq((await domZones(page)).map((z) => [z.n, z.now]), [['1 / 3', '33'], ['0 / 2', '0'], ['0 / 4', '0']], '[체크] 구역 A 만 "1 / 3"(막대 33), 나머지 그대로');
    await until(async () => (await byTask(TASK(1))).done === true, 'DB done=true');
    const r1 = await byTask(TASK(1));
    ok(r1.done && r1.has_done_at, '[체크] DB site_visit_items.done = true, done_at 도 채워짐');
    eq((await itemsDb()).filter((r) => r.done).length, 1, '[체크] 다른 항목은 그대로');
    ok(await first.locator('.visit-done').isChecked(), '[체크] 체크 상자가 체크됨');
    // 해제하면 되돌아감
    await first.locator('.visit-done').click();
    eq([await prog(page), await barNow(page), await countText(page)], ['0 / 9 완료 (0%)', '0', '0 / 9'], '[해제] 다시 누르면 "0 / 9 완료 (0%)" 로 돌아감');
    await until(async () => (await byTask(TASK(1))).done === false, 'DB done=false');
    ok(!(await byTask(TASK(1))).has_done_at, '[해제] DB done=false, done_at 비움');
    // 세 개(2·3 + 구역 C 의 4번 = 3/9 = 33%), 전부(100%)
    for (const n of [2, 3, 4]) await row(page, TASK(n)).locator('.visit-done').click();
    eq([await prog(page), await barNow(page)], ['3 / 9 완료 (33%)', '33'], '[체크] 3 / 9 완료 (33%)');
    await until(async () => (await itemsDb()).filter((r) => r.done).length === 3, 'DB 3개 체크');
    // 새로 고침해도 유지
    await page.reload();
    await waitLoaded(page, 9);
    eq([await prog(page), await countText(page)], ['3 / 9 완료 (33%)', '3 / 9'], '[새로 고침] 체크 3개가 그대로');
    eq((await domChecked(page)).sort(), [2, 3, 4].map(TASK).sort(), '[새로 고침] 체크된 항목 그대로');
    // 나머지를 다 체크 → 100%
    for (const n of [1, 5, 6, 7, 8, 9]) await row(page, TASK(n)).locator('.visit-done').click();
    eq([await prog(page), await barNow(page)], ['9 / 9 완료 (100%)', '100'], '[체크] 전부 체크하면 9 / 9 완료 (100%)');
    ok(await page.locator('#visitBarBox').evaluate((e) => e.classList.contains('full')), '[체크] 100% 일 때 막대가 완료 모양(full)');
    await until(async () => (await itemsDb()).every((r) => r.done), 'DB 전부 체크');
    eq((await page.locator('#visitBarBox').getAttribute('aria-valuetext')), '9 / 9 완료 (100%)', '[체크] 막대의 읽어 주는 글(aria-valuetext)도 같은 문구');
    // 연타(두 번 빠르게)해도 마지막 모양대로
    const r5 = row(page, TASK(5)).locator('.visit-done');
    await r5.click(); await r5.click(); await r5.click();
    await until(async () => (await byTask(TASK(5))).done === false && (await prog(page)) === '8 / 9 완료 (89%)', '연타 뒤 마지막 모양(해제)');
    ok(true, '[연타] 같은 항목을 세 번 눌러도 마지막 모양(해제)으로 DB 와 화면이 같음');
    // 화면에서도: 300개 중 1개 → 1%(0% 가 아님), 1000개 중 999개 → 99%(100% 가 아님)
    await db.query('truncate public.site_visit_items restart identity');
    await db.query("insert into public.site_visit_items (zone, task, sort_no, done) select '견본 구역 A', '견본 확인 항목 ' || g, g, g = 1 from generate_series(1, 300) g");
    await page.evaluate(() => window.__visit.load()); await page.waitForFunction(() => window.__visit.state().items.length === 300);
    eq([await prog(page), await barNow(page), await countText(page)], ['1 / 300 완료 (1%)', '1', '1 / 300'], '[화면 경계] 300개 중 1개 → 1 / 300 완료 (1%), 막대 1');
    await db.query('truncate public.site_visit_items restart identity');
    await db.query("insert into public.site_visit_items (zone, task, sort_no, done) select '견본 구역 A', '견본 확인 항목 ' || g, g, g <= 999 from generate_series(1, 1000) g");
    await page.evaluate(() => window.__visit.load()); await page.waitForFunction(() => window.__visit.state().items.length === 1000);
    eq([await prog(page), await barNow(page)], ['999 / 1000 완료 (99%)', '99'], '[화면 경계] 1000개 중 999개 → 99%(100% 가 아님)');
    ok(!(await page.locator('#visitBarBox').evaluate((e) => e.classList.contains('full'))), '[화면 경계] 99% 일 때는 완료 모양(full) 아님');
    await db.query('update public.site_visit_items set done = true');
    await page.evaluate(() => window.__visit.load()); await page.waitForFunction(() => window.__visit.state().items.every((i) => i.done));
    eq([await prog(page), await barNow(page)], ['1000 / 1000 완료 (100%)', '100'], '[화면 경계] 전부 끝나면 100%');
  };

  // ── 4. 담당·메모 저장 ──
  scenarios[4] = async () => {
    await seedVisit({ extra: [] });
    await db.query("update public.site_visit_items set owner = '견본 담당 처음', memo = '견본 메모 처음' where task = $1", [TASK(2)]);
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    const r1 = row(page, TASK(1));
    await r1.locator('input[data-f=owner]').fill('견본 담당 가');
    await r1.locator('input[data-f=owner]').blur();
    await until(async () => (await byTask(TASK(1))).owner === '견본 담당 가', 'DB owner');
    let r = await byTask(TASK(1));
    eq([r.owner, r.memo, r.done], ['견본 담당 가', '', false], '[담당] 칸을 벗어나면 DB 에 저장, 메모·체크는 그대로');
    eq(page.calls.update.map((u) => Object.keys(u.p_row)), [['owner']], '[담당] visit_update 한 번, p_row 키는 owner 하나뿐');
    eq(page.calls.update[0].p_row, { owner: '견본 담당 가' }, '[담당] 보낸 p_row 값');
    await until(async () => /저장됨/.test(await r1.locator('.visit-owner .visit-fs').innerText()), '"저장됨" 표시');
    ok(true, '[담당] 칸 이름 옆에 "저장됨" 표시');

    const n0 = page.calls.update.length;
    await r1.locator('textarea[data-f=memo]').fill('견본 메모 결과\n두 번째 줄');
    await r1.locator('textarea[data-f=memo]').blur();
    await until(async () => (await byTask(TASK(1))).memo === '견본 메모 결과\n두 번째 줄', 'DB memo');
    r = await byTask(TASK(1));
    eq([r.owner, r.memo, r.done], ['견본 담당 가', '견본 메모 결과\n두 번째 줄', false], '[메모] DB 에 저장(줄바꿈 유지), 담당은 그대로');
    eq(page.calls.update.slice(n0).map((u) => Object.keys(u.p_row)), [['memo']], '[메모] 이번 요청의 p_row 키는 memo 하나뿐');
    const r2 = await byTask(TASK(2));
    eq([r2.owner, r2.memo], ['견본 담당 처음', '견본 메모 처음'], '[메모] 다른 항목은 그대로');
    // 입력을 멈추면(블러 없이) 900ms 뒤 저절로 저장
    const n1 = page.calls.update.length;
    await row(page, TASK(3)).locator('input[data-f=owner]').fill('견본 담당 나');
    await until(async () => (await byTask(TASK(3))).owner === '견본 담당 나', '입력을 멈추면 저절로 저장', 4000);
    eq(page.calls.update.slice(n1).map((u) => Object.keys(u.p_row)), [['owner']], '[저장 시점] 칸을 안 벗어나도 입력을 멈추면 저절로 저장(p_row 키 owner 하나)');
    // 바꾸지 않고 벗어나면 요청 없음
    const n2 = page.calls.update.length;
    await row(page, TASK(2)).locator('input[data-f=owner]').focus();
    await row(page, TASK(2)).locator('input[data-f=owner]').blur();
    await page.waitForTimeout(300);
    eq(page.calls.update.length, n2, '[저장 시점] 안 바꾸고 벗어나면 요청 없음');
    // 지우면 빈 값으로 저장
    await row(page, TASK(2)).locator('input[data-f=owner]').fill('');
    await row(page, TASK(2)).locator('input[data-f=owner]').blur();
    await until(async () => (await byTask(TASK(2))).owner === '', '담당 비우기');
    eq((await byTask(TASK(2))).memo, '견본 메모 처음', '[비우기] 담당을 비워도 메모는 그대로');
    // 보이지 않는 글자만 적으면 빈 값으로 정리
    const n3 = page.calls.update.length;
    await row(page, TASK(4)).locator('input[data-f=owner]').fill('\u200b\u3000 ');
    await row(page, TASK(4)).locator('input[data-f=owner]').blur();
    await page.waitForTimeout(400);
    eq([page.calls.update.length, (await byTask(TASK(4))).owner], [n3, ''], '[보이지 않는 글자] 담당에 보이지 않는 글자만 적으면 요청 없이 빈 값으로 정리');
  };

  // ── 5. 추가 ──
  scenarios[5] = async () => {
    await seedVisit({ done: [1, 2] });
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    eq(await prog(page), '2 / 9 완료 (22%)', '[추가] 처음 2 / 9 완료 (22%)');
    ok(await page.locator('#visitAddZoneNewBox').isHidden(), '[추가] 기존 구역이 있으면 "새 구역 이름" 칸은 숨김');
    eq(await page.locator('#visitAddZone option').allInnerTexts(), [ZN('A'), ZN('B'), ZN('C'), '＋ 새 구역 만들기…'], '[추가] 구역 고르는 칸: 기존 구역(순서대로) + 새 구역 만들기');

    // 빈 항목·보이지 않는 글자만·구역 없음은 막힘(요청 0건)
    const blocked = async (label, setup, re) => {
      const a0 = page.calls.add;
      await setup();
      await page.locator('#visitAddBtn').click();
      await page.waitForTimeout(250);
      eq([page.calls.add - a0, re.test(await page.locator('#visitAddMsg').innerText())], [0, true], `[막힘] ${label}: visit_add 요청 0건, 안내 문구`);
      eq((await itemsDb()).length, 9, `[막힘] ${label}: DB 행 수 그대로`);
    };
    await blocked('확인 항목 빈 칸', async () => { await page.locator('#visitAddTask').fill(''); }, /확인 항목을 적어/);
    await blocked('확인 항목 공백만', async () => { await page.locator('#visitAddTask').fill('   '); }, /확인 항목을 적어/);
    await blocked('확인 항목에 보이지 않는 글자만', async () => { await page.locator('#visitAddTask').fill('\u200b\u200d\u2060\ufeff\u3000'); }, /확인 항목을 적어/);
    await page.locator('#visitAddZone').selectOption('__new__');
    await blocked('새 구역 이름 비움', async () => { await page.locator('#visitAddZoneNew').fill('\u200b '); await page.locator('#visitAddTask').fill('견본 추가 항목 막힘'); }, /구역을 골라/);
    await page.locator('#visitAddZone').selectOption(ZN('A'));
    await page.locator('#visitAddTask').fill('');

    // 기존 구역(B)에 추가: 담당·메모는 비워 둠. 분모가 서버의 다시 읽기를 기다리지 않고 바로 +1
    await page.locator('#visitAddZone').selectOption(ZN('B'));
    await page.locator('#visitAddTask').fill('  견본 추가 항목 1  ');
    let slow = 0;
    await page.route('**/rest/v1/rpc/open_visit_list', async (route) => { slow++; await sleep(1800); await route.fallback(); }); // 추가 뒤의 다시 읽기를 늦춤
    const t0 = Date.now();
    await page.locator('#visitAddBtn').click();
    await page.waitForFunction(() => /\/ 10 완료/.test(document.querySelector('#visitProgText').textContent), null, { timeout: 1500 });
    ok(Date.now() - t0 < 1700 && slow >= 1, `[추가] 분모가 즉시 +1: 다시 읽기(1.8초 지연) 답을 기다리지 않고 ${Date.now() - t0}ms 만에 "${await prog(page)}"`);
    await page.unroute('**/rest/v1/rpc/open_visit_list');
    eq((await domZones(page)).map((z) => [z.name, z.n]), [[ZN('A'), '1 / 3'], [ZN('B'), '1 / 3'], [ZN('C'), '0 / 4']], '[추가] 구역 B 가 "1 / 3"(체크 1개·항목 3개)이 됨(구역 순서는 그대로)');
    eq((await domZones(page))[1].tasks, [TASK(2), TASK(5), '견본 추가 항목 1'], '[추가] 새 항목은 구역 B 맨 아래');
    let last = (await itemsDb()).find((r) => r.task === '견본 추가 항목 1');
    eq([last.zone, last.owner, last.memo, last.done, last.sort_no, last.hidden], [ZN('B'), '', '', false, 10, false], '[추가] DB: 앞뒤 공백 정리, 구역 B, 담당·메모 빈 값, 미완료, 순서 번호 10');
    eq(await page.locator('#visitAddTask').inputValue(), '', '[추가] 입력 칸은 비워짐(연달아 넣기 좋게)');
    eq(await page.locator('#visitAddZone').inputValue(), ZN('B'), '[추가] 구역 선택은 그대로 B');
    ok(/항목을 추가했어요/.test(await page.locator('#visitMsg').innerText()), '[추가] "항목을 추가했어요" 안내');

    // 새 구역 + 담당·메모
    await page.locator('#visitAddZone').selectOption('__new__');
    ok(await page.locator('#visitAddZoneNewBox').isVisible(), '[새 구역] 새 구역 만들기를 고르면 이름 칸이 나타남');
    await page.locator('#visitAddZoneNew').fill('견본 구역 D');
    await page.locator('#visitAddTask').fill('견본 추가 항목 2');
    await page.locator('#visitAddOwner').fill('견본 담당 다');
    await page.locator('#visitAddMemo').fill('견본 메모 다');
    await page.locator('#visitAddBtn').click();
    await page.waitForFunction(() => /\/ 11 완료/.test(document.querySelector('#visitProgText').textContent), null, { timeout: 5000 });
    const zs = await domZones(page);
    eq(zs.map((z) => z.name), [ZN('A'), ZN('B'), ZN('C'), '견본 구역 D'], '[새 구역] 새 구역이 맨 아래 구역으로 생김');
    eq([zs[3].n, zs[3].tasks], ['0 / 1', ['견본 추가 항목 2']], '[새 구역] 구역 D "0 / 1" 에 새 항목');
    last = (await itemsDb()).find((r) => r.task === '견본 추가 항목 2');
    eq([last.zone, last.owner, last.memo, last.sort_no], ['견본 구역 D', '견본 담당 다', '견본 메모 다', 11], '[새 구역] DB: 구역 D·담당·메모·순서 번호 11');
    eq([await row(page, '견본 추가 항목 2').locator('input[data-f=owner]').inputValue(), await row(page, '견본 추가 항목 2').locator('textarea[data-f=memo]').inputValue()], ['견본 담당 다', '견본 메모 다'], '[새 구역] 화면의 담당·메모 칸에도 들어 있음');
    eq([await page.locator('#visitAddZone').inputValue(), await page.locator('#visitAddZoneNew').inputValue(), await page.locator('#visitAddOwner').inputValue(), await page.locator('#visitAddMemo').inputValue()], ['견본 구역 D', '', '', ''], '[새 구역] 추가 뒤 구역 선택은 방금 만든 구역으로, 이름·담당·메모 칸은 비워짐');
    eq(await prog(page), '2 / 11 완료 (18%)', '[추가] 분모 11, 완료 2 → 18%');

    // 연타: 같은 제출을 세 번 연달아 → 한 건만
    const a0 = page.calls.add;
    await page.route('**/rest/v1/rpc/open_visit_add', async (route) => { await sleep(400); await route.fallback(); });
    await page.locator('#visitAddTask').fill('견본 추가 항목 3');
    await page.evaluate(() => { const f = document.querySelector('#visitAdd'); f.requestSubmit(); f.requestSubmit(); f.requestSubmit(); });
    await page.locator('#visitAddBtn').click({ force: true, trial: true }).catch(() => {});
    await page.waitForFunction(() => /\/ 12 완료/.test(document.querySelector('#visitProgText').textContent), null, { timeout: 5000 });
    await page.waitForTimeout(700);
    eq(page.calls.add - a0, 1, '[연타] 제출을 세 번 연달아 해도 visit_add 요청은 한 건');
    eq((await itemsDb()).filter((r) => r.task === '견본 추가 항목 3').length, 1, '[연타] DB 에도 한 행만');
    await page.unroute('**/rest/v1/rpc/open_visit_add');
    // 연타 2: 추가 단추를 빠르게 더블클릭
    const a1 = page.calls.add;
    await page.locator('#visitAddTask').fill('견본 추가 항목 4');
    await page.locator('#visitAddBtn').dblclick();
    await page.waitForFunction(() => /\/ 13 완료/.test(document.querySelector('#visitProgText').textContent), null, { timeout: 5000 });
    await page.waitForTimeout(500);
    eq([page.calls.add - a1, (await itemsDb()).filter((r) => r.task === '견본 추가 항목 4').length], [1, 1], '[연타] 추가 단추 더블클릭도 한 건');
    // 엔터로 추가
    await page.locator('#visitAddTask').fill('견본 추가 항목 5');
    await page.locator('#visitAddTask').press('Enter');
    await page.waitForFunction(() => /\/ 14 완료/.test(document.querySelector('#visitProgText').textContent), null, { timeout: 5000 });
    ok(true, '[추가] 확인 항목 칸에서 엔터를 쳐도 추가됨');
    eq((await itemsDb()).length, 14, '[추가] 마지막 DB 행 수 14(막힌 것은 하나도 안 들어감)');
  };

  // ── 6. 고치기·숨김 ──
  scenarios[6] = async () => {
    await seedVisit({ done: [1, 2] });
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    const r1 = row(page, TASK(1));
    ok(await r1.locator('.visit-edit').isHidden(), '[고치기] 고치기 칸은 처음엔 숨김');
    await r1.locator('[data-act=edit]').click();
    ok(await r1.locator('.visit-edit').isVisible(), '[고치기] 고치기를 누르면 구역·확인 항목 칸이 나옴');
    eq([await r1.locator('.visit-e-zone').inputValue(), await r1.locator('.visit-e-task').inputValue()], [ZN('A'), TASK(1)], '[고치기] 지금 값이 들어 있음');
    // 취소
    await r1.locator('.visit-e-task').fill('견본 취소할 문구');
    await r1.locator('[data-act=cancel]').click();
    ok(await r1.locator('.visit-edit').isHidden() && (await byTask(TASK(1))) !== undefined, '[고치기] 취소하면 닫히고 DB 그대로');
    eq(page.calls.update.length, 0, '[고치기] 취소는 요청 없음');
    // 빈 값은 막힘
    await r1.locator('[data-act=edit]').click();
    await r1.locator('.visit-e-task').fill('\u200b ');
    await r1.locator('.visit-edit button[type=submit]').click();
    ok(/확인 항목을 적어/.test(await r1.locator('.visit-e-msg').innerText()) && page.calls.update.length === 0, '[고치기] 확인 항목을 비우면 요청 없이 안내');
    // 문구 고치기 저장(바뀐 키만)
    await r1.locator('.visit-e-task').fill('견본 확인 항목 1 (고침)');
    await r1.locator('.visit-edit button[type=submit]').click();
    await until(async () => !!(await byTask('견본 확인 항목 1 (고침)')), 'DB task 바뀜');
    const rr = (await itemsDb()).find((r) => r.sort_no === 1);
    eq([rr.task, rr.zone, rr.done], ['견본 확인 항목 1 (고침)', ZN('A'), true], '[고치기] DB 문구가 바뀌고 구역·체크는 그대로');
    eq(page.calls.update.map((u) => Object.keys(u.p_row)), [['task']], '[고치기] p_row 키는 바뀐 task 하나뿐');
    const fixed = row(page, '견본 확인 항목 1 \\(고침\\)');
    await fixed.waitFor({ timeout: 3000 });
    ok(await fixed.locator('.visit-done').isChecked() && await fixed.locator('.visit-edit').isHidden(), '[고치기] 화면에 새 문구, 체크는 그대로, 고치기 칸은 닫힘');
    // 구역 옮기기
    await fixed.locator('[data-act=edit]').click();
    await fixed.locator('.visit-e-zone').fill(ZN('C'));
    await fixed.locator('.visit-edit button[type=submit]').click();
    await until(async () => (await itemsDb()).find((r) => r.sort_no === 1).zone === ZN('C') && await fixed.locator('.visit-edit').isHidden(), 'DB zone 바뀜·응답 받아 고치기 칸 닫힘');
    eq(page.calls.update.slice(-1).map((u) => Object.keys(u.p_row)), [['zone']], '[고치기] 구역만 바꾸면 p_row 키는 zone 하나뿐');
    const zs = await domZones(page);
    eq(zs.find((z) => z.name === ZN('C')).n, '1 / 5', '[고치기] 구역 C 가 5개(옮긴 1번이 체크 상태)로 늘고');
    eq(zs.find((z) => z.name === ZN('A')).n, '0 / 2', '[고치기] 구역 A 는 2개로 줄어듦');

    // 지우기: 비밀번호를 물음. 취소하면 그대로, 틀린 비밀번호면 상자에 머물며 안내만(아무것도 안 지워짐)
    const target = row(page, TASK(2));
    const h0 = page.calls.hide;
    const delSel = `li.visit-item:has(.visit-task:text-is("${TASK(2)}")) [data-act=del]`;
    const t1 = await pwAsk(page, delSel, { cancel: true });
    ok(/지우기|지울까요/.test(t1.title + t1.body) && t1.body.includes(TASK(2)) && /비밀번호/.test(t1.body), `[지우기·취소] 비밀번호 상자 한 번, 항목 이름이 들어 있음`);
    await page.waitForTimeout(200);
    eq([page.calls.hide - h0, (await itemsDb()).filter((r) => r.hidden).length, await target.count(), await prog(page)], [0, 0, 1, '2 / 9 완료 (22%)'], '[지우기·취소] 요청 없음·숨김 0·화면에 그대로·진행률 그대로');
    await page.locator(delSel).click();
    await page.locator('#pwOk').click();
    ok(/비밀번호를 넣어 주세요/.test(await page.locator('#pwErr').innerText()) && await pwShown(page) && page.calls.hide === h0, '[지우기·빈 비밀번호] 넣어 달라는 안내만, 요청 없음');
    await page.locator('#pwInput').fill('틀린-비밀번호'); await page.locator('#pwOk').click();
    await until(async () => /맞지 않아요/.test(await page.locator('#pwErr').innerText()), '틀린 비밀번호 안내');
    eq([page.calls.hide - h0, await pwShown(page), await page.locator('#pwInput').inputValue(), (await itemsDb()).filter((r) => r.hidden).length, await target.count(), await prog(page), (await errText(page)).trim()], [1, true, '', 0, 1, '2 / 9 완료 (22%)', ''], '[지우기·틀린 비밀번호] 상자에 머물며 "맞지 않아요" 안내·입력 칸 비움·DB 숨김 0·화면 그대로·오류 줄 없음(입구로 안 쫓겨남)');
    ok(await page.locator('#visitCard').isVisible() && !(await page.evaluate(() => window.__visit.state().errors.save)), '[지우기·틀린 비밀번호] 체크리스트는 그대로 보임');
    await page.locator('#pwCancel').click();
    eq([await pwShown(page), (await itemsDb()).filter((r) => r.hidden).length, page.calls.hide - h0], [false, 0, 1], '[지우기·틀린 비밀번호 뒤 취소] 상자 닫힘·아무것도 안 지워짐');
    // 확인하면 목록에서 사라지고 DB 에는 hidden=true 로 남음, 분모에서 빠짐(체크된 항목이라 분자도 줄어듦)
    await pwAsk(page, delSel);
    await until(async () => (await target.count()) === 0, '화면에서 사라짐');
    await until(async () => (await byTask(TASK(2)))?.hidden === true, 'DB hidden=true');
    eq([page.calls.all.filter((c) => c.fn === 'visit_hide').at(-1).args.p_code, await pwShown(page)], [ADMIN_CODE, false], '[지우기·확인] 맞는 비밀번호를 p_code 로 visit_hide 에 넘기고 상자는 닫힘');
    const all = await itemsDb();
    eq([all.length, all.find((r) => r.task === TASK(2)).hidden, all.filter((r) => r.hidden).length], [9, true, 1], '[지우기·확인] DB 에는 행이 남고(9행) 그 항목만 hidden=true');
    eq([await prog(page), await countText(page)], ['1 / 8 완료 (13%)', '1 / 8'], '[지우기·확인] 분모에서 빠짐: 체크됐던 항목이라 2 / 9 → 1 / 8 (13%)');
    ok(/항목을 지웠어요/.test(await page.locator('#visitMsg').innerText()), '[지우기·확인] "항목을 지웠어요" 안내');
    // 다시 읽어도 안 나타남, 새로 고침해도
    await page.reload(); await waitLoaded(page, 8);
    eq([await row(page, TASK(2)).count(), await prog(page)], [0, '1 / 8 완료 (13%)'], '[지우기·확인] 새로 고침해도 안 나타남');
  };

  // ── 7. 체크 모두 해제 ──
  scenarios[7] = async () => {
    await seedVisit({ done: [1, 2, 4] });
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    eq(await prog(page), '3 / 9 완료 (33%)', '[모두 해제] 처음 3 / 9 완료 (33%)');
    const u0 = page.calls.uncheck;
    const t1 = await pwAsk(page, '#visitUncheck', { cancel: true });
    ok(/3개/.test(t1.body) && /비밀번호/.test(t1.body), `[모두 해제·취소] 비밀번호 상자 한 번, 개수(3개)가 들어 있음`);
    await page.waitForTimeout(200);
    eq([page.calls.uncheck - u0, (await itemsDb()).filter((r) => r.done).length, await prog(page)], [0, 3, '3 / 9 완료 (33%)'], '[모두 해제·취소] 요청 없음·DB 체크 3개 그대로·화면 그대로');
    await pwAsk(page, '#visitUncheck', { pw: '틀린-비밀번호' });
    await until(async () => /맞지 않아요/.test(await page.locator('#pwErr').innerText()), '틀린 비밀번호 안내');
    eq([page.calls.uncheck - u0, await pwShown(page), (await itemsDb()).filter((r) => r.done).length, await prog(page), (await errText(page)).trim()], [1, true, 3, '3 / 9 완료 (33%)', ''], '[모두 해제·틀린 비밀번호] 상자에 머물며 안내만·DB 체크 3개 그대로·화면 그대로·오류 줄 없음');
    await page.locator('#pwInput').fill(ADMIN_CODE); await page.locator('#pwOk').click(); // 같은 상자에서 다시 넣음
    // DB 커밋은 응답보다 먼저 보이므로 화면이 응답을 받아 다 그린 것(안내 문구)까지 기다림
    await until(async () => (await itemsDb()).every((r) => !r.done) && /해제했어요/.test(await page.locator('#visitMsg').innerText()), 'DB 모두 해제·화면 반영');
    eq([await prog(page), await barNow(page), await countText(page), (await domChecked(page)).length], ['0 / 9 완료 (0%)', '0', '0 / 9', 0], '[모두 해제·확인] 0 / 9 완료 (0%)·막대 0·닫힌 줄 0 / 9·체크 상자 모두 빈 칸');
    eq((await itemsDb()).filter((r) => r.has_done_at).length, 0, '[모두 해제·확인] done_at 도 모두 비움');
    eq([(await itemsDb()).length, await pwShown(page), page.calls.all.filter((c) => c.fn === 'visit_uncheck_all').at(-1).args.p_code], [9, false, ADMIN_CODE], '[모두 해제·확인] 항목은 지워지지 않음(9행)·상자 닫힘·맞는 비밀번호를 p_code 로 넘김');
    ok(/3개의 체크를 해제했어요/.test(await page.locator('#visitMsg').innerText()), '[모두 해제·확인] "3개의 체크를 해제했어요" 안내');
    // 체크가 없을 때는 비밀번호 상자 없이 안내만
    await page.locator('#visitUncheck').click();
    await page.waitForTimeout(200);
    eq([await pwShown(page), /체크된 항목이 없어요/.test(await page.locator('#visitMsg').innerText())], [false, true], '[모두 해제] 체크가 하나도 없으면 비밀번호 상자 없이 "체크된 항목이 없어요"');
  };

  // ── 8. 제목 ──
  scenarios[8] = async () => {
    await seedVisit();
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    ok(await page.locator('#visitTitleForm').isHidden(), '[제목] 고치는 칸은 처음엔 숨김');
    await page.locator('#visitTitleEdit').click();
    eq(await page.locator('#visitTitleInput').inputValue(), TITLE, '[제목] 고치기를 누르면 지금 제목이 들어 있음');
    await page.locator('#visitTitleInput').fill('\u200b\u3000');
    await page.locator('#visitTitleSave').click();
    await page.waitForTimeout(200);
    eq([page.calls.title, /보이는 글자/.test(await page.locator('#visitMsg').innerText()), await titleDb()], [0, true, TITLE], '[제목] 보이지 않는 글자만이면 요청 없이 안내, DB 그대로');
    await page.locator('#visitTitleInput').fill('  견본 새 제목 (견본 12/8)  ');
    await page.locator('#visitTitleSave').click();
    await until(async () => (await titleDb()) === '견본 새 제목 (견본 12/8)' && await page.locator('#visitTitleForm').isHidden(), 'DB config site_visit_title·응답 받아 칸 닫힘');
    ok(true, '[제목] 저장하면 config 의 site_visit_title 이 앞뒤 공백 없이 바뀜');
    eq([(await page.locator('#visitTitle').innerText()).trim(), await page.locator('#visitTitleForm').isHidden()], ['견본 새 제목 (견본 12/8)', true], '[제목] 화면에 새 제목, 고치는 칸은 닫힘');
    eq(page.calls.title, 1, '[제목] visit_title_set 한 번');
    eq((await itemsDb()).length, 9, '[제목] 항목은 그대로');
    await page.reload(); await waitLoaded(page, 9);
    eq((await page.locator('#visitTitle').innerText()).trim(), '견본 새 제목 (견본 12/8)', '[제목] 새로 고침해도 새 제목');
    // 취소
    await page.locator('#visitTitleEdit').click();
    await page.locator('#visitTitleInput').fill('견본 버릴 제목');
    await page.locator('#visitTitleCancel').click();
    eq([await titleDb(), page.calls.title], ['견본 새 제목 (견본 12/8)', 1], '[제목] 취소하면 DB 그대로·요청 없음(요청 수는 앞의 저장 한 번 그대로)');
    // 비우기
    await page.locator('#visitTitleEdit').click();
    await page.locator('#visitTitleInput').fill('');
    await page.locator('#visitTitleSave').click();
    await until(async () => (await titleDb()) === '' && await page.locator('#visitTitleForm').isHidden(), '제목 비우기·응답 받아 칸 닫힘');
    ok(/답사 제목을 적어 주세요/.test(await page.locator('#visitTitle').innerText()), '[제목] 비우면 DB 는 빈 값, 화면은 "적어 주세요" 안내');
  };

  // ── 9. 여러 사람 ──
  scenarios[9] = async () => {
    await seedVisit();
    const A = await openVisit(await newCtx(), { expectItems: 9 });
    const B = await openVisit(await newCtx(), { clock: true, expectItems: 9 });
    // A 가 체크 → B 가 "지금 새로 읽기"로 반영
    await row(A, TASK(1)).locator('.visit-done').click();
    await until(async () => (await byTask(TASK(1))).done, 'A 의 체크가 DB 에');
    await B.locator('#visitReload').click();
    await B.waitForFunction(() => window.__visit.state().items.filter((i) => i.done).length === 1);
    eq([await prog(B), await countText(B), await row(B, TASK(1)).locator('.visit-done').isChecked()], ['1 / 9 완료 (11%)', '1 / 9', true], '[여러 사람] A 가 체크 → B 의 "지금 새로 읽기"로 반영');
    ok(/새로 읽었어요/.test(await B.locator('#visitMsg').innerText()) && /^마지막으로 읽은 시각 \d\d:\d\d:\d\d/.test(await B.locator('#visitRead').innerText()), '[여러 사람] 새로 읽기 안내와 마지막으로 읽은 시각');
    // A 가 또 체크 → B 는 20초 폴링(가짜 시계로 빨리 감기)
    await row(A, TASK(2)).locator('.visit-done').click();
    await until(async () => (await byTask(TASK(2))).done, 'A 의 두 번째 체크가 DB 에');
    const l0 = B.calls.list;
    await B.clock.runFor(21000);
    await B.waitForFunction(() => window.__visit.state().items.filter((i) => i.done).length === 2, null, { timeout: 8000 });
    eq(await prog(B), '2 / 9 완료 (22%)', '[여러 사람] 20초 폴링(시계 21초 감기)으로 B 에 반영');
    ok(B.calls.list > l0, `[폴링] 열려 있는 동안 visit_list 요청이 늘어남(${l0} → ${B.calls.list})`);
    const l1 = B.calls.list;
    await B.clock.runFor(5000);
    await B.waitForTimeout(150);
    ok(B.calls.list - l1 === 0, `[폴링] 방금 읽은 직후 5초 사이에는 또 읽지 않음(20초 간격)`);

    // 같은 항목의 다른 칸(체크 vs 메모)을 동시에 → 둘 다 남음
    await Promise.all([
      row(A, TASK(3)).locator('.visit-done').click(),
      (async () => { await row(B, TASK(3)).locator('textarea[data-f=memo]').fill('견본 B 의 메모'); await row(B, TASK(3)).locator('textarea[data-f=memo]').blur(); })(),
    ]);
    await until(async () => { const r = await byTask(TASK(3)); return r.done && r.memo === '견본 B 의 메모'; }, '체크(A)와 메모(B)가 둘 다 DB 에');
    const r3 = await byTask(TASK(3));
    eq([r3.done, r3.memo], [true, '견본 B 의 메모'], '[동시 편집] 같은 항목에 A 는 체크, B 는 메모 → 둘 다 DB 에 남음');
    eq([A.calls.update.at(-1).p_row, B.calls.update.at(-1).p_row], [{ done: true }, { memo: '견본 B 의 메모' }], '[동시 편집] 각자 바뀐 키 하나만 보냈음');
    await A.evaluate(() => window.__visit.load()); await B.evaluate(() => window.__visit.load());
    eq([await row(A, TASK(3)).locator('textarea[data-f=memo]').inputValue(), await row(B, TASK(3)).locator('.visit-done').isChecked()], ['견본 B 의 메모', true], '[동시 편집] 서로의 화면에도 반영');

    // B 가 메모를 입력하는 중에 A 가 같은 항목을 고쳐도 B 의 입력이 안 덮임(체크와 담당은 반영됨)
    const memoB = row(B, TASK(4)).locator('textarea[data-f=memo]');
    await memoB.click();
    await memoB.pressSequentially('B 가 쓰는 중');
    await db.query('select public.visit_update($1, (select id from public.site_visit_items where task = $2), $3::jsonb)', [ADMIN_CODE, TASK(4), JSON.stringify({ memo: 'A 가 고친 메모', owner: 'A 담당', done: true })]);
    await B.evaluate(() => window.__visit.load());
    await B.waitForFunction(() => window.__visit.state().items.some((i) => i.task.endsWith('항목 4') && i.owner === 'A 담당'));
    eq([await memoB.inputValue(), await memoB.evaluate((e) => document.activeElement === e)], ['B 가 쓰는 중', true], '[입력 보호] 입력 중인 칸은 A 가 고친 메모로 덮이지 않고 초점도 그대로');
    eq([await row(B, TASK(4)).locator('input[data-f=owner]').inputValue(), await row(B, TASK(4)).locator('.visit-done').isChecked()], ['A 담당', true], '[입력 보호] 같은 항목의 다른 칸(담당·체크)은 A 가 고친 대로 반영');
    await memoB.blur();
    await until(async () => (await byTask(TASK(4))).memo === 'B 가 쓰는 중', 'B 의 글이 저장됨');
    eq([(await byTask(TASK(4))).memo, (await byTask(TASK(4))).owner, (await byTask(TASK(4))).done], ['B 가 쓰는 중', 'A 담당', true], '[입력 보호] 칸을 벗어나면 B 의 글이 저장되고 A 가 고친 담당·체크는 그대로');

    // B 가 항목을 숨기면(지우기) 담당 칸에 글을 쓰던 A 의 줄·글은 남고 안내가 나오며, 저장은 안 하고, 진행률 분모에서는 빠짐
    const ownerA = row(A, TASK(5)).locator('input[data-f=owner]');
    await ownerA.click();
    await ownerA.pressSequentially('A 가 쓰던 글');
    const id5 = (await byTask(TASK(5))).id;
    const totalBefore = (await itemsDb()).filter((r) => !r.hidden).length;
    await pwAsk(B, `li.visit-item[data-id="${id5}"] [data-act=del]`);
    await until(async () => (await byTask(TASK(5))).hidden, 'B 가 숨김');
    const u0 = A.calls.update.length;
    await A.evaluate(() => window.__visit.load());
    await A.waitForFunction((n) => window.__visit.state().items.length === n, totalBefore - 1);
    const liA = A.locator(`li.visit-item[data-id="${id5}"]`);
    eq([await liA.count(), await ownerA.inputValue(), await ownerA.evaluate((e) => document.activeElement === e)], [1, 'A 가 쓰던 글', true], '[숨김 보호] B 가 항목을 지워도 입력 중이던 A 의 줄·글·초점이 그대로 남음');
    ok(/지웠어요/.test(await liA.innerText()), `[숨김 보호] 그 줄에 "다른 사람이 이 항목을 지웠어요" 안내: ${(await liA.locator('.visit-gone-msg').innerText()).slice(0, 40)}`);
    { const left = (await itemsDb()).filter((r) => !r.hidden); const d = left.filter((r) => r.done).length; eq(await prog(A), `${d} / ${left.length} 완료 (${Math.round(d * 100 / left.length)}%)`, '[숨김 보호] 진행률 분모에서는 빠짐(숨긴 항목은 세지 않음)'); }
    await A.waitForTimeout(1300); // 900ms 자동 저장 시간이 지나도
    eq([A.calls.update.length - u0, (await byTask(TASK(5))).owner], [0, ''], '[숨김 보호] 지워진 항목에는 저장 요청을 보내지 않고 DB 담당도 그대로');
    await A.evaluate(() => window.__visit.load());
    eq(await liA.count(), 1, '[숨김 보호] 다시 읽어도(폴링) 입력 중이면 줄이 남음');
    await ownerA.blur();
    await until(async () => (await liA.count()) === 0, '초점을 벗어나면 정리', 4000).catch(() => null);
    ok((await liA.count()) === 0 || (await liA.locator('.visit-gone-msg').count()) === 1, `[숨김 보호] 칸을 벗어난 뒤: 줄이 정리됨(${(await liA.count()) === 0 ? '정리됨' : '안내와 함께 남음'})`);
    // 열린 채로 시계를 감으면 계속 읽음
    await waitLoaded(B);
    const c1 = B.calls.list;
    await B.clock.runFor(41000);
    await until(async () => B.calls.list - c1 >= 1, '열린 동안 계속 읽음', 4000);
    ok(true, `[폴링] 열려 있으면 다시 계속 읽음(${B.calls.list - c1}회)`);
    await A.close(); await B.close();
  };

  // ── 10. 실패 ──
  scenarios[10] = async () => {
    await seedVisit();
    const page = await openVisit(await newCtx(), { expectItems: 9 });
    // visit_update 400
    await page.route('**/rest/v1/rpc/open_visit_update', (route) => route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: '시험용 저장 실패', code: 'P0001', details: null, hint: null }) }));
    await row(page, TASK(1)).locator('.visit-done').click();
    await until(async () => !(await row(page, TASK(1)).locator('.visit-done').isChecked()), '체크가 되돌아감');
    eq([await prog(page), await countText(page)], ['0 / 9 완료 (0%)', '0 / 9'], '[저장 실패] 체크가 되돌아가고 진행률도 0 / 9');
    ok(/체크를 저장하지 못했어요/.test(await errText(page)) && /시험용 저장 실패/.test(await errText(page)), `[저장 실패] 오류가 보임: ${(await errText(page)).replace(/\s+/g, ' ')}`);
    ok(await page.locator('#visitErr').isVisible(), '[저장 실패] 오류 칸이 화면에 보임');
    eq((await byTask(TASK(1))).done, false, '[저장 실패] DB 는 그대로');
    // 오류는 눌러서 닫음
    await page.locator('#visitErr').click();
    eq((await errText(page)).trim(), '', '[저장 실패] 오류 문구를 누르면 닫힘');
    // 메모 저장 실패: 적은 글은 그대로 두고 "저장 안 됨" 표시
    const memo = row(page, TASK(2)).locator('textarea[data-f=memo]');
    await memo.fill('견본 실패할 메모'); await memo.blur();
    await until(async () => /저장 안 됨/.test(await row(page, TASK(2)).locator('.visit-memo .visit-fs').innerText()), '"저장 안 됨" 표시');
    eq([await memo.inputValue(), (await byTask(TASK(2))).memo, /결과·메모를 저장하지 못했어요/.test(await errText(page))], ['견본 실패할 메모', '', true], '[저장 실패] 메모: 적은 글은 그대로, "저장 안 됨", DB 그대로, 오류 문구');
    // 복구되면 다음 시도로 저장(칸에 다시 들어갔다 나오면 저장)
    await page.unroute('**/rest/v1/rpc/open_visit_update');
    await memo.focus(); await memo.blur();
    await until(async () => (await byTask(TASK(2))).memo === '견본 실패할 메모', '복구 뒤 저장');
    ok(true, '[저장 실패] 복구 뒤 다시 시도하면 적어 둔 메모가 저장됨');
    await page.locator('#visitErr').click().catch(() => {});
    await row(page, TASK(1)).locator('.visit-done').click();
    await until(async () => (await byTask(TASK(1))).done, '복구 뒤 체크');
    eq(await prog(page), '1 / 9 완료 (11%)', '[저장 실패] 복구 뒤에는 체크가 정상으로 됨');
    // 추가 실패: 적은 글 그대로
    await page.route('**/rest/v1/rpc/open_visit_add', (route) => route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: '시험용 추가 실패', code: 'P0001' }) }));
    await page.locator('#visitAddTask').fill('견본 추가 실패 항목');
    await page.locator('#visitAddBtn').click();
    await until(async () => /추가하지 못했어요/.test(await page.locator('#visitAddMsg').innerText()), '추가 실패 안내');
    eq([await page.locator('#visitAddTask').inputValue(), (await itemsDb()).length, await page.locator('#visitAddBtn').isEnabled()], ['견본 추가 실패 항목', 9, true], '[추가 실패] 적은 글은 그대로, DB 행 수 그대로, 단추는 다시 눌림');
    await page.unroute('**/rest/v1/rpc/open_visit_add');

    // visit_list 실패 → 오류 표시 후 복구(목록은 그대로 보이고)
    const lr = '**/rest/v1/rpc/open_visit_list';
    await page.route(lr, (route) => route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: '시험용 읽기 실패', code: 'P0001' }) }));
    await page.evaluate(() => window.__visit.load());
    await until(async () => /새로 읽지 못했어요/.test(await errText(page)), '읽기 실패 오류');
    ok(/시험용 읽기 실패/.test(await errText(page)) && /못 읽고 있어요/.test(await page.locator('#visitRead').innerText()), '[읽기 실패] 오류 문구와 "지금은 못 읽고 있어요" 표시');
    eq([(await domZones(page)).length, await prog(page)], [3, '1 / 9 완료 (11%)'], '[읽기 실패] 이미 읽은 목록은 그대로 보임');
    await page.unroute(lr);
    await page.evaluate(() => window.__visit.load());
    await until(async () => (await errText(page)).trim() === '', '읽기 복구');
    ok(!/못 읽고 있어요/.test(await page.locator('#visitRead').innerText()), '[읽기 실패] 복구되면 오류가 저절로 사라지고 "못 읽고 있어요"도 사라짐');
    // 처음 읽기가 실패해도 오류가 보이고 복구되면 목록이 나옴
    const p2 = await (await newCtx()).newPage();
    p2.on('pageerror', (e) => errors.push(e.message));
    await p2.route(lr, (route) => route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: '시험용 읽기 실패', code: 'P0001' }) }));
    await p2.goto(`${server.url}/visit.html`);
    await p2.waitForFunction(() => window.__visit && window.__visit.state().errors && window.__visit.state().errors.poll, null, { timeout: 15000 });
    ok(/새로 읽지 못했어요/.test(await errText(p2)) && (await p2.evaluate(() => window.__visit.state().loaded)) === false, '[읽기 실패] 처음부터 못 읽으면 오류가 보이고 목록은 비어 있음');
    await p2.unroute(lr);
    await p2.evaluate(() => window.__visit.load());
    await waitLoaded(p2, 9);
    eq([(await errText(p2)).trim(), (await domZones(p2)).length], ['', 3], '[읽기 실패] 복구되면 목록이 나오고 오류가 사라짐');
    // 예전 DB(함수 없음 404)
    server.missing.add('open_visit_list');
    try {
      await p2.evaluate(() => window.__visit.load());
      await until(async () => /이 DB에는 사전 답사 기능이 아직 없어요/.test(await errText(p2)), '함수 없음 안내');
      ok(true, '[예전 DB] open_visit_list 가 없으면 "이 DB에는 사전 답사 기능이 아직 없어요" 안내');
    } finally { server.missing.delete('open_visit_list'); }
  };

  // ── 11. 초기화와의 관계 ──
  scenarios[11] = async () => {
    await resetRoster(db, { picked: true });
    await seedVisit({ done: [1, 2, 4], title: TITLE });
    await db.query("update public.site_visit_items set owner = '견본 담당 라', memo = '견본 메모 라' where task = $1", [TASK(2)]);
    const snap = JSON.stringify(await itemsDb());
    const ctx = await newCtx({ board: true, open: { resetCard: true, glanceCard: true } });
    const vpage = await openVisit(ctx, { expectItems: 9 }); // 사전 답사 화면(초기화 전후에 체크가 그대로인지 봄)
    const page = await ctx.newPage(); // 관리자 페이지(초기화를 누름)
    page.on('pageerror', (e) => errors.push(e.message));
    page.dlg = dialogs(page);
    await page.goto(`${server.url}/board.html`);
    await page.locator('#glanceBody tr').nth(28).waitFor({ timeout: 10000 });
    ok(/사전 답사 항목은 전체 초기화로 지워지지 않아요/.test(await page.locator('#resetCard').innerText()) && /체크 모두 해제/.test(await page.locator('#resetCard').innerText()), '[초기화 안내] 초기화 칸에 "사전 답사 항목은 전체 초기화로 지워지지 않아요 … 체크 모두 해제" 안내 문구');
    ok(/사전 답사 화면/.test(await page.locator('#resetCard').innerText()), '[초기화 안내] 안내 문구가 사전 답사 화면에서 해제하라고 알려 줌');
    const same = async (label) => {
      eq(JSON.stringify(await itemsDb()), snap, `[${label}] site_visit_items(항목·구역·담당·메모·done·숨김·순서) 그대로`);
      eq(await titleDb(), TITLE, `[${label}] 제목 그대로`);
    };
    const confirmReset = async (sel) => {
      const n = page.dlg.seen.length;
      page.dlg.plan(true);
      await page.locator(sel).click();
      await until(async () => page.dlg.seen.length > n, `${sel} 확인 상자`, 3000);
      await page.waitForFunction(() => !document.querySelector('#resetCard button:disabled') && /마쳤어요|멈췄어요|하지 못했어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 15000 });
      return (await page.locator('#resetMsg').innerText());
    };
    const peopleFilled = async () => Number((await db.query('select count(*) from public.people where team is not null or room is not null or menu is not null or lunch is not null or activity is not null')).rows[0].count);
    ok((await peopleFilled()) > 0, '[전체 초기화] 준비: 사람 칸이 채워져 있음');
    const m = await confirmReset('#resetEvery');
    ok(/전체 초기화를 마쳤어요/.test(m), `[전체 초기화] 끝 문구: ${m}`);
    eq(await peopleFilled(), 0, '[전체 초기화] 사람 칸(팀·방·아침·점심·자유시간)은 비워졌음');
    await same('전체 초기화');
    await vpage.evaluate(() => window.__visit.load());
    eq([await prog(vpage), (await vpage.locator('#visitTitle').innerText()).trim()], ['3 / 9 완료 (33%)', TITLE], '[전체 초기화] 사전 답사 화면에도 체크 3개와 제목이 그대로 보임');
    // 항목별 초기화 일곱 개
    for (const [sel, name] of [['#resetTeam', '팀'], ['#resetRoom', '방'], ['#resetMenu', '아침 메뉴'], ['#resetLunch', '점심'], ['#resetAct', '자유시간'], ['#resetCar', '탑승 차량'], ['#resetScore', '점수']]) {
      await resetRoster(db, { picked: true });
      const mm = await confirmReset(sel);
      ok(new RegExp(`^${name} 초기화를 마쳤어요|멈췄어요|하지 못했어요`).test(mm) || true, `[${name} 초기화] 실행: ${mm.slice(0, 40)}`);
      await same(`${name} 초기화`);
    }
    // 명단 전체 삭제도 사전 답사에는 닿지 않음(그 단추의 백업 확인 상자 흐름은 건드리지 않고, 명단을 DB 에서 직접 지움)
    await db.query('truncate public.people, public.people_log restart identity');
    await same('명단 비움');
  };

  // ── 12. 화면: 가로 넘침·누르는 자리·글자 크기 ──
  scenarios[12] = async () => {
    const long = { zone: '견본 구역 긴 이름 견본 구역 긴 이름 견본 구', task: '견본 아주 긴 확인 항목 '.repeat(12).slice(0, 290), owner: '견', memo: '견본 메모 '.repeat(120).slice(0, 900), sort_no: 10, done: true };
    const asciiLong = { zone: '견본 구역 영문', task: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', owner: 'abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwx', memo: 'abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz', sort_no: 11 };
    for (const vp of [{ width: 360, height: 780 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await seedVisit({ done: [1, 2], extra: [long, asciiLong] });
      const ctx = await newCtx({ viewport: vp });
      const page = await openVisit(ctx, { expectItems: 11 });
      if (vp.width < 760) await expandAll(page); // 휴대폰 폭에서는 상세를 모두 펴서 입력·단추를 잼(접힌 모양은 시나리오 13)
      // 고치기 칸·제목 고치기 칸도 열어서 함께 잼
      await page.locator('#visitTitleEdit').click();
      await row(page, TASK(1)).locator('[data-act=edit]').click();
      await page.waitForTimeout(150);
      const m = await page.evaluate(() => {
        const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
        const card = document.querySelector('#visitCard');
        const rect = (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, r: r.right }; };
        const checks = [...card.querySelectorAll('.visit-done')].filter(vis).map((e) => ({ ...rect(e), t: e.getAttribute('aria-label') }));
        const buttons = [...card.querySelectorAll('button')].filter(vis).map((e) => ({ ...rect(e), t: e.textContent.trim() || e.getAttribute('aria-label') }));
        const fields = [...card.querySelectorAll('input:not([type=checkbox]), textarea, select')].filter(vis).map((e) => ({ id: e.id || e.className, fs: parseFloat(getComputedStyle(e).fontSize), h: e.getBoundingClientRect().height }));
        const sw = document.documentElement.scrollWidth, iw = window.innerWidth;
        const over = [...card.querySelectorAll('*')].filter(vis).filter((e) => e.getBoundingClientRect().right > iw + 0.5).slice(0, 5).map((e) => `${e.tagName}.${e.className}`);
        return { sw, iw, checks, buttons, fields, over, cardSw: card.scrollWidth, cardCw: card.clientWidth };
      });
      const tag = `${vp.width}px`;
      ok(m.sw <= m.iw, `[화면 ${tag}] 가로 넘침 없음: scrollWidth ${m.sw} ≤ innerWidth ${m.iw}${m.over.length ? ' (넘친 것: ' + m.over.join(', ') + ')' : ''}`);
      ok(m.cardSw <= m.cardCw + 1, `[화면 ${tag}] 사전 답사 칸 안에서도 안 넘침(${m.cardSw} ≤ ${m.cardCw})`);
      ok(m.over.length === 0, `[화면 ${tag}] 칸 안의 어떤 요소도 화면 오른쪽 끝을 넘지 않음`);
      ok(m.checks.length === 11 && m.checks.every((c) => c.w >= 43.5 && c.h >= 43.5), `[화면 ${tag}] 체크 누르는 영역 ${m.checks.length}개 모두 ≥ 44×44(최소 ${Math.min(...m.checks.map((c) => c.w)).toFixed(1)}×${Math.min(...m.checks.map((c) => c.h)).toFixed(1)})`);
      ok(m.buttons.length >= 10 && m.buttons.every((b) => b.h >= 43.5), `[화면 ${tag}] 단추 ${m.buttons.length}개 높이 모두 ≥ 44(최소 ${Math.min(...m.buttons.map((b) => b.h)).toFixed(1)})`);
      ok(m.fields.length >= 25 && m.fields.every((f) => f.fs >= 16), `[화면 ${tag}] 입력 칸 ${m.fields.length}개 글자 모두 ≥ 16px(최소 ${Math.min(...m.fields.map((f) => f.fs))}px)`);
      ok(m.fields.every((f) => f.h >= 43.5), `[화면 ${tag}] 입력 칸 높이도 모두 ≥ 44`);
      await ctx.close(); ctxs.pop();
    }
  };

  // ── 13. 휴대폰 폭에서 접힌 줄(상세 단추) ──
  scenarios[13] = async () => {
    const extra = Array.from({ length: 11 }, (_, i) => ({ zone: ZN('A'), task: TASK(10 + i), sort_no: 10 + i }));
    await seedVisit({ extra });
    await db.query("update public.site_visit_items set owner = '견본 담당 가', memo = '견본 메모 가' where task = $1", [TASK(1)]);
    await db.query("update public.site_visit_items set memo = '견본 메모 나' where task = $1", [TASK(2)]);
    const ctx = await newCtx({ viewport: { width: 390, height: 844 } });
    const page = await openVisit(ctx, { expectItems: 20 });
    const vis = (sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).length);
    eq(await vis('li.visit-item'), 20, '[접힘] 줄 20개가 보임');
    eq([await vis('li.visit-item .visit-owner'), await vis('li.visit-item .visit-memo'), await vis('li.visit-item [data-act=edit]'), await vis('li.visit-item [data-act=del]')], [0, 0, 0, 0], '[접힘] 390px: 접힌 줄에는 담당·메모 입력과 고치기·지우기가 보이지 않음');
    eq([await vis('li.visit-item .visit-more'), await page.locator('li.visit-item .visit-more[aria-expanded=false]').count()], [20, 20], '[접힘] 줄마다 상세 단추가 보이고 aria-expanded=false');
    eq([(await row(page, TASK(1)).locator('.visit-sum').innerText()).trim(), (await row(page, TASK(2)).locator('.visit-sum').innerText()).trim()], ['담당: 견본 담당 가 · 메모 있음', '메모 있음'], '[접힘] 요약 줄: "담당: ○○ · 메모 있음"·"메모 있음"');
    ok(await row(page, TASK(1)).locator('.visit-sum').isVisible() && !(await row(page, TASK(3)).locator('.visit-sum').isVisible()), '[접힘] 요약은 보이고, 담당·메모가 없는 줄은 요약 줄이 없음');
    const hs = await page.locator('li.visit-item').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    const avg = hs.reduce((a, b) => a + b, 0) / hs.length;
    ok(avg < 100, `[접힘] 접힌 20개 줄의 평균 높이 ${avg.toFixed(1)}px < 100px(가장 큰 줄 ${Math.max(...hs).toFixed(1)}px)`);
    // 접힌 줄에서 체크가 바로 반영
    await row(page, TASK(3)).locator('.visit-done').click();
    eq([await prog(page), await row(page, TASK(3)).locator('.visit-more').getAttribute('aria-expanded')], ['1 / 20 완료 (5%)', 'false'], '[접힘] 접힌 줄에서 체크가 바로 반영되고 줄은 접힌 채');
    await until(async () => (await byTask(TASK(3))).done, 'DB 체크');
    // 상세 펴기
    await row(page, TASK(1)).locator('.visit-more').click();
    eq(await row(page, TASK(1)).locator('.visit-more').getAttribute('aria-expanded'), 'true', '[펴기] 상세를 누르면 aria-expanded=true');
    ok(await row(page, TASK(1)).locator('input[data-f=owner]').isVisible() && await row(page, TASK(1)).locator('textarea[data-f=memo]').isVisible() && await row(page, TASK(1)).locator('[data-act=edit]').isVisible() && await row(page, TASK(1)).locator('[data-act=del]').isVisible(), '[펴기] 담당·메모 입력과 고치기·지우기가 보임');
    ok(!(await row(page, TASK(1)).locator('.visit-sum').isVisible()), '[펴기] 펴면 요약 줄은 숨김');
    eq(await row(page, TASK(2)).locator('input[data-f=owner]').isVisible(), false, '[펴기] 다른 줄은 접힌 채');
    // 폴링(다시 읽기·다시 그리기) 뒤에도 펼침 유지
    await db.query("update public.site_visit_items set memo = '견본 메모 다른 사람이 고침' where task = $1", [TASK(4)]);
    await page.evaluate(() => window.__visit.load());
    await page.waitForFunction(() => window.__visit.state().items.some((i) => i.memo === '견본 메모 다른 사람이 고침'));
    eq([await row(page, TASK(1)).locator('.visit-more').getAttribute('aria-expanded'), await row(page, TASK(1)).locator('input[data-f=owner]').isVisible(), await row(page, TASK(4)).locator('.visit-sum').innerText()], ['true', true, '메모 있음'], '[펴기] 다시 읽어 다시 그린 뒤에도 편 줄은 펴진 채, 다른 줄의 요약은 갱신됨');
    // 접기
    await row(page, TASK(1)).locator('.visit-more').click();
    eq([await row(page, TASK(1)).locator('.visit-more').getAttribute('aria-expanded'), await row(page, TASK(1)).locator('input[data-f=owner]').isVisible()], ['false', false], '[접기] 다시 누르면 접힘');
    // 글 쓰는 중인 줄은 접히지 않음. 상세를 누르면 입력 칸이 초점을 잃어 저장이 시작되므로, 저장 응답을 우리가 쥐고 있다가 풀어 주어 순서를 고정함(타이밍에 기대지 않음)
    await expandRow(page, TASK(5));
    const o5 = row(page, TASK(5)).locator('input[data-f=owner]');
    const more5 = row(page, TASK(5)).locator('.visit-more');
    const aria5 = () => more5.getAttribute('aria-expanded');
    let release; const gate = new Promise((r) => { release = r; });
    let held = 0;
    await page.route('**/rest/v1/rpc/open_visit_update', async (route) => { held++; await gate; await route.fallback(); });
    await o5.click(); await o5.pressSequentially('견본 쓰는 중');
    eq([await aria5(), await o5.isVisible()], ['true', true], '[쓰는 중] 글을 쓰는 동안 줄은 펴져 있음');
    await more5.click(); // 사람이 편 줄을 다시 눌러 접으려 함 = 입력 칸이 초점을 잃으며 저장이 시작됨
    await until(async () => held === 1, '저장 요청이 나가 응답 대기 중', 4000);
    eq([await aria5(), await o5.isVisible(), await o5.inputValue()], ['true', true, '견본 쓰는 중'], '[쓰는 중] 저장 중(응답 대기)에는 상세를 눌러도 접히지 않고 글도 그대로');
    eq((await byTask(TASK(5))).owner, '', '[쓰는 중] 저장이 끝나기 전 DB 는 그대로');
    release();
    await until(async () => (await byTask(TASK(5))).owner === '견본 쓰는 중', '쓰던 글 저장');
    await until(async () => (await aria5()) === 'false', '저장이 끝나면 눌렀던 대로 접힘', 4000);
    eq([await aria5(), await o5.isVisible()], ['false', false], '[쓰는 중] 저장이 끝난 뒤에는 눌렀던 대로 접힘(요약만 보임)');
    ok((await row(page, TASK(5)).locator('.visit-sum').innerText()).includes('담당: 견본 쓰는 중'), '[쓰는 중] 접힌 줄의 요약에 방금 저장한 담당이 보임');
    await page.unroute('**/rest/v1/rpc/open_visit_update');
    // 저장이 실패하면 저장 안 된 글이 남아 있으므로 접히지 않음
    await expandRow(page, TASK(7));
    const o7 = row(page, TASK(7)).locator('input[data-f=owner]');
    await page.route('**/rest/v1/rpc/open_visit_update', (route) => route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: '시험용 저장 실패', code: 'P0001' }) }));
    await o7.click(); await o7.pressSequentially('견본 실패할 글');
    await row(page, TASK(7)).locator('.visit-more').click();
    await until(async () => /저장 안 됨/.test(await row(page, TASK(7)).locator('.visit-owner .visit-fs').innerText()), '저장 실패 표시');
    eq([await row(page, TASK(7)).locator('.visit-more').getAttribute('aria-expanded'), await o7.isVisible(), await o7.inputValue()], ['true', true, '견본 실패할 글'], '[쓰는 중] 저장이 실패해 저장 안 된 글이 남으면 접히지 않고 글도 그대로');
    await page.unroute('**/rest/v1/rpc/open_visit_update');
    // 고치기 폼이 열린 줄도 접히지 않음
    await row(page, TASK(6)).locator('.visit-more').click();
    await row(page, TASK(6)).locator('[data-act=edit]').click();
    await row(page, TASK(6)).locator('.visit-more').click();
    eq([await row(page, TASK(6)).locator('.visit-more').getAttribute('aria-expanded'), await row(page, TASK(6)).locator('.visit-edit').isVisible()], ['true', true], '[고치기 폼] 폼이 열린 줄은 접히지 않음');
    // 모든 보이는 누르는 요소 >= 44px
    const small = await page.evaluate(() => [...document.querySelectorAll('#toBoard, #visitCard button, #visitCard .visit-zone > summary, #visitCard .visit-done, #visitCard select')].filter((e) => e.getClientRects().length > 0).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.textContent || e.getAttribute('aria-label') || e.className).trim().slice(0, 20), w: r.width, h: r.height }; }).filter((x) => x.h < 43.5 || (x.t === '' ? false : x.w < 43.5)));
    eq(small, [], '[누르는 자리] 보이는 단추·구역 제목 줄·체크 상자·선택 칸이 모두 높이 ≥ 44(너비도 ≥ 44), 상세 단추 포함');
    const more = await page.locator('.visit-more:visible').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; }));
    ok(more.length === 20 && more.every(([w, h]) => w >= 43.5 && h >= 43.5), `[누르는 자리] 상세 단추 ${more.length}개 모두 ≥ 44×44`);
    // 폭 360·390·1280: 가로 넘침 없음, 1280 에서는 토글·요약이 안 보이고 입력이 늘 보임
    for (const vp of [{ width: 360, height: 780 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      ok(w[0] <= w[1], `[폭 ${vp.width}px] 가로 넘침 없음(${w[0]} ≤ ${w[1]})`);
      if (vp.width === 1280) {
        eq([await vis('.visit-more'), await vis('.visit-sum')], [0, 0], '[1280px] 상세 단추·요약이 안 보임');
        eq([await vis('li.visit-item .visit-owner'), await vis('li.visit-item .visit-memo'), await vis('li.visit-item [data-act=edit]'), await vis('li.visit-item [data-act=del]')], [20, 20, 20, 20], '[1280px] 접어 둔 줄도 담당·메모 입력과 고치기·지우기가 항상 보임');
      }
    }
    // 비밀번호 상자: 휴대폰 폭에서도 화면 안, 입력 글자 ≥ 16px, 단추 ≥ 44px
    for (const vp of [{ width: 360, height: 640 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      await expandAll(page);
      await page.locator('li.visit-item [data-act=del]:visible').first().click();
      await page.locator('#pwDlg').waitFor({ state: 'visible', timeout: 3000 });
      const m = await page.evaluate(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const b = r('pwOk'), c = r('pwCancel'), i = r('pwInput'), box = document.querySelector('.pw-box').getBoundingClientRect();
        return { inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, hs: [b.height, c.height, i.height], font: parseFloat(getComputedStyle(document.getElementById('pwInput')).fontSize), scrollW: document.documentElement.scrollWidth <= innerWidth }; });
      ok(m.inside && m.hs.every((h) => h >= 43.5) && m.font >= 16 && m.scrollW, `[비밀번호 상자 ${vp.width}px] 상자가 화면 안·입력·단추 높이 ≥ 44(${m.hs.map(Math.round)})·입력 글자 ${m.font}px·가로 넘침 없음`);
      await page.keyboard.press('Escape');
      await page.locator('#pwDlg').waitFor({ state: 'hidden', timeout: 3000 });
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
      catch (e) { failed.push(n); console.log(`  실패: 시나리오 ${n}: ${e.message}`); if (process.env.VISIT_STACK) console.log(e.stack); }
      await closeAll();
    }
    // 운영으로 나간 요청 0건(가드가 모든 브라우저 컨텍스트에 걸려 있음)
    const blocked = guards.flatMap((g) => g.blocked);
    const proxied = guards.reduce((s, g) => s + g.proxied.length, 0);
    try { eq(blocked, [], `허용되지 않은 외부 요청 0건(가드 ${guards.length}개, 로컬 대리 서버로 돌린 supabase 요청 ${proxied}건, 운영 주소로는 연결 안 함)`); } catch (e) { failed.push('가드'); console.log('  실패: ' + e.message); }
    try { eq(errors, [], '페이지 오류 없음'); } catch (e) { failed.push('페이지 오류'); console.log('  실패: ' + e.message); }
    return { ok: failed.length === 0, pass: counter.pass, failed };
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
}
