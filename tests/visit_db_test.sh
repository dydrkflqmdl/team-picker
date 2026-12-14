#!/bin/bash
# 사전 답사(visit_list·visit_add·visit_update·visit_hide·visit_title_set·visit_uncheck_all) DB 시험.
# 로컬 임시 Postgres 에서만 돈다(운영 DB·인터넷에 닿지 않음). tests/.pgdata·tests/run.mjs 시험 환경과 따로다.
#
# 돌리기:  bash tests/visit_db_test.sh   (저장소 맨 위에서. 약 15초)
#   (Postgres 도구 위치가 다르면  PG_BIN=/경로/bin bash tests/visit_db_test.sh)
#   진짜 시드 파일도 문법·행 수를 확인하려면  SEED_SQL=/경로/seed.sql bash tests/visit_db_test.sh
#   (시드 파일은 사람 이름이 들어 있어 저장소에 없다. 내용은 출력하지 않고 행 수만 비교한다)
#
# 하는 일: 임시 폴더에 새 Postgres 클러스터를 만들어 127.0.0.1 의 빈 포트로 띄우고(admin_shuffle_db_test.sh 와 같은 방식),
#   Supabase 흉내 → ① '사전 답사 이전 판'(supabase.sql 에서 사전 답사 구역을 뺀 것)에 supabase_site_visit.sql 만 적용(두 번)
#   → ② 새 임시 클러스터 상태에서 supabase.sql 전체를 두 번 적용 → 시험 → 클러스터 삭제.
#   견본 항목은 모두 지어낸 것이고 관리자 비밀번호도 시험용 값이다.
set -u

PG_BIN=${PG_BIN:-/opt/homebrew/bin}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
SQL_FILE="$ROOT/supabase.sql"
APPLY_FILE="$ROOT/supabase_site_visit.sql"
CODE='visit-test-only-Pw-0123456789'   # 시험용 관리자 비밀번호(진짜 아님)
MARK='-- ── 사전 답사 ──'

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

DATA=$(mktemp -d "${TMPDIR:-/tmp}/visit_db_test.XXXXXX") || exit 2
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
anon() { $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "$1" 2>&1; }    # 진행자 화면(anon)으로
run_file() { $PSQL -d postgres -v ON_ERROR_STOP=1 -f "$1" >"$2" 2>&1; }
V() { anon "$1" | grep -v '^$'; }                                                       # anon 으로 부르고 빈 줄 뺀 결과

# 지어낸 값으로 비밀번호 줄만 바꾼 supabase.sql, 그리고 '사전 답사 이전 판'
sed "s/values ('admin_code', '여기를-바꾸세요')/values ('admin_code', '$CODE')/" "$SQL_FILE" >"$OUT/full.sql"
awk -v m="$MARK" 'index($0, m) == 1 { exit } { print }' "$OUT/full.sql" >"$OUT/before.sql"

title "파일 모양"
eq "supabase.sql 에 사전 답사 구역이 한 번만 있음" "1" "$(grep -c -F -- "$MARK" "$SQL_FILE")"
# supabase.sql 의 사전 답사 구역(표시 줄부터 맨 끝까지)과 적용용 파일이 글자 그대로 같은지
# (사전 답사 구역은 뒤에 이어 붙은 '초성 게임' 구역 앞까지)
awk -v m="$MARK" 'index($0, m) == 1 { on = 1 } index($0, "-- ── 초성 게임 ──") == 1 { on = 0 } on { if ($0 == "") b++; else { for (; b > 0; b--) print ""; print } }' "$SQL_FILE" >"$OUT/section.sql"
if cmp -s "$OUT/section.sql" "$APPLY_FILE"; then ok "supabase.sql 의 사전 답사 구역 = supabase_site_visit.sql (글자 그대로)"; else ng "구역과 적용용 파일이 다름" "$(diff "$OUT/section.sql" "$APPLY_FILE" | head -5)"; fi
eq "적용용 파일은 표시 줄로 시작" "1" "$(head -n 1 "$APPLY_FILE" | awk -v m="$MARK" '{ print index($0, m) }')"
eq "구역을 뺀 supabase.sql 에는 visit_ 코드가 없음(맨 위 설명 주석 제외)" "0" "$(grep -v '^ *--' "$OUT/before.sql" | grep -c 'visit_')"

