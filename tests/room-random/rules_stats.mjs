// 방 규칙(남녀 · 인원 고르게 · 임원 m1 · 디자인 f1 · 스키 나누기) 시험의 판정. DB 없이 node 만 있으면 됨.
// 사용: node tests/room-random/rules_stats.mjs ros.csv res.csv
//   ros.csv = scn,id,gender,ex,design,ski,pre   (시작 상황마다 명단 — tests/room-random/rules_helpers.sql 의 r.ros)
//   res.csv = scn,run,id,room                   (판마다 사람별 방 — r.res)
// supabase.sql 의 room_plan 과 따로 만든 잣대다: 방 없는 사람을 무리(남: 임원 스키·임원 그 밖·스키·그 밖 / 여: 디자인·그 밖)로 세어
// 방마다 몇 명씩 들어갈 수 있는 모든 경우(인원 모양도 직접 다 훑어 제곱합이 가장 작은 것)를 하나하나 늘어놓고,
// (인원 제곱합, m1·f1 밖 임원·디자인 수, 섞인 방 수)가 가장 작은 것만 남겨 사람 단위 배정 수로 정확한 확률을 낸다.
// 판정: 판마다 규칙 위반(남녀 섞임·방 없음·인원·임원/디자인·섞인 방이 최선이 아님) 0, 무리 안 사람마다 방 분포와
// 방별 무리 구성 분포가 정확한 확률과 같은지(카이제곱 p > 0.001). 하나라도 어긋나면 끝 코드 1.
import fs from 'node:fs';
import { gof, chiP } from './stats.mjs';

const ROOMS = { 남: ['m1', 'm2', 'm3', 'm4', 'm5'], 여: ['f1', 'f2'] };
const CATS = { 남: ['ES', 'ET', 'S', 'T'], 여: ['D', 'O'] };
const P_MIN = 0.001;
const csv = (f) => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(','));
const ros = {}, res = {};
for (const [scn, id, gender, ex, design, ski, pre] of csv(process.argv[2]))
  (ros[scn] ??= []).push({ id, gender, ex: ex === 't', design: design === 't', ski: ski === 't', pre: pre || null });
for (const [scn, run, id, room] of csv(process.argv[3])) ((res[scn] ??= {})[run] ??= {})[id] = room || null;

const cat = (g, p) => (g === '남' ? (p.ex ? (p.ski ? 'ES' : 'ET') : (p.ski ? 'S' : 'T')) : (p.design ? 'D' : 'O'));
const fact = [1]; for (let i = 1; i <= 60; i++) fact[i] = fact[i - 1] * i;

