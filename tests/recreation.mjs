// 레크리에이션 발표 화면(recreation.html + recreation.js + recreation.css) 시험. 비밀번호 없이 열리고 DB 를 쓰지 않는다.
// 사용: node run.mjs recreation [시나리오 번호 ...]   (DB 올리기 → 시나리오 → DB 끄기). 운영 DB 에는 닿지 않음(모든 브라우저 context 에 guardNetwork).
// 시나리오: 1 열림·오류 없음 / 2 표지 카드 6개·이름 / 3 카드 클릭 → 게임 화면 / 4 키보드 넘기기(←→·PageUp/PageDown) / 5 Esc·표지로 단추 / 6 1280×720·1920×1080 스크롤·글자 넘침 없음·카드 이름 한 줄 / 7 board.html 링크(정적)
//   영상(ffmpeg 로 시험 중 만든 640x360 2초 mp4 를 임시 폴더에 두고 끝나면 지움. ffmpeg 없으면 8~12 는 건너뜀): 8 6개 고르면 '영상 6/6'·4개면 빠진 이름 / 9 카드 → 제목 화면만·한 번 더 클릭 → 재생·→ 로 가면 다시 제목 화면·Space 재생· 앞 영상 멈춤·src 비움 / 10 깨진 mp4 → 오류 문구 / 11 영상 안 골라도 제목 화면 / 12 1280×720·1920×1080 영상 화면 스크롤 없음·영상 칸 폭 90% 이상·헤더 아래
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { connect } from './db.mjs';
import { startServer } from './server.mjs';
import { openTestBrowser, passCounter, tid } from './helpers.mjs';

const NAMES = ['씽씽! 레이서', '넣어라! 골인', '칙칙폭폭 릴레이', '캔 스트라이커', '둥실둥실 하늘위로', '3인 3색 계란판'];

