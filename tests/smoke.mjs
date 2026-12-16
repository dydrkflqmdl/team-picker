// 연기 시험: 견본 명단 29명 → board.html 에서 보이는지, index.html 에서 견본 한 명이 로그인되는지.
import assert from 'node:assert/strict';
import { ADMIN_CODE, connect } from './db.mjs';
import { resetRoster, roster, setCarRule } from './seed.mjs';
import { startServer } from './server.mjs';
import { guardedContext, openTestBrowser, participantLogin, scenarioRunner, waitFn } from './helpers.mjs';

// smoke [번호...]: 번호가 없으면 연기 시험 + 참가자 차량 화면 시나리오 전부, 있으면 그 번호의 시나리오만(아래 carScenarios)
export async function smoke(only = []) {
  if (!only.length) await baseSmoke();
  await carScenarios(only);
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


// ── 참가자 차량 화면(index.html 의 #goCar·#carCard, car.js): 정원은 운전자 포함, 운전 룰렛은 없음 ──
// 시나리오: 1 운전 룰렛이 없음(단추·화면·후보 설정이 있어도·예전 DB 가 drive 를 줘도) / 2 좌석 그림: 운전자 있는 차는 손님 자리 = 정원 − 1, 없는 차는 정원 그대로, 빈자리·안내 문구도 같은 기준
//   3 운전자 본인 화면(운전석에 내 이름, 손님 자리 수는 그대로)
// 차량 목록은 DB(config 'cars')에 직접 넣는다. 이름은 모두 견본 명단, 차량 이름도 지어낸 것.
async function carScenarios(only) {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const results = [];
  const R = scenarioRunner({ only: only.map(String), results });
  // 견본 차량 3대: k1 = 정원 4·운전자 5·손님 6,7 / k2 = 정원 4·운전자 없음·손님 1~4 / k3 = 정원 3·운전자 10·손님 8,9(꽉 참)
  async function setup() {
    await resetRoster(db);
    const cars = [{ id: 'k1', name: '견본차1', label: '', seats: 4, driver: 5 }, { id: 'k2', name: '견본차2', label: '', seats: 4 }, { id: 'k3', name: '견본차3', label: '', seats: 3, driver: 10 }];
    await db.query("insert into public.config (key, value) values ('cars', $1) on conflict (key) do update set value = excluded.value", [JSON.stringify(cars)]);
    const ride = { k1: [6, 7], k2: [1, 2, 3, 4], k3: [8, 9] };
    for (const [car, ids] of Object.entries(ride)) await db.query("update public.people set car = $1, car_at = now() + id * interval '1 second' where id = any($2)", [car, ids]);
    server.calls.length = 0;
  }
  const who = async (id) => (await db.query('select dept, name from public.people where id = $1', [id])).rows[0];
  async function login(s, id, opt = {}) {
    const { ctx } = await R.newCtx(env.browser, server.url, { viewport: { width: 390, height: 844 }, ...opt });
    const page = await ctx.newPage();
    if (opt.init) await opt.init(page);
    await page.goto(`${server.url}/index.html`);
    await participantLogin(page, await who(id));
    await waitFn(page, () => !/받는 중/.test(document.querySelector('#stCar').textContent), null, 15000);
    return page;
  }
  const text = (page, sel) => page.locator(sel).innerText().then((t) => t.replace(/\s+/g, ' ').trim());
  // 차량 화면에 들어가 좌석 그림을 읽음: 전체 좌석 칸(운전석 포함)·빈자리·운전석 글·"아직 안 뽑은 사람" 안내가 보이는지
  async function seatsOf(page) {
    await page.locator('#goCar').click();
    await page.locator('.car-svg').waitFor({ state: 'visible' });
    return page.evaluate(() => ({
      all: document.querySelectorAll('.car-svg .cs-seat').length,
      empty: document.querySelectorAll('.car-svg .cs-seat.empty').length,
      driverText: [...document.querySelector('.car-svg .cs-seat.driver').closest('g').querySelectorAll('text')].map((t) => t.textContent).join(' ').trim(), // <title>(마우스 설명)은 빼고 보이는 글만
      note: !document.querySelector('#carNote').hidden,
      count: document.querySelector('#carCount').textContent.trim(),
    }));
  }
  const calls = (fn) => server.calls.filter((c) => c.fn === fn);

  try {
    console.log('  [참가자 차량 화면 시나리오]');

    await R.scenario(1, '운전 룰렛이 없음: 단추·화면·후보 설정이 있어도·예전 DB 가 drive 를 줘도', async (s) => {
      await setup();
      await setCarRule(db, 'car_drive_pool', { people: [1, 2], car: 'k2', min: 1 }); // 예전 설정이 남아 있어도 화면에 영향 없음
      let injected = 0;
      const page = await login(s, 1, {
        init: (p) => p.route('**/rest/v1/rpc/car_state', async (route) => { // 예전 DB 처럼 drive 가 들어 있는 답
          const r = await fetch(`${server.url}/rest/v1/rpc/car_state`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() }); // 로컬 대리 서버
          const j = await r.json();
          injected++;
          j.drive = { candidate: true, opened: true, step: 'go', people: [{ id: 1, name: '견본가', dept: '시험영업부' }], car: 'k2', go: null, back: null };
          await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j) });
        }),
      });
      s.ok(injected > 0, 'drive 가 든 car_state 답을 실제로 화면에 줌');
      s.eq(await page.locator('#goDrive, #driveCard, #driveBtn, #driveWheel').count(), 0, '운전 단추·룰렛 화면·돌리기 단추·원판이 화면에 없음');
      s.ok(!/운전 정하기|룰렛|돌릴 수/.test(await text(page, '#homeCard')), `메인에 운전 룰렛 말이 없음: ${await text(page, '#homeCard')}`);
      await page.locator('#goCar').click();
      await page.locator('.car-svg').waitFor({ state: 'visible' });
      s.ok(!/룰렛|갈 때|올 때/.test(await text(page, '#carCard')), '차량 화면에 갈 때·올 때·룰렛 글이 없음');
      s.eq(await page.locator('.cs-when, .car-drive, .when-tag, .mb-when').count(), 0, '갈 때·올 때 꼬리표가 없음');
      s.eq(calls('car_drive_spin').length + server.calls.filter((c) => /car_drive/.test(c.fn)).length, 0, '룰렛 함수 호출 0건');
    });

    await R.scenario(2, '좌석 그림·빈자리·안내: 운전자 있는 차는 손님 자리 = 정원 − 1, 없는 차는 정원 그대로', async (s) => {
      await setup();
      // k1: 정원 4(운전자 5 포함) → 손님 자리 3, 손님 6·7 → 좌석 4칸(운전석 + 3), 빈자리 1, 안내 보임
      let st = await seatsOf(await login(s, 6));
      s.eq([st.all, st.empty, st.note], [4, 1, true], `운전자 있는 차(정원 4): 좌석 4칸·빈자리 1·"아직 안 뽑은 사람" 안내 보임: ${JSON.stringify(st)}`);
      s.ok(/운전/.test(st.driverText) && /견본/.test(st.driverText), `운전석에 운전자 이름: ${st.driverText}`);
      s.ok(st.count.includes('지금까지 3명(운전 1 · 손님 2)'), `같은 차 사람 수: ${st.count}`);
      // k2: 정원 4, 운전자 없음 → 손님 자리 4, 손님 4명 → 좌석 5칸(빈 운전석 + 4), 빈자리 0, 안내 숨음
      st = await seatsOf(await login(s, 1));
      s.eq([st.all, st.empty, st.note], [5, 0, false], `운전자 없는 차(정원 4): 좌석 5칸(빈 운전석 포함)·빈자리 0·안내 숨음: ${JSON.stringify(st)}`);
      s.eq(st.driverText, '운전', '운전자 없으면 운전석에는 "운전"만');
      // k3: 정원 3(운전자 10 포함) → 손님 자리 2, 손님 8·9 → 좌석 3칸, 빈자리 0, 안내 숨음
      st = await seatsOf(await login(s, 8));
      s.eq([st.all, st.empty, st.note], [3, 0, false], `꽉 찬 차(정원 3, 운전자 포함): 좌석 3칸·빈자리 0·안내 숨음: ${JSON.stringify(st)}`);
      // 손님이 한 명 빠지면 빈자리 1·안내가 보임(정원 − 운전자 − 손님)
      await db.query("update public.people set car = null, car_at = null where id = 9");
      st = await seatsOf(await login(s, 8));
      s.eq([st.all, st.empty, st.note], [3, 1, true], `한 명 빠지면 빈자리 1·안내 보임: ${JSON.stringify(st)}`);
    });

    await R.scenario(3, '운전자 본인 화면: 운전석에 내 이름, 손님 자리 수는 그대로', async (s) => {
      await setup();
      const page = await login(s, 5);
      const me = await who(5);
      s.ok((await text(page, '#stCar')).includes('견본차1'), `메인 차량 단추가 처음부터 끝난 상태: ${await text(page, '#stCar')}`);
      const st = await seatsOf(page);
      s.eq([st.all, st.empty], [4, 1], `운전자 본인에게도 좌석 4칸·빈자리 1: ${JSON.stringify(st)}`);
      s.ok(st.driverText.includes(me.name), `운전석에 내 이름: ${st.driverText}`);
      s.eq(calls('pick_car').length, 0, '운전자는 뽑지 않음(pick_car 0건)');
    });
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
  const bad = results.filter((r) => !r.ok);
  console.log(`  참가자 차량 화면 시나리오 ${results.length - bad.length}/${results.length} 통과 (확인 ${results.reduce((a, r) => a + r.checks, 0)}개)`);
  if (bad.length) throw new Error('참가자 차량 화면 시나리오 실패: ' + bad.map((r) => r.num).join(', '));
}
