#!/bin/bash
# 초성 게임(chosung_list·chosung_add·chosung_update·chosung_delete·chosung_move·open_chosung_list, 문제마다 붙는 카테고리 포함) DB 시험.
# 로컬 임시 Postgres 에서만 돈다(운영 DB·인터넷에 닿지 않음). tests/.pgdata·tests/run.mjs 시험 환경과 따로다.
#
# 돌리기:  bash tests/chosung_db_test.sh   (저장소 맨 위에서. 약 10초)
#   (Postgres 도구 위치가 다르면  PG_BIN=/경로/bin bash tests/chosung_db_test.sh)
#   운영에 붙일 SQL 도 확인하려면  PROD_APPLY_SQL=/경로/prod_apply.sql [ROLLBACK_SQL=/경로/rollback.sql] bash tests/chosung_db_test.sh
#   (카테고리가 없던 판(OLD_REV, 기본 07199c8)의 초성 구역을 먼저 깔고 문제를 넣은 DB 에 새 구역·운영 적용 파일을 적용해 본다. git 기록에서 OLD_REV 를 꺼내 쓴다)
#
# 하는 일(요약): 임시 폴더에 새 Postgres 클러스터를 만들어 127.0.0.1 의 빈 포트로 띄우고(visit_db_test.sh 와 같은 방식),
#   Supabase 흉내 → '초성 게임 이전 판'(supabase.sql 에서 초성 구역을 뺀 것) 위에 초성 구역만 두 번 적용(운영에 붙이는 방식)
#   → 그 위에 supabase.sql 전체를 한 번 더 → 시험 → 클러스터 삭제. 견본 문제는 모두 지어낸 것이고 관리자 비밀번호도 시험용 값이다.
set -u

PG_BIN=${PG_BIN:-/opt/homebrew/bin}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
SQL_FILE="$ROOT/supabase.sql"
OLD_REV=${OLD_REV:-07199c8}          # 카테고리가 생기기 전 판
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
git -C "$ROOT" show "$OLD_REV:supabase.sql" 2>"$OUT/oldrev.err" | awk -v m="$MARK" 'index($0, m) == 1 { on = 1 } on { print }' >"$OUT/old_section.sql"
[ -s "$OUT/old_section.sql" ] || { echo "git 기록에서 $OLD_REV 의 초성 구역을 꺼내지 못했어요: $(cat "$OUT/oldrev.err")"; exit 2; }

title "파일 모양"
eq "supabase.sql 에 초성 게임 구역이 한 번만 있음" "1" "$(grep -c -F -- "$MARK" "$SQL_FILE")"
eq "초성 구역은 supabase.sql 맨 끝까지" "1" "$(grep -c -F -- "$MARK" "$OUT/section.sql")"
eq "구역을 뺀 supabase.sql 에는 chosung_ 코드가 없음(맨 위 설명 주석 제외)" "0" "$(grep -v '^ *--' "$OUT/before.sql" | grep -c 'chosung_')"
eq "구역에는 데이터를 지우거나 기존 객체를 바꾸는 문장이 없음(drop table 등·truncate·delete·alter … 다른 표)" "0" "$(grep -v '^ *--' "$OUT/section.sql" | grep -ciE '^\s*(drop (table|schema|column|type|view|index|policy|trigger)|truncate |delete from (config|people)|alter table public\.(people|config))')"
eq "구역의 drop 은 옛 chosung_add(text, text, text) 하나뿐" "drop function if exists public.chosung_add(text, text, text);" "$(grep -v '^ *--' "$OUT/section.sql" | grep -iE '^\s*drop ')"
eq "구역의 alter 는 모두 chosung_quiz 의 카테고리 열 더하기·기본값 떼기·RLS 켜기" "3/3" "$(grep -v '^ *--' "$OUT/section.sql" | grep -ciE '^\s*alter table public\.chosung_quiz (add column if not exists category |alter column category drop default|enable row level security)')/$(grep -v '^ *--' "$OUT/section.sql" | grep -ciE '^\s*alter table ')" 