const VFILES = ['씽씽 레이서.mp4', '넣어라 골인.mp4', '칙칙폭폭 릴레이.mp4', '캔스트라이커.mp4', '둥실둥실 하늘위로.mp4', '3인3색계란판.mp4'];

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

  // 영상: 시험 중에만 ffmpeg 로 가로 16:9(640x360) 2초 H.264 mp4 를 만들어 임시 폴더에 둔다(저장소에 영상 없음). ffmpeg 가 없으면 null.
  let tmp = null, good = null;
  const haveFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  if (haveFfmpeg) {
    tmp = mkdtempSync(join(tmpdir(), 'rec-video-'));
    good = join(tmp, 'good.mp4');
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=10:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', good]);
    if (r.status !== 0) { rmSync(tmp, { recursive: true, force: true }); tmp = good = null; }
  }
  const needVideo = (fn) => async () => { if (!good) { console.log('  건너뜀: ffmpeg 가 없거나 영상을 못 만들어 영상 시험은 건너뜀'); return; } await fn(); };
  const pickFiles = (page, idx, path = good) => {
    const dir = join(tmp, 'v' + Math.random().toString(36).slice(2)); mkdirSync(dir);
    const list = idx.map((i) => { const f = join(dir, VFILES[i - 1]); writeFileSync(f, readFileSync(path)); return f; });
    return tid(page, 'recreation-video-input').setInputFiles(list);
  };
  const status = (page) => tid(page, 'recreation-video-status').textContent();
  const vstate = (page) => page.evaluate(() => { const v = document.querySelector('#rcVideo'); return { src: v.getAttribute('src'), paused: v.paused, t: v.currentTime, hidden: v.hidden }; });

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
        const lines = await page.evaluate(() => [...document.querySelectorAll('.rc-card-name')].map((e) => { const cs = getComputedStyle(e), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25, p = e.closest('.rc-card').getBoundingClientRect(), r = e.getBoundingClientRect(); return { h: e.getBoundingClientRect().height, lh, inCard: r.left >= p.left - 1 && r.right <= p.right + 1 }; }));
        c.ok(lines.length === 6 && lines.every((l) => l.h <= l.lh * 1.5), `[${w}×${h}] 표지: 카드 이름 6개 모두 한 줄(높이 ${lines.map((l) => Math.round(l.h) + '/' + Math.round(l.lh)).join(' ')})`);
        c.ok(lines.every((l) => l.inCard), `[${w}×${h}] 표지: 카드 이름이 카드 밖으로 안 넘침`);
        for (let i = 1; i <= 6; i++) { await tid(page, `recreation-card-${i}`).click(); await check(`게임 ${i}`); await key(page, 'Escape'); }
      }
    },
    7: async () => {
      const html = readFileSync(new URL('../board.html', import.meta.url), 'utf8');
      c.ok(/<a\b[^>]*\bid="recreationLink"[^>]*\bhref="recreation\.html"|<a\b[^>]*\bhref="recreation\.html"[^>]*\bid="recreationLink"/.test(html), '[링크] board.html 에 id=recreationLink · href=recreation.html');
    },
    8: needVideo(async () => {
      const page = await open();
      await pickFiles(page, [1, 2, 3, 4, 5, 6]);
      c.eq((await status(page)).trim(), '영상 6/6', "[영상] 6개 모두 고르면 '영상 6/6'");
      await pickFiles(page, [1, 2, 3, 4]);
      c.eq((await status(page)).trim(), `영상 4/6 · 없음: ${NAMES[4]}, ${NAMES[5]}`, '[영상] 4개만 고르면 빠진 게임 이름 표시');
    }),
    9: needVideo(async () => {
      const page = await open();
      await pickFiles(page, [1, 2]);
      await tid(page, 'recreation-card-1').click();
      const t0 = await vstate(page);
      c.ok(t0.src && t0.paused && t0.hidden && await tid(page, 'recreation-game-title').isVisible(), '[영상] 카드 클릭 → 처음엔 제목 화면만(영상은 붙어 있지만 숨김·멈춤)');
      await tid(page, 'recreation-game').click();
      await page.waitForFunction(() => { const v = document.querySelector('#rcVideo'); return v.getAttribute('src') && !v.paused && v.currentTime > 0; }, null, { timeout: 10000 });
      const a = await vstate(page);
      c.ok(a.src && !a.paused && !a.hidden && await tid(page, 'recreation-video').isVisible(), '[영상] 제목 화면을 한 번 더 클릭 → 영상 보이고 재생 시작');
      await key(page, 'ArrowRight');
      const b = await vstate(page);
      c.ok(b.src && b.src !== a.src && b.hidden && b.paused, '[영상] → 로 2번 게임: 새 영상이 붙고 다시 제목 화면부터');
      await key(page, 'Space');
      await page.waitForFunction(() => { const v = document.querySelector('#rcVideo'); return !v.hidden && !v.paused; }, null, { timeout: 10000 });
      c.ok(true, '[영상] 제목 화면에서 Space → 영상 재생');
      await key(page, 'ArrowRight');
      c.eq(await vstate(page), { src: null, paused: true, t: 0, hidden: true }, '[영상] 영상 없는 3번 게임: paused·src 비움·video 숨김');
      c.eq(await tid(page, 'recreation-video-toggle').isHidden(), true, '[영상] 영상 없는 게임에서는 전환 단추 숨음');
    }),
    10: needVideo(async () => {
      const page = await open();
      const bad = join(tmp, 'bad.mp4'); writeFileSync(bad, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 37 + 11) % 256)));
      await pickFiles(page, [1], bad);
      await tid(page, 'recreation-card-1').click();
      await tid(page, 'recreation-video-error').waitFor({ state: 'visible', timeout: 10000 });
      c.eq([await tid(page, 'recreation-video-error').isVisible(), await tid(page, 'recreation-video').isHidden(), (await title(page)).trim()], [true, true, NAMES[0]], '[영상] 깨진 mp4 → 오류 문구 보이고 제목 화면은 그대로');
    }),
    11: async () => {
      const page = await open();
      c.ok((await status(page)).includes('영상 폴더를 고르면'), '[영상없음] 표지 안내 문구');
      await tid(page, 'recreation-card-2').click();
      c.eq([await view(page), (await title(page)).trim(), await tid(page, 'recreation-video').isHidden(), await tid(page, 'recreation-video-error').isHidden()], ['game', NAMES[1], true, true], '[영상없음] 영상 안 골라도 게임 화면은 제목만 보임');
      await key(page, 'ArrowRight');
      c.eq((await state(page)).count, 'GAME 3 / 6', '[영상없음] → 넘기기 그대로 동작');
    },
    12: needVideo(async () => {
      for (const [w, h] of [[1280, 720], [1920, 1080]]) {
        const page = await open({ width: w, height: h });
        await pickFiles(page, [1, 2, 3, 4, 5, 6]);
        for (let i = 1; i <= 6; i++) {
          await tid(page, `recreation-card-${i}`).click();
          await tid(page, 'recreation-game').click();
          await page.waitForFunction(() => document.querySelector('#rcVideo').readyState >= 1, null, { timeout: 10000 });
          const m = await page.evaluate(() => { const d = document.documentElement, v = document.querySelector('#rcVideo').getBoundingClientRect(), t = document.querySelector('[data-testid="recreation-top"]').getBoundingClientRect(); return { sw: d.scrollWidth, sh: d.scrollHeight, iw: innerWidth, ih: innerHeight, shown: !document.querySelector('#rcVideo').hidden, vw: v.width, vtop: v.top, vbot: v.bottom, tbot: t.bottom }; });
          c.ok(m.shown && m.sw <= m.iw && m.sh <= m.ih, `[영상 ${w}×${h}] 게임 ${i} 영상 화면 스크롤 없음(${m.sw}×${m.sh} <= ${m.iw}×${m.ih})`);
          c.ok(m.vw >= m.iw * 0.9 && m.vtop >= m.tbot - 1 && m.vbot <= m.ih + 1, `[영상 ${w}×${h}] 게임 ${i} 영상 칸 폭 ${Math.round(m.vw)} >= 화면 폭 90%·헤더 아래(top ${Math.round(m.vtop)} >= ${Math.round(m.tbot)})·화면 안(bottom ${Math.round(m.vbot)} <= ${m.ih})`);
          await key(page, 'Escape');
        }
      }
    }),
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
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    await server.close();
    await db.end();
  }
}