# ── ① 새 기능 이전 판 DB 에 적용용 SQL 만 ──────────────────
title "설치 ① 사전 답사 이전 판 DB + 적용용 SQL(supabase_site_visit.sql)"
run_file "$HERE/car_db_supabase_stub.sql" "$OUT/stub.log" && ok "Supabase 흉내(anon·authenticated, 기본 권한)" || { ng "Supabase 흉내" "$(cat "$OUT/stub.log")"; exit 1; }
if run_file "$OUT/before.sql" "$OUT/before.log"; then ok "이전 판 supabase.sql Run 오류 없음"; else ng "이전 판 Run" "$(tail -5 "$OUT/before.log")"; exit 1; fi
eq "이전 판에는 site_visit_items 가 없음" "" "$(sql "select to_regclass('public.site_visit_items')")"
if run_file "$APPLY_FILE" "$OUT/apply1.log"; then ok "적용용 SQL 첫 Run 오류 없음"; else ng "적용용 SQL 첫 Run" "$(tail -5 "$OUT/apply1.log")"; exit 1; fi
tbl=$(sql "select (to_regclass('public.site_visit_items') is not null)::int || '/' || (select count(*) from pg_proc where proname like 'visit\_%')")
eq "표 1개·visit_ 함수 8개(안쪽 함수 visit_trim·visit_item_json 포함)가 생김" "1/8" "$tbl"
eq "적용용 SQL 뒤 비밀번호 확인 함수 동작" "" "$(sql "select check_admin('$CODE')")"
sql "select visit_add('$CODE', '지어낸 구역', '지어낸 항목')" >/dev/null
sql "select visit_title_set('$CODE', '지어낸 제목')" >/dev/null
before=$(sql "select (select count(*) from site_visit_items) || '|' || (select value from config where key = 'site_visit_title')")
if run_file "$APPLY_FILE" "$OUT/apply2.log"; then ok "적용용 SQL 두 번째 Run 오류 없음"; else ng "적용용 SQL 두 번째 Run" "$(tail -5 "$OUT/apply2.log")"; fi
eq "두 번째 Run 뒤 항목·제목 그대로" "$before" "$(sql "select (select count(*) from site_visit_items) || '|' || (select value from config where key = 'site_visit_title')")"
# 이어서 supabase.sql 전체도 Run 해 본다(구역이 겹쳐도 안전)
if run_file "$OUT/full.sql" "$OUT/full0.log"; then ok "그 위에 supabase.sql 전체 Run 오류 없음"; else ng "그 위에 supabase.sql 전체 Run" "$(tail -5 "$OUT/full0.log")"; fi
eq "그 뒤에도 항목·제목 그대로" "$before" "$(sql "select (select count(*) from site_visit_items) || '|' || (select value from config where key = 'site_visit_title')")"

# ── ② 빈 DB 에 supabase.sql 전체 두 번 ─────────────────────
title "설치 ② 새 DB 에 supabase.sql 전체"
sql "create database t2" >/dev/null
$PSQL -d t2 -v ON_ERROR_STOP=1 -c "select 1" >/dev/null
run_file_t2() { $PSQL -d t2 -v ON_ERROR_STOP=1 -f "$1" >"$2" 2>&1; }
run_file_t2 "$OUT/full.sql" "$OUT/t2a.log" && ok "새 DB 에 supabase.sql 첫 Run 오류 없음" || ng "새 DB 첫 Run" "$(tail -5 "$OUT/t2a.log")"
$PSQL -d t2 -At -c "select visit_add('$CODE', 'Z', 'T')" >/dev/null 2>&1
run_file_t2 "$OUT/full.sql" "$OUT/t2b.log" && ok "새 DB 에 supabase.sql 두 번째 Run 오류 없음" || ng "새 DB 두 번째 Run" "$(tail -5 "$OUT/t2b.log")"
eq "두 번째 Run 뒤 항목 그대로" "1" "$($PSQL -d t2 -At -c "select count(*) from site_visit_items")"
$PSQL -d postgres -c "drop database t2" >/dev/null 2>&1

# 이제부터는 ① 의 DB(postgres)에서 시험. 깨끗한 상태로
sql "truncate site_visit_items restart identity; delete from config where key = 'site_visit_title'" >/dev/null

