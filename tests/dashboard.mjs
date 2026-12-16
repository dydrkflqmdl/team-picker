// 팀·방 대시보드(dashboard.html) 시험. 견본 이름만 쓰고, 모든 context 에 guardNetwork 를 건다.
// SHOT_DIR=폴더 를 주면 1920×1080 일반(등장 연출이 끝난 뒤)·전체 화면, 390px 전체 페이지를 찍어 둔다.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './db.mjs';
import { resetRoster } from './seed.mjs';
import { startServer } from './server.mjs';
import { guardedContext, launchBrowser, passCounter, rememberAdmin } from './helpers.mjs';

const TEAM_IDS = ['red', 'blue', 'yellow', 'green'];
const ROOM_IDS = ['m1', 'm2', 'm3', 'm4', 'm5', 'f1', 'f2'];

export async function dashboardTests() {
  const c = passCounter();
  const { ok, eq } = c;
  const db = await connect();
  const server = await startServer({ port: 0 });
  const browser = await launchBrowser();
  const errors = [], guards = [];
  const shots = process.env.SHOT_DIR;
  if (shots) mkdirSync(shots, { recursive: true });

  async function open(opts) {
    const { ctx, guard } = await guardedContext(browser, server.url, opts);
    guards.push(guard);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  }
  // 견본 30명(29 + 1)을 네 팀·일곱 방에 모두 배정
  async function fill() {
    await resetRoster(db);
    await db.query("insert into public.people (dept, name, title, gender) values ('시험영업부', '견본노', '사원', '남')");
    await db.query(`
      update public.people set picked_at = now(), team = (array['red','blue','yellow','green'])[1 + id % 4];
      with n as (select id, gender, row_number() over (partition by gender order by id) as i from public.people)
      update public.people p set room = case when n.gender = '남' then (array['m1','m2','m3','m4','m5'])[1 + n.i % 5]
                                             else (array['f1','f2'])[1 + n.i % 2] end from n where n.id = p.id;`);
  }
  const rows = async () => (await db.query('select name, dept, team, room from public.people')).rows;
  // DB 기준 기대 명단: 칸마다 "이름" 또는 같은 이름이면 "이름(부서)"
  function expected(list, field, keys) {
    const n = (name) => list.filter((p) => p.name.trim() === name.trim()).length;
    return Object.fromEntries(keys.map((k) => [k, list.filter((p) => p[field] === k)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.dept.localeCompare(b.dept, 'ko'))
      .map((p) => (n(p.name) > 1 ? `${p.name}(${p.dept})` : p.name))]));
  }
  const shown = (page, field) => page.locator(`section[data-field="${field}"] .group`).evaluateAll((els) =>
    Object.fromEntries(els.map((e) => [e.dataset.key, [...e.querySelectorAll('li')].map((li) => li.textContent)])));
  const missing = (page, field) => page.locator(`section[data-field="${field}"] h2 small`).allTextContents();
  const same = async (page, msg) => {
    const list = await rows();
    eq([await shown(page, 'team'), await shown(page, 'room')], [expected(list, 'team', TEAM_IDS), expected(list, 'room', ROOM_IDS)], msg);
  };
  // 칸·이름이 화면과 칸 밖으로 안 나가는지(잘림은 overflow:hidden 이라 좌표로 확인)
  const layout = (page) => page.evaluate(() => {
    const root = document.documentElement, bad = [];
    for (const g of document.querySelectorAll('.group')) {
      const box = g.getBoundingClientRect();
      if (box.right > innerWidth + .5 || box.left < -.5) bad.push(`칸이 화면 밖: ${g.dataset.key}`);
      for (const el of g.querySelectorAll('h3, li, li small')) {
        const r = el.getBoundingClientRect();
        if (r.left < box.left - .5 || r.right > box.right + .5 || r.bottom > box.bottom + .5) bad.push(`${g.dataset.key}: ${el.textContent}`);
      }
    }
    for (const h of document.querySelectorAll('.group h3')) {
      const s = getComputedStyle(h);
      if (h.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) > parseFloat(s.lineHeight) + 1) bad.push(`제목이 두 줄: ${h.textContent}`);
    }
    return { bad, w: root.scrollWidth - root.clientWidth, h: root.scrollHeight - root.clientHeight, font: parseFloat(document.querySelector('#board').style.fontSize) || 0 };
  });
  const oneScreen = async (page, label) => {
    const l = await layout(page);
    eq([l.bad, l.w, l.h], [[], 0, 0], `[${label}] 스크롤 없이 한 화면·잘림 없음 (글자 ${l.font}px)`);
    return l;
  };
  // 새로 고침 없이 화면이 DB 를 따라올 때까지(폴링 5초)
  const follow = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 9000 });

  try {
    // 1. 명단 = DB, 미배정 없음, 1920×1080 한 화면, 전체 화면
    await fill();
    const page = await open({ viewport: { width: 1920, height: 1080 } });
    await page.goto(`${server.url}/dashboard.html`);
    await page.locator('.group li').first().waitFor({ timeout: 10000 });
    await same(page, '[명단] 팀 4칸·방 7칸의 이름이 DB 그대로');
    eq([await missing(page, 'team'), await missing(page, 'room')], [[], []], '[미배정] 0명이면 표시 없음');
    eq(await page.locator('section[data-field="team"] h3').allTextContents(), await page.evaluate(() => TEAM_KEYS.map((t) => `${TEAMS[t]} ${document.querySelectorAll(`[data-key="${t}"] li`).length}명`)), '[팀] 이름은 common.js 의 TEAMS');
    eq(await page.locator('section[data-field="team"] h3').evaluateAll((els) => els.map((e) => e.className)), await page.evaluate(() => TEAM_KEYS.map((t) => `team-${t}`)), '[팀] 색은 style.css 의 .team-*');
    eq(await page.evaluate(() => TEAM_KEYS.filter((t) => {
      const probe = document.body.appendChild(Object.assign(document.createElement('i'), { className: `team-${t}` }));
      const want = getComputedStyle(probe), got = getComputedStyle(document.querySelector(`[data-key="${t}"] h3`));
      const bad = want.backgroundColor !== got.backgroundColor || want.color !== got.color;
      probe.remove();
      return bad;
    })), [], '[팀] 머리에 팀 색이 실제로 칠해짐(바탕·글자색)');
    ok(await page.evaluate(() => document.querySelector('#board').getBoundingClientRect().width > innerWidth * .95), '[폭] 명단이 화면 폭을 다 씀');
    ok((await oneScreen(page, '30명 1920×1080')).font >= 24, '[30명] 글자 24px 이상');
    // 등장 연출은 처음 한 번만(2.5초 뒤 intro 를 뗌), 장식 층은 누르기를 안 막고 글자 뒤
    await page.waitForFunction(() => !document.body.classList.contains('intro'), null, { timeout: 8000 });
    eq(await page.evaluate(() => [getComputedStyle(document.querySelector('#deco')).pointerEvents, getComputedStyle(document.querySelector('#deco')).zIndex]), ['none', '0'], '[장식] 누르기를 안 막고 글자 뒤');
    await oneScreen(page, '등장 연출이 끝난 뒤');
    if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: join(shots, 'dashboard_1920x1080.png') }); }

    await page.locator('#fsBtn').click();
    await follow(page, () => document.fullscreenElement === document.documentElement && document.querySelector('#fsBtn').textContent === '전체 화면 끝내기');
    await oneScreen(page, '전체 화면');
    if (shots) await page.screenshot({ path: join(shots, 'dashboard_1920x1080_fullscreen.png') });
    await page.locator('#fsBtn').click();
    await follow(page, () => !document.fullscreenElement);
    ok(true, '[전체 화면] 단추로 켜고 끔');

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(200);
    await oneScreen(page, '화면 크기를 1280×720 으로 바꿈');
    await page.setViewportSize({ width: 1920, height: 1080 });

    // 2. DB 를 바꾸면 새로 고침 없이 갱신 + 미배정 수(team_excluded 는 팀 미배정에서 뺌)
    await page.evaluate(() => { window.__same = true; });
    await db.query('update public.people set team = null where id in (1, 2, 3); update public.people set room = null where id in (4, 5)');
    await db.query("insert into public.config (key, value) values ('team_exclude', '[3]')");
    await follow(page, () => document.querySelector('section[data-field="team"] h2 small')?.textContent === '미배정 2명');
    eq([await missing(page, 'team'), await missing(page, 'room')], [['미배정 2명'], ['미배정 2명']], '[미배정] 팀 2명(제외 1명은 안 셈)·방 2명');
    await same(page, '[갱신] 바뀐 명단이 그대로');
    eq(await page.evaluate(() => window.__same), true, '[갱신] 새로 고침 없이 바뀜');

    // 3. 한 팀·한 방에 몰림 + 긴 이름 + 같은 이름 + HTML 이 든 이름
    await fill();
    await db.query("update public.people set team = 'red', room = 'm1'");
    await follow(page, () => document.querySelectorAll('[data-key="red"] li').length === 30 && document.querySelectorAll('[data-key="m1"] li').length === 30);
    await oneScreen(page, '30명이 한 팀·한 방');
    await db.query("update public.people set name = '견본아주긴이름을가진사람의이름' where id = 6");
    await db.query("update public.people set name = 'Gyeonbon Verylongname Example' where id = 7");
    await db.query("update public.people set name = '견본가' where id = 8"); // id 1 과 같은 이름(부서는 다름)
    await db.query('update public.people set name = $1 where id = 9', ['<img src=x onerror="window.__x=1">']);
    await follow(page, () => document.querySelector('#board').textContent.includes('onerror'));
    await same(page, '[긴 이름·같은 이름] 같은 이름만 부서를 붙임');
    ok((await oneScreen(page, '몰림 + 긴 이름')).font >= 24, '[몰림 + 긴 이름] 글자 24px 이상');
    eq(await page.evaluate(() => [document.querySelectorAll('#board img').length, window.__x ?? null]), [0, null], '[HTML 이름] 태그로 안 들어감');

    // 4. 읽기 실패: 마지막 값 유지 + 안내, 복구하면 안내 사라짐
    const before = await shown(page, 'team');
    server.missing.add('open_draw_people');
    await follow(page, () => document.querySelector('#error').textContent.startsWith('연결이 불안정해요'));
    eq(await shown(page, 'team'), before, '[실패] 마지막 명단 유지');
    eq(await page.locator('#error').textContent(), '연결이 불안정해요. 마지막으로 받은 명단이에요. 자동으로 다시 시도해요.', '[실패] "다시 눌러 주세요" 없이 자동 재시도만 안내');
    await oneScreen(page, '실패 안내가 뜬 상태');
    const first = await open();
    await first.goto(`${server.url}/dashboard.html`);
    await follow(first, () => document.querySelector('#error').textContent.startsWith('명단을 불러오지 못했어요'));
    ok(await first.locator('#loading').isHidden(), '[첫 읽기 실패] 안내');
    server.missing.delete('open_draw_people');
    await follow(first, () => document.querySelectorAll('.group li').length === 60 && !document.querySelector('#error').textContent);
    await follow(page, () => !document.querySelector('#error').textContent);
    ok(true, '[복구] 다시 읽어 명단을 그리고 안내를 지움');
    await first.close();

    // 5. 390px: 세로 스크롤은 되고 가로로 안 넘침
    await fill();
    const phone = await open({ viewport: { width: 390, height: 844 } });
    await phone.goto(`${server.url}/dashboard.html`);
    await phone.locator('.group li').first().waitFor({ timeout: 10000 });
    let l = await layout(phone);
    eq([l.bad, l.w], [[], 0], '[390px] 가로 넘침·잘림 없음');
    if (shots) { await phone.waitForFunction(() => !document.body.classList.contains('intro'), null, { timeout: 8000 }); await phone.screenshot({ path: join(shots, 'dashboard_390_full.png'), fullPage: true }); }
    await db.query("update public.people set name = '견본아주긴이름을가진사람의이름' where id = 6; update public.people set team = 'red', room = 'm1'");
    await follow(phone, () => document.querySelectorAll('[data-key="red"] li').length === 30);
    l = await layout(phone);
    eq([l.bad, l.w], [[], 0], '[390px] 몰림·긴 이름도 가로 넘침 없음');
    const calm = await open({ reducedMotion: 'reduce' });
    await calm.goto(`${server.url}/dashboard.html`);
    await calm.locator('.group li').first().waitFor({ timeout: 10000 });
    eq(await calm.evaluate(() => [...document.querySelectorAll('.group, .deco i, .emo')].filter((e) => getComputedStyle(e).animationName !== 'none').length), 0, '[움직임 줄이기] 등장·색종이 연출 없음');

    // 6. 관리자 페이지 링크: 비밀번호 화면에서는 숨김, 통과하면 보임
    const gate = await open();
    await gate.goto(`${server.url}/board.html`);
    await gate.locator('#code').waitFor({ timeout: 10000 });
    ok(await gate.locator('#dashboardLink').isHidden(), '[링크] 비밀번호 화면에서는 숨김');
    const admin = await open();
    await rememberAdmin(admin);
    await admin.goto(`${server.url}/board.html`);
    await admin.locator('#dashboardLink').waitFor({ state: 'visible', timeout: 10000 });
    await Promise.all([admin.waitForURL(/dashboard\.html/), admin.locator('#dashboardLink').click()]);
    ok(true, '[링크] 관리자 화면에서 눌러 대시보드로');

    for (const g of guards) g.assertClean();
    eq(errors, [], '[공통] 페이지 오류 없음·외부 요청 0건');
  } finally {
    await browser.close();
    await server.close();
    await db.end();
  }
  return { ok: true, pass: c.pass };
}