// 방별 무리 인원(정해진 사람 + 넣을 사람) → [인원 제곱합, 밖 임원·디자인, 섞인 방]
function score(g, tot) {
  const sizes = tot.map((r) => r.reduce((s, x) => s + x, 0));
  const sq = sizes.reduce((s, x) => s + x * x, 0);
  let xout = 0, mixed = 0;
  tot.forEach((r, k) => {
    if (g === '남') {
      if (k > 0) xout += r[0] + r[1];
      const sk = r[2] + (k > 0 ? r[0] : 0), nsk = r[3] + (k > 0 ? r[1] : 0);
      if (sk > 0 && nsk > 0) mixed++;
    } else if (k > 0) xout += r[0];
  });
  return [sq, xout, mixed];
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// 정확한 분포: 가능한 모든 '방 × 무리 인원' 표 가운데 점수가 가장 좋은 것들과 그 배정 수
function exact(g, fixed, F) {
  const nr = fixed.length, nc = F.length;
  const fc = fixed.map((r) => r.reduce((s, x) => s + x, 0));
  const n = fc.reduce((s, x) => s + x, 0) + F.reduce((s, x) => s + x, 0);
  // 인원 모양: 정해진 인원 이상, 합 n 인 모든 모양 가운데 제곱합이 가장 작은 것
  const shapes = []; let bestSq = Infinity;
  (function rec(k, left, acc) {
    if (k === nr - 1) { if (left >= fc[k]) { const s = [...acc, left]; const q = s.reduce((a, x) => a + x * x, 0); if (q < bestSq) { bestSq = q; shapes.length = 0; } if (q === bestSq) shapes.push(s); } return; }
    for (let v = fc[k]; v <= left; v++) rec(k + 1, left - v, [...acc, v]);
  })(0, n, []);
  const vecs = (sum, rem) => { const out = []; (function rec(c, left, acc) { if (c === nc - 1) { if (left <= rem[c]) out.push([...acc, left]); return; } for (let v = 0; v <= Math.min(left, rem[c]); v++) rec(c + 1, left - v, [...acc, v]); })(0, sum, []); return out; };
  let best = null; const opt = [];
  for (const sh of shapes) {
    (function rec(k, rem, rows) {
      if (k === nr) {
        const tot = rows.map((r, i) => r.map((x, c) => x + fixed[i][c]));
        const sc = score(g, tot);
        if (!best || cmp(sc, best) < 0) { best = sc; opt.length = 0; }
        if (cmp(sc, best) === 0) {
          let w = 1; for (let c = 0; c < nc; c++) { w *= fact[F[c]]; for (const r of rows) w /= fact[r[c]]; }
          opt.push({ key: JSON.stringify(rows), rows, w });
        }
        return;
      }
      for (const v of vecs(sh[k] - fc[k], rem)) rec(k + 1, rem.map((x, c) => x - v[c]), [...rows, v]);
    })(0, F, []);
  }
  const W = opt.reduce((s, o) => s + o.w, 0);
  for (const o of opt) o.p = o.w / W;
  return { best, opt };
}

let bad = 0;
for (const scn of Object.keys(ros)) {
  const runs = Object.values(res[scn] || {});
  const out = { scn, runs: runs.length };
  const viol = { gender: 0, none: 0, size: 0, xout: 0, mixed: 0 };
  let x2p = 0, dfp = 0, x2c = 0, dfc = 0;
  for (const g of ['남', '여']) {
    const rk = ROOMS[g], cats = CATS[g];
    const plan = ros[scn].filter((p) => p.gender === g && (!p.pre || rk.includes(p.pre)));
    const free = plan.filter((p) => !p.pre);
    const fixed = rk.map((r) => cats.map((c) => plan.filter((p) => p.pre === r && cat(g, p) === c).length));
    const F = cats.map((c) => free.filter((p) => cat(g, p) === c).length);
    const ex = exact(g, fixed, F);
    const tally = {};
    const per = Object.fromEntries(free.map((p) => [p.id, rk.map(() => 0)]));
    for (const room of runs) {
      let okRoom = true;
      for (const p of free) {
        const r = room[p.id];
        if (!r) { viol.none++; okRoom = false; } else if (!rk.includes(r)) { viol.gender++; okRoom = false; } else per[p.id][rk.indexOf(r)]++;
      }
      if (!okRoom) continue;
      const rows = rk.map((r) => cats.map((c) => free.filter((p) => room[p.id] === r && cat(g, p) === c).length));
      const sc = score(g, rows.map((r, i) => r.map((x, c) => x + fixed[i][c])));
      if (sc[0] !== ex.best[0]) viol.size++;
      else if (sc[1] !== ex.best[1]) viol.xout++;
      else if (sc[2] !== ex.best[2]) viol.mixed++;
      const key = JSON.stringify(rows); tally[key] = (tally[key] || 0) + 1;
    }
    // 무리 안 사람마다 방 분포(기대 = 그 방에 들어가는 그 무리 인원의 평균 / 무리 인원)
    for (const p of free) {
      const c = cats.indexOf(cat(g, p));
      const prob = rk.map((_, k) => ex.opt.reduce((s, o) => s + o.p * o.rows[k][c], 0) / F[c]);
      const t = gof(per[p.id], prob); x2p += t.x2; dfp += t.df;
    }
    // 방별 무리 구성 분포
    const keys = ex.opt.map((o) => o.key);
    const t = gof(keys.map((k) => tally[k] || 0), ex.opt.map((o) => o.p)); x2c += t.x2; dfc += t.df;
    out[g] = { best: { 제곱합: ex.best[0], 밖: ex.best[1], 섞인방: ex.best[2] }, 구성수: ex.opt.length };
    if (g === '남' && scn === 'main') {
      // 어느 방이 섞인 방인지(m2~m5 고르게)
      const mixedAt = rk.map(() => 0);
      for (const room of runs) rk.forEach((r, k) => { const ps = plan.filter((p) => (p.pre || room[p.id]) === r && !(k === 0 && p.ex)); if (ps.some((p) => p.ski) && ps.some((p) => !p.ski)) mixedAt[k]++; });
      out['섞인 방 위치(m1~m5)'] = mixedAt;
    }
  }
  out.위반 = viol;
  out['사람×방'] = { x2: +x2p.toFixed(1), df: dfp, p: +chiP(x2p, dfp).toFixed(3) };
  out['방 구성'] = { x2: +x2c.toFixed(1), df: dfc, p: dfc > 0 ? +chiP(x2c, dfc).toFixed(3) : 1 };
  const v = Object.values(viol).reduce((s, x) => s + x, 0);
  const ok = v === 0 && runs.length > 0 && (dfp === 0 || out['사람×방'].p > P_MIN) && (dfc === 0 || out['방 구성'].p > P_MIN);
  if (!ok) bad++;
  console.log(`${ok ? 'OK' : 'NG'} ${JSON.stringify(out)}`);
}
process.exit(bad ? 1 : 0);
