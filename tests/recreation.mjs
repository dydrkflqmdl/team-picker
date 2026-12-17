// 레크리에이션 발표 화면(recreation.html + recreation.js + recreation.css) 시험. 비밀번호 없이 열리고 DB 를 쓰지 않는다.
// 사용: node run.mjs recreation [시나리오 번호 ...]   (DB 올리기 → 시나리오 → DB 끄기). 운영 DB 에는 닿지 않음(모든 브라우저 context 에 guardNetwork).
// 시나리오: 1 열림·오류 없음 / 2 표지 카드 6개·이름 / 3 카드 클릭 → 게임 화면 / 4 키보드 넘기기(←→·PageUp/PageDown) / 5 Esc·표지로 단추 / 6 1280×720·1920×1080 스크롤·글자 넘침 없음 / 7 board.html 링크(정적)
import { readFileSync } from 'node:fs';
import { connect } from './db.mjs';
import { startServer } from './server.mjs';
import { openTestBrowser, passCounter, tid } from './helpers.mjs';

const NAMES = ['씽씽! 레이서', '넣어라! 골인', '칙칙폭폭 릴레이', '캔 스트라이커', '둥실둥실 하늘위로', '3인 3색 계란판'];

export async function recreationTests(only = []) {
  const db = await connect();
  const server = await startServer({ port: 0 });
  const env = await openTestBrowser(server.url);
  const c = passCounter();
  const { eq } = c;
  const errors = [];
  const pages = [];
  async function open(viewport) {
    const page = await env.context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/recreation.html`);
    await tid(page, 'recreation-app').waitFor({ timeout: 10000 });
    pages.push(page);
    return page;
  }
  const view = (page) => page.locator('#stage').getAttribute('data-view');
  const key = async (page, k) => { await page.keyboard.press(k); };
  const title = (page) => tid(page, 'recreation-game-title').textContent();
  const state = async (page) => ({ view: await view(page), count: await tid(page, 'recreation-game').isVisible() ? await tid(page, 'recreation-game-count').textContent() : null });

  const scenarios = {
    1: async () => {
      const page = await open();
      c.eq([await tid(page, 'recreation-cover').isVisible(), await page.locator('#error').innerText()], [true, ''], '[열림] 표지가 보이고 #error 가 비어 있음');
      c.eq(errors, [], '[열림] 페이지 오류 없음');
    },
    2: async () => {
      const page = await open();
      c.eq(await page.locator('[data-testid^="recreation-card-"]').count(), 6, '[표지] 카드 6개');
      const names = [];
      for (let i = 1; i <= 6; i++) names.push((await tid(page, `recreation-card-${i}`).locator('.rc-card-name').textContent()).trim());
      c.eq(names, NAMES, '[표지] 카드 이름 6개가 순서대로 일치');
    },
    3: async () => {
      const page = await open();
      for (let i = 1; i <= 6; i++) {
        await tid(page, `recreation-card-${i}`).click();
        c.eq([await tid(page, 'recreation-game').isVisible(), await tid(page, 'recreation-game-count').textContent(), (await title(page)).trim(), await tid(page, 'recreation-cover').isVisible()],
          [true, `GAME ${i} / 6`, NAMES[i - 1], false], `[카드] ${i}번 클릭 → 게임 ${i} 화면·"GAME ${i} / 6"·제목 일치·표지 숨김`);
        await page.keyboard.press('Escape');
      }
    },
    4: async () => {
      const page = await open();
      const seq = async (next, prev) => {
        await key(page, 'Escape');
        for (let i = 1; i <= 6; i++) { await key(page, next); c.eq((await state(page)).count, `GAME ${i} / 6`, `[키] ${next} → 게임 ${i}`); }
        await key(page, next); c.eq((await state(page)).count, 'GAME 6 / 6', `[키] 끝에서 ${next} 를 더 눌러도 게임 6 에 머뭄`);
        for (let i = 5; i >= 1; i--) { await key(page, prev); c.eq((await state(page)).count, `GAME ${i} / 6`, `[키] ${prev} → 게임 ${i}`); }
        await key(page, prev); c.eq((await state(page)).view, 'cover', `[키] 게임 1 에서 ${prev} → 표지`);
        await key(page, prev); c.eq((await state(page)).view, 'cover', `[키] 표지에서 ${prev} 는 그대로 표지`);
      };
      await seq('ArrowRight', 'ArrowLeft');
      await seq('PageDown', 'PageUp');
    },
    5: async () => {
      const page = await open();
      c.eq(await tid(page, 'recreation-back').isHidden(), true, '[복귀] 표지에서는 "표지로" 단추가 숨음');
      await tid(page, 'recreation-card-3').click();
      await key(page, 'Escape');
      c.eq([await view(page), await tid(page, 'recreation-cover').isVisible()], ['cover', true], '[복귀] Esc → 표지');
      await tid(page, 'recreation-card-5').click();
      c.eq(await tid(page, 'recreation-back').isVisible(), true, '[복귀] 게임 화면에서 "표지로" 단추가 보임');
      await tid(page, 'recreation-back').click();
      c.eq([await view(page), await tid(page, 'recreation-cover').isVisible(), await tid(page, 'recreation-game').isHidden()], ['cover', true, true], '[복귀] "표지로" 단추 → 표지');
    },
    6: async () => {
      for (const [w, h] of [[1280, 720], [1920, 1080]]) {
        const page = await open({ width: w, height: h });
        const check = async (label) => {
          const m = await page.evaluate(() => {
            const d = document.documentElement;
            const over = [...document.querySelectorAll('#title, .rc-card, .rc-card-name, .rc-title, .rc-name, .rc-count')]
              .filter((e) => e.getClientRects().length && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 4)).map((e) => `${e.className || e.id} ${e.scrollWidth}x${e.scrollHeight}/${e.clientWidth}x${e.clientHeight}`);
            const out = [...document.querySelectorAll('#title, .rc-card-name, .rc-name')]
              .filter((e) => { const r = e.getBoundingClientRect(), p = e.closest('.rc-card, .stage').getBoundingClientRect(); return e.getClientRects().length && (r.left < p.left - 1 || r.right > p.right + 1 || r.bottom > innerHeight + 1 || r.top < -1); }).map((e) => e.className || e.id);
            return { sw: d.scrollWidth, sh: d.scrollHeight, iw: innerWidth, ih: innerHeight, over, out };
          });
          c.ok(m.sw <= m.iw && m.sh <= m.ih, `[${w}×${h}] ${label}: 가로·세로 스크롤 없음(${m.sw}×${m.sh} <= ${m.iw}×${m.ih})`);
          c.eq([m.over, m.out], [[], []], `[${w}×${h}] ${label}: 제목·카드 글자가 칸 밖으로 안 넘침`);
        };
        await check('표지');
        for (let i = 1; i <= 6; i++) { await tid(page, `recreation-card-${i}`).click(); await check(`게임 ${i}`); await key(page, 'Escape'); }
      }
    },
    7: async () => {
      const html = readFileSync(new URL('../board.html', import.meta.url), 'utf8');
      c.ok(/<a\b[^>]*\bid="recreationLink"[^>]*\bhref="recreation\.html"|<a\b[^>]*\bhref="recreation\.html"[^>]*\bid="recreationLink"/.test(html), '[링크] board.html 에 id=recreationLink · href=recreation.html');
    },
  };

  const nums = Object.keys(scenarios).map(Number);
  const picked = only.length ? only.map(Number).filter((n) => nums.includes(n)) : nums;
  const failed = [];
  try {
    for (const n of picked) {
      console.log(`■ 시나리오 ${n}`);
      const before = c.pass;
      try { await scenarios[n](); console.log(`  → 시나리오 ${n} 통과(확인 ${c.pass - before}개)`); }
      catch (e) { failed.push(n); console.log(`  실패: 시나리오 ${n}: ${e.message}`); }
      for (const p of pages.splice(0)) await p.close().catch(() => {});
    }
    try { eq(env.guard.blocked, [], `허용되지 않은 외부 요청 0건(대리 서버로 돌린 supabase 요청 ${env.guard.proxied.length}건, 운영 주소로는 연결 안 함)`); } catch (e) { failed.push('가드'); console.log('  실패: ' + e.message); }
    try { eq(errors, [], '페이지 오류 없음'); } catch (e) { failed.push('페이지 오류'); console.log('  실패: ' + e.message); }
    return { ok: failed.length === 0, pass: c.pass, failed };
  } finally {
    await env.close();
    await server.close();
    await db.end();
  }
}
