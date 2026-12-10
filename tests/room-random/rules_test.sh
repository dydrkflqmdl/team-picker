#!/bin/bash
# 방 규칙(남녀 따로 · 같은 성별 안에서 인원 고르게(차이 1명 이내) · 나머지 무작위) DB 시험.
# 로컬 임시 Postgres 에서만 돈다(운영 DB·인터넷에 닿지 않음). tests/admin_shuffle_db_test.sh 와 같은 방식으로 클러스터를 만들고 지운다.
#
# 돌리기:  bash tests/room-random/rules_test.sh          (저장소 맨 위에서. 기본은 판 수 수백 번으로 빠르게)
#   FULL=1 이면 판 수 수천 번(PR 직전·node tests/run.mjs all --full).  Postgres 도구 위치가 다르면 PG_BIN=/경로/bin
#
# 견본 명단(사람 이름 '견본01'…, 부서·직급·자유시간도 견본 값): 남 20·여 8 과 그 변형(남 21·여 9, 남 3·여 1).
# 한 명씩 무작위 순서로 pick_room 을 부르는 판(과 admin_shuffle)을 시작 상황마다 수백~수천 번 돌려 rules_stats.mjs 로 판정한다:
#   위반(남녀 섞임·방 없음·가장 고른 인원 아님) 0, 사람마다 방 분포·방 인원 모양 분포가 '가장 고른 모든 나눔이 똑같은 확률'과 같음.
# 예전 방 규칙(PR #24: 임원 m1·디자인 f1·스키 나누기)의 함수가 지워지고, 그 설정 값(room_exec·room_design_dept)이 남아 있어도 결과에 영향이 없는지도 본다.
# 예전 시험(seed.sql·simproc.sql·analyze_sql.mjs, 완전 무작위 기준 — 같은 방 부서 쌍까지)과 concurrent.sh 도 돌린다.
set -u

PG_BIN=${PG_BIN:-/opt/homebrew/bin}
FULL=${FULL:-0}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
CODE='room-rules-test-only-Pw-0123456789'   # 시험용 관리자 비밀번호(진짜 아님)
N_MAIN=500; N=200; N_FILL=100; N_OLD=300
[ "$FULL" = 1 ] && { N_MAIN=3000; N=1000; N_FILL=500; N_OLD=1500; }

PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); echo "  통과: $1"; }
ng() { FAIL=$((FAIL + 1)); echo "  실패: $1"; [ -n "${2:-}" ] && echo "        $2"; }
eq() { if [ "$3" = "$2" ]; then ok "$1"; else ng "$1" "기대: [$2] / 실제: [$3]"; fi; }
has() { case "$3" in *"$2"*) ok "$1" ;; *) ng "$1" "기대 문구: [$2] / 실제: [$3]" ;; esac; }
title() { echo; echo "■ $1"; }

for b in initdb pg_ctl psql postgres; do
  [ -x "$PG_BIN/$b" ] || { echo "찾을 수 없음: $PG_BIN/$b (PG_BIN 을 맞춰 주세요)"; exit 2; }
done
command -v node >/dev/null || { echo "node 가 필요해요"; exit 2; }

DATA=$(mktemp -d "${TMPDIR:-/tmp}/room_rules_test.XXXXXX") || exit 2
OUT="$DATA/out"; mkdir -p "$OUT"
cleanup() { "$PG_BIN/pg_ctl" -D "$DATA/pg" -m immediate stop >/dev/null 2>&1; rm -rf "$DATA"; }
trap cleanup EXIT
trap 'exit 130' INT TERM

"$PG_BIN/initdb" -D "$DATA/pg" -U postgres -A trust -E UTF8 --no-locale >"$DATA/initdb.log" 2>&1 || { cat "$DATA/initdb.log"; exit 2; }
PORT=
for try in 1 2 3 4 5 6 7 8; do
  p=$((20000 + RANDOM % 30000))
  if "$PG_BIN/pg_ctl" -D "$DATA/pg" -w -t 30 -l "$DATA/pg.log" \
       -o "-p $p -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c max_connections=120 -c fsync=off -c synchronous_commit=off" \
       start >/dev/null 2>&1; then PORT=$p; break; fi
done
[ -n "$PORT" ] || { echo "Postgres 를 띄우지 못했어요"; cat "$DATA/pg.log"; exit 2; }
echo "임시 클러스터: $DATA/pg (포트 $PORT)"

