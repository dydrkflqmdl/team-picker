// 방 규칙(남녀 따로 · 같은 성별 안에서 인원 고르게 · 나머지 무작위) 시험의 판정. DB 없이 node 만 있으면 됨.
// 사용: node tests/room-random/rules_stats.mjs ros.csv res.csv
//   ros.csv = scn,id,gender,pre   (시작 상황마다 명단 — tests/room-random/rules_helpers.sql 의 r.ros)
//   res.csv = scn,run,id,room     (판마다 사람별 방 — r.res)
// supabase.sql 의 pick_room 과 따로 만든 잣대다: 성별마다 방 인원 모양(정해진 인원 이상, 합 = 그 성별 사람 수)을 직접 다 훑어
// 제곱합이 가장 작은 것만 남기고, 모양마다 사람 배정 수(다항계수)로 정확한 확률을 낸다.
// 판정: 판마다 위반(남녀 섞임·방 없음·가장 고른 인원이 아님) 0, 사람마다 방 분포와 방 인원 모양 분포가
// 정확한 확률과 같은지(카이제곱 p > 0.001). 하나라도 어긋나면 끝 코드 1.
import fs from 'node:fs';
import { gof, chiP } from './stats.mjs';

const ROOMS = { 남: ['m1', 'm2', 'm3', 'm4', 'm5'], 여: ['f1', 'f2'] };
const P_MIN = 0.001;
const csv = (f) => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(','));
const ros = {}, res = {};
for (const [scn, id, gender, pre] of csv(process.argv[2])) (ros[scn] ??= []).push({ id, gender, pre: pre || null });
for (const [scn, run, id, room] of csv(process.argv[3])) ((res[scn] ??= {})[run] ??= {})[id] = room || null;

const fact = [1]; for (let i = 1; i <= 60; i++) fact[i] = fact[i - 1] * i;
const sumsq = (a) => a.reduce((s, x) => s + x * x, 0);

// 정확한 분포: 가장 고른 인원 모양들과 각 모양의 확률(사람 배정 수 = nfree! / Π(넣는 인원)!)
function exact(fc, nfree) {
  const nr = fc.length, n = fc.reduce((s, x) => s + x, 0) + nfree;
  let bestSq = Infinity; const opt = [];
  (function rec(k, left, acc) {
    if (k === nr - 1) {
      if (left < fc[k]) return;
      const sh = [...acc, left], q = sumsq(sh);
      if (q < bestSq) { bestSq = q; opt.length = 0; }
      if (q === bestSq) opt.push({ sh, w: sh.reduce((w, x, i) => w / fact[x - fc[i]], fact[nfree]) });
      return;
    }
    for (let v = fc[k]; v <= left; v++) rec(k + 1, left - v, [...acc, v]);
  })(0, n, []);
  const W = opt.reduce((s, o) => s + o.w, 0);
  for (const o of opt) o.p = o.w / W;
  return { bestSq, opt };
}

let bad = 0;
for (const scn of Object.keys(ros)) {
  const runs = Object.values(res[scn] || {});
  const out = { scn, runs: runs.length };
  const viol = { gender: 0, none: 0, size: 0 };
  let x2p = 0, dfp = 0, x2c = 0, dfc = 0;
  for (const g of ['남', '여']) {
    const rk = ROOMS[g];
    const plan = ros[scn].filter((p) => p.gender === g && (!p.pre || rk.includes(p.pre)));  // 다른 성별 방에 먼저 넣은 사람은 뺌
    const free = plan.filter((p) => !p.pre);
    if (!free.length) continue;
    const fc = rk.map((r) => plan.filter((p) => p.pre === r).length);
    const ex = exact(fc, free.length);
    const tally = {}, per = Object.fromEntries(free.map((p) => [p.id, rk.map(() => 0)]));
    let spread = 0;
    for (const room of runs) {
      let okRoom = true;
      for (const p of free) {
        const r = room[p.id];
        if (!r) { viol.none++; okRoom = false; } else if (!rk.includes(r)) { viol.gender++; okRoom = false; } else per[p.id][rk.indexOf(r)]++;
      }
      if (!okRoom) continue;
      const sh = rk.map((r, k) => fc[k] + free.filter((p) => room[p.id] === r).length);
      if (sumsq(sh) !== ex.bestSq) viol.size++;
      spread = Math.max(spread, Math.max(...sh) - Math.min(...sh));
      const key = JSON.stringify(sh); tally[key] = (tally[key] || 0) + 1;
    }
    // 사람마다 방 분포(기대 = 그 방에 넣는 인원의 평균 / 방 없는 사람 수 — 같은 성별 안에서 누구나 같음)
    const prob = rk.map((_, k) => ex.opt.reduce((s, o) => s + o.p * (o.sh[k] - fc[k]), 0) / free.length);
    for (const p of free) { const t = gof(per[p.id], prob); x2p += t.x2; dfp += t.df; }
    // 방 인원 모양 분포(어느 방이 한 명 더인지)
    const t = gof(ex.opt.map((o) => tally[JSON.stringify(o.sh)] || 0), ex.opt.map((o) => o.p)); x2c += t.x2; dfc += t.df;
    out[g] = { 모양: ex.opt.map((o) => o.sh.join('·')).slice(0, 3).join(' | ') + (ex.opt.length > 3 ? ` 외 ${ex.opt.length - 3}` : ''), 최대차이: spread };
  }
  out.위반 = viol;
  out['사람×방'] = { x2: +x2p.toFixed(1), df: dfp, p: dfp > 0 ? +chiP(x2p, dfp).toFixed(3) : 1 };
  out['인원 모양'] = { x2: +x2c.toFixed(1), df: dfc, p: dfc > 0 ? +chiP(x2c, dfc).toFixed(3) : 1 };
  const v = Object.values(viol).reduce((s, x) => s + x, 0);
  const ok = v === 0 && runs.length > 0 && out['사람×방'].p > P_MIN && out['인원 모양'].p > P_MIN;
  if (!ok) bad++;
  console.log(`${ok ? 'OK' : 'NG'} ${JSON.stringify(out)}`);
}
process.exit(bad ? 1 : 0);
