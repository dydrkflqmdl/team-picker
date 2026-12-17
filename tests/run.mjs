// 한 곳에서 모든 명령: node run.mjs <명령> [옵션]
//   db-up        postgres 시작 + supabase.sql 적용(DB 를 새로 만듦)
//   db-down      postgres 끄기
//   seed [--picked] [--no-gender]   견본 명단 다시 넣기
//   server [포트]                   대리 서버(Ctrl-C 로 끔)
//   dev          db-up + seed(+옵션) + server 를 한 번에 띄워 두고 Ctrl-C 로 전부 정리
//   draw [번호...]  발표용 뽑기 화면(draw.html) 통합 시험(DB 올리기 → 시나리오 → 끄기)
//   score [번호...] 발표용 점수판(score.html) 통합 시험(DB 올리기 → 시나리오 → 끄기)
//   smoke [번호...] DB 올리기 → 명단 → 서버 → 브라우저 시험(+참가자 차량 화면 시나리오 1~3) → 정리(DB 끄기)까지 한 번에. 번호를 주면 그 차량 화면 시나리오만
//   reset        관리자 페이지 초기화 칸 통합 시험(DB 올리기 → 시나리오 → 끄기)
//   timer [번호...] 스톱워치·타이머 화면(timer.html·timer.js: 비밀번호 없이 열림, DB 안 씀 → [스톱워치][타이머] 탭·mp3 브금(가짜 audio, 파일 없음 시나리오만 404)) 화면 시험(DB 올리기 → 시나리오 → 끄기)
//   chosung [번호...] 초성 게임 화면(chosung.html·chosung.js: 비밀번호 없이 열림, open_chosung_list 로 읽기만 → 초성만·힌트·정답+폭죽·이전/다음·화면 크기) 시험(DB 올리기 → 시나리오 → 끄기)
//   recreation [번호...] 레크리에이션 발표 화면(recreation.html·recreation.js: 비밀번호 없이 열림, DB 안 씀 → 표지 카드 6개·카드 이름 한 줄·게임 화면·키보드 넘기기·Esc·화면 크기·board.html 링크·영상 연결/재생/오류·영상 칸 폭 90% 이상(ffmpeg 로 만든 임시 mp4, 없으면 건너뜀)) 시험(DB 올리기 → 시나리오 → 끄기)
//   shuffle      관리자 페이지 자동 섞기(팀·방·탑승 차량 × 안 뽑은 사람만·전부 새로)와 아침 메뉴 초기화(admin_clear('menu')) 시험
//   dashboard    팀·방 대시보드(dashboard.html) 시험(명단·미배정·갱신·한 화면·전체 화면·390px)
//   tables       강의 테이블 배정(tables.html) 시험(배정표 없음·7테이블+강사·스크린 4×2·색·DB 그대로·틀린 모양·한 화면·전체 화면·읽기 실패·링크)
//   all [--full] [-j N] [묶음...]  브라우저 묶음 10개 + DB 셸 시험 6개를 동시에(묶음마다 DB·포트 따로, 로그 tests/.out/all/). all.mjs 참고
//   admin        관리자 페이지를 참가자 화면에 맞춘 것 시험(차량 열·분류 단추·엑셀 열·마감 안내·발표용 링크·프로젝터 보기·390px·칸 통일·칸 순서·열림 기억·초성 게임 칸)
import { ADMIN_CODE, dbStop, dbUp, connect, PORT, isRunning } from './db.mjs';
import { resetRoster } from './seed.mjs';
import { startServer } from './server.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = new Set(rest);
const seedOpts = { picked: flags.has('--picked'), noGender: flags.has('--no-gender') };

async function seed() {
  const c = await connect();
  try { return await resetRoster(c, seedOpts); } finally { await c.end(); }
}