# ── 설치: 이전 판 + 구역만(운영에 붙이는 방식) ─────────────
title "설치 ① 초성 이전 판 DB + 초성 구역만 두 번"
run_file "$HERE/car_db_supabase_stub.sql" "$OUT/stub.log" && ok "Supabase 흉내(anon·authenticated, 기본 권한)" || { ng "Supabase 흉내" "$(cat "$OUT/stub.log")"; exit 1; }
if run_file "$OUT/before.sql" "$OUT/before.log"; then ok "이전 판 supabase.sql Run 오류 없음"; else ng "이전 판 Run" "$(tail -5 "$OUT/before.log")"; exit 1; fi
eq "이전 판에는 chosung_quiz 가 없음" "" "$(sql "select to_regclass('public.chosung_quiz')")"
if run_file "$OUT/section.sql" "$OUT/apply1.log"; then ok "초성 구역 첫 Run 오류 없음"; else ng "초성 구역 첫 Run" "$(tail -5 "$OUT/apply1.log")"; exit 1; fi
eq "표 1개·chosung_ 함수 7개(안쪽 함수 chosung_item_json·chosung_cat_trim 포함)·open_chosung_list 1개가 생김" "1/7/1" "$(sql "select (to_regclass('public.chosung_quiz') is not null)::int")/$(sql "select count(*) from pg_proc where proname like 'chosung\_%'")/$(sql "select count(*) from pg_proc where proname = 'open_chosung_list'")"
sql "select chosung_add('$CODE', '김밥', '음식', '한식')" >/dev/null
before=$(sql "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")
if run_file "$OUT/section.sql" "$OUT/apply2.log"; then ok "초성 구역 두 번째 Run 오류 없음"; else ng "초성 구역 두 번째 Run" "$(tail -5 "$OUT/apply2.log")"; fi
eq "두 번째 Run 뒤 문제 그대로" "$before" "$(sql "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
if run_file "$OUT/full.sql" "$OUT/full0.log"; then ok "그 위에 supabase.sql 전체 Run 오류 없음"; else ng "그 위에 supabase.sql 전체 Run" "$(tail -5 "$OUT/full0.log")"; fi
eq "그 뒤에도 문제 그대로" "$before" "$(sql "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 권한 ─────────────────────────────────────────────────
title "① 비밀번호 없음·틀림 → 모든 chosung_* 오류"
sql "select chosung_add('$CODE', '지킬 문제', '음식', '')" >/dev/null
for call in "chosung_list(%s)" "chosung_add(%s, 'A', '음식')" "chosung_update(%s, 1, '{\"hint\": \"x\"}'::jsonb)" "chosung_delete(%s, 1)" "chosung_move(%s, 1, 'down')"; do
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
has "chosung_cat_trim(안쪽 함수)도 anon 이 직접 못 부름" "permission denied for function chosung_cat_trim" "$(anon "select chosung_cat_trim('음식')")"
eq "표는 RLS 켜짐·정책 없음" "t/0" "$(sql "select relrowsecurity from pg_class where oid = 'public.chosung_quiz'::regclass")/$(sql "select count(*) from pg_policies where tablename = 'chosung_quiz'")"
has "PUBLIC 으로만 권한을 받는 역할은 chosung_list 를 못 부름" "permission denied for function chosung_list" "$($PSQL -d postgres -At -c "set role nobody_test" -c "select chosung_list('$CODE')" 2>&1)"
has "PUBLIC 으로만 권한을 받는 역할은 open_chosung_list 도 못 부름" "permission denied for function open_chosung_list" "$($PSQL -d postgres -At -c "set role nobody_test" -c "select open_chosung_list()" 2>&1)"
eq "chosung_ 함수 5개를 anon 이 실행할 수 있음(안쪽 함수 제외)" "5" "$(sql "select count(*) from pg_proc p where proname like 'chosung\_%' and proname not in ('chosung_item_json', 'chosung_cat_trim') and has_function_privilege('anon', p.oid, 'execute')")"
eq "authenticated 도 chosung_list 를 부를 수 있음" '[]' "$($PSQL -d postgres -At -c "set role authenticated" -c "select chosung_list('$CODE')" 2>&1 | grep -v '^$' | tr -d ' ')"
eq "함수는 모두 security definer + search_path=public(안쪽 함수 chosung_item_json·chosung_cat_trim 은 invoker)" "6" "$(sql "select count(*) from pg_proc where (proname like 'chosung\_%' and proname not in ('chosung_item_json', 'chosung_cat_trim') or proname = 'open_chosung_list') and prosecdef and proconfig::text = '{search_path=public}'")"

