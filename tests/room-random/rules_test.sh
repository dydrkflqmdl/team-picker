#!/bin/bash
# 방 규칙(남녀 따로 · 인원 고르게 · 임원 m1 · 디자인 f1 · 스키 나누기 · 나머지 무작위) DB 시험.
# 로컬 임시 Postgres 에서만 돈다(운영 DB·인터넷에 닿지 않음). tests/admin_shuffle_db_test.sh 와 같은 방식으로 클러스터를 만들고 지운다.
#
# 돌리기:  bash tests/room-random/rules_test.sh          (저장소 맨 위에서. 기본은 판 수 수백 번으로 빠르게)
#   FULL=1 이면 판 수 수천 번(PR 직전·node tests/run.mjs all --full).  Postgres 도구 위치가 다르면 PG_BIN=/경로/bin
#
# 견본 명단(사람 이름 '견본01'…, 부서·직급도 견본 값): 남 20 = 임원 4·스키 10·휴식 6, 여 8 = 디자인 4·다른 부서 4 와 그 변형.
# 한 명씩 무작위 순서로 pick_room 을 부르는 판(과 admin_shuffle)을 시작 상황마다 수백~수천 번 돌려 rules_stats.mjs 로 판정한다:
#   규칙 위반 0, 무리 안 사람마다 방 분포·방별 무리 구성 분포가 '규칙을 가장 잘 지키는 모든 배정 가운데 똑같은 확률'과 같음.
# 설정이 비고 자유시간도 비었을 때는 예전 시험(seed.sql·simproc.sql·analyze_sql.mjs, 완전 무작위 기준)과 concurrent.sh 도 돌린다.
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
WARN() { anon "select coalesce(string_agg(w, ' | '), '') from json_array_elements_text(room_rule_report('$CODE')->'warnings') w"; }

# ── 설치 ─────────────────────────────────────────────────
title "설치"
run_file "$ROOT/tests/car_db_supabase_stub.sql" "$OUT/stub.log" || { ng "Supabase 흉내" "$(cat "$OUT/stub.log")"; exit 1; }
sed "s/values ('admin_code', '여기를-바꾸세요')/values ('admin_code', '$CODE')/" "$ROOT/supabase.sql" >"$OUT/run1.sql"
if run_file "$OUT/run1.sql" "$OUT/run1.log"; then ok "supabase.sql 첫 번째 Run 오류 없음"; else ng "supabase.sql 첫 번째 Run" "$(tail -5 "$OUT/run1.log")"; exit 1; fi
run_file "$HERE/rules_helpers.sql" "$OUT/helpers.log" || { ng "시험 보조 함수" "$(cat "$OUT/helpers.log")"; exit 1; }
eq "supabase.sql 은 room_exec·room_design_dept 를 넣지 않음" "0" "$(sql "select count(*) from config where key in ('room_exec', 'room_design_dept')")"
sql "select r.seed(4, 10, 6, 0, 4, 4, true)" >/dev/null
sql "insert into config values ('schedule', '견본 일정') on conflict (key) do update set value = excluded.value" >/dev/null
anon "select admin_shuffle('$CODE', 'room', 'all')" >/dev/null
before="$(sql "select string_agg(key || '=' || value, ';' order by key) from config where key <> 'admin_code'")|$(sql "select string_agg(id || room, ',' order by id) from people")"
if run_file "$ROOT/supabase.sql" "$OUT/run2.log"; then ok "supabase.sql 두 번째 Run(원본 그대로) 오류 없음"; else ng "supabase.sql 두 번째 Run" "$(tail -5 "$OUT/run2.log")"; exit 1; fi
eq "두 번째 Run 뒤 설정(room_exec·room_design_dept·일정표 등)과 방 그대로" "$before" "$(sql "select string_agg(key || '=' || value, ';' order by key) from config where key <> 'admin_code'")|$(sql "select string_agg(id || room, ',' order by id) from people")"
eq "pick_room 이름·인자·돌려주는 형식 그대로" "p_dept text, p_name text|text|true" "$(sql "select pg_get_function_arguments(oid) || '|' || prorettype::regtype || '|' || prosecdef from pg_proc where proname = 'pick_room'")"
eq "room_rule_report(p_code text) returns json, security definer" "p_code text|json|true" "$(sql "select pg_get_function_arguments(oid) || '|' || prorettype::regtype || '|' || prosecdef from pg_proc where proname = 'room_rule_report'")"
for f in "room_plan('남')" "room_dp('{1}', '{0}', '{0}', 0)" "room_exec_ids()" "room_design_dept()"; do
  has "안쪽 함수 $f 는 참가자(anon)가 못 부름" "permission denied for function" "$(anon "select $f")"
