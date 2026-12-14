#!/bin/bash
# 초성 게임(chosung_list·chosung_add·chosung_update·chosung_delete·chosung_move·open_chosung_list) DB 시험.
# 로컬 임시 Postgres 에서만 돈다(운영 DB·인터넷에 닿지 않음). tests/.pgdata·tests/run.mjs 시험 환경과 따로다.
#
# 돌리기:  bash tests/chosung_db_test.sh   (저장소 맨 위에서. 약 10초)
#   (Postgres 도구 위치가 다르면  PG_BIN=/경로/bin bash tests/chosung_db_test.sh)
#
# 하는 일: 임시 폴더에 새 Postgres 클러스터를 만들어 127.0.0.1 의 빈 포트로 띄우고(visit_db_test.sh 와 같은 방식),
#   Supabase 흉내 → '초성 게임 이전 판'(supabase.sql 에서 초성 구역을 뺀 것) 위에 초성 구역만 두 번 적용(운영에 붙이는 방식)
#   → 그 위에 supabase.sql 전체를 한 번 더 → 시험 → 클러스터 삭제. 견본 문제는 모두 지어낸 것이고 관리자 비밀번호도 시험용 값이다.
set -u

PG_BIN=${PG_BIN:-/opt/homebrew/bin}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
SQL_FILE="$ROOT/supabase.sql"
CODE='chosung-test-only-Pw-0123456789'   # 시험용 관리자 비밀번호(진짜 아님)
MARK='-- ── 초성 게임 ──'

PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  통과: $1"; }
ng() { FAIL=$((FAIL + 1)); echo "  실패: $1"; [ -n "${2:-}" ] && echo "        $2"; }
eq() { if [ "$3" = "$2" ]; then ok "$1"; else ng "$1" "기대: [$2] / 실제: [$3]"; fi; }
has() { case "$3" in *"$2"*) ok "$1" ;; *) ng "$1" "기대 문구: [$2] / 실제: [$3]" ;; esac; }
title() { echo; echo "■ $1"; }

for b in initdb pg_ctl psql postgres; do
  if [ ! -x "$PG_BIN/$b" ]; then echo "찾을 수 없음: $PG_BIN/$b (PG_BIN 을 맞춰 주세요)"; exit 2; fi
done

