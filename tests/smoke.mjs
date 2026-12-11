// 연기 시험: 견본 명단 29명 → board.html 에서 보이는지, index.html 에서 견본 한 명이 로그인되는지.
import assert from 'node:assert/strict';
import { ADMIN_CODE, connect } from './db.mjs';
import { CARS, resetRoster, roster, setCarRule, setDriveOpen } from './seed.mjs';
import { startServer } from './server.mjs';
import { guardedContext, openTestBrowser, participantLogin, scenarioRunner, waitFn } from './helpers.mjs';

// smoke [번호...]: 번호가 없으면 연기 시험 + 운전 룰렛 시나리오 전부, 있으면 그 번호의 운전 룰렛 시나리오만(drive 시나리오 아래)
export async function smoke(only = []) {
  if (!only.length) await baseSmoke();
  await driveScenarios(only);
}

async function baseSmoke() {
  const db = await connect();
  const n = await resetRoster(db);
  await db.end();
  assert.equal(n, 29);
  const g = roster();
  assert.equal(g.filter((p) => p.gender === '남').length, 20);
  assert.equal(g.filter((p) => p.gender === '여').length, 9);
  console.log('  견본 명단 29명(남 20·여 9) 넣음');

  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  try {
    // 1) 관리자 화면
    const board = await env.newPage();
    const errors = [];
    board.on('pageerror', (e) => errors.push(e.message));
    await board.goto(`${server.url}/board.html`);
    await board.locator('#code').fill(ADMIN_CODE);
    await board.locator('#codeForm button[type=submit]').click();
    await board.locator('#glanceBody tr').first().waitFor({ timeout: 10000 });
    const rows = await board.locator('#glanceBody tr').count();
    assert.equal(rows, 29, `관리자 화면 한눈에 보기 줄 수 ${rows} (29 기대)`);
    assert.equal(await board.locator('#peopleBody tr').count(), 29, '명단 관리 표 줄 수');
    console.log('  board.html: 시험 비밀번호로 들어가 명단 29명 확인');

    // 틀린 비밀번호는 거절되는지(실제 SQL 의 check_admin 이 돌고 있다는 증거)
    // (같은 context 는 저장된 비밀번호로 바로 들어가므로 새 context 를 쓴다)
    const { ctx: badCtx, guard: badGuard } = await guardedContext(env.browser, server.url);
    const bad = await badCtx.newPage();
    await bad.goto(`${server.url}/board.html`);
    await bad.locator('#code').fill('틀린-비밀번호');
    await bad.locator('#codeForm button[type=submit]').click();
    await bad.locator('#codeCard').waitFor({ state: 'visible' });
    await bad.waitForTimeout(500);
    assert.equal(await bad.locator('#glanceBody tr').count(), 0, '틀린 비밀번호로 명단이 보이면 안 됨');
    badGuard.assertClean();
    await badCtx.close();

    // 2) 참가자 화면
    const idx = await env.newPage();
    idx.on('pageerror', (e) => errors.push(e.message));
    await idx.goto(`${server.url}/index.html`);
    const me = g[0];
    await participantLogin(idx, me); // 로그인 뒤 메인 메뉴(방·팀 뽑기는 참가자 메인에서 숨겨져 아침 메뉴 단추로 확인)
    console.log(`  index.html: 견본 한 명(${me.name})으로 로그인되어 메인 메뉴가 보임`);

    assert.deepEqual(errors, [], '페이지 오류: ' + errors.join(' | '));
    env.guard.assertClean(); // 운영·외부 주소로 나가려던 요청이 없어야 함
    assert.ok(env.guard.proxied.length > 0, '대리로 보낸 supabase 요청이 하나도 없음(화면이 DB를 안 부른 듯)');
    assert.ok(server.calls.some((c) => c.fn === 'login' && c.status === 200));
    console.log(`  운영 주소로 나간 요청 0건(supabase 요청 ${env.guard.proxied.length}건은 로컬로 돌림, 막은 외부 요청 ${env.guard.blocked.length}건)`);
  } finally {
    await env.close();
    await server.close();
  }
}