done
has "room_rule_report: 틀린 비밀번호 거절" "관리자 비밀번호가 틀렸어요." "$(anon "select room_rule_report('wrong')")"
has "room_rule_report: PUBLIC 으로만 권한을 받는 역할은 못 부름" "permission denied for function room_rule_report" "$($PSQL -d postgres -At -c "set role nobody_test" -c "select room_rule_report('$CODE')" 2>&1)"

# ── 많이 돌려 보기 ───────────────────────────────────────
title "한 명씩 무작위 순서로 뽑기·자동 섞기를 시작 상황마다 여러 번(판정: rules_stats.mjs)"
PRE_OK='{"견본01":"m1","견본02":"m1","견본05":"m2","견본06":"m2","견본15":"m3","견본21":"f1","견본25":"f2"}'
PRE_BAD='{"견본01":"m2","견본02":"m2","견본05":"m3","견본15":"m3","견본16":"m4","견본17":"m4","견본18":"m4","견본19":"m4","견본20":"m4","견본06":"m4","견본21":"f2","견본22":"f2","견본23":"f2"}'
t0=$(date +%s)
sim() {  # $1 시작 상황 이름, $2 명단(r.seed 인자), $3 방식, $4 판 수, $5 먼저 넣을 방(없으면 null)
  sql "select r.seed($2)" >/dev/null
  local out; out=$($PSQL -d postgres -v ON_ERROR_STOP=1 -c "call r.sim('$CODE', '$1', '$3', $4, $5)" 2>&1) || ng "돌리기 $1" "$out"
}
sim main     "4, 10, 6, 0, 4, 4, true"  pick $N_MAIN null    # 운영 명단 구성
sim odd      "4, 10, 7, 0, 4, 5, true"  pick $N null         # 남 21·여 9(홀수)
sim exec2    "2, 10, 8, 0, 4, 4, true"  pick $N null         # 임원이 m1 인원보다 적음
sim exec6    "6, 10, 4, 0, 4, 4, true"  pick $N null         # 임원이 m1 인원보다 많음(넘치는 임원은 스키·휴식대로)
sim design6  "4, 10, 6, 0, 6, 2, true"  pick $N null         # 디자인팀이 한 방보다 많음
sim nullmix  "4, 10, 3, 3, 4, 4, true"  pick $N null         # 자유시간 안 고른 사람(=스키 아님) 섞임
sim empty    "4, 10, 6, 0, 4, 4, false" pick $N null         # 설정 없음(스키 나누기만)
sim pre_ok   "4, 10, 6, 0, 4, 4, true"  pick $N "'$PRE_OK'" # 진행자가 규칙과 맞게 미리 넣음
sim pre_bad  "4, 10, 6, 0, 4, 4, true"  pick $N "'$PRE_BAD'" # 진행자가 규칙과 어긋나게 미리 넣음(m4 6명 등)
sim half     "4, 10, 6, 0, 4, 4, true"  half $N null         # 절반 뽑다 끊고 자동 섞기 · 안 뽑은 사람만
sim shuf_all "4, 10, 6, 0, 4, 4, true"  all  $N null         # 자동 섞기 · 전부 새로
sim shuf_fill "4, 10, 6, 0, 4, 4, true" fill $N_FILL "'$PRE_BAD'"
echo "  (돌린 시간 $(( $(date +%s) - t0 ))초)"
sql "copy (select scn, id, gender, ex, design, ski, pre from r.ros order by scn, id) to stdout with csv" >"$OUT/ros.csv"
sql "copy (select scn, run, id, room from r.res order by scn, run, id) to stdout with csv" >"$OUT/res.csv"
if node "$HERE/rules_stats.mjs" "$OUT/ros.csv" "$OUT/res.csv" >"$OUT/stats.log" 2>&1; then
  ok "열두 시작 상황 모두 규칙 위반 0, 사람×방·방 구성 분포가 정확한 확률과 같음(p > 0.001)"