DATA=$(mktemp -d "${TMPDIR:-/tmp}/chosung_db_test.XXXXXX") || exit 2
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
sql()  { $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }                       # postgres(소유자)로
anon() { $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "$1" 2>&1; }    # 화면(anon)으로
run_file() { $PSQL -d postgres -v ON_ERROR_STOP=1 -f "$1" >"$2" 2>&1; }
V() { anon "$1" | grep -v '^$'; }                                                       # anon 으로 부르고 빈 줄 뺀 결과
# 목록을 'id:정답:힌트' 를 쉼표로 이은 한 줄로(순서 그대로)
L() { V "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.map(i=>i.id+":"+i.answer+":"+i.hint).join(","))'; }
ANS() { V "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.map(i=>i.answer).join(","))'; }

sed "s/values ('admin_code', '여기를-바꾸세요')/values ('admin_code', '$CODE')/" "$SQL_FILE" >"$OUT/full.sql"
awk -v m="$MARK" 'index($0, m) == 1 { exit } { print }' "$OUT/full.sql" >"$OUT/before.sql"
awk -v m="$MARK" 'index($0, m) == 1 { on = 1 } on { print }' "$SQL_FILE" >"$OUT/section.sql"

title "파일 모양"
eq "supabase.sql 에 초성 게임 구역이 한 번만 있음" "1" "$(grep -c -F -- "$MARK" "$SQL_FILE")"
eq "초성 구역은 supabase.sql 맨 끝까지" "1" "$(grep -c -F -- "$MARK" "$OUT/section.sql")"
eq "구역을 뺀 supabase.sql 에는 chosung_ 코드가 없음(맨 위 설명 주석 제외)" "0" "$(grep -v '^ *--' "$OUT/before.sql" | grep -c 'chosung_')"
eq "구역에는 데이터를 지우거나 기존 객체를 바꾸는 문장이 없음(drop·truncate·alter … 표)" "0" "$(grep -v '^ *--' "$OUT/section.sql" | grep -ciE '^\s*(drop |truncate |delete from (config|people)|alter table public\.(people|config))')"

# ── 설치: 이전 판 + 구역만(운영에 붙이는 방식) ─────────────
title "설치 ① 초성 이전 판 DB + 초성 구역만 두 번"
run_file "$HERE/car_db_supabase_stub.sql" "$OUT/stub.log" && ok "Supabase 흉내(anon·authenticated, 기본 권한)" || { ng "Supabase 흉내" "$(cat "$OUT/stub.log")"; exit 1; }
if run_file "$OUT/before.sql" "$OUT/before.log"; then ok "이전 판 supabase.sql Run 오류 없음"; else ng "이전 판 Run" "$(tail -5 "$OUT/before.log")"; exit 1; fi
eq "이전 판에는 chosung_quiz 가 없음" "" "$(sql "select to_regclass('public.chosung_quiz')")"
if run_file "$OUT/section.sql" "$OUT/apply1.log"; then ok "초성 구역 첫 Run 오류 없음"; else ng "초성 구역 첫 Run" "$(tail -5 "$OUT/apply1.log")"; exit 1; fi
eq "표 1개·chosung_ 함수 6개(안쪽 함수 chosung_item_json 포함)·open_chosung_list 1개가 생김" "1/6/1" "$(sql "select (to_regclass('public.chosung_quiz') is not null)::int")/$(sql "select count(*) from pg_proc where proname like 'chosung\_%'")/$(sql "select count(*) from pg_proc where proname = 'open_chosung_list'")"
sql "select chosung_add('$CODE', '김밥', '음식')" >/dev/null
before=$(sql "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")
if run_file "$OUT/section.sql" "$OUT/apply2.log"; then ok "초성 구역 두 번째 Run 오류 없음"; else ng "초성 구역 두 번째 Run" "$(tail -5 "$OUT/apply2.log")"; fi
eq "두 번째 Run 뒤 문제 그대로" "$before" "$(sql "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
if run_file "$OUT/full.sql" "$OUT/full0.log"; then ok "그 위에 supabase.sql 전체 Run 오류 없음"; else ng "그 위에 supabase.sql 전체 Run" "$(tail -5 "$OUT/full0.log")"; fi
eq "그 뒤에도 문제 그대로" "$before" "$(sql "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 권한 ─────────────────────────────────────────────────
title "① 비밀번호 없음·틀림 → 모든 chosung_* 오류"
sql "select chosung_add('$CODE', '지킬 문제', '')" >/dev/null
for call in "chosung_list(%s)" "chosung_add(%s, 'A')" "chosung_update(%s, 1, '{\"hint\": \"x\"}'::jsonb)" "chosung_delete(%s, 1)" "chosung_move(%s, 1, 'down')"; do
  fn=${call%%(*}
  for pw in "'wrong-password'" "null" "''"; do
    q="select $(printf "$call" "$pw")"
    has "$fn: 비밀번호 $pw 거절" "관리자 비밀번호가 틀렸어요." "$(anon "$q")"
  done
done
eq "거절된 호출은 아무것도 안 바꿈(문제 1개 그대로)" "1:지킬 문제:" "$(L)"
sql "truncate chosung_quiz restart identity" >/dev/null

title "② anon 은 표를 직접 읽거나 쓸 수 없음"
has "select 거부" "permission denied for table chosung_quiz" "$(anon "select * from chosung_quiz")"
has "insert 거부" "permission denied for table chosung_quiz" "$(anon "insert into chosung_quiz (answer, sort_no) values ('a', 1)")"
has "update 거부" "permission denied for table chosung_quiz" "$(anon "update chosung_quiz set answer = 'x'")"
has "delete 거부" "permission denied for table chosung_quiz" "$(anon "delete from chosung_quiz")"
has "authenticated 도 select 거부" "permission denied for table chosung_quiz" "$($PSQL -d postgres -At -c "set role authenticated" -c "select * from chosung_quiz" 2>&1)"
has "authenticated 도 insert 거부" "permission denied for table chosung_quiz" "$($PSQL -d postgres -At -c "set role authenticated" -c "insert into chosung_quiz (answer, sort_no) values ('a', 1)" 2>&1)"
has "id 번호표(시퀀스)도 anon 이 못 씀" "permission denied for sequence chosung_quiz_id_seq" "$(anon "select nextval('chosung_quiz_id_seq')")"
has "chosung_item_json(안쪽 함수)은 anon 이 직접 못 부름" "permission denied for function chosung_item_json" "$(anon "select chosung_item_json(null::chosung_quiz)")"
eq "표는 RLS 켜짐·정책 없음" "t/0" "$(sql "select relrowsecurity from pg_class where oid = 'public.chosung_quiz'::regclass")/$(sql "select count(*) from pg_policies where tablename = 'chosung_quiz'")"
has "PUBLIC 으로만 권한을 받는 역할은 chosung_list 를 못 부름" "permission denied for function chosung_list" "$($PSQL -d postgres -At -c "set role nobody_test" -c "select chosung_list('$CODE')" 2>&1)"
has "PUBLIC 으로만 권한을 받는 역할은 open_chosung_list 도 못 부름" "permission denied for function open_chosung_list" "$($PSQL -d postgres -At -c "set role nobody_test" -c "select open_chosung_list()" 2>&1)"
eq "chosung_ 함수 5개를 anon 이 실행할 수 있음(안쪽 함수 제외)" "5" "$(sql "select count(*) from pg_proc p where proname like 'chosung\_%' and proname <> 'chosung_item_json' and has_function_privilege('anon', p.oid, 'execute')")"
eq "authenticated 도 chosung_list 를 부를 수 있음" '[]' "$($PSQL -d postgres -At -c "set role authenticated" -c "select chosung_list('$CODE')" 2>&1 | grep -v '^$' | tr -d ' ')"
eq "함수는 모두 security definer + search_path=public(안쪽 함수 chosung_item_json 만 invoker)" "6" "$(sql "select count(*) from pg_proc where (proname like 'chosung\_%' and proname <> 'chosung_item_json' or proname = 'open_chosung_list') and prosecdef and proconfig::text = '{search_path=public}'")"

title "③ open_chosung_list: anon 이 부를 수 있고 읽기만 함"
eq "비어 있으면 []" '[]' "$(V "select open_chosung_list()" | tr -d ' ')"
V "select chosung_add('$CODE', '김밥', '음식')" >/dev/null
V "select chosung_add('$CODE', '떡볶이', '분식')" >/dev/null
eq "chosung_list 와 같은 값" "$(V "select chosung_list('$CODE')")" "$(V "select open_chosung_list()")"
eq "목록 항목의 키는 answer·hint·id·sort_no 뿐" "answer,hint,id,sort_no" "$(V "select open_chosung_list()" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(Object.keys(j[0]).sort().join(","))')"
eq "authenticated 도 부를 수 있음" "2" "$($PSQL -d postgres -At -c "set role authenticated" -c "select json_array_length(open_chosung_list())" 2>&1 | grep -v '^$')"
eq "open_ 로 시작하고 chosung 이 든 함수는 open_chosung_list 하나뿐(쓰기용 없음)" "open_chosung_list" "$(sql "select string_agg(proname, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname like 'open\_%' and proname like '%chosung%'")"
eq "open_chosung_list 는 인자가 없음" "0" "$(sql "select pronargs from pg_proc where proname = 'open_chosung_list'")"
has "비밀번호를 줘서 부르면 없는 함수" "does not exist" "$(anon "select open_chosung_list('$CODE')")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 흐름 ─────────────────────────────────────────────────
title "④ 더하기 → 고치기 → 순서 → 지우기"
eq "처음 목록은 []" '[]' "$(V "select chosung_list('$CODE')" | tr -d ' ')"
a1=$(V "select chosung_add('$CODE', '  김밥  ', '  음식 ')")
eq "chosung_add 가 돌려준 모양(앞뒤 공백 정리, sort_no=1)" '{"id":1,"answer":"김밥","hint":"음식","sort_no":1}' "$(echo "$a1" | tr -d ' \n')"
a2=$(V "select chosung_add('$CODE', '떡볶이')")
eq "힌트를 안 주면 ''·sort_no=2" '{"id":2,"answer":"떡볶이","hint":"","sort_no":2}' "$(echo "$a2" | tr -d ' \n')"
V "select chosung_add('$CODE', '비빔밥', '한식')" >/dev/null
eq "목록은 sort_no 순" "1:김밥:음식,2:떡볶이:,3:비빔밥:한식" "$(L)"
eq "목록 항목의 키는 id·answer·hint·sort_no 뿐" "answer,hint,id,sort_no" "$(V "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(Object.keys(j[0]).sort().join(","))')"

u=$(V "select chosung_update('$CODE', 1, '{\"answer\": \"  김치찌개 \"}')")
eq "answer 만 고침(힌트 그대로, 공백 정리)·고친 줄을 돌려줌" '{"id":1,"answer":"김치찌개","hint":"음식","sort_no":1}' "$(echo "$u" | tr -d ' \n')"
u=$(V "select chosung_update('$CODE', 1, '{\"hint\": \"한식\"}')")
eq "hint 만 고침(정답 그대로)" '{"id":1,"answer":"김치찌개","hint":"한식","sort_no":1}' "$(echo "$u" | tr -d ' \n')"
V "select chosung_update('$CODE', 1, '{\"hint\": \"\"}')" >/dev/null
eq "hint 를 ''로 지울 수 있음" "1:김치찌개:,2:떡볶이:,3:비빔밥:한식" "$(L)"
V "select chosung_update('$CODE', 3, '{\"hint\": null}')" >/dev/null
eq "hint null 은 ''" "1:김치찌개:,2:떡볶이:,3:비빔밥:" "$(L)"
V "select chosung_update('$CODE', 1, '{\"answer\": \"김밥\", \"hint\": \"음식\"}')" >/dev/null
eq "둘을 한꺼번에 고침" "1:김밥:음식,2:떡볶이:,3:비빔밥:" "$(L)"
eq "빈 객체는 그대로" "1:김밥:음식,2:떡볶이:,3:비빔밥:" "$(V "select chosung_update('$CODE', 1, '{}')" >/dev/null; L)"
has "모르는 키는 오류" "보낸 내용이 올바르지 않아요" "$(V "select chosung_update('$CODE', 1, '{\"hint\": \"x\", \"sort_no\": 9}')")"
has "id 도 못 고침" "보낸 내용이 올바르지 않아요" "$(V "select chosung_update('$CODE', 1, '{\"id\": 9}')")"
has "배열은 오류" "보낸 내용이 올바르지 않아요" "$(V "select chosung_update('$CODE', 1, '[1]')")"
has "null 은 오류" "보낸 내용이 올바르지 않아요" "$(V "select chosung_update('$CODE', 1, null)")"
has "answer 가 문자열이 아니면 오류" "정답을 적어 주세요" "$(V "select chosung_update('$CODE', 1, '{\"answer\": 5}')")"
has "answer 를 비우면 오류" "정답을 적어 주세요" "$(V "select chosung_update('$CODE', 1, '{\"answer\": \" \"}')")"
has "answer 가 null 이면 오류" "정답을 적어 주세요" "$(V "select chosung_update('$CODE', 1, '{\"answer\": null}')")"
has "answer 31자 오류" "정답은 30자까지" "$(V "select chosung_update('$CODE', 1, jsonb_build_object('answer', repeat('가', 31)))")"
has "hint 61자 오류" "힌트는 60자까지" "$(V "select chosung_update('$CODE', 1, jsonb_build_object('hint', repeat('가', 61)))")"
has "hint 가 숫자면 오류" "보낸 내용이 올바르지 않아요" "$(V "select chosung_update('$CODE', 1, '{\"hint\": 5}')")"
eq "검사에 걸린 호출들은 아무것도 안 바꿈" "1:김밥:음식,2:떡볶이:,3:비빔밥:" "$(L)"
has "없는 id 는 오류" "그 문제를 찾을 수 없어요" "$(V "select chosung_update('$CODE', 9999, '{\"hint\": \"x\"}')")"

# 순서: 1 김밥, 2 떡볶이, 3 비빔밥
m=$(V "select chosung_move('$CODE', 2, 'up')")
eq "up: 돌려준 목록이 바뀐 뒤 전체 목록(chosung_list 와 같은 모양)" "$(V "select chosung_list('$CODE')")" "$m"
eq "떡볶이를 위로 → 떡볶이, 김밥, 비빔밥" "떡볶이,김밥,비빔밥" "$(ANS)"
eq "sort_no 는 1,2,3 그대로(번호를 맞바꿈)" "1,2,3" "$(sql "select string_agg(sort_no::text, ',' order by sort_no) from chosung_quiz")"
V "select chosung_move('$CODE', 2, 'down')" >/dev/null
eq "떡볶이를 아래로 → 김밥, 떡볶이, 비빔밥(원래대로)" "김밥,떡볶이,비빔밥" "$(ANS)"
V "select chosung_move('$CODE', 1, 'up')" >/dev/null
eq "맨 위에서 up 은 오류 없이 그대로" "김밥,떡볶이,비빔밥" "$(ANS)"
eq "맨 위에서 up 도 목록을 돌려줌" "3" "$(V "select json_array_length(chosung_move('$CODE', 1, 'up'))")"
V "select chosung_move('$CODE', 3, 'down')" >/dev/null
eq "맨 아래에서 down 은 오류 없이 그대로" "김밥,떡볶이,비빔밥" "$(ANS)"
V "select chosung_move('$CODE', 1, 'down')" >/dev/null
V "select chosung_move('$CODE', 1, 'down')" >/dev/null
eq "김밥을 두 번 아래로 → 떡볶이, 비빔밥, 김밥" "떡볶이,비빔밥,김밥" "$(ANS)"
has "없는 id 옮기기는 오류" "그 문제를 찾을 수 없어요" "$(V "select chosung_move('$CODE', 9999, 'up')")"
has "방향이 up·down 이 아니면 오류" "방향이 올바르지 않아요" "$(V "select chosung_move('$CODE', 1, 'left')")"
has "방향이 null 이면 오류" "방향이 올바르지 않아요" "$(V "select chosung_move('$CODE', 1, null)")"
eq "오류난 호출은 순서를 안 바꿈" "떡볶이,비빔밥,김밥" "$(ANS)"
# 지운 자리(번호에 빈틈)가 있어도 이웃과 바뀜
V "select chosung_add('$CODE', '순대', '분식')" >/dev/null
V "select chosung_delete('$CODE', 3)" >/dev/null
eq "지우면 실제로 행이 사라짐(없는 id)" "0" "$(sql "select count(*) from chosung_quiz where id = 3")"
eq "지운 뒤 목록" "떡볶이,김밥,순대" "$(ANS)"
eq "번호에 빈틈이 있다(1,3,4)" "1,3,4" "$(sql "select string_agg(sort_no::text, ',' order by sort_no) from chosung_quiz")"
V "select chosung_move('$CODE', 4, 'up')" >/dev/null
eq "빈틈이 있어도 순대가 이웃(김밥)과 바뀜" "떡볶이,순대,김밥" "$(ANS)"
V "select chosung_move('$CODE', 4, 'up')" >/dev/null
V "select chosung_move('$CODE', 4, 'up')" >/dev/null
eq "순대를 맨 위까지 → 순대, 떡볶이, 김밥" "순대,떡볶이,김밥" "$(ANS)"
eq "지운 뒤 더하면 맨 뒤(sort_no=max+1)" "5" "$(V "select chosung_add('$CODE', '라면')" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).sort_no)')"
has "없는 id 지우기는 오류" "그 문제를 찾을 수 없어요" "$(V "select chosung_delete('$CODE', 9999)")"
has "이미 지운 id 를 또 지우면 오류" "그 문제를 찾을 수 없어요" "$(V "select chosung_delete('$CODE', 3)")"
eq "chosung_delete 는 아무것도 돌려주지 않음" "" "$(V "select chosung_delete('$CODE', 5)")"
eq "지운 뒤 남은 목록" "순대,떡볶이,김밥" "$(ANS)"
# 번호가 같은 예전 데이터(소유자가 직접 넣은 경우)도 순서가 바뀜
sql "truncate chosung_quiz restart identity; insert into chosung_quiz (answer, sort_no) values ('가', 7), ('나', 7)" >/dev/null
V "select chosung_move('$CODE', 2, 'up')" >/dev/null
eq "sort_no 가 같은 둘도 up 으로 순서가 바뀜" "나,가" "$(ANS)"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 입력 검사 ────────────────────────────────────────────
title "⑤ 입력 검사(빈 값·보이지 않는 글자·길이)"
n0=$(sql "select count(*) from chosung_quiz")
INV="chr(9) || chr(160) || chr(12288) || chr(8203) || chr(8205) || chr(8288) || chr(65279)"
has "정답이 빈 문자열이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', '')")"
has "정답이 null 이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', null)")"
has "정답이 공백만이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', '    ')")"
for spec in "탭만:chr(9)" "전각 공백(U+3000)만:chr(12288)" "폭 없는 공백(U+200B)만:chr(8203)" "NBSP·BOM:chr(160) || chr(65279)" "섞어서 전부:$INV"; do
  nm=${spec%%:*}; ex=${spec#*:}
  has "정답이 보이지 않는 글자($nm)뿐이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', $ex, '음식')")"
done
has "정답 31자 거부" "정답은 30자까지" "$(V "select chosung_add('$CODE', repeat('가', 31))")"
has "힌트 61자 거부" "힌트는 60자까지" "$(V "select chosung_add('$CODE', 'A', repeat('가', 61))")"
eq "거부된 추가는 행을 안 남김" "$n0" "$(sql "select count(*) from chosung_quiz")"
r=$(V "select chosung_add('$CODE', repeat('가', 30), repeat('나', 60))")
eq "경계값(정답 30자·힌트 60자)은 가능" "30/60" "$(echo "$r" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([j.answer,j.hint].map(s=>[...s].length).join("/"))')"
eq "빈 힌트는 가능" "" "$(V "select chosung_add('$CODE', '라면', '')" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).hint)')"
eq "힌트가 null 이어도 ''" "" "$(V "select chosung_add('$CODE', '우동', null)" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).hint)')"
eq "힌트가 보이지 않는 글자뿐이면 ''" "" "$(V "select chosung_add('$CODE', '냉면', $INV)" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).hint)')"
eq "정답 앞뒤의 보이지 않는 글자를 지움" "가" "$(V "select chosung_add('$CODE', $INV || '가' || $INV)" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).answer)')"
eq "정리한 뒤 길이로 셈: 보이지 않는 글자 30개 + 정답 30자는 가능" "30" "$(V "select chosung_add('$CODE', repeat(chr(8203), 30) || repeat('가', 30))" | node -e 'console.log([...JSON.parse(require("fs").readFileSync(0,"utf8")).answer].length)')"
has "이모지 31자 정답은 거부(바이트가 아니라 글자 수)" "정답은 30자까지" "$(V "select chosung_add('$CODE', repeat(chr(128512), 31))")"
eq "이모지 30자 정답은 가능" "30" "$(V "select chosung_add('$CODE', repeat(chr(128512), 30))" | node -e 'console.log([...JSON.parse(require("fs").readFileSync(0,"utf8")).answer].length)')"
eq "한글을 NFC 로 맞춤(NFD 입력 → NFC)" "t" "$(V "select (chosung_add('$CODE', normalize('김밥', NFD))->>'answer') = '김밥'")"
iid=$(sql "select min(id) from chosung_quiz")
has "chosung_update 도 보이지 않는 글자뿐인 정답은 거부" "정답을 적어 주세요." "$(V "select chosung_update('$CODE', $iid, jsonb_build_object('answer', $INV))")"
V "select chosung_update('$CODE', $iid, jsonb_build_object('hint', $INV))" >/dev/null
eq "chosung_update 의 힌트가 보이지 않는 글자뿐이면 ''" "" "$(sql "select hint from chosung_quiz where id = $iid")"
has "표의 check 제약도 막음(소유자가 직접 31자 넣기)" "violates check constraint" "$(sql "insert into chosung_quiz (answer, sort_no) values (repeat('가', 31), 99)")"
has "표의 check 제약: 빈 정답" "violates check constraint" "$(sql "insert into chosung_quiz (answer, sort_no) values ('', 99)")"
has "표의 check 제약: 힌트 61자" "violates check constraint" "$(sql "insert into chosung_quiz (answer, hint, sort_no) values ('a', repeat('가', 61), 99)")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 동시 사용 ────────────────────────────────────────────
title "⑥ 동시에 chosung_add 여러 개 — 모두 성공, sort_no 겹침 없음"
V "select chosung_add('$CODE', '기존')" >/dev/null
# 먼저 한 사람이 더하고 1.5초 붙잡는 사이에 다른 사람이 더한다(잠금이 없으면 둘 다 같은 번호를 읽는다)
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "begin" -c "select chosung_add('$CODE', 'hold')" -c "select pg_sleep(1.5)" -c "commit" >"$OUT/a1.log" 2>&1 ) &
sleep 0.5
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select chosung_add('$CODE', 'second')" >"$OUT/a2.log" 2>&1 ) &
wait
eq "붙잡힌 사이에 더한 문제가 다음 번호를 받음(2, 3)" "2,3" "$(sql "select string_agg(sort_no::text, ',' order by sort_no) from chosung_quiz where id > 1")"
eq "두 호출 모두 오류 없음" "" "$(grep -il 'error' "$OUT"/a1.log "$OUT"/a2.log)"
sql "truncate chosung_quiz restart identity" >/dev/null
rm -f "$OUT"/add-*
for i in $(seq 1 30); do
  ( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select chosung_add('$CODE', '동시 문제$i')" >"$OUT/add-$i.log" 2>&1 ) &
done
wait
eq "30개가 모두 성공(오류 없음)" "0" "$(grep -il 'error' "$OUT"/add-*.log | wc -l | tr -d ' ')"
eq "문제 30개, sort_no 30개가 모두 다름" "30/30" "$(sql "select count(*) from chosung_quiz")/$(sql "select count(distinct sort_no) from chosung_quiz")"
eq "sort_no 는 1부터 30까지 빈틈 없음" "1/30" "$(sql "select min(sort_no) from chosung_quiz")/$(sql "select max(sort_no) from chosung_quiz")"
# 동시에 서로 다른 문제를 위로 옮겨도 번호가 겹치지 않음
rm -f "$OUT"/mv-*
for i in $(seq 2 11); do
  ( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select chosung_move('$CODE', $i, 'up')" >"$OUT/mv-$i.log" 2>&1 ) &
done
wait
eq "동시에 옮겨도 오류 없음" "0" "$(grep -il 'error' "$OUT"/mv-*.log | wc -l | tr -d ' ')"
eq "동시에 옮긴 뒤에도 sort_no 가 모두 다름" "30/30" "$(sql "select count(*) from chosung_quiz")/$(sql "select count(distinct sort_no) from chosung_quiz")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 전체 초기화 ──────────────────────────────────────────
title "⑦ 전체 초기화·비우기는 초성 문제를 건드리지 않음"
V "select chosung_add('$CODE', '김밥', '음식')" >/dev/null
V "select chosung_add('$CODE', '떡볶이', '분식')" >/dev/null
sig() { sql "select md5(string_agg(q::text, '' order by id)) || '|' || count(*) from chosung_quiz q"; }
s0=$(sig)
anon "select admin_reset_all('$CODE')" >/dev/null
eq "admin_reset_all 뒤에도 문제 그대로" "$s0" "$(sig)"
for w in room activity lunch menu score; do anon "select admin_clear('$CODE', '$w')" >/dev/null; done
anon "select admin_reset('$CODE', null)" >/dev/null
eq "admin_clear(5종)·admin_reset 뒤에도 문제 그대로" "$s0" "$(sig)"
eq "문제 2개가 남아 있음" "김밥,떡볶이" "$(ANS)"

# ── 지문 ─────────────────────────────────────────────────
title "함수 지문(left(md5(prosrc), 8))"
sql "select rpad(proname, 20) || ' ' || left(md5(prosrc), 8) from pg_proc where proname like '%chosung%' order by proname"

echo
echo "════════════════════════════"
echo "통과 $PASS, 실패 $FAIL"
[ "$FAIL" = 0 ]
