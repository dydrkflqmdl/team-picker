// node run.mjs all [--full] [-j N] [묶음 이름...]
// 브라우저 묶음 11개(node run.mjs <묶음>)와 DB 셸 시험 6개를 자식 프로세스로 동시에 돌린다.
//  - 묶음마다 DB 데이터 폴더(PGTEST_DATA)·DB 포트(PGTEST_PORT)·대리 서버 포트(TEST_SERVER_PORT)·임시 폴더(TMPDIR)를 따로 준다.
//    폴더는 tests/.out/all/<묶음>/ (끝나면 지움), 로그는 tests/.out/all/<묶음>.log (gitignore). 실패한 묶음의 로그는 <묶음>.failed-<시각>.log 로도 남긴다.
//  - 하나가 실패해도 나머지는 끝까지 돈다. 끝에 묶음별 결과·시간 표, 실패한 묶음의 로그 경로. 하나라도 실패하면 끝 코드 1.
//  - --full: 셸 시험에 FULL=1(통계 판 수를 수천 번으로). -j N: 동시에 돌릴 수(기본: CPU 수의 절반, 최대 묶음 수).
//  - 정리: 자식은 각자 프로세스 그룹으로 띄우고(터미널 Ctrl-C 는 이 프로세스만 받음), 끝·실패·Ctrl-C 모두에서
//    남은 자식 그룹을 끄고(SIGTERM → 5초 뒤 SIGKILL) 묶음 폴더 아래 postmaster.pid 가 남은 postgres 를 pg_ctl 로 끈다.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(HERE, '.out', 'all');
const PG_CTL = join(process.env.PGBIN || '/opt/homebrew/bin', 'pg_ctl');
// 처음 돌릴 때의 순서(오래 걸리는 것 먼저). 한 번 돌고 나면 지난번 걸린 시간(times.json) 순서
// 세 번째 값: 시나리오를 몇 몫으로 나눠 따로 돌릴지(TEST_SHARD=k/n, draw.mjs·score.mjs). 'draw' 로 고르면 draw.1~draw.3 이 다 돎
const JOBS = {
  draw: ['node', 'draw', 3], score: ['node', 'score', 2], 'rules-db': ['sh', 'room-random/rules_test.sh'], 'shuffle-db': ['sh', 'admin_shuffle_db_test.sh'],
  admin: ['node', 'admin'], 'car-db': ['sh', 'car_db_test.sh'], shuffle: ['node', 'shuffle'],
  reset: ['node', 'reset'], timer: ['node', 'timer'], chosung: ['node', 'chosung'], recreation: ['node', 'recreation'], 'visit-db': ['sh', 'visit_db_test.sh'], smoke: ['node', 'smoke'],
  dashboard: ['node', 'dashboard'], tables: ['node', 'tables'], 'open-db': ['sh', 'open_db_test.sh'], 'chosung-db': ['sh', 'chosung_db_test.sh'],
};

const TASKS = Object.fromEntries(Object.entries(JOBS).flatMap(([n, [kind, target, parts = 1]]) => (parts > 1
  ? Array.from({ length: parts }, (_, i) => [`${n}.${i + 1}`, { base: n, kind, target, shard: `${i + 1}/${parts}` }])
  : [[n, { base: n, kind, target }]])));

const portFree = (p) => new Promise((res) => {
  const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true)));
  s.listen(p, '127.0.0.1');
});

