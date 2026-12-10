// 견본 명단(지어낸 29명: 남 20·여 9, 부서 6, 임원 4). 이름은 모두 '견본○'꼴이라 실명이 아님이 분명하다.
// 사용: node seed.mjs [--picked] [--no-gender] [--rules]   (DB 가 떠 있어야 함: node run.mjs db-up)
//   --rules: 새 방 규칙 구성(남 20 = 임원 4·스키 10·휴식 6, 여 8 = 디자인 4·기타 4, 모두 지어낸 28명) + 설정(room_exec·room_design_dept)
import { ADMIN_CODE, connect } from './db.mjs';

const SYL = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고'.split(''); // 29글자
const DEPTS = ['시험영업부', '시험개발부', '시험생산부', '시험품질부', '시험관리부', '시험기획부'];
const TITLES = ['대표이사', '상무', '이사', '전무', '부장', '부장', '차장', '차장', '과장', '과장', '대리', '대리', '사원'];
const EXEC_IDX = new Set([0, 1, 2, 3]); // 임원(대표이사·상무·이사·전무)

export function roster({ noGender = false } = {}) {
  return SYL.map((s, i) => ({
    name: `견본${s}`,
    dept: DEPTS[i % DEPTS.length],
    title: EXEC_IDX.has(i) ? TITLES[i] : TITLES[4 + ((i - 4) % 9)],
    gender: i % 3 === 2 && i < 27 ? '여' : '남', // 여 9명(i=2,5,…,26), 나머지 남 20명
  })).map((p, i, a) => (noGender && i === a.length - 1 ? { ...p, gender: null } : p));
}

/** 명단을 비우고(되돌리기 기록 포함, id 도 1부터) 견본 29명을 다시 넣는다 */
export async function resetRoster(c, opts = {}) {
  await c.query('truncate public.people, public.people_log restart identity');
  await c.query("delete from public.config where key in ('schedule', 'room_exec', 'room_design_dept', 'team_exclude')");
  if (opts.rules) return seedRules(c);
  const rows = roster(opts);
  for (const p of rows) {
    await c.query('insert into public.people (dept, name, title, gender) values ($1,$2,$3,$4)', [p.dept, p.name, p.title, p.gender]);
  }
  if (opts.picked) await applyPicked(c);
  return rows.length;
}

/** 새 방 규칙 시험용 28명: 남 20 = 임원 4(시험본부)·스키 10·휴식 6, 여 8 = 디자인 4(시험디자인부)·기타 4. 임원 id·디자인 부서는 config 에 넣음 */
async function seedRules(c) {
  const ins = async (dept, name, title, gender, activity) => Number((await c.query(
    'insert into public.people (dept, name, title, gender, activity) values ($1,$2,$3,$4,$5) returning id', [dept, name, title, gender, activity])).rows[0].id);
  let i = 0;
  const nm = () => `견본${SYL[i++]}`;
  const exec = [];
  for (const t of ['대표이사', '상무', '이사', '전무']) exec.push(await ins('시험본부', nm(), t, '남', i % 2 ? 'ski' : 'rest'));
  for (let k = 0; k < 10; k++) await ins(DEPTS[k % 6], nm(), '사원', '남', 'ski');
  for (let k = 0; k < 6; k++) await ins(DEPTS[k % 6], nm(), '사원', '남', 'rest');
  for (let k = 0; k < 4; k++) await ins('시험디자인부', nm(), '사원', '여', k % 2 ? 'ski' : 'rest');
  for (let k = 0; k < 4; k++) await ins('시험관리부', nm(), '사원', '여', k % 2 ? 'ski' : 'rest');
  await c.query("insert into public.config (key, value) values ('room_exec', $1), ('room_design_dept', '시험디자인부')", [JSON.stringify(exec)]);
  return i;
}

/** "일부는 이미 뽑은 상태": id 1~12 는 팀·조식, 1~10 중 성별 있는 사람은 방, 1~8 은 점심, 1~6 은 자유시간.
 *  (팀 균형을 맞춘 게 아니라 화면 시험용으로 직접 채운 값) */
export async function applyPicked(c) {
  await c.query(`
    update public.people set
      team = (array['red','blue','yellow','green'])[1 + (id - 1) % 4], picked_at = now() - (13 - id) * interval '1 minute'
    where id <= 12;
    update public.people set menu = (array['ugeoji','hwangtae'])[1 + id % 2] where id <= 12;
    update public.people set lunch = (array['plain','spicy'])[1 + id % 2] where id <= 8;
    update public.people set activity = (array['ski','rest'])[1 + id % 2] where id <= 6;
    update public.people set room = case when gender = '남' then (array['m1','m2','m3','m4','m5'])[1 + id % 5]
                                         else (array['f1','f2'])[1 + id % 2] end
    where id <= 10 and gender is not null;`);
}

export const CARS = [{ id: 'car1', name: '1호차', label: '견본 문구', driver: 29 }, { id: 'car2', name: '2호차', label: '' }]; // 운전자: 견본고(id 29)

/** seed --picked(팀·아침 12명, 방 10명, 점심 8명, 자유시간 6명) + 차량 목록·운전자(견본고) + 차량 손님 5명(id 1~5). 관리자 페이지 시험이 "여섯 항목이 다 찬 상태"로 씀 */
export async function fillWithCars(c, opts = {}) {
  await resetRoster(c, { picked: true, ...opts });
  await c.query('select public.admin_set_cars($1, $2::jsonb)', [ADMIN_CODE, JSON.stringify(CARS)]);
  await c.query("update public.people set car = case when id % 2 = 0 then 'car1' else 'car2' end, car_at = now() - (10 - id) * interval '1 second' where id <= 5");
}

/** 명단 전체(칸별 비교용) / 시험이 건드리면 안 되는 설정 / 칸이 채워진 사람 수 / 두 명단의 차이(ignore 칸은 보지 않음, 같으면 []) */
export const peopleRows = async (c) => (await c.query(
  `select id, dept, name, title, gender, is_exec, team, picked_at::text, menu, room, activity, lunch, car, car_at::text from public.people order by id`)).rows;
export const configRows = async (c) => Object.fromEntries((await c.query(
  `select key, value from public.config where key in ('cars', 'schedule', 'admin_code', 'team_exclude') order by key`)).rows.map((r) => [r.key, r.value]));
export const filled = (rs, cols) => rs.filter((r) => cols.some((k) => r[k] != null)).length;
export function diff(a, b, ignore = []) {
  const out = [];
  if (a.length !== b.length) out.push(`인원 ${a.length} → ${b.length}`);
  for (const x of a) {
    const y = b.find((r) => r.id === x.id);
    if (!y) { out.push(`${x.id} 사라짐`); continue; }
    for (const k of Object.keys(x)) if (!ignore.includes(k) && String(x[k]) !== String(y[k])) out.push(`${x.id}.${k}: ${x[k]} → ${y[k]}`);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = new Set(process.argv.slice(2));
  const c = await connect();
  try {
    const n = await resetRoster(c, { picked: a.has('--picked'), noGender: a.has('--no-gender'), rules: a.has('--rules') });
    console.log(`견본 명단 ${n}명을 넣었어요.${a.has('--picked') ? ' (일부 뽑은 상태)' : ''}${a.has('--no-gender') ? ' (성별 없는 1명 포함)' : ''}${a.has('--rules') ? ' (방 규칙 구성: 남 20·여 8 + 설정)' : ''}`);
  } finally { await c.end(); }
}