switch (cmd) {
  case 'db-up': {
    const warn = await dbUp();
    console.log(`postgres 127.0.0.1:${PORT} 준비됨(DB draw_test, 관리자 비밀번호 ${ADMIN_CODE}).`);
    if (warn) console.log('supabase.sql 적용 중 안내:\n' + warn);
    break;
  }
  case 'db-down':
    dbStop(); console.log('postgres 끔.'); break;
  case 'seed':
    console.log(`견본 명단 ${await seed()}명 넣음`, seedOpts); break;
  case 'server': {
    if (!isRunning()) { console.error('DB 가 꺼져 있어요: node run.mjs db-up'); process.exit(1); }
    const s = await startServer({ port: rest[0] && !rest[0].startsWith('--') ? Number(rest[0]) : undefined });
    console.log(`대리 서버 ${s.url}  Ctrl-C 로 끔`);
    const bye = async () => { await s.close(); process.exit(0); };
    process.on('SIGINT', bye); process.on('SIGTERM', bye);
    break;
  }
  case 'dev': {
    await dbUp(); await seed();
    const s = await startServer();
    console.log(`준비됨: ${s.url}/index.html , ${s.url}/board.html (비밀번호 ${ADMIN_CODE})  Ctrl-C 로 서버·DB 끔`);
    const bye = async () => { await s.close(); dbStop(); process.exit(0); };
    process.on('SIGINT', bye); process.on('SIGTERM', bye);
    break;
  }
  case 'smoke': {
    const { smoke } = await import('./smoke.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 연기 시험'); await smoke(rest.filter((x) => /^\d+$/.test(x))); ok = true;
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'draw': { // 발표용 뽑기 화면 통합 시험: node run.mjs draw [시나리오 번호 ...]
    const { drawTests } = await import('./draw.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 발표용 뽑기 화면 시험'); ok = (await drawTests(rest.filter((x) => /^\d+(\.\d+)?$/.test(x)))).ok;
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'score': { // 발표용 점수판 통합 시험: node run.mjs score [시나리오 번호 ...]
    const { scoreTests } = await import('./score.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 발표용 점수판 시험'); ok = (await scoreTests(rest.filter((x) => /^\d+(\.\d+)?$/.test(x)))).ok;
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'reset': { // 관리자 페이지 초기화 칸 시험(전체·항목별 초기화, 확인 한 번, 마감 문구, 참가자 화면, 중간 실패 뒤 이어서)
    const { resetTests } = await import('./reset.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 초기화 시험'); const r = await resetTests(); ok = r.ok; console.log(`  확인 ${r.pass}개`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'admin': { // 관리자 페이지 정렬 시험(한눈에 보기 차량·분류 단추·엑셀 열·마감 안내 네 칸·방/팀 안내와 링크·프로젝터 보기·390px)
    const { adminAlignTests } = await import('./admin_align.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 관리자 페이지 정렬 시험'); const r = await adminAlignTests(); ok = r.ok; console.log(`  확인 ${r.pass}개`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'shuffle': { // 관리자 페이지 자동 섞기 시험(이름·자리·확인·결과 안내·다른 항목 불변·마감 뒤·건너뜀·0명·잠금·실패·예전 DB·아침 메뉴 초기화·390px)
    const { shuffleTests } = await import('./admin_shuffle.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 자동 섞기 시험'); const r = await shuffleTests(); ok = r.ok; console.log(`  확인 ${r.pass}개`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'timer': { // 스톱워치·타이머 화면(timer.html) 시험: node run.mjs timer [시나리오 번호 ...]
    const { timerTests } = await import('./timer.mjs');
    let ok = false;
    const t0 = Date.now();
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 스톱워치·타이머 시험'); const r = await timerTests(rest.filter((x) => /^\d+$/.test(x))); ok = r.ok; console.log(`  확인 ${r.pass}개${r.failed.length ? ' · 실패: ' + r.failed.join(', ') : ''} (${((Date.now() - t0) / 1000).toFixed(0)}초)`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'chosung': { // 초성 게임 화면(chosung.html) 시험: node run.mjs chosung [시나리오 번호 ...]
    const { chosungTests } = await import('./chosung.mjs');
    let ok = false;
    const t0 = Date.now();
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 초성 게임 시험'); const r = await chosungTests(rest.filter((x) => /^\d+$/.test(x))); ok = r.ok; console.log(`  확인 ${r.pass}개${r.failed.length ? ' · 실패: ' + r.failed.join(', ') : ''} (${((Date.now() - t0) / 1000).toFixed(0)}초)`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'recreation': { // 레크리에이션 발표 화면(recreation.html) 시험: node run.mjs recreation [시나리오 번호 ...]
    const { recreationTests } = await import('./recreation.mjs');
    let ok = false;
    const t0 = Date.now();
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 레크리에이션 시험'); const r = await recreationTests(rest.filter((x) => /^\d+$/.test(x))); ok = r.ok; console.log(`  확인 ${r.pass}개${r.failed.length ? ' · 실패: ' + r.failed.join(', ') : ''} (${((Date.now() - t0) / 1000).toFixed(0)}초)`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'dashboard': { // 팀·방 대시보드(dashboard.html) 시험
    const { dashboardTests } = await import('./dashboard.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 팀·방 대시보드 시험'); const r = await dashboardTests(); ok = r.ok; console.log(`  확인 ${r.pass}개`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'tables': { // 강의 테이블 배정(tables.html) 시험
    const { tablesTests } = await import('./tables.mjs');
    let ok = false;
    try {
      console.log('[1/2] 로컬 DB 올리기'); const warn = await dbUp(); if (warn) console.log('  안내: ' + warn.split('\n').join('\n  '));
      console.log('[2/2] 강의 테이블 배정 시험'); const r = await tablesTests(); ok = r.ok; console.log(`  확인 ${r.pass}개`);
    } catch (e) { console.error('실패:', e.stack || e); }
    finally { dbStop(); console.log('postgres 끔.'); }
    console.log(ok ? '통과' : '실패');
    process.exit(ok ? 0 : 1);
  }
  case 'all': { // 전체를 동시에: node run.mjs all [--full] [-j N] [묶음 이름...]
    const { runAll } = await import('./all.mjs');
    process.exit(await runAll(rest));
  }
  default:
    console.log('사용법: node run.mjs <db-up|db-down|seed|server|dev|smoke|draw|score|reset|admin|shuffle|timer|chosung|recreation|dashboard|tables> [--picked] [--no-gender]  |  node run.mjs all [--full] [-j N] [묶음...]'); process.exit(cmd ? 1 : 0);
}