else
  ng "규칙·분포 판정" "$(grep -v '^OK' "$OUT/stats.log")"
fi
sed 's/^/        /' "$OUT/stats.log" | cut -c1-400

# ── 경고 ─────────────────────────────────────────────────
title "경고: 규칙과 맞게 미리 넣으면 없음, 어긋나면 지키지 못한 규칙을 알려 줌"
sql "select r.seed(4, 10, 6, 0, 4, 4, true)" >/dev/null
eq "아무도 안 정해졌을 때 경고 없음" "" "$(WARN)"
sql "update people p set room = e.value from jsonb_each_text('$PRE_OK') e where p.name = e.key" >/dev/null
eq "규칙과 맞게 미리 넣으면 경고 없음" "" "$(WARN)"
eq "자동 섞기 · 안 뽑은 사람만 결과의 warnings 도 []" "21|[]" "$(anon "select (j->>'assigned') || '|' || (j->'warnings')::text from (select admin_shuffle('$CODE', 'room', 'fill') j) s")"
eq "섞은 뒤 점검: 남 m1 임원 4·섞인 방 1, 여 f1 디자인 4" "4|1|4" "$(anon "select (j->'genders'->0->'rooms'->0->>'exec') || '|' || (j->'genders'->0->'plan'->>'mixed') || '|' || (j->'genders'->1->'rooms'->0->>'design') from (select room_rule_report('$CODE') j) s")"
sql "update people set room = null" >/dev/null
sql "update people p set room = e.value from jsonb_each_text('$PRE_BAD') e where p.name = e.key" >/dev/null
w=$(WARN)
has "어긋나게 넣으면(뽑기 전): 인원" "남자 방 인원을 1명 차이 안으로 맞출 수 없어요(이미 정해진 방 때문). 가장 고르게 채워도 6·4·4·3·3명이에요." "$w"
has "어긋나게 넣으면: 임원" "임원 가운데 2명이 m1 밖에 있게 돼요(이미 정해진 방 때문 — 아무도 안 정해졌다면 0명)." "$w"
has "어긋나게 넣으면: 섞인 방" "스키·휴식이 섞인 방이 3개가 돼요(이미 정해진 방 때문 — 아무도 안 정해졌다면 1개)." "$w"
has "어긋나게 넣으면: 디자인" "디자인팀 가운데 3명이 f1 밖에 있게 돼요(이미 정해진 방 때문 — 아무도 안 정해졌다면 0명)." "$w"
j=$(anon "select (j->>'assigned') || '|' || json_array_length(j->'warnings') from (select admin_shuffle('$CODE', 'room', 'fill') j) s")
eq "자동 섞기 · 안 뽑은 사람만: 15명 넣고 같은 경고 4개" "15|4" "$j"
eq "섞은 뒤 방 인원은 가장 고른 모양(m4 6명 + 4·4·3·3 / 4·4)" "6|6,4,4,3,3|4,4" "$(sql "select count(*) from people where room = 'm4'")|$(sql "select string_agg(c::text, ',' order by c desc) from (select (select count(*) from people where room = r) c from unnest(array['m1','m2','m3','m4','m5']) r) s")|$(sql "select string_agg(c::text, ',' order by c desc) from (select (select count(*) from people where room = r) c from unnest(array['f1','f2']) r) s")"
eq "팀·차량 자동 섞기 결과의 warnings 는 []" "[]" "$(anon "select (admin_shuffle('$CODE', 'team', 'fill')->'warnings')::text")"
sql "update people set room = 'f1' where name = '견본10'" >/dev/null
has "남자가 여자 방에 있으면 알려 줌" "남자 1명이 여자 방에 있어요." "$(WARN)"
sql "update people set room = null where name = '견본10'; update people set gender = null, room = null where name = '견본11'" >/dev/null
has "성별 없는 사람(방 없음)을 알려 줌" "성별이 없어 방을 뽑을 수 없는 사람이 1명 있어요." "$(WARN)"