/** dir 아래(깊이 4까지) postmaster.pid 가 있는 postgres 를 끈다. 끈 폴더 수 */
function stopPostgresUnder(dir, depth = 0) {
  if (depth > 4 || !existsSync(dir)) return 0;
  if (existsSync(join(dir, 'postmaster.pid'))) {
    spawnSync(PG_CTL, ['-D', dir, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
    return 1;
  }
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) n += stopPostgresUnder(join(dir, e.name), depth + 1);
  return n;
}

const secs = (ms) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`; };

export async function runAll(args) {
  const full = args.includes('--full');
  let limit = 0;
  const names = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-j' || a === '--jobs') limit = Number(args[++i]);
    else if (/^-j\d+$/.test(a)) limit = Number(a.slice(2));
    else if (a !== '--full') names.push(a);
  }
  const bad = names.filter((n) => !JOBS[n] && !TASKS[n]);
  if (bad.length || (limit && !(limit >= 1))) {
    console.error(`모르는 묶음·옵션: ${bad.join(' ') || '-j ' + limit}\n묶음: ${Object.keys(JOBS).join(' ')}`);
    return 2;
  }
  let todo = Object.keys(TASKS).filter((n) => !names.length || names.includes(n) || names.includes(TASKS[n].base));
  const timesFile = join(OUT, 'times.json');
  const last = existsSync(timesFile) ? JSON.parse(readFileSync(timesFile, 'utf8')) : {};
  todo = todo.map((n, i) => [n, last[n] ?? -i]).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  limit = Math.min(todo.length, limit || Math.max(2, Math.floor((os.availableParallelism?.() || os.cpus().length) / 2)));

  mkdirSync(OUT, { recursive: true });
  const used = new Set();
  let nextPort = Number(process.env.ALL_PORT_BASE || 54400);
  // 후보를 먼저 가져간 뒤 확인(동시에 불려도 같은 후보를 같이 확인하거나, 확인 안 한 번호를 돌려주지 않게)
  const takePort = async () => { for (;;) { const p = nextPort++; if (!used.has(p) && await portFree(p)) { used.add(p); return p; } } };

  const results = new Map(); // 이름 → { ok, ms, code, log }
  const running = new Map(); // 이름 → child
  let aborting = false;
  const t0 = Date.now();
  console.log(`전체 시험: ${todo.length}개(draw·score 는 몇 몫으로 나눔), 동시에 ${limit}개까지${full ? ', --full(통계 판 수 수천 번)' : ''}. 로그: ${relative(process.cwd(), OUT) || '.'}/<묶음>.log`);

  async function start(name) {
    const { kind, target, shard } = TASKS[name];
    const work = join(OUT, name);
    stopPostgresUnder(work); rmSync(work, { recursive: true, force: true });
    mkdirSync(join(work, 'tmp'), { recursive: true });
    const env = { ...process.env };
    if (kind === 'node') Object.assign(env, { PGTEST_DATA: join(work, 'pgdata'), PGTEST_PORT: String(await takePort()), TEST_SERVER_PORT: String(await takePort()) });
    else env.TMPDIR = join(work, 'tmp'); // 셸 시험은 mktemp 로 임시 클러스터를 여기 만듦 → 중단돼도 이 아래만 찾아 끄면 됨
    if (full) env.FULL = '1';
    if (shard) env.TEST_SHARD = shard;
    const log = join(OUT, `${name}.log`);
    const fd = openSync(log, 'w');
    const [cmd, argv] = kind === 'node' ? [process.execPath, [join(HERE, 'run.mjs'), target]] : ['bash', [join(HERE, target)]];
    const child = spawn(cmd, argv, { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    const began = Date.now();
    running.set(name, child);
    console.log(`  시작 ${name}${env.PGTEST_PORT ? ` (DB ${env.PGTEST_PORT} · 서버 ${env.TEST_SERVER_PORT})` : ''}`);
    return new Promise((res) => {
      child.on('exit', (code, signal) => {
        running.delete(name);
        const left = stopPostgresUnder(work);
        rmSync(work, { recursive: true, force: true });
        const ok = code === 0;
        const status = ok ? '통과' : aborting ? '중단' : '실패';
        // 실패 로그는 다음 실행이 <묶음>.log 를 덮어써도 남게 시각을 붙여 따로 둔다
        const kept = ok || aborting ? log : join(OUT, `${name}.failed-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
        if (kept !== log) copyFileSync(log, kept);
        results.set(name, { ok, status, ms: Date.now() - began, code: code ?? signal, log: kept, left });
        console.log(`  ${status} ${name} (${secs(Date.now() - began)})${left ? ` · 남아 있던 postgres ${left}개를 끔` : ''}`);
        res();
      });
    });
  }

  const killAll = (sig) => { for (const c of running.values()) { try { process.kill(-c.pid, sig); } catch {} } };
  const onSignal = () => {
    if (aborting) return;
    aborting = true;
    console.log('\n중단: 돌고 있는 묶음을 끄는 중…');
    killAll('SIGTERM');
    setTimeout(() => killAll('SIGKILL'), 5000).unref();
  };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);

  const queue = [...todo];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (queue.length && !aborting) await start(queue.shift());
  }));
  // 혹시 남은 것(중단 도중 등)까지 정리
  killAll('SIGKILL');
  for (const n of todo) { stopPostgresUnder(join(OUT, n)); }

  if (!aborting) writeFileSync(timesFile, JSON.stringify({ ...last, ...Object.fromEntries([...results].map(([n, r]) => [n, r.ms])) }, null, 1));
  const w = Math.max(...todo.map((n) => n.length));
  console.log(`\n${'묶음'.padEnd(w)}  결과  걸린 시간`);
  for (const n of todo) {
    const r = results.get(n);
    console.log(`${n.padEnd(w + 2)}  ${r ? r.status : '안 함'}  ${r ? secs(r.ms) : '-'}`);
  }
  const failed = todo.filter((n) => !results.get(n)?.ok);
  console.log(`전체 ${secs(Date.now() - t0)} (동시에 ${limit}개)`);
  if (failed.length) {
    console.log(`\n${aborting ? '중단됨' : '실패'}: ${failed.join(', ')}`);
    for (const n of failed) if (results.get(n)) console.log(`  ${n}: ${relative(process.cwd(), results.get(n).log)}`);
  } else console.log('\n모두 통과');
  return aborting ? 130 : failed.length ? 1 : 0;
}