# ── 권한 ─────────────────────────────────────────────────
title "① 비밀번호 없음·틀림 → 모든 visit_* 오류"
for call in "visit_list(%s)" "visit_add(%s, 'Z', 'T')" "visit_update(%s, 1, '{\"done\": true}'::jsonb)" "visit_hide(%s, 1)" "visit_title_set(%s, 'x')" "visit_uncheck_all(%s)"; do
  fn=${call%%(*}
  for pw in "'wrong-password'" "null" "''"; do
    q="select $(printf "$call" "$pw")"
    has "$fn: 비밀번호 $pw 거절" "관리자 비밀번호가 틀렸어요." "$(anon "$q")"
  done
done
eq "거절된 호출은 아무것도 안 바꿈(항목·제목 없음)" "0|0" "$(sql "select (select count(*) from site_visit_items) || '|' || (select count(*) from config where key = 'site_visit_title')")"

title "② anon 은 표를 직접 읽거나 쓸 수 없음"
has "select 거부" "permission denied for table site_visit_items" "$(anon "select * from site_visit_items")"
has "insert 거부" "permission denied for table site_visit_items" "$(anon "insert into site_visit_items (zone, task, sort_no) values ('a', 'b', 1)")"
has "update 거부" "permission denied for table site_visit_items" "$(anon "update site_visit_items set done = true")"
has "delete 거부" "permission denied for table site_visit_items" "$(anon "delete from site_visit_items")"
has "authenticated 도 select 거부" "permission denied for table site_visit_items" "$($PSQL -d postgres -At -c "set role authenticated" -c "select * from site_visit_items" 2>&1)"
has "authenticated 도 insert 거부" "permission denied for table site_visit_items" "$($PSQL -d postgres -At -c "set role authenticated" -c "insert into site_visit_items (zone, task, sort_no) values ('a', 'b', 1)" 2>&1)"
has "제목(config)도 anon 이 못 읽음" "permission denied for table config" "$(anon "select * from config where key = 'site_visit_title'")"
has "id 번호표(시퀀스)도 anon 이 못 씀" "permission denied for sequence site_visit_items_id_seq" "$(anon "select nextval('site_visit_items_id_seq')")"
has "visit_item_json(안쪽 함수)은 anon 이 직접 못 부름" "permission denied for function visit_item_json" "$(anon "select visit_item_json(null::site_visit_items)")"
has "visit_trim(안쪽 함수)도 anon 이 직접 못 부름" "permission denied for function visit_trim" "$(anon "select visit_trim('a')")"
eq "표는 RLS 켜짐·정책 없음" "t/0" "$(sql "select relrowsecurity from pg_class where oid = 'public.site_visit_items'::regclass")/$(sql "select count(*) from pg_policies where tablename = 'site_visit_items'")"
has "PUBLIC 으로만 권한을 받는 역할은 visit_list 를 못 부름" "permission denied for function visit_list" "$($PSQL -d postgres -At -c "set role nobody_test" -c "select visit_list('$CODE')" 2>&1)"
eq "visit_ 함수 6개를 anon 이 실행할 수 있음" "6" "$(sql "select count(*) from pg_proc p where proname like 'visit\_%' and proname not in ('visit_item_json', 'visit_trim') and has_function_privilege('anon', p.oid, 'execute')")"
eq "authenticated 도 visit_list 를 부를 수 있음" '{"title":"","items":[]}' "$($PSQL -d postgres -At -c "set role authenticated" -c "select visit_list('$CODE')" 2>&1 | grep -v '^$' | tr -d ' ')"
eq "함수는 모두 security definer + search_path=public(안쪽 함수 visit_trim·visit_item_json 만 invoker)" "6" "$(sql "select count(*) from pg_proc where proname like 'visit\_%' and proname not in ('visit_item_json', 'visit_trim') and prosecdef and proconfig::text = '{search_path=public}'")"

# ── 흐름 ─────────────────────────────────────────────────
title "③ 더하기 → 체크 → 목록 → 숨기기 → 모두 해제"
eq "처음 목록은 빈 항목·빈 제목" '{"title":"","items":[]}' "$(V "select visit_list('$CODE')" | tr -d ' ')"
a1=$(V "select visit_add('$CODE', '  출입구  ', '  문 열림 확인 ')")
eq "visit_add 가 돌려준 모양(앞뒤 공백 정리, sort_no=1)" '{"id":1,"zone":"출입구","task":"문열림확인","owner":"","memo":"","done":false,"sort_no":1}' "$(echo "$a1" | tr -d ' \n' | sed 's/{"id"/{"id"/')"
a2=$(V "select visit_add('$CODE', '주차장', '버스 진입 가능', '가나', '메모 한 줄')")
eq "두 번째 항목 sort_no=2, 담당·메모 저장" '2|가나|메모 한 줄' "$(echo "$a2" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([j.sort_no,j.owner,j.memo].join("|"))' | sed 's/^2|/2|/')"
V "select visit_add('$CODE', '주차장', '세 번째 항목')" >/dev/null
u=$(V "select visit_update('$CODE', 1, '{\"done\": true}')")
eq "visit_update(done) 가 고친 항목을 돌려줌" "1|true" "$(echo "$u" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.id+"|"+j.done)')"
eq "done 이 true 가 되면 done_at 기록" "t" "$(sql "select done_at is not null from site_visit_items where id = 1")"
eq "목록: sort_no 순 3개, 1번만 done" "1,2,3|t,f,f" "$(V "select visit_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.items.map(i=>i.sort_no).join(",")+"|"+j.items.map(i=>i.done?"t":"f").join(","))')"
eq "목록 항목의 키는 id·zone·task·owner·memo·done·sort_no 뿐" "done,id,memo,owner,sort_no,task,zone" "$(V "select visit_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(Object.keys(j.items[0]).sort().join(","))')"
V "select visit_hide('$CODE', 2)" >/dev/null
eq "숨긴 항목은 목록에서 빠짐" "1,3" "$(V "select visit_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(j.items.map(i=>i.id).join(","))')"
eq "숨긴 항목의 행은 남아 있음(hidden=true)" "3/t" "$(sql "select count(*) from site_visit_items")/$(sql "select hidden from site_visit_items where id = 2")"
V "select visit_update('$CODE', 3, '{\"done\": true}')" >/dev/null
V "select visit_update('$CODE', 2, '{\"done\": true}')" >/dev/null 2>&1
eq "visit_uncheck_all 은 숨기지 않은 done 항목 수(2)를 돌려줌" "2" "$(V "select visit_uncheck_all('$CODE')")"
eq "해제 뒤 보이는 항목은 모두 done=false, done_at 비어 있음" "0/0" "$(sql "select count(*) from site_visit_items where not hidden and (done or done_at is not null)")/$(sql "select count(*) from site_visit_items where id = 1 and done_at is not null")"
eq "다시 해제하면 0" "0" "$(V "select visit_uncheck_all('$CODE')")"
V "select visit_title_set('$CODE', '  12/8 지어낸 답사 · 지어낸 장소  ')" >/dev/null
eq "제목 저장(앞뒤 공백 정리)·목록에 나옴" "12/8 지어낸 답사 · 지어낸 장소" "$(V "select visit_list('$CODE')->>'title'")"
V "select visit_title_set('$CODE', '바꾼 제목')" >/dev/null
eq "제목 다시 저장하면 덮어씀(config 한 줄뿐)" "바꾼 제목/1" "$(V "select visit_list('$CODE')->>'title'")/$(sql "select count(*) from config where key = 'site_visit_title'")"
V "select visit_title_set('$CODE', null)" >/dev/null
eq "제목을 비우면 ''" "" "$(V "select visit_list('$CODE')->>'title'")"
has "제목 300자 넘으면 거부" "제목은 300자까지" "$(V "select visit_title_set('$CODE', repeat('가', 301))")"
eq "제목 300자는 가능" "300" "$(V "select visit_title_set('$CODE', repeat('가', 300))" >/dev/null; V "select char_length(visit_list('$CODE')->>'title')")"
eq "visit_hide 를 두 번 불러도 오류 없음" "" "$(V "select visit_hide('$CODE', 2)" | grep -v '^$')"
has "없는 id 숨기기는 오류" "그 항목을 찾을 수 없어요" "$(V "select visit_hide('$CODE', 9999)")"

