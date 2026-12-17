// 강의 테이블 배정(tables.html) 시험. 이름은 모두 지어낸 견본('견본○')만 쓰고, 모든 context 에 guardNetwork 를 건다.
// 데이터는 config 'lecture_tables'(open_lecture_tables 가 그대로 돌려줌)에 직접 넣는다.
// SHOT_DIR=폴더 를 주면 1920×1080 데이터 있음·없음 화면과 배치도(layout-1920.png·layout-1280.png)를 찍어 둔다(등장 연출이 끝난 뒤).
// 9번: 배치도 탭(#tabTeams·#tabLayout, 보기 #tables·#layout, 해시 #layout, 키 ←/→·L·T), .row.r1(3)·.row.r2(나머지)의 .lt.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './db.mjs';
import { startServer } from './server.mjs';
import { guardedContext, launchBrowser, passCounter, rememberAdmin } from './helpers.mjs';

const COLORS = ['#1f5fc4', '#d6336c', '#2b8a3e', '#e8590c', '#7048e8', '#0b7285', '#b5850b'];
const DEPTS = ['글로벌데이터사업부', '공간디자인사업부 · 대표부서', '시험생산부', '시험품질부', '시험관리부', '시험기획부', '시험연구소'];
const SYL = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허'; // 28글자
const TITLES = ['부장', '차장', '과장', '대리'];

// 지어낸 4인 × 7테이블
export function sampleTables() {
  return {
    title: '2일차 강의 테이블 배정', subtitle: '12/18(금) 견본 강의 · 4인 × 7테이블', stage: '강사·스크린',
    tables: COLORS.map((color, i) => ({ no: `T${i + 1}`, dept: DEPTS[i], color, members: TITLES.map((t, j) => `견본${SYL[i * 4 + j]} ${t}`) })),
  };
}
const rgb = (hex) => {
  const h = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1);
  return `rgb(${[0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(', ')})`;
};

