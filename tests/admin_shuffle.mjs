// 관리자 페이지(board.html) 자동 섞기 시험: 팀·방·탑승 차량 칸의 "○○ 자동 섞기 · 안 뽑은 사람만"(fill)·"○○ 전부 새로 섞기"(all) 단추와
// 아침 메뉴 초기화(admin_clear('menu') 한 번)를 본다.
//   1) 단추 여섯 개의 이름·자리가 같은 규칙(각 칸 아래 도구 줄 맨 앞, fill → all), 고르는 칸(아침 메뉴·점심·자유시간)·초기화 칸에는 없음
//   2) 세 항목 × 두 동작: 확인 한 번(취소하면 쓰기 요청 0건), admin_shuffle 호출 인자, 결과 안내, 그 항목만 바뀌고 다른 항목·명단은 그대로(DB 비교)
//   3) 마감 뒤(화면 시계 고정)에도 동작 + 탑승 차량의 "최종" 안내   4) 건너뛴 사람(성별 없음·운전자) 안내   5) 0명이면 안내만(호출 없음)
//   6) 진행 중 단추 잠금(느린 응답 + 5초 자동 새로 받기와 겹침)   7) 실패하면 "아무것도 바뀌지 않았어요"
//   8) 함수 없는 예전 DB(대리 서버가 admin_shuffle 에 404 PGRST202): 방은 예전 방식으로 대신, 팀·차량은 안내만
//   9) 아침 메뉴 초기화 = admin_clear('menu') 한 번, 예전 DB(그 항목 거절)에서는 예전 방식으로 대신   10) 390px·1280px·프로젝터 보기
//   11) 팀 뽑기 제외(config team_exclude) 표시  12) 명단 관리 수정 줄의 팀 칸(자동 뽑기 · 팀 뽑기 제외 · ○팀 직접 지정 → admin_set_team): 저장·제외로 팀 비움·자동으로 풂·섞기와 초기화 뒤에도 유지·오류 문구
// 사용: node run.mjs shuffle   (DB 올리기 → 시험 → DB 끄기). 운영 DB 에는 닿지 않음(helpers.mjs 의 guardNetwork).
// 견본 이름은 seed.mjs 의 지어낸 이름('견본○'), 관리자 비밀번호는 시험용 값.
import { ADMIN_CODE, connect } from './db.mjs';
import { configRows as settings, diff, fillWithCars as fill, filled, peopleRows as rows, roster } from './seed.mjs';
import { startServer } from './server.mjs';
import { dialogs, openTestBrowser, passCounter, rememberAdmin } from './helpers.mjs';

const BEFORE = '2026-11-24T10:00:00+09:00'; // 마감 전(화면 시계)
const AFTER = '2026-11-26T10:00:00+09:00';  // 마감 뒤(화면 시계)
const ITEM = {
  team: { label: '팀', card: 'teamCard', msg: '#teamMsg', cols: ['team', 'picked_at'], fill: '#teamFill', all: '#teamAuto' },
  room: { label: '방', card: 'roomCard', msg: '#roomMsg', cols: ['room'], fill: '#roomFill', all: '#roomAuto' },
  car: { label: '탑승 차량', card: 'carCard', msg: '#carMsg', cols: ['car', 'car_at'], fill: '#carFill', all: '#carAuto' },
};
const ALL_COLS = ['team', 'picked_at', 'room', 'menu', 'lunch', 'activity', 'car', 'car_at'];
const title = (what, mode) => (mode === 'all' ? `${ITEM[what].label} 전부 새로 섞기` : `${ITEM[what].label} 자동 섞기 · 안 뽑은 사람만`);
const OLD_DB = 'DB가 아직 새 버전이 아니에요. 진행자(개발 담당)에게 supabase.sql을 다시 적용해 달라고 해 주세요.';