title "입력 검사(길이·빈 값)"
n0=$(sql "select count(*) from site_visit_items")
has "구역이 비면 거부" "구역을 적어 주세요" "$(V "select visit_add('$CODE', '   ', 'T')")"
has "구역이 null 이면 거부" "구역을 적어 주세요" "$(V "select visit_add('$CODE', null, 'T')")"
has "확인 항목이 비면 거부" "확인 항목을 적어 주세요" "$(V "select visit_add('$CODE', 'Z', '')")"
has "구역 41자 거부" "구역은 40자까지" "$(V "select visit_add('$CODE', repeat('가', 41), 'T')")"
has "확인 항목 301자 거부" "확인 항목은 300자까지" "$(V "select visit_add('$CODE', 'Z', repeat('가', 301))")"
has "담당 61자 거부" "담당은 60자까지" "$(V "select visit_add('$CODE', 'Z', 'T', repeat('가', 61))")"
has "메모 1001자 거부" "메모는 1000자까지" "$(V "select visit_add('$CODE', 'Z', 'T', '', repeat('가', 1001))")"
eq "거부된 추가는 행을 안 남김" "$n0" "$(sql "select count(*) from site_visit_items")"
r=$(V "select visit_add('$CODE', repeat('가', 40), repeat('나', 300), repeat('다', 60), repeat('라', 1000))")
eq "경계값(40·300·60·1000자)은 가능" "40/300/60/1000" "$(echo "$r" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([j.zone,j.task,j.owner,j.memo].map(s=>[...s].length).join("/"))')"
id_b=$(echo "$r" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).id)')
has "표의 check 제약도 막음(소유자가 직접 41자 넣기)" "violates check constraint" "$(sql "insert into site_visit_items (zone, task, sort_no) values (repeat('가', 41), 'T', 99)")"
has "표의 check 제약: 빈 task" "violates check constraint" "$(sql "insert into site_visit_items (zone, task, sort_no) values ('Z', '', 99)")"