PSQL="$PG_BIN/psql -X -q -h 127.0.0.1 -p $PORT -U postgres"
sql()  { $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
anon() { $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "$1" 2>&1; }
run_file() { $PSQL -d "${3:-postgres}" -v ON_ERROR_STOP=1 -f "$1" >"$2" 2>&1; }
OLDFN="'room_rule_report','room_plan','room_dp','room_exec_ids','room_design_dept'"
rooms() { sql "select string_agg(name || ':' || coalesce(room, '-'), ',' order by id) from people"; }
seeded() {  # $1 씨앗, $2 실행할 문장 → 같은 연결에서 setseed 뒤 실행하고 방 결과를 돌려줌(postgres 로 — 함수는 security definer 라 같음)
  $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "select setseed($1)" -c "$2" \
    -c "select string_agg(name || ':' || coalesce(room, '-'), ',' order by id) from people" 2>&1 | tail -1
}

# ── 설치 ─────────────────────────────────────────────────
title "설치: 예전 방 규칙 함수가 있던 DB 에 Run → 지워짐"
run_file "$ROOT/tests/car_db_supabase_stub.sql" "$OUT/stub.log" || { ng "Supabase 흉내" "$(cat "$OUT/stub.log")"; exit 1; }
# 운영 DB 처럼 예전 방 규칙 함수(PR #24)가 있는 상태를 흉내(정확한 인자 형식의 빈 함수)
sql "create function public.room_exec_ids() returns bigint[] language sql as 'select null::bigint[]';
     create function public.room_design_dept() returns text language sql as 'select null::text';
     create function public.room_dp(capr int[], fs int[], ft int[], sn int, out mixed int, out weight float8, out xs int[]) language sql as 'select 0, 0::float8, null::int[]';
     create function public.room_plan(p_gender text, p_ignore_fixed boolean default false) returns jsonb language sql as 'select null::jsonb';
     create function public.room_rule_report(p_code text) returns json language sql as 'select null::json'" >/dev/null
eq "흉내: 예전 함수 5개 있음" "5" "$(sql "select count(*) from pg_proc where proname in ($OLDFN)")"
sed "s/values ('admin_code', '여기를-바꾸세요')/values ('admin_code', '$CODE')/" "$ROOT/supabase.sql" >"$OUT/run1.sql"
if run_file "$OUT/run1.sql" "$OUT/run1.log"; then ok "supabase.sql 첫 번째 Run 오류 없음"; else ng "supabase.sql 첫 번째 Run" "$(tail -5 "$OUT/run1.log")"; exit 1; fi
eq "Run 뒤 예전 방 규칙 함수 0개" "0" "$(sql "select count(*) from pg_proc where proname in ($OLDFN)")"
run_file "$HERE/rules_helpers.sql" "$OUT/helpers.log" || { ng "시험 보조 함수" "$(cat "$OUT/helpers.log")"; exit 1; }
eq "supabase.sql 은 room_exec·room_design_dept 를 넣지 않음" "0" "$(sql "select count(*) from config where key in ('room_exec', 'room_design_dept')")"
sql "select r.seed(20, 8, true)" >/dev/null
sql "insert into config values ('schedule', '견본 일정') on conflict (key) do update set value = excluded.value" >/dev/null
anon "select admin_shuffle('$CODE', 'room', 'all')" >/dev/null
before="$(sql "select string_agg(key || '=' || value, ';' order by key) from config where key <> 'admin_code'")|$(rooms)"
if run_file "$ROOT/supabase.sql" "$OUT/run2.log"; then ok "supabase.sql 두 번째 Run(원본 그대로) 오류 없음"; else ng "supabase.sql 두 번째 Run" "$(tail -5 "$OUT/run2.log")"; exit 1; fi
eq "두 번째 Run 뒤 설정(남아 있는 예전 room_exec·room_design_dept·일정표)과 방 그대로" "$before" "$(sql "select string_agg(key || '=' || value, ';' order by key) from config where key <> 'admin_code'")|$(rooms)"
eq "pick_room 이름·인자·돌려주는 형식 그대로(security definer)" "p_dept text, p_name text|text|true" "$(sql "select pg_get_function_arguments(oid) || '|' || prorettype::regtype || '|' || prosecdef from pg_proc where proname = 'pick_room'")"
has "room_rule_report 는 없음(예전 화면이 부르면 함수 없음 오류)" "does not exist" "$(anon "select room_rule_report('$CODE')")"

# ── 많이 돌려 보기 ───────────────────────────────────────
title "한 명씩 무작위 순서로 뽑기·자동 섞기를 시작 상황마다 여러 번(판정: rules_stats.mjs)"
PRE_OK='{"견본01":"m1","견본02":"m2","견본03":"m2","견본21":"f1"}'
# m4 에 6명, f2 에 여자 5명, 남자 1명(견본07)을 여자 방 f1 에(남자 계획에서 빠짐 → 남 19명) — 가장 고른 모양은 남 6·4·3·3·3, 여 5·3
PRE_BAD='{"견본01":"m4","견본02":"m4","견본03":"m4","견본04":"m4","견본05":"m4","견본06":"m4","견본07":"f1","견본21":"f2","견본22":"f2","견본23":"f2","견본24":"f2","견본25":"f2"}'
t0=$(date +%s)
sim() {  # $1 시작 상황 이름, $2 명단(r.seed 인자), $3 방식, $4 판 수, $5 먼저 넣을 방(없으면 null)
  sql "select r.seed($2)" >/dev/null
  local out; out=$($PSQL -d postgres -v ON_ERROR_STOP=1 -c "call r.sim('$CODE', '$1', '$3', $4, $5)" 2>&1) || ng "돌리기 $1" "$out"
}
sim main      "20, 8, true"  pick $N_MAIN null       # 운영 명단과 비슷한 구성 + 예전 설정 값이 남아 있음
sim odd       "21, 9, true"  pick $N null            # 나눠떨어지지 않음: 남 21 → 5·4·4·4·4, 여 9 → 5·4
sim small     "3, 1, true"   pick $N null            # 방보다 사람이 적음: 남 1·1·1·0·0, 여 1·0
sim no_old    "20, 8, false" pick $N null            # 예전 설정 값 없음
sim pre_ok    "20, 8, true"  pick $N "'$PRE_OK'"     # 진행자가 고르게 미리 넣음
sim pre_bad   "20, 8, true"  pick $N "'$PRE_BAD'"    # 진행자가 한 방에 많이 넣음 + 남자 1명을 여자 방에
sim half      "21, 9, true"  half $N null            # 절반 뽑다 끊고 자동 섞기 · 안 뽑은 사람만
sim shuf_all  "21, 9, true"  all  $N null            # 자동 섞기 · 전부 새로
sim shuf_fill "20, 8, true"  fill $N_FILL "'$PRE_BAD'"
echo "  (돌린 시간 $(( $(date +%s) - t0 ))초)"
sql "copy (select scn, id, gender, pre from r.ros order by scn, id) to stdout with csv" >"$OUT/ros.csv"
sql "copy (select scn, run, id, room from r.res order by scn, run, id) to stdout with csv" >"$OUT/res.csv"
if node "$HERE/rules_stats.mjs" "$OUT/ros.csv" "$OUT/res.csv" >"$OUT/stats.log" 2>&1; then
  ok "아홉 시작 상황 모두 위반 0, 사람×방·인원 모양 분포가 정확한 확률과 같음(p > 0.001)"
else
  ng "규칙·분포 판정" "$(grep -v '^OK' "$OUT/stats.log")"
fi
sed 's/^/        /' "$OUT/stats.log" | cut -c1-400
eq "나눠떨어지지 않을 때(남 21·여 9) 방 인원 차이 최대 1" '"최대차이":1 "최대차이":1' "$(grep '"scn":"odd"' "$OUT/stats.log" | grep -o '"최대차이":[0-9]*' | tr '\n' ' ' | sed 's/ $//')"
sql "select r.seed(20, 8, true); update people set room = null; update people p set room = e.value from jsonb_each_text('$PRE_BAD') e where p.name = e.key" >/dev/null
anon "select admin_shuffle('$CODE', 'room', 'fill')" >/dev/null
sizes() { sql "select string_agg(c::text, ',' order by c desc) from (select count(p.id) c from unnest(array[$1]) r left join people p on p.room = r and p.gender = '$2' group by r) s"; }
eq "한 방에 많이 넣으면 그 방은 두고 나머지를 가장 고르게: m4 6명, 남 6·4·3·3·3(여자 방의 남자 1명은 빼고 셈), 여 f2 5·f1 3, 그 남자는 f1 그대로" \
  "6|6,4,3,3,3|5,3|f1" "$(sql "select count(*) from people where room = 'm4' and gender = '남'")|$(sizes "'m1','m2','m3','m4','m5'" 남)|$(sizes "'f1','f2'" 여)|$(sql "select room from people where name = '견본07'")"

# ── 하나씩 확인 ──────────────────────────────────────────
title "자동 섞기 결과의 warnings 는 늘 [](예전 화면 호환) · 성별 없는 사람 · 이미 정해진 방"
sql "select r.seed(20, 8, true)" >/dev/null
for w in "room fill" "room all" "team fill" "car fill"; do
  set -- $w
  eq "admin_shuffle('$1', '$2') 의 warnings = []" "[]" "$(anon "select (admin_shuffle('$CODE', '$1', '$2')->'warnings')::text")"
done
sql "update people set room = null; update people set gender = null where name = '견본10'" >/dev/null
has "성별 없는 사람은 pick_room 거절" "명단에 성별이 없어 방을 뽑을 수 없어요." "$(anon "select pick_room('$(sql "select dept from people where name = '견본10'")', '견본10')")"
eq "자동 섞기는 그 사람만 no_gender 로 건너뛰고 27명" "27|견본10:no_gender" "$(anon "select (j->>'assigned') || '|' || (select string_agg((e->>'name') || ':' || (e->>'reason'), ',') from json_array_elements(j->'skipped') e) from (select admin_shuffle('$CODE', 'room', 'all') j) s")"
r0=$(sql "select room from people where name = '견본11'")
eq "이미 방이 있는 사람이 다시 pick_room 하면 같은 방" "$r0|$r0" "$(anon "select pick_room('$(sql "select dept from people where name = '견본11'")', '견본11')")|$(sql "select room from people where name = '견본11'")"

title "팀·차량·다른 칸에는 영향 없음, 예전 설정 값도 결과에 영향 없음(같은 난수)"
sql "select r.seed(20, 8, true)" >/dev/null
anon "select admin_shuffle('$CODE', 'team', 'all')" >/dev/null
sig="select string_agg((to_jsonb(p) - 'room')::text, ',' order by id) from people p"
other=$(sql "$sig")
anon "select admin_shuffle('$CODE', 'room', 'all')" >/dev/null
anon "select admin_shuffle('$CODE', 'room', 'all')" >/dev/null
sql "update people set room = null where id % 2 = 0" >/dev/null
for n in 견본02 견본22; do anon "select pick_room((select dept from people where name = '$n'), '$n')" >/dev/null; done
anon "select admin_shuffle('$CODE', 'room', 'fill')" >/dev/null
eq "방 자동 섞기(전부·안 뽑은 사람만)·pick_room 뒤 팀·자유시간 등 방 말고 다른 칸 그대로" "$other" "$(sql "$sig")"
same=0; total=0
for s in 0.13 -0.42 0.77; do
  for how in all pick; do
    q="select admin_shuffle('$CODE', 'room', 'all')"
    # 한 명씩: 부르는 차례는 씨앗으로 정한 같은 순서(표의 물리 순서와 무관하게). 명단은 매번 새로 넣고 vacuum full 로 물리 순서도 맞춘다.
    [ $how = pick ] && q="select count(pick_room(dept, name)) from (select dept, name from people where gender is not null order by md5(name || '$s')) s"
    sql "select r.seed(20, 8, true)" >/dev/null; sql "vacuum full people" >/dev/null; a=$(seeded $s "$q")
    sql "select r.seed(20, 8, false)" >/dev/null; sql "vacuum full people" >/dev/null; b=$(seeded $s "$q")
    sql "select r.seed(20, 8, false)" >/dev/null; sql "vacuum full people" >/dev/null
    sql "insert into config values ('room_exec', '[1,,2]'), ('room_design_dept', '없는부서')" >/dev/null; c=$(seeded $s "$q")
    total=$((total + 1))
    if [ "$a" = "$b" ] && [ "$b" = "$c" ] && [[ "$a" == *견본28:f* ]]; then same=$((same + 1)); else echo "        다름($s, $how): [$a] / [$b] / [$c]"; fi
  done
done
eq "예전 설정 있음·없음·형식 틀림이 같은 난수에서 한 글자도 같음(씨앗 3개 × 자동 섞기·한 명씩)" "6/6" "$same/$total"

# ── 동시에 ───────────────────────────────────────────────
title "동시에: 28명 + 같은 사람 3명 중복을 서로 다른 연결로 동시에 pick_room (5번 되풀이)"
sql "select r.seed(20, 8, true); delete from r.ros where scn = 'conc'; delete from r.res where scn = 'conc'" >/dev/null
sql "insert into r.ros select 'conc', id, gender, null from people" >/dev/null
LIST=$(sql "select name || ',' || dept from people order by id")
badc=0
for round in 1 2 3 4 5; do
  sql "update people set room = null" >/dev/null
  rm -f "$OUT"/c.*
  for nd in $LIST $(echo "$LIST" | head -3); do
    n=${nd%%,*}; d=${nd#*,}
    ( $PSQL -d postgres -At -c "set role anon" -c "select '$n|' || pick_room('$d', '$n')" >>"$OUT/c.$n.$RANDOM" 2>&1 ) &
  done
  wait
  got=$(cat "$OUT"/c.* | grep -v '^$' | sort -u)
  db=$(sql "select name || '|' || room from people order by name")
  [ "$got" = "$db" ] || { badc=$((badc + 1)); echo "        [$round회] 돌려받은 방과 저장된 방이 다름(또는 오류)"; diff <(echo "$got") <(echo "$db") | head -5; }
  sql "insert into r.res select 'conc', $round, id, room from people" >/dev/null
done
eq "다섯 번 모두 돌려받은 방 = 저장된 방, 한 사람이 두 방을 받지 않음, 오류 없음" "0" "$badc"
sql "copy (select scn, id, gender, pre from r.ros where scn = 'conc') to stdout with csv" >"$OUT/ros_c.csv"
sql "copy (select scn, run, id, room from r.res where scn = 'conc') to stdout with csv" >"$OUT/res_c.csv"
r=$(node "$HERE/rules_stats.mjs" "$OUT/ros_c.csv" "$OUT/res_c.csv" 2>&1)
has "동시에 뽑은 결과도 위반 0" '"위반":{"gender":0,"none":0,"size":0}' "$r"

# ── 예전 시험 그대로(PR #24 이전의 완전 무작위 기준 — 같은 방 부서 쌍까지) ──
title "예전 시험(seed.sql·simproc.sql·analyze_sql.mjs, 완전 무작위 기준) ${N_OLD}번씩"
sql "create database ws" >/dev/null
run_file "$ROOT/tests/car_db_supabase_stub.sql" "$OUT/ws_stub.log" ws
run_file "$OUT/run1.sql" "$OUT/ws_run.log" ws || { ng "ws 에 supabase.sql" "$(tail -3 "$OUT/ws_run.log")"; }
run_file "$HERE/seed.sql" "$OUT/ws_seed.log" ws && run_file "$HERE/simproc.sql" "$OUT/ws_proc.log" ws || ng "예전 시험 명단" "$(cat "$OUT/ws_seed.log" "$OUT/ws_proc.log")"
B2='{"M01":"m1","M02":"m1","M06":"m2","M10":"m3","F01":"f1","F04":"f1","F06":"f1"}'
C='{"M01":"m1","M02":"m1","M03":"m1","M04":"m1","M05":"m1","M06":"m1","F01":"f1","F02":"f1","F03":"f1","F04":"f1","F05":"f1"}'
$PSQL -d ws -c "call sim('A', $N_OLD, null)" -c "call sim('B2', $N_OLD, '$B2')" -c "call sim('C', $N_OLD, '$C')" >"$OUT/ws_sim.log" 2>&1 || ng "예전 시험 돌리기" "$(cat "$OUT/ws_sim.log")"
$PSQL -d ws -At -c "copy (select r.scn, r.run, p.name, p.dept, p.gender, coalesce(r.room, ''), coalesce(r.ord, 0) from res r join people p on p.id = r.id order by 1, 2, 3) to stdout with csv" >"$OUT/old.csv"
node "$HERE/analyze_sql.mjs" "$OUT/old.csv" >"$OUT/old.log" 2>&1
sed 's/^/        /' "$OUT/old.log" | cut -c1-300
eq "A·B2·C 모두 섞임 0, 가장 고른 인원, 사람×방·같은 방 쌍·같은 부서 쌍이 완전 무작위 기준과 같음(p > 0.001)" "3" \
  "$(node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(JSON.parse).filter(r=>r.label);console.log(l.filter(r=>r.mixed===0&&r.badSize===0&&r.pairsHistP>0.001&&r.personRoom.p>0.001&&r.coRoom.p>0.001).length)' "$OUT/old.log")"
cr=$(PGPORT=$PORT bash "$HERE/concurrent.sh" 5 2>&1 | tail -3)
has "예전 동시 시험(concurrent.sh, 29명 + 중복 3명 동시) 문제 0" "문제 0 판 / 5 판" "$cr"

echo
echo "통과 $PASS · 실패 $FAIL"
[ "$FAIL" = 0 ]