export async function shuffleTests() {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const counter = passCounter();
  const { ok, eq } = counter;
  const errors = [];
  const writes = (from) => server.calls.slice(from).filter((c) => /^admin_|^pick/.test(c.fn)).map((c) => c.fn + (c.args.p_what ? `(${c.args.p_what}${c.args.p_mode ? ',' + c.args.p_mode : ''})` : '') + (c.status >= 400 ? `:${c.status}` : ''));
  const R = roster();
  const who = (id) => `${R[id - 1].name}(${R[id - 1].dept})`;

  async function openBoard({ clock = BEFORE, width = 1280, url = '' } = {}) {
    const page = await env.newPage();
    await page.setViewportSize({ width, height: 900 });
    page.on('pageerror', (e) => errors.push(e.message));
    if (clock) await page.clock.setFixedTime(new Date(clock));
    await rememberAdmin(page, null);
    const d = dialogs(page);
    await page.goto(`${server.url}/board.html${url}`);
    if (!/tv=1/.test(url)) await page.locator('#glanceBody tr').nth(28).waitFor({ timeout: 10000 });
    return { page, d };
  }
  const openCard = async (page, id) => { if (!(await page.locator(`#${id}`).evaluate((el) => el.open))) await page.locator(`#${id} > summary`).click(); };
  // 단추를 누르고 끝날 때까지(잠금이 풀릴 때까지) 기다림. 취소했으면 잠깐 더 기다려 요청이 안 나가는지 봄
  async function press(page, d, sel, accept) {
    const n = d.seen.length;
    d.plan(accept);
    await page.locator(sel).click();
    await page.waitForFunction(() => !document.querySelector('[data-shuffle]:disabled'), null, { timeout: 20000 });
    await page.waitForTimeout(accept ? 50 : 300);
    return d.seen.slice(n);
  }
  const text = async (page, sel) => (await page.locator(sel).innerText()).replace(/\s+/g, ' ').trim();

  try {
    // ── 1. 이름·자리: 세 칸이 같은 규칙 ──
    await fill(db);
    {
      const { page } = await openBoard();
      const lay = await page.evaluate(() => [...document.querySelectorAll('[data-shuffle]')].map((b) => {
        const row = b.parentElement;
        return { what: b.dataset.shuffle, mode: b.dataset.mode, id: b.id, text: b.textContent.trim(), card: row.parentElement.id, rowTools2: row.classList.contains('tools2'),
          index: [...row.children].indexOf(b), sm: b.classList.contains('sm'), type: b.type };
      }));
      eq(lay.length, 6, '[자리] 자동 섞기 단추는 모두 여섯 개(팀·방·탑승 차량 × 안 뽑은 사람만·전부 새로)');
      for (const [what, it] of Object.entries(ITEM)) {
        const two = lay.filter((x) => x.what === what);
        eq(two.map((x) => [x.mode, x.text, x.id, x.card, x.rowTools2, x.index, x.sm, x.type]),
          [['fill', title(what, 'fill'), it.fill.slice(1), it.card, true, 0, true, 'button'], ['all', title(what, 'all'), it.all.slice(1), it.card, true, 1, true, 'button']],
          `[자리·${it.label}] "${title(what, 'fill')}"·"${title(what, 'all')}"가 ${it.card} 칸 안 아래 도구 줄(.tools2) 맨 앞에 차례로`);
      }
      eq(await page.locator('#menuCard [data-shuffle], #lunchCard [data-shuffle], #actCard [data-shuffle], #resetCard [data-shuffle], summary [data-shuffle]').count(), 0, '[자리] 고르는 칸(아침 메뉴·점심·자유시간)·초기화 칸·제목 줄에는 자동 섞기 없음');
      ok((await page.locator('#resetCard .reset-zone > p:first-child').textContent()).replace(/\s+/g, ' ').includes('자동 섞기는 각 칸(팀·객실표·탑승 차량) 아래 도구 줄에 있어요'), '[자리] 초기화 칸 설명에 "자동 섞기는 각 칸에 있어요"');
      eq(await page.locator('#resetCard .reset-items button').allTextContents(), ['팀 초기화', '방 초기화', '아침 메뉴 초기화', '점심 초기화', '자유시간 초기화', '탑승 차량 초기화', '쏠라티 운전 초기화', '점수 초기화'], '[자리] 항목별 초기화 단추는 그대로(맨 끝에 점수 초기화가 더해짐)');
      await page.close();
    }

    // ── 2. 세 항목 × 두 동작(마감 전): 확인 한 번 · 취소하면 요청 0건 · 호출 인자 · 결과 안내 · 그 항목만 바뀜 ──
    const EXPECT = { // [지금 기록 있는 사람, fill 대상, all 대상]
      team: [12, 17, 29], room: [10, 19, 29], car: [5, 23, 28],
    };
    for (const what of Object.keys(ITEM)) {
      for (const mode of ['fill', 'all']) {
        const it = ITEM[what], [have, nFill, nAll] = EXPECT[what], n = mode === 'all' ? nAll : nFill;
        await fill(db);
        const snap = await rows(db), conf = await settings(db);
        const { page, d } = await openBoard();
        await openCard(page, it.card);
        const tag = `[${title(what, mode)}]`;
        // 취소
        const c0 = server.calls.length;
        let seen = await press(page, d, it[mode], false);
        eq(seen.map((x) => x.type), ['confirm'], `${tag} 확인은 confirm 한 번(글자 적기·백업 없음)`);
        const first = seen[0].msg.split('\n')[0];
        ok(mode === 'all' ? first === `${title(what, mode)}: 지금 ${have}명의 ${it.label} 기록${what === 'car' ? '' : `(발표용 뽑기 화면에서 ${what === 'room' ? '정한' : '뽑은'} ${it.label} 포함)`}을 지우고 전원(${n}명)을 새로 정해요. 되돌릴 수 없어요.`
          : first === `${title(what, mode)}: 안 뽑은 ${n}명을 자동으로 넣을까요?`, `${tag} 확인 첫 줄: ${first}`);
        ok(seen[0].msg.includes(`${it.label}만 바뀌고 다른 항목과 명단`) && !seen[0].msg.includes('마감('), `${tag} 확인에 "${it.label}만 바뀌고 다른 항목은 그대로"(마감 전이라 마감 줄 없음)`);
        if (what === 'car') ok(seen[0].msg.includes('운전자 1명은 차량이 정해져 있어 따로 정하지 않아요'), `${tag} 운전자 안내`);
        eq(writes(c0), [], `${tag}·취소 쓰기 요청 0건`);
        eq(diff(snap, await rows(db)), [], `${tag}·취소 DB 그대로`);
        // 확인
        const c1 = server.calls.length;
        seen = await press(page, d, it[mode], true);
        eq(seen.length, 1, `${tag}·확인 확인 상자 한 번만`);
        eq(writes(c1), [`admin_shuffle(${what},${mode})`], `${tag}·확인 쓰기 요청은 admin_shuffle 한 번`);
        const call = server.calls.slice(c1).find((c) => c.fn === 'admin_shuffle');
        eq([call.args.p_code === ADMIN_CODE, call.args.p_what, call.args.p_mode, call.status], [true, what, mode, 200], `${tag} 호출 인자`);
        const after = await rows(db);
        eq(diff(snap, after, it.cols), [], `${tag} 다른 항목(아침 메뉴·점심·자유시간 등)·명단은 그대로`);
        eq(await settings(db), conf, `${tag} 차량 목록·운전자 지정·일정표 그대로`);
        const guests = after.filter((r) => !(what === 'car' && Number(r.id) === 29));
        eq(guests.filter((r) => r[it.cols[0]] == null).length, 0, `${tag} 대상 전원이 정해짐`);
        if (what === 'car') eq(after.find((r) => Number(r.id) === 29).car, null, `${tag} 운전자는 손님 자리로 안 들어감`);
        if (mode === 'fill') eq(diff(snap.filter((r) => r[it.cols[0]] != null), after.filter((r) => snap.find((s) => s.id === r.id)[it.cols[0]] != null)), [], `${tag} 이미 정해진 ${have}명은 그대로`);
        const m = await text(page, it.msg);
        ok(m.startsWith(`${it.label}: ${mode === 'all' ? `${have}명의 기록을 지우고 ${n}명을 새로 정했어요` : `안 뽑은 ${n}명을 자동으로 넣었어요`}(`), `${tag} 결과 안내: ${m}`);
        if (what === 'car') ok(m.includes(`운전자라서 차량을 따로 안 정해요: ${who(29)}.`) && !m.includes('최종'), `${tag} 운전자 안내(이름·부서), 마감 전이라 "최종" 없음`);
        if (what === 'room') ok(m.includes('(남녀 따로·인원은 고르게·나머지는 무작위)') && !m.includes('⚠️'), `${tag} 규칙 안내(남녀 따로·인원 고르게·무작위), 경고 없음`);
        // 화면도 새로 받음
        const tile = { team: '팀', room: '방', car: '차량' }[what];
        await page.waitForFunction((t) => new RegExp(`${t} 29/29`).test(document.querySelector('#glanceSum').innerText.replace(/\s+/g, ' ')), tile, { timeout: 10000 }); // 차량은 손님 28 + 운전자 1
        ok(true, `${tag} 화면이 곧바로 새로 받아 "${tile} 29/29"`);
        await page.close();
      }
    }

    // ── 3. 마감 뒤(화면 시계를 마감 뒤로): 진행자는 그대로 쓸 수 있고, 탑승 차량은 결과가 최종이라는 안내 ──
    await fill(db);
    {
      const { page, d } = await openBoard({ clock: AFTER });
      await openCard(page, 'carCard');
      await openCard(page, 'teamCard');
      let seen = await press(page, d, '#teamAuto', false);
      ok(!seen[0].msg.includes('마감('), '[마감 뒤·팀] 팀은 마감과 상관없어 마감 줄 없음');
      seen = await press(page, d, '#carFill', false);
      ok(seen[0].msg.includes('⚠️ 마감(11/25(수) 15시)이 지나 참가자가 다시 뽑을 수 없어요. 여기서 새로 정해진 결과가 최종이에요(바꾸려면 진행자가 직접 옮겨야 해요).'), '[마감 뒤·차량 안 뽑은 사람만] 확인에 "결과가 최종" 안내');
      const c0 = server.calls.length;
      seen = await press(page, d, '#carAuto', true);
      ok(seen[0].msg.includes('여기서 새로 정해진 결과가 최종이에요'), '[마감 뒤·차량 전부 새로] 확인에 "결과가 최종" 안내');
      eq(writes(c0), ['admin_shuffle(car,all)'], '[마감 뒤·차량 전부 새로] 마감 뒤에도 호출됨');
      eq(filled(await rows(db), ['car']), 28, '[마감 뒤·차량 전부 새로] 손님 28명 모두 정해짐');
      ok((await text(page, '#carMsg')).includes('마감이 지나 참가자가 다시 뽑을 수 없으니 이 결과가 최종이에요. 바꾸려면 직접 옮기기를 켜서 고쳐 주세요.'), `[마감 뒤·차량] 결과 안내에도 "최종": ${await text(page, '#carMsg')}`);
      await page.close();
    }

    // ── 4. 건너뛴 사람: 성별 없는 사람(방) ──
    await fill(db, { noGender: true }); // id 29(견본고)는 성별 없음(차량 운전자이기도 함)
    {
      const { page, d } = await openBoard();
      await openCard(page, 'roomCard');
      const c0 = server.calls.length;
      let seen = await press(page, d, '#roomFill', true);
      ok(seen[0].msg.startsWith(`${title('room', 'fill')}: 안 뽑은 18명을 자동으로 넣을까요?`) && seen[0].msg.includes('성별이 없는 1명은 방을 정할 수 없어 빼고 정해요'), `[건너뜀·방] 확인에 대상 18명 + 성별 없는 1명 안내: ${seen[0].msg.split('\n').join(' / ')}`);
      eq(writes(c0), ['admin_shuffle(room,fill)'], '[건너뜀·방] admin_shuffle 한 번');
      const m = await text(page, '#roomMsg');
      ok(m.includes('안 뽑은 18명을 자동으로 넣었어요') && m.includes(`성별이 없어서 방을 못 정했어요: ${who(29)}.`), `[건너뜀·방] 결과에 누구인지(이름·부서)와 이유: ${m}`);
      eq((await rows(db)).find((r) => Number(r.id) === 29).room, null, '[건너뜀·방] 성별 없는 사람은 방 없음');
      // 0명: 남은 사람이 성별 없는 사람뿐 → 호출 없이 안내
      const c1 = server.calls.length;
      seen = await press(page, d, '#roomFill', true);
      eq(seen.length, 0, '[0명·방] 확인 상자 없이');
      eq(writes(c1), [], '[0명·방] 쓰기 요청 없음');
      ok((await text(page, '#roomMsg')).startsWith('넣을 사람이 없어요.') && (await text(page, '#roomMsg')).includes(`성별이 없어서 방을 못 정했어요: ${who(29)}`), `[0명·방] 안내: ${await text(page, '#roomMsg')}`);
      await page.close();
    }

    // ── 4-2. 방 전부 새로 섞기 확인: 성별이 없는데 방이 있는 사람은 방이 비워진다는 줄 ──
    await fill(db, { noGender: true });
    await db.query("update public.people set room = (select room from public.people where room is not null order by id limit 1) where id = 29");
    {
      const { page, d } = await openBoard();
      await openCard(page, 'roomCard');
      const c0 = server.calls.length;
      const seen = await press(page, d, '#roomAuto', false);
      ok(seen[0].msg.includes('성별이 없는 1명은 방을 정할 수 없어 빼고 정해요') && seen[0].msg.includes('그 중 지금 방이 있는 1명은 방이 비워져요.'), `[전부 새로·방] 성별 없는데 방 있는 1명은 방이 비워진다는 줄: ${seen[0].msg.split('\n').join(' / ')}`);
      eq(writes(c0), [], '[전부 새로·방] 취소하면 쓰기 요청 없음');
      // 방이 없는 성별 없는 사람이면 그 줄은 없음("안 뽑은 사람만"에서도 없음)
      await db.query('update public.people set room = null where id = 29');
      const seen2 = await press(page, d, '#roomAuto', false);
      ok(seen2[0].msg.includes('성별이 없는 1명은 방을 정할 수 없어') && !seen2[0].msg.includes('방이 비워져요'), '[전부 새로·방] 방이 없는 성별 없는 사람이면 "방이 비워져요" 줄 없음');
      await page.close();
    }

    // ── 4-3. 명단이 비어 있으면 "명단을 먼저 넣어 주세요"(다시 눌러 달라는 말 없음) ──
    await fill(db);
    {
      const { page, d } = await openBoard();
      await openCard(page, 'teamCard');
      await db.query('delete from public.people');
      const c0 = server.calls.length;
      const seen = await press(page, d, '#teamFill', true);
      eq(seen.length, 0, '[빈 명단·팀] 확인 상자 없이');
      const m = await text(page, '#teamMsg');
      ok(m.includes('명단을 먼저 넣어 주세요') && m.includes('명단이 비어 있어요') && !m.includes('다시 눌러 주세요'), `[빈 명단·팀] "다시 눌러" 대신 "명단을 먼저": ${m}`);
      eq(writes(c0), [], '[빈 명단·팀] 쓰기 요청 없음');
      await page.close();
    }

    // ── 5. 0명이면 호출 없이 안내(팀·차량) ──
    await fill(db);
    await db.query("update public.people set team = (array['red','blue','yellow','green'])[1 + id % 4], picked_at = now() where team is null");
    await db.query("update public.people set car = case when id % 2 = 0 then 'car1' else 'car2' end, car_at = now() where car is null and id <> 29");
    {
      const { page, d } = await openBoard();
      await openCard(page, 'teamCard');
      await openCard(page, 'carCard');
      const c0 = server.calls.length;
      let seen = await press(page, d, '#teamFill', true);
      eq(seen.length, 0, '[0명·팀] 확인 상자 없이');
      eq(await text(page, '#teamMsg'), '넣을 사람이 없어요. 모두 팀이 정해져 있어요.', '[0명·팀] 안내');
      seen = await press(page, d, '#carFill', true);
      eq(seen.length, 0, '[0명·차량] 확인 상자 없이');
      eq(await text(page, '#carMsg'), '넣을 사람이 없어요. 모두 차량이 정해져 있어요.', '[0명·차량] 안내(운전자는 세지 않음)');
      eq(writes(c0), [], '[0명] 쓰기 요청 없음');
      await page.close();
    }

    // ── 6. 진행 중에는 단추 여섯 개를 잠금(느린 응답 + 5초 자동 새로 받기와 겹침) ──
    await fill(db);
    {
      const { page, d } = await openBoard();
      for (const id of ['teamCard', 'roomCard', 'carCard']) await openCard(page, id);
      await page.route('**/rest/v1/rpc/admin_shuffle', async (route) => { await new Promise((r) => setTimeout(r, 6000)); return route.fallback(); });
      const c0 = server.calls.length;
      d.plan(true);
      await page.locator('#teamFill').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-shuffle]:disabled').length === 6, null, { timeout: 5000 });
      for (let i = 0; i < 300 && d.seen.length < 1; i++) await page.waitForTimeout(50); // 확인 상자를 지나 요청을 보낸 뒤(고정 대기 대신 기다림)
      await page.waitForTimeout(300);
      // 잠긴 동안 여러 번 눌러 봄(다른 항목 포함) — 막혀야 함
      await page.evaluate(() => { for (let i = 0; i < 5; i++) for (const b of document.querySelectorAll('[data-shuffle]')) b.click(); });
      const bs0 = server.calls.filter((c) => c.fn === 'board_state').length;
      await page.waitForTimeout(5200); // 그사이 5초 자동 새로 받기가 한 번 돎
      const disabled = await page.evaluate(() => document.querySelectorAll('[data-shuffle]:disabled').length);
      ok(server.calls.filter((c) => c.fn === 'board_state').length > bs0, '[잠금] 기다리는 동안 5초 자동 새로 받기가 돎');
      eq(disabled, 6, '[잠금] 자동 새로 받기가 돌아도 여섯 단추가 계속 잠김');
      await page.waitForFunction(() => !document.querySelector('[data-shuffle]:disabled'), null, { timeout: 15000 });
      eq(d.seen.length, 1, '[잠금] 확인 상자는 처음 한 번뿐');
      eq(writes(c0), ['admin_shuffle(team,fill)'], '[잠금] 여러 번 눌러도 요청은 한 번');
      ok((await text(page, '#teamMsg')).startsWith('팀: 안 뽑은 17명을 자동으로 넣었어요'), `[잠금] 끝나면 결과 안내: ${await text(page, '#teamMsg')}`);
      eq(filled(await rows(db), ['team']), 29, '[잠금] 끝나고 전원 팀');
      await page.unroute('**/rest/v1/rpc/admin_shuffle');
      await page.close();
    }

    // ── 7. 실패: 이유와 "아무것도 바뀌지 않았어요" → 다시 누르면 됨 ──
    await fill(db);
    {
      const snap = await rows(db);
      const { page, d } = await openBoard();
      await openCard(page, 'roomCard');
      await page.route('**/rest/v1/rpc/admin_shuffle', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: '시험용 실패', code: 'P0001', details: null, hint: null }) }));
      await press(page, d, '#roomAuto', true);
      const m = await text(page, '#roomMsg');
      eq(m, '방 전부 새로 섞기를 하지 못했어요. 아무것도 바뀌지 않았어요. 다시 눌러 주세요. (이유: 시험용 실패)', '[실패] 칸 안내에 이유와 "아무것도 바뀌지 않았어요"');
      ok(await page.locator('#roomMsg').evaluate((e) => e.classList.contains('err')), '[실패] 안내가 오류 색');
      ok((await text(page, '#error')).includes('아무것도 바뀌지 않았어요'), '[실패] 화면 위 오류 줄에도');
      eq(diff(snap, await rows(db)), [], '[실패] DB 그대로');
      ok(await page.locator('#roomAuto').isEnabled(), '[실패] 단추 잠금이 풀림');
      await page.unroute('**/rest/v1/rpc/admin_shuffle');
      await press(page, d, '#roomAuto', true);
      ok((await text(page, '#roomMsg')).startsWith('방: 10명의 기록을 지우고 29명을 새로 정했어요'), `[실패 뒤 다시] 됨: ${await text(page, '#roomMsg')}`);
      ok(!(await page.locator('#roomMsg').evaluate((e) => e.classList.contains('err'))), '[실패 뒤 다시] 오류 색 풀림');
      // 보낸 뒤 답을 못 받음(서버에서는 끝남 + 연결 끊김): "아무것도 바뀌지 않았어요"라고 하지 않고 화면을 새로 받아 보게 함
      await fill(db);
      await page.route('**/rest/v1/rpc/admin_shuffle', async (route) => {
        await fetch(`${server.url}/rest/v1/rpc/admin_shuffle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() }); // 로컬 대리 서버에서 실제로 처리
        return route.abort('failed');
      });
      await openCard(page, 'teamCard');
      await press(page, d, '#teamFill', true);
      const um = await text(page, '#teamMsg');
      ok(um.startsWith('팀 자동 섞기 · 안 뽑은 사람만의 결과를 확인하지 못했어요. 화면을 새로 받았으니 바뀌었는지 보고') && !um.includes('아무것도 바뀌지 않았어요'), `[답 못 받음] "결과를 확인하지 못했어요"(안 바뀌었다고 하지 않음): ${um}`);
      eq(filled(await rows(db), ['team']), 29, '[답 못 받음] 서버에서는 섞기가 끝남');
      await page.waitForFunction(() => /팀 29\/29/.test(document.querySelector('#glanceSum').innerText.replace(/\s+/g, ' ')), null, { timeout: 10000 });
      ok(true, '[답 못 받음] 화면을 새로 받아 "팀 29/29"');
      await page.unroute('**/rest/v1/rpc/admin_shuffle');
      await page.close();
    }

    // ── 8. 함수 없는 예전 DB(admin_shuffle → 404 PGRST202): 방은 예전 방식으로 대신, 팀·차량은 안내만 ──
    server.missing.add('admin_shuffle');
    try {
      for (const mode of ['all', 'fill']) {
        await fill(db);
        const snap = await rows(db);
        const { page, d } = await openBoard();
        await openCard(page, 'roomCard');
        const c0 = server.calls.length;
        await press(page, d, mode === 'all' ? '#roomAuto' : '#roomFill', true);
        eq(writes(c0), [`admin_shuffle(room,${mode}):404`, 'admin_assign(room)'], `[예전 DB·방 ${mode}] admin_shuffle 404 → 예전 방식(admin_assign) 한 번`);
        const after = await rows(db);
        eq(diff(snap, after, ['room']), [], `[예전 DB·방 ${mode}] 방만 바뀜`);
        const count = (keys) => keys.map((k) => after.filter((r) => r.room === k).length);
        const men = count(['m1', 'm2', 'm3', 'm4', 'm5']), women = count(['f1', 'f2']);
        ok(after.every((r) => r.room && r.room[0] === (r.gender === '남' ? 'm' : 'f')) && Math.max(...men) - Math.min(...men) <= 1 && Math.max(...women) - Math.min(...women) <= 1, `[예전 DB·방 ${mode}] 전원 남녀 따로·인원 차이 1 이내: 남 ${men} 여 ${women}`);
        if (mode === 'fill') eq(diff(snap.filter((r) => r.room), after.filter((r) => snap.find((s) => s.id === r.id).room)), [], '[예전 DB·방 fill] 이미 방이 있던 10명은 그대로');
        const m = await text(page, '#roomMsg');
        ok(m.startsWith('예전 방식으로 나눴어요') && m.includes(mode === 'all' ? '10명의 기록을 지우고 29명을 새로 정했어요' : '안 뽑은 19명을 자동으로 넣었어요'), `[예전 DB·방 ${mode}] "예전 방식으로 나눴어요" 표시: ${m}`);
        await page.close();
      }
      await fill(db);
      const snap = await rows(db);
      const { page, d } = await openBoard();
      for (const id of ['teamCard', 'carCard']) await openCard(page, id);
      for (const [what, sel] of [['team', '#teamFill'], ['team', '#teamAuto'], ['car', '#carFill'], ['car', '#carAuto']]) {
        const c0 = server.calls.length;
        await press(page, d, sel, true);
        eq(writes(c0), [`admin_shuffle(${what},${sel.endsWith('Fill') ? 'fill' : 'all'}):404`], `[예전 DB·${sel}] 404 뒤 다른 쓰기 없음`);
        const m = await text(page, ITEM[what].msg);
        ok(m.includes('하지 못했어요. 아무것도 바뀌지 않았어요') && m.includes(OLD_DB), `[예전 DB·${sel}] 알기 쉬운 안내: ${m}`);
      }
      eq(diff(snap, await rows(db)), [], '[예전 DB·팀·차량] DB 그대로');
      await page.close();
    } finally {
      server.missing.delete('admin_shuffle');
    }

    // ── 9. 아침 메뉴 초기화: admin_clear('menu') 한 번으로 메뉴만 비움 · 예전 DB(그 항목 거절)에서는 예전 방식으로 대신 ──
    for (const old of [false, true]) {
      await fill(db);
      const snap = await rows(db);
      const { page, d } = await openBoard();
      await openCard(page, 'resetCard');
      if (old) await page.route('**/rest/v1/rpc/admin_clear', (route) => (route.request().postDataJSON().p_what === 'menu'
        ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: '바꿀 수 없는 항목이에요.', code: 'P0001', details: null, hint: null }) })
        : route.fallback()));
      const c0 = server.calls.length;
      const n = d.seen.length;
      d.plan(true);
      await page.locator('#resetMenu').click();
      await page.waitForFunction(() => /마쳤어요|하지 못했어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 15000 });
      eq(d.seen.length - n, 1, `[아침 메뉴 초기화${old ? '·예전 DB' : ''}] 확인 한 번`);
      // 예전 DB 흉내는 브라우저에서 막았으므로 서버 기록에는 admin_clear(menu) 가 없음
      eq(writes(c0), old ? ['admin_assign(menu)'] : ['admin_clear(menu)'], old ? '[아침 메뉴 초기화·예전 DB] admin_clear(menu) 거절 → 예전 방식 admin_assign(menu) 한 번' : '[아침 메뉴 초기화] admin_clear(menu) 한 번(읽고 쓰는 두 단계 없음)');
      const after = await rows(db);
      eq(filled(after, ['menu']), 0, `[아침 메뉴 초기화${old ? '·예전 DB' : ''}] 아침 메뉴 모두 비움`);
      eq(diff(snap, after, ['menu']), [], `[아침 메뉴 초기화${old ? '·예전 DB' : ''}] 팀 등 다른 항목은 그대로`);
      ok((await text(page, '#resetMsg')).startsWith('아침 메뉴 초기화를 마쳤어요'), `[아침 메뉴 초기화${old ? '·예전 DB' : ''}] 끝 문구`);
      await page.close();
    }

    // ── 9-2. 초기화하면 그 항목의 섞기 결과 문구("자동으로 넣었어요…")를 지움(팀·탑승 차량·전체) ──
    for (const [btn, cleared] of [['#resetTeam', ['team']], ['#resetCar', ['car']], ['#resetEvery', ['team', 'car', 'room']]]) {
      await fill(db);
      const { page, d } = await openBoard();
      for (const id of ['teamCard', 'roomCard', 'carCard', 'resetCard']) await openCard(page, id);
      await press(page, d, '#teamFill', true);
      await press(page, d, '#carFill', true);
      await press(page, d, '#roomFill', true);
      for (const w of ['team', 'car', 'room']) ok((await text(page, ITEM[w].msg)).includes('자동으로 넣었어요'), `[초기화 문구·${btn}] 먼저 ${ITEM[w].label} 결과 문구가 있음`);
      d.plan(true);
      await page.locator(btn).click();
      await page.waitForFunction(() => /마쳤어요|하지 못했어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 20000 });
      await page.waitForFunction(() => !document.querySelector('#resetCard button:disabled'), null, { timeout: 15000 });
      for (const w of ['team', 'car', 'room']) {
        const m = await text(page, ITEM[w].msg), msgCls = await page.locator(ITEM[w].msg).evaluate((e) => e.classList.contains('err'));
        if (cleared.includes(w)) ok(m === '' && !msgCls, `[초기화 문구·${btn}] ${ITEM[w].label} 결과 문구 지워짐`);
        else ok(m.includes('자동으로 넣었어요'), `[초기화 문구·${btn}] 비우지 않은 ${ITEM[w].label}의 문구는 그대로`);
      }
      await page.close();
    }

    // ── 10. 390px·1280px·프로젝터 보기 ──
    await fill(db);
    {
      const { page } = await openBoard({ width: 390 });
      for (const id of ['teamCard', 'roomCard', 'carCard']) await openCard(page, id);
      await page.waitForTimeout(300);
      const g = await page.evaluate(() => ({
        btn: [...document.querySelectorAll('[data-shuffle]')].map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, h: Math.round(r.height * 10) / 10, l: r.left, r: r.right, over: b.scrollWidth > b.clientWidth + 1 }; }),
        doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
      }));
      ok(g.btn.every((b) => b.h >= 39.5), `[390px] 자동 섞기 단추 높이 40px 이상: ${g.btn.map((b) => `${b.id} ${b.h}`).join(', ')}`);
      ok(g.btn.every((b) => b.l >= 0 && b.r <= 390 && !b.over), `[390px] 단추가 화면 밖으로 안 나가고 글자가 단추 밖으로 안 넘침: ${g.btn.map((b) => `${b.id} ${Math.round(b.l)}~${Math.round(b.r)}`).join(', ')}`);
      ok(g.doc[0] <= g.doc[1], `[390px] 페이지가 가로로 안 넘침(${g.doc[0]} ≤ ${g.doc[1]})`);
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/shuffle_390.png`, fullPage: true }); // 눈으로 볼 때: SHOT_DIR=폴더
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.waitForTimeout(200);
      const wide = await page.evaluate(() => [...document.querySelectorAll('[data-shuffle]')].map((b) => Math.round(b.getBoundingClientRect().height)));
      ok(wide.every((h) => h === 36), `[1280px] 단추는 다른 작은 단추와 같은 36px: ${wide.join(',')}`);
      const sameRow = await page.evaluate(() => ['team', 'room', 'car'].every((w) => { const [a, b] = document.querySelectorAll(`[data-shuffle="${w}"]`); return Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 2; }));
      ok(sameRow, '[1280px] 각 칸의 두 단추가 한 줄에 나란히');
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/shuffle_1280.png`, fullPage: true });
      await page.close();
      const tv = await openBoard({ url: '?tv=1' });
      await tv.page.locator('#columns .col').first().waitFor({ timeout: 10000 });
      await tv.page.waitForTimeout(500);
      eq(await tv.page.locator('[data-shuffle]:visible, #teamMsg:visible').count(), 0, '[프로젝터 보기] 자동 섞기 단추·안내는 안 보임');
      if (process.env.SHOT_DIR) await tv.page.screenshot({ path: `${process.env.SHOT_DIR}/shuffle_tv.png`, fullPage: true });
      await tv.page.close();
    }

    // ── 11. 팀 뽑기 제외(config team_exclude): 한 줄 표시 · 남은 수에서 빠짐 · 자동 섞기가 안 정함 · 초기화 뒤에도 남음 ──
    {
      const OUT = [13, 20, 25]; // fill 이 팀을 넣는 id 1~12 밖의 지어낸 견본 3명(팀 없음)
      const outList = OUT.map((id) => R[id - 1].name).sort().join(' · '); // 화면은 명단 순서(부서·이름)라 이름만 가나다로 맞춰 비교
      const outLine = async (p) => { const [h, rest = ''] = (await text(p, '#teamExcluded')).split(': '); return `${h}: ${rest.split(' · ').sort().join(' · ')}`; };
      const setEx = (v) => (v == null ? db.query("delete from public.config where key = 'team_exclude'") : db.query("insert into public.config (key, value) values ('team_exclude', $1) on conflict (key) do update set value = excluded.value", [v]));
      await fill(db);
      await setEx(JSON.stringify(OUT));
      const snapConf = await settings(db);
      let { page, d } = await openBoard();
      await openCard(page, 'teamCard');
      eq(await outLine(page), `팀 뽑기에서 빠진 사람: ${outList}`, '[팀 제외] 팀 칸에 "팀 뽑기에서 빠진 사람: 이름 · 이름 · 이름" 한 줄');
      ok(await page.locator('#teamExcludeErr').isHidden(), '[팀 제외] 형식 오류 경고는 숨김');
      eq(await text(page, '#teamCount'), '12/26명 뽑음', '[팀 제외] 팀 칸 제목 줄: 빠진 3명을 뺀 26명 기준');
      eq(await text(page, '#waitingCount'), '14명', '[팀 제외] 팀을 아직 안 뽑은 사람 14명(제외 3명 안 셈)');
      ok((await text(page, '#waiting')).split(/\s+/).every((t) => !OUT.some((id) => t.includes(R[id - 1].name))), '[팀 제외] 대기 명단에 제외 3명 없음');
      ok((await text(page, '#stats')).includes('팀 남음 14명') && (await text(page, '#stats')).includes('전체 29명'), `[팀 제외] 맨 위 숫자: ${await text(page, '#stats')}`);
      const cellOf = (id) => page.locator('#glanceBody tr', { hasText: R[id - 1].name }).locator('td').nth(7);
      eq(await text(page, '#glanceBody tr:has-text("' + R[12].name + '") td:nth-child(8)'), '뽑기 제외', '[팀 제외] 한눈에 보기 표의 팀 칸은 "안 뽑음" 대신 "뽑기 제외"');
      eq(await cellOf(14).innerText(), '아직', '[팀 제외] 제외가 아닌 팀 없는 사람은 그대로 "아직"');
      ok(/팀\s*12\/26/.test(await text(page, '#glanceSum')), `[팀 제외] 한눈에 보기 팀 타일 12/26: ${await text(page, '#glanceSum')}`);
      // 자동 섞기: 안 뽑은 사람만
      let seen = await press(page, d, '#teamFill', true);
      const first = seen[0].msg.split('\n')[0];
      eq(first, '팀 자동 섞기 · 안 뽑은 사람만: 안 뽑은 14명을 자동으로 넣을까요?', '[팀 제외] 자동 섞기 확인: 대상 14명');
      ok(seen[0].msg.includes('팀 뽑기에서 빠진 사람 3명은 따로 정하지 않아요'), '[팀 제외] 확인 문구에 빠진 사람은 정하지 않는다는 줄');
      let rs = await rows(db);
      eq(rs.filter((p) => OUT.includes(Number(p.id)) && p.team).length, 0, '[팀 제외] 자동 섞기 뒤 제외 3명은 팀 없음');
      eq(rs.filter((p) => p.team).length, 26, '[팀 제외] 나머지 26명은 모두 팀이 있음');
      const cnt = ['red', 'blue', 'yellow', 'green'].map((t) => rs.filter((p) => p.team === t).length);
      ok(Math.max(...cnt) - Math.min(...cnt) <= 1, `[팀 제외] 팀 인원 차이 ≤1: ${cnt}`);
      ok(!(await text(page, ITEM.team.msg)).includes('못 정했어요'), `[팀 제외] 결과 줄에 제외 3명이 "못 정했어요"로 나오지 않음: ${await text(page, ITEM.team.msg)}`);
      eq(await text(page, '#teamCount'), '26/26명 뽑음', '[팀 제외] 다 뽑으면 26/26명');
      eq(await text(page, '#waiting'), '모두 팀을 뽑았어요!', '[팀 제외] 대기 명단이 비면 "모두 팀을 뽑았어요!"');
      ok(await page.locator('#teamWarn').isHidden(), '[팀 제외] 26명 7·7·6·6이면 인원 어긋남 경고 없음');
      eq(await outLine(page), `팀 뽑기에서 빠진 사람: ${outList}`, '[팀 제외] 섞은 뒤에도 한 줄 그대로');
      // 전부 새로 섞기: 전원(26명)
      seen = await press(page, d, '#teamAuto', true);
      ok(seen[0].msg.split('\n')[0].includes('전원(26명)을 새로 정해요'), `[팀 제외] 전부 새로 섞기 확인: ${seen[0].msg.split('\n')[0]}`);
      rs = await rows(db);
      eq([rs.filter((p) => p.team).length, rs.filter((p) => OUT.includes(Number(p.id)) && p.team).length], [26, 0], '[팀 제외] 전부 새로 섞어도 26명만 팀·제외 3명은 팀 없음');
      // 초기화(팀·전체): 팀은 비워도 제외 설정은 남아 한 줄이 그대로
      await openCard(page, 'resetCard');
      seen = await press(page, d, '#resetTeam', true);
      ok(seen[0].msg.includes('팀 뽑기에서 빠진 사람 설정도 그대로예요'), '[팀 제외] 팀 초기화 확인에 "빠진 사람 설정도 그대로" 안내');
      await page.waitForFunction(() => /마쳤어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 15000 });
      await page.waitForFunction(() => /^0\/26명/.test(document.querySelector('#teamCount').textContent), null, { timeout: 15000 });
      eq(await outLine(page), `팀 뽑기에서 빠진 사람: ${outList}`, '[팀 제외] 팀 초기화 뒤에도 빠진 사람 한 줄이 남음');
      eq(await text(page, '#waitingCount'), '26명', '[팀 제외] 초기화 뒤 대기 26명(29가 아님)');
      eq((await settings(db)).team_exclude, snapConf.team_exclude, '[팀 제외] 초기화가 team_exclude 설정을 안 건드림');
      seen = await press(page, d, '#resetEvery', true);
      ok(seen[0].msg.includes('팀 뽑기에서 빠진 사람 설정도 그대로예요'), '[팀 제외] 전체 초기화 확인에도 같은 안내');
      await page.waitForFunction(() => /마쳤어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 20000 });
      await page.waitForTimeout(300);
      eq(await outLine(page), `팀 뽑기에서 빠진 사람: ${outList}`, '[팀 제외] 전체 초기화 뒤에도 한 줄이 남음');
      eq((await settings(db)).team_exclude, snapConf.team_exclude, '[팀 제외] 전체 초기화도 team_exclude 설정을 안 건드림');
      await page.close();
      // 프로젝터 보기: 한 줄은 보이고 오류 경고(진행자용)는 안 보임
      const tv = await openBoard({ url: '?tv=1' });
      await tv.page.locator('#columns .col').first().waitFor({ timeout: 10000 });
      eq(await outLine(tv.page), `팀 뽑기에서 빠진 사람: ${outList}`, '[팀 제외·프로젝터 보기] 한 줄이 보임');
      await tv.page.close();
      // 설정 형식이 틀리면 아무도 안 빠지고 경고
      await setEx('abc');
      ({ page, d } = await openBoard());
      await openCard(page, 'teamCard');
      ok(await page.locator('#teamExcludeErr').isVisible() && (await text(page, '#teamExcludeErr')).includes('팀 제외 설정 형식이 틀려 아무도 빠지지 않았어요'), '[팀 제외] 형식이 틀리면 경고 한 줄');
      ok(await page.locator('#teamExcluded').isHidden(), '[팀 제외] 형식이 틀리면 빠진 사람 줄은 숨김');
      eq(await text(page, '#waitingCount'), '29명', '[팀 제외] 형식이 틀리면 전원이 대기');
      await page.close();
      // 설정이 없으면(되돌리기) 줄도 경고도 없음
      await setEx(null);
      ({ page, d } = await openBoard());
      await openCard(page, 'teamCard');
      ok(await page.locator('#teamExcluded').isHidden() && await page.locator('#teamExcludeErr').isHidden(), '[팀 제외] 설정을 지우면 줄·경고 모두 없음');
      await page.close();
      // 팀이 이미 있는 제외 대상(id 3): 전부 새로 섞기 확인 안내 · 이름 시트의 다시 뽑기 문구 · 비운 뒤 '팀 대신 정하기' 없음
      await fill(db);
      await setEx(JSON.stringify([3, 13]));
      ({ page, d } = await openBoard());
      await openCard(page, 'teamCard');
      let seen2 = await press(page, d, '#teamAuto', false);
      ok(seen2[0].msg.includes('빠진 사람 1명의 예전 팀은 비워져요'), `[팀 제외·팀 있음] 전부 새로 섞기 확인에 "예전 팀은 비워져요": ${seen2[0].msg.split('\n').join(' / ')}`);
      seen2 = await press(page, d, '#teamFill', false);
      ok(!seen2[0].msg.includes('예전 팀은 비워져요'), '[팀 제외·팀 있음] 안 뽑은 사람만 섞기에는 그 줄 없음');
      await page.locator('#columns [data-who="3"]').click();
      ok((await text(page, '#sheet')).includes('팀 비우기') && !(await text(page, '#sheet')).includes('다시 뽑기'), `[팀 제외·팀 있음] 시트 단추는 "팀 비우기": ${await text(page, '#sheet')}`);
      d.plan(true);
      const n0 = d.seen.length;
      await page.locator('#sheet [data-sa="reset"]').click();
      await page.waitForFunction(() => document.querySelectorAll('#peopleBody [data-proxy="3"]').length === 0 && !document.querySelector('#columns [data-who="3"]'), null, { timeout: 15000 });
      const cm = d.seen.slice(n0)[0].msg;
      ok(cm.includes('비울까요?') && cm.includes('팀 뽑기에서 빠진 사람이라 다시 뽑지 않아요') && !cm.includes('다시 정해요'), `[팀 제외·팀 있음] 비우기 확인 문구: ${cm}`);
      eq((await rows(db)).find((p) => Number(p.id) === 3).team, null, '[팀 제외·팀 있음] 비우면 그 사람 팀이 DB 에서 비워짐');
      eq(await page.locator('#peopleBody [data-proxy="3"]').count(), 0, '[팀 제외·팀 있음] 비운 뒤 명단 표에 "팀 대신 정하기" 없음');
      eq(await page.locator('#peopleBody [data-proxy]').count() > 0, true, '[팀 제외·팀 있음] 제외가 아닌 팀 없는 사람에게는 "팀 대신 정하기"가 그대로');
      await setEx(null);
      await page.close();
    }

    // ── 12. 명단 관리 수정 줄의 팀 칸: 자동 뽑기(기본) · 팀 뽑기 제외 · ○팀 직접 지정(admin_set_team) ──
    {
      const OUT = [13, 20, 25]; // 11 과 같은 지어낸 견본 3명(config team_exclude)
      const ID = 14;            // 팀 없는 자동 뽑기 대상(fill 이 팀을 넣는 1~12 밖)
      const cfg = async (k) => (await db.query('select value from public.config where key = $1', [k])).rows[0]?.value ?? null;
      const team = async (id) => (await rows(db)).find((p) => Number(p.id) === id).team;
      const setCfg = (k, v) => (v == null ? db.query('delete from public.config where key = $1', [k]) : db.query('insert into public.config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [k, v]));
      const sel = (p) => p.locator('#peopleBody tr.editing select[name="team"]');
      const openEdit = async (p, id) => {
        await openCard(p, 'admin');
        await p.locator(`#peopleBody [data-edit="${id}"]`).click();
        await p.locator('#peopleBody tr.editing select[name="team"]').waitFor();
      };
      // 저장을 누르고 수정 줄이 닫히거나(성공) 위쪽에 오류가 뜰 때(실패)까지 기다림
      const save = async (p) => {
        await p.locator('#peopleBody tr.editing [data-save]').click();
        await p.waitForFunction(() => !document.querySelector('#peopleBody tr.editing') || document.querySelector('#error').textContent, null, { timeout: 15000 });
        await p.waitForTimeout(200);
      };
      const teamCell = (p, id) => p.locator(`#peopleBody tr:has([data-edit="${id}"]) td`).nth(4);

      await fill(db);
      await setCfg('team_exclude', JSON.stringify(OUT));
      let { page, d } = await openBoard();
      await openCard(page, 'teamCard');
      // 선택지·처음 값: 자동 뽑기 / 팀 뽑기 제외 / 네 팀 직접 지정, 제외 3명은 "팀 뽑기 제외", 나머지는 "자동 뽑기"
      await openEdit(page, ID);
      eq(await sel(page).locator('option').allTextContents(), ['자동 뽑기', '팀 뽑기 제외', '빨강팀 직접 지정', '파랑팀 직접 지정', '노랑팀 직접 지정', '초록팀 직접 지정'], '[팀 칸] 수정 줄의 팀 선택: 자동 뽑기 · 팀 뽑기 제외 · 네 팀 직접 지정(드롭다운)');
      eq(await sel(page).inputValue(), 'auto', '[팀 칸] 기본은 자동 뽑기');
      await page.locator('#peopleBody tr.editing [data-cancel]').click();
      for (const id of OUT) {
        await openEdit(page, id);
        eq(await sel(page).inputValue(), 'exclude', `[팀 칸] 제외 대상 ${R[id - 1].name} 은 "팀 뽑기 제외"로 선택돼 있음`);
        await page.locator('#peopleBody tr.editing [data-cancel]').click();
      }
      await openEdit(page, 3); // 자동으로 뽑혀 팀이 있는 사람은 자동 뽑기 그대로
      eq(await sel(page).inputValue(), 'auto', '[팀 칸] 자동으로 뽑힌 사람(팀 있음)도 자동 뽑기');
      // 팀 칸만 바꾼 저장은 취소(Esc)해도 아무것도 안 보냄
      await page.locator('#peopleBody tr.editing [data-cancel]').click();

      // 직접 지정 저장 → 팀 칸·열·DB 에 반영, 직접 배지
      let c0 = server.calls.length;
      await openEdit(page, ID);
      await sel(page).selectOption('fixed:green');
      await save(page);
      eq(writes(c0), ['admin_update', 'admin_set_team'], '[직접 지정] 저장 단추 한 번에 admin_update 와 admin_set_team 이 함께 저장됨');
      eq(server.calls.slice(c0).find((c) => c.fn === 'admin_set_team').args, { p_code: ADMIN_CODE, p_id: ID, p_mode: 'fixed', p_team: 'green' }, '[직접 지정] admin_set_team 인자');
      eq([await team(ID), await cfg('team_fixed')], ['green', JSON.stringify({ [ID]: 'green' }).replace(/:/, ': ')], '[직접 지정] DB: 팀 green · config team_fixed');
      eq(await text(page, `#peopleBody tr:has([data-edit="${ID}"]) td:nth-child(5)`), '초록직접', '[직접 지정] 명단 표 팀 칸: 초록 + "직접" 배지');
      eq(await page.locator(`#peopleBody [data-reset="${ID}"]`).count(), 0, '[직접 지정] 직접 지정한 사람에게는 "다시 뽑기" 단추 없음(DB 가 안 지움)');
      ok((await text(page, '#columns .col:nth-child(4)')).includes(R[ID - 1].name) && (await text(page, '#columns .col:nth-child(4)')).includes('직접'), '[직접 지정] 초록 팀 열에 이름과 "직접" 배지');
      eq(await text(page, '#teamCount'), '13/26명 뽑음', '[직접 지정] 팀 칸 제목 줄 13/26명 뽑음');
      eq(await text(page, `#glanceBody tr:has-text("${R[ID - 1].name}") td:nth-child(8)`), '초록직접', '[직접 지정] 한눈에 보기 팀 칸에도 배지');
      await openEdit(page, ID);
      eq(await sel(page).inputValue(), 'fixed:green', '[직접 지정] 다시 열면 "초록팀 직접 지정"이 선택돼 있음');
      await page.locator('#peopleBody tr.editing [data-cancel]').click();

      // 섞기·초기화 뒤에도 그 팀 유지
      await openCard(page, 'teamCard');
      let seen = await press(page, d, '#teamAuto', true);
      ok(seen[0].msg.includes('팀을 직접 지정한 1명은 지금 팀 그대로예요') && seen[0].msg.includes('전원(25명)'), `[직접 지정·전부 새로 섞기] 확인 문구: ${seen[0].msg.split('\n').join(' / ')}`);
      eq(await team(ID), 'green', '[직접 지정] 전부 새로 섞기 뒤에도 초록 팀 유지');
      eq((await rows(db)).filter((p) => p.team).length, 26, '[직접 지정] 전부 새로 섞기: 직접 지정 1명 + 새로 섞인 25명 = 26명');
      await openCard(page, 'resetCard');
      seen = await press(page, d, '#resetTeam', true);
      ok(seen[0].msg.includes('팀을 직접 지정한 사람의 팀은 그대로 남아요') && /팀 25명/.test(seen[0].msg), `[직접 지정·팀 초기화] 확인에 직접 지정은 그대로 + 지울 25명: ${seen[0].msg.split('\n')[0]}`);
      await page.waitForFunction(() => /마쳤어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 15000 });
      eq([await team(ID), (await rows(db)).filter((p) => p.team).length], ['green', 1], '[직접 지정] 팀 초기화 뒤에도 초록 팀 유지(나머지는 비워짐)');
      seen = await press(page, d, '#resetEvery', true);
      ok(seen[0].msg.includes('팀을 직접 지정한 사람의 팀은 그대로 남아요'), '[직접 지정·전체 초기화] 확인에도 같은 안내');
      await page.waitForFunction(() => /마쳤어요/.test(document.querySelector('#resetMsg').textContent), null, { timeout: 20000 });
      eq([await team(ID), await cfg('team_fixed'), await cfg('team_exclude')], ['green', JSON.stringify({ [ID]: 'green' }).replace(/:/, ': '), JSON.stringify(OUT)], '[직접 지정] 전체 초기화 뒤에도 초록 팀·직접 지정·제외 설정 유지');

      // 직접 지정 → 제외: 확인 한 번 + 팀 비움(화면이 새로 받아 보임)
      c0 = server.calls.length;
      await openEdit(page, ID);
      await sel(page).selectOption('exclude');
      d.plan(false);
      let n0 = d.seen.length;
      await page.locator('#peopleBody tr.editing [data-save]').click();
      await page.waitForTimeout(300);
      ok(d.seen.slice(n0)[0].msg.includes('초록팀이 비워져요'), `[제외로 바꿈] 확인 한 줄: ${d.seen.slice(n0)[0].msg.split('\n')[0]}`);
      eq([writes(c0), await team(ID), await page.locator('#peopleBody tr.editing').count()], [[], 'green', 1], '[제외로 바꿈] 취소하면 요청 0건·팀 그대로·수정 줄 그대로');
      d.plan(true);
      await save(page);
      eq(writes(c0), ['admin_update', 'admin_set_team'], '[제외로 바꿈] 확인하면 저장');
      eq([await team(ID), await cfg('team_fixed'), JSON.parse(await cfg('team_exclude'))], [null, '{}', [...OUT, ID].sort((a, b) => a - b)], '[제외로 바꿈] DB: 팀 비움 · 직접 지정 풀림 · 제외에 들어감');
      eq(await text(page, `#peopleBody tr:has([data-edit="${ID}"]) td:nth-child(5)`), '뽑기 제외', '[제외로 바꿈] 명단 표 팀 칸 "뽑기 제외"');
      ok((await text(page, '#teamExcluded')).includes(R[ID - 1].name), '[제외로 바꿈] 팀 칸의 "빠진 사람" 줄에 들어감');
      eq(await page.locator('#columns .col').locator(`text=${R[ID - 1].name}`).count(), 0, '[제외로 바꿈] 팀 열에서 사라짐');
      await openEdit(page, ID);
      eq(await sel(page).inputValue(), 'exclude', '[제외로 바꿈] 다시 열면 "팀 뽑기 제외"');

      // 제외 → 자동: 확인 없이 풀림, 안 뽑은 사람 대기에 나타남
      c0 = server.calls.length;
      n0 = d.seen.length;
      await sel(page).selectOption('auto');
      await save(page);
      eq([d.seen.length - n0, writes(c0)], [0, ['admin_update', 'admin_set_team']], '[자동으로] 팀이 없는 제외 → 자동은 확인 없이 저장');
      eq([await team(ID), JSON.parse(await cfg('team_exclude'))], [null, OUT], '[자동으로] DB: 제외에서 빠짐');
      ok((await text(page, '#waiting')).includes(R[ID - 1].name), '[자동으로] 팀 아직 안 뽑은 사람에 다시 나타남');

      // 직접 지정 → 자동: 팀이 비워짐(확인), 제외 대상 → 직접 지정: 제외에서 빠지고 그 팀
      await openEdit(page, ID);
      await sel(page).selectOption('fixed:red');
      await save(page);
      eq(await team(ID), 'red', '[직접 지정] 다시 빨강으로 지정');
      await openEdit(page, ID);
      await sel(page).selectOption('auto');
      d.plan(true);
      n0 = d.seen.length;
      await save(page);
      ok(d.seen.slice(n0)[0].msg.includes('자동 뽑기 저장') && d.seen.slice(n0)[0].msg.includes('빨강팀이 비워져요'), '[자동으로] 직접 지정을 풀면 팀이 비워진다는 확인');
      eq([await team(ID), await cfg('team_fixed')], [null, '{}'], '[자동으로] DB: 직접 지정 풀림 · 팀 비워져 다시 뽑게 됨');
      await openEdit(page, OUT[0]);
      await sel(page).selectOption('fixed:blue');
      await save(page);
      eq([await team(OUT[0]), JSON.parse(await cfg('team_exclude'))], ['blue', OUT.slice(1)], '[제외 → 직접 지정] 제외에서 빠지고 파랑 팀으로');

      // 오류: 설정 형식이 틀리면 DB 문구 그대로, 예전 DB(함수 없음)는 안내 문구, 다른 칸은 먼저 저장됨
      await setCfg('team_fixed', 'abc');
      await openEdit(page, ID);
      await sel(page).selectOption('fixed:yellow');
      await page.locator('#peopleBody tr.editing input[name="title"]').fill('시험직급');
      await save(page);
      eq(await text(page, '#error'), '이름·부서 등은 저장됐지만 팀 설정은 저장하지 못했어요. (이유: 팀 설정(team_exclude·team_fixed)의 형식이 틀려요. 먼저 SQL Editor 에서 고쳐 주세요.)', '[오류·형식] 형식이 틀리면 DB 문구를 이유로 보여 줌');
      eq([(await db.query('select title from public.people where id = $1', [ID])).rows[0].title, await team(ID), await page.locator('#peopleBody tr.editing').count()], ['시험직급', null, 0], '[오류·형식] 직급은 저장·팀은 그대로·수정 줄은 닫힘');
      await page.waitForFunction(() => !document.querySelector('#teamFixedErr').hidden, null, { timeout: 10000 });
      ok(await page.locator('#teamFixedErr').isVisible() && (await text(page, '#teamFixedErr')).includes('팀 직접 지정 설정 형식이 틀려'), '[오류·형식] 팀 칸에 직접 지정 설정 오류 경고(team_fixed_error)');
      await setCfg('team_fixed', null);
      server.missing.add('admin_set_team');
      await page.reload();
      await page.locator('#glanceBody tr').nth(28).waitFor({ timeout: 10000 });
      await openEdit(page, ID);
      await sel(page).selectOption('fixed:yellow');
      await save(page);
      eq(await text(page, '#error'), `이름·부서 등은 저장됐지만 팀 설정은 저장하지 못했어요. ${OLD_DB}`, '[오류·예전 DB] 함수가 없으면(PGRST202) DB 새 버전 안내');
      eq(await team(ID), null, '[오류·예전 DB] 팀은 안 바뀜');
      // 예전 DB 에서도 팀 칸을 안 건드린 저장은 그대로 됨
      await openEdit(page, ID);
      await page.locator('#peopleBody tr.editing input[name="title"]').fill('사원');
      c0 = server.calls.length;
      await save(page);
      eq(writes(c0), ['admin_update'], '[예전 DB] 팀 칸을 안 바꾼 저장은 admin_update 만(admin_set_team 안 부름)');
      server.missing.delete('admin_set_team');
      await page.close();
      await setCfg('team_exclude', null);
      await setCfg('team_fixed', null);
    }

    eq(errors, [], '페이지 오류 없음');
    env.guard.assertClean();
    console.log(`  운영 주소로 나간 요청 0건(로컬로 돌린 supabase 요청 ${env.guard.proxied.length}건)`);
    return { ok: true, pass: counter.pass };
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
}