export async function tablesTests() {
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
  const put = (v) => db.query("insert into public.config (key, value) values ('lecture_tables', $1) on conflict (key) do update set value = excluded.value", [typeof v === 'string' ? v : JSON.stringify(v)]);
  const clear = () => db.query("delete from public.config where key = 'lecture_tables'");
  // 화면의 카드 = [번호, 부서, 이름들]
  const cards = (page) => page.locator('.table:not(.stage)').evaluateAll((els) => els.map((e) => [e.querySelector('.no').textContent, e.querySelector('.dept').textContent, [...e.querySelectorAll('li')].map((li) => li.textContent)]));
  const fromDb = (d) => d.tables.map((t) => [t.no, t.dept, t.members]);
  // 스크롤 없음 + 카드·글자가 화면과 카드 밖으로 안 나감(카드는 overflow:hidden 이라 scroll 크기와 좌표로 확인)
  const layout = (page) => page.evaluate(() => {
    const root = document.documentElement, bad = [];
    for (const card of document.querySelectorAll('.table')) {
      const box = card.getBoundingClientRect();
      const name = card.querySelector('.no, .stage-name')?.textContent;
      if (box.left < -.5 || box.right > innerWidth + .5 || box.bottom > innerHeight + .5) bad.push(`카드가 화면 밖: ${name}`);
      if (card.scrollHeight > card.clientHeight || card.scrollWidth > card.clientWidth) bad.push(`카드 안이 넘침: ${name}`);
      for (const el of card.querySelectorAll('.no, .dept, li, .stage-name')) {
        const r = el.getBoundingClientRect();
        if (r.left < box.left - .5 || r.right > box.right + .5 || r.top < box.top - .5 || r.bottom > box.bottom + .5) bad.push(`${name}: ${el.textContent}`);
      }
    }
    return { bad, w: root.scrollWidth - root.clientWidth, h: root.scrollHeight - root.clientHeight, font: parseFloat(document.querySelector('#tables').style.fontSize) || 0 };
  });
  const oneScreen = async (page, label) => {
    const l = await layout(page);
    eq([l.bad, l.w, l.h], [[], 0, 0], `[${label}] 스크롤 없이 한 화면·잘림 없음 (글자 ${l.font}px)`);
    return l;
  };
  // 부서 글자의 낱말(공백 사이)마다 차지하는 줄 수가 1 → 낱말 중간에서 안 끊김
  const brokenWords = (page) => page.evaluate(() => [...document.querySelectorAll('.table .dept')].flatMap((el) =>
    [...el.textContent.matchAll(/\S+/g)].filter((m) => {
      const r = document.createRange();
      r.setStart(el.firstChild, m.index);
      r.setEnd(el.firstChild, m.index + m[0].length);
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size !== 1;
    }).map((m) => m[0])));
  const follow = (page, fn, arg, timeout = 14000) => page.waitForFunction(fn, arg, { timeout }); // 폴링 10초
  const settled = (page) => page.waitForFunction(() => !document.body.classList.contains('intro'), null, { timeout: 8000 }).then(() => page.waitForTimeout(400));

  async function phone0() {
    const p = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await p.goto(`${server.url}/tables.html`);
    await p.locator('.table').nth(7).waitFor({ timeout: 10000 });
    const l = await layout(p);
    eq([l.w, l.bad.filter((x) => !x.startsWith('카드가 화면 밖'))], [0, []], '[390px·30자 부서] 가로 넘침·카드 넘침 없음');
    await p.close();
  }

  try {
    // 1. 데이터 없음: 키 없음·빈 글자 모두 "아직 배정표가 없습니다"
    await clear();
    const page = await open({ viewport: { width: 1920, height: 1080 } });
    await page.goto(`${server.url}/tables.html`);
    await page.locator('#tables .empty').waitFor({ timeout: 10000 });
    eq([await page.locator('#tables .empty').textContent(), await page.locator('.table').count(), await page.locator('#title').textContent()], ['아직 배정표가 없습니다', 0, '강의 테이블 배정'], '[없음] 키가 없으면 안내만');
    ok(await page.locator('#loading').isHidden(), '[없음] "불러오는 중" 사라짐');
    eq(await page.evaluate(() => document.querySelector('meta[name=robots]')?.content), 'noindex', '[공통] noindex');
    const ll = await layout(page);
    eq([ll.w, ll.h], [0, 0], '[없음] 스크롤 없음');
    if (shots) { await page.waitForTimeout(3500); await page.screenshot({ path: join(shots, 'tables_empty_1920x1080.png') }); }
    await put('');
    const blank = await open();
    await blank.goto(`${server.url}/tables.html`);
    await blank.locator('#tables .empty').waitFor({ timeout: 10000 });
    ok(true, '[없음] 빈 글자도 안내');
    await blank.close();

    // 2. 데이터를 넣으면 새로 고침 없이 뜸: 7카드 + 강사·스크린, 4×2, 색, 내용 = DB
    const data = sampleTables();
    const names = data.tables.flatMap((t) => t.members);
    eq([new Set(names).size, names.every((m) => /^견본[가-힣] [가-힣]+$/.test(m))], [28, true], '[견본] 서로 다른 지어낸 이름 28명');
    await page.evaluate(() => { window.__same = true; });
    await put(data);
    await follow(page, () => document.querySelectorAll('.table').length === 8);
    eq(await page.evaluate(() => window.__same), true, '[갱신] 새로 고침 없이 배정표가 뜸');
    await settled(page);
    eq(await cards(page), fromDb(data), '[내용] 번호·부서·이름 직급이 DB 그대로');
    eq([await page.locator('#title').textContent(), await page.locator('#subtitle').textContent()], [data.title, data.subtitle], '[내용] 제목·부제');
    eq(await page.locator('.table').evaluateAll((els) => els.map((e) => e.classList.contains('stage'))), [...Array(7).fill(false), true], '[강사·스크린] 8번째 칸');
    eq(await page.locator('.stage .stage-name').textContent(), '강사·스크린', '[강사·스크린] 이름');
    eq(await page.locator('.stage').evaluate((e) => getComputedStyle(e).borderTopStyle), 'dashed', '[강사·스크린] 점선 카드');
    eq(await page.locator('.table').evaluateAll((els) => {
      const xs = new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))), ys = new Set(els.map((e) => Math.round(e.getBoundingClientRect().top)));
      return [xs.size, ys.size];
    }), [4, 2], '[배치] 4열 × 2줄');
    eq(await page.locator('.table:not(.stage)').evaluateAll((els) => els.map((e) => [getComputedStyle(e).borderTopColor, getComputedStyle(e.querySelector('.no')).color])),
      COLORS.map((h) => [rgb(h), rgb(h)]), '[색] 카드 테두리·번호 색 = DB color');
    ok((await oneScreen(page, '7테이블 1920×1080')).font >= 30, '[크기] 이름 글자 30px 이상');
    ok(await page.locator('.table li b').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize) >= 30), '[크기] 멀리서도 읽히는 이름 크기');
    eq(await brokenWords(page), [], '[부서] 1920×1080 에서 낱말 중간에서 안 끊김');
    if (shots) await page.screenshot({ path: join(shots, 'tables_data_1920x1080.png') });
    // 내용이 같으면 다시 그리지 않음(등장 연출 반복 없음)
    await page.evaluate(() => { document.querySelector('.table').dataset.mark = '1'; });
    const n0 = server.calls.filter((x) => x.fn === 'open_lecture_tables').length;
    for (let t = 0; t < 140 && server.calls.filter((x) => x.fn === 'open_lecture_tables').length <= n0; t++) await page.waitForTimeout(100);
    await page.waitForTimeout(300);
    eq([await page.locator('.table[data-mark="1"]').count(), await page.evaluate(() => document.body.classList.contains('intro'))], [1, false], '[갱신] 같은 내용이면 다시 그리지 않음');

    // 3. 전체 화면
    await page.locator('#fsBtn').click();
    await follow(page, () => document.fullscreenElement === document.documentElement && document.querySelector('#fsBtn').textContent === '전체 화면 끝내기');
    await oneScreen(page, '전체 화면');
    await page.locator('#fsBtn').click();
    await follow(page, () => !document.fullscreenElement && document.querySelector('#fsBtn').textContent === '⛶ 전체 화면');
    ok(true, '[전체 화면] 단추로 켜고 끔');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(200);
    await oneScreen(page, '1280×720');
    eq(await brokenWords(page), [], '[부서] 1280×720 에서 낱말 중간에서 안 끊김');
    await page.setViewportSize({ width: 1920, height: 1080 });

    // 4. 긴 이름·긴 부서·HTML 이 든 이름
    const long = sampleTables();
    long.tables[0].members[0] = '견본아주긴이름을가진사람의이름 책임연구원';
    long.tables[1].members[1] = 'Gyeonbon Verylongname Example 매니저';
    long.tables[2].dept = '시험연구개발본부 미래신사업기획전략팀';
    long.tables[3].members[2] = '<img src=x onerror="window.__x=1"> 대리';
    long.tables[4].members.push('견본추가 사원'); // 5명인 테이블
    await put(long);
    await page.reload();
    await page.locator('.table').nth(7).waitFor({ timeout: 10000 });
    await settled(page);
    eq(await cards(page), fromDb(long), '[긴 이름·HTML] 글자 그대로');
    eq(await page.evaluate(() => [document.querySelectorAll('#tables img').length, window.__x ?? null]), [0, null], '[HTML 이름] 태그로 안 들어감');
    ok((await oneScreen(page, '긴 이름·긴 부서 1920×1080')).font >= 24, '[긴 이름] 글자 24px 이상');

    // 띄어쓰기 없는 30자 부서: 낱말이 카드보다 길 때만 끊고 화면은 안 깨짐
    const huge = sampleTables();
    huge.tables[0].dept = '가나다라마바사아자차'.repeat(3);
    await put(huge);
    await page.reload();
    await page.locator('.table').nth(7).waitFor({ timeout: 10000 });
    await settled(page);
    ok((await oneScreen(page, '띄어쓰기 없는 30자 부서 1920×1080')).font >= 24, '[30자 부서] 글자 24px 이상');
    await phone0();

    // 5. 틀린 모양에서도 화면이 안 죽음
    const shapes = [
      ['null', 0], ['[1, 2]', 0], ['{"tables": "T1"}', 0], ['{"title": 5, "tables": {}}', 0], ['{"tables": []}', 0],
      [JSON.stringify({ stage: '', tables: [null, 3, 'x', { no: 'T1' }, { no: 'T2', members: '견본가 대리', color: 'red;background:url(//example.invalid/x)' },
        { no: { a: 1 }, dept: ['x'], members: [null, 5, '', '견본나 대리'], color: '#abc' }] }), 3],
    ];
    for (const [v, n] of shapes) {
      await put(v);
      await page.reload();
      await page.locator(n ? '.table.stage' : '#tables .empty').waitFor({ timeout: 10000 });
      eq(await page.locator('.table:not(.stage)').count(), n, `[틀린 모양] ${v.slice(0, 40)} → 카드 ${n}개`);
    }
    eq(await cards(page), [['T1', '', []], ['T2', '', []], ['', '', ['5', '견본나 대리']]], '[틀린 모양] 없는 칸은 비우고 글자만');
    eq(await page.locator('.table:not(.stage)').evaluateAll((els) => els.map((e) => [e.getAttribute('style'), getComputedStyle(e).borderTopColor])),
      [['--i:0', 'rgb(100, 116, 139)'], ['--i:1', 'rgb(100, 116, 139)'], ['--c:#abc;--i:2', rgb('#abc')]], '[색] #RGB 는 받고 그 밖의 값은 style 에 안 들어감');
    eq(await page.locator('.stage-name').textContent(), '강사·스크린', '[틀린 모양] 빈 stage 는 기본 이름');

    // 6. 읽기 실패: 첫 읽기 실패 안내 → 복구, 읽은 뒤 실패면 마지막 배정표 유지
    await put('{깨진 JSON');
    await page.reload();
    await follow(page, () => document.querySelector('#error').textContent.startsWith('배정표를 불러오지 못했어요'));
    ok(await page.locator('#loading').isHidden(), '[첫 읽기 실패] 안내(깨진 JSON)');
    await put(data);
    await follow(page, () => document.querySelectorAll('.table').length === 8 && !document.querySelector('#error').textContent);
    ok(true, '[복구] 다시 읽어 그리고 안내를 지움');
    const before = await cards(page);
    server.missing.add('open_lecture_tables');
    await follow(page, () => document.querySelector('#error').textContent.startsWith('연결이 불안정해요'));
    eq([await cards(page), await page.locator('#error').textContent()], [before, '연결이 불안정해요. 마지막으로 받은 배정표예요. 자동으로 다시 시도해요.'], '[실패] 마지막 배정표 유지·자동 재시도 안내');
    await oneScreen(page, '실패 안내가 뜬 상태');
    server.missing.delete('open_lecture_tables');
    await follow(page, () => !document.querySelector('#error').textContent);
    ok(true, '[복구] 안내 사라짐');

    // 7. 390px: 가로로 안 넘침 / 움직임 줄이기: 연출 없음
    const phone = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await phone.goto(`${server.url}/tables.html`);
    await phone.locator('.table').nth(7).waitFor({ timeout: 10000 });
    eq(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, '[390px] 가로 넘침 없음');
    eq(await brokenWords(phone), [], '[부서] 390px 에서 낱말 중간에서 안 끊김');
    eq(await phone.evaluate(() => [...document.querySelectorAll('.table, .deco i')].filter((e) => getComputedStyle(e).animationName !== 'none').length), 0, '[움직임 줄이기] 등장·색종이 연출 없음');
    eq(await page.evaluate(() => [getComputedStyle(document.querySelector('#deco')).pointerEvents, getComputedStyle(document.querySelector('#deco')).zIndex]), ['none', '0'], '[장식] 누르기를 안 막고 글자 뒤');

    // 8. 관리자 화면 링크: 비밀번호 화면에서는 숨김, 통과하면 보이고 누르면 tables.html
    const gate = await open();
    await gate.goto(`${server.url}/board.html`);
    await gate.locator('#code').waitFor({ timeout: 10000 });
    ok(await gate.locator('#tablesLink').isHidden(), '[링크] 비밀번호 화면에서는 숨김');
    const admin = await open();
    await rememberAdmin(admin);
    await admin.goto(`${server.url}/board.html`);
    await admin.locator('#tablesLink').waitFor({ state: 'visible', timeout: 10000 });
    await Promise.all([admin.waitForURL(/tables\.html/), admin.locator('#tablesLink').click()]);
    await admin.locator('.table').first().waitFor({ timeout: 10000 });
    ok(true, '[링크] 관리자 화면에서 눌러 강의 테이블 배정으로');


    // 9. 배치도: 탭·키보드·해시, 7개 = 3+4, 내용 = DB, 7개가 아닌 경우, 한 화면, esc
    const lay = (pg) => pg.locator('#layout .lt').evaluateAll((els) => els.map((e) => [e.querySelector('.no').textContent, e.querySelector('.dept').textContent,
      [...e.querySelectorAll('.desk')].map((d) => [...d.querySelectorAll('li')].map((li) => li.textContent)), e.getAttribute('style') || '']));
    const rows = (pg) => pg.evaluate(() => ['.row.r1', '.row.r2'].map((s) => document.querySelectorAll(`#layout ${s} .lt`).length));
    const layoutFits = (pg) => pg.evaluate(() => {
      const root = document.documentElement, bad = [];
      for (const lt of document.querySelectorAll('#layout .lt')) {
        const box = lt.getBoundingClientRect(), name = lt.querySelector('.no')?.textContent;
        if (box.left < -.5 || box.top < -.5 || box.right > innerWidth + .5 || box.bottom > innerHeight + .5) bad.push(`배치 칸이 화면 밖: ${name}`);
        for (const el of lt.querySelectorAll('.no, .dept, li')) {
          const r = el.getBoundingClientRect();
          if (r.left < box.left - .5 || r.right > box.right + .5 || r.top < box.top - .5 || r.bottom > box.bottom + .5) bad.push(`${name}: ${el.textContent}`);
        }
      }
      return { bad, w: root.scrollWidth - root.clientWidth, h: root.scrollHeight - root.clientHeight };
    });
    const layoutOne = async (pg, label) => {
      const l = await layoutFits(pg);
      eq([l.bad, l.w, l.h], [[], 0, 0], `[배치도 ${label}] 스크롤 없이 한 화면·잘림 없음`);
    };
    const showing = (pg) => pg.evaluate(() => [document.querySelector('#tabTeams').getAttribute('aria-selected'), document.querySelector('#tabLayout').getAttribute('aria-selected'),
      document.querySelector('#tables').getBoundingClientRect().width > 0 && !document.querySelector('#tables').hidden, !document.querySelector('#layout').hidden && document.querySelector('#layout').getBoundingClientRect().width > 0]);
    await put(data);

    // (a) 탭·키보드 전환
    const lp = await open({ viewport: { width: 1920, height: 1080 } });
    await lp.goto(`${server.url}/tables.html`);
    await lp.locator('.table').nth(7).waitFor({ timeout: 10000 });
    await settled(lp);
    eq(await showing(lp), ['true', 'false', true, false], '[배치도] 처음엔 팀 배정이 보임');
    await lp.locator('#tabLayout').click();
    eq(await showing(lp), ['false', 'true', false, true], '[배치도] 탭을 누르면 배치도만 보임');
    eq(await lp.evaluate(() => location.hash), '#layout', '[배치도] 해시가 #layout');
    await lp.locator('#tabTeams').click();
    eq(await showing(lp), ['true', 'false', true, false], '[배치도] 팀 배정 탭으로 되돌아옴');
    ok(!(await lp.evaluate(() => location.hash)).includes('layout'), '[배치도] 해시에서 layout 사라짐');
    await lp.keyboard.press('L');
    eq((await showing(lp)).slice(1).join(), 'true,false,true', '[키] L = 배치도');
    await lp.keyboard.press('T');
    eq((await showing(lp)).slice(0, 1).join(), 'true', '[키] T = 팀 배정');
    await lp.locator('#tabTeams').focus();
    await lp.keyboard.press('ArrowRight');
    eq((await showing(lp))[1], 'true', '[키] 탭에서 → = 배치도');
    await lp.keyboard.press('ArrowLeft');
    eq((await showing(lp))[0], 'true', '[키] 탭에서 ← = 팀 배정');

    // (b) 해시로 바로 열기
    const hp = await open({ viewport: { width: 1920, height: 1080 } });
    await hp.goto(`${server.url}/tables.html#layout`);
    await hp.locator('#layout .lt').nth(6).waitFor({ timeout: 10000 });
    eq(await showing(hp), ['false', 'true', false, true], '[배치도] #layout 으로 열면 바로 배치도');

    // (c) 7개 = 3+4, 내용 = DB
    eq(await rows(hp), [3, 4], '[배치도] 앞 3 + 뒤 4');
    await hp.waitForTimeout(3500);
    const L = await lay(hp);
    eq(L.map((x) => x.slice(0, 2)), data.tables.map((t) => [t.no, t.dept]), '[배치도] 번호·부서가 데이터 순서 그대로');
    eq(L.map((x) => x[2]), data.tables.map((t) => [t.members.slice(0, 2), t.members.slice(2)]), '[배치도] 책상 2개에 2명씩 이름·직급이 DB 그대로');
    eq(L.map((x) => COLORS.some((h) => x[3].includes(`--c:${h}`))), Array(7).fill(true), '[배치도] 색(--c)이 DB color');
    await layoutOne(hp, '7테이블 1920×1080');
    if (shots) await hp.screenshot({ path: join(shots, 'layout-1920.png') });
    await hp.setViewportSize({ width: 1280, height: 720 });
    await hp.waitForTimeout(300);
    await layoutOne(hp, '7테이블 1280×720');
    if (shots) await hp.screenshot({ path: join(shots, 'layout-1280.png') });
    await hp.setViewportSize({ width: 1920, height: 1080 });

    // (d) 7개가 아닌 경우
    for (const [n, want] of [[5, [3, 2]], [2, [2, 0]], [1, [1, 0]]]) {
      const d = sampleTables();
      d.tables = d.tables.slice(0, n);
      await put(d);
      await hp.reload();
      await hp.locator('#layout .lt').nth(n - 1).waitFor({ timeout: 10000 });
      eq([await rows(hp), (await lay(hp)).map((x) => x[0])], [want, d.tables.map((t) => t.no)], `[배치도] ${n}개 → ${want.join('+')}`);
      await layoutOne(hp, `${n}테이블`);
    }
    await put({ tables: [] });
    await hp.reload();
    await hp.locator('.empty').first().waitFor({ timeout: 10000 });
    eq(await hp.locator('#layout .lt').count(), 0, '[배치도] 테이블 없으면 칸 없음(안 깨짐)');

    // (f) 이상한 값은 esc
    const evil = sampleTables();
    evil.tables[0].members[0] = '<i>x</i> 견본 대리';
    evil.tables[1].dept = '<img src=x onerror="window.__y=1">';
    evil.tables[2].color = 'red;background:url(//example.invalid/x)';
    await put(evil);
    await hp.reload();
    await hp.locator('#layout .lt').nth(6).waitFor({ timeout: 10000 });
    eq(await hp.evaluate(() => [document.querySelectorAll('#layout i, #layout img').length, window.__y ?? null]), [0, null], '[배치도·HTML] 태그가 안 생김');
    const E = await lay(hp);
    eq([E[0][2][0][0], E[1][1], E[2][3].includes('example.invalid')], ['<i>x</i> 견본 대리', '<img src=x onerror="window.__y=1">', false], '[배치도·HTML] 글자 그대로·이상한 색은 style 에 안 들어감');
    await layoutOne(hp, '이상한 값');
    await put(data);

    for (const g of guards) g.assertClean();
    eq(errors, [], '[공통] 페이지 오류 없음·외부 요청 0건');
  } finally {
    await clear().catch(() => {});
    await browser.close();
    await server.close();
    await db.end();
  }
  return { ok: true, pass: c.pass };
}
