#!/bin/bash
# 비밀번호 없이 여는 화면용 함수(open_*) DB 시험.
#   open_draw_people·open_room_fill·open_score_state·open_score_add·open_team_people(supabase.sql)
#   open_visit_list·open_visit_add·open_visit_update·open_visit_title_set(사전 답사 구역 = supabase_site_visit.sql)
#   open_lecture_tables(supabase.sql, 강의 테이블 배정 화면)
# 로컬 임시 Postgres 에서만 돈다(운영 DB·인터넷에 닿지 않음). tests/.pgdata·tests/run.mjs 시험 환경과 따로다.
#
# 돌리기:  bash tests/open_db_test.sh   (저장소 맨 위에서. 약 10초)
#   (Postgres 도구 위치가 다르면  PG_BIN=/경로/bin bash tests/open_db_test.sh)
#   운영에 붙일 SQL 파일도 확인하려면  PROD_APPLY_SQL=/경로/prod_apply.sql bash tests/open_db_test.sh
#   (예전 판(OLD_REV, 기본 ee590fa — open_* 가 없던 판)의 supabase.sql 위에 두 번 적용해 보고, 함수 본문이 supabase.sql 과 같은지 본다)
#
# 하는 일: 임시 폴더에 새 Postgres 클러스터를 만들어 127.0.0.1 의 빈 포트로 띄우고(visit_db_test.sh 와 같은 방식),
#   Supabase 흉내 → supabase.sql 두 번 → 견본 명단 → anon 으로 시험 → 클러스터 삭제.
#   견본 이름은 모두 지어낸 이름이고 관리자 비밀번호도 시험용 값이다.
set -u

PG_BIN=${PG_BIN:-/opt/homebrew/bin}
OLD_REV=${OLD_REV:-ee590fa}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
SQL_FILE="$ROOT/supabase.sql"
VISIT_FILE="$ROOT/supabase_site_visit.sql"
CODE='open-test-only-Pw-0123456789'   # 시험용 관리자 비밀번호(진짜 아님)
MARK='-- ── 사전 답사 ──'
OPEN_FNS="'open_draw_people','open_room_fill','open_score_state','open_score_add','open_team_people','open_visit_list','open_visit_add','open_visit_update','open_visit_title_set'"

PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  통과: $1"; }
ng() { FAIL=$((FAIL + 1)); echo "  실패: $1"; [ -n "${2:-}" ] && echo "        $2"; }
eq() { if [ "$3" = "$2" ]; then ok "$1"; else ng "$1" "기대: [$2] / 실제: [$3]"; fi; }
has() { case "$3" in *"$2"*) ok "$1" ;; *) ng "$1" "기대 문구: [$2] / 실제: [$3]" ;; esac; }
hasnt() { case "$3" in *"$2"*) ng "$1" "없어야 할 문구: [$2]" ;; *) ok "$1" ;; esac; }
title() { echo; echo "■ $1"; }

for b in initdb pg_ctl psql postgres; do
  if [ ! -x "$PG_BIN/$b" ]; then echo "찾을 수 없음: $PG_BIN/$b (PG_BIN 을 맞춰 주세요)"; exit 2; fi
done