title "입력 정리(visit_trim): 보이지 않는 글자·탭·전각 공백만 넣으면 빈 값"
sql "truncate site_visit_items restart identity" >/dev/null
# 실제 문자는 chr() 로 만든다: 탭 9, 줄바꿈 10, NBSP 160, 전각 공백 12288(U+3000), 폭 없는 공백 8203(U+200B), U+200D 8205, U+2060 8288, BOM 65279
INV="chr(9) || chr(160) || chr(12288) || chr(8203) || chr(8205) || chr(8288) || chr(65279)"
eq "visit_trim: 앞뒤 공백·줄바꿈·보이지 않는 글자를 지우고 줄 가운데 줄바꿈은 남김" "a/b" "$(sql "select replace(visit_trim('  a' || chr(10) || 'b  '), chr(10), '/')")"
V "select visit_add('$CODE', 'Z', '  a' || chr(10) || 'b  ')" >/dev/null
eq "visit_add 로 '  a\\nb  ' 를 저장하면 'a\\nb'" "a/b" "$(sql "select replace(task, chr(10), '/') from site_visit_items order by id desc limit 1")"
eq "visit_trim: 보이지 않는 글자 사이사이 글자는 남김" "가" "$(sql "select visit_trim($INV || '가' || $INV)")"
eq "visit_trim: null → ''" "" "$(sql "select visit_trim(null)")"
eq "visit_trim: 한글 NFC 로 맞춤(NFD 입력 → NFC)" "t" "$(sql "select visit_trim(normalize('가', NFD)) = '가'")"
n0=$(sql "select count(*) from site_visit_items")
for spec in "탭만:chr(9)" "전각 공백(U+3000)만:chr(12288)" "폭 없는 공백(U+200B)만:chr(8203)" "섞어서 전부:$INV" "NBSP·BOM:chr(160) || chr(65279)"; do
  nm=${spec%%:*}; ex=${spec#*:}
  has "visit_add 구역이 $nm 이면 거부" "구역을 적어 주세요" "$(V "select visit_add('$CODE', $ex, 'T')")"
  has "visit_add 확인 항목이 $nm 이면 거부" "확인 항목을 적어 주세요" "$(V "select visit_add('$CODE', 'Z', $ex)")"
done
eq "거부된 추가는 행을 안 남김" "$n0" "$(sql "select count(*) from site_visit_items")"
V "select visit_add('$CODE', 'Z0', 'T0')" >/dev/null
iid=$(sql "select max(id) from site_visit_items")
for spec in "탭만:chr(9)" "U+3000만:chr(12288)" "U+200B만:chr(8203)"; do
  nm=${spec%%:*}; ex=${spec#*:}
  has "visit_update zone 이 $nm 이면 거부" "구역을 적어 주세요" "$(V "select visit_update('$CODE', $iid, jsonb_build_object('zone', $ex))")"
  has "visit_update task 가 $nm 이면 거부" "확인 항목을 적어 주세요" "$(V "select visit_update('$CODE', $iid, jsonb_build_object('task', $ex))")"
  eq "visit_update owner·memo 가 $nm 이면 ''로 지움" "|" "$(V "select visit_update('$CODE', $iid, jsonb_build_object('owner', 'x', 'memo', 'y'))" >/dev/null; V "select visit_update('$CODE', $iid, jsonb_build_object('owner', $ex, 'memo', $ex))" >/dev/null; sql "select owner || '|' || memo from site_visit_items where id = $iid")"
done
eq "거부된 visit_update 는 zone·task 를 안 바꿈" "Z0|T0" "$(sql "select zone || '|' || task from site_visit_items where id = $iid")"
V "select visit_update('$CODE', $iid, jsonb_build_object('zone', chr(8203) || ' 새 구역 ' || chr(12288), 'memo', '  m' || chr(10) || 'n  '))" >/dev/null
eq "visit_update 도 같은 정리를 함(구역 '새 구역', 메모 'm\\nn' 줄 가운데 줄바꿈 유지)" "새 구역|m/n" "$(sql "select zone || '|' || replace(memo, chr(10), '/') from site_visit_items where id = $iid")"
V "select visit_title_set('$CODE', chr(8203) || '  제목  ' || chr(12288) || chr(9))" >/dev/null
eq "visit_title_set 도 보이지 않는 글자·전각 공백을 지움" "제목" "$(V "select visit_list('$CODE')->>'title'")"
V "select visit_title_set('$CODE', chr(8203) || chr(12288) || chr(9))" >/dev/null
eq "보이지 않는 글자만 넣은 제목은 빈 제목" "" "$(V "select visit_list('$CODE')->>'title'")"
# 길이 경계: 정리한 값의 글자 수로 센다. 이모지는 1글자(바이트·UTF-16 이 아님)
eq "이모지 40자 구역은 가능(앞뒤 공백 포함해도 정리한 값이 40자)" "40" "$(V "select visit_add('$CODE', chr(12288) || repeat(chr(128512), 40) || ' ', 'T')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([...j.zone].length)')"
has "이모지 41자 구역은 거부" "구역은 40자까지" "$(V "select visit_add('$CODE', repeat(chr(128512), 41), 'T')")"
eq "이모지 300자 확인 항목은 가능" "300" "$(V "select visit_add('$CODE', 'Z', repeat(chr(128512), 300) || chr(8203))" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([...j.task].length)')"
has "이모지 301자 확인 항목은 거부" "확인 항목은 300자까지" "$(V "select visit_add('$CODE', 'Z', repeat(chr(128512), 301))")"
has "이모지 61자 담당은 거부" "담당은 60자까지" "$(V "select visit_add('$CODE', 'Z', 'T', repeat(chr(128512), 61))")"
eq "이모지 60자 담당은 가능" "60" "$(V "select visit_add('$CODE', 'Z', 'T', repeat(chr(128512), 60))" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([...j.owner].length)')"
has "공백만 길게 붙인 41자 구역 + 글자: 정리한 뒤 길이로 검사(공백 제외 41자면 거부)" "구역은 40자까지" "$(V "select visit_add('$CODE', repeat(chr(8203), 5) || repeat('가', 41) || repeat(' ', 5), 'T')")"
eq "정리하면 40자가 되는 구역은 가능(앞에 보이지 않는 글자 30개)" "40" "$(V "select visit_add('$CODE', repeat(chr(8203), 30) || repeat('가', 40), 'T')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log([...j.zone].length)')"
has "visit_update 이모지 41자 구역은 거부" "구역은 40자까지" "$(V "select visit_update('$CODE', $iid, jsonb_build_object('zone', repeat(chr(128512), 41)))")"
has "visit_title_set 이모지 301자는 거부" "제목은 300자까지" "$(V "select visit_title_set('$CODE', repeat(chr(128512), 301))")"
eq "visit_title_set 이모지 300자는 가능" "300" "$(V "select visit_title_set('$CODE', repeat(chr(128512), 300))" >/dev/null; sql "select char_length(value) from config where key = 'site_visit_title'")"

# ── 부분 고치기 ──────────────────────────────────────────
title "④ visit_update 는 준 키만 고침"
sql "truncate site_visit_items restart identity" >/dev/null
V "select visit_add('$CODE', '구역A', '항목A', '담당A', '메모A')" >/dev/null
snap() { sql "select concat_ws('|', zone, task, owner, memo, done, sort_no, hidden) from site_visit_items where id = 1"; }
eq "처음 상태" "구역A|항목A|담당A|메모A|f|1|f" "$(snap)"
V "select visit_update('$CODE', 1, '{\"memo\": \"새 메모\"}')" >/dev/null
eq "memo 만 줬더니 memo 만 바뀜" "구역A|항목A|담당A|새 메모|f|1|f" "$(snap)"
V "select visit_update('$CODE', 1, '{\"owner\": \"새 담당\", \"task\": \"새 항목\"}')" >/dev/null
eq "owner·task 만 줬더니 그 둘만 바뀜" "구역A|새 항목|새 담당|새 메모|f|1|f" "$(snap)"
V "select visit_update('$CODE', 1, '{\"owner\": \"\"}')" >/dev/null
eq "owner 를 ''로 지울 수 있음" "구역A|새 항목||새 메모|f|1|f" "$(snap)"
V "select visit_update('$CODE', 1, '{\"memo\": null}')" >/dev/null
eq "memo null 은 ''" "구역A|새 항목|||f|1|f" "$(snap)"
V "select visit_update('$CODE', 1, '{\"zone\": \"  구역B \", \"done\": true}')" >/dev/null
eq "zone(공백 정리)·done 만 바뀜" "구역B|새 항목|||t|1|f" "$(snap)"
t1=$(sql "select done_at from site_visit_items where id = 1")
sleep 0.2
V "select visit_update('$CODE', 1, '{\"done\": true, \"memo\": \"m\"}')" >/dev/null
eq "이미 done 인 항목에 done=true 를 또 줘도 done_at 은 처음 그대로" "$t1" "$(sql "select done_at from site_visit_items where id = 1")"
V "select visit_update('$CODE', 1, '{\"done\": false}')" >/dev/null
eq "done=false 면 done_at 비움" "f|f|m" "$(sql "select done from site_visit_items where id = 1" | sed 's/^false$/f/')|$(sql "select (done_at is not null)::text from site_visit_items where id = 1" | sed 's/^false$/f/;s/^true$/t/')|$(sql "select memo from site_visit_items where id = 1")"
eq "아무 키도 안 주면(빈 객체) 그대로" "구역B|새 항목||m|f|1|f" "$(V "select visit_update('$CODE', 1, '{}')" >/dev/null; snap)"
has "모르는 키는 오류" "보낸 내용이 올바르지 않아요" "$(V "select visit_update('$CODE', 1, '{\"memo\": \"x\", \"hidden\": true}')")"
eq "모르는 키가 있으면 다른 키도 안 바뀜" "구역B|새 항목||m|f|1|f" "$(snap)"
has "sort_no 는 못 고침" "보낸 내용이 올바르지 않아요" "$(V "select visit_update('$CODE', 1, '{\"sort_no\": 9}')")"
has "id 도 못 고침" "보낸 내용이 올바르지 않아요" "$(V "select visit_update('$CODE', 1, '{\"id\": 9}')")"
has "done 이 불리언이 아니면 오류" "보낸 내용이 올바르지 않아요" "$(V "select visit_update('$CODE', 1, '{\"done\": \"true\"}')")"
has "배열을 주면 오류" "보낸 내용이 올바르지 않아요" "$(V "select visit_update('$CODE', 1, '[1]')")"
has "null 을 주면 오류" "보낸 내용이 올바르지 않아요" "$(V "select visit_update('$CODE', 1, null)")"
has "zone 을 비우면 오류" "구역을 적어 주세요" "$(V "select visit_update('$CODE', 1, '{\"zone\": \" \"}')")"
has "task 를 비우면 오류" "확인 항목을 적어 주세요" "$(V "select visit_update('$CODE', 1, '{\"task\": \"\"}')")"
has "zone 이 null 이면 오류" "구역을 적어 주세요" "$(V "select visit_update('$CODE', 1, '{\"zone\": null}')")"
has "zone 41자 오류" "구역은 40자까지" "$(V "select visit_update('$CODE', 1, jsonb_build_object('zone', repeat('가', 41)))")"
has "task 301자 오류" "확인 항목은 300자까지" "$(V "select visit_update('$CODE', 1, jsonb_build_object('task', repeat('가', 301)))")"
has "owner 61자 오류" "담당은 60자까지" "$(V "select visit_update('$CODE', 1, jsonb_build_object('owner', repeat('가', 61)))")"
has "memo 1001자 오류" "메모는 1000자까지" "$(V "select visit_update('$CODE', 1, jsonb_build_object('memo', repeat('가', 1001)))")"
eq "검사에 걸린 호출들은 아무것도 안 바꿈" "구역B|새 항목||m|f|1|f" "$(snap)"
has "없는 id 는 오류" "그 항목을 찾을 수 없어요" "$(V "select visit_update('$CODE', 9999, '{\"memo\": \"x\"}')")"
V "select visit_hide('$CODE', 1)" >/dev/null
has "숨긴 id 도 오류" "그 항목을 찾을 수 없어요" "$(V "select visit_update('$CODE', 1, '{\"memo\": \"x\"}')")"
eq "숨긴 항목은 안 바뀜" "m" "$(sql "select memo from site_visit_items where id = 1")"

# ── 동시 사용 ────────────────────────────────────────────
title "⑤ 같은 항목의 다른 칸을 동시에 고쳐도 둘 다 반영"
sql "truncate site_visit_items restart identity" >/dev/null
V "select visit_add('$CODE', '구역', '항목')" >/dev/null
# 첫 사람이 고치고 1.5초 동안 트랜잭션을 붙잡는 사이에 둘째 사람이 같은 항목의 다른 칸을 고친다(둘째는 기다렸다가 첫째의 결과 위에 고쳐야 함)
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "begin" -c "select visit_update('$CODE', 1, '{\"memo\": \"A의 메모\"}')" -c "select pg_sleep(1.5)" -c "commit" >"$OUT/c1a.log" 2>&1 ) &
sleep 0.5
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select visit_update('$CODE', 1, '{\"owner\": \"B의 담당\", \"done\": true}')" >"$OUT/c1b.log" 2>&1 ) &
wait
eq "붙잡고 있던 쪽의 칸(memo)과 기다린 쪽의 칸(owner·done)이 모두 남음" "A의 메모|B의 담당|t" "$(sql "select concat_ws('|', memo, owner, done) from site_visit_items where id = 1")"
eq "두 호출 모두 오류 없음" "" "$(grep -il 'error' "$OUT"/c1a.log "$OUT"/c1b.log)"
# 반대 순서도, 그리고 같은 칸이 아닌 서로 다른 칸 4개를 한꺼번에
sql "update site_visit_items set memo = '', owner = '', zone = 'z', task = 't', done = false, done_at = null where id = 1" >/dev/null
rm -f "$OUT"/c2-*
for spec in 'memo|"m"' 'owner|"o"' 'zone|"zz"' 'task|"tt"'; do
  k=${spec%%|*}; v=${spec#*|}
  ( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select visit_update('$CODE', 1, '{\"$k\": $v}')" >"$OUT/c2-$k.log" 2>&1 ) &
done
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select visit_update('$CODE', 1, '{\"done\": true}')" >"$OUT/c2-done.log" 2>&1 ) &
wait
eq "5명이 동시에 서로 다른 칸을 고쳐도 5칸 모두 반영" "m|o|zz|tt|t" "$(sql "select concat_ws('|', memo, owner, zone, task, done) from site_visit_items where id = 1")"
# 여러 번 반복(경쟁 상태를 더 자주 만나도록): 20판, 판마다 2명이 서로 다른 칸을 동시에
bad=0
for round in $(seq 1 20); do
  sql "update site_visit_items set memo = '', owner = '' where id = 1" >/dev/null
  ( $PSQL -d postgres -At -c "set role anon" -c "select visit_update('$CODE', 1, '{\"memo\": \"m$round\"}')" >/dev/null 2>&1 ) &
  ( $PSQL -d postgres -At -c "set role anon" -c "select visit_update('$CODE', 1, '{\"owner\": \"o$round\"}')" >/dev/null 2>&1 ) &
  wait
  [ "$(sql "select memo || '|' || owner from site_visit_items where id = 1")" = "m$round|o$round" ] || bad=$((bad + 1))
done
eq "20판 반복에서 한 번도 덮어쓰지 않음" "0" "$bad"

title "⑥ 동시에 visit_add 여러 개 — 모두 성공, sort_no 겹침 없음"
sql "truncate site_visit_items restart identity" >/dev/null
V "select visit_add('$CODE', '기존', '기존 항목')" >/dev/null
# 먼저 한 사람이 더하고 1.5초 붙잡는 사이에 다른 사람이 더한다(잠금이 없으면 둘 다 같은 번호를 읽는다)
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "begin" -c "select visit_add('$CODE', 'Z', 'hold')" -c "select pg_sleep(1.5)" -c "commit" >"$OUT/a1.log" 2>&1 ) &
sleep 0.5
( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select visit_add('$CODE', 'Z', 'second')" >"$OUT/a2.log" 2>&1 ) &
wait
eq "붙잡힌 사이에 더한 항목이 다음 번호를 받음(2, 3)" "2,3" "$(sql "select string_agg(sort_no::text, ',' order by sort_no) from site_visit_items where id > 1")"
eq "두 호출 모두 오류 없음" "" "$(grep -il 'error' "$OUT"/a1.log "$OUT"/a2.log)"
sql "truncate site_visit_items restart identity" >/dev/null
rm -f "$OUT"/add-*
for i in $(seq 1 30); do
  ( $PSQL -d postgres -At -v ON_ERROR_STOP=1 -c "set role anon" -c "select visit_add('$CODE', '구역$((i % 3))', '동시 항목$i')" >"$OUT/add-$i.log" 2>&1 ) &
done
wait
eq "30개가 모두 성공(오류 없음)" "0" "$(grep -il 'error' "$OUT"/add-*.log | wc -l | tr -d ' ')"
eq "항목 30개, sort_no 30개가 모두 다름" "30/30" "$(sql "select count(*) from site_visit_items")/$(sql "select count(distinct sort_no) from site_visit_items")"
eq "sort_no 는 1부터 30까지 빈틈 없음" "1/30" "$(sql "select min(sort_no) from site_visit_items")/$(sql "select max(sort_no) from site_visit_items")"
eq "id 도 모두 다름" "30" "$(sql "select count(distinct id) from site_visit_items")"
eq "목록의 순서는 sort_no 순" "t" "$(V "select visit_list('$CODE')" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); const s=j.items.map(i=>i.sort_no); console.log(s.every((v,i)=>v===i+1) && s.length===30 ? "t" : "f")')"
# 숨긴 뒤에도 sort_no 는 숨긴 항목을 포함해 더해짐(번호 재사용 없음)
V "select visit_hide('$CODE', $(sql "select id from site_visit_items where sort_no = 30"))" >/dev/null
eq "맨 뒤(sort_no 30) 항목이 숨겨짐" "t/29" "$(sql "select hidden from site_visit_items where sort_no = 30")/$(V "select json_array_length(visit_list('$CODE')->'items')")"
eq "맨 뒤 항목을 숨긴 뒤 더하면 sort_no 는 31(번호 재사용 없음)" "31" "$(V "select visit_add('$CODE', 'Z', 'after hide')" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).sort_no)')"

title "전체 초기화는 사전 답사 데이터를 건드리지 않음"
V "select visit_title_set('$CODE', '지킬 제목')" >/dev/null
sig() { sql "select md5(string_agg(i::text, '' order by id)) || '|' || (select value from config where key = 'site_visit_title') from site_visit_items i"; }
s0=$(sig)
anon "select admin_reset_all('$CODE')" >/dev/null
for w in room activity lunch menu score; do anon "select admin_clear('$CODE', '$w')" >/dev/null; done
anon "select admin_reset('$CODE', null)" >/dev/null
eq "admin_reset_all·admin_reset·admin_clear(5종) 뒤에도 항목·제목 그대로" "$s0" "$(sig)"

# ── 진짜 시드 파일(선택) ─────────────────────────────────
if [ -n "${SEED_SQL:-}" ]; then
  title "시드 SQL(SEED_SQL, 내용은 출력하지 않음)"
  expect=$(grep -c '^      ([0-9]' "$SEED_SQL")
  sql "truncate site_visit_items restart identity; delete from config where key = 'site_visit_title'" >/dev/null
  if $PSQL -d postgres -v ON_ERROR_STOP=1 -f "$SEED_SQL" >"$OUT/seed1.log" 2>&1; then ok "시드 첫 Run 오류 없음"; else ng "시드 첫 Run" "$(tail -3 "$OUT/seed1.log" | cut -c1-120)"; fi
  eq "시드가 넣은 항목 수 = 파일의 값 줄 수($expect)" "$expect" "$(sql "select count(*) from site_visit_items")"
  eq "sort_no 는 1부터 순서대로 빈틈 없음" "1/$expect/$expect" "$(sql "select min(sort_no) from site_visit_items")/$(sql "select max(sort_no) from site_visit_items")/$(sql "select count(distinct sort_no) from site_visit_items")"
  eq "id 순서와 sort_no 순서가 같음" "t" "$(sql "select bool_and(sort_no = rn) from (select sort_no, row_number() over (order by id) rn from site_visit_items) s")"
  eq "제목이 들어갔음(비어 있지 않음)" "t" "$(sql "select char_length(value) > 0 from config where key = 'site_visit_title'")"
  eq "모두 done=false, hidden=false" "0" "$(sql "select count(*) from site_visit_items where done or hidden")"
  eq "visit_list 가 같은 수를 돌려줌" "$expect" "$(V "select json_array_length(visit_list('$CODE')->'items')")"
  $PSQL -d postgres -v ON_ERROR_STOP=1 -f "$SEED_SQL" >"$OUT/seed2.log" 2>&1 && ok "시드 두 번째 Run 오류 없음" || ng "시드 두 번째 Run" "$(tail -3 "$OUT/seed2.log" | cut -c1-120)"
  eq "두 번째 Run 은 중복으로 쌓지 않음" "$expect" "$(sql "select count(*) from site_visit_items")"
  first_id=$(sql "select min(id) from site_visit_items")
  V "select visit_update('$CODE', $first_id, '{\"done\": true}')" >/dev/null
  $PSQL -d postgres -v ON_ERROR_STOP=1 -f "$SEED_SQL" >/dev/null 2>&1
  eq "다시 Run 해도 체크한 표시를 덮어쓰지 않음" "1/$expect" "$(sql "select count(*) from site_visit_items where done")/$(sql "select count(*) from site_visit_items")"
fi

# ── 지문 ─────────────────────────────────────────────────
title "함수 지문(left(md5(prosrc), 8))"
sql "select rpad(proname, 20) || ' ' || left(md5(prosrc), 8) from pg_proc where proname like 'visit\_%' order by proname"

echo
echo "════════════════════════════"
echo "통과 $PASS, 실패 $FAIL"
[ "$FAIL" = 0 ]