// ── 참가자 운전 룰렛(index.html 의 #goDrive·#driveCard, car.js) ──
// 시나리오: 1 후보가 아니면 단추 없음·후보에게는 차량 단추 바로 아래 / 2 열리기 전 안내·돌리기 막힘 / 3 후보 1명(룰렛 없이 모두 ○○○)
//   4 후보 2명(갈 때 돌리면 올 때 자동·바늘이 결과에 멈춤·두 번 눌러도 한 번) / 5 후보 3명 이상(갈 때·올 때 따로·다섯 글자 이름·390px) / 6 이미 정해짐·다른 후보 화면에도 같은 결과
//   7 같은 차 사람 화면에 갈 때·올 때 꼬리표(정해지기 전에는 아무것도 없음) / 8 오류 문구 여섯 개가 그대로 보이고 단추가 되살아남·실제 오류 / 9 움직임 줄이기면 바로 결과
// 후보·차량 규칙은 DB(config car_drive_pool)에 직접 넣고, 열리는 시각은 car_drive_open_at() 을 바꿔 정한다(setDriveOpen). 이름은 모두 견본 명단.
const OPEN = '2020-01-01 00:00:00+09';     // 이미 열림
const SHUT = '2099-12-17 09:30:00+09';     // 아직 안 열림(한국 시간 2099-12-17 09:30)
const shutText = () => { // 화면이 한국 시간으로 서식한 것과 같은 글을 시험이 따로 만든다
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date('2099-12-17T09:30:00+09:00')).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day}(${{ Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' }[p.weekday]}) ${Number(p.hour)}시 ${Number(p.minute)}분`;
};
const ERRORS = [
  '운전 룰렛은 12월 17일(목) 0시부터 열려요.', '운전 룰렛은 해당 차량에 탄 운전 후보만 돌릴 수 있어요.', '먼저 갈 때 운전자를 정해 주세요.',
  '운전 룰렛 설정이 없거나 틀려요. 진행자에게 말해 주세요.', '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.', '명단에 없는 부서·이름이에요.',
];

async function driveScenarios(only) {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const results = [];
  const R = scenarioRunner({ only: only.map(String), results });
  const sp = () => server.calls.filter((c) => c.fn === 'car_drive_spin'); // 룰렛 호출 기록
  // 후보 pool 이 car2 에 탐(ride 는 pool 말고 더 탄 사람). 차량 목록은 견본(car1 운전자 id 29). open: 열리는 시각
  async function setup({ pool, ride = pool, open = OPEN, rename = {} }) {
    await resetRoster(db);
    await db.query('select public.admin_set_cars($1, $2::jsonb)', [ADMIN_CODE, JSON.stringify(CARS)]);
    for (const [id, name] of Object.entries(rename)) await db.query('update public.people set name = $2 where id = $1', [id, name]);
    await db.query("update public.people set car = 'car2', car_at = now() + id * interval '1 second' where id = any($1)", [ride]);
    await setCarRule(db, 'car_drive_pool', { people: pool, car: 'car2', min: 1 });
    await setDriveOpen(db, open);
    server.calls.length = 0;
  }
  const who = async (id) => (await db.query('select dept, name from public.people where id = $1', [id])).rows[0];
  // 참가자 한 명이 로그인한 새 페이지(차량 정보를 받을 때까지 기다림). 휴대폰 폭
  async function login(s, id, opt = {}) {
    const { ctx } = await R.newCtx(env.browser, server.url, { viewport: { width: 390, height: 844 }, ...opt });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/index.html`);
    await participantLogin(page, await who(id));
    await waitFn(page, () => !/받는 중/.test(document.querySelector('#stCar').textContent), null, 15000);
    return page;
  }
  const text = (page, sel) => page.locator(sel).innerText().then((t) => t.replace(/\s+/g, ' ').trim());
  const enterDrive = async (page) => { await page.locator('#goDrive').click(); await page.locator('#driveCard').waitFor({ state: 'visible' }); };
  const settle = (page) => waitFn(page, () => !document.querySelector('#driveBtn').disabled || document.querySelector('#driveBtn').hidden, null, 15000);
  const labels = (page) => page.locator('#driveWheel .dw-lab').allInnerTexts();
  // 바늘(위쪽 가운데) 아래에 멈춘 칸의 이름: 룰렛이 rot 도 돌았으면 바늘이 가리키는 룰렛 각도는 -rot
  const needle = (page) => page.evaluate(() => {
    const w = document.querySelector('#driveWheel'), labs = [...w.children], seg = 360 / labs.length;
    return labs[Math.floor((((-Number(w.dataset.rot || 0)) % 360) + 360) % 360 / seg)].textContent;
  });
  const rows = (page) => page.locator('#driveResult li').evaluateAll((l) => l.map((e) => [e.querySelector('.drive-lab').textContent, e.querySelector('b') ? e.querySelector('b').textContent : null]));
  const saved = async () => JSON.parse((await db.query("select value from public.config where key = 'car_drive'")).rows[0]?.value || 'null');

  try {
    console.log('  [운전 룰렛 화면 시나리오]');

    await R.scenario(1, '후보가 아니면 단추 없음 · 후보에게는 차량 단추 바로 아래', async (s) => {
      await setup({ pool: [1, 2, 3, 7], ride: [1, 2, 3, 4] });
      for (const [id, why] of [[4, '룰렛 차량에 탔지만 후보 아님'], [5, '차량을 안 뽑음'], [7, '후보 명단에는 있지만 차량을 안 뽑음']]) {
        const page = await login(s, id);
        s.ok(await page.locator('#goDrive').isHidden(), `${why}: 단추가 없음`);
        s.ok(!/후보/.test(await text(page, '#homeCard')), `${why}: 메인 어디에도 "후보"라는 말이 없음`);
      }
      await db.query("update public.people set car = 'car1', car_at = now() where id = 6");
      s.ok(await (await login(s, 6)).locator('#goDrive').isHidden(), '다른 차량에 탄 사람: 단추가 없음');
      s.ok(await (await login(s, 29)).locator('#goDrive').isHidden(), '다른 차량 운전자: 단추가 없음');
      const page = await login(s, 1);
      await page.locator('#goDrive').waitFor({ state: 'visible' });
      s.eq(await page.evaluate(() => document.querySelector('#goCar').nextElementSibling.id), 'goDrive', '후보: 차량 뽑기 단추 바로 아래에 단추가 있음');
      s.ok(/2호차 운전 정하기/.test(await text(page, '#goDrive .mb-title')), `후보 단추 제목에 차량 이름: ${await text(page, '#goDrive .mb-title')}`);
      s.ok(!/후보/.test(await text(page, '#homeCard')), '후보에게도 "후보"라는 말은 보이지 않음');
      s.ok(/갈 때 운전자를 정해요/.test(await text(page, '#stDrive')), '열린 뒤 아직이면 "갈 때 운전자를 정해요"');
      s.ok(!(await text(page, '#homeLeft')).includes('운전'), '"남은 것"에는 세지 않음');
    });

    await R.scenario(2, '열리기 전: 안내(열리는 시각은 DB 에서) · 돌리기 막힘', async (s) => {
      await setup({ pool: [1, 2, 3], open: SHUT });
      const page = await login(s, 1);
      await page.locator('#goDrive').waitFor({ state: 'visible' });
      const when = shutText();
      s.ok((await text(page, '#stDrive')).includes(`${when}부터 돌릴 수 있어요`), `메인 단추 안내: ${await text(page, '#stDrive')} (기대 ${when}부터)`);
      s.ok(!(await page.locator('#goDrive').isDisabled()), '열리기 전에도 단추는 눌려서 룰렛을 볼 수 있음');
      await enterDrive(page);
      s.eq((await labels(page)).length, 3, '룰렛은 보임(칸 3개)');
      s.ok((await text(page, '#driveText')).includes(`${when}부터`), `룰렛 화면 안내: ${await text(page, '#driveText')}`);
      s.ok(await page.locator('#driveBtn').isDisabled(), '돌리기 단추가 막힘');
      await page.locator('#driveBtn').click({ force: true, timeout: 1000 }).catch(() => {});
      s.eq(sp().length, 0, '막힌 단추를 눌러도 룰렛 호출 0건');
      s.ok(await page.locator('#driveHomeBtn').isEnabled(), '메인으로 돌아가기는 됨');
      // 후보 1명이어도 열리기 전에는 저장하지 않음
      await setup({ pool: [1], open: SHUT });
      const one = await login(s, 1);
      await enterDrive(one);
      await one.waitForTimeout(400);
      s.eq(sp().length, 0, '후보 1명: 열리기 전에는 저장하러 부르지 않음');
      s.ok(await one.locator('#driveWheelBox').isHidden() && (await text(one, '#driveText')).includes(`${when}부터`), '후보 1명: 룰렛 없이 열리는 시각 안내');
    });

    await R.scenario(3, '후보 1명: 룰렛 없이 갈 때·올 때 모두 그 사람', async (s) => {
      await setup({ pool: [1], ride: [1, 2] });
      const page = await login(s, 1);
      await enterDrive(page);
      await waitFn(page, () => document.querySelectorAll('#driveResult li').length > 0, null, 15000);
      const me1 = await who(1);
      s.ok(await page.locator('#driveWheelBox').isHidden(), '룰렛이 없음');
      s.eq(await rows(page), [['갈 때·올 때 운전', me1.name]], '결과: 갈 때·올 때 모두 나');
      s.ok(await page.locator('#driveBtn').isHidden(), '다 정해져 단추 없음');
      s.eq(sp().length, 1, '저장하러 한 번만 부름');
      const sv = await saved();
      s.eq([sv.go, sv.back], [1, 1], 'DB 에 갈 때·올 때 모두 저장');
      await page.locator('#driveHomeBtn').click();
      await page.locator('#goCar').waitFor({ state: 'visible' });
      s.ok((await text(page, '#stDrive')).includes(`갈 때·올 때 ${me1.name}`), `메인 단추에 결과: ${await text(page, '#stDrive')}`);
      s.eq(sp().length, 1, '다시 들어가도 더 부르지 않음');
      await enterDrive(page);
      await page.waitForTimeout(300);
      s.eq(sp().length, 1, '결과 화면을 다시 열어도 호출 0건 더');
    });

    await R.scenario(4, '후보 2명: 갈 때 돌리면 올 때는 남은 한 명 · 바늘이 결과에 멈춤 · 두 번 눌러도 한 번', async (s) => {
      await setup({ pool: [1, 2], ride: [1, 2, 3] });
      const page = await login(s, 1);
      await enterDrive(page);
      s.eq((await labels(page)).sort(), [(await who(1)).name, (await who(2)).name].sort(), '룰렛 칸 = 후보 두 명 이름');
      s.ok((await text(page, '#driveBtn')).includes('갈 때 운전 돌리기'), '단추 "갈 때 운전 돌리기"');
      await page.locator('#driveBtn').dblclick({ delay: 20 });
      s.ok(await page.locator('#driveBtn').isDisabled(), '돌리는 중에는 단추가 잠김');
      s.ok(await page.locator('#driveCard .back').first().isDisabled(), '돌리는 중에는 메인으로 돌아가기도 잠김');
      await waitFn(page, () => document.querySelectorAll('#driveResult li').length === 2 && document.querySelector('#driveBtn').hidden, null, 15000);
      const r = await rows(page);
      s.eq(r.map((x) => x[0]), ['갈 때 운전', '올 때 운전'], '결과 줄 두 개: 갈 때·올 때');
      s.ok(r[0][1] !== r[1][1] && [r[0][1], r[1][1]].every((n) => ['견본가', '견본나'].includes(n)), `갈 때 ${r[0][1]} ≠ 올 때 ${r[1][1]} (둘 다 후보)`);
      s.ok((await text(page, '#driveResult')).includes('남은 한 명이 올 때 운전해요'), '올 때는 남은 한 명이라는 안내');
      s.eq(sp().length, 1, '두 번 눌러도 룰렛 호출 1건');
      s.eq(sp()[0].args.p_step, 'go', '호출은 갈 때(go) 한 번');
      s.eq(await needle(page), r[0][1], '바늘이 DB 가 정한 갈 때 운전자 칸에 멈춤');
      s.ok(await page.locator('#driveWheelBox').isVisible(), '다 정해진 뒤에도 멈춘 룰렛이 보임');
      const sv = await saved();
      const nm = async (id) => (await who(id)).name;
      s.eq([await nm(sv.go), await nm(sv.back)], [r[0][1], r[1][1]], '화면의 결과 = DB 에 저장된 결과');
      s.ok(await page.locator('#error').innerText() === '', '오류 문구 없음');
      await page.locator('#driveHomeBtn').click();
      s.ok((await text(page, '#stDrive')).includes(`갈 때 ${r[0][1]}`) && (await text(page, '#stDrive')).includes(`올 때 ${r[1][1]}`), `메인 단추: ${await text(page, '#stDrive')}`);
      s.ok((await text(page, '#pvDrive')).includes('결과 보기'), '메인 단추에 "결과 보기"');
    });

    await R.scenario(5, '후보 3명 이상: 갈 때·올 때 따로 · 다섯 글자 이름이 룰렛에 들어감 (390px)', async (s) => {
      await setup({ pool: [1, 2, 3, 4], ride: [1, 2, 3, 4, 5], rename: { 1: '가나다라마' } });
      const page = await login(s, 1);
      await enterDrive(page);
      const first = await labels(page);
      s.eq(first.length, 4, '갈 때: 룰렛 칸 4개');
      s.ok(first.includes('가나다라마'), '다섯 글자 이름이 칸에 있음');
      const fit = await page.evaluate(() => {
        const box = document.querySelector('#driveWheelBox').getBoundingClientRect(), v = innerWidth;
        return { w: box.width, inView: box.left >= 0 && box.right <= v, clipped: [...document.querySelectorAll('#driveWheel .dw-lab > span')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) };
      });
      s.ok(fit.inView && fit.w > 200, `390px 폭에서 룰렛이 화면 안에 들어옴(폭 ${Math.round(fit.w)}px)`);
      s.eq(fit.clipped, [], '이름이 잘리지 않음(다섯 글자 포함)');
      await page.locator('#driveBtn').click();
      await waitFn(page, () => /올 때 운전 돌리기/.test(document.querySelector('#driveBtn').textContent) && !document.querySelector('#driveBtn').disabled, null, 15000);
      const go = (await rows(page))[0][1];
      s.eq(await rows(page), [['갈 때 운전', go], ['올 때 운전', null]], '갈 때 결과와 "올 때 아직" 줄');
      s.eq(sp().map((c) => c.args.p_step), ['go'], '지금까지 호출: go 한 번');
      const second = await labels(page);
      s.eq(second.length, 3, '올 때: 갈 때 운전자를 뺀 칸 3개');
      s.ok(!second.includes(go), '갈 때 운전자는 올 때 룰렛에 없음');
      await page.locator('#driveBtn').click();
      await waitFn(page, () => document.querySelector('#driveBtn').hidden, null, 15000);
      const r = await rows(page);
      s.ok(r[1][1] && r[1][1] !== go && ['가나다라마', '견본나', '견본다', '견본라'].includes(r[1][1]), `올 때 ${r[1][1]} ≠ 갈 때 ${go}`);
      s.eq(await needle(page), r[1][1], '바늘이 올 때 운전자 칸에 멈춤');
      s.eq(sp().map((c) => c.args.p_step), ['go', 'back'], '호출은 go, back 한 번씩');
      const sv = await saved();
      s.ok(sv.go !== sv.back && sv.go && sv.back, 'DB: 갈 때 ≠ 올 때');
    });

    await R.scenario(6, '이미 정해지면 돌리기 없음 · 다른 후보 화면에서도 같은 결과', async (s) => {
      await setup({ pool: [1, 2, 3], ride: [1, 2, 3] });
      const A = await login(s, 1), B = await login(s, 2), C = await login(s, 3);
      for (const p of [A, B, C]) await enterDrive(p);
      await A.locator('#driveBtn').click();
      await waitFn(A, () => /올 때 운전 돌리기/.test(document.querySelector('#driveBtn').textContent) && !document.querySelector('#driveBtn').disabled, null, 15000);
      const go = (await rows(A))[0][1];
      // B 는 아직 예전 화면(갈 때 차례): 눌러도 다시 돌지 않고 A 와 같은 결과
      s.ok((await text(B, '#driveBtn')).includes('갈 때 운전 돌리기'), 'B 화면은 아직 갈 때 차례(예전 상태)');
      await B.locator('#driveBtn').click();
      await waitFn(B, () => /올 때 운전 돌리기/.test(document.querySelector('#driveBtn').textContent) && !document.querySelector('#driveBtn').disabled, null, 15000);
      s.eq((await rows(B))[0][1], go, 'B 도 A 와 같은 갈 때 운전자');
      s.eq(String((await saved()).go), String((await db.query('select id from public.people where name = $1', [go])).rows[0].id), 'DB 의 갈 때 운전자는 처음 정해진 그대로');
      // C 는 누르지 않고 30초 새로받기와 같은 경로(앱에 돌아옴)로 받음
      await C.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await waitFn(C, (g) => document.querySelectorAll('#driveResult li').length >= 1 && document.querySelector('#driveResult b').textContent === g, go, 15000);
      s.ok(/올 때 운전 돌리기/.test(await text(C, '#driveBtn')), 'C: 새로 받아 갈 때 결과와 올 때 차례를 봄');
      // 올 때까지 끝낸 뒤 B·C 도 같은 결과, 돌리기 없음
      await A.locator('#driveBtn').click();
      await waitFn(A, () => document.querySelector('#driveBtn').hidden, null, 15000);
      const done = await rows(A);
      for (const p of [B, C]) {
        await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await waitFn(p, () => document.querySelector('#driveBtn').hidden && document.querySelectorAll('#driveResult li').length === 2, null, 15000);
        s.eq(await rows(p), done, '다른 후보 화면의 결과 = A 의 결과');
      }
      const n = sp().length;
      await B.reload();
      await participantLogin(B, await who(2));
      await enterDrive(B);
      await waitFn(B, () => document.querySelectorAll('#driveResult li').length === 2, null, 15000);
      s.ok(await B.locator('#driveBtn').isHidden(), '다시 열어도 돌리기 단추 없음');
      s.eq(sp().length, n, '다시 열어도 룰렛 호출 늘지 않음');
    });

    await R.scenario(7, '같은 차 사람 화면: 정해지기 전에는 아무 표시 없음 · 정해지면 갈 때·올 때 꼬리표', async (s) => {
      await setup({ pool: [1, 2], ride: [1, 2, 3, 4] });
      const guest = await login(s, 3);
      s.eq(await guest.locator('#pvCar .mb-when').count(), 0, '정해지기 전: 메인 같은 차 사람 줄에 꼬리표 없음');
      s.ok(await guest.locator('#goDrive').isHidden(), '후보가 아닌 같은 차 사람에게는 룰렛 단추 없음');
      await guest.locator('#goCar').click();
      await guest.locator('#carCrewCard').waitFor({ state: 'visible' });
      s.eq(await guest.locator('#carList .when-tag, #carText .car-drive').count(), 0, '정해지기 전: 차량 화면에 운전 표시 없음');
      s.ok(!/후보/.test(await text(guest, '#carCard')), '차량 화면에 "후보"라는 말 없음');
      s.eq(await guest.locator('#carReveal .cs-when').count(), 0, '정해지기 전: 차량 그림 좌석에 운전 표시 없음');
      // 후보 1 이 돌려 정함(DB 함수를 후보 이름으로 직접)
      const c1 = await who(1);
      await db.query('select public.car_drive_spin($1, $2, $3)', [c1.dept, c1.name, 'go']);
      const sv = await saved();
      const nm = async (id) => (await who(id)).name;
      const [g, b] = [await nm(sv.go), await nm(sv.back)];
      await guest.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // 차량 화면을 보는 중 새로 받음
      await waitFn(guest, () => document.querySelectorAll('#carList .when-tag').length === 2, null, 15000);
      const tags = await guest.locator('#carList li').evaluateAll((l) => l.filter((e) => e.querySelector('.when-tag')).map((e) => [e.querySelector('b').textContent, e.querySelector('.when-tag').textContent]));
      s.eq(tags.sort(), [[g, '갈 때 운전'], [b, '올 때 운전']].sort(), '같은 차 사람 목록: 이름 옆 꼬리표');
      s.eq(await text(guest, '#carText .car-drive'), `🎡 갈 때 ${g} · 올 때 ${b}`, '차량 문구 줄 아래 한 줄');
      // 차량 그림(SVG) 좌석: 이름 아래 작은 "갈 때"/"올 때"가 좌석 안에 들어가고, 좌석 title·그림 aria-label 에도 들어 있음
      const seats = await guest.locator('#carReveal .cs-when').evaluateAll((l) => l.map((t) => {
        const grp = t.parentNode, seat = grp.querySelector('.cs-seat').getBBox(), tb = t.getBBox();
        return [grp.querySelector('.cs-name').textContent, t.textContent, grp.querySelector('title').textContent,
          tb.x >= seat.x && tb.x + tb.width <= seat.x + seat.width && tb.y >= seat.y && tb.y + tb.height <= seat.y + seat.height];
      }));
      s.eq(seats.map((e) => e.slice(0, 3)).sort(), [[g, '갈 때', `${g}, 갈 때 운전`], [b, '올 때', `${b}, 올 때 운전`]].sort(), '차량 그림 좌석: 이름 아래 갈 때·올 때 표시(+좌석 title)');
      s.ok(seats.every((e) => e[3]), '차량 그림 좌석 표시가 좌석 안에 들어감');
      const alabel = await guest.locator('#carReveal svg').getAttribute('aria-label');
      s.ok(alabel.includes(`${g} 갈 때 운전`) && alabel.includes(`${b} 올 때 운전`), '차량 그림 aria-label 에 갈 때·올 때 운전자');
      await guest.locator('#carHomeBtn').click();
      await guest.locator('#goCar').waitFor({ state: 'visible' });
      s.eq(await guest.locator('#pvCar .mb-when').allInnerTexts().then((l) => l.sort()), ['갈 때 운전', '올 때 운전'], '메인 같은 차 사람 줄 꼬리표');
      s.ok(!/후보/.test(await text(guest, '#homeCard')), '메인에도 "후보"라는 말 없음');
      // 다른 차량(car1) 사람에게는 아무것도 없음
      await db.query("update public.people set car = 'car1', car_at = now() where id = 5");
      const other = await login(s, 5);
      s.eq(await other.locator('#pvCar .mb-when').count(), 0, '다른 차량 사람: 꼬리표 없음');
    });

    await R.scenario(8, '오류 문구가 그대로 보이고 단추가 되살아남', async (s) => {
      await setup({ pool: [1, 2, 3], ride: [1, 2, 3] });
      const page = await login(s, 1);
      await enterDrive(page);
      let stub = '';
      await page.route('**/rpc/car_drive_spin', (route) => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
        return route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: stub, code: 'P0001', details: null, hint: null }) });
      });
      for (const msg of ERRORS) {
        stub = msg;
        await page.locator('#driveBtn').click();
        await waitFn(page, (m) => document.querySelector('#error').textContent === m, msg, 15000);
        await settle(page);
        s.ok(await page.locator('#driveBtn').isEnabled() && await page.locator('#driveCard .back').first().isEnabled(), `오류 "${msg}" 뒤 단추가 되살아남`);
      }
      s.eq(sp().length, 0, '(가짜 응답이라 DB 는 한 번도 안 불림)');
      await page.unroute('**/rpc/car_drive_spin');
      // 실제 오류: 화면은 열려 있는데 DB 쪽 시각이 미뤄짐
      await setDriveOpen(db, SHUT);
      await page.locator('#driveBtn').click();
      await waitFn(page, () => /^운전 룰렛은 \d+월 \d+일\([일월화수목금토]\) \d+시 ?(\d+분)?부터 열려요\.$/.test(document.querySelector('#error').textContent), null, 15000);
      s.ok(true, `실제 DB 오류가 그대로 보임: ${await page.locator('#error').innerText()}`);
      await waitFn(page, () => document.querySelector('#driveBtn').disabled && /부터/.test(document.querySelector('#driveText').textContent), null, 15000);
      s.ok((await text(page, '#driveText')).includes(shutText()), '새로 받아 열리기 전 모습(안내·막힘)으로 바뀜');
      await setDriveOpen(db, OPEN);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await waitFn(page, () => !document.querySelector('#driveBtn').disabled, null, 15000);
      s.ok(true, '다시 열리면 단추가 살아남');
    });

    await R.scenario(9, '움직임 줄이기: 바로 결과', async (s) => {
      await setup({ pool: [1, 2], ride: [1, 2] });
      const page = await login(s, 1, { reducedMotion: 'reduce' });
      await enterDrive(page);
      const t0 = Date.now();
      await page.locator('#driveBtn').click();
      await waitFn(page, () => document.querySelectorAll('#driveResult li').length === 2, null, 5000);
      const r = await rows(page);
      s.ok(Date.now() - t0 < 1200, `연출 없이 바로 결과(${Date.now() - t0}ms)`);
      s.eq(await needle(page), r[0][1], '룰렛도 결과 자리에 바로 서 있음');
      s.ok(await page.locator('#driveWheel').evaluate((w) => getComputedStyle(w).transitionDuration === '0s'), '룰렛 전환 시간 0');
    });

    await R.scenario(10, '차량 뽑기는 마감 시각이 지나도 뽑을 수 있음(점심·아침 메뉴·자유시간은 마감 모습)', async (s) => {
      await setup({ pool: [1, 2], ride: [1, 2] });
      const { ctx } = await R.newCtx(env.browser, server.url, { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date('2026-11-26T10:00:00+09:00')); // 화면 시계를 마감(11/25 15시) 뒤로
      await page.goto(`${server.url}/index.html`);
      await participantLogin(page, await who(5)); // 5번: 차량을 안 뽑은 사람
      await waitFn(page, () => !/받는 중/.test(document.querySelector('#stCar').textContent), null, 15000);
      s.ok(/마감됐어요/.test(await text(page, '#stLunch') + await text(page, '#stMenu') + await text(page, '#stAct')), '점심·아침 메뉴·자유시간은 마감 모습');
      const car = await text(page, '#stCar');
      s.ok(/아직 안 뽑았어요/.test(car) && !/마감|까지/.test(car), `차량 단추는 마감 꼬리표 없이 "아직 안 뽑았어요": ${car}`);
      s.ok(await page.locator('#goCar').isEnabled() && !(await page.locator('#goCar').evaluate((b) => b.classList.contains('is-closed'))), '차량 단추가 눌림');
      s.ok(/남은 것 \d+개:[^\n]*차량 뽑기/.test((await page.locator('body').innerText()).replace(/\s+/g, ' ')), '"남은 것"에 차량 뽑기가 셈');
      await page.locator('#goCar').click();
      await page.locator('#carBtn').waitFor({ state: 'visible' });
      const t = await text(page, '#carCard');
      s.ok(!/마감|11\/25|⏰/.test(t), `차량 화면에 마감 문구·꼬리표 없음: ${t}`);
      await page.locator('#carBtn').click();
      await waitFn(page, () => /에 타요|운전해요/.test(document.querySelector('#carText').textContent), null, 15000);
      const left = await db.query('select car from public.people where id = 5');
      s.ok(!!left.rows[0].car, '마감 시각이 지나도 DB 에 차량이 정해짐');
    });
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
  const bad = results.filter((r) => !r.ok);
  console.log(`  운전 룰렛 시나리오 ${results.length - bad.length}/${results.length} 통과 (확인 ${results.reduce((a, r) => a + r.checks, 0)}개)`);
  if (bad.length) throw new Error('운전 룰렛 시나리오 실패: ' + bad.map((r) => r.num).join(', '));
}