title "설정 값: 명단에 없는 id·여자 id·형식 틀림·없는 부서"
sql "select r.seed(4, 10, 6, 0, 4, 4, true)" >/dev/null
sql "update config set value = (select json_agg(id order by id)::text from (select id from people where title = '견본임원' union all select min(id) from people where gender = '여' union all select 999999) s) where key = 'room_exec'" >/dev/null
w=$(WARN)
has "명단에 없는 id 는 무시한다고 알림" "임원 설정의 id 1개는 명단에 없어서 무시해요." "$w"
has "여자 id 는 무시한다고 알림" "임원 설정의 1명은 여자라서 무시해요(임원 방 규칙은 남자 방에만 써요)." "$w"
eq "설정 요약: ids 6 · 남 4 · 여 1 · 없음 1 · 형식 맞음, 디자인 여 4" "6|4|1|1|true|4" "$(anon "select concat_ws('|', c->'room_exec'->>'ids', c->'room_exec'->>'men', c->'room_exec'->>'women', c->'room_exec'->>'missing', c->'room_exec'->>'valid', c->'room_design_dept'->>'women') from (select room_rule_report('$CODE')->'config' c) s")"
anon "select admin_shuffle('$CODE', 'room', 'all')" >/dev/null
eq "그래도 임원 4명은 m1, 여자 id 는 여자 방(f1 디자인 규칙대로)" "4|4" "$(sql "select count(*) from people where title = '견본임원' and room = 'm1'")|$(sql "select count(*) from people where dept = '견본디자인부' and room = 'f1'")"
sql "update config set value = (select '[0' || string_agg(id::text, ',' || chr(11) || '0') || ']' from people where title = '견본임원') where key = 'room_exec'" >/dev/null
eq "임원 설정에 앞자리 0·\\v 공백이 있어도(JSON 으로는 틀림) 오류 없이 뽑고 임원 4명은 m1" "28|4" "$(anon "select admin_shuffle('$CODE', 'room', 'all')->>'assigned'")|$(sql "select count(*) from people where title = '견본임원' and room = 'm1'")"
sql "update config set value = '[1,,2]' where key = 'room_exec'; update config set value = '없는부서' where key = 'room_design_dept'" >/dev/null
w=$(WARN)
has "형식이 틀리면 임원 규칙을 껐다고 알림" "임원 설정(room_exec)이 사람 id 의 JSON 배열(예: [3,7,12,19])이 아니라서 임원 방 규칙을 껐어요." "$w"
has "없는 부서면 알림" "디자인 부서 설정(없는부서)과 같은 부서의 여자가 명단에 없어요." "$w"
eq "형식이 틀려도 뽑기는 됨(오류 없이 28명)" "28" "$(anon "select admin_shuffle('$CODE', 'room', 'all')->>'assigned'")"
sql "delete from config where key in ('room_exec', 'room_design_dept')" >/dev/null
eq "설정이 없으면 설정 경고 없음" "" "$(WARN)"
eq "설정 요약: 없음(부서 null)" "false|0" "$(anon "select concat_ws('|', c->'room_exec'->>'set', c->'room_exec'->>'ids', c->'room_design_dept'->>'dept') from (select room_rule_report('$CODE')->'config' c) s")"

# ── 동시에 ───────────────────────────────────────────────
title "동시에: 28명 + 같은 사람 3명 중복을 서로 다른 연결로 동시에 pick_room (5번 되풀이)"
sql "select r.seed(4, 10, 6, 0, 4, 4, true); delete from r.ros where scn = 'conc'; delete from r.res where scn = 'conc'" >/dev/null
sql "insert into r.ros select 'conc', id, gender, id = any (room_exec_ids()), dept = room_design_dept(), coalesce(activity = 'ski', false), null from people" >/dev/null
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
sql "copy (select scn, id, gender, ex, design, ski, pre from r.ros where scn = 'conc') to stdout with csv" >"$OUT/ros_c.csv"
sql "copy (select scn, run, id, room from r.res where scn = 'conc') to stdout with csv" >"$OUT/res_c.csv"
r=$(node "$HERE/rules_stats.mjs" "$OUT/ros_c.csv" "$OUT/res_c.csv" 2>&1)
has "동시에 뽑은 결과도 규칙 위반 0" '"위반":{"gender":0,"none":0,"size":0,"xout":0,"mixed":0}' "$r"

# ── 설정이 비고 자유시간도 비면 예전 규칙과 같음(예전 시험 그대로) ──
title "설정 없음 + 자유시간 없음: 예전 시험(seed.sql·simproc.sql·analyze_sql.mjs, 완전 무작위 기준) ${N_OLD}번씩"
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