title "③ open_chosung_list: anon 이 부를 수 있고 읽기만 함"
eq "비어 있으면 []" '[]' "$(V "select open_chosung_list()" | tr -d ' ')"
V "select chosung_add('$CODE', '김밥', '한식', '음식')" >/dev/null
V "select chosung_add('$CODE', '떡볶이', '분식', '분식')" >/dev/null
eq "chosung_list 와 같은 값" "$(V "select chosung_list('$CODE')")" "$(V "select open_chosung_list()")"
eq "목록 항목의 키는 answer·category·hint·id·sort_no 뿐" "answer,category,hint,id,sort_no" "$(V "select open_chosung_list()" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(Object.keys(j[0]).sort().join(","))')"
eq "카테고리가 들어 있음(open_chosung_list)" "한식,분식" "$(V "select open_chosung_list()" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.map(i=>i.category).join(","))')"
eq "authenticated 도 부를 수 있음" "2" "$($PSQL -d postgres -At -c "set role authenticated" -c "select json_array_length(open_chosung_list())" 2>&1 | grep -v '^$')"
eq "open_ 로 시작하고 chosung 이 든 함수는 open_chosung_list 하나뿐(쓰기용 없음)" "open_chosung_list" "$(sql "select string_agg(proname, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname like 'open\_%' and proname like '%chosung%'")"
eq "open_chosung_list 는 인자가 없음" "0" "$(sql "select pronargs from pg_proc where proname = 'open_chosung_list'")"
has "비밀번호를 줘서 부르면 없는 함수" "does not exist" "$(anon "select open_chosung_list('$CODE')")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 흐름 ─────────────────────────────────────────────────
title "④ 더하기 → 고치기 → 순서 → 지우기"
eq "처음 목록은 []" '[]' "$(V "select chosung_list('$CODE')" | tr -d ' ')"
a1=$(V "select chosung_add('$CODE', '  김밥  ', '  한식 ', '  음식 ')")
eq "chosung_add 가 돌려준 모양(앞뒤 공백 정리, sort_no=1)" '{"id":1,"category":"한식","answer":"김밥","hint":"음식","sort_no":1}' "$(echo "$a1" | tr -d ' \n')"
a2=$(V "select chosung_add('$CODE', '떡볶이', '분식')")
eq "힌트를 안 주면 ''·sort_no=2" '{"id":2,"category":"분식","answer":"떡볶이","hint":"","sort_no":2}' "$(echo "$a2" | tr -d ' \n')"
V "select chosung_add('$CODE', '비빔밥', '한식', '한식')" >/dev/null
eq "목록은 sort_no 순" "1:김밥:음식,2:떡볶이:,3:비빔밥:한식" "$(L)"
eq "목록 항목의 키는 id·category·answer·hint·sort_no 뿐" "answer,category,hint,id,sort_no" "$(V "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(Object.keys(j[0]).sort().join(","))')"

u=$(V "select chosung_update('$CODE', 1, '{\"answer\": \"  김치찌개 \"}')")
eq "answer 만 고침(카테고리·힌트 그대로, 공백 정리)·고친 줄을 돌려줌" '{"id":1,"category":"한식","answer":"김치찌개","hint":"음식","sort_no":1}' "$(echo "$u" | tr -d ' \n')"
u=$(V "select chosung_update('$CODE', 1, '{\"hint\": \"한식\"}')")
eq "hint 만 고침(정답·카테고리 그대로)" '{"id":1,"category":"한식","answer":"김치찌개","hint":"한식","sort_no":1}' "$(echo "$u" | tr -d ' \n')"
V "select chosung_update('$CODE', 1, '{\"hint\": \"\"}')" >/dev/null
eq "hint 를 ''로 지울 수 있음" "1:김치찌개:,2:떡볶이:,3:비빔밥:한식" "$(L)"
V "select chosung_update('$CODE', 3, '{\"hint\": null}')" >/dev/null
eq "hint null 은 ''" "1:김치찌개:,2:떡볶이:,3:비빔밥:" "$(L)"
V "select chosung_update('$CODE', 1, '{\"answer\": \"김밥\", \"hint\": \"음식\"}')" >/dev/null
eq "둘을 한꺼번에 고침" "1:김밥:음식,2:떡볶이:,3:비빔밥:" "$(L)"
eq "빈 객체는 그대로" "1:김밥:음식,2:떡볶이:,3:비빔밥:" "$(V "select chosung_update('$CODE', 1, '{}')" >/dev/null; L)"
LC() { V "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.map(i=>i.id+":"+i.category).join(","))'; }
eq "카테고리 목록" "1:한식,2:분식,3:한식" "$(LC)"
cu=$(V "select chosung_update('$CODE', 1, '{\"category\": \"  음식  \"}')")
eq "category 만 고침(정답·힌트 그대로, 공백 정리)·고친 줄을 돌려줌" '{"id":1,"category":"음식","answer":"김밥","hint":"음식","sort_no":1}' "$(echo "$cu" | tr -d ' \n')"
V "select chosung_update('$CODE', 2, '{\"category\": \"  음식   종류 \"}')" >/dev/null
eq "category 안쪽의 연속 공백은 한 칸으로" "음식 종류" "$(sql "select category from chosung_quiz where id = 2")"
V "select chosung_update('$CODE', 2, jsonb_build_object('category', 'a' || chr(9) || chr(10) || ' b'))" >/dev/null
eq "category 안쪽의 탭·줄바꿈도 한 칸으로" "a b" "$(sql "select category from chosung_quiz where id = 2")"
V "select chosung_update('$CODE', 2, '{\"category\": \"분식\", \"answer\": \"라볶이\", \"hint\": \"\"}')" >/dev/null
eq "answer·category·hint 를 한꺼번에 고침" "1:김밥:음식,2:라볶이:,3:비빔밥:" "$(L)"
V "select chosung_update('$CODE', 2, '{\"answer\": \"떡볶이\"}')" >/dev/null
V "select chosung_update('$CODE', 1, '{\"category\": \"한식\"}')" >/dev/null
eq "카테고리를 되돌림" "1:한식,2:분식,3:한식" "$(LC)"
has "category 를 비우면 오류" "카테고리를 정해 주세요." "$(V "select chosung_update('$CODE', 1, '{\"category\": \"\"}')")"
has "category 가 공백만이면 오류" "카테고리를 정해 주세요." "$(V "select chosung_update('$CODE', 1, '{\"category\": \"   \"}')")"
has "category 가 보이지 않는 글자뿐이면 오류" "카테고리를 정해 주세요." "$(V "select chosung_update('$CODE', 1, jsonb_build_object('category', chr(9) || chr(160) || chr(12288) || chr(8203) || chr(65279)))")"
has "category 가 null 이면 오류" "카테고리를 정해 주세요." "$(V "select chosung_update('$CODE', 1, '{\"category\": null}')")"
has "category 가 숫자면 오류" "카테고리를 정해 주세요." "$(V "select chosung_update('$CODE', 1, '{\"category\": 5}')")"
has "category 21자 오류" "카테고리는 20자까지" "$(V "select chosung_update('$CODE', 1, jsonb_build_object('category', repeat('가', 21)))")"
V "select chosung_update('$CODE', 3, jsonb_build_object('category', repeat('가', 20)))" >/dev/null
eq "category 20자는 가능" "20" "$(sql "select char_length(category) from chosung_quiz where id = 3")"
V "select chosung_update('$CODE', 3, '{\"category\": \"한식\"}')" >/dev/null
eq "검사에 걸린 category 호출은 아무것도 안 바꿈" "1:한식,2:분식,3:한식" "$(LC)"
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
V "select chosung_add('$CODE', '순대', '분식', '분식')" >/dev/null
V "select chosung_delete('$CODE', 3)" >/dev/null
eq "지우면 실제로 행이 사라짐(없는 id)" "0" "$(sql "select count(*) from chosung_quiz where id = 3")"
eq "지운 뒤 목록" "떡볶이,김밥,순대" "$(ANS)"
eq "번호에 빈틈이 있다(1,3,4)" "1,3,4" "$(sql "select string_agg(sort_no::text, ',' order by sort_no) from chosung_quiz")"
V "select chosung_move('$CODE', 4, 'up')" >/dev/null
eq "빈틈이 있어도 순대가 이웃(김밥)과 바뀜" "떡볶이,순대,김밥" "$(ANS)"
V "select chosung_move('$CODE', 4, 'up')" >/dev/null
V "select chosung_move('$CODE', 4, 'up')" >/dev/null
eq "순대를 맨 위까지 → 순대, 떡볶이, 김밥" "순대,떡볶이,김밥" "$(ANS)"
eq "지운 뒤 더하면 맨 뒤(sort_no=max+1)" "5" "$(V "select chosung_add('$CODE', '라면', '분식')" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).sort_no)')"
has "없는 id 지우기는 오류" "그 문제를 찾을 수 없어요" "$(V "select chosung_delete('$CODE', 9999)")"
has "이미 지운 id 를 또 지우면 오류" "그 문제를 찾을 수 없어요" "$(V "select chosung_delete('$CODE', 3)")"
eq "chosung_delete 는 아무것도 돌려주지 않음" "" "$(V "select chosung_delete('$CODE', 5)")"
eq "지운 뒤 남은 목록" "순대,떡볶이,김밥" "$(ANS)"
# 번호가 같은 예전 데이터(소유자가 직접 넣은 경우)도 순서가 바뀜
sql "truncate chosung_quiz restart identity; insert into chosung_quiz (answer, category, sort_no) values ('가', '음식', 7), ('나', '음식', 7)" >/dev/null
V "select chosung_move('$CODE', 2, 'up')" >/dev/null
eq "sort_no 가 같은 둘도 up 으로 순서가 바뀜" "나,가" "$(ANS)"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 입력 검사 ────────────────────────────────────────────
title "⑤ 입력 검사(빈 값·보이지 않는 글자·길이)"
n0=$(sql "select count(*) from chosung_quiz")
INV="chr(9) || chr(160) || chr(12288) || chr(8203) || chr(8205) || chr(8288) || chr(65279)"
J() { node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j[process.argv[1]])' "$1"; }
JL() { node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([...j[process.argv[1]]].length)' "$1"; }
has "정답이 빈 문자열이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', '', '음식')")"
has "정답이 null 이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', null, '음식')")"
has "정답이 공백만이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', '    ', '음식')")"
for spec in "탭만:chr(9)" "전각 공백(U+3000)만:chr(12288)" "폭 없는 공백(U+200B)만:chr(8203)" "NBSP·BOM:chr(160) || chr(65279)" "섞어서 전부:$INV"; do
  nm=${spec%%:*}; ex=${spec#*:}
  has "정답이 보이지 않는 글자($nm)뿐이면 거부" "정답을 적어 주세요." "$(V "select chosung_add('$CODE', $ex, '음식', '음식')")"
  has "카테고리가 보이지 않는 글자($nm)뿐이면 거부" "카테고리를 정해 주세요." "$(V "select chosung_add('$CODE', '김밥', $ex, '음식')")"
done
has "카테고리가 빈 문자열이면 거부" "카테고리를 정해 주세요." "$(V "select chosung_add('$CODE', '김밥', '')")"
has "카테고리가 null 이면 거부" "카테고리를 정해 주세요." "$(V "select chosung_add('$CODE', '김밥', null)")"
has "카테고리가 공백만이면 거부" "카테고리를 정해 주세요." "$(V "select chosung_add('$CODE', '김밥', '     ')")"
has "카테고리가 줄바꿈·탭만이면 거부" "카테고리를 정해 주세요." "$(V "select chosung_add('$CODE', '김밥', chr(10) || chr(9) || chr(13))")"
has "정답 31자 거부" "정답은 30자까지" "$(V "select chosung_add('$CODE', repeat('가', 31), '음식')")"
has "카테고리 21자 거부" "카테고리는 20자까지" "$(V "select chosung_add('$CODE', '김밥', repeat('가', 21))")"
has "카테고리 이모지 21자 거부(바이트가 아니라 글자 수)" "카테고리는 20자까지" "$(V "select chosung_add('$CODE', '김밥', repeat(chr(128512), 21))")"
has "힌트 61자 거부" "힌트는 60자까지" "$(V "select chosung_add('$CODE', 'A', '음식', repeat('가', 61))")"
eq "거부된 추가는 행을 안 남김" "$n0" "$(sql "select count(*) from chosung_quiz")"
r=$(V "select chosung_add('$CODE', repeat('가', 30), repeat('다', 20), repeat('나', 60))")
eq "경계값(정답 30자·카테고리 20자·힌트 60자)은 가능" "30/20/60" "$(echo "$r" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([j.answer,j.category,j.hint].map(s=>[...s].length).join("/"))')"
eq "카테고리 이모지 20자는 가능" "20" "$(V "select chosung_add('$CODE', '김밥', repeat(chr(128512), 20))" | JL category)"
eq "빈 힌트는 가능" "" "$(V "select chosung_add('$CODE', '라면', '음식', '')" | J hint)"
eq "힌트를 안 주면 ''" "" "$(V "select chosung_add('$CODE', '라면', '음식')" | J hint)"
eq "힌트가 null 이어도 ''" "" "$(V "select chosung_add('$CODE', '우동', '음식', null)" | J hint)"
eq "힌트가 보이지 않는 글자뿐이면 ''" "" "$(V "select chosung_add('$CODE', '냉면', '음식', $INV)" | J hint)"
eq "정답 앞뒤의 보이지 않는 글자를 지움" "가" "$(V "select chosung_add('$CODE', $INV || '가' || $INV, '음식')" | J answer)"
eq "카테고리 앞뒤의 보이지 않는 글자를 지움" "음식" "$(V "select chosung_add('$CODE', '김밥', $INV || '음식' || $INV)" | J category)"
eq "정리한 뒤 길이로 셈: 보이지 않는 글자 30개 + 정답 30자는 가능" "30" "$(V "select chosung_add('$CODE', repeat(chr(8203), 30) || repeat('가', 30), '음식')" | JL answer)"
eq "정리한 뒤 길이로 셈: 보이지 않는 글자 30개 + 카테고리 20자는 가능" "20" "$(V "select chosung_add('$CODE', '김밥', repeat(chr(8203), 30) || repeat('가', 20))" | JL category)"
has "이모지 31자 정답은 거부(바이트가 아니라 글자 수)" "정답은 30자까지" "$(V "select chosung_add('$CODE', repeat(chr(128512), 31), '음식')")"
eq "이모지 30자 정답은 가능" "30" "$(V "select chosung_add('$CODE', repeat(chr(128512), 30), '음식')" | JL answer)"
eq "한글을 NFC 로 맞춤(NFD 입력 → NFC)" "t" "$(V "select (chosung_add('$CODE', normalize('김밥', NFD), '음식')->>'answer') = '김밥'")"
eq "카테고리도 NFC 로 맞춤(NFD 입력 → NFC)" "t" "$(V "select (chosung_add('$CODE', '김밥', normalize('한식', NFD))->>'category') = '한식'")"
# 카테고리 정리: 안쪽 연속 공백은 한 칸, 대소문자는 구분
eq "카테고리 '  음식   종류 ' → '음식 종류'" "음식 종류" "$(V "select chosung_add('$CODE', '김밥', '  음식   종류 ')" | J category)"
eq "카테고리 안쪽의 탭·줄바꿈·전각 공백도 한 칸으로" "음식 종류" "$(V "select chosung_add('$CODE', '김밥', '음식' || chr(9) || chr(10) || chr(12288) || chr(160) || '종류')" | J category)"
eq "카테고리 안쪽 공백은 한 칸만 남기고 그 길이로 셈(공백 많은 20자 이하)" "t" "$(V "select (chosung_add('$CODE', '김밥', '가' || repeat(' ', 30) || '나')->>'category') = '가 나'")"
eq "공백만 다른 같은 이름은 카테고리가 하나로 합쳐짐" "1" "$(sql "select count(distinct category) from chosung_quiz where category like '음식 종류'")"
sql "truncate chosung_quiz restart identity" >/dev/null
for c in '음식' ' 음식' '음식  ' '  음식 ' "$(printf '음식\t')"; do
  V "select chosung_add('$CODE', '김밥', '$c')" >/dev/null
done
eq "앞뒤 공백만 다른 5개도 카테고리는 하나" "1/5" "$(sql "select count(distinct category) from chosung_quiz")/$(sql "select count(*) from chosung_quiz")"
V "select chosung_add('$CODE', '김밥', 'Food')" >/dev/null
V "select chosung_add('$CODE', '김밥', 'food')" >/dev/null
eq "대소문자는 구분함(Food 와 food 는 다른 카테고리)" "3" "$(sql "select count(distinct category) from chosung_quiz")"
iid=$(sql "select min(id) from chosung_quiz")
has "chosung_update 도 보이지 않는 글자뿐인 정답은 거부" "정답을 적어 주세요." "$(V "select chosung_update('$CODE', $iid, jsonb_build_object('answer', $INV))")"
V "select chosung_update('$CODE', $iid, jsonb_build_object('hint', $INV))" >/dev/null
eq "chosung_update 의 힌트가 보이지 않는 글자뿐이면 ''" "" "$(sql "select hint from chosung_quiz where id = $iid")"
has "표의 check 제약도 막음(소유자가 직접 31자 넣기)" "violates check constraint" "$(sql "insert into chosung_quiz (answer, category, sort_no) values (repeat('가', 31), '음식', 99)")"
has "표의 check 제약: 빈 정답" "violates check constraint" "$(sql "insert into chosung_quiz (answer, category, sort_no) values ('', '음식', 99)")"
has "표의 check 제약: 힌트 61자" "violates check constraint" "$(sql "insert into chosung_quiz (answer, category, hint, sort_no) values ('a', '음식', repeat('가', 61), 99)")"
has "표의 check 제약: 빈 카테고리" "violates check constraint" "$(sql "insert into chosung_quiz (answer, category, sort_no) values ('a', '', 99)")"
has "표의 check 제약: 카테고리 21자" "violates check constraint" "$(sql "insert into chosung_quiz (answer, category, sort_no) values ('a', repeat('가', 21), 99)")"
has "표: 카테고리 null 은 거부" "null value in column \"category\"" "$(sql "insert into chosung_quiz (answer, category, sort_no) values ('a', null, 99)")"
has "표: 카테고리를 안 넣으면 거부(기본값 없음)" "null value in column \"category\"" "$(sql "insert into chosung_quiz (answer, sort_no) values ('a', 99)")"
eq "카테고리 열: text·not null·기본값 없음, check 제약 3개(정답·카테고리·힌트)" "text/NO//3" "$(sql "select data_type || '/' || is_nullable || '/' || coalesce(column_default, '') from information_schema.columns where table_name = 'chosung_quiz' and column_name = 'category'")/$(sql "select count(*) from pg_constraint where conrelid = 'public.chosung_quiz'::regclass and contype = 'c'")"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 옛 3인자 chosung_add ─────────────────────────────────
title "⑤-2 옛 chosung_add(코드, 정답, 힌트) 는 없음·같은 이름의 함수는 하나뿐"
eq "chosung_add(text, text, text) 함수가 없음" "" "$(sql "select to_regprocedure('public.chosung_add(text,text,text)')")"
eq "chosung_add 라는 이름의 함수는 하나뿐(오버로드 없음)" "1/4" "$(sql "select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'chosung_add'")/$(sql "select pronargs from pg_proc where proname = 'chosung_add'")"
eq "chosung_ 로 시작하는 이름마다 함수는 하나씩" "0" "$(sql "select count(*) from (select proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'chosung\\_%' group by proname having count(*) > 1) t")"
eq "chosung_add 의 인자 이름·순서(p_category 가 p_hint 앞)" "{p_code,p_answer,p_category,p_hint}" "$(sql "select proargnames from pg_proc where proname = 'chosung_add'")"
# 화면(PostgREST)은 인자를 이름으로 부른다: 옛 화면이 보내던 p_code·p_answer·p_hint 만의 호출은 맞는 함수가 없다
has "옛 화면의 호출(p_code, p_answer, p_hint 만)은 함수 없음 오류" "does not exist" "$(V "select chosung_add(p_code => '$CODE', p_answer => '김밥', p_hint => '음식')")"
has "p_category 없이 정답만 줘도 함수 없음 오류" "does not exist" "$(V "select chosung_add(p_code => '$CODE', p_answer => '김밥')")"
eq "이름으로 새 모양을 부르면 됨(힌트는 생략 가능)" '{"id":1,"category":"음식","answer":"김밥","hint":"","sort_no":1}' "$(V "select chosung_add(p_code => '$CODE', p_answer => '김밥', p_category => '음식')" | tr -d ' \n')"
eq "인자 세 개를 순서로 부르면 (코드, 정답, 카테고리) 로 읽음" "분식" "$(V "select chosung_add('$CODE', '라면', '분식')" | J category)"
sql "truncate chosung_quiz restart identity" >/dev/null

# ── 동시 사용 ────────────────────────────────────────────
title "⑥ 동시에 chosung_add 여러 개 — 모두 성공, sort_no 겹침 없음"
V "select chosung_add('$CODE', '기존', '음식')" >/dev/null
# 먼저 한 사람이 더하고 1.5초 붙잡는 사이에 다른 사람이 더한다(잠금이 없으면 둘 다 같은 번호를 읽는다)
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "begin" -c "select chosung_add('$CODE', 'hold', '음식')" -c "select pg_sleep(1.5)" -c "commit" >"$OUT/a1.log" 2>&1 ) &
sleep 0.5
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select chosung_add('$CODE', 'second', '음식')" >"$OUT/a2.log" 2>&1 ) &
wait
eq "붙잡힌 사이에 더한 문제가 다음 번호를 받음(2, 3)" "2,3" "$(sql "select string_agg(sort_no::text, ',' order by sort_no) from chosung_quiz where id > 1")"
eq "두 호출 모두 오류 없음" "" "$(grep -il 'error' "$OUT"/a1.log "$OUT"/a2.log)"
sql "truncate chosung_quiz restart identity" >/dev/null
rm -f "$OUT"/add-*
for i in $(seq 1 30); do
  ( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select chosung_add('$CODE', '동시 문제$i', '음식')" >"$OUT/add-$i.log" 2>&1 ) &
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
V "select chosung_add('$CODE', '김밥', '한식', '음식')" >/dev/null
V "select chosung_add('$CODE', '떡볶이', '분식', '분식')" >/dev/null
sig() { sql "select md5(string_agg(q::text, '' order by id)) || '|' || count(*) from chosung_quiz q"; }
s0=$(sig)
anon "select admin_reset_all('$CODE')" >/dev/null
eq "admin_reset_all 뒤에도 문제 그대로" "$s0" "$(sig)"
for w in room activity lunch menu score; do anon "select admin_clear('$CODE', '$w')" >/dev/null; done
anon "select admin_reset('$CODE', null)" >/dev/null
eq "admin_clear(5종)·admin_reset 뒤에도 문제 그대로" "$s0" "$(sig)"
eq "문제 2개가 남아 있음" "김밥,떡볶이" "$(ANS)"
eq "카테고리도 그대로" "한식,분식" "$(V "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.map(i=>i.category).join(","))')"

