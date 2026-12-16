// 초성 게임 화면(chosung.html + chosung.js + chosung.css) 시험. 비밀번호 없이 열리고, 문제 목록은 공개 함수 open_chosung_list 로 읽기만 한다.
// 사용: node run.mjs chosung [시나리오 번호 ...]   (DB 올리기 → 시나리오 → DB 끄기). 운영 DB 에는 닿지 않음(모든 브라우저 context 에 guardNetwork).
// 시험 문제는 지어낸 것만(김밥/음식, 떡볶이/분식 …). 시나리오마다 chosung_quiz 를 비우고 다시 채워 서로 독립이다.
// 처음 열면 카테고리 고르기 화면이고 문제 순서는 고를 때마다 섞이므로, 순서가 필요한 시나리오는 난수를 0.999999 로 고정해(Fisher–Yates 가 원래 순서를 그대로 둠) 돌리고, 섞기 시험(10)만 실제 난수를 쓴다.
// 시나리오: 1 초성 변환(Node 단위) / 2 진행(초성만→힌트→정답이 초성 자리에서 채워짐+폭죽→넘기면 가려짐·키보드·번호·끝 막힘·힌트 없는 문제) / 3 문제 없음 / 4 화면 크기(가로 넘침 없음) / 5 움직임 줄이기(바로 바뀜) / 6 읽기 실패·다른 화면 링크 없음 /
//   7 채우는 연출(차례·색·넘기면 취소·힌트가 안 끊음·정답 전엔 DOM 에 정답 없음) / 8 채우는 동안 자리·크기 안 변함(3 화면 크기) /
//   9 카테고리 고르기(처음 나온 순서·문제 수·그 카테고리만·돌아가기·채우는 중 돌아가기·이름은 글자로만) / 10 섞기(실제 난수: 매번 그 카테고리의 순열·여러 순서) /
//   11 카테고리 8개·긴 이름 고르기 화면 레이아웃 / 12 실제 크기(카테고리 4개×10문제·8음절·공백 든 정답)에서 넘침 없음
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_CODE, ROOT, connect } from './db.mjs';
import { startServer } from './server.mjs';
import { guardedContext, openTestBrowser, passCounter, sleep, tid } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLE = [['김밥', '음식'], ['떡볶이', '분식'], ['오징어게임', '']]; // 셋째는 힌트가 빈 문제. 카테고리는 따로 안 주면 모두 CAT
const CAT = '음식';
const LONG = '가나다라마바사아자차카타파하'.repeat(3).slice(0, 30); // 정답 30자
const SPACED = '가 나 다 라 마 바 사 아 자 차 카 타 파 하 거'; // 공백이 든 29자
const GOLD = 'rgb(251, 191, 36)', WHITE = 'rgb(248, 250, 252)'; // --gold, --text