DATA=$(mktemp -d "${TMPDIR:-/tmp}/open_db_test.XXXXXX") || exit 2
OUT="$DATA/out"
mkdir -p "$OUT"
cleanup() {
  "$PG_BIN/pg_ctl" -D "$DATA/pg" -m immediate stop >/dev/null 2>&1
  rm -rf "$DATA"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "임시 클러스터: $DATA/pg"
"$PG_BIN/initdb" -D "$DATA/pg" -U postgres -A trust -E UTF8 --no-locale >"$DATA/initdb.log" 2>&1 || { cat "$DATA/initdb.log"; exit 2; }
PORT=
for try in 1 2 3 4 5 6 7 8; do
  p=$((20000 + RANDOM % 30000))
  if "$PG_BIN/pg_ctl" -D "$DATA/pg" -w -t 30 -l "$DATA/pg.log" \
       -o "-p $p -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c max_connections=120 -c fsync=off -c synchronous_commit=off" \
       start >/dev/null 2>&1; then
    PORT=$p; break
  fi
done
[ -n "$PORT" ] || { echo "Postgres 를 띄우지 못했어요"; cat "$DATA/pg.log"; exit 2; }
echo "포트: $PORT"

PSQL="$PG_BIN/psql -X -q -h 127.0.0.1 -p $PORT -U postgres"
sql()  { $PSQL -d "${DB:-postgres}" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }                     # postgres(소유자)로
anon() { $PSQL -d "${DB:-postgres}" -At -v ON_ERROR_STOP=1 -c "set role anon" -c "$1" 2>&1; }  # 비밀번호 없는 화면(anon)으로
V() { anon "$1" | grep -v '^$'; }
run_file() { $PSQL -d "${DB:-postgres}" -v ON_ERROR_STOP=1 -f "$1" >"$2" 2>&1; }
# 함수 하나의 지문: 인자·반환·본문·security definer·search_path
fp() { sql "select string_agg(proname || '(' || pg_get_function_arguments(oid) || ')' || prorettype::regtype || prosecdef || coalesce(proconfig::text, '') || md5(prosrc), ' ' order by proname) from pg_proc where proname in ($OPEN_FNS)"; }

sed "s/values ('admin_code', '여기를-바꾸세요')/values ('admin_code', '$CODE')/" "$SQL_FILE" >"$OUT/full.sql"
awk -v m="$MARK" 'index($0, m) == 1 { exit } { print }' "$OUT/full.sql" >"$OUT/before.sql"

# ── 설치 ─────────────────────────────────────────────────
title "설치: supabase.sql 두 번"
run_file "$HERE/car_db_supabase_stub.sql" "$OUT/stub.log" && ok "Supabase 흉내(anon·authenticated, 기본 권한)" || { ng "Supabase 흉내" "$(cat "$OUT/stub.log")"; exit 1; }
if run_file "$OUT/full.sql" "$OUT/run1.log"; then ok "supabase.sql 첫 번째 Run 오류 없음"; else ng "supabase.sql 첫 번째 Run" "$(tail -5 "$OUT/run1.log")"; exit 1; fi
if run_file "$OUT/full.sql" "$OUT/run2.log"; then ok "supabase.sql 두 번째 Run 오류 없음"; else ng "supabase.sql 두 번째 Run" "$(tail -5 "$OUT/run2.log")"; exit 1; fi
FP_MAIN=$(fp)

# 견본 명단(지어낸 이름). 영업팀 둘은 방이 미리 정해져 있고, 다다다는 성별이 없고, 라라라는 팀·직급·메뉴가 있다
seed() {
  sql "truncate people restart identity; truncate people_log; delete from config where key = 'team_exclude';
       insert into people (dept, name, title, gender, team, picked_at, menu, room) values
         ('개발팀', '가나다', null, '남', null, null, null, null),
         ('개발팀', '라마바', null, '여', null, null, null, null),
         ('디자인팀', '사아자', null, '남', null, null, null, null),
         ('디자인팀', '차카타', null, '여', null, null, null, null),
         ('영업팀', '파하가', null, '남', null, null, null, 'm1'),
         ('영업팀', '나나나', null, '여', null, null, null, 'f1'),
         ('영업팀', '다다다', null, null, null, null, null, null),
         ('경영팀', '라라라', '대표', '남', 'red', now(), 'ugeoji', null)" >/dev/null
}
seed
snap() { sql "select md5(string_agg(p::text, '' order by id)) from people p"; }

# ── 권한 ─────────────────────────────────────────────────
title "권한·모양"
eq "open_* 함수는 정확히 9개(같은 이름의 다른 인자 판 없음. 초성 게임의 open_chosung_list 는 chosung_db_test.sh 가, open_lecture_tables 는 아래에서 따로 봄)" "9" "$(sql "select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'open\_%' and proname not in ('open_chosung_list', 'open_lecture_tables')")"
eq "9개의 인자·반환형" \
  "open_draw_people()json open_room_fill()json open_score_add(p_team text, p_delta bigint, p_req text DEFAULT NULL::text)json open_score_state()json open_team_people()json open_visit_add(p_zone text, p_task text, p_owner text DEFAULT ''::text, p_memo text DEFAULT ''::text)json open_visit_list()json open_visit_title_set(p_title text)void open_visit_update(p_id bigint, p_row jsonb)json" \
  "$(sql "select string_agg(proname || '(' || pg_get_function_arguments(oid) || ')' || prorettype::regtype, ' ' order by proname) from pg_proc where proname in ($OPEN_FNS)")"
eq "anon·authenticated 는 9개 모두 실행 가능" "18" "$(sql "select count(*) from pg_proc p, unnest(array['anon', 'authenticated']) r where proname in ($OPEN_FNS) and has_function_privilege(r, p.oid, 'execute')")"
eq "PUBLIC 으로만 권한을 받는 역할은 하나도 못 부름" "0" "$(sql "select count(*) from pg_proc p where proname in ($OPEN_FNS) and has_function_privilege('nobody_test', p.oid, 'execute')")"
eq "9개 모두 security definer + search_path=public" "9" "$(sql "select count(*) from pg_proc where proname in ($OPEN_FNS) and prosecdef and proconfig::text = '{search_path=public}'")"
has "anon 은 config(관리자 비밀번호)를 직접 못 읽음" "permission denied for table config" "$(anon "select value from config where key = 'admin_code'")"
has "anon 은 check_admin 을 직접 못 부름" "permission denied for function check_admin" "$(anon "select check_admin('x')")"
has "open_room_fill 에는 다른 모드를 넘길 수 없음(인자 없음)" "does not exist" "$(anon "select open_room_fill('all')")"

# ── 뽑기 화면 명단 ────────────────────────────────────────
title "open_draw_people"
R=$(V "select open_draw_people()")
eq "맨 위 키는 people 하나" "people" "$(V "select string_agg(k, ',' order by k) from json_object_keys(open_draw_people()) k")"
eq "사람마다 키는 정확히 id·dept·name·gender·team·room·team_excluded" "dept,gender,id,name,room,team,team_excluded|true" \
  "$(V "select string_agg(distinct k, ',' order by k) || '|' || bool_and((select count(*) from json_object_keys(e)) = 7) from json_array_elements(open_draw_people()->'people') e, json_object_keys(e) k")"
eq "명단 8명" "8" "$(V "select json_array_length(open_draw_people()->'people')")"
eq "board() 와 같은 순서(id 순서 비교)" \
  "$(V "select string_agg(e->>'id', ',' order by n) from json_array_elements(board('$CODE')) with ordinality t(e, n)")" \
  "$(V "select string_agg(e->>'id', ',' order by n) from json_array_elements(open_draw_people()->'people') with ordinality t(e, n)")"
for w in "$CODE" title is_exec picked_at menu activity lunch schedule '대표' ugeoji; do
  hasnt "돌려준 값에 '$w' 없음" "$w" "$R"
done
eq "값이 맞음(라라라: 팀 red, 방 없음, 빠지지 않음)" "경영팀|남|red||false" "$(V "select concat_ws('|', e->>'dept', e->>'gender', e->>'team', coalesce(e->>'room', ''), e->>'team_excluded') from json_array_elements(open_draw_people()->'people') e where e->>'name' = '라라라'")"
sql "insert into config (key, value) values ('team_exclude', '[2]')" >/dev/null
eq "팀 뽑기 제외(team_exclude [2]) → id 2 만 team_excluded=true" "2" "$(V "select string_agg(e->>'id', ',') from json_array_elements(open_draw_people()->'people') e where (e->>'team_excluded')::boolean")"
sql "update config set value = '[2' where key = 'team_exclude'" >/dev/null
eq "제외 형식이 틀리면 아무도 빠지지 않음(board 와 같음)" "0" "$(V "select count(*) from json_array_elements(open_draw_people()->'people') e where (e->>'team_excluded')::boolean")"
sql "delete from config where key = 'team_exclude'" >/dev/null
eq "authenticated 도 부를 수 있음" "8" "$($PSQL -d postgres -At -c "set role authenticated" -c "select json_array_length(open_draw_people()->'people')" 2>&1 | grep -v '^$')"
sql "truncate people restart identity" >/dev/null
eq "명단이 비면 {\"people\": []}" '{"people":[]}' "$(V "select open_draw_people()" | tr -d ' ')"
seed

# ── 팀 명단 ──────────────────────────────────────────────
title "open_team_people"
eq "맨 위 키는 people 하나" "people" "$(V "select string_agg(k, ',' order by k) from json_object_keys(open_team_people()) k")"
eq "팀이 정해진 사람만(라라라 하나), 키는 dept·name·team 뿐" "1|dept,name,team|경영팀/라라라/red" \
  "$(V "select json_array_length(open_team_people()->'people') || '|' || (select string_agg(k, ',' order by k) from json_object_keys(open_team_people()->'people'->0) k) || '|' || (select concat_ws('/', e->>'dept', e->>'name', e->>'team') from json_array_elements(open_team_people()->'people') e)")"
sql "update people set team = 'blue' where name in ('가나다', '차카타')" >/dev/null
eq "팀이 늘면 같이 늘고 부서·이름 순" "개발팀/가나다,경영팀/라라라,디자인팀/차카타" "$(V "select string_agg((e->>'dept') || '/' || (e->>'name'), ',' order by n) from json_array_elements(open_team_people()->'people') with ordinality t(e, n)")"
sql "update people set team = null" >/dev/null
eq "아무도 팀이 없으면 {\"people\": []}" '{"people":[]}' "$(V "select open_team_people()" | tr -d ' ')"
seed

# ── 방 채우기 ────────────────────────────────────────────
title "open_room_fill = admin_shuffle(…, 'room', 'fill')"
before_other=$(sql "select string_agg(concat_ws('/', id, team, menu, picked_at), ',' order by id) from people")
F=$(V "select open_room_fill()")
eq "돌려준 키가 admin_shuffle 과 같음" "assigned,cleared,mode,skipped,warnings,what" "$(V "select string_agg(k, ',' order by k) from json_object_keys('$F'::json) k")"
eq "room/fill, 비운 0명, 정한 5명, 성별 없는 다다다 건너뜀" "room|fill|0|5|다다다:no_gender|[]" \
  "$(V "select concat_ws('|', j->>'what', j->>'mode', j->>'cleared', j->>'assigned', (select string_agg((e->>'name') || ':' || (e->>'reason'), ',') from json_array_elements(j->'skipped') e), (j->'warnings')::text) from (select '$F'::json j) s")"
eq "미리 정한 방(파하가 m1·나나나 f1)은 그대로" "m1|f1" "$(sql "select (select room from people where name = '파하가') || '|' || (select room from people where name = '나나나')")"
eq "성별 있는 사람은 모두 방이 생김, 다다다만 없음" "다다다" "$(sql "select string_agg(name, ',') from people where room is null")"
eq "남자는 m 방, 여자는 f 방" "0" "$(sql "select count(*) from people where (gender = '남' and room !~ '^m') or (gender = '여' and room !~ '^f')")"
eq "팀·메뉴·뽑은 시각은 안 바뀜" "$before_other" "$(sql "select string_agg(concat_ws('/', id, team, menu, picked_at), ',' order by id) from people")"
rooms=$(sql "select string_agg(id || room, ',' order by id) from people where room is not null")
eq "두 번째 호출은 정한 0명" "0" "$(V "select open_room_fill()->>'assigned'")"
eq "두 번째 호출 뒤에도 방 그대로(전부 새로 섞지 않음)" "$rooms" "$(sql "select string_agg(id || room, ',' order by id) from people where room is not null")"
# 같은 일을 진행자 함수로 했을 때와 꼴이 같은지(같은 명단에서)
seed
G=$(V "select admin_shuffle('$CODE', 'room', 'fill')")
eq "admin_shuffle(fill) 의 결과와 같은 값(무작위가 끼지 않는 칸)" "room|fill|0|5|다다다:no_gender" \
  "$(V "select concat_ws('|', j->>'what', j->>'mode', j->>'cleared', j->>'assigned', (select string_agg((e->>'name') || ':' || (e->>'reason'), ',') from json_array_elements(j->'skipped') e)) from (select '$G'::json j) s")"
seed

# ── 점수 ─────────────────────────────────────────────────
title "open_score_state·open_score_add"
sql "update team_scores set score = 0; truncate score_requests" >/dev/null
eq "open_score_state 키·값" "blue,green,red,yellow|0,0,0,0" "$(V "select string_agg(k, ',' order by k) || '|' || string_agg(v, ',' order by k) from json_each_text(open_score_state()) t(k, v)")"
eq "score_state(비밀번호) 와 같은 값" "$(V "select score_state('$CODE')")" "$(V "select open_score_state()")"
eq "open_score_add 는 더한 뒤 네 팀 점수를 돌려줌" "blue,green,red,yellow|0,0,5,0" "$(V "select string_agg(k, ',' order by k) || '|' || string_agg(v, ',' order by k) from json_each_text(open_score_add('red', 5)) t(k, v)")"
eq "마이너스도 됨" "-3" "$(V "select open_score_add('blue', -3)->>'blue'")"
has "없는 팀 거절" "팀을 골라 주세요." "$(V "select open_score_add('purple', 1)")"
has "팀 null 거절" "팀을 골라 주세요." "$(V "select open_score_add(null, 1)")"
has "0점 거절" "점수를 넣어 주세요." "$(V "select open_score_add('red', 0)")"
has "점수 null 거절" "점수를 넣어 주세요." "$(V "select open_score_add('red', null)")"
has "1,000,001점 거절" "1,000,000점까지" "$(V "select open_score_add('red', 1000001)")"
has "-1,000,001점 거절" "1,000,000점까지" "$(V "select open_score_add('red', -1000001)")"
eq "1,000,000점은 됨" "1000005" "$(V "select open_score_add('red', 1000000)->>'red'")"
for bad in "'short'" "'has space 123'" "'가나다라마바사아'" "repeat('a', 65)" "''"; do
  has "요청 번호 형식 거절: $bad" "요청 번호는 8~64자" "$(V "select open_score_add('red', 1, $bad)")"
done
eq "거절된 호출은 점수를 안 바꿈" "1000005|-3" "$(sql "select (select score from team_scores where team = 'red') || '|' || (select score from team_scores where team = 'blue')")"
sql "update team_scores set score = 999999999 where team = 'green'" >/dev/null
has "합계가 1,000,000,000 넘으면 거절" "너무 커져요" "$(V "select open_score_add('green', 2, 'limit-req-0001')")"
eq "한도 거절 뒤 점수 그대로, 요청 번호도 남지 않음" "999999999|0" "$(sql "select (select score from team_scores where team = 'green') || '|' || (select count(*) from score_requests where req = 'limit-req-0001')")"
eq "같은 번호로 다시 보내면(이번엔 1점) 더해짐" "1000000000" "$(V "select open_score_add('green', 1, 'limit-req-0001')->>'green'")"
sql "update team_scores set score = 0" >/dev/null
eq "요청 번호 A 첫 번째: 더함" "7" "$(V "select open_score_add('yellow', 7, 'open-req-A-0001')->>'yellow'")"
eq "같은 번호 A 두 번째: 더하지 않고 지금 점수만" "7" "$(V "select open_score_add('yellow', 7, 'open-req-A-0001')->>'yellow'")"
eq "기존 score_add 로 같은 번호를 보내도 더하지 않음(번호 기록을 같이 씀)" "7" "$(V "select score_add('$CODE', 'yellow', 7, 'open-req-A-0001')->>'yellow'")"
rm -f "$OUT"/dup-*
for i in $(seq 1 8); do
  ( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select open_score_add('yellow', 10, 'open-req-B-0001')" >"$OUT/dup-$i.log" 2>&1 ) &
done
wait
eq "같은 번호 B 를 8개 동시에 보내도 한 번만 더함(7 → 17)" "17" "$(sql "select score from team_scores where team = 'yellow'")"
eq "8개 모두 오류 없음" "0" "$(grep -il 'error' "$OUT"/dup-*.log | wc -l | tr -d ' ')"
eq "번호 없이 두 번 보내면 두 번 더함" "19" "$(V "select open_score_add('yellow', 1)" >/dev/null; V "select open_score_add('yellow', 1)->>'yellow'")"

# ── 사전 답사 ────────────────────────────────────────────
title "open_visit_*"
sql "truncate site_visit_items restart identity; delete from config where key = 'site_visit_title'" >/dev/null
eq "open_visit_list: 처음은 빈 제목·빈 항목" '{"title":"","items":[]}' "$(V "select open_visit_list()" | tr -d ' ')"
A=$(V "select open_visit_add('  출입구 ', ' 문 확인 ')")
eq "open_visit_add 가 돌려준 키·값(visit_add 와 같은 꼴)" "done,id,memo,owner,sort_no,task,zone|출입구|문 확인|1" \
  "$(V "select (select string_agg(k, ',' order by k) from json_object_keys(j) k) || '|' || (j->>'zone') || '|' || (j->>'task') || '|' || (j->>'sort_no') from (select '$A'::json j) s")"
V "select open_visit_add('주차장', '버스 진입', '가나', '메모')" >/dev/null
eq "open_visit_list 는 visit_list(비밀번호) 와 같은 값" "$(V "select visit_list('$CODE')")" "$(V "select open_visit_list()")"
has "구역 빈 값 거절" "구역을 적어 주세요" "$(V "select open_visit_add('  ', 'T')")"
has "구역 null 거절" "구역을 적어 주세요" "$(V "select open_visit_add(null, 'T')")"
has "확인 항목 빈 값 거절" "확인 항목을 적어 주세요" "$(V "select open_visit_add('Z', chr(8203))")"
has "구역 41자 거절" "구역은 40자까지" "$(V "select open_visit_add(repeat('가', 41), 'T')")"
has "확인 항목 301자 거절" "확인 항목은 300자까지" "$(V "select open_visit_add('Z', repeat('가', 301))")"
has "담당 61자 거절" "담당은 60자까지" "$(V "select open_visit_add('Z', 'T', repeat('가', 61))")"
has "메모 1001자 거절" "메모는 1000자까지" "$(V "select open_visit_add('Z', 'T', '', repeat('가', 1001))")"
eq "담당·메모에 null 을 넘기면 ''" "|" "$(V "select (j->>'owner') || '|' || (j->>'memo') from (select open_visit_add('Z', 'T', null, null) j) s")"
eq "거절된 추가는 행을 안 남김(3개)" "3" "$(sql "select count(*) from site_visit_items")"
vsnap() { sql "select concat_ws('|', zone, task, owner, memo, done, hidden, sort_no) from site_visit_items where id = 1"; }
eq "open_visit_update(done) 가 고친 항목을 돌려줌" "1|true" "$(V "select (j->>'id') || '|' || (j->>'done') from (select open_visit_update(1, '{\"done\": true}') j) s")"
V "select open_visit_update(1, '{\"memo\": \"새 메모\", \"owner\": \"새 담당\"}')" >/dev/null
eq "허용 키(done·memo·owner)는 고쳐짐" "출입구|문 확인|새 담당|새 메모|t|f|1" "$(vsnap)"
for k in '{"hidden": true}' '{"memo": "x", "hidden": true}' '{"sort_no": 9}' '{"id": 9}' '{"done_at": null}' '{"deleted": true}'; do
  has "허용 키 밖 거절: $k" "보낸 내용이 올바르지 않아요" "$(V "select open_visit_update(1, '$k')")"
done
has "null 거절" "보낸 내용이 올바르지 않아요" "$(V "select open_visit_update(1, null)")"
has "배열 거절" "보낸 내용이 올바르지 않아요" "$(V "select open_visit_update(1, '[1]')")"
has "done 이 불리언이 아니면 거절" "보낸 내용이 올바르지 않아요" "$(V "select open_visit_update(1, '{\"done\": \"true\"}')")"
has "zone 빈 값 거절" "구역을 적어 주세요" "$(V "select open_visit_update(1, '{\"zone\": \" \"}')")"
has "task 301자 거절" "확인 항목은 300자까지" "$(V "select open_visit_update(1, jsonb_build_object('task', repeat('가', 301)))")"
has "없는 id 거절" "그 항목을 찾을 수 없어요" "$(V "select open_visit_update(9999, '{\"memo\": \"x\"}')")"
eq "거절된 고치기는 아무것도 안 바꿈(숨기지도 않음)" "출입구|문 확인|새 담당|새 메모|t|f|1" "$(vsnap)"
sql "update site_visit_items set hidden = true where id = 2" >/dev/null
has "숨긴 항목은 고칠 수 없음" "그 항목을 찾을 수 없어요" "$(V "select open_visit_update(2, '{\"memo\": \"x\"}')")"
eq "숨긴 항목은 목록에서 빠짐" "1,3" "$(V "select string_agg(e->>'id', ',') from json_array_elements(open_visit_list()->'items') e")"
eq "open_visit_title_set: 앞뒤 공백 정리해서 저장" "지어낸 답사 제목" "$(V "select open_visit_title_set('  지어낸 답사 제목 ')" >/dev/null; V "select open_visit_list()->>'title'")"
has "제목 301자 거절" "제목은 300자까지" "$(V "select open_visit_title_set(repeat('가', 301))")"
eq "제목 300자는 됨" "300" "$(V "select open_visit_title_set(repeat('가', 300))" >/dev/null; V "select char_length(open_visit_list()->>'title')")"
eq "제목 null 이면 빈 제목" "" "$(V "select open_visit_title_set(null)" >/dev/null; V "select open_visit_list()->>'title'")"
# 항목 상한(숨기지 않은 300개). 지금 보이는 항목 2개 + 숨긴 1개
sql "insert into site_visit_items (zone, task, sort_no) select 'F', 'f' || g, 100 + g from generate_series(1, 296) g" >/dev/null
eq "보이는 항목 298개 + 숨긴 1개(숨긴 것은 세지 않음)" "298|1" "$(sql "select count(*) filter (where not hidden) || '|' || count(*) filter (where hidden) from site_visit_items")"
eq "open_visit_add: 299개째까지는 들어감" "299" "$(V "select open_visit_add('Z', '299째')" >/dev/null; sql "select count(*) from site_visit_items where not hidden")"
eq "open_visit_add: 300개째는 들어감(299개 뒤)" "300" "$(V "select open_visit_add('Z', '300째')" >/dev/null; sql "select count(*) from site_visit_items where not hidden")"
has "open_visit_add: 301개째는 거절" "항목이 너무 많아요(300개까지)" "$(V "select open_visit_add('Z', '301째')")"
eq "거절되면 개수 그대로(300)" "300" "$(sql "select count(*) from site_visit_items where not hidden")"
eq "관리자용 visit_add 는 상한 없이 301개째도 들어감" "301" "$(V "select visit_add('$CODE', 'Z', '관리자 301째')" >/dev/null; sql "select count(*) from site_visit_items where not hidden")"
sql "delete from site_visit_items where id > 3; select setval(pg_get_serial_sequence('site_visit_items', 'id'), 3)" >/dev/null

# ── 지우기·덮어쓰기는 여전히 비밀번호 ─────────────────────
title "지우기·덮어쓰기 함수는 비밀번호 없이/틀린 비밀번호로 막힘(기존 그대로)"
sql "update people set team = 'red', picked_at = now(), room = 'm2' where name = '가나다'" >/dev/null
V "select open_visit_update(1, '{\"done\": true}')" >/dev/null
ps0=$(snap); vs0=$(sql "select md5(string_agg(i::text, '' order by id)) from site_visit_items i"); sc0=$(sql "select string_agg(score::text, ',' order by team) from team_scores")
for call in "admin_reset(%s, null)" "admin_reset(%s, 1)" "admin_clear(%s, 'room')" "admin_clear(%s, 'score')" "admin_reset_all(%s)" \
            "admin_shuffle(%s, 'room', 'all')" "admin_shuffle(%s, 'team', 'fill')" "admin_remove(%s, 1)" "visit_hide(%s, 1)" "visit_uncheck_all(%s)" \
            "board(%s)" "score_add(%s, 'red', 1)"; do
  fn=${call%%(*}
  for pw in "null" "''" "'wrong-password'"; do
    has "$(printf "$call" "$pw") 거절" "관리자 비밀번호가 틀렸어요." "$(anon "select $(printf "$call" "$pw")")"
  done
done
eq "거절된 호출은 명단·답사 항목·점수를 안 바꿈" "$ps0|$vs0|$sc0" "$(snap)|$(sql "select md5(string_agg(i::text, '' order by id)) from site_visit_items i")|$(sql "select string_agg(score::text, ',' order by team) from team_scores")"
eq "진행자 함수는 맞는 비밀번호로 그대로 동작(board 에 title 있음)" "대표" "$(V "select e->>'title' from json_array_elements(board('$CODE')) e where e->>'name' = '라라라'")"

# ── 관리자 비밀번호가 설정 전일 때 ───────────────────────
title "관리자 비밀번호가 설정 전이면 open_* 도 거절(감싸개라서)"
sql "update config set value = '여기를-바꾸세요' where key = 'admin_code'" >/dev/null
has "open_score_state 거절" "관리자 비밀번호가 아직 설정되지 않았어요" "$(V "select open_score_state()")"
has "open_visit_list 거절" "관리자 비밀번호가 아직 설정되지 않았어요" "$(V "select open_visit_list()")"
has "open_room_fill 거절" "관리자 비밀번호가 아직 설정되지 않았어요" "$(V "select open_room_fill()")"
eq "명단 읽기(open_draw_people)는 감싸개가 아니라 그대로 됨" "8" "$(V "select json_array_length(open_draw_people()->'people')")"
sql "update config set value = '$CODE' where key = 'admin_code'" >/dev/null

# ── 강의 테이블 배정 ─────────────────────────────────────
title "open_lecture_tables"
LT='{"title":"견본 강의","subtitle":"2일차","stage":"강사·스크린","tables":[{"no":"T1","dept":"개발팀","color":"#1f5fc4","members":["가나다 사원","라마바 대리"]}]}'
eq "인자 없음·json·security definer·stable·search_path=public" "|json|true|s|{search_path=public}" \
  "$(sql "select concat_ws('|', pg_get_function_arguments(oid), prorettype::regtype, prosecdef::text, provolatile, proconfig::text) from pg_proc where proname = 'open_lecture_tables'")"
eq "anon·authenticated 는 실행 가능, PUBLIC 은 못 함" "true|true|false" \
  "$(sql "select concat_ws('|', has_function_privilege('anon', oid, 'execute')::text, has_function_privilege('authenticated', oid, 'execute')::text, has_function_privilege('nobody_test', oid, 'execute')::text) from pg_proc where proname = 'open_lecture_tables'")"
sql "delete from config where key = 'lecture_tables'" >/dev/null
eq "config 에 값이 없으면 null" "t" "$(V "select open_lecture_tables() is null")"
sql "insert into config (key, value) values ('lecture_tables', '$LT')" >/dev/null
eq "값이 있으면 저장한 글 그대로" "$LT" "$(V "select open_lecture_tables()")"
has "anon 은 config 표를 직접 못 읽음" "permission denied for table config" "$(anon "select value from config where key = 'lecture_tables'")"
sql "update config set value = '' where key = 'lecture_tables'" >/dev/null
eq "빈 글자면 null" "t" "$(V "select open_lecture_tables() is null")"
sql "update config set value = E' \t\r\n ' where key = 'lecture_tables'" >/dev/null
eq "공백·탭·줄바꿈만 있어도 null" "t" "$(V "select open_lecture_tables() is null")"
sql "update config set value = '{\"title\":' where key = 'lecture_tables'" >/dev/null
has "깨진 JSON 이면 오류(null 로 숨기지 않음)" "invalid input syntax for type json" "$(V "select open_lecture_tables()")"
sql "delete from config where key = 'lecture_tables'" >/dev/null

# ── 사전 답사 구역만 따로 ─────────────────────────────────
title "supabase_site_visit.sql 만 따로 적용(사전 답사 이전 판 DB 위에)"
sql "create database t2" >/dev/null
DB=t2 run_file "$HERE/car_db_supabase_stub.sql" "$OUT/t2stub.log"
DB=t2 run_file "$OUT/before.sql" "$OUT/t2a.log" && ok "이전 판 Run 오류 없음" || ng "이전 판 Run" "$(tail -5 "$OUT/t2a.log")"
eq "이전 판에는 open_visit_* 없음" "0" "$(DB=t2 sql "select count(*) from pg_proc where proname like 'open\_visit\_%'")"
DB=t2 run_file "$VISIT_FILE" "$OUT/t2b.log" && ok "supabase_site_visit.sql 첫 Run 오류 없음" || ng "첫 Run" "$(tail -5 "$OUT/t2b.log")"
DB=t2 run_file "$VISIT_FILE" "$OUT/t2c.log" && ok "supabase_site_visit.sql 두 번째 Run 오류 없음" || ng "두 번째 Run" "$(tail -5 "$OUT/t2c.log")"
eq "open_visit_* 4개, anon 실행 가능" "4" "$(DB=t2 sql "select count(*) from pg_proc where proname like 'open\_visit\_%' and has_function_privilege('anon', oid, 'execute') and not has_function_privilege('nobody_test', oid, 'execute')")"
eq "anon 이 open_visit_add·open_visit_list 를 부름" "1" "$(DB=t2 V "select open_visit_add('Z', 'T')" >/dev/null; DB=t2 V "select json_array_length(open_visit_list()->'items')")"
$PSQL -d postgres -c "drop database t2" >/dev/null 2>&1

# ── 운영 적용 파일(선택) ─────────────────────────────────
if [ -n "${PROD_APPLY_SQL:-}" ]; then
  title "운영 적용 파일(PROD_APPLY_SQL)"
  body=$(grep -v '^ *--' "$PROD_APPLY_SQL")
  eq "실행 문장에 표·데이터를 바꾸는 말(insert·update·delete·alter·drop·truncate) 없음" "0" "$(printf '%s\n' "$body" | grep -ciE '\b(insert|update|delete|alter|drop|truncate)\b')"
  eq "실행 문장은 create or replace function·revoke·grant·notify 만(문장 시작 기준)" "" \
    "$(printf '%s\n' "$body" | grep -E '^[a-z]' | grep -vE '^(create or replace function|revoke all on function|grant execute on function|notify pgrst|language (sql|plpgsql)|begin|end \$\$;|\$\$;|  )' | head -3)"
  eq "관리자 비밀번호 값을 적지 않음(admin_code 는 키 이름으로만)" "0" "$(grep -cE "admin_code'[[:space:]]*,|여기를-바꾸세요|$CODE" "$PROD_APPLY_SQL")"
  sql "create database t3" >/dev/null
  DB=t3 run_file "$HERE/car_db_supabase_stub.sql" "$OUT/t3stub.log"
  if git -C "$ROOT" show "$OLD_REV:supabase.sql" 2>/dev/null | sed "s/values ('admin_code', '여기를-바꾸세요')/values ('admin_code', '$CODE')/" >"$OUT/old.sql" && [ -s "$OUT/old.sql" ]; then
    DB=t3 run_file "$OUT/old.sql" "$OUT/t3a.log" && ok "예전 판($OLD_REV) supabase.sql Run 오류 없음" || ng "예전 판 Run" "$(tail -5 "$OUT/t3a.log")"
    eq "예전 판에는 open_* 가 없음" "0" "$(DB=t3 sql "select count(*) from pg_proc where proname like 'open\_%'")"
    DB=t3 sql "insert into people (dept, name, gender, room) values ('개발팀', '가나다', '남', null), ('영업팀', '나나나', '여', 'f2')" >/dev/null
    DB=t3 sql "update team_scores set score = 4 where team = 'red'" >/dev/null
    before3=$(DB=t3 sql "select md5(string_agg(p::text, '' order by id)) from people p")
    DB=t3 run_file "$PROD_APPLY_SQL" "$OUT/t3b.log" && ok "예전 판 위에 운영 적용 파일 첫 Run 오류 없음" || ng "운영 적용 파일 첫 Run" "$(tail -5 "$OUT/t3b.log")"
    DB=t3 run_file "$PROD_APPLY_SQL" "$OUT/t3c.log" && ok "운영 적용 파일 두 번째 Run 오류 없음" || ng "운영 적용 파일 두 번째 Run" "$(tail -5 "$OUT/t3c.log")"
    eq "적용 뒤 명단·점수는 그대로" "$before3|4" "$(DB=t3 sql "select md5(string_agg(p::text, '' order by id)) from people p")|$(DB=t3 sql "select score from team_scores where team = 'red'")"
    eq "open_* 9개의 인자·반환·본문·권한 설정이 supabase.sql 로 만든 것과 같음" "$FP_MAIN" "$(DB=t3 fp)"
    eq "anon·authenticated 실행 가능, PUBLIC 은 못 함" "18|0" "$(DB=t3 sql "select count(*) from pg_proc p, unnest(array['anon', 'authenticated']) r where proname in ($OPEN_FNS) and has_function_privilege(r, p.oid, 'execute')")|$(DB=t3 sql "select count(*) from pg_proc p where proname in ($OPEN_FNS) and has_function_privilege('nobody_test', p.oid, 'execute')")"
    eq "anon 으로 부름(점수·명단·방 채우기·답사)" "4|2|1|0" \
      "$(DB=t3 V "select open_score_state()->>'red'")|$(DB=t3 V "select json_array_length(open_draw_people()->'people')")|$(DB=t3 V "select open_room_fill()->>'assigned'")|$(DB=t3 V "select json_array_length(open_visit_list()->'items')")"
    has "예전 판 위에서도 지우기 함수는 비밀번호 필요" "관리자 비밀번호가 틀렸어요." "$(DB=t3 anon "select admin_reset_all('wrong-password')")"
    DB=t3 run_file "$OUT/full.sql" "$OUT/t3d.log" && ok "그 위에 새 supabase.sql 전체 Run 도 오류 없음" || ng "그 위에 supabase.sql Run" "$(tail -5 "$OUT/t3d.log")"
  else
    ng "예전 판($OLD_REV) supabase.sql 을 git 에서 꺼내지 못함" "OLD_REV 를 맞춰 주세요"
  fi
  $PSQL -d postgres -c "drop database t3" >/dev/null 2>&1
  run_file "$PROD_APPLY_SQL" "$OUT/p1.log" && ok "새 supabase.sql 위에 운영 적용 파일 Run 오류 없음" || ng "새 supabase.sql 위에 Run" "$(tail -5 "$OUT/p1.log")"
  run_file "$PROD_APPLY_SQL" "$OUT/p2.log" && ok "한 번 더 Run 오류 없음" || ng "한 번 더 Run" "$(tail -5 "$OUT/p2.log")"
  eq "그 뒤 함수 지문 그대로" "$FP_MAIN" "$(fp)"
fi

echo
echo "════════════════════════════"
echo "통과 $PASS, 실패 $FAIL"
[ "$FAIL" = 0 ]