# ── 마이그레이션 ─────────────────────────────────────────
# 카테고리가 없던 판의 초성 구역(OLD_REV)을 깔고 문제를 넣은 DB 에 새 구역(또는 운영 적용 파일)을 적용한다.
title "⑧ 마이그레이션: 카테고리 없던 판 + 문제 몇 개 → 새 구역"
mq()  { local d=$1; shift; $PSQL -d "$d" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }                     # DB 이름, SQL
ma()  { local d=$1; shift; $PSQL -d "$d" -At -v ON_ERROR_STOP=1 -c "set role anon" -c "$1" 2>&1 | grep -v '^$'; }
mf()  { $PSQL -d "$1" -v ON_ERROR_STOP=1 -f "$2" >"$3" 2>&1; }
ROWS="select string_agg(id || '|' || answer || '|' || hint || '|' || sort_no, ',' order by sort_no, id) from chosung_quiz"
FNS="select string_agg(proname || '(' || pronargs || '):' || left(md5(prosrc), 8), ',' order by proname, pronargs) from pg_proc where pronamespace = 'public'::regnamespace and (proname like '%chosung%')"
CATS="select coalesce(string_agg(distinct category, ','), '') from chosung_quiz"
COLS="select string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), ',' order by ordinal_position) from information_schema.columns where table_name = 'chosung_quiz'"
ACL="select string_agg(proname || '=' || has_function_privilege('anon', p.oid, 'execute') || '/' || has_function_privilege('nobody_test', p.oid, 'execute'), ',' order by proname, pronargs) from pg_proc p where pronamespace = 'public'::regnamespace and proname like '%chosung%'"
# 새 DB 를 만들고 옛 판 + 문제 4개(하나 지우고 하나 위로 옮겨 번호에 빈틈·순서 변화를 만듦)를 넣는다
mig_old() {
  $PSQL -d postgres -At -c "create database $1" >/dev/null 2>&1 || { ng "DB $1 만들기"; return 1; }
  mf "$1" "$HERE/car_db_supabase_stub.sql" "$OUT/$1.stub.log" || { ng "$1 Supabase 흉내" "$(tail -3 "$OUT/$1.stub.log")"; return 1; }
  mf "$1" "$OUT/before.sql" "$OUT/$1.before.log" || { ng "$1 이전 판" "$(tail -3 "$OUT/$1.before.log")"; return 1; }
  mf "$1" "$OUT/old_section.sql" "$OUT/$1.old.log" || { ng "$1 옛 초성 구역($OLD_REV)" "$(tail -3 "$OUT/$1.old.log")"; return 1; }
  ma "$1" "select chosung_add('$CODE', '김밥', '음식')" >/dev/null
  ma "$1" "select chosung_add('$CODE', '떡볶이')" >/dev/null
  ma "$1" "select chosung_add('$CODE', '비빔밥', '한식')" >/dev/null
  ma "$1" "select chosung_add('$CODE', '순대', '분식')" >/dev/null
  ma "$1" "select chosung_delete('$CODE', 3)" >/dev/null
  ma "$1" "select chosung_move('$CODE', 4, 'up')" >/dev/null
}
mig_old mig_a || exit 1
OLD_ROWS=$(mq mig_a "$ROWS"); OLD_FNS=$(mq mig_a "$FNS"); OLD_ACL=$(mq mig_a "$ACL")
eq "옛 판에는 category 열이 없음" "0" "$(mq mig_a "select count(*) from information_schema.columns where table_name = 'chosung_quiz' and column_name = 'category'")"
eq "옛 판의 문제(id|정답|힌트|순서, 번호에 빈틈)" "1|김밥|음식|1,4|순대|분식|2,2|떡볶이||4" "$OLD_ROWS"
mf mig_a "$OUT/section.sql" "$OUT/mig_a1.log" && ok "새 구역 Run 오류 없음(문제가 든 옛 DB 위에)" || ng "새 구역 Run" "$(tail -5 "$OUT/mig_a1.log")"
eq "기존 문제의 id·정답·힌트·순서가 그대로" "$OLD_ROWS" "$(mq mig_a "$ROWS")"
eq "기존 문제가 모두 카테고리 '기본'" "기본/3" "$(mq mig_a "$CATS")/$(mq mig_a "select count(*) from chosung_quiz where category = '기본'")"
eq "열 모양이 새로 만든 DB 와 같음(text·not null·기본값 없음)" "$(sql "$COLS")" "$(mq mig_a "$COLS")"
eq "check 제약도 새로 만든 DB 와 같음" "$(sql "select string_agg(pg_get_constraintdef(oid), ';' order by pg_get_constraintdef(oid)) from pg_constraint where conrelid = 'public.chosung_quiz'::regclass and contype = 'c'")" "$(mq mig_a "select string_agg(pg_get_constraintdef(oid), ';' order by pg_get_constraintdef(oid)) from pg_constraint where conrelid = 'public.chosung_quiz'::regclass and contype = 'c'")"
eq "함수 본문이 새로 만든 DB 와 같음" "$(sql "$FNS")" "$(mq mig_a "$FNS")"
eq "권한이 새로 만든 DB 와 같음" "$(sql "$ACL")" "$(mq mig_a "$ACL")"
eq "목록에 category 가 들어감(순서 그대로)" "김밥:기본,순대:기본,떡볶이:기본" "$(ma mig_a "select chosung_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.slice().sort((a,b)=>a.sort_no-b.sort_no).map(i=>i.answer+":"+i.category).join(","))')"
eq "open_chosung_list 도 category 를 돌려줌" "기본,기본,기본" "$(ma mig_a "select open_chosung_list()" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.map(i=>i.category).join(","))')"
eq "옛 3인자 chosung_add 는 사라지고 4인자만 남음" "0/1" "$(mq mig_a "select count(*) from pg_proc where proname = 'chosung_add' and pronargs = 3")/$(mq mig_a "select count(*) from pg_proc where proname = 'chosung_add' and pronargs = 4")"
has "옛 DB 에서도 anon 은 표를 직접 못 읽음" "permission denied for table chosung_quiz" "$(ma mig_a "select * from chosung_quiz")"
has "마이그레이션 뒤 새 문제는 카테고리 필수" "카테고리를 정해 주세요." "$(ma mig_a "select chosung_add('$CODE', '라면', '')")"
eq "마이그레이션 뒤 새 문제는 맨 뒤(sort_no=5)·카테고리 저장" '{"id":5,"category":"분식","answer":"라면","hint":"","sort_no":5}' "$(ma mig_a "select chosung_add('$CODE', '라면', '분식')" | tr -d ' \n')"
ma mig_a "select chosung_delete('$CODE', 5)" >/dev/null
MIG1=$(mq mig_a "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")
mf mig_a "$OUT/section.sql" "$OUT/mig_a2.log" && ok "새 구역 두 번째 Run 오류 없음" || ng "새 구역 두 번째 Run" "$(tail -5 "$OUT/mig_a2.log")"
eq "두 번째 Run 뒤 변함없음(카테고리 포함 모든 칸)" "$MIG1" "$(mq mig_a "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
ma mig_a "select chosung_update('$CODE', 1, '{\"category\": \"한식\"}')" >/dev/null
mf mig_a "$OUT/section.sql" "$OUT/mig_a3.log" && ok "카테고리를 고친 뒤 구역 Run 오류 없음" || ng "구역 세 번째 Run" "$(tail -5 "$OUT/mig_a3.log")"
eq "다시 Run 해도 고친 카테고리는 '기본' 으로 안 돌아감" "한식,기본,기본" "$(mq mig_a "select string_agg(category, ',' order by sort_no) from chosung_quiz order by 1" | tr -s ' ')"
mf mig_a "$OUT/full.sql" "$OUT/mig_a4.log" && ok "그 위에 supabase.sql 전체 Run 오류 없음" || ng "supabase.sql 전체 Run" "$(tail -5 "$OUT/mig_a4.log")"
eq "전체 Run 뒤에도 카테고리 그대로" "한식,기본,기본" "$(mq mig_a "select string_agg(category, ',' order by sort_no) from chosung_quiz")"