export async function chosungTests(only = []) {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const guards = [env.guard];
  const ctxs = [];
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
  // [정답, 힌트, 카테고리(생략하면 CAT)] 를 차례로 넣음. 문제 id 는 1부터 넣은 순서
  async function seedQuiz(list) {
    await db.query('truncate public.chosung_quiz restart identity');
    let n = 0;
    for (const [answer, hint, category = CAT] of list) await db.query('insert into public.chosung_quiz (answer, hint, category, sort_no) values ($1,$2,$3,$4)', [answer, hint, category, ++n]);
  }
  async function newCtx({ random = false, ...opts } = {}) {
    const { ctx, guard } = await guardedContext(env.browser, server.url, opts);
    if (!random) await ctx.addInitScript(() => { Math.random = () => 0.999999; }); // 섞어도 원래 순서 그대로
    guards.push(guard);
    ctxs.push(ctx);
    return ctx;
  }
  const watch = (page) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => consoles.push(m.text())); };
  // 카테고리 고르기 화면에서 이름이 name 인 단추를 눌러 문제 화면으로
  async function enter(page, name = CAT) {
    await page.locator('#csCats').waitFor({ state: 'visible', timeout: 10000 });
    await tid(page, 'chosung-cat-btn').filter({ has: page.locator('.cs-cat-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).click();
    await page.locator('#csCard').waitFor({ state: 'visible', timeout: 10000 });
  }
  async function open(ctx, wait = '#csCard', cat = CAT) { // wait 가 '#csCard' 면 카테고리까지 골라서 문제 화면으로
    const page = await ctx.newPage();
    watch(page);
    await page.goto(`${server.url}/chosung.html`);
    if (wait === '#csCard') await enter(page, cat); else await page.locator(wait).waitFor({ state: 'visible', timeout: 10000 });
    return page;
  }
  const reopen = async (page, cat = CAT) => { await page.reload(); await enter(page, cat); };
  const closeAll = async () => { for (const c of ctxs.splice(0)) await c.close().catch(() => {}); };
  const txt = (page, id) => tid(page, `chosung-${id}`).innerText();
  const st = (page) => page.evaluate(() => window.__chosung.state());
  // 위아래로 움직이면 안 되는 것들의 자리·크기(소수 첫째 자리까지)
  const layout = (page) => page.evaluate(() => {
    const R = (t) => { const b = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 10) / 10); };
    const ini = document.querySelector('[data-testid="chosung-initials"]');
    return { count: R('chosung-count'), ini: R('chosung-initials'), fs: getComputedStyle(ini).fontSize, hint: R('chosung-hint'), card: R('chosung-card'), btns: ['chosung-hint-btn', 'chosung-answer-btn', 'chosung-prev', 'chosung-next'].map(R), over: ini.scrollWidth > ini.clientWidth || document.documentElement.scrollWidth > innerWidth };
  });
  const deco = (page) => page.evaluate(() => [document.getElementById('csCard').classList.contains('cs-win'), document.querySelectorAll('.cs-party > i').length > 0]); // [정답 도장, 풍선·색종이]
  const fxOn = (page) => tid(page, 'chosung-fireworks').getAttribute('data-active').then((v) => v === '1');

  const scenarios = {};

  // ── 1. 초성 변환(Node 단위) ──
  scenarios[1] = async () => {
    const sandbox = { window: {} };
    vm.runInNewContext(readFileSync(join(ROOT, 'chosung.js'), 'utf8'), sandbox); // document 가 없으면 화면 코드는 건너뜀
    const t = sandbox.window.Chosung.toChosung;
    const cases = [['김밥', 'ㄱㅂ'], ['떡 볶이', 'ㄸ ㅂㅇ'], ['까치', 'ㄲㅊ'], ['ABC 123', 'ABC 123'], ['맛있다!', 'ㅁㅇㄷ!'], ['닭', 'ㄷ'], ['', ''], ['뿌리쌈짜장', 'ㅃㄹㅆㅉㅈ'], ['힣가', 'ㅎㄱ'], ['ㄱㅏ', 'ㄱㅏ']];
    for (const [a, b] of cases) eq(t(a), b, `[초성] ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    eq(t('기밥'), 'ㄱㅂ', '[초성] 풀어쓴 자모(NFD)도 NFC 로 정리한 뒤 변환');
    eq([t(null), t(undefined)], ['', ''], '[초성] null·undefined 는 빈 문자열');
    // 섞기(Fisher–Yates) 단위 시험: 치우침·가장자리·원본 불변
    const vctx = vm.createContext({ window: {} });
    vm.runInContext(readFileSync(join(ROOT, 'chosung.js'), 'utf8'), vctx);
    const shuffle = (a) => JSON.parse(JSON.stringify(vctx.window.Chosung.shuffle(a))); // vm 안 배열을 이쪽 배열로
    const tally = {};
    for (let i = 0; i < 6000; i++) { const k = shuffle([1, 2, 3]).join(''); tally[k] = (tally[k] || 0) + 1; }
    eq(Object.keys(tally).sort(), ['123', '132', '213', '231', '312', '321'], '[섞기] 3개를 6000번 섞으면 6가지 순열이 다 나옴');
    ok(Object.values(tally).every((n) => n > 800 && n < 1200), `[섞기] 6가지 순열이 대략 고르게(각 800~1200): ${JSON.stringify(tally)}`);
    const pos = [0, 0, 0]; // 첫 자리에 원소 1 이 오는 비율도 1/3 쯤
    for (const k of Object.keys(tally)) if (k[0] === '1') pos[0] += tally[k];
    ok(pos[0] > 1800 && pos[0] < 2200, `[섞기] 첫 자리가 편향 없음(${pos[0]} / 6000)`);
    eq([shuffle([]), shuffle([7])], [[], [7]], '[섞기] 빈 배열·한 개짜리 배열도 그대로 처리');
    const src = [5, 6, 7, 8, 9], frozen = Object.freeze(src.slice());
    const out = vctx.window.Chosung.shuffle(frozen);
    eq([Array.from(out).sort(), Array.from(frozen), out === frozen], [[5, 6, 7, 8, 9], [5, 6, 7, 8, 9], false], '[섞기] 원본(얼린 배열)은 안 바뀌고 새 배열을 돌려줌·원소 그대로');
    vm.runInContext('Math.random = () => 0.999999', vctx);
    eq(shuffle([1, 2, 3, 4]), [1, 2, 3, 4], '[섞기] 난수를 0.999999 로 고정하면 원래 순서(시험이 순서를 고정하는 방법)');
    vm.runInContext('Math.random = () => 0', vctx);
    eq(shuffle([1, 2, 3]), [2, 3, 1], '[섞기] 난수 0 이면 Fisher–Yates 결과가 [2,3,1](끝에서부터 맨 앞과 맞바꿈)');
  };

  // ── 2. 진행 ──
  scenarios[2] = async () => {
    await seedQuiz(SAMPLE);
    const ctx = await newCtx({});
    const base = server.calls.length;
    const page = await open(ctx);
    eq([await page.locator('input[type=password]').count(), await page.locator('#loginView').count(), await page.locator('[name=robots]').getAttribute('content')], [0, 0, 'noindex'], '[열림] 비밀번호 칸·입구 없음·noindex');
    eq(server.calls.slice(base).map((c) => c.fn), ['open_chosung_list'], '[열림] 부른 함수는 open_chosung_list 하나뿐(쓰기·관리자 함수 없음)');
    const body = () => page.locator('body').innerText();
    eq([await txt(page, 'count'), await txt(page, 'initials')], ['1 / 3', 'ㄱㅂ'], '[진행] 처음에는 1 / 3 과 초성만(ㄱㅂ)');
    let b = await body();
    ok(!b.includes('김밥') && !b.includes('음식'), '[진행] 화면 글자에 정답·힌트가 없음');
    ok(!(await page.content()).includes('김밥'), '[진행] 정답 확인 전에는 DOM(속성·aria-label·data-* 포함) 어디에도 정답(김밥)이 없음');
    eq(await page.locator('[data-testid="chosung-answer"], #csAnswer').count(), 0, '[진행] 따로 나오던 정답 줄(chosung-answer)이 없음');
    eq([await tid(page, 'chosung-prev').isDisabled(), await tid(page, 'chosung-next').isDisabled(), await tid(page, 'chosung-hint-btn').isDisabled()], [true, false, false], '[진행] 첫 문제: 이전 막힘·다음·힌트 열림');
    eq(await fxOn(page), false, '[진행] 폭죽은 꺼져 있음');
    await tid(page, 'chosung-hint-btn').click();
    b = await body();
    ok((await txt(page, 'hint')).includes('음식') && !b.includes('김밥'), '[진행] 힌트 단추 → 힌트(음식)만 나오고 정답은 아직 없음');
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => (await txt(page, 'initials')) === '김밥', '큰 초성 자리가 정답(김밥)으로 채워짐');
    eq(await txt(page, 'initials'), '김밥', '[진행] 정답 확인 → 큰 초성 자리가 정답(김밥)으로 바뀜(따로 정답 줄 없음)');
    await until(() => fxOn(page), '폭죽 켜짐');
    ok(await page.evaluate(() => { const c = document.querySelector('[data-testid="chosung-fireworks"]'); return getComputedStyle(c).pointerEvents === 'none' && getComputedStyle(c).display !== 'none'; }), '[진행] 폭죽 canvas 가 보이고 pointer-events:none');
    // 터지는 중에 실제로 그려지는지(투명하지 않은 점이 있음)
    const drawn = await until(() => page.evaluate(() => {
      const c = document.querySelector('[data-testid="chosung-fireworks"]'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true; return false;
    }), '폭죽이 그려짐', 3000);
    ok(drawn, '[진행] 폭죽 조각이 canvas 에 그려짐');
    eq(await deco(page), [true, true], '[장식] 다 채워지면 cs-win·풍선/색종이');
    // 넘기면 즉시 가려지고 폭죽 꺼짐
    await tid(page, 'chosung-next').click();
    eq([await txt(page, 'count'), await txt(page, 'initials'), await fxOn(page)], ['2 / 3', 'ㄸㅂㅇ', false], '[진행] 다음 → 2 / 3·초성만(ㄸㅂㅇ)·폭죽 바로 꺼짐');
    eq(await deco(page), [false, false], '[장식] 넘기면 cs-win·파티 지워짐');
    b = await body();
    ok(!b.includes('김밥') && !b.includes('떡볶이') && !b.includes('분식'), '[진행] 넘기면 정답·힌트가 다시 가려짐');
    eq(await st(page), { view: 'quiz', category: CAT, order: [1, 2, 3], index: 1, total: 3, hint: false, answer: false, filled: false, fireworks: false }, '[진행] 상태(__chosung)도 가려짐');
    // 정답을 먼저 눌러도 되고(힌트 없이), 다시 누르면 폭죽 재시작
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => (await txt(page, 'initials')) === '떡볶이', '정답(떡볶이)으로 채워짐');
    eq(await txt(page, 'initials'), '떡볶이', '[진행] 힌트 없이 정답 확인만 눌러도 정답(떡볶이)이 초성 자리에');
    await until(() => fxOn(page), '폭죽 켜짐');
    await tid(page, 'chosung-answer-btn').click();
    await until(() => fxOn(page), '다시 눌러도 폭죽 켜져 있음');
    // 키보드 ← →: 입력칸이 아닌 곳에서
    await page.keyboard.press('ArrowRight');
    eq([await txt(page, 'count'), await txt(page, 'initials'), await fxOn(page)], ['3 / 3', 'ㅇㅈㅇㄱㅇ', false], '[키] → 로 3 / 3(오징어게임 → ㅇㅈㅇㄱㅇ)·폭죽 꺼짐');
    eq([await tid(page, 'chosung-next').isDisabled(), await tid(page, 'chosung-prev').isDisabled()], [true, false], '[키] 마지막 문제: 다음 막힘·이전 열림');
    await page.keyboard.press('ArrowRight');
    eq(await txt(page, 'count'), '3 / 3', '[키] 마지막에서 → 는 그대로');
    // 힌트 빈 문제
    eq([await tid(page, 'chosung-hint-btn').isDisabled(), await txt(page, 'hint')], [true, '이 문제는 힌트가 없어요'], '[힌트 없음] 힌트 단추 막힘·안내 문구');
    await tid(page, 'chosung-hint-btn').click({ force: true, timeout: 1000 }).catch(() => {});
    eq((await st(page)).hint, false, '[힌트 없음] 눌러도 힌트 상태가 안 바뀜');
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    eq([await txt(page, 'count'), await tid(page, 'chosung-prev').isDisabled(), await tid(page, 'chosung-hint-btn').isDisabled()], ['1 / 3', true, false], '[키] ← ← 로 1 / 3·이전 막힘·힌트 단추 되살아남');
    await page.keyboard.press('ArrowLeft');
    eq(await txt(page, 'count'), '1 / 3', '[키] 첫 문제에서 ← 는 그대로');
    // 입력칸에 포커스가 있으면 화살표로 안 넘어감
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'probe'; document.body.append(i); i.focus(); });
    await page.keyboard.press('ArrowRight');
    eq(await txt(page, 'count'), '1 / 3', '[키] 입력칸에 포커스가 있으면 → 로 안 넘어감');
    // 이전 단추·접근성
    await page.evaluate(() => document.getElementById('probe').remove());
    await tid(page, 'chosung-next').click(); await tid(page, 'chosung-prev').click();
    eq(await txt(page, 'initials'), 'ㄱㅂ', '[진행] 다음 뒤 이전 단추로 돌아옴');
    const live = await page.evaluate(() => ['chosung-initials', 'chosung-hint'].map((t) => document.querySelector(`[data-testid="${t}"]`).getAttribute('aria-live')));
    eq([live, await page.evaluate(() => ['chosung-hint-btn', 'chosung-answer-btn', 'chosung-prev', 'chosung-next'].map((t) => document.querySelector(`[data-testid="${t}"]`).tagName))], [['polite', 'polite'], ['BUTTON', 'BUTTON', 'BUTTON', 'BUTTON']], '[접근성] 초성·힌트 aria-live=polite·단추는 <button>');
    // 폭죽은 몇 초 뒤 저절로 꺼짐
    await tid(page, 'chosung-answer-btn').click();
    const t0 = Date.now();
    await until(() => fxOn(page), '폭죽 켜짐');
    await until(async () => !(await fxOn(page)), '폭죽 저절로 꺼짐', 8000);
    const ms = Date.now() - t0;
    ok(ms > 1500 && ms < 6000, `[폭죽] 약 ${(ms / 1000).toFixed(1)}초 터졌다가 저절로 꺼짐(2~5초 안)`);
    // 새로 고치면 처음부터
    await reopen(page);
    eq(await txt(page, 'count'), '1 / 3', '[진행] 새로 고치면 1 / 3 부터');
  };

  // ── 3. 문제 없음 ──
  scenarios[3] = async () => {
    await seedQuiz([]);
    const ctx = await newCtx({});
    const page = await open(ctx, '#csState');
    eq([await page.locator('#csCard').isVisible(), await page.locator('#csCats').isVisible(), await tid(page, 'chosung-cats-back').isVisible(), await txt(page, 'msg')], [false, false, false, '관리자 페이지에서 문제를 넣어 주세요.'], '[없음] 카테고리 고르기·문제 화면을 건너뛰고 안내 문구');
    const a = tid(page, 'chosung-empty-link');
    eq([await a.isVisible(), await a.getAttribute('href')], [true, 'board.html'], '[없음] 안내 안에 관리자 페이지 링크');
    // 문제를 넣고 "다시 불러오기"
    await seedQuiz([SAMPLE[0]]);
    await tid(page, 'chosung-reload').click();
    await enter(page); // 다시 불러오면 카테고리 고르기부터(한 카테고리뿐이어도)
    eq([await txt(page, 'count'), await txt(page, 'initials'), await tid(page, 'chosung-prev').isDisabled(), await tid(page, 'chosung-next').isDisabled()], ['1 / 1', 'ㄱㅂ', true, true], '[없음] 다시 불러오기 → 1 / 1·이전·다음 모두 막힘');
  };

  // ── 4. 화면 크기 ──
  scenarios[4] = async () => {
    await seedQuiz([[LONG, '아주 긴 힌트 '.repeat(10).slice(0, 60)], ['김밥', '음식'], ['가 나 다 라 마 바 사 아 자 차 카 타 파 하 거 너'.slice(0, 30), '띄어쓴 긴 정답'], ['A', 'x']]);
    for (const [w, h] of [[1920, 1080], [1366, 768], [390, 844]]) {
      const ctx = await newCtx({ viewport: { width: w, height: h }, reducedMotion: 'reduce' }); // 채워진 뒤 모양을 바로 보려고(채우는 도중은 시나리오 8)
      const page = await open(ctx);
      for (let i = 0; i < 4; i++) {
        await tid(page, 'chosung-hint-btn').click();
        const before = await layout(page);
        await tid(page, 'chosung-answer-btn').click();
        await until(async () => (await st(page)).filled, '채워짐');
        eq(await layout(page), before, `[크기 ${w}×${h}] 문제 ${i + 1} 채워져도 초성 줄·카드·단추·번호의 자리·크기가 그대로`);
        const m = await page.evaluate(() => {
          const r = (t) => { const e = document.querySelector(`[data-testid="${t}"]`); const b = e.getBoundingClientRect(); return { sw: e.scrollWidth, cw: e.clientWidth, right: b.right, left: b.left, fs: parseFloat(getComputedStyle(e).fontSize) }; };
          return { ini: r('chosung-initials'), hint: r('chosung-hint'), doc: document.documentElement.scrollWidth, vw: innerWidth };
        });
        for (const k of ['ini', 'hint']) ok(m[k].sw <= m[k].cw && m[k].left >= 0 && m[k].right <= m.vw, `[크기 ${w}×${h}] 문제 ${i + 1} ${k} 가로로 안 넘침(scrollWidth ${m[k].sw} ≤ ${m[k].cw})`);
        ok(m.doc <= m.vw, `[크기 ${w}×${h}] 문제 ${i + 1} 페이지 가로 스크롤 없음(${m.doc} ≤ ${m.vw})`);
        if (i === 1 && w === 1920) ok(m.ini.fs >= 200, `[크기 1920] 짧은 초성(ㄱㅂ)이 아주 큼(글자 ${Math.round(m.ini.fs)}px ≥ 200)`);
        if (i === 1 && w === 390) ok(m.ini.fs >= 60, `[크기 390] 짧은 초성도 휴대폰에서 충분히 큼(${Math.round(m.ini.fs)}px ≥ 60)`);
        if (i === 0) ok(m.ini.fs >= 20, `[크기 ${w}] 30자 초성도 읽을 수 있는 크기(${Math.round(m.ini.fs)}px)`);
        if (i < 3) await tid(page, 'chosung-next').click();
      }
      // 단추가 겹치지 않음
      const bt = await page.evaluate(() => ['chosung-hint-btn', 'chosung-answer-btn', 'chosung-prev', 'chosung-next'].map((t) => { const b = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }));
      const hit = bt.some((a, i) => bt.some((c, j) => j > i && a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3]));
      ok(!hit, `[크기 ${w}×${h}] 네 단추가 서로 겹치지 않음`);
      if (w === 390) ok(bt.every((a) => a[2] - a[0] >= 44 && a[3] - a[1] >= 44), '[크기 390] 단추 누르는 자리 44px 이상');
      await ctx.close(); ctxs.splice(ctxs.indexOf(ctx), 1);
    }
  };

  // ── 5. 움직임 줄이기 ──
  scenarios[5] = async () => {
    await seedQuiz(SAMPLE);
    const ctx = await newCtx({ reducedMotion: 'reduce' });
    const page = await open(ctx);
    const sync = await page.evaluate(() => { document.querySelector('[data-testid="chosung-answer-btn"]').click(); return document.querySelector('[data-testid="chosung-initials"]').textContent; }); // 클릭 바로 그 순간(타이머 없이)
    eq(sync, '김밥', '[줄이기] 움직임 줄이기면 클릭 즉시(타이머 없이) 정답(김밥)으로 한 번에 바뀜');
    eq([(await st(page)).filled, await page.evaluate(() => [...document.querySelectorAll('[data-testid="chosung-initials"] span')].map((e) => getComputedStyle(e).color))], [true, [GOLD, GOLD]], '[줄이기] 채움 완료 상태·바뀐 글자는 노란색');
    const t0 = Date.now();
    eq(await deco(page), [true, false], '[줄이기] 도장(cs-win)만, 파티 없음');
    await until(() => fxOn(page), '폭죽 켜짐', 2000);
    await until(async () => !(await fxOn(page)), '폭죽 꺼짐', 4000);
    const ms = Date.now() - t0;
    ok(ms < 1800, `[줄이기] 움직임 줄이기면 폭죽이 짧게(${ms}ms < 1800)`);
    eq(await txt(page, 'initials'), '김밥', '[줄이기] 폭죽이 꺼진 뒤에도 정답 그대로');
  };

  // ── 6. 읽기 실패·다른 화면에 링크 없음 ──
  scenarios[6] = async () => {
    await seedQuiz(SAMPLE);
    const ctx = await newCtx({});
    const page = await ctx.newPage();
    watch(page);
    await page.route('**/rest/v1/rpc/open_chosung_list', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: '일부러 낸 오류' }) }));
    await page.goto(`${server.url}/chosung.html`);
    await page.locator('#csState').waitFor({ state: 'visible', timeout: 10000 });
    await until(async () => (await txt(page, 'page-error')).trim() !== '', '오류 문구');
    ok((await txt(page, 'page-error')).includes('일부러 낸 오류'), '[실패] 읽기 실패 → 오류 문구가 화면에 보임');
    eq([await txt(page, 'msg'), await page.locator('#csCard').isVisible(), await tid(page, 'chosung-reload').isVisible()], ['문제를 읽지 못했어요.', false, true], '[실패] 문제 화면 대신 안내 + 다시 불러오기');
    await page.unroute('**/rest/v1/rpc/open_chosung_list');
    await tid(page, 'chosung-reload').click();
    await enter(page);
    eq([await txt(page, 'initials'), (await txt(page, 'page-error')).trim()], ['ㄱㅂ', ''], '[실패] 다시 불러오면 복구되고 오류 문구가 사라짐');
    // 참가자 화면에는 chosung 링크가 없음
    for (const f of ['index.html']) {
      const p = await ctx.newPage();
      const html = await (await p.request.get(`${server.url}/${f}`)).text();
      ok(!/chosung/i.test(html), `[링크] ${f} 에 chosung 링크·스크립트가 없음`);
      await p.close();
    }
  };

  // 채우는 도중의 글자 모양: 앞 k 글자는 정답, 뒤는 초성이어야 함(k 는 0~전체)
  const prefixFilled = (text, ans, cho) => { const A = Array.from(ans), C = Array.from(cho), T = Array.from(text); if (T.length !== A.length) return -1; for (let k = 0; k <= A.length; k++) if (T.every((c, i) => c === (i < k ? A[i] : C[i]))) return k; return -1; };

  // ── 7. 채우는 연출 ──
  scenarios[7] = async () => {
    const ANS = '아이스 아메리카노', CHO = 'ㅇㅇㅅ ㅇㅁㄹㅋㄴ';
    await seedQuiz([[ANS, '카페 음료'], ['김밥', '음식'], ['떡볶이', '분식']]);
    const ctx = await newCtx({ viewport: { width: 1920, height: 1080 } });
    const page = await open(ctx);
    const ini = () => txt(page, 'initials');
    eq(await ini(), CHO, '[채움] 처음엔 초성만(공백은 그대로)');
    const html0 = await page.content();
    ok(!html0.includes('아이스') && !html0.includes('아메리카노'), '[채움] 정답 확인 전 DOM 어디에도 정답 글자가 없음');
    eq(await page.evaluate(() => [...document.querySelectorAll('[data-testid="chosung-initials"] span')].map((e) => getComputedStyle(e).color)), Array(CHO.length).fill(WHITE), '[채움] 초성 단계의 글자는 모두 흰색');
    const l0 = await layout(page);
    await tid(page, 'chosung-hint-btn').click();
    const lh = await layout(page);
    // 정답 확인을 누른 시각부터 20ms 마다 글자 모양·자리를 모음
    await page.evaluate(() => { window.__samples = []; const el = document.querySelector('[data-testid="chosung-initials"]'); window.__t0 = performance.now(); window.__iv = setInterval(() => window.__samples.push({ t: performance.now() - window.__t0, text: el.textContent, colors: [...el.children].map((e) => getComputedStyle(e).color), busy: el.getAttribute('aria-busy') }), 20); document.querySelector('[data-testid="chosung-answer-btn"]').click(); });
    await until(async () => (await st(page)).filled, '채움 끝', 6000);
    await sleep(100);
    const samples = await page.evaluate(() => { clearInterval(window.__iv); return window.__samples; });
    const ks = samples.map((x) => prefixFilled(x.text, ANS, CHO));
    ok(ks.every((k) => k >= 0), `[채움] 모든 순간이 "앞쪽은 정답·뒤는 초성" 모양(${samples.length}번 봄)`);
    ok(ks.every((k, i) => i === 0 || k >= ks[i - 1]), '[채움] 채워진 글자 수는 줄지 않고 왼쪽부터 늘기만 함');
    const mids = [...new Set(ks)].filter((k) => k > 0 && k < Array.from(ANS).length);
    ok(mids.length >= 5, `[채움] 중간 단계가 여럿 보임(${mids.join(',')})`);
    const mid = samples.find((x) => prefixFilled(x.text, ANS, CHO) > 0 && prefixFilled(x.text, ANS, CHO) < 5);
    eq([mid.colors[0], mid.colors[mid.colors.length - 1], mid.busy], [GOLD, WHITE, 'true'], '[채움] 도중에는 바뀐 글자 노랑·아직 안 바뀐 글자 흰색·aria-busy=true');
    eq(await ini(), ANS, '[채움] 끝나면 큰 초성 줄이 정답과 똑같은 글자');
    const done = await page.evaluate(() => ({ colors: [...document.querySelectorAll('[data-testid="chosung-initials"] span')].map((e) => [e.textContent, getComputedStyle(e).color]), busy: document.querySelector('[data-testid="chosung-initials"]').getAttribute('aria-busy') }));
    ok(done.colors.every(([c, col]) => col === (c === ' ' ? WHITE : GOLD)), '[채움] 끝난 뒤 바뀐 글자는 모두 노란색(공백은 그대로)');
    eq(done.busy, null, '[채움] 끝나면 aria-busy 가 없어짐');
    // 연출 길이: 바뀌는 글자 8개를 약 0.15초 간격(처음은 클릭 즉시)
    const doneAt = samples.find((x) => x.text === ANS).t;
    ok(doneAt > 800 && doneAt < 2000, `[채움] 글자당 약 0.15초: 8글자가 ${Math.round(doneAt)}ms 에 끝남(0.8~2초)`);
    ok(samples[0].t < 100 && prefixFilled(samples[0].text, ANS, CHO) >= 1, '[채움] 첫 글자는 누르자마자 바뀜');
    // 도는 내내 자리·크기 그대로
    eq(await layout(page), lh, '[채움] 다 채워진 뒤 자리·크기가 힌트를 연 직후와 같음');
    eq([lh.btns, lh.count, lh.card, lh.ini, lh.fs], [l0.btns, l0.count, l0.card, l0.ini, l0.fs], '[채움] (참고) 힌트를 열어도 단추·번호·카드·초성 줄은 그대로');
    // 넘기기: 채우는 도중 → 즉시 초성만, 옛 타이머가 새 문제를 안 건드림
    for (const [how, goBack] of [['다음 단추', async () => tid(page, 'chosung-next').click()], ['→ 키', async () => page.keyboard.press('ArrowRight')]]) {
      await reopen(page);
      await tid(page, 'chosung-answer-btn').click();
      await until(async () => (await ini()) !== CHO, '채우기 시작');
      await goBack();
      eq([await txt(page, 'count'), await ini()], ['2 / 3', 'ㄱㅂ'], `[넘김] 채우는 도중 ${how} → 바로 다음 문제의 초성만`);
      await sleep(900);
      eq([await ini(), (await st(page)).answer, await page.locator('[data-testid="chosung-initials"] span.f').count(), await page.locator('[data-testid="chosung-initials"]').getAttribute('aria-busy')], ['ㄱㅂ', false, 0, null], `[넘김] ${how}: 옛 문제의 타이머가 새 문제를 건드리지 않음(0.9초 뒤에도 초성만·노랑 글자 0)`);
      await tid(page, 'chosung-prev').click();
      eq(await ini(), CHO, `[넘김] ${how} 뒤 이전으로 돌아오면 다시 초성만`);
      await sleep(500);
      eq(await ini(), CHO, '[넘김] 돌아온 문제도 저절로 안 채워짐');
    }
    // ← 키·이전 단추로 넘기는 경우도 같음(채우는 도중)
    await page.keyboard.press('ArrowRight');
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => (await ini()) === '김밥', '김밥 채움');
    await page.keyboard.press('ArrowRight');
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => (await ini()) !== 'ㄸㅂㅇ', '떡볶이 채우기 시작');
    await page.keyboard.press('ArrowLeft');
    eq(await ini(), 'ㄱㅂ', '[넘김] 앞서 채운 문제로 ← 로 돌아와도 다시 초성만(채움 상태를 기억하지 않음)');
    await sleep(700);
    eq(await ini(), 'ㄱㅂ', '[넘김] ← 뒤 옛 타이머 영향 없음');
    // 힌트를 눌러도 채우기가 끊기거나 처음으로 안 돌아감
    await reopen(page);
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => { const k = prefixFilled(await ini(), ANS, CHO); return k >= 2 && k < 6; }, '채우는 중');
    const kBefore = prefixFilled(await ini(), ANS, CHO);
    await tid(page, 'chosung-hint-btn').click();
    ok(prefixFilled(await ini(), ANS, CHO) >= kBefore, '[힌트] 채우는 도중 힌트를 눌러도 채워진 글자가 되돌아가지 않음');
    await until(async () => (await ini()) === ANS, '힌트를 눌렀어도 끝까지 채움');
    ok((await txt(page, 'hint')).includes('카페 음료'), '[힌트] 힌트 글자는 그대로 나옴');
    // 이미 다 채운 뒤 또 누르면 폭죽만 다시(글자는 그대로)
    await tid(page, 'chosung-answer-btn').click();
    await sleep(300);
    eq([await ini(), await fxOn(page)], [ANS, true], '[채움] 채운 뒤 정답 확인을 또 눌러도 글자 그대로·폭죽은 켜짐');
    // 폭죽은 누르는 순간 시작
    await reopen(page);
    await tid(page, 'chosung-answer-btn').click();
    ok(await fxOn(page), '[폭죽] 정답 확인을 누르는 순간 폭죽이 켜짐(채움이 끝나기를 안 기다림)');
    // 한글이 아닌 글자(숫자·점·공백)로 시작해도 누르는 순간 첫 한글이 바로 채워짐(첫 150ms 가 비지 않음)
    await seedQuiz([['1. 김밥', '']]);
    await reopen(page);
    eq(await ini(), '1. ㄱㅂ', '[채움] 숫자·점으로 시작하는 정답도 처음엔 초성만');
    await tid(page, 'chosung-answer-btn').click();
    eq((await ini()).slice(0, 4), '1. 김', '[채움] 한글이 아닌 글자로 시작해도 클릭 직후 첫 한글이 바로 채워짐');
    await until(async () => (await ini()) === '1. 김밥', '1. 김밥 채움');
  };

  // ── 8. 채우는 동안 자리·크기·가로 넘침 ──
  scenarios[8] = async () => {
    await seedQuiz([['아이스 아메리카노', '카페'], [LONG, ''], [SPACED, ''], ['떡 볶이 컵밥 김치 찌개 비빔 국수', '']]);
    for (const [w, h] of [[1920, 1080], [1366, 768], [390, 844]]) {
      const ctx = await newCtx({ viewport: { width: w, height: h } });
      const page = await open(ctx);
      for (let i = 0; i < 4; i++) {
        const before = await layout(page);
        await tid(page, 'chosung-answer-btn').click();
        const seen = new Set(), samples = [];
        const t0 = Date.now();
        for (;;) {
          const l = await layout(page);
          seen.add(await ini0(page));
          samples.push([l.btns, l.count, l.card, l.ini, l.fs, l.hint, l.over]);
          if ((await st(page)).filled) break;
          if (Date.now() - t0 > 9000) throw new Error('채움이 끝나지 않음');
          await sleep(150);
        }
        eq(samples, samples.map(() => [before.btns, before.count, before.card, before.ini, before.fs, before.hint, false]), `[채움 ${w}×${h}] 문제 ${i + 1}: 채우는 ${samples.length}번 동안 단추·번호·카드·초성 줄·글자 크기가 그대로이고 가로로 안 넘침`);
        ok(seen.size >= 3, `[채움 ${w}×${h}] 문제 ${i + 1}: 중간 모양을 ${seen.size}가지 거쳐 채워짐`);
        if (i < 3) await tid(page, 'chosung-next').click();
      }
      await ctx.close(); ctxs.splice(ctxs.indexOf(ctx), 1);
    }
  };
  const ini0 = (page) => txt(page, 'initials');

  // ── 9. 카테고리 고르기 ──
  scenarios[9] = async () => {
    const XSS = '<b>굵게</b>&amp;<i>';
    await seedQuiz([['워크숍', '일정', '퀴즈'], ['대한민국', '동아시아', '나라'], ['살인의 추억', '추리 영화', '영화'], ['회식', '', '퀴즈'], ['일본', '섬나라', '나라'], ['기생충', '', '영화'], ['야유회', '', '퀴즈'], ['<u>태그</u>', '<img src=x onerror=void(0)>', XSS]]);
    const CHOS = { 1: 'ㅇㅋㅅ', 2: 'ㄷㅎㅁㄱ', 3: 'ㅅㅇㅇ ㅊㅇ', 4: 'ㅎㅅ', 5: 'ㅇㅂ', 6: 'ㄱㅅㅊ', 7: 'ㅇㅇㅎ' };
    const ctx = await newCtx({});
    const page = await open(ctx, '#csCats');
    const names = () => page.locator('.cs-cat-name').allInnerTexts(), ns = () => page.locator('.cs-cat-n').allInnerTexts();
    eq(await names(), ['퀴즈', '나라', '영화', XSS], '[고르기] 처음엔 카테고리 고르기: 표시 순서는 목록에서 처음 나온 순서(퀴즈·나라·영화…, 가나다순 아님)');
    eq(await ns(), ['3문제', '2문제', '2문제', '1문제'], '[고르기] 단추마다 문제 수');
    eq([await page.locator('#csCard').isVisible(), await page.locator('#csState').isVisible(), await tid(page, 'chosung-cats-back').isVisible(), (await st(page)).view], [false, false, false, 'cats'], '[고르기] 문제 화면·안내는 숨김·"카테고리" 단추도 숨김·상태 view=cats');
    ok(!(await page.locator('body').innerText()).match(/워크숍|대한민국|살인의 추억|동아시아|추리 영화|야유회/), '[고르기] 화면 글자에 정답·힌트가 없음');
    eq(await page.evaluate(() => [...document.querySelectorAll('[data-testid="chosung-cat-btn"]')].map((b) => b.tagName)), ['BUTTON', 'BUTTON', 'BUTTON', 'BUTTON'], '[접근성] 카테고리 단추는 <button>');
    eq(await page.evaluate(() => { const t = document.getElementById('csCatsTitle'); return [t.getAttribute('aria-live'), document.getElementById('csCats').getAttribute('aria-labelledby'), t.textContent]; }), ['polite', 'csCatsTitle', '카테고리를 골라 주세요'], '[접근성] 고르기 제목 aria-live=polite·구역이 제목을 가리킴');
    eq(await page.evaluate(() => [document.querySelectorAll('.cs-cat b, .cs-cat i, .cs-cat img').length, document.querySelector('.cs-cat-name').textContent]), [0, '퀴즈'], '[고르기] 이름은 글자로만 들어감(태그가 해석되지 않음)');
    await page.keyboard.press('ArrowRight');
    eq((await st(page)).view, 'cats', '[고르기] 고르기 화면에서 → 키는 아무 일도 안 함');
    // 키보드로: 포커스 → Enter
    await tid(page, 'chosung-cat-btn').nth(1).focus();
    ok(await page.evaluate(() => { const b = document.activeElement; return b.tagName === 'BUTTON' && getComputedStyle(b).outlineStyle !== 'none'; }), '[접근성] 포커스한 카테고리 단추에 포커스 표시가 있음');
    await page.keyboard.press('Enter');
    await page.locator('#csCard').waitFor({ state: 'visible' });
    let s = await st(page);
    eq([s.view, s.category, s.order, await txt(page, 'count'), await txt(page, 'initials')], ['quiz', '나라', [2, 5], '1 / 2', CHOS[2]], '[고르기] 나라 → 그 카테고리 문제만("1 / 2", 첫 문제 ㄷㅎㅁㄱ)');
    eq([await tid(page, 'chosung-cats-back').isVisible(), await page.locator('#csCats').isVisible()], [true, false], '[고르기] 문제 화면에는 "카테고리" 단추가 보임');
    await tid(page, 'chosung-next').click();
    eq(await txt(page, 'initials'), CHOS[5], '[고르기] 다음 → 같은 카테고리의 다음 문제(일본 → ㅇㅂ)');
    const html = await page.content();
    ok(!/워크숍|살인의 추억|기생충|야유회|회식|일본|대한민국/.test(html), '[고르기] 다른 카테고리·이 카테고리 정답 글자가 DOM 어디에도 없음(정답 확인 전)');
    ok(!/ㅇㅋㅅ|ㅅㅇㅇ|ㄱㅅㅊ/.test(await page.locator('body').innerText()), '[고르기] 다른 카테고리 문제의 초성도 안 보임');
    // 힌트·정답 채우기·폭죽이 그대로
    await tid(page, 'chosung-hint-btn').click();
    ok((await txt(page, 'hint')).includes('섬나라'), '[고르기] 문제 화면 힌트가 그대로 동작(섬나라)');
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => (await txt(page, 'initials')) === '일본', '정답(일본)으로 채워짐');
    await until(() => fxOn(page), '폭죽 켜짐');
    // 돌아가기: 폭죽 정리·고르기 화면·포커스가 제목으로
    await tid(page, 'chosung-cats-back').click();
    eq([(await st(page)).view, await fxOn(page), await page.locator('#csCats').isVisible(), await tid(page, 'chosung-cats-back').isVisible(), await page.locator('#csCard').isVisible()], ['cats', false, true, false, false], '[돌아가기] "카테고리" 단추 → 고르기 화면·폭죽 꺼짐·단추 숨김');
    eq(await page.evaluate(() => document.activeElement && document.activeElement.id), 'csCatsTitle', '[접근성] 돌아가면 포커스가 고르기 제목으로(낭독기가 다시 읽음)');
    eq(await names(), ['퀴즈', '나라', '영화', XSS], '[돌아가기] 고르기 단추 순서는 그대로');
    // 채우는 도중 돌아가기 → 타이머 정리, 다시 고르면 초성만
    await tid(page, 'chosung-cat-btn').nth(2).click();
    eq([await txt(page, 'count'), await txt(page, 'initials'), (await st(page)).category], ['1 / 2', CHOS[3], '영화'], '[돌아가기] 영화를 새로 고르면 1 / 2·초성만(ㅅㅇㅇ ㅊㅇ)');
    await tid(page, 'chosung-answer-btn').click();
    await until(async () => (await txt(page, 'initials')) !== CHOS[3], '채우기 시작');
    await tid(page, 'chosung-cats-back').click();
    await sleep(900);
    eq([(await st(page)).view, await fxOn(page)], ['cats', false], '[돌아가기] 채우는 도중 돌아가도 폭죽이 안 켜져 있음');
    await tid(page, 'chosung-cat-btn').nth(2).click();
    await sleep(900);
    eq([await txt(page, 'initials'), (await st(page)).answer, await page.locator('[data-testid="chosung-initials"] span.f').count(), await page.locator('[data-testid="chosung-initials"]').getAttribute('aria-busy')], [CHOS[3], false, 0, null], '[돌아가기] 옛 채우기 타이머가 다시 고른 문제를 안 건드림(0.9초 뒤에도 초성만)');
    await tid(page, 'chosung-cats-back').click();
    // 한 카테고리뿐이어도 고르기 화면을 먼저
    await seedQuiz([['김밥', '음식']]);
    await page.reload(); await page.locator('#csCats').waitFor({ state: 'visible' });
    eq([await names(), await ns(), await page.locator('#csCard').isVisible()], [[CAT], ['1문제'], false], '[고르기] 카테고리가 하나뿐이어도 고르기 화면을 먼저 보여 줌');
    // 이름에 태그가 든 카테고리도 글자 그대로
    await seedQuiz([['<u>태그</u>', '<img src=x onerror=void(0)>', XSS]]);
    await page.reload(); await enter(page, XSS);
    eq(await page.evaluate(() => [document.querySelectorAll('u, img').length, document.querySelector('[data-testid="chosung-initials"]').textContent]), [0, '<u>ㅌㄱ</u>'], '[고르기] 정답에 든 태그도 글자 그대로(해석 안 됨)');
    await tid(page, 'chosung-hint-btn').click();
    eq(await page.evaluate(() => [document.querySelectorAll('img').length, document.querySelector('[data-testid="chosung-hint"]').textContent]), [0, '<img src=x onerror=void(0)>'], '[고르기] 힌트의 태그도 글자 그대로');
  };

  // ── 10. 섞기(실제 난수) ──
  scenarios[10] = async () => {
    const ANS = ['김밥', '떡볶이', '오징어게임', '라면', '짜장면', '비빔밥', '삼겹살', '불고기', '냉면', '치킨'];
    const CH = ANS.map((a) => a.replace(/./g, (c) => 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((c.charCodeAt(0) - 0xAC00) / 588)]));
    // 음식 10문제(id 1~10) + 영화 3문제(id 11~13: 섞기에 안 끼어야 함)
    await seedQuiz([...ANS.map((a) => [a, '', '음식']), ['기생충', '', '영화'], ['올드보이', '', '영화'], ['부산행', '', '영화']]);
    const ctx = await newCtx({ random: true });
    const page = await open(ctx, '#csCats');
    const orders = [];
    for (let round = 0; round < 15; round++) {
      if (round % 5 === 4) await page.reload(); else if (round > 0) await tid(page, 'chosung-cats-back').click(); // 15번 중 3번은 새로고침으로 다시
      await enter(page, '음식');
      const order = (await st(page)).order;
      const seen = [], ids = [];
      for (let i = 0; i < 10; i++) {
        seen.push(await txt(page, 'initials'));
        if (i === 0) eq(await txt(page, 'count'), '1 / 10', '[섞기] 문제 번호는 1 / 10 부터');
        if (i < 9) await page.keyboard.press('ArrowRight');
      }
      eq(await txt(page, 'count'), '10 / 10', `[섞기 ${round + 1}] 끝까지 가면 10 / 10`);
      eq(seen, order.map((id) => CH[id - 1]), `[섞기 ${round + 1}] 화면에 나온 초성 순서가 섞인 순서(state.order)와 같음`);
      eq([...order].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `[섞기 ${round + 1}] 그 카테고리 문제 10개가 겹침·빠짐 없이 한 번씩(영화 문제는 안 섞임)`);
      for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowLeft');
      eq([await txt(page, 'count'), await txt(page, 'initials')], ['1 / 10', seen[0]], `[섞기 ${round + 1}] 이전으로 되돌아가도 같은 섞인 순서`);
      orders.push(order.join(','));
    }
    ok(new Set(orders).size >= 2, `[섞기] 15번 고르는 동안 서로 다른 순서가 ${new Set(orders).size}가지 나옴(둘 이상)`);
    ok(new Set(orders).size >= 10, `[섞기] 10문제 15번이면 거의 다 다른 순서(${new Set(orders).size}가지 ≥ 10)`);
  };

  // ── 11. 카테고리 8개·긴 이름 레이아웃 ──
  scenarios[11] = async () => {
    const LONG20 = '가나다라마바사아자차카타파하가나다라마바'; // 공백 없는 20자
    const SP20 = '아주 긴 카테고리 이름 공백 있음 둘'.slice(0, 20); // 공백 든 20자
    const EN20 = 'ABCDEFGHIJKLMNOPQRST';
    const NAMES = [LONG20, SP20, EN20, '음식', '영화', '나라', '퀴즈 모음', '가'];
    ok(LONG20.length === 20 && SP20.length === 20 && SP20.includes(' ') && EN20.length === 20, '[고르기 크기] (준비) 이름 길이 20자·공백 든 이름 포함');
    await seedQuiz(NAMES.flatMap((c, i) => Array.from({ length: i % 3 + 1 }, (_, k) => [`정답${k}`.replace(/\d/g, '가'), '', c])));
    for (const [w, h] of [[1920, 1080], [1366, 768], [390, 844]]) {
      const ctx = await newCtx({ viewport: { width: w, height: h } });
      const page = await open(ctx, '#csCats');
      const m = await page.evaluate(() => {
        const R = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
        const btns = [...document.querySelectorAll('[data-testid="chosung-cat-btn"]')];
        return { n: btns.length, boxes: btns.map(R), over: btns.map((b) => b.scrollWidth > b.clientWidth || [...b.children].some((c) => c.scrollWidth > c.clientWidth || c.getBoundingClientRect().right > b.getBoundingClientRect().right + 0.5)),
          fs: parseFloat(getComputedStyle(btns[0].querySelector('.cs-cat-name')).fontSize), doc: document.documentElement.scrollWidth, vw: innerWidth, dh: document.documentElement.scrollHeight, vh: innerHeight };
      });
      eq(m.n, 8, `[고르기 크기 ${w}×${h}] 카테고리 단추 8개`);
      ok(m.doc <= m.vw, `[고르기 크기 ${w}×${h}] 페이지 가로 스크롤 없음(${m.doc} ≤ ${m.vw})`);
      ok(m.over.every((o) => !o), `[고르기 크기 ${w}×${h}] 긴 이름도 단추 밖으로 안 넘침`);
      ok(m.boxes.every((b) => b.l >= 0 && b.r <= m.vw), `[고르기 크기 ${w}×${h}] 모든 단추가 화면 가로 안`);
      const hit = m.boxes.some((a, i) => m.boxes.some((c, j) => j > i && a.l < c.r - 0.5 && c.l < a.r - 0.5 && a.t < c.b - 0.5 && c.t < a.b - 0.5));
      ok(!hit, `[고르기 크기 ${w}×${h}] 단추가 서로 겹치지 않음`);
      ok(m.boxes.every((b) => b.b - b.t >= 44), `[고르기 크기 ${w}×${h}] 단추 높이 44px 이상`);
      if (w === 1920) { ok(m.fs >= 36, `[고르기 크기 1920] 프로젝터에서 이름 글자가 큼(${Math.round(m.fs)}px ≥ 36)`); ok(m.dh <= m.vh, `[고르기 크기 1920] 8개도 한 화면에 들어옴(세로 스크롤 없음 ${m.dh} ≤ ${m.vh})`); }
      if (w === 390) ok(m.fs >= 20, `[고르기 크기 390] 휴대폰에서 이름 글자 20px 이상(${Math.round(m.fs)}px)`);
      // 긴 이름을 골라도 문제 화면이 정상
      await enter(page, LONG20);
      ok((await layout(page)).over === false && (await txt(page, 'count')) === '1 / 1', `[고르기 크기 ${w}×${h}] 20자 이름 카테고리를 골라도 문제 화면 정상`);
      await ctx.close(); ctxs.splice(ctxs.indexOf(ctx), 1);
    }
  };

  // ── 12. 실제 크기: 카테고리 4개 × 10문제, 8음절·공백 든 정답 ──
  scenarios[12] = async () => {
    const A = ['가나다라마바사아', '살인의 추억', '김밥', '쇼생크 탈출', '아이스아메리카노', '나의 해방일지', '오징어게임', '떡볶이', '대한민국', '기생충']; // 최대 8음절(공백 없는 8글자)·공백 든 정답
    const CATS = ['음식', '영화', '나라', '퀴즈'];
    await seedQuiz(CATS.flatMap((c, ci) => A.map((a, i) => [A[(i + ci * 3) % 10], i % 2 ? '힌트' : '', c])));
    for (const [w, h] of [[1920, 1080], [1366, 768], [390, 844]]) {
      const ctx = await newCtx({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
      const page = await open(ctx, '#csCats');
      for (const c of CATS) {
        await enter(page, c);
        for (let i = 0; i < 10; i++) {
          const before = await layout(page);
          await tid(page, 'chosung-answer-btn').click();
          await until(async () => (await st(page)).filled, '채워짐');
          const after = await layout(page);
          eq(after, before, `[실제 ${w}×${h}] ${c} ${i + 1}/10 채워져도 초성 줄·카드·단추의 자리·크기 그대로·가로 안 넘침`);
          const m = await page.evaluate(() => { const e = document.querySelector('[data-testid="chosung-initials"]'), b = e.getBoundingClientRect(); return { fine: e.scrollWidth <= e.clientWidth && b.left >= 0 && b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth, fs: parseFloat(getComputedStyle(e).fontSize), dh: document.documentElement.scrollHeight, vh: innerHeight }; });
          ok(m.fine, `[실제 ${w}×${h}] ${c} ${i + 1}/10 초성·정답이 가로로 안 넘침(글자 ${Math.round(m.fs)}px)`);
          if (w >= 1366) ok(m.dh <= m.vh, `[실제 ${w}×${h}] ${c} ${i + 1}/10 세로 스크롤 없이 한 화면(${m.dh} ≤ ${m.vh})`);
          if (w === 1920) ok(m.fs >= 100, `[실제 1920] 글자가 프로젝터에서 큼(${Math.round(m.fs)}px ≥ 100)`);
          if (i < 9) await page.keyboard.press('ArrowRight');
        }
        await tid(page, 'chosung-cats-back').click();
      }
      await ctx.close(); ctxs.splice(ctxs.indexOf(ctx), 1);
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
      catch (e) { failed.push(n); console.log(`  실패: 시나리오 ${n}: ${e.message}`); if (process.env.CHOSUNG_STACK) console.log(e.stack); }
      await closeAll();
    }
    const blocked = guards.flatMap((g) => g.blocked);
    const proxied = guards.reduce((s, g) => s + g.proxied.length, 0);
    try { eq(blocked, [], `허용되지 않은 외부 요청 0건(가드 ${guards.length}개, 로컬 대리 서버로 돌린 supabase 요청 ${proxied}건, 운영 주소로는 연결 안 함)`); } catch (e) { failed.push('가드'); console.log('  실패: ' + e.message); }
    try { eq(errors, [], '페이지 오류 없음'); } catch (e) { failed.push('페이지 오류'); console.log('  실패: ' + e.message); }
    try { eq(consoles.filter((t) => t.includes(ADMIN_CODE)), [], '콘솔에 관리자 비밀번호가 안 나옴'); } catch (e) { failed.push('콘솔'); console.log('  실패: ' + e.message); }
    try { eq(server.calls.filter((c) => c.fn !== 'open_chosung_list').map((c) => c.fn), [], '화면이 부른 함수는 open_chosung_list 뿐'); } catch (e) { failed.push('함수'); console.log('  실패: ' + e.message); }
    return { ok: failed.length === 0, pass: counter.pass, failed };
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
}