if [ -n "${PROD_APPLY_SQL:-}" ]; then
  title "⑨ 운영 적용 파일(PROD_APPLY_SQL)·되돌리기(ROLLBACK_SQL)"
  body=$(grep -v '^ *--' "$PROD_APPLY_SQL")   # (함수 본문 안의 update·delete·insert 는 들여쓰기가 있어 맨 앞 칸 문장만 센다)
  eq "운영 적용 파일에 표·행을 지우거나 바꾸는 문장이 없음(drop table 등·truncate·맨 앞 칸의 delete·update·insert)" "0" "$(echo "$body" | grep -ciE '^(drop (table|schema|column|type|view|index|policy|trigger)|truncate |delete |update |insert )')"
  eq "운영 적용 파일의 alter 는 chosung_quiz 의 카테고리 열 더하기·기본값 떼기·RLS 켜기뿐" "3/3" "$(echo "$body" | grep -ciE '^\s*alter table public\.chosung_quiz (add column if not exists category |alter column category drop default|enable row level security)')/$(echo "$body" | grep -ciE '^\s*alter table ')"
  eq "운영 적용 파일의 drop 은 옛 chosung_add(text, text, text) 하나뿐" "drop function if exists public.chosung_add(text, text, text);" "$(echo "$body" | grep -iE '^\s*drop ')"
  eq "운영 적용 파일에 관리자 비밀번호·서버 주소를 적지 않음" "0" "$(grep -cE "admin_code'[[:space:]]*,|여기를-바꾸세요|$CODE|https?://|eyJ" "$PROD_APPLY_SQL")"
  has "운영 적용 파일이 API 를 새로고침함" "notify pgrst, 'reload schema'" "$body"
  mig_old mig_b || exit 1
  eq "(mig_b) 옛 판 문제" "$OLD_ROWS" "$(mq mig_b "$ROWS")"
  mf mig_b "$PROD_APPLY_SQL" "$OUT/mig_b1.log" && ok "운영 적용 파일 첫 Run 오류 없음(문제가 든 옛 DB 위에)" || ng "운영 적용 파일 첫 Run" "$(tail -5 "$OUT/mig_b1.log")"
  eq "기존 문제의 id·정답·힌트·순서가 그대로" "$OLD_ROWS" "$(mq mig_b "$ROWS")"
  eq "기존 문제가 모두 카테고리 '기본'" "기본/3" "$(mq mig_b "$CATS")/$(mq mig_b "select count(*) from chosung_quiz where category = '기본'")"
  eq "열 모양이 새로 만든 DB 와 같음" "$(sql "$COLS")" "$(mq mig_b "$COLS")"
  eq "함수 본문이 supabase.sql 의 구역과 같음(운영 적용 파일이 어긋나지 않음)" "$(sql "$FNS")" "$(mq mig_b "$FNS")"
  eq "권한이 supabase.sql 의 구역과 같음" "$(sql "$ACL")" "$(mq mig_b "$ACL")"
  has "anon 은 표를 직접 못 읽음" "permission denied for table chosung_quiz" "$(ma mig_b "select * from chosung_quiz")"
  eq "표는 RLS 켜짐" "t" "$(mq mig_b "select relrowsecurity from pg_class where oid = 'public.chosung_quiz'::regclass")"
  MIGB=$(mq mig_b "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")
  mf mig_b "$PROD_APPLY_SQL" "$OUT/mig_b2.log" && ok "운영 적용 파일 두 번째 Run 오류 없음" || ng "운영 적용 파일 두 번째 Run" "$(tail -5 "$OUT/mig_b2.log")"
  eq "두 번째 Run 뒤 변함없음" "$MIGB" "$(mq mig_b "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
  mf mig_b "$OUT/section.sql" "$OUT/mig_b3.log" && ok "운영 적용 파일 뒤에 supabase.sql 구역 Run 오류 없음" || ng "구역 Run" "$(tail -5 "$OUT/mig_b3.log")"
  eq "그 뒤에도 변함없음" "$MIGB" "$(mq mig_b "select md5(string_agg(q::text, '' order by id)) from chosung_quiz q")"
  mf postgres "$PROD_APPLY_SQL" "$OUT/prod_main.log" && ok "새로 만든 DB(supabase.sql 전체 적용) 위에도 운영 적용 파일 Run 오류 없음" || ng "새 DB 위에 운영 적용 파일" "$(tail -5 "$OUT/prod_main.log")"
  eq "새 DB 의 함수 본문·권한 그대로" "$(mq mig_a "$FNS")|$(mq mig_a "$ACL")" "$(sql "$FNS")|$(sql "$ACL")"
  if [ -n "${ROLLBACK_SQL:-}" ]; then
    ma mig_b "select chosung_update('$CODE', 1, '{\"category\": \"한식\"}')" >/dev/null
    mf mig_b "$ROLLBACK_SQL" "$OUT/mig_b4.log" && ok "되돌리기 파일 Run 오류 없음" || ng "되돌리기 파일 Run" "$(tail -5 "$OUT/mig_b4.log")"
    eq "되돌린 뒤 문제(id·정답·힌트·순서)가 그대로" "$OLD_ROWS" "$(mq mig_b "$ROWS")"
    eq "category 열이 없어짐" "0" "$(mq mig_b "select count(*) from information_schema.columns where table_name = 'chosung_quiz' and column_name = 'category'")"
    eq "chosung_cat_trim 도 없어짐" "" "$(mq mig_b "select to_regprocedure('public.chosung_cat_trim(text)')")"
    eq "함수 본문이 옛 판과 같음" "$OLD_FNS" "$(mq mig_b "$FNS")"
    eq "권한도 옛 판과 같음" "$OLD_ACL" "$(mq mig_b "$ACL")"
    has "anon 은 표를 직접 못 읽음" "permission denied for table chosung_quiz" "$(ma mig_b "select * from chosung_quiz")"
    eq "옛 3인자 chosung_add 가 다시 됨" '{"id":5,"answer":"라면","hint":"분식","sort_no":5}' "$(ma mig_b "select chosung_add('$CODE', '라면', '분식')" | tr -d ' \n')"
    ma mig_b "select chosung_delete('$CODE', 5)" >/dev/null
    eq "되돌린 뒤 목록에는 category 가 없음" "answer,hint,id,sort_no" "$(ma mig_b "select open_chosung_list()" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(Object.keys(j[0]).sort().join(","))')"
    mf mig_b "$ROLLBACK_SQL" "$OUT/mig_b5.log" && ok "되돌리기 파일 두 번째 Run 오류 없음" || ng "되돌리기 두 번째 Run" "$(tail -5 "$OUT/mig_b5.log")"
    eq "되돌리기를 두 번 해도 문제 그대로" "$OLD_ROWS" "$(mq mig_b "$ROWS")"
    mf mig_b "$PROD_APPLY_SQL" "$OUT/mig_b6.log" && ok "되돌린 뒤 운영 적용 파일을 다시 Run 해도 오류 없음" || ng "되돌린 뒤 다시 적용" "$(tail -5 "$OUT/mig_b6.log")"
    eq "다시 적용하면 모두 '기본' (이름은 사라졌으므로)·문제는 그대로" "$OLD_ROWS/기본" "$(mq mig_b "$ROWS")/$(mq mig_b "$CATS")"
    eq "다시 적용한 뒤 함수 본문·권한이 supabase.sql 과 같음" "$(sql "$FNS")|$(sql "$ACL")" "$(mq mig_b "$FNS")|$(mq mig_b "$ACL")"
    eq "되돌리기 파일에 관리자 비밀번호·서버 주소를 적지 않음" "0" "$(grep -cE "admin_code'[[:space:]]*,|여기를-바꾸세요|$CODE|https?://|eyJ" "$ROLLBACK_SQL")"
  fi
else
  echo; echo "  (PROD_APPLY_SQL 을 안 줘서 운영 적용 파일 시험은 건너뜀)"
fi

# ── 지문 ─────────────────────────────────────────────────
title "함수 지문(left(md5(prosrc), 8))"
sql "select rpad(proname, 20) || ' ' || left(md5(prosrc), 8) from pg_proc where proname like '%chosung%' order by proname"

echo
echo "════════════════════════════"
echo "통과 $PASS, 실패 $FAIL"
[ "$FAIL" = 0 ]
