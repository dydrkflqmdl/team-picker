-- 팀 뽑기 (빨강·파랑·노랑·초록) — Supabase 대시보드 → SQL Editor 에 통째로 붙여넣고 Run.
--
-- ⚠️ Run 하기 전에 아래 [관리자 비밀번호] 의 '여기를-바꾸세요' 를 편집기에서 바꾸세요.
--    이 파일은 공개 저장소에 있으니 파일 자체에는 비밀번호를 적지 마세요.
--    다시 Run 할 때 '여기를-바꾸세요' 를 그대로 두면 기존 비밀번호가 유지돼요.
--
-- 구조: 참가자 화면은 테이블에 직접 접근하지 못하고, 아래 함수들만 부를 수 있다.
--   departments() / login() / choose_lunch() / choose_menu() / choose_activity() / pick() / pick_room() / schedule() / team_members() / room_members()  ← 참가자용 (누구나)
--   로그인 뒤 일정·방 뽑기·팀 뽑기·18일 점심·아침 메뉴·자유시간은 아무 순서로나 할 수 있다(서로 먼저 해야 하는 것이 없다).
--   board() / admin_add() / admin_update() / admin_remove() / admin_reset() / admin_reset_all()  ← 진행자용 (관리자 비밀번호 필요)
-- 방 규칙(pick_room): 남녀 따로 · 같은 성별 안에서 인원 고르게(차이 1명 이내) · 나머지 무작위. 자세한 것은 pick_room 위 설명.
-- 팀 뽑기 제외(pick): config 의 'team_exclude'(사람 id 의 JSON 배열 — 준비팀처럼 레크리에이션 팀에 들지 않는 사람)에 적은 사람은
--   팀을 뽑지 못하고 팀 계획·자동 섞기에서도 빠진다. 방·차량·메뉴 등 다른 것은 그대로. 이 파일에는 넣지 않는다. 자세한 것은 pick 위 설명.
-- 팀 직접 지정(admin_set_team): 사람마다 '자동 뽑기(기본) / 팀 뽑기 제외 / ○팀 직접 지정' 중 하나를 진행자가 정한다(제외는 위 'team_exclude' 와 같은 것).
--   직접 지정은 config 의 'team_fixed'({"사람id": "red"} JSON)에 적고 people.team 에도 같은 팀을 넣는다. 한 번 지정하면 팀 초기화·전체 초기화·자동 섞기 '전부 새로'에도 그 팀에 남는다.
-- 일정표: 진행자가 진행자 화면에서 적고(admin_set), 참가자 화면이 schedule() 로 받아 보여준다.
-- 객실은 참가자가 직접 뽑고(pick_room — 한 번 뽑으면 끝) 참가자 화면이 room_members() 로 같은 방 사람을 받아 보여준다.
--   진행자는 방을 직접 옮기거나, 비워서(admin_assign·admin_clear) 다시 뽑게 하거나, 방 없는 사람을 한꺼번에 넣을 수 있다.
-- 18일 점심(일반·얼큰 설렁탕, choose_lunch)·18일 아침 메뉴(choose_menu)·금요일 저녁 뒤 자유시간(스키·휴식, choose_activity)은 참가자가 직접 고르고, 마감(choices_closed() — 11월 25일 15시, 한국 시간) 전까지 몇 번이든 바꿀 수 있다.
--   마감 뒤에는 참가자가 처음 고르는 것도 바꾸는 것도 서버가 막는다. 진행자는 마감 뒤에도 계속 고칠 수 있다(admin_assign).
--   board_state() / admin_assign() / admin_clear() / admin_set()  ← 진행자용 (관리자 비밀번호 필요)
--   admin_shuffle()  ← 진행자용: 팀·방·탑승 차량 자동 섞기(안 뽑은 사람만 / 전부 새로). 규칙은 참가자 뽑기 함수 그대로(맨 아래 '자동 섞기')
--   visit_list() / visit_add() / visit_update() / visit_hide() / visit_title_set() / visit_uncheck_all()  ← 진행자용: 사전 답사 체크리스트(맨 아래 '사전 답사'. 이 구역만 따로 Run 하려면 supabase_site_visit.sql)
--   open_*()  ← 누구나: 비밀번호 없이 여는 발표용 뽑기·점수판·사전 답사 화면용(맨 아래 '비밀번호 없이 여는 화면'·'사전 답사'). 지우기·덮어쓰기는 열지 않음
-- 여럿이 동시에 뽑을 때: pick() 끼리, pick_room() 끼리만 한 명씩 차례로 처리한다(둘은 서로 다른 차례라 서로 기다리지 않음).
--   메뉴 고르기·진행자 저장은 뽑기의 차례 잠금을 기다리지 않지만, 진행자의 자동 섞기(admin_shuffle)가 도는 0.1~0.3초 동안은 명단 쓰기(메뉴 고르기·진행자 저장 포함)가 잠깐 기다린다. 읽기(board_state 등)는 기다리지 않는다.
-- 참가자 요청의 제한 시간: 맨 아래에서 anon 을 8초로 늘린다(Supabase 기본 3초).
-- 되돌리기용 기록(people_log): 명단 줄이 바뀌거나 지워질 때, 일정표를 고칠 때 예전 값을 남긴다.

-- 이전 버전(명단·기록) 테이블 정리 — 비어 있음
drop table if exists public.members, public.draws;
-- 이전 버전에 잠깐 있던 참가자용 함수 정리(일정표·객실·자유시간을 참가자 화면에 켜는 장치). choose_activity 는 아래에서 다시 만든다.
drop function if exists public.extras(text, text);
-- 방 규칙(임원 방·디자인 부서 방·스키 나누기)을 없애며 지운 함수 정리. 쓰던 config 'room_exec'·'room_design_dept' 는 이제 아무도 읽지 않는다.
drop function if exists public.room_rule_report(text);
drop function if exists public.room_plan(text, boolean);
drop function if exists public.room_dp(int[], int[], int[], int);
drop function if exists public.room_exec_ids();
drop function if exists public.room_design_dept();

-- ── 테이블 ──────────────────────────────────────────────
create table if not exists public.people (
  id        bigint generated always as identity primary key,
  dept      text not null check (char_length(dept) between 1 and 50),
  name      text not null check (char_length(name) between 1 and 50),
  team      text check (team in ('red', 'blue', 'yellow', 'green')),
  picked_at timestamptz,
  unique (dept, name)
);
-- 직급·성별(없어도 됨). 임원 여부는 직급 이름으로 자동 판단: 대표·이사·고문·상무·전무·사장·회장
alter table public.people
  add column if not exists title   text check (char_length(title) <= 30),
  add column if not exists gender  text check (gender in ('남', '여')),
  add column if not exists is_exec boolean
    generated always as (coalesce(title ~ '(대표|이사|고문|상무|전무|사장|회장)', false)) stored;
-- 조식 메뉴(12월 18일 금요일 아침). 고르기 전에는 비어 있고, 참가자가 마감(choices_closed()) 전까지 고르고 바꿀 수 있다.
-- 'ugeoji' = 우거지 해장국, 'hwangtae' = 버섯 황태 해장국
-- (소고기 미역국 'miyeok' 은 2026-11-30 에 뺐다. 아래 check 조건에는 'miyeok' 이 남아 있지만(이미 만든 표의 조건은 그대로 둠), choose_menu·admin_assign·admin_update 는 더 받지 않는다)
alter table public.people
  add column if not exists menu text check (menu in ('ugeoji', 'miyeok', 'hwangtae'));
-- 객실: 남자 방 'm1'~'m5', 여자 방 'f1'·'f2'. 참가자가 직접 뽑고(pick_room), 자기 방과 같은 방 사람을 볼 수 있다. 진행자도 고칠 수 있다.
-- 자유시간(12월 18일 금요일 저녁 식사 뒤): 'ski' = 스키, 'rest' = 휴식. 참가자가 마감(choices_closed()) 전까지 직접 고르고 바꿀 수 있다.
alter table public.people
  add column if not exists room     text check (room in ('m1', 'm2', 'm3', 'm4', 'm5', 'f1', 'f2')),
  add column if not exists activity text check (activity in ('ski', 'rest'));
-- 예전 버전에는 'sauna'(사우나)가 있었다. 위 add column 은 칸이 이미 있으면 새 조건을 달지 않으므로, 예전 조건을 떼고
-- 'sauna' 는 'rest' 로 바꾼 뒤 새 조건을 단다. 몇 번 다시 Run 해도 괜찮다(이미 새 조건이면 아무것도 안 한다).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.people'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%activity%' and pg_get_constraintdef(oid) not like '%rest%'
  loop
    execute format('alter table public.people drop constraint %I', c.conname);
  end loop;
  update public.people set activity = 'rest' where activity = 'sauna';
  if not exists (select 1 from pg_constraint where conrelid = 'public.people'::regclass and conname = 'people_activity_check') then
    alter table public.people add constraint people_activity_check check (activity in ('ski', 'rest'));
  end if;
end $$;
-- 점심(12월 18일 금요일): 'plain' = 일반 설렁탕, 'spicy' = 얼큰 설렁탕. 참가자가 마감(choices_closed()) 전까지 고르고 바꿀 수 있다. 진행자도 고칠 수 있다.
alter table public.people add column if not exists lunch text check (lunch in ('plain', 'spicy'));

-- 설정: 'admin_code'(관리자 비밀번호), 'schedule'(일정표 글 — 진행자가 적고 참가자 화면에도 보임),
--   'team_exclude'(팀 뽑기에서 뺄 사람 — pick 위 설명. 이것도 SQL Editor 에서 따로 넣는다. 초기화 함수들은 config 를 건드리지 않아 남는다)
-- 변경 기록(되돌리기용): people 의 줄이 바뀌거나 지워질 때마다 예전 값을 남긴다. 진행자가 실수로 전체 삭제·전체 다시 뽑기를 해도
-- SQL Editor 에서 되살릴 수 있다(README "실수로 지웠을 때"). 참가자·진행자 화면은 이 표를 읽지 못한다.
-- 일정표도 진행자가 고칠 때마다(admin_set) 고치기 전 글을 op = 'SCHEDULE' 로 남긴다. 관리자 비밀번호는 남기지 않는다.
--   예전 일정표 보기(SQL Editor): select at, old->>'value' as 일정표 from people_log where op = 'SCHEDULE' order by at desc;
--   찾은 글을 복사해 진행자 화면의 일정 고치기에 붙여 넣고 저장하면 된다.
create table if not exists public.people_log (
  at  timestamptz not null default now(),
  op  text not null,      -- 'UPDATE'·'DELETE'(명단 줄) 또는 'SCHEDULE'(일정표 글)
  old jsonb not null      -- 바뀌기 전(지워지기 전) 그 줄 전체. 'SCHEDULE' 은 {"key": "schedule", "value": 고치기 전 일정표 글}
);

create table if not exists public.config (
  key   text primary key,
  value text not null
);

-- 참가자(anon)는 테이블을 직접 읽거나 쓸 수 없다. RLS 는 켜두되 정책은 만들지 않는다.
alter table public.people enable row level security;
alter table public.config enable row level security;
alter table public.people_log enable row level security;
revoke all on public.people, public.config, public.people_log from anon, authenticated;

create or replace function public.log_people() returns trigger
language plpgsql set search_path = public as $$
begin
  insert into people_log (op, old) values (tg_op, to_jsonb(old));
  return null;
end $$;
revoke all on function public.log_people() from public, anon, authenticated;
drop trigger if exists people_log on public.people;
create trigger people_log after update or delete on public.people
  for each row execute function public.log_people();

-- [관리자 비밀번호] 무작위 16자 이상(영문 대소문자·숫자 섞어서)으로 정한다. 진행자 화면 주소는 공개라 누구나 대입해 볼 수 있다.
-- 틀려도 일부러 늦게 답하지 않는다: 늦추면 틀린 비밀번호를 한꺼번에 많이 보낼 때 요청마다 DB 연결을 붙잡아 참가자까지 막힌다.
-- 그래서 막는 힘은 비밀번호 길이에서 나온다. 짧거나 쉬운 비밀번호는 금방 뚫린다.
insert into public.config (key, value) values ('admin_code', '여기를-바꾸세요')
on conflict (key) do update set value = excluded.value
  where excluded.value <> '여기를-바꾸세요';

-- ── 내부 함수 ────────────────────────────────────────────
-- 부서: 앞뒤 공백 제거 + 공백 하나로. 이름: 공백 전부 제거("홍 길동" = "홍길동").
-- 한글을 한 가지 꼴(NFC)로 맞추고, 보이지 않는 글자(폭 없는 공백·BOM 등)는 지우고, 전각 공백·NBSP 도 공백으로 봄
-- (엑셀·다른 기기에서 붙여 넣은 이름이 휴대폰에서 친 이름과 달라 로그인이 안 되는 일을 막음)
create or replace function public.norm_dept(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(normalize(coalesce(t, ''), NFC), '[\u200b-\u200d\u2060\ufeff]', '', 'g'), '[\s\u00a0\u3000]+', ' ', 'g'))
$$;

create or replace function public.norm_name(t text) returns text
language sql immutable as $$
  select regexp_replace(regexp_replace(normalize(coalesce(t, ''), NFC), '[\u200b-\u200d\u2060\ufeff]', '', 'g'), '[\s\u00a0\u3000]+', '', 'g')
$$;

-- 점심·아침 메뉴·자유시간 마감: 2026-11-25 15:00 한국 시간부터 참가자는 고르지도 바꾸지도 못한다(진행자는 계속 가능).
-- 마감 시각은 이 함수에만 적는다. 바꿀 때는 common.js 의 CHOICE_DEADLINE(·LABEL·SHORT)도 함께 고치고 이 파일을 다시 Run 한다.
create or replace function public.choices_closed() returns boolean
language sql stable as $$
  select now() >= timestamptz '2026-11-25 15:00:00+09'
$$;

create or replace function public.check_admin(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  select value into v from config where key = 'admin_code';
  if v is null or v = '여기를-바꾸세요' then
    raise exception '관리자 비밀번호가 아직 설정되지 않았어요. SQL Editor 에서 설정해 주세요.';
  end if;
  if p_code is distinct from v then
    raise exception '관리자 비밀번호가 틀렸어요.'; -- 바로 답한다(위 [관리자 비밀번호] 설명)
  end if;
end $$;

-- ── 참가자용 ─────────────────────────────────────────────
-- 로그인 화면의 부서 목록
create or replace function public.departments() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct dept from people order by dept
$$;

-- 명단에 있으면 {dept, name, team, menu, room, activity, lunch}, 없으면 null (room·activity·lunch 는 아직 없으면 null)
create or replace function public.login(p_dept text, p_name text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('dept', dept, 'name', name, 'team', team, 'menu', menu, 'room', room, 'activity', activity, 'lunch', lunch)
  from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name)
$$;

-- 18일(금) 점심 고르기: 'plain' = 일반 설렁탕, 'spicy' = 얼큰 설렁탕. 자유시간처럼 마감(choices_closed()) 전까지는 이미 골랐어도 바꿀 수 있다(새 값으로 덮어씀).
-- 마감 뒤에는 처음 고르기도 바꾸기도 거절한다(진행자는 admin_assign 으로 고칠 수 있음). 저장된 값을 돌려준다.
create or replace function public.choose_lunch(p_dept text, p_name text, p_lunch text) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  -- 지나치게 긴 입력은 정리하거나 줄을 잠그기 전에 바로 거절(누구나 부를 수 있는 함수라, 큰 입력으로 다른 사람을 막지 못하게)
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if p_lunch is null or p_lunch not in ('plain', 'spicy') then
    raise exception '점심 메뉴를 다시 골라 주세요.';
  end if;
  if choices_closed() then
    raise exception '점심·아침 메뉴와 자유시간은 11월 25일(수) 15시까지만 고르고 바꿀 수 있어요. 바꾸려면 진행자에게 말해 주세요.';
  end if;
  -- 값이 같으면 줄을 다시 쓰지 않는다(같은 걸 또 눌러도 되돌리기 기록이 쌓이지 않게)
  update people set lunch = p_lunch
  where dept = norm_dept(p_dept) and name = norm_name(p_name) and lunch is distinct from p_lunch;
  select lunch into v from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  return v;
end $$;

-- 조식 메뉴 고르기. 한 사람이 하나만 고르되, 마감(choices_closed()) 전까지는 이미 골랐어도 바꿀 수 있다(새 값으로 덮어씀).
-- 마감 뒤에는 처음 고르기도 바꾸기도 거절한다(진행자는 admin_assign 으로 고칠 수 있음). 저장된 값을 돌려준다.
create or replace function public.choose_menu(p_dept text, p_name text, p_menu text) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  -- 지나치게 긴 입력은 정리하거나 줄을 잠그기 전에 바로 거절(누구나 부를 수 있는 함수라, 큰 입력으로 다른 사람을 막지 못하게)
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if p_menu is null or p_menu not in ('ugeoji', 'hwangtae') then
    raise exception '메뉴를 다시 골라 주세요.';
  end if;
  if choices_closed() then
    raise exception '점심·아침 메뉴와 자유시간은 11월 25일(수) 15시까지만 고르고 바꿀 수 있어요. 바꾸려면 진행자에게 말해 주세요.';
  end if;
  -- 값이 같으면 줄을 다시 쓰지 않는다(같은 걸 또 눌러도 되돌리기 기록이 쌓이지 않게)
  update people set menu = p_menu
  where dept = norm_dept(p_dept) and name = norm_name(p_name) and menu is distinct from p_menu;
  select menu into v from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  return v;
end $$;

-- 자유시간(금요일 저녁 식사 뒤) 고르기: 'ski' = 스키, 'rest' = 휴식. 조식처럼 마감(choices_closed()) 전까지는 이미 골랐어도 바꿀 수 있다(새 값으로 덮어씀).
-- 마감 뒤에는 처음 고르기도 바꾸기도 거절한다. 저장된 값을 돌려준다.
create or replace function public.choose_activity(p_dept text, p_name text, p_activity text) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  -- 지나치게 긴 입력은 정리하거나 줄을 잠그기 전에 바로 거절(누구나 부를 수 있는 함수라, 큰 입력으로 다른 사람을 막지 못하게)
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if p_activity is null or p_activity not in ('ski', 'rest') then
    raise exception '자유시간을 다시 골라 주세요.';
  end if;
  if choices_closed() then
    raise exception '점심·아침 메뉴와 자유시간은 11월 25일(수) 15시까지만 고르고 바꿀 수 있어요. 바꾸려면 진행자에게 말해 주세요.';
  end if;
  -- 값이 같으면 줄을 다시 쓰지 않는다(같은 걸 또 눌러도 되돌리기 기록이 쌓이지 않게)
  update people set activity = p_activity
  where dept = norm_dept(p_dept) and name = norm_name(p_name) and activity is distinct from p_activity;
  select activity into v from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  return v;
end $$;

-- 팀 뽑기. 이미 뽑았으면 그 팀을 그대로 돌려준다(한 번만). 조식 메뉴를 고르지 않았어도 뽑을 수 있다(순서 상관없음).
-- 누를 때마다 '아직 안 뽑은 사람 전원(나 포함)을 어떻게 나누면 가장 고른지' 계획을 새로 세우고, 그 계획의 내 팀을 준다.
-- 1) 고른 기준: 팀 인원, 임원·비임원, 부서마다, 남·여 인원이 팀마다 (그 인원 ÷ 4)의 내림~올림 사이면 완벽.
--    벗어난 만큼 벌점(팀 인원 10000 → 반드시 맞춤, 임원 20, 부서·성별 10).
-- 2) 벌점이 같으면 지금까지 뽑은 인원이 적은 팀을 고른다(안 누르는 사람이 있어도 인원이 덜 벌어지게).
-- 3) 계획은 무작위로 시작해 2000번 바꿔 보며 다듬으므로 매번 랜덤이다.
-- 4) 뽑는 도중에도 팀 인원 차이는 최대 3명(이미 3명 더 많은 팀으로는 안 감).
-- (명단 29명으로 400번 시뮬레이션: 팀 인원·임원·남녀는 400번 모두 고르게, 부서까지 모두 고른 건 98%. 예전 규칙은 7%)
-- (같은 계획을 3배 빠르게 계산하도록 고친 뒤, 가짜 29명 명단으로 예전 함수와 400번씩 비교해 결과가 같은 것을 확인함)
-- ⚠️ 명단에 있는데 안 누르는 사람이 있으면 그 자리만큼 팀 인원이 어긋날 수 있다 → 안 온 사람은 뽑기 전에 명단에서 지운다.
-- 팀 뽑기 제외: config 'team_exclude' = 사람 id 의 JSON 배열 텍스트(예: [3,7,12] — 준비팀처럼 팀에 들지 않는 사람).
--   그 사람이 팀이 없으면 pick 이 '팀 뽑기에서 빠진 사람이에요.' 로 거절하고, 계획은 그 사람을 명단에서 아예 뺀 것처럼 세운다
--   (전체·임원·부서·성별 그룹의 인원과 최소·최대 모두). 이미 팀이 있으면(제외 전에 뽑았거나 SQL Editor 로 넣음) 그 팀을 그대로 돌려주고
--   계획에서도 그 팀의 고정 인원으로 센다. 없거나 비면 아무도 빠지지 않아 예전과 같다. 형식이 틀리면 아무도 빼지 않고
--   board_state() 의 team_exclude_error 가 true 가 된다. 명단에 없는 id 는 무시한다. 방·차량 뽑기에는 영향이 없다.
--   진행자 함수(admin_update·admin_assign 등)는 제외 여부를 따지지 않는다(뽑기가 아니라 진행자의 직접 선택이라. 이 둘은 팀 칸을 쓰지 않는다. 팀은 admin_set_team 으로 정함).
-- 팀 직접 지정(admin_set_team): config 'team_fixed' 에 적은 사람은 people.team 에 그 팀이 들어 있으므로 pick 은 '이미 뽑은 사람' 처럼 그 팀을 그대로 돌려주고,
--   계획에서는 그 팀의 고정 인원으로 센다(팀 인원 고르게 맞출 때 직접 지정한 사람도 셈). pick 안에서 따로 하는 일은 없다.
-- 여럿이 동시에 누르면 pick 끼리만 한 명씩 차례로 처리한다(잠금 번호 261112, 1 — 트랜잭션이 끝나면 저절로 풀림).
--   메뉴 고르기·진행자 저장·읽기는 이 차례를 기다리지 않는다.
--   한 명에 3ms 남짓(개발용 Mac 기준)이라 29명이 한꺼번에 눌러도 0.2초 안에 끝난다. Supabase 무료 플랜이 5배 느려도 1초 안쪽.
--   기다리다 제한 시간을 넘기면 Postgres 오류(57014 등)를 코드 그대로 돌려준다. 참가자 화면이 잠시 뒤 다시 보내고,
--   같은 사람이 다시 보내도 처음 뽑은 팀이 나온다.
-- 팀 뽑기 제외 id 배열(안쪽 함수). 없거나 비면 빈 배열, 형식이 틀리면 null(쓰는 쪽은 빈 배열로 봄).
create or replace function public.team_exclude_ids() returns bigint[]
language sql stable set search_path = public as $$
  select case
    when v is null or btrim(v) = '' then '{}'::bigint[]
    when v ~ '^\s*\[\s*(\d{1,18}\s*(,\s*\d{1,18}\s*)*)?\]\s*$'
      then (select coalesce(array_agg(m[1]::bigint), '{}') from regexp_matches(v, '\d+', 'g') m)
  end
  from (select (select value from config where key = 'team_exclude') as v) s
$$;

-- 팀 직접 지정 설정(안쪽 함수): config 'team_fixed' = {"사람 id": "red|blue|yellow|green", ...} JSON 텍스트. 없거나 비면 {}, 형식이 틀리면 null(쓰는 쪽은 {} 로 봄).
create or replace function public.team_fixed_map() returns jsonb
language sql stable set search_path = public as $$
  select case
    when v is null or btrim(v) = '' then '{}'::jsonb
    when v ~ '^\s*\{\s*("\d{1,18}"\s*:\s*"(red|blue|yellow|green)"\s*(,\s*"\d{1,18}"\s*:\s*"(red|blue|yellow|green)"\s*)*)?\}\s*$'
      then v::jsonb
  end
  from (select (select value from config where key = 'team_fixed') as v) s
$$;

-- 팀을 직접 지정한 사람 id 배열(안쪽 함수). 설정이 없거나 형식이 틀리면 빈 배열.
create or replace function public.team_fixed_ids() returns bigint[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(k::bigint), '{}') from jsonb_object_keys(coalesce(team_fixed_map(), '{}'::jsonb)) k
$$;

create or replace function public.pick(p_dept text, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare
  teams constant text[] := array['red', 'blue', 'yellow', 'green'];
  ex     bigint[];                     -- 팀 뽑기에서 빠진 사람 id(config 'team_exclude')
  me     people;
  mid    bigint;                       -- 내 id(차례가 온 뒤 다시 읽을 때)
  pid    bigint[];                     -- 명단 전체 id (id 순)
  cur    int[];                        -- 사람별 팀 번호 1~4. 뽑은 사람은 고정, 나머지는 계획
  -- 칸 = (그룹, 팀). 그룹은 '전체', 임원 여부, 부서마다, 성별마다 하나씩. 칸 번호 = 그룹 시작 위치 + 팀 번호(1~4)
  b1 int[]; b2 int[]; b3 int[]; b4 int[];  -- 사람별 그룹 시작 위치: 전체·임원 여부·부서·성별(성별이 비면 무게 0인 빈 그룹)
  cw     int[];                        -- 칸별 무게(벌점 배수)
  clo    int[];                        -- 칸별 팀당 최소 = 내림(그룹 인원 / 4)
  chi    int[];                        -- 칸별 팀당 최대 = 올림(그룹 인원 / 4)
  cnt    int[];                        -- 칸별 계획 인원
  todo   int[] := '{}';                -- 아직 안 뽑은 사람(나 포함)
  ok     int[] := '{}';                -- 내가 갈 수 있는 팀
  okb    boolean[] := array[false, false, false, false];  -- 팀마다 내가 갈 수 있는지
  done   int[] := array[0, 0, 0, 0];   -- 팀별 이미 뽑은 인원
  sz     int[];
  n int; nf int; mi int; i int; k int; c int; p int; q int; a int; b int; d int; m int; r int;
  cost int := 0; best int; myteam int;
begin
  -- 지나치게 긴 입력은 바로 거절(누구나 부를 수 있는 함수라, 큰 입력으로 차례를 오래 쥐어 다른 사람을 막지 못하게)
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  -- 차례를 기다리기 전에 먼저 확인: 명단에 없거나 이미 뽑은 사람은 기다리지 않고 끝냄
  select * into me from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if me.team is not null then
    return me.team;
  end if;
  if me.id = any (coalesce(team_exclude_ids(), '{}')) then
    raise exception '팀 뽑기에서 빠진 사람이에요.';
  end if;

  -- 차례 기다리기(pick 끼리만). 앞사람이 커밋한 뒤에 차례가 오므로, 아래에서 새로 읽으면 앞사람이 뽑은 팀이 보인다.
  -- 기다리는 사이 바뀐 것(다른 기기에서 뽑음, 진행자가 지움 등)도 다시 읽어 반영한다.
  perform pg_advisory_xact_lock(261112, 1);
  mid := me.id;
  select * into me from people where id = mid;
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if me.team is not null then
    return me.team;
  end if;
  ex := coalesce(team_exclude_ids(), '{}');
  if mid = any (ex) then
    raise exception '팀 뽑기에서 빠진 사람이에요.';
  end if;

  -- 명단·팀·그룹을 한 문장으로 읽는다(그사이 진행자가 명단을 고쳐도 서로 어긋나지 않게)
  -- 팀이 없는 제외 대상은 명단에 없는 것처럼 뺀다(ex 가 비면 모든 줄 — 예전과 같음)
  with u as (
    select id, team, o, gkey from people,
      unnest(array['all', 'x' || is_exec::text, 'd' || dept, 'g' || gender]) with ordinality as t(gkey, o)
    where team is not null or id <> all (ex)),
  gs as (
    select gkey, count(*)::int as gsize, row_number() over (order by gkey)::int as gno
    from u where gkey is not null group by gkey),
  pb as (
    select u.id, u.team, u.o, (coalesce(gs.gno, (select count(*) from gs)::int + 1) - 1) * 4 as base
    from u left join gs using (gkey)),
  cells as (
    select gno, t, case when gkey = 'all' then 10000 when gkey like 'x%' then 20 else 10 end as w,
           gsize / 4 as lo, (gsize + 3) / 4 as hi
    from gs, generate_series(1, 4) t)
  select (select array_agg(id order by id) from pb where o = 1),
         (select array_agg(coalesce(array_position(teams, team), 0) order by id) from pb where o = 1),
         (select array_agg(base order by id) from pb where o = 1),
         (select array_agg(base order by id) from pb where o = 2),
         (select array_agg(base order by id) from pb where o = 3),
         (select array_agg(base order by id) from pb where o = 4),
         (select array_agg(w order by gno, t) from cells) || array[0, 0, 0, 0],  -- 끝의 4칸: 성별이 빈 사람의 빈 그룹
         (select array_agg(lo order by gno, t) from cells) || array[0, 0, 0, 0],
         (select array_agg(hi order by gno, t) from cells) || array[0, 0, 0, 0]
  into pid, cur, b1, b2, b3, b4, cw, clo, chi;
  n  := cardinality(pid);
  mi := array_position(pid, mid);
  if mi is null then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;

  for i in 1..n loop
    if cur[i] > 0 then done[cur[i]] := done[cur[i]] + 1; else todo := todo || i; end if;
  end loop;
  nf := cardinality(todo);

  -- 내가 갈 수 있는 팀: 지금까지 뽑은 인원이 (가장 적은 팀 + 3)명 미만인 팀
  m := least(done[1], done[2], done[3], done[4]);
  for k in 1..4 loop
    if done[k] < m + 3 then okb[k] := true; ok := ok || k; end if;
  end loop;

  -- 첫 계획: 나는 갈 수 있는 팀 중 아무 데나, 나머지는 무작위 순서로 인원 적은 팀부터 채움(적은 팀이 여럿이면 그중 아무 데나)
  cur[mi] := ok[1 + floor(random() * cardinality(ok))::int];
  sz := done;
  sz[cur[mi]] := sz[cur[mi]] + 1;
  for i in select x from unnest(todo) x where x <> mi order by random() loop
    m := least(sz[1], sz[2], sz[3], sz[4]);
    r := 1 + floor(random() * ((sz[1] = m)::int + (sz[2] = m)::int + (sz[3] = m)::int + (sz[4] = m)::int))::int;
    b := 0;
    loop
      b := b + 1;
      if sz[b] = m then r := r - 1; exit when r = 0; end if;
    end loop;
    cur[i] := b;
    sz[b] := sz[b] + 1;
  end loop;

  cnt := array_fill(0, array[cardinality(cw)]);
  for i in 1..n loop
    k := cur[i];
    cnt[b1[i] + k] := cnt[b1[i] + k] + 1;
    cnt[b2[i] + k] := cnt[b2[i] + k] + 1;
    cnt[b3[i] + k] := cnt[b3[i] + k] + 1;
    cnt[b4[i] + k] := cnt[b4[i] + k] + 1;
  end loop;
  for c in 1..cardinality(cw) loop
    cost := cost + cw[c] * (greatest(0, cnt[c] - chi[c]) + greatest(0, clo[c] - cnt[c]));
  end loop;
  cost := cost + done[cur[mi]] - least(done[1], done[2], done[3], done[4]);
  best := cost;
  myteam := cur[mi];

  -- 계획 다듬기: 안 뽑은 사람 둘(p, q)을 골라 팀을 맞바꾸거나(같은 팀이면 p 를 다른 팀으로 옮김),
  -- 벌점이 늘지 않으면 받아들인다. 초반에는 조금 늘어나는 것도 가끔 받아들여 막다른 곳을 빠져나온다.
  -- 벌점이 가장 낮았던 계획의 내 팀을 고른다.
  -- 빠르게 하려고 벌점 변화(d)는 칸 인원을 그대로 둔 채 계산하고, 받아들일 때만 칸 인원을 고친다(고쳤다 되돌리지 않음).
  --   칸 x 에서 한 명 빠질 때: 무게 × (x 인원 <= 최소면 +1, > 최대면 -1, 아니면 0)
  --   칸 y 에 한 명 들어갈 때: 무게 × (y 인원 >= 최대면 +1, < 최소면 -1, 아니면 0)
  --   맞바꿀 때 두 사람이 같은 그룹이면(예: 같은 부서) 그 그룹 인원은 그대로라 0. '전체' 그룹은 늘 같아서 b2~b4 만 본다.
  for step in 1..2000 loop
    p := todo[1 + floor(random() * nf)::int];
    q := todo[1 + floor(random() * nf)::int];
    a := cur[p];
    b := cur[q];
    if a = b then  -- p 를 a 팀에서 다른 팀 b 로 옮김
      b := 1 + floor(random() * 3)::int;
      if b >= a then b := b + 1; end if;
      continue when p = mi and not okb[b];
      q := 0;
      d := cw[b1[p] + a] * (case when cnt[b1[p] + a] <= clo[b1[p] + a] then 1 when cnt[b1[p] + a] > chi[b1[p] + a] then -1 else 0 end)
         + cw[b1[p] + b] * (case when cnt[b1[p] + b] >= chi[b1[p] + b] then 1 when cnt[b1[p] + b] < clo[b1[p] + b] then -1 else 0 end)
         + cw[b2[p] + a] * (case when cnt[b2[p] + a] <= clo[b2[p] + a] then 1 when cnt[b2[p] + a] > chi[b2[p] + a] then -1 else 0 end)
         + cw[b2[p] + b] * (case when cnt[b2[p] + b] >= chi[b2[p] + b] then 1 when cnt[b2[p] + b] < clo[b2[p] + b] then -1 else 0 end)
         + cw[b3[p] + a] * (case when cnt[b3[p] + a] <= clo[b3[p] + a] then 1 when cnt[b3[p] + a] > chi[b3[p] + a] then -1 else 0 end)
         + cw[b3[p] + b] * (case when cnt[b3[p] + b] >= chi[b3[p] + b] then 1 when cnt[b3[p] + b] < clo[b3[p] + b] then -1 else 0 end)
         + cw[b4[p] + a] * (case when cnt[b4[p] + a] <= clo[b4[p] + a] then 1 when cnt[b4[p] + a] > chi[b4[p] + a] then -1 else 0 end)
         + cw[b4[p] + b] * (case when cnt[b4[p] + b] >= chi[b4[p] + b] then 1 when cnt[b4[p] + b] < clo[b4[p] + b] then -1 else 0 end)
         + (case when p = mi then done[b] - done[a] else 0 end);
    else           -- p 는 a → b, q 는 b → a 로 맞바꿈
      continue when (p = mi and not okb[b]) or (q = mi and not okb[a]);
      d := (case when b2[p] = b2[q] then 0 else
              cw[b2[p] + a] * (case when cnt[b2[p] + a] <= clo[b2[p] + a] then 1 when cnt[b2[p] + a] > chi[b2[p] + a] then -1 else 0 end)
            + cw[b2[p] + b] * (case when cnt[b2[p] + b] >= chi[b2[p] + b] then 1 when cnt[b2[p] + b] < clo[b2[p] + b] then -1 else 0 end)
            + cw[b2[q] + b] * (case when cnt[b2[q] + b] <= clo[b2[q] + b] then 1 when cnt[b2[q] + b] > chi[b2[q] + b] then -1 else 0 end)
            + cw[b2[q] + a] * (case when cnt[b2[q] + a] >= chi[b2[q] + a] then 1 when cnt[b2[q] + a] < clo[b2[q] + a] then -1 else 0 end) end)
         + (case when b3[p] = b3[q] then 0 else
              cw[b3[p] + a] * (case when cnt[b3[p] + a] <= clo[b3[p] + a] then 1 when cnt[b3[p] + a] > chi[b3[p] + a] then -1 else 0 end)
            + cw[b3[p] + b] * (case when cnt[b3[p] + b] >= chi[b3[p] + b] then 1 when cnt[b3[p] + b] < clo[b3[p] + b] then -1 else 0 end)
            + cw[b3[q] + b] * (case when cnt[b3[q] + b] <= clo[b3[q] + b] then 1 when cnt[b3[q] + b] > chi[b3[q] + b] then -1 else 0 end)
            + cw[b3[q] + a] * (case when cnt[b3[q] + a] >= chi[b3[q] + a] then 1 when cnt[b3[q] + a] < clo[b3[q] + a] then -1 else 0 end) end)
         + (case when b4[p] = b4[q] then 0 else
              cw[b4[p] + a] * (case when cnt[b4[p] + a] <= clo[b4[p] + a] then 1 when cnt[b4[p] + a] > chi[b4[p] + a] then -1 else 0 end)
            + cw[b4[p] + b] * (case when cnt[b4[p] + b] >= chi[b4[p] + b] then 1 when cnt[b4[p] + b] < clo[b4[p] + b] then -1 else 0 end)
            + cw[b4[q] + b] * (case when cnt[b4[q] + b] <= clo[b4[q] + b] then 1 when cnt[b4[q] + b] > chi[b4[q] + b] then -1 else 0 end)
            + cw[b4[q] + a] * (case when cnt[b4[q] + a] >= chi[b4[q] + a] then 1 when cnt[b4[q] + a] < clo[b4[q] + a] then -1 else 0 end) end)
         + (case when p = mi then done[b] - done[a] when q = mi then done[a] - done[b] else 0 end);
    end if;

    if d <= 0 or (d < 100 and random() < exp(-d / greatest(0.3, 15 * (1 - step / 2000.0::float8)))) then
      if q = 0 then
        cnt[b1[p] + a] := cnt[b1[p] + a] - 1;  cnt[b1[p] + b] := cnt[b1[p] + b] + 1;
        cnt[b2[p] + a] := cnt[b2[p] + a] - 1;  cnt[b2[p] + b] := cnt[b2[p] + b] + 1;
        cnt[b3[p] + a] := cnt[b3[p] + a] - 1;  cnt[b3[p] + b] := cnt[b3[p] + b] + 1;
        cnt[b4[p] + a] := cnt[b4[p] + a] - 1;  cnt[b4[p] + b] := cnt[b4[p] + b] + 1;
      else
        if b2[p] <> b2[q] then
          cnt[b2[p] + a] := cnt[b2[p] + a] - 1;  cnt[b2[p] + b] := cnt[b2[p] + b] + 1;
          cnt[b2[q] + b] := cnt[b2[q] + b] - 1;  cnt[b2[q] + a] := cnt[b2[q] + a] + 1;
        end if;
        if b3[p] <> b3[q] then
          cnt[b3[p] + a] := cnt[b3[p] + a] - 1;  cnt[b3[p] + b] := cnt[b3[p] + b] + 1;
          cnt[b3[q] + b] := cnt[b3[q] + b] - 1;  cnt[b3[q] + a] := cnt[b3[q] + a] + 1;
        end if;
        if b4[p] <> b4[q] then
          cnt[b4[p] + a] := cnt[b4[p] + a] - 1;  cnt[b4[p] + b] := cnt[b4[p] + b] + 1;
          cnt[b4[q] + b] := cnt[b4[q] + b] - 1;  cnt[b4[q] + a] := cnt[b4[q] + a] + 1;
        end if;
        cur[q] := a;
      end if;
      cur[p] := b;
      cost := cost + d;
      if cost <= best then best := cost; myteam := cur[mi]; end if;
    end if;
  end loop;

  -- 계획을 세우는 사이 진행자가 이 사람을 지웠으면 팀을 넣지 않는다(이미 팀이 들어 있으면 그 팀을 돌려줌)
  update people set team = teams[myteam], picked_at = now()
  where id = mid and team is null;
  if not found then
    select * into me from people where id = mid;
    if not found then
      raise exception '명단에 없는 부서·이름이에요.';
    end if;
    if me.team is not null then
      return me.team;
    end if;
    raise exception '잠시 뒤 다시 눌러 주세요.';  -- 줄은 있고 팀도 비었는데 못 넣은 경우(사실상 없음)
  end if;
  return teams[myteam];
end $$;

-- 방 뽑기. 기준은 두 가지뿐: 남녀를 섞지 않고, 같은 성별 안에서 방 인원을 고르게(방끼리 차이 1명 이내).
-- 그 밖에는 전부 무작위다. 부서·직급·임원 여부·명단 순서 등 어떤 것도 보지 않는다. 한 번 뽑으면 끝(다시 부르면 같은 방을 돌려줌).
-- 다시 뽑게 하려면 진행자가 그 사람(또는 전원)의 방을 비운다(admin_assign·admin_clear).
-- 생각은 팀 뽑기(pick)와 같다: 누를 때마다 '같은 성별에서 아직 방이 없는 사람 전원(나 포함)을 그 성별의 방에 넣는 계획'을
-- 새로 세우고, 그 계획의 내 방을 준다. 이미 방이 있는 사람(뽑았거나 진행자가 넣은 사람)은 그대로 둔다.
-- 1) 방마다 마지막 인원(목표): 방 없는 사람을 '지금 인원이 가장 적은 방'부터 한 명씩 채웠을 때의 인원.
--    예: 남 20명 5실 → 4명씩, 여 9명 2실 → 5·4명. 진행자가 어떤 방에 이미 많이 넣어 두었으면 그 방은 그대로 두고
--    나머지 방끼리 고르게 채운다(그때는 차이가 1명을 넘을 수 있지만, 가능한 가장 고른 모양이다).
--    한 명 더 들어가는 방(예: 여 9명이면 5명 방)은 무작위로 정하되, 그렇게 나누는 경우의 수에 비례하게 고른다.
-- 2) 방 없는 사람 전원을 무작위로 섞어 그 목표 자리에 차례로 넣는다.
-- 이렇게 하면 계획 하나가 '목표 인원을 지키는 모든 나눔 가운데 하나를 똑같은 확률로 고른 것'이 되고, 한 명씩 차례로 뽑아도
-- (처음부터 한꺼번에 똑같은 확률로 나눈 것과 같아서) 같은 성별 안에서는 누구나 어느 방에든 같은 확률로 들어간다.
-- 뽑는 도중의 방 인원은 맞추지 않는다(예: 첫 두 사람이 같은 방일 수 있다). 마지막 인원은 계획이 맞춘다.
-- (가짜 29명 명단(남 20·여 9, 부서 6개)으로 한 명씩 무작위 순서로 다 뽑기를 여러 번 시험: 성별이 섞이거나 방 인원 차이가
--  1명을 넘은 적이 없고, 같은 방에 같은 부서가 모이는 정도·사람마다 방이 나온 횟수가 완전 무작위와 같았다. README '규칙' 참고.)
-- ⚠️ 명단에 있는데 안 누르는 사람이 있으면 그 자리만큼 방 인원이 어긋날 수 있다 → 진행자가 '방 자동 섞기 · 안 뽑은 사람만'으로 채운다.
-- 성별이 빈 사람은 뽑을 수 없고(진행자가 성별을 넣거나 직접 방을 넣음) 계획에서도 뺀다.
-- 진행자가 다른 성별의 방에 직접 넣은 사람도 계획에서 뺀다(그 사람은 그 방에 그대로 둠).
-- 여럿이 동시에 누르면 pick_room 끼리만 한 명씩 차례로 처리한다(잠금 번호 261112, 2 — 팀 뽑기의 261112, 1 과 달라 서로 기다리지 않음).
--   메뉴 고르기·팀 뽑기·진행자 저장·읽기는 이 차례를 기다리지 않는다. 기다리다 제한 시간을 넘기면 Postgres 오류(57014 등)를
--   코드 그대로 돌려준다. 참가자 화면이 잠시 뒤 다시 보내고, 같은 사람이 다시 보내도 처음 뽑은 방이 나온다.
create or replace function public.pick_room(p_dept text, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare
  me     people;
  mid    bigint;                       -- 내 id(차례가 온 뒤 다시 읽을 때)
  rooms  text[];                       -- 내 성별의 방 키
  nr     int;                          -- 방 수
  pid    bigint[];                     -- 계획에 드는 사람(같은 성별) id
  cur    int[];                        -- 사람별 방 번호 1~nr. 방이 있는 사람은 고정, 나머지는 계획
  cnt    int[];                        -- 방별 지금 인원(이미 방이 있는 사람)
  tgt    int[];                        -- 방별 목표 인원
  el     int[] := '{}';                -- 한 명 더 들어갈 수 있는 방(지금 인원이 lv 이하인 방)
  todo   int[] := '{}';                -- 아직 방이 없는 사람(나 포함)
  seats  int[] := '{}';                -- 남은 자리(방 번호를 자리 수만큼)
  n int; nf int; mi int; lv int; extra int; ne int; s int; mask int; pickm int; c int;
  i int; k int; myroom int;
  w float8; wsum float8 := 0;
begin
  -- 지나치게 긴 입력은 바로 거절(누구나 부를 수 있는 함수라, 큰 입력으로 차례를 오래 쥐어 다른 사람을 막지 못하게)
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  -- 차례를 기다리기 전에 먼저 확인: 명단에 없거나, 이미 방이 있거나, 성별이 없는 사람은 기다리지 않고 끝냄
  select * into me from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if me.room is not null then
    return me.room;
  end if;
  if me.gender is null then
    raise exception '명단에 성별이 없어 방을 뽑을 수 없어요. 진행자에게 말해 주세요.';
  end if;

  -- 차례 기다리기(pick_room 끼리만). 앞사람이 커밋한 뒤에 차례가 오므로, 아래에서 새로 읽으면 앞사람이 뽑은 방이 보인다.
  -- 기다리는 사이 바뀐 것(다른 기기에서 뽑음, 진행자가 방을 넣음·성별을 고침·지움 등)도 다시 읽어 반영한다.
  perform pg_advisory_xact_lock(261112, 2);
  mid := me.id;
  select * into me from people where id = mid;
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if me.room is not null then
    return me.room;
  end if;
  if me.gender is null then
    raise exception '명단에 성별이 없어 방을 뽑을 수 없어요. 진행자에게 말해 주세요.';
  end if;
  rooms := case me.gender when '남' then array['m1', 'm2', 'm3', 'm4', 'm5'] else array['f1', 'f2'] end;
  nr := cardinality(rooms);

  -- 같은 성별 사람(방이 없거나 이 성별의 방에 있는 사람)과 방을 한 문장으로 읽는다(부서·직급 등은 읽지 않는다)
  with g as (
    select id, coalesce(array_position(rooms, room), 0) as r
    from people
    where gender = me.gender and (room is null or room = any (rooms)))
  select array_agg(id order by id), array_agg(r order by id)
  into pid, cur from g;
  n  := coalesce(cardinality(pid), 0);
  mi := array_position(pid, mid);
  if mi is null then  -- 두 번 읽는 사이 진행자가 이 사람을 고친 경우(사실상 없음)
    raise exception '잠시 뒤 다시 눌러 주세요.';
  end if;

  cnt := array_fill(0, array[nr]);
  for i in 1..n loop
    if cur[i] > 0 then
      cnt[cur[i]] := cnt[cur[i]] + 1;
    else
      todo := todo || i;
    end if;
  end loop;
  nf := cardinality(todo);

  -- 1) 목표 인원. lv = '모든 방을 적어도 lv 명(이미 더 많으면 지금 인원)으로 채울 수 있는' 가장 큰 수.
  --    그러고 남는 extra 명은 지금 인원이 lv 이하인 방(el) 가운데 서로 다른 방에 한 명씩 더 들어간다(extra < el 의 방 수).
  lv := 0;
  loop
    s := 0;
    for k in 1..nr loop
      s := s + greatest(cnt[k], lv + 1);
    end loop;
    exit when s > n;
    lv := lv + 1;
  end loop;
  tgt := array_fill(0, array[nr]);
  extra := n;
  for k in 1..nr loop
    tgt[k] := greatest(cnt[k], lv);
    extra := extra - tgt[k];
    if cnt[k] <= lv then el := el || k; end if;
  end loop;
  --    한 명 더 들어갈 방 묶음 고르기: el 에서 extra 개를 고르는 모든 묶음을 훑어, 묶음마다 '그렇게 나누는 경우의 수'에
  --    비례하는 확률로 하나를 고른다(경우의 수 비 = 묶음에 든 방마다 1 / (lv + 1 - 지금 인원)). 방이 많아야 5개라 묶음은 32개 이하.
  --    이렇게 해야 이미 방이 있는 사람이 있을 때도 '목표를 지키는 모든 나눔이 같은 확률'이 된다.
  ne := cardinality(el);
  pickm := 0;
  for mask in 0..(1 << ne) - 1 loop
    c := 0;
    w := 1;
    for i in 1..ne loop
      if (mask >> (i - 1)) & 1 = 1 then
        c := c + 1;
        w := w / (lv + 1 - cnt[el[i]]);
      end if;
    end loop;
    if c = extra then
      wsum := wsum + w;
      if random() * wsum < w then pickm := mask; end if;  -- 하나씩 보며 무게에 비례해 바꿔 들기(끝나면 무게 비례로 하나가 남음)
    end if;
  end loop;
  for i in 1..ne loop
    if (pickm >> (i - 1)) & 1 = 1 then
      tgt[el[i]] := tgt[el[i]] + 1;
    end if;
  end loop;

  -- 2) 남은 자리(방 번호를 '목표 - 지금 인원' 개씩)를 늘어놓고, 방 없는 사람을 무작위로 섞어 차례로 앉힌다.
  for k in 1..nr loop
    for i in 1..tgt[k] - cnt[k] loop
      seats := seats || k;
    end loop;
  end loop;
  if cardinality(seats) <> nf then  -- 늘 같지만, 혹시 다르면 다시 누르게
    raise exception '잠시 뒤 다시 눌러 주세요.';
  end if;
  i := 0;
  for k in select x from unnest(todo) x order by random() loop
    i := i + 1;
    cur[k] := seats[i];
  end loop;
  myroom := cur[mi];

  -- 계획을 세우는 사이 진행자가 이 사람에게 방을 넣었거나, 지웠거나, 성별을 바꿨으면 그것을 따른다
  update people set room = rooms[myroom]
  where id = mid and room is null and gender = me.gender;
  if not found then
    select * into me from people where id = mid;
    if not found then
      raise exception '명단에 없는 부서·이름이에요.';
    end if;
    if me.room is not null then
      return me.room;
    end if;
    if me.gender is null then
      raise exception '명단에 성별이 없어 방을 뽑을 수 없어요. 진행자에게 말해 주세요.';
    end if;
    raise exception '잠시 뒤 다시 눌러 주세요.';  -- 그사이 성별이 바뀐 경우: 다시 누르면 바뀐 성별의 방에서 뽑음
  end if;
  return rooms[myroom];
end $$;

-- 일정표 글(진행자가 진행자 화면에서 적음). 명단에 있는 사람만 받을 수 있다: 명단에 없으면 null, 적어 둔 일정이 없으면 ''.
create or replace function public.schedule(p_dept text, p_name text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value from config where key = 'schedule'), '')
  from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name)
$$;

-- 우리 팀 사람들: 팀을 뽑은 사람에게만 같은 팀 사람들 [{dept, name, title}] (나 포함, 뽑은 차례). 팀이 없거나 명단에 없으면 null.
create or replace function public.team_members(p_dept text, p_name text) returns json
language sql stable security definer set search_path = public as $$
  select json_agg(json_build_object('dept', p.dept, 'name', p.name, 'title', p.title) order by p.picked_at, p.id)
  from people me
  join people p on p.team = me.team
  where me.dept = norm_dept(p_dept) and me.name = norm_name(p_name) and me.team is not null
$$;

-- 같은 방 사람들: 객실이 정해진 사람에게만 같은 방 사람들 [{dept, name, title}] (나 포함, 부서·이름 순). 방이 없거나 명단에 없으면 null.
create or replace function public.room_members(p_dept text, p_name text) returns json
language sql stable security definer set search_path = public as $$
  select json_agg(json_build_object('dept', p.dept, 'name', p.name, 'title', p.title) order by p.dept, p.name)
  from people me
  join people p on p.room = me.room
  where me.dept = norm_dept(p_dept) and me.name = norm_name(p_name) and me.room is not null
$$;

-- ── 진행자용 (관리자 비밀번호 필요) ───────────────────────
-- 전체 현황: [{id, dept, name, title, gender, is_exec, team, picked_at, menu, room, activity, lunch, team_excluded, team_fixed}, ...]
--   team_excluded = 팀 뽑기에서 빠진 사람(config 'team_exclude', pick 위 설명)
--   team_fixed    = 진행자가 팀을 직접 지정한 사람(config 'team_fixed', admin_set_team). 이때 team 에 그 팀이 들어 있다.
--   사람의 팀 방식: team_fixed → '○팀 직접 지정', team_excluded → '팀 뽑기 제외', 둘 다 false → '자동 뽑기'
create or replace function public.board(p_code text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  return (
    select coalesce(json_agg(json_build_object(
             'id', id, 'dept', dept, 'name', name, 'title', title, 'gender', gender,
             'is_exec', is_exec, 'team', team, 'picked_at', picked_at, 'menu', menu,
             'room', room, 'activity', activity, 'lunch', lunch, 'team_excluded', id = any (e.ex),
             'team_fixed', id = any (e.fx))
             order by picked_at nulls last, dept, name), '[]'::json)
    from people, (select coalesce(team_exclude_ids(), '{}') as ex, team_fixed_ids() as fx) e
  );
end $$;

-- 진행자 화면이 5초마다 받는 것: {people: board() 와 같은 목록, schedule: 일정표 글,
--   team_exclude_error: config 'team_exclude' 의 형식이 틀려 아무도 빼지 못하고 있으면 true,
--   team_fixed_error: config 'team_fixed' 의 형식이 틀려 아무도 직접 지정으로 보이지 않으면 true,
--   car_fixed_error: config 'car_fixed'(차량 고정)의 형식이 틀리거나 없는 차량 id 가 있어 고정을 아무도 적용하지 못하면 true,
--   car_drive_pool_error: config 'car_drive_pool'(운전 후보)의 형식이 틀려 후보 규칙·운전 룰렛을 쓰지 못하면 true}
create or replace function public.board_state(p_code text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  return json_build_object(
    'people', board(p_code),
    'schedule', coalesce((select value from config where key = 'schedule'), ''),
    'team_exclude_error', team_exclude_ids() is null,
    'team_fixed_error', team_fixed_map() is null,
    'car_fixed_error', car_fixed_map() is null,
    'car_drive_pool_error', car_pool_cfg() is null);
end $$;

-- 명단 추가: p_rows = [{"dept": "개발팀", "name": "홍길동", "title": "대리", "gender": "남"}, ...]
-- title·gender 는 없어도 됨. 이미 있는 (부서, 이름)은 건너뜀. 추가된 수를 돌려줌.
create or replace function public.admin_add(p_code text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform check_admin(p_code);
  insert into people (dept, name, title, gender)
  select distinct on (norm_dept(r->>'dept'), norm_name(r->>'name'))
         norm_dept(r->>'dept'), norm_name(r->>'name'),
         nullif(btrim(r->>'title'), ''),
         case when btrim(r->>'gender') ~* '^(남|남자|남성|m|male)$' then '남'
              when btrim(r->>'gender') ~* '^(여|여자|여성|f|female)$' then '여' end
  from jsonb_array_elements(p_rows) r
  where norm_dept(r->>'dept') <> '' and norm_name(r->>'name') <> ''
  on conflict (dept, name) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- 사람 정보 고치기: p_row = {"dept": "영상사업부", "name": "홍길동", "title": "대리", "gender": "남"}
-- 부서·이름은 비울 수 없고, 같은 부서에 같은 이름이 이미 있으면 막는다. 이미 뽑은 팀은 그대로 둔다.
-- "menu" 가 들어 있으면 조식 메뉴도 고친다("" 이면 안 고른 상태로 되돌려 그 사람이 다시 고르게 함). 없으면 그대로 둔다.
-- "menu" 는 ugeoji·hwangtae 또는 ""(비움)만 받는다(소고기 미역국 miyeok 은 2026-11-30 에 뺌). 그 밖의 값은 admin_assign 과 같은 문구로 거절한다.
create or replace function public.admin_update(p_code text, p_id bigint, p_row jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_dept text := norm_dept(p_row->>'dept');
  v_name text := norm_name(p_row->>'name');
begin
  perform check_admin(p_code);
  if p_row ? 'menu' and coalesce(p_row->>'menu', '') <> '' and p_row->>'menu' not in ('ugeoji', 'hwangtae') then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  if v_dept = '' or v_name = '' then
    raise exception '부서와 이름은 비울 수 없어요.';
  end if;
  if exists (select 1 from people where dept = v_dept and name = v_name and id <> p_id) then
    raise exception '%의 % 님이 이미 명단에 있어요.', v_dept, v_name;
  end if;
  update people
  set dept   = v_dept,
      name   = v_name,
      title  = nullif(btrim(p_row->>'title'), ''),
      gender = case when btrim(p_row->>'gender') ~* '^(남|남자|남성|m|male)$' then '남'
                    when btrim(p_row->>'gender') ~* '^(여|여자|여성|f|female)$' then '여' end,
      menu   = case when p_row ? 'menu' then nullif(p_row->>'menu', '') else menu end
  where id = p_id;
  if not found then
    raise exception '명단에서 그 사람을 찾을 수 없어요. 새로고침해 주세요.';
  end if;
end $$;

-- 사람 삭제. p_id 가 null 이면 명단 전체 삭제.
-- 지운 사람이 룰렛 후보로 차량에 타 있었으면 후보 구성이 바뀌므로 저장된 운전 룰렛 결과(config 'car_drive')도 지운다(차량 잠금 261112, 3 을 먼저 잡음).
create or replace function public.admin_remove(p_code text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  perform pg_advisory_xact_lock(261112, 3);
  delete from people where p_id is null or id = p_id;
  perform car_drive_sync();
end $$;

-- 팀만 다시 뽑을 수 있게 초기화(조식 메뉴는 그대로). p_id 가 null 이면 모든 사람의 팀.
-- 팀을 직접 지정한 사람(admin_set_team)의 팀은 지우지 않는다(풀려면 admin_set_team 으로 '자동 뽑기').
create or replace function public.admin_reset(p_code text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  update people set team = null, picked_at = null
  where (p_id is null or id = p_id) and id <> all (team_fixed_ids());
end $$;

-- 전체 다시 뽑기: 모든 사람의 팀과 조식 메뉴를 지워 처음부터 다시 하게 한다.
-- admin_reset 과 이름을 달리한 이유: 예전에 열어 둔 진행자 화면의 "전체 다시 뽑기(팀 초기화)"는 admin_reset 을 부르는데,
-- 그 단추가 묻지도 않고 조식까지 지우는 일이 없어야 한다.
-- 팀을 직접 지정한 사람의 팀은 남긴다(조식 메뉴는 그 사람도 지움). 운전 룰렛 결과(config 'car_drive')도 지운다.
-- 차량 규칙 설정(config 'car_fixed'·'car_drive_pool')과 사람들의 차량은 건드리지 않는다.
create or replace function public.admin_reset_all(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare fx bigint[] := team_fixed_ids();
begin
  perform check_admin(p_code);
  update people set team = case when id = any (fx) then team else null end,
                    picked_at = case when id = any (fx) then picked_at else null end,
                    menu = null
  where (team is not null and id <> all (fx)) or menu is not null;
  delete from config where key = 'car_drive';
end $$;

-- 사람마다 팀 방식 정하기: p_mode = 'auto'(자동 뽑기, 기본) | 'exclude'(팀 뽑기 제외) | 'fixed'(p_team 팀으로 직접 지정). p_team 은 'fixed' 일 때만 쓴다: red·blue·yellow·green.
--   'exclude': config 'team_exclude' 에 넣고(pick 위 설명과 같은 것) 이미 정해진 팀은 비운다. 'fixed': config 'team_fixed' 에 넣고 team 칸에 그 팀을 넣는다.
--   'auto': 두 설정에서 뺀다. 직접 지정이었으면 팀도 비워 다시 뽑게 하고, 제외였으면 팀이 이미 없고, 원래 자동이면(뽑은 팀이 있어도) 건드리지 않는다.
--   한 사람은 제외와 직접 지정 중 하나만(다른 쪽에서는 빠진다). 같은 값으로 다시 불러도 그대로다. 두 설정 중 하나의 형식이 틀려 있으면 덮어쓰지 않고 거절한다(SQL Editor 에서 고침).
--   팀 뽑기 차례(잠금 261112, 1)를 쓰므로 뽑기·팀 자동 섞기와 동시에 돌아도 엇갈리지 않는다.
create or replace function public.admin_set_team(p_code text, p_id bigint, p_mode text, p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare
  teams constant text[] := array['red', 'blue', 'yellow', 'green'];
  ex_old bigint[];
  fx_old jsonb;
  fx_new jsonb;
  was_fixed boolean;
begin
  perform check_admin(p_code);
  if p_id is null or p_mode is null or p_mode not in ('auto', 'exclude', 'fixed')
     or (p_mode = 'fixed' and not coalesce(p_team = any (teams), false)) then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  perform pg_advisory_xact_lock(261112, 1);
  perform 1 from people where id = p_id for update;
  if not found then
    raise exception '명단에서 그 사람을 찾을 수 없어요. 새로고침해 주세요.';
  end if;
  ex_old := team_exclude_ids();
  fx_old := team_fixed_map();
  if ex_old is null or fx_old is null then
    raise exception '팀 설정(team_exclude·team_fixed)의 형식이 틀려요. 먼저 SQL Editor 에서 고쳐 주세요.';
  end if;
  was_fixed := fx_old ? p_id::text;
  fx_new := (fx_old - p_id::text) || case when p_mode = 'fixed' then jsonb_build_object(p_id::text, p_team) else '{}'::jsonb end;

  if (p_id = any (ex_old)) is distinct from (p_mode = 'exclude') then
    insert into config (key, value)
    values ('team_exclude', '[' || array_to_string(array(
      select x from unnest(case when p_mode = 'exclude' then ex_old || p_id else array_remove(ex_old, p_id) end) x group by x order by x), ',') || ']')
    on conflict (key) do update set value = excluded.value;
  end if;
  if fx_new is distinct from fx_old then
    insert into config (key, value) values ('team_fixed', fx_new::text)
    on conflict (key) do update set value = excluded.value;
  end if;

  if p_mode = 'exclude' or (p_mode = 'auto' and was_fixed) then
    update people set team = null, picked_at = null where id = p_id and (team is not null or picked_at is not null);
  elsif p_mode = 'fixed' then
    update people set team = p_team,
                      picked_at = case when team = p_team then coalesce(picked_at, now()) else now() end
    where id = p_id;
  end if;
end $$;

-- 객실·자유시간·조식·점심을 사람마다 넣기: p_what = 'room' 또는 'activity' 또는 'menu'(ugeoji·hwangtae) 또는 'lunch'(plain·spicy). 진행자는 참가자 마감(choices_closed()) 뒤에도 쓸 수 있다. p_rows = [{"id": 3, "value": "m1"}, ...] ("" 이면 비움).
-- 목록에 없는 사람은 그대로 둔다. 바뀐 사람 수를 돌려준다.
create or replace function public.admin_assign(p_code text, p_what text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform check_admin(p_code);
  if p_what is null or p_what not in ('room', 'activity', 'menu', 'lunch') then
    raise exception '바꿀 수 없는 항목이에요.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) r
    where coalesce(r->>'id', '') !~ '^\d{1,18}$'
       or (coalesce(r->>'value', '') <> ''
           and not (r->>'value' = any (case when p_what = 'room'
                      then array['m1', 'm2', 'm3', 'm4', 'm5', 'f1', 'f2']
                      when p_what = 'menu' then array['ugeoji', 'hwangtae']
                      when p_what = 'lunch' then array['plain', 'spicy']
                      else array['ski', 'rest'] end)))) then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  if p_what = 'room' then
    update people p set room = nullif(r->>'value', '')
    from jsonb_array_elements(p_rows) r where p.id = (r->>'id')::bigint;
  elsif p_what = 'menu' then
    update people p set menu = nullif(r->>'value', '')
    from jsonb_array_elements(p_rows) r where p.id = (r->>'id')::bigint;
  elsif p_what = 'lunch' then
    update people p set lunch = nullif(r->>'value', '')
    from jsonb_array_elements(p_rows) r where p.id = (r->>'id')::bigint;
  else
    update people p set activity = nullif(r->>'value', '')
    from jsonb_array_elements(p_rows) r where p.id = (r->>'id')::bigint;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- 모든 사람의 객실('room')·자유시간('activity')·점심('lunch')·아침 메뉴('menu')를 비우거나, 팀 점수('score')를 모두 0으로 만든다.
-- 'menu' 는 아침 메뉴만 비운다(팀은 그대로 — 팀까지 지우는 admin_reset_all 과 다름). 한 문장이라 읽고 나서 비우는 사이에 고른 사람이 남는 일이 없다.
-- 'score' 는 점수 칸(맨 아래 '팀 점수')만 0으로 만들고, 사람 명단은 건드리지 않는다.
-- 'car_drive' 는 운전 룰렛 결과(config 'car_drive')만 지운다(차량 규칙 설정 'car_fixed'·'car_drive_pool' 과 사람들의 차량은 그대로).
create or replace function public.admin_clear(p_code text, p_what text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  if p_what = 'room' then
    update people set room = null where room is not null;
  elsif p_what = 'activity' then
    update people set activity = null where activity is not null;
  elsif p_what = 'lunch' then
    update people set lunch = null where lunch is not null;
  elsif p_what = 'menu' then
    update people set menu = null where menu is not null;
  elsif p_what = 'score' then
    update team_scores set score = 0, updated_at = now() where score <> 0;
  elsif p_what = 'car_drive' then
    delete from config where key = 'car_drive';
  else
    raise exception '바꿀 수 없는 항목이에요.';
  end if;
end $$;

-- 진행자 설정 저장. 'schedule'(일정표 글, 4000자까지 — 참가자 화면에도 보임)만 바꿀 수 있다(관리자 비밀번호 'admin_code' 는 여기서 못 바꾼다).
-- 고치기 전 일정표 글은 people_log 에 op = 'SCHEDULE' 로 남긴다(잘못 덮어써도 되찾을 수 있게). 글이 그대로면 아무것도 바꾸지 않는다.
create or replace function public.admin_set(p_code text, p_key text, p_value text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_new text := coalesce(p_value, '');
  v_old text;
begin
  perform check_admin(p_code);
  if p_key is distinct from 'schedule' then
    raise exception '바꿀 수 없는 설정이에요.';
  end if;
  if char_length(v_new) > 4000 then
    raise exception '일정표가 너무 길어요. 4000자까지 적을 수 있어요.';
  end if;
  -- 진행자 두 명이 동시에 저장해도 예전 글이 빠짐없이 남게, 일정표 줄을 잠그고 읽는다(처음 저장이면 빈 줄부터 만든다)
  insert into config (key, value) values ('schedule', '') on conflict (key) do nothing;
  select value into v_old from config where key = 'schedule' for update;
  if v_old is distinct from v_new then
    if v_old <> '' then
      insert into people_log (op, old) values ('SCHEDULE', jsonb_build_object('key', 'schedule', 'value', v_old));
    end if;
    insert into config (key, value) values ('schedule', v_new)
    on conflict (key) do update set value = excluded.value;
  end if;
end $$;

-- ── 실행 권한 ────────────────────────────────────────────
revoke all on function public.norm_dept(text), public.norm_name(text), public.check_admin(text), public.choices_closed(),
  public.team_exclude_ids(), public.team_fixed_map(), public.team_fixed_ids()
  from public, anon, authenticated;

revoke all on function
  public.departments(), public.login(text, text), public.choose_lunch(text, text, text), public.choose_menu(text, text, text), public.choose_activity(text, text, text), public.pick(text, text), public.pick_room(text, text), public.schedule(text, text), public.team_members(text, text), public.room_members(text, text),
  public.board(text), public.admin_add(text, jsonb), public.admin_update(text, bigint, jsonb),
  public.admin_remove(text, bigint), public.admin_reset(text, bigint), public.admin_reset_all(text), public.admin_set_team(text, bigint, text, text),
  public.board_state(text), public.admin_assign(text, text, jsonb), public.admin_clear(text, text), public.admin_set(text, text, text)
  from public;
grant execute on function
  public.departments(), public.login(text, text), public.choose_lunch(text, text, text), public.choose_menu(text, text, text), public.choose_activity(text, text, text), public.pick(text, text), public.pick_room(text, text), public.schedule(text, text), public.team_members(text, text), public.room_members(text, text),
  public.board(text), public.admin_add(text, jsonb), public.admin_update(text, bigint, jsonb),
  public.admin_remove(text, bigint), public.admin_reset(text, bigint), public.admin_reset_all(text), public.admin_set_team(text, bigint, text, text),
  public.board_state(text), public.admin_assign(text, text, jsonb), public.admin_clear(text, text), public.admin_set(text, text, text)
  to anon, authenticated;

-- ── 참가자 요청의 제한 시간 ───────────────────────────────
-- Supabase 는 참가자 화면(anon)의 요청이 3초를 넘으면 취소한다(오류 코드 57014). 뽑기는 한 명씩 차례로 처리하므로
-- 여럿이 한꺼번에 누르면 뒤에 선 사람은 앞사람들을 기다린 시간까지 이 안에 들어야 한다. 서버가 느릴 때를 대비해 8초로 늘린다.
-- (참가자 화면은 요청 하나를 20초까지 기다리므로 그보다 짧게 잡는다. 시간 초과(57014)면 화면이 잠시 뒤 다시 보낸다.)
-- 이 앱에서 anon 은 위에서 허락한 함수만 부르고, 모두 금방 끝나는 함수라 늘려도 오래 붙잡히는 요청은 없다.
-- 권한이 없어 못 바꾸면 경고만 남기고 나머지는 그대로 설치된다. 확인: select rolconfig from pg_roles where rolname = 'anon';
do $$
begin
  alter role anon set statement_timeout = '8s';
exception when others then
  raise warning 'anon 의 제한 시간을 바꾸지 못했어요(Supabase 기본 3초 그대로): %', sqlerrm;
end $$;
notify pgrst, 'reload config';  -- Supabase API(PostgREST)가 바뀐 제한 시간을 바로 읽게 함

-- ══ 탑승 차량 뽑기 ═══════════════════════════════════════
-- 이 묶음은 위의 다른 기능과 따로 떨어져 있다(위 함수·권한 줄은 건드리지 않음). 여러 번 Run 해도 안전하다:
-- 칸은 없을 때만 더하고, 차량 목록(config 'cars')은 처음 한 번만 넣으므로 진행자가 고친 목록과 뽑은 결과는 그대로 남는다.
--   pick_car() / car_state() / car_drive_spin()                     ← 참가자용 (누구나)
--   board_cars() / admin_set_car() / admin_clear_cars() / admin_set_cars()  ← 진행자용 (관리자 비밀번호 필요)
-- 규칙: 성별·나이·직급·부서를 전혀 보지 않는 완전 무작위. 남은 빈자리 하나하나가 같은 확률이다
--   (= 차량마다 남은 자리 수에 비례해서 고름). 한 번 뽑으면 끝.
-- 정원: 차량마다 seats 를 적으면 그 숫자, 비워 두면 "자동(반씩)". 자동 차량의 정원은 뽑을 때마다 그때의 명단으로 다시 센다:
--   N = 명단 인원 - (명단에 실제로 있는) 운전자 수, F = seats 를 적은 차량들의 seats 합, A = 자동 차량 수
--   자동 차량 하나의 정원 = ceil(max(N - F, 0) / A)
--   두 대 모두 자동이면 정원이 ceil(N/2) 씩이라, 모두 뽑으면 두 차량의 차이는 1명 이내이고(N 이 홀수면 남는 빈자리 하나가
--   무작위 차량에 생김), 빈자리마다 같은 확률로 고르므로 누구나 뽑는 차례와 상관없이 각 차량에 1/2 확률이다.
--   명단에서 사람이 지워져 정원보다 많이 탄 차량은 더 뽑히지 않을 뿐 오류를 내지 않는다.
-- 운전자: 차량마다 driver(명단의 사람 id)를 고를 수 있다. 운전자는 정원에 들지 않고, 뽑지 않아도 그 차량에 탄다
--   (people.car 는 비워 두고 config 로만 정한다. 그래서 탄 인원·정원 계산·차량 모두 비우기가 손님만 다룬다).
--   운전자가 pick_car 를 부르면 뽑지 않고 운전하는 차량 id 를 돌려준다. 운전자가 명단에서 지워지면 그 차량은 운전자 없음으로 보인다.
-- 여럿이 동시에 누를 때: pick_car 와 진행자의 차량 넣기·비우기·목록 저장은 한 명씩 차례로 처리한다
--   (잠금 번호 261112, 3 — 팀 뽑기(1)·방 뽑기(2)와 달라 서로 기다리지 않음). 정원 계산도 차례 안에서 하므로 어느 차량도 정원을 넘지 않는다.
-- 차량 변경도 위 people_log 트리거가 그대로 남긴다(op = 'UPDATE', 바뀌기 전 줄 전체). 차량 목록을 고치면 고치기 전 목록을 op = 'CARS' 로 남긴다.

-- 사람마다 탄 차량(config 'cars' 의 id, 없으면 null)과 배정된 시각(같은 차량 안의 순서용). 운전자는 여기에 넣지 않는다.
alter table public.people
  add column if not exists car    text check (car ~ '^[a-z0-9_-]{1,20}$'),
  add column if not exists car_at timestamptz;

-- 차량 목록: [{"id": 영문 소문자·숫자·_·- 1~20자, "name": 보이는 이름 1~30자, "label": 함께 보이는 문구 0~30자(예: '○○님 차량'),
--              "seats": 정원(운전자 뺀 손님 자리 수, 1~99, 없으면 자동), "driver": 운전자(명단의 사람 id, 없으면 운전자 미지정)}, ...] (이 순서대로 보임)
-- 처음 한 번만 넣는다(on conflict do nothing). 다시 Run 해도 진행자가 관리자 페이지에서 고친 목록은 그대로 남는다.
-- 처음 값은 차량 두 대, 정원 자동(반씩), 운전자·문구 없음. 운전자와 문구('○○님 차량')는 배포 뒤 관리자 페이지에서 고른다
-- (저장소에 실제 이름을 남기지 않으려고 여기에는 적지 않음).
insert into public.config (key, value) values
  ('cars', '[{"id": "car1", "name": "1호차", "label": ""}, {"id": "car2", "name": "2호차", "label": ""}]')
on conflict (key) do nothing;

-- 차량 목록 검사. 맞으면 null, 틀리면 무엇이 틀렸는지 한국어 문구를 돌려준다(admin_set_cars 와 car_list 가 같이 씀).
-- 운전자가 명단에 있는지는 여기서 보지 않는다(운전자가 명단에서 지워져도 뽑기는 그대로 되게). 저장할 때 admin_set_cars 가 본다.
create or replace function public.car_check(j jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare
  e       jsonb;
  ids     text[] := '{}';
  names   text[] := '{}';
  drvs    text[] := '{}';   -- 운전자 id (겹침 검사용)
  dnames  text[] := '{}';   -- 그 운전자의 차량 이름
  v_id    text;
  v_name  text;
  v_seats text;
  v_drv   text;
  k       int;
begin
  if j is null or jsonb_typeof(j) <> 'array' then
    return '차량 목록은 [ … ] 모양의 목록이어야 해요.';
  end if;
  if jsonb_array_length(j) < 1 or jsonb_array_length(j) > 20 then
    return '차량은 1대에서 20대까지 둘 수 있어요.';
  end if;
  for e in select x from jsonb_array_elements(j) x loop
    if jsonb_typeof(e) <> 'object' then
      return '차량 하나하나는 {"id", "name"} 모양이어야 해요.';
    end if;
    v_id := e->>'id';
    if jsonb_typeof(e->'id') is distinct from 'string' or v_id !~ '^[a-z0-9_-]{1,20}$' then
      return format('차량 id "%s" 가 올바르지 않아요. 영문 소문자·숫자·_·- 로 1~20자예요.', left(coalesce(v_id, ''), 30));
    end if;
    if v_id = any (ids) then
      return format('차량 id "%s" 가 두 번 있어요.', v_id);
    end if;
    v_name := btrim(e->>'name');
    if jsonb_typeof(e->'name') is distinct from 'string' or char_length(v_name) not between 1 and 30 then
      return format('차량 "%s" 의 이름은 1~30자여야 해요.', v_id);
    end if;
    if v_name = any (names) then
      return format('차량 이름 "%s" 가 두 번 있어요.', v_name);
    end if;
    -- 문구: 없거나 null 이면 빈 문구. 있으면 글자로 30자까지(앞뒤 공백은 빼고 셈)
    if coalesce(jsonb_typeof(e->'label'), 'null') not in ('null', 'string') then
      return format('"%s" 의 문구는 글자로 적어 주세요.', v_name);
    end if;
    if jsonb_typeof(e->'label') = 'string' and char_length(btrim(e->>'label')) > 30 then
      return format('"%s" 의 문구는 30자까지 적을 수 있어요.', v_name);
    end if;
    -- 정원: 없거나 null 이면 자동. 있으면 1~99 정수(숫자로 바꾸기 전에 모양부터 봐서 글자·소수·아주 큰 수를 거름)
    if coalesce(jsonb_typeof(e->'seats'), 'null') <> 'null' then
      v_seats := e->>'seats';
      if jsonb_typeof(e->'seats') <> 'number' or v_seats !~ '^[0-9]{1,2}$' or v_seats::int < 1 then
        return format('"%s" 의 정원은 비워 두거나(자동) 1~99 사이의 정수여야 해요.', v_name);
      end if;
    end if;
    -- 운전자: 없거나 null 이면 미지정. 있으면 명단의 사람 번호(양의 정수), 한 사람은 한 차량만
    if coalesce(jsonb_typeof(e->'driver'), 'null') <> 'null' then
      v_drv := e->>'driver';
      if jsonb_typeof(e->'driver') <> 'number' or v_drv !~ '^[1-9][0-9]{0,17}$' then
        return format('"%s" 의 운전자 값이 올바르지 않아요(명단의 사람 번호여야 해요).', v_name);
      end if;
      k := array_position(drvs, v_drv);
      if k is not null then
        return format('한 사람이 "%s"·"%s" 두 차량의 운전자예요. 한 차량에만 골라 주세요.', dnames[k], v_name);
      end if;
      drvs := drvs || v_drv;
      dnames := dnames || v_name;
    end if;
    ids := ids || v_id;
    names := names || v_name;
  end loop;
  return null;
end $$;

-- 예전 모양(운전자·문구 칸이 없던 것)의 car_list 가 있으면 한 번만 지운다(돌려주는 칸이 바뀌어 create or replace 로는 못 바꿈)
do $$
begin
  if to_regprocedure('public.car_list()') is not null
     and not exists (select 1 from pg_proc where oid = to_regprocedure('public.car_list()') and 'driver' = any (proargnames)) then
    drop function public.car_list();
  end if;
end $$;

-- 지금 차량 목록을 적힌 그대로 표로(config 순서). seats 가 null 이면 자동, driver 가 null 이면 운전자 미지정.
-- 목록이 깨져 있으면(SQL Editor 에서 잘못 고친 경우) 알아볼 수 있는 오류를 낸다.
create or replace function public.car_list()
returns table (ord int, id text, name text, label text, seats int, driver bigint)
language plpgsql stable set search_path = public as $$
declare
  v   text;
  j   jsonb;
  msg text;
begin
  select c.value into v from config c where c.key = 'cars';
  if v is null then
    raise exception '차량 목록이 아직 없어요(config 의 cars). 진행자에게 말해 주세요.';
  end if;
  begin
    j := v::jsonb;
  exception when others then
    j := null;
  end;
  if j is null then
    raise exception '차량 목록이 잘못 저장돼 있어요(config 의 cars 가 JSON 이 아니에요). 진행자에게 말해 주세요.';
  end if;
  msg := car_check(j);
  if msg is not null then
    raise exception '차량 목록이 잘못 저장돼 있어요(config 의 cars: %). 진행자에게 말해 주세요.', msg;
  end if;
  return query
    select t.o::int, t.e->>'id', btrim(t.e->>'name'), coalesce(btrim(t.e->>'label'), ''),
           (t.e->>'seats')::int, (t.e->>'driver')::bigint
    from jsonb_array_elements(j) with ordinality as t(e, o)
    order by t.o;
end $$;

-- 정원 계산(한곳): 주어진 차량 목록(p_cars, car_check 를 통과한 모양)과 지금 명단으로 차량마다 정원을 계산한다.
--   driver_ok = 운전자가 명단에 실제로 있음.
--   N = 명단 인원 - 명단에 있는 운전자 수, F = 적은 seats 합, A = 자동 차량 수 → 자동 정원 = ceil(max(N - F, 0) / A)
--   뽑기·옮기기(car_caps())와 차량 목록 저장 전 검사(admin_set_cars)가 모두 이 계산을 쓴다.
create or replace function public.car_caps_of(p_cars jsonb)
returns table (ord int, id text, name text, label text, seats int, auto boolean, driver bigint, driver_ok boolean)
language sql stable set search_path = public as $$
  with l as materialized (
    select t.o::int as ord, t.e->>'id' as id, btrim(t.e->>'name') as name, coalesce(btrim(t.e->>'label'), '') as label,
           (t.e->>'seats')::int as seats, (t.e->>'driver')::bigint as driver
    from jsonb_array_elements(p_cars) with ordinality as t(e, o)),
  d as (select l.ord as o, (l.driver is not null and exists (select 1 from people p where p.id = l.driver)) as ok from l),
  k as (select ((select count(*) from people) - (select count(*) from d where d.ok))::int as n,
               coalesce((select sum(l.seats) from l where l.seats is not null), 0)::int as f,
               (select count(*) from l where l.seats is null)::int as a)
  select l.ord, l.id, l.name, l.label,
         coalesce(l.seats, ceil(greatest(k.n - k.f, 0)::numeric / greatest(k.a, 1))::int),
         l.seats is null, l.driver, d.ok
  from l join d on d.o = l.ord cross join k
  order by l.ord
$$;

-- 저장된 차량 목록(config 'cars', car_list() 로 검사) + 지금 정원. 계산은 car_caps_of 한곳에서
create or replace function public.car_caps()
returns table (ord int, id text, name text, label text, seats int, auto boolean, driver bigint, driver_ok boolean)
language plpgsql stable set search_path = public as $$
begin
  return query
    select c.* from car_caps_of((
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'label', l.label, 'seats', l.seats, 'driver', l.driver) order by l.ord), '[]'::jsonb)
      from car_list() l)) c
    order by c.ord;
end $$;

-- ── 차량 규칙 설정(고정·운전 후보) ───────────────────────────
-- 운영 DB 의 config 로만 정한다(이 파일에는 넣지 않음 — 실제 이름·번호가 저장소에 남지 않게). 없으면 규칙 없음 = 예전과 똑같이 동작한다.
--   'car_fixed'      = {"사람 id": "차량 id", ...} JSON. 적힌 사람은 항상 그 차량에 간다(참가자 뽑기 pick_car·자동 섞기 admin_shuffle('car') 의
--                      'fill'·'all' 모두). 아직 안 뽑았어도 그 차량의 자리 하나를 남겨 둬서 다른 사람이 그 자리를 먹지 못한다(남은 자리 계산에 반영).
--                      그 차량이 이미 꽉 찼으면(정원 초과 등) 오류 없이 일반 규칙(남은 자리 비례 무작위)으로 뽑는다. 진행자 admin_set_car 는 막지 않는다.
--   'car_drive_pool' = {"people": [사람 id, ...], "car": "차량 id", "min": 1} JSON. people = 운전 후보, car = 후보가 최소 min 명 타야 하는 차량,
--                      min 은 1 이상 후보 수 이하(없으면 1). 이미 정해진 사람 기준으로 센다(후보가 이미 car 에 있으면 더 강제하지 않음).
--                      안 정해진 후보의 수가 부족해지는 순간(마지막 안 뽑은 후보)에 그 후보를 car 로 보낸다. 후보가 아닌 사람은 그 차량의 남은 자리가 후보 몫뿐일 때
--                      들어가지 못하므로 후보가 못 들어가는 일이 없다. 그 밖에는 간섭하지 않아(후보끼리 몰리게 만들지 않음) 나머지는 일반 규칙이다.
--                      car 가 꽉 차 있는 등 보장할 수 없으면 오류 없이 일반 규칙으로 뽑는다. 운전자가 정해진 사람·고정된 사람은 후보 계산에서 따로 본다.
--   형식이 틀리면(JSON 이 아님, 없는 차량 id 등) 그 설정은 규칙을 아무것도 적용하지 않고, board_state() 의 car_fixed_error / car_drive_pool_error 가 true 가 된다.
--   명단에 없는 사람 id 는 무시한다. '탑승 차량 초기화'(admin_clear_cars)·전체 초기화(admin_reset_all)는 이 설정을 지우지 않는다(설정이라서).
create or replace function public.car_cfg_ids() returns text[]
language plpgsql stable set search_path = public as $$
begin
  return nullif(array(select e->>'id' from jsonb_array_elements((select value from config where key = 'cars')::jsonb) e), '{}');
exception when others then
  return null;  -- 차량 목록이 깨져 있으면 없는 차량인지 따지지 않음(차량 함수가 어차피 오류를 냄)
end $$;

-- car_fixed 읽기: 없거나 비면 {}, 형식이 틀리면 null(쓰는 쪽은 {} 로 봄)
create or replace function public.car_fixed_map() returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v   text;
  j   jsonb;
  ids text[] := car_cfg_ids();
  e   record;
begin
  select value into v from config where key = 'car_fixed';
  if v is null or btrim(v) = '' then
    return '{}'::jsonb;
  end if;
  begin
    j := v::jsonb;
  exception when others then
    return null;
  end;
  if jsonb_typeof(j) <> 'object' then
    return null;
  end if;
  for e in select t.key, t.value from jsonb_each(j) t loop
    if e.key !~ '^[1-9][0-9]{0,17}$' or jsonb_typeof(e.value) <> 'string'
       or (e.value #>> '{}') !~ '^[a-z0-9_-]{1,20}$'
       or (ids is not null and (e.value #>> '{}') <> all (ids)) then
      return null;
    end if;
  end loop;
  return j;
end $$;

-- car_drive_pool 읽기: 없거나 비거나 {} 이면 {}, 형식이 틀리면 null(쓰는 쪽은 {} 로 봄). 맞으면 {"people": [...], "car": "...", "min": n}(min 은 채워서)
create or replace function public.car_pool_cfg() returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v    text;
  j    jsonb;
  ids  text[] := car_cfg_ids();
  k    text;
  e    jsonb;
  n    int;
  m    int := 1;
begin
  select value into v from config where key = 'car_drive_pool';
  if v is null or btrim(v) = '' then
    return '{}'::jsonb;
  end if;
  begin
    j := v::jsonb;
  exception when others then
    return null;
  end;
  if j = '{}'::jsonb then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(j) <> 'object' or jsonb_typeof(j->'people') is distinct from 'array'
     or jsonb_typeof(j->'car') is distinct from 'string' then
    return null;
  end if;
  for k in select jsonb_object_keys(j) loop
    if k not in ('people', 'car', 'min') then
      return null;
    end if;
  end loop;
  n := jsonb_array_length(j->'people');
  if n < 1 or n > 200 or (j->>'car') !~ '^[a-z0-9_-]{1,20}$' or (ids is not null and (j->>'car') <> all (ids)) then
    return null;
  end if;
  for e in select x from jsonb_array_elements(j->'people') x loop
    if jsonb_typeof(e) <> 'number' or e::text !~ '^[1-9][0-9]{0,17}$' then
      return null;
    end if;
  end loop;
  if (select count(distinct x::text) from jsonb_array_elements(j->'people') x) <> n then
    return null;
  end if;
  if j ? 'min' then
    if jsonb_typeof(j->'min') <> 'number' or (j->>'min') !~ '^[1-9][0-9]?$' or (j->>'min')::int > n then
      return null;
    end if;
    m := (j->>'min')::int;
  end if;
  return jsonb_build_object('people', j->'people', 'car', j->'car', 'min', m);
end $$;

-- 지금 운전 후보 가운데 pool.car 에 탄 사람의 id(작은 순). 규칙이 없거나 틀리면 null. 룰렛의 후보 = 이 사람들.
create or replace function public.car_pool_ids() returns bigint[]
language sql stable set search_path = public as $$
  select case when s.pl ? 'car' then
           coalesce((select array_agg(p.id order by p.id) from people p
                     where p.car = s.pl->>'car'
                       and p.id in (select x::bigint from jsonb_array_elements_text(s.pl->'people') x)), '{}')
         end
  from (select coalesce(car_pool_cfg(), '{}'::jsonb) as pl) s
$$;

-- 운전 룰렛 잠금용 셈: {차량을 가진 후보 수, 셈에 든 후보 수}. 셈에 드는 후보 = config 'car_drive_pool' 의 people 가운데 명단에 있고 차량 목록의 운전자가 아닌 사람.
-- '차량을 가졌다' = people.car 가 null 이 아님(어느 차량이든. 룰렛 차량 pool.car 만이 아님). 규칙이 없거나 틀리면 null. 차량 목록을 못 읽으면 운전자는 없는 것으로 본다.
create or replace function public.car_pool_progress() returns int[]
language plpgsql stable set search_path = public as $$
declare
  pl  jsonb := coalesce(car_pool_cfg(), '{}'::jsonb);
  drv bigint[] := '{}';
begin
  if not (pl ? 'car') then
    return null;
  end if;
  begin
    select coalesce(array_agg(c.driver) filter (where c.driver is not null), '{}') into drv from car_list() c;
  exception when others then
    drv := '{}';
  end;
  return (select array[count(*) filter (where p.car is not null)::int, count(*)::int]
          from people p
          where p.id in (select x::bigint from jsonb_array_elements_text(pl->'people') x) and p.id <> all (drv));
end $$;

-- ── 운전 룰렛(운전 후보 중 pool.car 에 탄 사람들끼리 갈 때·올 때 운전자를 뽑음) ──────
-- 룰렛이 열리는 때: 2026-12-17(목) 07:00 한국 시간부터. 이 시각은 이 함수에만 적는다(바꿀 때 이 파일을 다시 Run).
create or replace function public.car_drive_open_at() returns timestamptz
language sql stable as $$
  select timestamptz '2026-12-17 07:00:00+09'
$$;

-- 저장된 결과 읽기: config 'car_drive' = {"pool": [저장할 때의 후보 id(작은 순)], "go": id 또는 null, "back": id 또는 null}.
-- 지금 후보 구성(car_pool_ids)이 저장 때와 다르면 저장된 결과는 없는 것으로 본다: {"go": null, "back": null}(방어용 — 실제로는 아래 car_drive_sync 가 바뀌는 순간 지운다).
-- 설정이 없거나 틀려 후보를 알 수 없으면 null.
create or replace function public.car_drive_saved() returns jsonb
language plpgsql stable set search_path = public as $$
declare
  pool  bigint[] := car_pool_ids();
  v     text;
  j     jsonb;
  g     bigint;
  b     bigint;
begin
  if pool is null then
    return null;
  end if;
  select value into v from config where key = 'car_drive';
  if v is not null then
    begin
      j := v::jsonb;
    exception when others then
      j := null;
    end;
  end if;
  if j is not null and jsonb_typeof(j) = 'object' and j->'pool' is not distinct from to_jsonb(pool) then
    if jsonb_typeof(j->'go') = 'number' and (j->>'go') ~ '^[1-9][0-9]{0,17}$' and (j->>'go')::bigint = any (pool) then
      g := (j->>'go')::bigint;
    end if;
    if jsonb_typeof(j->'back') = 'number' and (j->>'back') ~ '^[1-9][0-9]{0,17}$' and (j->>'back')::bigint = any (pool)
       and (cardinality(pool) = 1 or (j->>'back')::bigint is distinct from g) then
      b := (j->>'back')::bigint;
    end if;
  end if;
  return jsonb_build_object('go', g, 'back', b);
end $$;

-- 차량 배정이 바뀔 수 있는 함수가 바꾼 직후 부른다(차량 잠금 261112, 3 을 쥔 채로): 저장된 룰렛 결과(config 'car_drive')의 후보 구성이
-- 지금 후보 구성(car_pool_ids)과 다르면(또는 읽을 수 없거나 지금 후보를 알 수 없으면) 그 결과를 지운다. 같으면 그대로 둔다.
-- 한 번 지워지면 구성이 다시 같아져도 옛 결과가 되살아나지 않는다. 안쪽 함수라 아무도 직접 못 부른다.
create or replace function public.car_drive_sync() returns void
language plpgsql set search_path = public as $$
declare
  pool bigint[] := car_pool_ids();
  v    text;
  j    jsonb;
begin
  select value into v from config where key = 'car_drive';
  if v is null then
    return;
  end if;
  begin
    j := v::jsonb;
  exception when others then
    j := null;
  end;
  if pool is null or j is null or jsonb_typeof(j) <> 'object' or j->'pool' is distinct from to_jsonb(pool) then
    delete from config where key = 'car_drive';
  end if;
end $$;

-- 화면용 룰렛 정보(참가자 car_state 의 'drive'·진행자 board_cars 의 'drive'): 설정이 없거나 틀리면 null. 아니면
-- {"car": 룰렛 차량 id, "candidate": 내가 룰렛 후보인지(p_me 가 null 이면 false), "people": [{id, dept, name}] (후보 = pool.car 에 탄 운전 후보, 부서·이름 순),
--  "open_at": 열리는 시각(timestamptz), "opened": 지금 열렸는지,
--  "picked": 차량을 가진 후보 수(int), "total": 셈에 든 후보 전체 수(int) — 후보 전원이 어느 차량이든 차량을 가져야 돌릴 수 있다(car_pool_progress 설명),
--  "go": {id, dept, name} 또는 null(갈 때 운전자), "back": 같은 모양(올 때 운전자),
--  "step": 'none'(후보 없음) | 'closed'(아직 안 열림) | 'wait'(열렸지만 후보 전원이 아직 차량을 안 뽑음) | 'go'(갈 때 운전자를 정할 차례) | 'back'(올 때 차례) | 'done'(둘 다 정해짐)}
-- step 순서: none > closed(시각이 먼저) > wait > go·back·done. 저장된 결과(go 나 back 이 있음)가 있으면 wait 로 되돌리지 않고 그 결과대로 go·back·done 을 보인다.
create or replace function public.car_drive_info(p_me bigint) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  pool   bigint[] := car_pool_ids();
  sv     jsonb;
  g      bigint;
  b      bigint;
  pr     int[] := car_pool_progress();
  opened boolean := now() >= car_drive_open_at();
begin
  if pool is null then
    return null;
  end if;
  sv := car_drive_saved();
  g := (sv->>'go')::bigint;
  b := (sv->>'back')::bigint;
  return jsonb_build_object(
    'car', car_pool_cfg()->>'car',
    'candidate', coalesce(p_me = any (pool), false),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'dept', p.dept, 'name', p.name) order by p.dept, p.name), '[]'::jsonb)
               from people p where p.id = any (pool)),
    'open_at', car_drive_open_at(),
    'opened', opened,
    'picked', pr[1],
    'total', pr[2],
    'go', (select jsonb_build_object('id', p.id, 'dept', p.dept, 'name', p.name) from people p where p.id = g),
    'back', (select jsonb_build_object('id', p.id, 'dept', p.dept, 'name', p.name) from people p where p.id = b),
    'step', case when cardinality(pool) = 0 then 'none' when not opened then 'closed'
                 when g is null and b is null and pr[1] < pr[2] then 'wait'
                 when g is null then 'go' when b is null then 'back' else 'done' end);
end $$;

-- 차량 고르기(한곳): p_who(뽑는 사람의 id) 가 탈 차량 하나를 고른다. 고르기만 하고 저장하지 않는다. 차례(잠금 261112, 3)를 쥔 쪽만 부른다:
--   참가자 뽑기 pick_car 와 진행자의 자동 섞기 admin_shuffle('car') 가 이것 하나를 같이 써서 규칙이 어긋나지 않는다.
-- 규칙(위 '차량 규칙 설정'): 1) 고정된 사람(car_fixed)은 그 차량(자리가 있을 때). 2) 그 밖에는 빈자리가 남은 차량들 가운데 남은 자리 수에 비례해
--   무작위(빈자리 하나하나가 같은 확률). 이때 아직 안 뽑은 고정자 몫의 자리는 빼고 센다. 3) 운전 후보(car_drive_pool)가 이미 pool.car 에 min 명 미만이고
--   안 정해진 후보가 모자라는 순간이면 그 후보는 pool.car 로(자리가 있을 때). 후보가 아닌 사람은 그 차량의 남은 자리가 후보 몫(더 와야 할 후보 수)뿐이면 거기에 못 들어간다(넉넉하면 평소와 같은 비율).
-- 빈자리가 하나도 없으면 null. 규칙이 없으면 예전 car_draw() 와 똑같다(p_who 를 안 줘도 됨).
drop function if exists public.car_draw();
create or replace function public.car_draw(p_who bigint default null) returns text
language plpgsql volatile set search_path = public as $$
declare
  ids    text[];        -- 차량 id (config 순서)
  raws   int[];         -- 차량별 남은 자리(정원 - 탄 인원, 0 아래로는 안 내려감. 사람이 지워져 정원보다 많이 탄 차량은 0)
  frees  int[];         -- 차량별 남은 자리 - 아직 안 뽑은 고정자 몫
  drv    bigint[];      -- 운전자 id
  fx     jsonb := coalesce(car_fixed_map(), '{}'::jsonb);
  pl     jsonb := coalesce(car_pool_cfg(), '{}'::jsonb);
  fc     text;          -- 내가 고정된 차량
  s      text;          -- 운전 후보가 최소 몇 명 타야 하는 차량
  ks     int;
  cands  bigint[];
  cin    int;           -- 후보 중 이미 s 에 있거나(고정 포함) 갈 사람
  rem    int;           -- 아직 안 정해진(고정 아닌) 후보 수
  need   int := 0;      -- s 에 더 보내야 할 후보 수
  iscand boolean := false;
  total  int := 0;
  r      int;
  k      int;
begin
  select coalesce(array_agg(c.driver) filter (where c.driver is not null), '{}') into drv from car_caps() c;
  select array_agg(c.id order by c.ord),
         array_agg(greatest(0, c.seats - coalesce(n.cnt, 0)) order by c.ord),
         array_agg(greatest(0, c.seats - coalesce(n.cnt, 0) - coalesce(f.cnt, 0)) order by c.ord)
  into ids, raws, frees
  from car_caps() c
  left join (select p.car, count(*)::int as cnt from people p where p.car is not null group by p.car) n on n.car = c.id
  left join (select e.value #>> '{}' as car, count(*)::int as cnt
             from jsonb_each(fx) e join people p on p.id = e.key::bigint
             where p.car is null and p.id <> all (drv) group by 1) f on f.car = c.id;

  -- 1) 고정: 그 차량에 자리가 있으면 거기로(내 자리는 이미 남겨 둔 것). 꽉 찼으면 아래 일반 규칙으로
  fc := fx ->> (p_who::text);
  if fc is not null then
    k := array_position(ids, fc);
    if k is not null and raws[k] > 0 then
      return fc;
    end if;
  end if;

  -- 3) 운전 후보 최소 인원
  if pl ? 'car' then
    s := pl->>'car';
    ks := array_position(ids, s);
    select coalesce(array_agg(x::bigint), '{}') into cands
    from jsonb_array_elements_text(pl->'people') x
    where x::bigint <> all (drv) and exists (select 1 from people p where p.id = x::bigint);
    select count(*) filter (where p.car = s or (p.car is null and fx ->> (p.id::text) = s))::int,
           count(*) filter (where p.car is null and fx ->> (p.id::text) is null)::int
    into cin, rem
    from people p where p.id = any (cands);
    need := greatest(0, (pl->>'min')::int - cin);
    iscand := coalesce(p_who = any (cands), false) and fc is null;
    if need > 0 and ks is not null then
      if iscand then
        if rem <= need and frees[ks] > 0 then
          return s;  -- 마지막 안 뽑은 후보(들)는 그 차량으로
        end if;
      else
        -- 후보 몫: 그 차량 남은 자리가 후보가 더 와야 할 수(need)뿐이면 후보가 아닌 사람은 못 들어감(자리가 넉넉하면 비율은 그대로)
        if frees[ks] <= least(need, rem) then
          frees[ks] := 0;
        end if;
      end if;
    end if;
  end if;

  -- 2) 일반: 빈자리 하나하나가 같은 확률
  for k in 1..coalesce(cardinality(ids), 0) loop
    total := total + frees[k];
  end loop;
  if total = 0 then
    return null;
  end if;
  r := floor(random() * total)::int;
  for k in 1..cardinality(ids) loop
    r := r - frees[k];
    if r < 0 then
      return ids[k];
    end if;
  end loop;
  return null;  -- 오지 않음(r < total)
end $$;

-- ── 참가자용 ─────────────────────────────────────────────
-- 차량 뽑기. 돌려주는 값은 차량 id.
-- 운전자면 뽑지 않고 운전하는 차량을, 이미 차량이 있으면 그 차량을 그대로 돌려준다(새로 뽑지 않음).
-- 빈자리가 남은 차량들 가운데 남은 자리 수에 비례해 무작위로 고른다(빈자리 하나하나가 같은 확률).
-- 성별·나이·직급·부서는 보지 않는다. 차량 고정(config 'car_fixed')·운전 후보 최소 인원(config 'car_drive_pool')이 있으면 car_draw 설명대로 따른다.
-- 차량 뽑기는 마감이 없다(점심·조식·자유시간만 choices_closed() 로 마감). 마감 시각이 지나도 아직 차량이 없는 참가자가 뽑을 수 있다.
create or replace function public.pick_car(p_dept text, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare
  me    people;
  mid   bigint;        -- 내 id(차례가 온 뒤 다시 읽을 때)
  v     text;
begin
  -- 지나치게 긴 입력은 바로 거절(누구나 부를 수 있는 함수라, 큰 입력으로 차례를 오래 쥐어 다른 사람을 막지 못하게)
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  -- 차례를 기다리기 전에 먼저 확인: 명단에 없거나, 운전자거나, 이미 차량이 있는 사람은 기다리지 않고 끝냄
  select * into me from people
  where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  select c.id into v from car_list() c where c.driver = me.id;
  if v is not null then
    return v;
  end if;
  if me.car is not null then
    return me.car;
  end if;

  -- 차례 기다리기(pick_car·진행자 차량 바꾸기끼리만). 앞사람이 커밋한 뒤에 차례가 오므로 아래에서 새로 읽으면 앞사람이 탄 자리가 보인다.
  -- 기다리는 사이 바뀐 것(다른 기기에서 뽑음, 진행자가 넣음·지움·운전자 지정 등)도 다시 읽어 반영한다.
  perform pg_advisory_xact_lock(261112, 3);
  mid := me.id;
  select * into me from people where id = mid;
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  select c.id into v from car_list() c where c.driver = mid;
  if v is not null then
    return v;
  end if;
  if me.car is not null then
    return me.car;
  end if;

  -- 빈자리 하나하나가 같은 확률로 차량을 고른다. 고정·운전 후보 규칙도 여기서(계산은 car_draw() 한곳 — 진행자의 자동 섞기 admin_shuffle 도 같은 것을 씀)
  v := car_draw(mid);
  if v is null then
    raise exception '빈자리가 있는 차량이 없어요. 진행자에게 말해 주세요.';
  end if;

  update people set car = v, car_at = clock_timestamp()
  where id = mid and car is null;
  if not found then
    select * into me from people where id = mid;
    if not found then
      raise exception '명단에 없는 부서·이름이에요.';
    end if;
    if me.car is not null then
      return me.car;
    end if;
    raise exception '잠시 뒤 다시 눌러 주세요.';  -- 줄은 있고 차량도 비었는데 못 넣은 경우(사실상 없음)
  end if;
  perform car_drive_sync();  -- 후보 구성이 바뀌었으면 저장된 운전 룰렛 결과를 지움
  return v;
end $$;

-- 참가자 화면의 차량 현황. 명단에 없으면 null. 있으면
-- {"cars": [{id, name, label, seats(지금 정원), auto(자동 정원인지), count(지금 탄 손님 수),
--            driver: {dept, name, title} 또는 null(운전자 미지정·명단에 없음)}] (config 순서),
--  "car": 내 차량 id(운전자면 운전하는 차량) 또는 null,
--  "members": 내 차량에 탄 손님 [{dept, name, title}] (배정된 순서. 손님이면 나 포함, 운전자면 손님만이라 빈 목록일 수 있음) 또는 null(차량이 없을 때),
--  "drive": 운전 룰렛 정보(car_drive_info 와 같은 모양) 또는 null(룰렛 설정이 없거나 틀림·내 차량이 룰렛 차량(pool.car)이 아님 — 같은 차에 탄 사람 누구에게나 보임)}
create or replace function public.car_state(p_dept text, p_name text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'cars', (select coalesce(json_agg(json_build_object(
                      'id', c.id, 'name', c.name, 'label', c.label, 'seats', c.seats, 'auto', c.auto,
                      'count', (select count(*) from people p where p.car = c.id),
                      'driver', (select json_build_object('dept', p.dept, 'name', p.name, 'title', p.title)
                                 from people p where p.id = c.driver)) order by c.ord), '[]'::json)
             from car_caps() c),
    'car', x.car,
    'members', case when x.car is null then null else
                 coalesce((select json_agg(json_build_object('dept', p.dept, 'name', p.name, 'title', p.title) order by p.car_at, p.id)
                           from people p where p.car = x.car), '[]'::json) end,
    'drive', case when x.car = (car_pool_cfg() ->> 'car') then car_drive_info(me.id) end)
  from people me
  cross join lateral (select coalesce((select c.id from car_list() c where c.driver = me.id), me.car) as car) x
  where me.dept = norm_dept(p_dept) and me.name = norm_name(p_name)
$$;

-- ── 진행자용 (관리자 비밀번호 필요) ───────────────────────
-- 차량 현황: {"cars": [{id, name, label, seats(지금 정원), auto, driver(사람 id 또는 null — 명단에서 지워진 사람일 수도 있음)}] (config 순서),
--            "people": [{id, dept, name, title, gender, car, car_at}] (명단 전원, 안 뽑은 사람·운전자 포함. 운전자의 car 는 null),
--            "drive": 운전 룰렛 정보(car_drive_info(null) — candidate 는 늘 false) 또는 null(룰렛 설정이 없거나 틀림)}
create or replace function public.board_cars(p_code text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  return json_build_object(
    'cars', (select coalesce(json_agg(json_build_object(
                      'id', c.id, 'name', c.name, 'label', c.label, 'seats', c.seats, 'auto', c.auto, 'driver', c.driver)
                      order by c.ord), '[]'::json)
             from car_caps() c),
    'people', (select coalesce(json_agg(json_build_object(
                        'id', p.id, 'dept', p.dept, 'name', p.name, 'title', p.title, 'gender', p.gender,
                        'car', p.car, 'car_at', p.car_at)
                        order by p.car_at nulls last, p.dept, p.name), '[]'::json)
               from people p),
    'drive', car_drive_info(null));
end $$;

-- 한 사람의 차량을 직접 넣거나 옮긴다. p_car 가 null 이나 '' 이면 비운다(= 그 사람이 다시 뽑게 함).
-- 정원(자동이면 지금 계산된 정원)을 넘게는 못 넣는다(pick_car 와 같은 차례를 써서 동시에 뽑는 사람과 엇갈리지 않음).
-- 운전자는 손님으로 넣지 못한다(운전자는 차량 목록에서 바꿈).
create or replace function public.admin_set_car(p_code text, p_id bigint, p_car text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_car   text := nullif(p_car, '');
  v_old   text;
  v_seats int;
  v_cnt   int;
begin
  perform check_admin(p_code);
  perform pg_advisory_xact_lock(261112, 3);
  select car into v_old from people where id = p_id;
  if not found then
    raise exception '명단에서 그 사람을 찾을 수 없어요. 새로고침해 주세요.';
  end if;
  if v_car is null then
    update people set car = null, car_at = null where id = p_id and (car is not null or car_at is not null);
    perform car_drive_sync();
    return;
  end if;
  if exists (select 1 from car_list() c where c.driver = p_id) then
    raise exception '운전자는 차량 목록 고치기에서 바꿔요.';
  end if;
  select c.seats into v_seats from car_caps() c where c.id = v_car;
  if not found then
    raise exception '없는 차량이에요. 새로고침해 주세요.';
  end if;
  if v_old is not distinct from v_car then
    return;  -- 이미 그 차량
  end if;
  select count(*) into v_cnt from people where car = v_car;
  if v_cnt >= v_seats then
    raise exception '그 차량은 자리가 다 찼어요(정원 %명).', v_seats;
  end if;
  update people set car = v_car, car_at = clock_timestamp() where id = p_id;
  perform car_drive_sync();  -- 후보 구성이 바뀌었으면 저장된 운전 룰렛 결과를 지움
end $$;

-- 모든 사람의 차량을 비운다(처음부터 다시 뽑기). 운전자 지정(차량 목록)과 차량 규칙 설정(config 'car_fixed'·'car_drive_pool')은 그대로 둔다.
-- 운전 룰렛 결과(config 'car_drive')는 함께 지운다(차량이 모두 비었으니 후보가 달라짐).
create or replace function public.admin_clear_cars(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  perform pg_advisory_xact_lock(261112, 3);
  update people set car = null, car_at = null where car is not null or car_at is not null;
  delete from config where key = 'car_drive';
end $$;

-- 차량 목록 저장: p_cars = [{"id": "car1", "name": "1호차", "label": "○○님 차량", "seats": 정원(없으면 자동), "driver": 사람 id(없으면 미지정)}, ...]
-- 검사: 1~20대, id 는 영문 소문자·숫자·_·- 1~20자로 겹치지 않음, 이름 1~30자로 겹치지 않음, 문구 0~30자,
--   정원은 없거나 1~99 정수, 운전자는 명단에 있는 사람으로 차량끼리 겹치지 않고 어느 차량의 손님도 아님.
-- 탄 사람이 있는 차량을 빼거나, 정원을 적었는데 지금 탄 인원보다 작으면 거절한다(먼저 사람을 옮기거나 비움).
-- 자동 정원도 새 목록으로 다시 계산해(car_caps_of — 뽑기와 같은 계산), 저장 때문에 정원이 탄 인원보다 작아지는 차량이 있으면
--   어느 차량이 몇 명 넘는지 모두 알려 주고 거절한다(예: 운전자를 나중에 지정·다른 차량에 숫자 정원·차량 더하기로 자동 정원이 줄어듦).
--   이미 넘어 있던 차량(명단에서 사람이 지워진 경우 등)은 이번 저장으로 정원이 더 줄지 않으면 막지 않는다(문구만 고치는 저장 등).
-- 이름·문구 앞뒤 공백은 지우고 id·name·label·seats·driver 만 남겨 저장한다. 고치기 전 목록은 people_log 에 op = 'CARS' 로 남긴다.
create or replace function public.admin_set_cars(p_code text, p_cars jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  msg     text;
  v_old   text;
  v_oldj  jsonb;
  v_new   text;
  v_oldcap jsonb;   -- 지금 목록의 차량별 정원 {id: 정원}
  r       record;
  pp      people;
begin
  perform check_admin(p_code);
  msg := car_check(p_cars);
  if msg is not null then
    raise exception '%', msg;
  end if;
  perform pg_advisory_xact_lock(261112, 3);
  select value into v_old from config where key = 'cars';
  -- 오류 문구에 쓸 예전 이름(예전 목록이 깨져 있어도 저장은 되게, 읽기 실패는 무시)
  begin
    v_oldj := v_old::jsonb;
  exception when others then
    v_oldj := null;
  end;
  if v_oldj is null or jsonb_typeof(v_oldj) <> 'array' then
    v_oldj := '[]'::jsonb;
  end if;
  for r in
    select p.car, count(*)::int as cnt, e.e as ne,
           coalesce((select btrim(o->>'name') from jsonb_array_elements(v_oldj) o
                     where jsonb_typeof(o) = 'object' and o->>'id' = p.car limit 1), p.car) as oname
    from people p
    left join lateral (select x as e from jsonb_array_elements(p_cars) x where x->>'id' = p.car) e on true
    where p.car is not null
    group by p.car, e.e
    order by p.car
  loop
    if r.ne is null then
      raise exception '"%" 에 탄 사람이 %명 있어 목록에서 뺄 수 없어요. 먼저 그 사람들의 차량을 비우거나 옮겨 주세요.', r.oname, r.cnt;
    end if;
    if jsonb_typeof(r.ne->'seats') = 'number' and (r.ne->>'seats')::int < r.cnt then
      raise exception '"%" 의 정원(%명)이 지금 탄 인원(%명)보다 적어요. 먼저 사람을 옮기거나 비워 주세요.',
        btrim(r.ne->>'name'), (r.ne->>'seats')::int, r.cnt;
    end if;
  end loop;
  -- 운전자: 명단에 있어야 하고, 어느 차량의 손님으로도 타 있지 않아야 함(먼저 직접 옮기기에서 비움)
  for r in
    select btrim(t.e->>'name') as cname, (t.e->>'driver')::bigint as drv
    from jsonb_array_elements(p_cars) with ordinality as t(e, o)
    where jsonb_typeof(t.e->'driver') = 'number'
    order by t.o
  loop
    select * into pp from people where id = r.drv;
    if not found then
      raise exception '"%" 의 운전자가 명단에 없어요(명단에서 지워진 사람이에요). 운전자를 다시 골라 주세요.', r.cname;
    end if;
    if pp.car is not null then
      raise exception '% 님이 이미 %에 손님으로 타 있어요. 먼저 비워 주세요.', pp.name,
        coalesce((select btrim(x->>'name') from jsonb_array_elements(p_cars) x where x->>'id' = pp.car limit 1), pp.car);
    end if;
  end loop;
  -- 새 목록으로 계산한 정원이 탄 인원보다 작아지는 차량(지금 정원보다 줄어든 경우만). 예전 목록이 깨져 있으면 예전 정원은 없음으로 봄
  begin
    select coalesce(jsonb_object_agg(c.id, c.seats), '{}'::jsonb) into v_oldcap from car_caps() c;
  exception when others then
    v_oldcap := '{}'::jsonb;
  end;
  select string_agg(format('"%s" 은(는) 정원 %s명인데 %s명이 타 있어요(%s명 넘어요)', c.name, c.seats, n.cnt, n.cnt - c.seats), ', ' order by c.ord)
  into msg
  from car_caps_of(p_cars) c
  join (select p.car, count(*)::int as cnt from people p where p.car is not null group by p.car) n on n.car = c.id
  where n.cnt > c.seats and (v_oldcap->>c.id is null or c.seats < (v_oldcap->>c.id)::int);
  if msg is not null then
    raise exception '이대로 저장하면 정원보다 많이 탄 차량이 생겨요: %. 먼저 직접 옮기기로 그 차량의 사람을 옮기거나 비워 주세요.', msg;
  end if;
  select jsonb_agg(
           jsonb_build_object('id', t.e->>'id', 'name', btrim(t.e->>'name'), 'label', coalesce(btrim(t.e->>'label'), ''))
           || case when jsonb_typeof(t.e->'seats') = 'number' then jsonb_build_object('seats', (t.e->>'seats')::int) else '{}'::jsonb end
           || case when jsonb_typeof(t.e->'driver') = 'number' then jsonb_build_object('driver', (t.e->>'driver')::bigint) else '{}'::jsonb end
           order by t.o)::text
  into v_new
  from jsonb_array_elements(p_cars) with ordinality as t(e, o);
  if v_old is distinct from v_new then
    if v_old is not null then
      insert into people_log (op, old) values ('CARS', jsonb_build_object('key', 'cars', 'value', v_old));
    end if;
    insert into config (key, value) values ('cars', v_new)
    on conflict (key) do update set value = excluded.value;
  end if;
  perform car_drive_sync();  -- 차량 목록이 바뀌어 룰렛 차량·후보 구성이 달라졌으면 저장된 운전 룰렛 결과를 지움
end $$;

-- 운전 룰렛 저장: 후보(config 'car_drive_pool' 의 people 중 지금 pool.car 에 탄 사람)가 자기 이름으로 부른다. p_step = 'go'(갈 때) | 'back'(올 때).
-- 참가자 화면에는 비밀번호가 없어서 확인은 모두 여기서 한다: 1) 명단에 있는 사람 2) 열린 때(car_drive_open_at() 이후) 3) 지금 룰렛 차량(pool.car)에 탄 운전 후보.
-- 4) 후보 전원이 차량을 뽑은 뒤: 셈에 든 후보(car_pool_progress — 명단에 있고 운전자가 아닌 후보) 모두가 어느 차량이든 차량을 가져야 한다.
--    저장된 결과가 이미 있으면 이 잠금과 상관없이 그 결과를 돌려준다(already).
-- 무작위는 DB 가 고르고 화면은 그 결과(drive.go·drive.back)로 룰렛을 연출한다.
--   후보 1명: 룰렛 없이 갈 때·올 때 모두 그 사람으로 저장한다(어느 단계로 불러도 둘 다 저장).
--   후보 2명 이상: 'go' 가 갈 때 운전자를 후보 중에서 뽑아 저장한다. 'back' 은 갈 때 운전자를 뺀 나머지에서 뽑는다(같은 사람이 둘 다 되지 않음).
--     후보가 2명이면 올 때 운전자는 남은 한 명으로 정해져 있으므로 'go' 에서 함께 저장한다(이어서 'back' 을 불러도 저장된 결과를 그대로 돌려줌).
--     'back' 을 'go' 보다 먼저 부르면 거절(후보가 2명 이상일 때).
--   이미 정해진 단계는 다시 돌릴 수 없다: 같은 호출을 다시 해도(다른 기기에서 동시에 눌러도) 저장된 결과를 그대로 돌려준다(차량 뽑기 차례, 잠금 261112, 3 을 씀).
-- 돌려주는 값: {"step": p_step, "already": 이미 정해져 있던 결과를 돌려준 것인지, "drive": car_drive_info 와 같은 모양(go·back 에 결과)}
-- 오류 문구: '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.'(단계가 go·back 이 아님) · '명단에 없는 부서·이름이에요.' ·
--   '운전 룰렛은 12월 17일(목) 7시부터 열려요.'(열리기 전. 날짜·시각은 car_drive_open_at() 에서 만듦) ·
--   '운전 룰렛 설정이 없거나 틀려요. 진행자에게 말해 주세요.' · '운전 룰렛은 해당 차량에 탄 운전 후보만 돌릴 수 있어요.' ·
--   '운전 후보 N명 중 M명이 차량을 뽑았어요. 모두 뽑으면 돌릴 수 있어요.'(저장된 결과가 없고 전원이 안 뽑음) · '먼저 갈 때 운전자를 정해 주세요.'
-- 저장된 결과는 차량 배정이 바뀌어 후보 구성이 달라지는 순간 지워진다(car_drive_sync — pick_car·admin_set_car·admin_set_cars·admin_shuffle('car')·admin_remove·admin_clear_cars·admin_reset_all). 손으로 지우려면 admin_clear('car_drive').
create or replace function public.car_drive_spin(p_dept text, p_name text, p_step text) returns json
language plpgsql security definer set search_path = public as $$
declare
  me     people;
  pool   bigint[];
  sv     jsonb;
  g      bigint;
  b      bigint;
  n      int;
  pr     int[];
  at_    timestamp;
  fresh  boolean := false;
begin
  if p_step is null or p_step not in ('go', 'back') then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  if char_length(p_dept) > 100 or char_length(p_name) > 100 then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  select * into me from people where dept = norm_dept(p_dept) and name = norm_name(p_name);
  if not found then
    raise exception '명단에 없는 부서·이름이에요.';
  end if;
  if now() < car_drive_open_at() then
    at_ := car_drive_open_at() at time zone 'Asia/Seoul';
    raise exception '운전 룰렛은 %월 %일(%) %시%부터 열려요.',
      extract(month from at_)::int, extract(day from at_)::int,
      (array['일', '월', '화', '수', '목', '금', '토'])[1 + extract(dow from at_)::int], extract(hour from at_)::int,
      case when extract(minute from at_) > 0 then ' ' || extract(minute from at_)::int || '분' else '' end;
  end if;

  perform pg_advisory_xact_lock(261112, 3);  -- 차례: 앞사람이 저장한 결과·진행자의 차량 바꾸기가 커밋된 뒤에 아래에서 새로 읽는다
  pool := car_pool_ids();
  if pool is null then
    raise exception '운전 룰렛 설정이 없거나 틀려요. 진행자에게 말해 주세요.';
  end if;
  if me.id <> all (pool) then
    raise exception '운전 룰렛은 해당 차량에 탄 운전 후보만 돌릴 수 있어요.';
  end if;
  n := cardinality(pool);
  sv := car_drive_saved();
  g := (sv->>'go')::bigint;
  b := (sv->>'back')::bigint;
  pr := car_pool_progress();
  if g is null and b is null and pr[1] < pr[2] then
    raise exception '운전 후보 %명 중 %명이 차량을 뽑았어요. 모두 뽑으면 돌릴 수 있어요.', pr[2], pr[1];
  end if;

  if p_step = 'back' and g is null and n > 1 then
    raise exception '먼저 갈 때 운전자를 정해 주세요.';
  end if;
  if n = 1 and g is null then
    g := pool[1]; b := pool[1]; fresh := true;
  elsif p_step = 'go' and g is null then
    g := pool[1 + floor(random() * n)::int];
    if n = 2 then
      b := (select x from unnest(pool) x where x <> g);
    end if;
    fresh := true;
  elsif p_step = 'back' and b is null then
    b := (select x from unnest(pool) x where x <> g order by random() limit 1);
    fresh := true;
  end if;
  if fresh then
    insert into config (key, value)
    values ('car_drive', jsonb_build_object('pool', to_jsonb(pool), 'go', g, 'back', b)::text)
    on conflict (key) do update set value = excluded.value;
  end if;
  return json_build_object('step', p_step, 'already', not fresh, 'drive', car_drive_info(me.id));
end $$;

-- 차량 뽑기 실행 권한(이 묶음의 함수만). 안쪽 함수(car_check·car_list·car_caps·car_caps_of·car_draw)는 아무도 직접 못 부른다.
revoke all on function public.car_check(jsonb), public.car_list(), public.car_caps(), public.car_caps_of(jsonb), public.car_draw(bigint),
  public.car_cfg_ids(), public.car_fixed_map(), public.car_pool_cfg(), public.car_pool_ids(), public.car_pool_progress(),
  public.car_drive_open_at(), public.car_drive_saved(), public.car_drive_sync(), public.car_drive_info(bigint) from public, anon, authenticated;
revoke all on function
  public.pick_car(text, text), public.car_state(text, text), public.car_drive_spin(text, text, text),
  public.board_cars(text), public.admin_set_car(text, bigint, text), public.admin_clear_cars(text), public.admin_set_cars(text, jsonb)
  from public;
grant execute on function
  public.pick_car(text, text), public.car_state(text, text), public.car_drive_spin(text, text, text),
  public.board_cars(text), public.admin_set_car(text, bigint, text), public.admin_clear_cars(text), public.admin_set_cars(text, jsonb)
  to anon, authenticated;

-- ══ 자동 섞기(진행자) ═══════════════════════════════════
-- 진행자 화면에서 팀·방·탑승 차량을 한 번에 정한다. 새 규칙은 없다: 참가자 뽑기 함수를 그대로 불러 정한다.
--   팀 = pick(), 방 = pick_room(), 탑승 차량 = car_draw()(pick_car 와 같은 고르기) — 발표용 뽑기 화면(draw.js)이
--   '정해지지 않은 사람을 무작위 순서로 줄 세워 한 명씩 pick·pick_room 을 부르는' 것과 똑같은 일을 DB 안에서 한 번에 한다.
-- p_what: 'team' | 'room' | 'car'
-- p_mode: 'fill' = 아직 안 정해진 사람만 정한다(이미 정해진 사람은 그대로)
--         'all'  = 그 항목을 모두 비우고(admin_reset·admin_clear('room')·admin_clear_cars 와 같은 범위) 전원을 새로 정한다
-- 넣을 수 없는 사람은 건너뛰고 돌려준다(reason):
--   'no_gender' 방: 성별이 없음(pick_room 이 거절하는 사람)   'driver' 차량: 운전자(정원에 들지 않고 뽑지 않음)
--   'full'      차량: 빈자리가 없음(정원을 숫자로 적어 자리가 모자랄 때)
--   'name'      팀·방: 명단의 부서·이름이 정리된 꼴이 아님(SQL Editor 로 넣은 경우 등 — 그 사람은 로그인도 안 됨. 진행자 화면에서 한 번 고쳐 저장하면 됨)
-- 팀 뽑기에서 빠진 사람(config 'team_exclude', pick 위 설명)은 팀 줄에 세우지 않는다(skipped 에도 없음).
--   'fill' 은 그 사람에게 이미 있는 팀을 그대로 두고, 'all' 은 전원의 팀을 비운 뒤 빠진 사람은 다시 넣지 않는다.
-- 팀을 직접 지정한 사람(admin_set_team)은 이미 팀이 있어 'fill' 에서 그대로이고, 'all' 에서도 팀을 비우지 않는다(cleared 에도 안 셈).
--   다른 사람을 고르게 나눌 때는 그 사람의 팀을 고정 인원으로 센다.
-- 차량은 고정(config 'car_fixed')·운전 후보 최소 인원(config 'car_drive_pool')을 따른다(car_draw 설명). 'all' 은 고정된 사람도 비운 뒤 다시 그 차량에 넣고,
--   아직 안 정해진 고정자 몫의 자리는 남겨 두며, 'all' 일 때 운전 룰렛 결과(config 'car_drive')도 지운다. 차량 규칙 설정은 지우지 않는다.
-- 돌려주는 값: {"what": p_what, "mode": p_mode, "cleared": 비운 사람 수('fill' 은 0), "assigned": 이번에 정해진 사람 수,
--               "skipped": [{"id", "dept", "name", "reason"}] (이유·부서·이름 순),
--               "warnings": 늘 [](예전 방 규칙 경고 자리 — 예전 화면이 이 키를 읽어도 깨지지 않게 남겨 둠)}
--   방은 '무작위 순서로 한 명씩 pick_room' 그대로라 결과가 방 규칙(남녀 따로 · 인원 고르게 · 나머지 무작위)을 따른다.
-- 한 번의 호출이 한 트랜잭션이라 중간에 실패하면 아무것도 바뀌지 않는다. 두 번 불러도 괜찮다('fill' 이면 두 번째는 assigned 0).
-- 마감(choices_closed())과 상관없이 된다(진행자용). 차량 뽑기 pick_car 는 애초에 마감이 없다.
-- 차례: 1) 그 항목의 참가자 뽑기와 같은 잠금(팀 261112,1 · 방 261112,2 · 차량 261112,3)을 먼저 잡고
--       2) 명단 표를 SHARE ROW EXCLUSIVE 로 잠근다 — 끝날 때까지 명단의 다른 쓰기(메뉴 고르기·진행자 저장·다른 섞기 등)는 잠깐 기다리고,
--          읽기(board_state 등)는 기다리지 않는다. 표 잠금을 이 순서(뽑기 잠금 다음)로 잡아야 뽑기 차례를 쥔 참가자와 서로 기다리지 않는다.
--       표 잠금 순서 규칙: people 에 쓴 뒤에 advisory 잠금을 잡는 트랜잭션이 있으면 교착이 날 수 있다(앱 RPC 는 해당 없음 — SQL Editor 에서 한 트랜잭션으로 choose_menu 를 부른 뒤 pick 을 부르는 식은 위험).
--       섞는 동안 바뀌는 사람 줄을 무작위 순서로 하나씩 고치므로, 표 잠금이 없으면 진행자의 다른 여러 줄 고치기(admin_reset·admin_clear·
--       다른 항목 섞기)와 동시에 돌 때 서로 상대 줄을 기다리는 교착(deadlock)이 날 수 있다. 표 잠금으로 이런 일이 생기지 않는다.
create or replace function public.admin_shuffle(p_code text, p_what text, p_mode text) returns json
language plpgsql security definer set search_path = public as $$
declare
  ids     bigint[];
  drv     bigint[] := '{}';            -- 운전자 id(차량)
  x       people;
  v       text;
  why     text;
  n_clear int := 0;
  n_done  int;
  skipped jsonb := '[]';
  i int; j int; tmp bigint;
begin
  perform check_admin(p_code);
  if p_what is null or p_what not in ('team', 'room', 'car') then
    raise exception '바꿀 수 없는 항목이에요.';
  end if;
  if p_mode is null or p_mode not in ('fill', 'all') then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;

  perform pg_advisory_xact_lock(261112, case p_what when 'team' then 1 when 'room' then 2 else 3 end);
  lock table people in share row exclusive mode;

  -- 전부 새로: 그 항목만 비운다(다른 칸은 그대로)
  if p_mode = 'all' then
    if p_what = 'team' then
      update people set team = null, picked_at = null
      where (team is not null or picked_at is not null) and id <> all (team_fixed_ids());
    elsif p_what = 'room' then
      update people set room = null where room is not null;
    else
      delete from config where key = 'car_drive';  -- row_count 는 아래 update 의 것을 써야 해서 먼저 지움
      update people set car = null, car_at = null where car is not null or car_at is not null;
    end if;
    get diagnostics n_clear = row_count;
  end if;

  if p_what = 'car' then
    select coalesce(array_agg(c.driver), '{}') into drv from car_list() c where c.driver is not null;
  end if;

  -- 아직 정해지지 않은 사람을 무작위 순서로 줄 세운다(id 순으로 모은 뒤 섞음 — draw.js 의 shuffle 과 같은 방식)
  select coalesce(array_agg(p.id order by p.id), '{}') into ids
  from people p
  where case p_what when 'team' then p.team is null and p.id <> all (coalesce(team_exclude_ids(), '{}'))
                    when 'room' then p.room is null else p.car is null end;
  for i in reverse coalesce(cardinality(ids), 0)..2 loop
    j := 1 + floor(random() * i)::int;
    tmp := ids[i]; ids[i] := ids[j]; ids[j] := tmp;
  end loop;

  -- 한 명씩 참가자 뽑기와 같은 함수로 정한다(그 함수가 앞사람까지 정해진 지금 명단으로 계획을 새로 세움)
  for i in 1..coalesce(cardinality(ids), 0) loop
    select * into x from people where id = ids[i];
    why := case
      when p_what = 'car' and x.id = any (drv) then 'driver'
      when p_what = 'room' and x.gender is null then 'no_gender'
      -- pick·pick_room 은 부서·이름으로 사람을 찾으므로, 정리된 꼴로 저장된 사람만 부른다(다른 사람을 찾지 않게)
      when p_what <> 'car' and (x.dept <> norm_dept(x.dept) or x.name <> norm_name(x.name)) then 'name'
    end;
    if why is null then
      if p_what = 'team' then
        perform pick(x.dept, x.name);
      elsif p_what = 'room' then
        perform pick_room(x.dept, x.name);
      else
        v := car_draw(x.id);  -- 고정·운전 후보 규칙도 여기서(참가자 뽑기와 같은 함수). 사람마다 따로 부르므로 이 사람만 자리가 없을 수도 있음
        if v is null then
          why := 'full';
        else
          update people set car = v, car_at = clock_timestamp() where id = x.id and car is null;
        end if;
      end if;
    end if;
    if why is not null then
      skipped := skipped || jsonb_build_object('id', x.id, 'dept', x.dept, 'name', x.name, 'reason', why);
    end if;
  end loop;

  if p_what = 'car' then
    perform car_drive_sync();  -- 'fill' 로 후보 구성이 바뀌었으면(all 은 위에서 이미 지움) 저장된 운전 룰렛 결과를 지움
  end if;
  select count(*)::int into n_done
  from people p
  where p.id = any (ids)
    and case p_what when 'team' then p.team is not null when 'room' then p.room is not null else p.car is not null end;
  return json_build_object(
    'what', p_what, 'mode', p_mode, 'cleared', n_clear, 'assigned', n_done,
    'skipped', (select coalesce(jsonb_agg(e order by e->>'reason', e->>'dept', e->>'name'), '[]'::jsonb)
                from jsonb_array_elements(skipped) e),
    'warnings', '[]'::json);
end $$;
revoke all on function public.admin_shuffle(text, text, text) from public;
grant execute on function public.admin_shuffle(text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함

-- ══ 팀 점수(진행자) ═════════════════════════════════════
-- 발표용 점수판 화면이 쓴다. 네 팀(빨강·파랑·노랑·초록)의 점수를 한 줄씩 저장한다. 참가자 화면은 점수를 읽지도 쓰지도 못한다.
-- 여러 번 Run 해도 안전하다: 칸은 없을 때만 만들고 네 팀 줄도 없을 때만 넣으므로 쌓인 점수는 그대로 남는다(0으로 비우는 것은 진행자의 초기화뿐).
--   점수 읽기 / 점수 더하기  ← 진행자용 (관리자 비밀번호 필요)
-- 점수 더하기는 화면이 아는 값을 덮어쓰지 않고 DB 안의 현재 값에 더한다(한 문장). 탭을 둘 열어 동시에 줘도 둘 다 반영된다.
-- 마이너스 점수도 허용한다. 한 번에 ±1,000,000, 팀 점수는 ±1,000,000,000 까지(숫자가 화면 밖으로 나가지 않게).
create table if not exists public.team_scores (
  team       text primary key check (team in ('red', 'blue', 'yellow', 'green')),
  score      bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.team_scores (team) values ('red'), ('blue'), ('yellow'), ('green')
on conflict (team) do nothing;
alter table public.team_scores enable row level security;
revoke all on public.team_scores from anon, authenticated;

-- 네 팀의 지금 점수: {"red": 0, "blue": 0, "yellow": 0, "green": 0}
create or replace function public.score_state(p_code text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  return json_build_object(
    'red',    coalesce((select score from team_scores where team = 'red'), 0),
    'blue',   coalesce((select score from team_scores where team = 'blue'), 0),
    'yellow', coalesce((select score from team_scores where team = 'yellow'), 0),
    'green',  coalesce((select score from team_scores where team = 'green'), 0));
end $$;

-- 점수 요청 번호 기록: 같은 요청(같은 번호)이 두 번 도착해도 점수는 한 번만 더하려고 쓴다.
-- 응답이 끊기거나 늦어서 화면이 "저장됐는지 모르는" 상태가 되면, 진행자가 다시 눌러도 화면이 같은 번호로 다시 보내므로
-- 늦게 도착한 첫 요청과 다시 보낸 요청 중 하나만 반영된다. 24시간이 지난 줄은 점수를 더할 때마다 지운다(표를 작게 유지).
-- 이 표는 점수 초기화(admin_clear('score'))나 전체 초기화로 지우지 않는다: 초기화 직전에 보낸 요청이 늦게 도착해 초기화 뒤에 다시 더해지는 것을 막으려고 번호를 남겨 둔다.
create table if not exists public.score_requests (
  req        text primary key,
  created_at timestamptz not null default now()
);
alter table public.score_requests enable row level security;
revoke all on public.score_requests from anon, authenticated;

-- 예전에 3개 인자로 만든 score_add 가 있으면 지운다(인자가 다른 같은 이름 함수가 둘 남아 API 가 헷갈리지 않게). 여러 번 Run 해도 안전하다.
drop function if exists public.score_add(text, text, bigint);

-- 한 팀에 점수를 더한다(빼려면 마이너스). 갱신한 뒤의 네 팀 점수를 score_state 와 같은 꼴로 돌려준다.
-- 한 문장으로 더하므로 읽고 쓰는 사이에 다른 요청이 끼어 어긋나는 일이 없다. 한도를 넘으면 아무것도 바꾸지 않고 오류를 낸다.
-- p_req(요청 번호, 선택): 화면이 점수를 줄 때마다 새로 만든 번호(8~64자, 영문·숫자·_·-). 이미 처리한 번호면 점수를 더하지 않고 지금 점수만 돌려준다.
--   번호 기록과 점수 더하기는 한 번의 호출(한 거래) 안에서 함께 이루어져서, 같은 번호가 동시에 두 번 와도 한 번만 더해지고,
--   점수 더하기가 오류(한도 초과 등)로 실패하면 번호 기록도 함께 취소되어 같은 번호로 다시 보낼 수 있다.
create or replace function public.score_add(p_code text, p_team text, p_delta bigint, p_req text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_new int;
begin
  perform check_admin(p_code);
  if p_team is null or p_team not in ('red', 'blue', 'yellow', 'green') then
    raise exception '팀을 골라 주세요.';
  end if;
  if p_delta is null or p_delta = 0 then
    raise exception '점수를 넣어 주세요.';
  end if;
  if abs(p_delta) > 1000000 then
    raise exception '한 번에 줄 수 있는 점수는 1,000,000점까지예요.';
  end if;
  if p_req is not null then
    if p_req !~ '^[A-Za-z0-9_-]{8,64}$' then
      raise exception '요청 번호는 8~64자의 영문·숫자·-·_ 만 쓸 수 있어요.';
    end if;
    delete from score_requests where created_at < now() - interval '24 hours';
    insert into score_requests (req) values (p_req) on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then
      return score_state(p_code); -- 이미 처리한 요청: 점수는 더하지 않고 지금 점수만
    end if;
  end if;
  update team_scores set score = score + p_delta, updated_at = now()
  where team = p_team and abs(score + p_delta) <= 1000000000;
  if not found then
    raise exception '팀 점수가 너무 커져요(±1,000,000,000 까지). 점수를 바꾸지 않았어요.'; -- 오류로 끝나므로 위의 번호 기록도 취소됨
  end if;
  return score_state(p_code);
end $$;

revoke all on function public.score_state(text), public.score_add(text, text, bigint, text) from public;
grant execute on function public.score_state(text), public.score_add(text, text, bigint, text) to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함

-- ══ 비밀번호 없이 여는 화면(발표용 뽑기·점수판·스톱워치·사전 답사) ══════════
-- 이 화면들은 관리자 비밀번호 없이 열린다. 그 화면이 쓰는 일만 비밀번호 없는 open_* 함수로 따로 연다(누구나 부를 수 있음).
-- 관리자 페이지(board.html)가 쓰는 기존 함수(board·score_add·admin_shuffle·visit_* 등)는 그대로 비밀번호를 검사한다.
-- 검사·로직을 한 곳에 두려고, open_* 는 config 의 관리자 비밀번호를 안에서 읽어 기존 함수를 그대로 부른다(비밀번호는 밖으로 나가지 않음).
--   그래서 관리자 비밀번호가 아직 설정되지 않았으면 감싸개(open_room_fill·open_score_*·open_visit_*)는 '관리자 비밀번호가 아직 설정되지 않았어요' 로 거절한다.
--   open_draw_people·open_team_people 은 기존 함수를 부르지 않고 표를 직접 읽으므로 거절하지 않는다.
-- 지우기·덮어쓰기(admin_reset·admin_clear·admin_reset_all·admin_shuffle 의 'all'·admin_remove·visit_hide·visit_uncheck_all 등)는 열지 않는다.
--   화면이 그때만 비밀번호를 물어 기존 함수를 부른다.
--   open_draw_people / open_room_fill / open_score_state / open_score_add / open_team_people  ← 여기
--   open_visit_list / open_visit_add / open_visit_update / open_visit_title_set  ← 맨 아래 '사전 답사' 구역

-- 발표용 뽑기 화면의 명단: {"people": [{id, dept, name, gender, team, room, team_excluded}, …]} — board() 와 같은 순서.
-- 직급·임원 여부·뽑은 시각·메뉴·자유시간·점심·일정표는 주지 않는다.
create or replace function public.open_draw_people() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('people', coalesce(json_agg(json_build_object(
           'id', id, 'dept', dept, 'name', name, 'gender', gender, 'team', team, 'room', room,
           'team_excluded', id = any (e.ex))
           order by picked_at nulls last, dept, name), '[]'::json))
  from people, (select coalesce(team_exclude_ids(), '{}') as ex) e
$$;

-- 방 없는 사람만 방을 정한다(이미 정해진 방은 그대로) = admin_shuffle(…, 'room', 'fill'). 돌려주는 값도 같다. 'all'·팀·차량은 열지 않는다.
create or replace function public.open_room_fill() returns json
language sql security definer set search_path = public as $$
  select admin_shuffle((select value from config where key = 'admin_code'), 'room', 'fill')
$$;

-- 네 팀의 지금 점수 = score_state()
create or replace function public.open_score_state() returns json
language sql security definer set search_path = public as $$
  select score_state((select value from config where key = 'admin_code'))
$$;

-- 점수 더하기 = score_add()(같은 검사·같은 요청 번호 중복 막기)
create or replace function public.open_score_add(p_team text, p_delta bigint, p_req text default null) returns json
language sql security definer set search_path = public as $$
  select score_add((select value from config where key = 'admin_code'), p_team, p_delta, p_req)
$$;

-- 팀이 정해진 사람만: {"people": [{dept, name, team}, …]} (부서·이름 순)
create or replace function public.open_team_people() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('people', coalesce(json_agg(json_build_object('dept', dept, 'name', name, 'team', team)
           order by dept, name), '[]'::json))
  from people
  where team is not null
$$;

revoke all on function
  public.open_draw_people(), public.open_room_fill(), public.open_score_state(),
  public.open_score_add(text, bigint, text), public.open_team_people()
  from public;
grant execute on function
  public.open_draw_people(), public.open_room_fill(), public.open_score_state(),
  public.open_score_add(text, bigint, text), public.open_team_people()
  to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함

-- ── 사전 답사 ──────────────────────────────────────────────
-- 이 구역은 supabase.sql 맨 끝의 '사전 답사' 구역과 글자 그대로 같다. 이 파일만 따로 Run 해도 된다
-- (먼저 supabase.sql 이 한 번은 적용돼 있어야 한다: config 표와 check_admin 함수를 쓴다).
-- 여러 번 Run 해도 안전하다: 표는 없을 때만 만들고 함수는 새로 덮어쓰므로, 적어 둔 항목·체크 표시·제목은 그대로 남는다.
-- 관리자 페이지의 '사전 답사' 칸이 쓴다(12월 8일 현장 답사 때 휴대폰으로 체크하고 항목을 더한다). 참가자 화면은 이 표를 읽지도 쓰지도 못한다.
--   visit_list / visit_add / visit_update / visit_hide / visit_title_set / visit_uncheck_all  ← 진행자용 (관리자 비밀번호 필요)
--   open_visit_list / open_visit_add / open_visit_update / open_visit_title_set  ← 비밀번호 없이 여는 사전 답사 화면용(누구나). 숨기기·모두 해제는 열지 않음
-- 전체 초기화(admin_reset_all)·admin_clear 는 이 데이터를 건드리지 않는다.
-- 항목 지우기는 실제로 지우지 않고 숨긴다(hidden). 행은 남으므로 되살릴 수 있다.
-- 답사 제목(날짜·장소·참석자 한 줄)은 일정표처럼 config 표의 한 줄('site_visit_title')에 둔다.

create table if not exists public.site_visit_items (
  id         bigint generated always as identity primary key,
  zone       text not null check (char_length(zone) between 1 and 40),    -- 구역
  task       text not null check (char_length(task) between 1 and 300),   -- 확인 항목
  owner      text not null default '' check (char_length(owner) <= 60),   -- 담당(비어도 됨)
  memo       text not null default '' check (char_length(memo) <= 1000),  -- 결과·메모
  done       boolean not null default false,
  done_at    timestamptz,                                                 -- 체크된 시각(체크를 풀면 비움)
  sort_no    integer not null,                                            -- 전체 순서
  hidden     boolean not null default false,                              -- 지우기 = 숨김
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.site_visit_items enable row level security;
revoke all on public.site_visit_items from anon, authenticated;
revoke all on sequence public.site_visit_items_id_seq from anon, authenticated;

-- 입력 정리: 한글을 한 가지 꼴(NFC)로 맞추고, 앞뒤의 공백·탭·줄바꿈·전각 공백·NBSP·보이지 않는 글자(폭 없는 공백·BOM 등)를 지운다.
-- 줄 가운데의 줄바꿈 등은 그대로 둔다. 보이지 않는 글자만 넣어 '비어 있지 않음'으로 통과하는 일을 막는다. 안쪽 함수라 화면이 직접 부르지 못한다.
create or replace function public.visit_trim(t text) returns text
language sql immutable as $$
  select regexp_replace(normalize(coalesce(t, ''), NFC), '^[\s\u00a0\u3000\u200b-\u200d\u2060\ufeff]+|[\s\u00a0\u3000\u200b-\u200d\u2060\ufeff]+$', '', 'g')
$$;

-- 항목 한 개를 화면이 받는 모양(JSON)으로. 안쪽 함수라 참가자·진행자 화면이 직접 부르지 못한다.
create or replace function public.visit_item_json(r public.site_visit_items) returns json
language sql stable set search_path = public as $$
  select json_build_object('id', r.id, 'zone', r.zone, 'task', r.task, 'owner', r.owner, 'memo', r.memo, 'done', r.done, 'sort_no', r.sort_no)
$$;

-- 제목과 숨기지 않은 항목 전부(sort_no 순): {"title": "…", "items": [{"id", "zone", "task", "owner", "memo", "done", "sort_no"}, …]}
create or replace function public.visit_list(p_code text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  return json_build_object(
    'title', coalesce((select value from config where key = 'site_visit_title'), ''),
    'items', coalesce((select json_agg(visit_item_json(i) order by i.sort_no, i.id) from site_visit_items i where not i.hidden), '[]'::json));
end $$;

-- 항목 하나 더하기(맨 뒤에). 구역·확인 항목은 비울 수 없다. 새 항목을 visit_list 의 한 줄과 같은 모양으로 돌려준다.
-- 동시에 여럿이 더해도 순서 번호가 겹치지 않게, visit_add 끼리는 한 명씩 차례로 처리한다(다른 visit_* 함수는 이 잠금을 기다리지 않는다).
create or replace function public.visit_add(p_code text, p_zone text, p_task text, p_owner text default '', p_memo text default '') returns json
language plpgsql security definer set search_path = public as $$
declare
  v_zone  text := visit_trim(p_zone);
  v_task  text := visit_trim(p_task);
  v_owner text := visit_trim(p_owner);
  v_memo  text := visit_trim(p_memo);
  r site_visit_items%rowtype;
begin
  perform check_admin(p_code);
  if v_zone = '' then raise exception '구역을 적어 주세요.'; end if;
  if v_task = '' then raise exception '확인 항목을 적어 주세요.'; end if;
  if char_length(v_zone) > 40 then raise exception '구역은 40자까지 적을 수 있어요.'; end if;
  if char_length(v_task) > 300 then raise exception '확인 항목은 300자까지 적을 수 있어요.'; end if;
  if char_length(v_owner) > 60 then raise exception '담당은 60자까지 적을 수 있어요.'; end if;
  if char_length(v_memo) > 1000 then raise exception '메모는 1000자까지 적을 수 있어요.'; end if;
  perform pg_advisory_xact_lock(hashtext('site_visit_add'));
  insert into site_visit_items (zone, task, owner, memo, sort_no)
  values (v_zone, v_task, v_owner, v_memo, coalesce((select max(sort_no) from site_visit_items), 0) + 1)
  returning * into r;
  return visit_item_json(r);
end $$;

-- 항목 고치기: p_row 에 들어 있는 키(done·zone·task·owner·memo)만 고치고 나머지 칸은 그대로 둔다.
-- 한 문장으로 고치므로 두 사람이 같은 항목의 다른 칸을 동시에 고쳐도 서로 덮어쓰지 않는다. 고친 항목을 돌려준다.
-- 모르는 키, 없는 항목, 숨긴 항목은 오류. done 이 true 로 바뀌면 done_at 에 그 시각을 남기고(이미 true 였으면 그대로), false 로 바뀌면 비운다.
create or replace function public.visit_update(p_code text, p_id bigint, p_row jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_key  text;
  v_done boolean;
  v_zone text;
  v_task text;
  v_owner text;
  v_memo text;
  r site_visit_items%rowtype;
begin
  perform check_admin(p_code);
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  for v_key in select jsonb_object_keys(p_row) loop
    if v_key not in ('done', 'zone', 'task', 'owner', 'memo') then
      raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
    end if;
  end loop;
  if p_row ? 'done' then
    if jsonb_typeof(p_row->'done') <> 'boolean' then
      raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
    end if;
    v_done := (p_row->>'done')::boolean;
  end if;
  if p_row ? 'zone' then
    if jsonb_typeof(p_row->'zone') <> 'string' then raise exception '구역을 적어 주세요.'; end if;
    v_zone := visit_trim(p_row->>'zone');
    if v_zone = '' then raise exception '구역을 적어 주세요.'; end if;
    if char_length(v_zone) > 40 then raise exception '구역은 40자까지 적을 수 있어요.'; end if;
  end if;
  if p_row ? 'task' then
    if jsonb_typeof(p_row->'task') <> 'string' then raise exception '확인 항목을 적어 주세요.'; end if;
    v_task := visit_trim(p_row->>'task');
    if v_task = '' then raise exception '확인 항목을 적어 주세요.'; end if;
    if char_length(v_task) > 300 then raise exception '확인 항목은 300자까지 적을 수 있어요.'; end if;
  end if;
  if p_row ? 'owner' then
    if jsonb_typeof(p_row->'owner') not in ('string', 'null') then
      raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
    end if;
    v_owner := visit_trim(p_row->>'owner');
    if char_length(v_owner) > 60 then raise exception '담당은 60자까지 적을 수 있어요.'; end if;
  end if;
  if p_row ? 'memo' then
    if jsonb_typeof(p_row->'memo') not in ('string', 'null') then
      raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
    end if;
    v_memo := visit_trim(p_row->>'memo');
    if char_length(v_memo) > 1000 then raise exception '메모는 1000자까지 적을 수 있어요.'; end if;
  end if;
  update site_visit_items set
    zone    = case when p_row ? 'zone'  then v_zone  else zone  end,
    task    = case when p_row ? 'task'  then v_task  else task  end,
    owner   = case when p_row ? 'owner' then v_owner else owner end,
    memo    = case when p_row ? 'memo'  then v_memo  else memo  end,
    done    = case when p_row ? 'done'  then v_done  else done  end,
    done_at = case when not (p_row ? 'done') then done_at
                   when v_done then coalesce(done_at, now())
                   else null end,
    updated_at = now()
  where id = p_id and not hidden
  returning * into r;
  if not found then
    raise exception '그 항목을 찾을 수 없어요. 새로고침해 주세요.';
  end if;
  return visit_item_json(r);
end $$;

-- 항목 지우기 = 숨기기(행은 남긴다). 없는 항목은 오류. 이미 숨긴 항목은 그대로 둔다.
create or replace function public.visit_hide(p_code text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  update site_visit_items set hidden = true, updated_at = now() where id = p_id and not hidden;
  if not found and not exists (select 1 from site_visit_items where id = p_id) then
    raise exception '그 항목을 찾을 수 없어요. 새로고침해 주세요.';
  end if;
end $$;

-- 답사 제목(날짜·장소·참석자 한 줄, 300자까지). 비우면 제목이 없어진다.
create or replace function public.visit_title_set(p_code text, p_title text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_title text := visit_trim(p_title);
begin
  perform check_admin(p_code);
  if char_length(v_title) > 300 then
    raise exception '제목은 300자까지 적을 수 있어요.';
  end if;
  insert into config (key, value) values ('site_visit_title', v_title)
  on conflict (key) do update set value = excluded.value;
end $$;

-- 숨기지 않은 항목의 체크를 모두 푼다. 바꾼 항목 수를 돌려준다.
create or replace function public.visit_uncheck_all(p_code text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform check_admin(p_code);
  update site_visit_items set done = false, done_at = null, updated_at = now() where done and not hidden;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.visit_trim(text), public.visit_item_json(public.site_visit_items) from public, anon, authenticated;
revoke all on function
  public.visit_list(text), public.visit_add(text, text, text, text, text), public.visit_update(text, bigint, jsonb),
  public.visit_hide(text, bigint), public.visit_title_set(text, text), public.visit_uncheck_all(text)
  from public;
grant execute on function
  public.visit_list(text), public.visit_add(text, text, text, text, text), public.visit_update(text, bigint, jsonb),
  public.visit_hide(text, bigint), public.visit_title_set(text, text), public.visit_uncheck_all(text)
  to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함

-- 비밀번호 없이 여는 사전 답사 화면용(누구나): 위 visit_list·visit_add·visit_update·visit_title_set 과 같은 검사·같은 꼴.
-- config 의 관리자 비밀번호를 안에서 읽어 그 함수를 그대로 부른다(비밀번호는 밖으로 나가지 않음. 설정 전이면 그 함수처럼 거절).
-- 숨기기(visit_hide)·모두 해제(visit_uncheck_all)는 열지 않는다. visit_update 는 done·zone·task·owner·memo 키만 받는다.
create or replace function public.open_visit_list() returns json
language sql security definer set search_path = public as $$
  select visit_list((select value from config where key = 'admin_code'))
$$;

create or replace function public.open_visit_add(p_zone text, p_task text, p_owner text default '', p_memo text default '') returns json
language plpgsql security definer set search_path = public as $$
begin
  -- 비밀번호 없이 누구나 부르므로 항목 수에 상한을 둔다(숨긴 항목은 세지 않음). 관리자용 visit_add 는 상한 없음.
  if (select count(*) from site_visit_items where not hidden) >= 300 then
    raise exception '항목이 너무 많아요(300개까지). 관리자에게 정리를 부탁해 주세요.';
  end if;
  return visit_add((select value from config where key = 'admin_code'), p_zone, p_task, p_owner, p_memo);
end $$;

create or replace function public.open_visit_update(p_id bigint, p_row jsonb) returns json
language sql security definer set search_path = public as $$
  select visit_update((select value from config where key = 'admin_code'), p_id, p_row)
$$;

create or replace function public.open_visit_title_set(p_title text) returns void
language sql security definer set search_path = public as $$
  select visit_title_set((select value from config where key = 'admin_code'), p_title)
$$;

revoke all on function
  public.open_visit_list(), public.open_visit_add(text, text, text, text),
  public.open_visit_update(bigint, jsonb), public.open_visit_title_set(text)
  from public;
grant execute on function
  public.open_visit_list(), public.open_visit_add(text, text, text, text),
  public.open_visit_update(bigint, jsonb), public.open_visit_title_set(text)
  to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함

-- ── 초성 게임 ──────────────────────────────────────────────
-- 관리자 페이지의 '초성 게임' 칸에서 문제(정답 예: 김밥 / 카테고리 예: 음식 / 힌트 예: 한식)를 넣으면, 비밀번호 없이 여는 초성 화면(chosung.html)이 초성(ㄱㅂ)을 보여 준다.
-- 카테고리는 문제마다 붙는 이름표(1~20자, 필수). 따로 관리하는 목록 표는 없고, 문제들에 붙은 이름이 곧 카테고리 목록이다.
--   앞뒤 공백·보이지 않는 글자를 지우고 안쪽의 연속 공백(공백·탭·줄바꿈)은 한 칸으로 합친다('  음식   종류 ' → '음식 종류'). 대소문자는 구분한다.
--   카테고리의 순서는 DB 가 따로 계산하지 않는다(화면이 목록에서 처음 나온 순서로 정함).
--   카테고리가 생기기 전에 넣은 문제는 열을 더할 때 모두 '기본'으로 옮겨진다(id·정답·힌트·순서는 그대로).
-- 먼저 supabase.sql 이 한 번은 적용돼 있어야 한다: config 표와 check_admin·visit_trim 함수를 쓴다(아래쪽 '사전 답사' 구역).
-- 여러 번 Run 해도 안전하다: 표는 없을 때만 만들고 카테고리 열도 없을 때만 더하며 함수는 새로 덮어쓰므로, 적어 둔 문제는 그대로 남는다.
-- 참가자 화면은 이 표를 읽지도 쓰지도 못한다.
--   chosung_list / chosung_add(코드, 정답, 카테고리, 힌트) / chosung_update(answer·category·hint) / chosung_delete / chosung_move  ← 진행자용 (관리자 비밀번호 필요)
--   open_chosung_list  ← 비밀번호 없이 여는 초성 화면용(누구나). 읽기 전용. 쓰는 open_ 함수는 없다
-- 전체 초기화(admin_reset_all)·admin_clear 는 이 데이터를 건드리지 않는다.
-- 문제 지우기(chosung_delete)는 실제로 지운다(사전 답사와 다름).

create table if not exists public.chosung_quiz (
  id         bigint generated always as identity primary key,
  sort_no    integer not null,                                           -- 순서
  answer     text not null check (char_length(answer) between 1 and 30), -- 정답
  hint       text not null default '' check (char_length(hint) <= 60),   -- 힌트(비어도 됨)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 카테고리 열: 이미 있는 문제는 모두 '기본'으로 채우고, 그 뒤 새 문제는 반드시 값을 넣게 기본값을 뗀다. 열이 이미 있으면 아무것도 안 바뀐다.
alter table public.chosung_quiz add column if not exists category text not null default '기본' check (char_length(category) between 1 and 20);
alter table public.chosung_quiz alter column category drop default;
alter table public.chosung_quiz enable row level security;
revoke all on public.chosung_quiz from anon, authenticated;
revoke all on sequence public.chosung_quiz_id_seq from anon, authenticated;

-- 카테고리 정리: visit_trim(앞뒤 공백·보이지 않는 글자 지우기) 뒤 안쪽의 연속 공백(공백·탭·줄바꿈·NBSP·전각 공백)을 한 칸으로. 안쪽 함수라 화면이 직접 부르지 못한다.
create or replace function public.chosung_cat_trim(t text) returns text
language sql immutable as $$
  select regexp_replace(visit_trim(t), '[\s\u00a0\u3000]+', ' ', 'g')
$$;

-- 문제 한 줄을 화면이 받는 모양(JSON)으로. 안쪽 함수라 화면이 직접 부르지 못한다.
create or replace function public.chosung_item_json(r public.chosung_quiz) returns json
language sql stable set search_path = public as $$
  select json_build_object('id', r.id, 'category', r.category, 'answer', r.answer, 'hint', r.hint, 'sort_no', r.sort_no)
$$;

-- 문제 전부(sort_no, id 순): [{"id", "category", "answer", "hint", "sort_no"}, …]. 없으면 [].
create or replace function public.chosung_list(p_code text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  return coalesce((select json_agg(chosung_item_json(q) order by q.sort_no, q.id) from chosung_quiz q), '[]'::json);
end $$;

-- 문제 하나 더하기(맨 뒤에). 정답·카테고리는 비울 수 없다(인자 순서: 코드, 정답, 카테고리, 힌트). 새 문제를 chosung_list 의 한 줄과 같은 모양으로 돌려준다.
-- 카테고리가 없던 옛 판의 chosung_add(text, text, text) 는 지운다(같은 이름의 함수가 둘이면 API 가 헷갈린다).
-- 동시에 여럿이 더해도 순서 번호가 겹치지 않게, 추가·순서 옮기기는 한 명씩 차례로 처리한다.
drop function if exists public.chosung_add(text, text, text);
create or replace function public.chosung_add(p_code text, p_answer text, p_category text, p_hint text default '') returns json
language plpgsql security definer set search_path = public as $$
declare
  v_answer text := visit_trim(p_answer);
  v_cat    text := chosung_cat_trim(p_category);
  v_hint   text := visit_trim(p_hint);
  r chosung_quiz%rowtype;
begin
  perform check_admin(p_code);
  if v_answer = '' then raise exception '정답을 적어 주세요.'; end if;
  if char_length(v_answer) > 30 then raise exception '정답은 30자까지 적을 수 있어요.'; end if;
  if v_cat = '' then raise exception '카테고리를 정해 주세요.'; end if;
  if char_length(v_cat) > 20 then raise exception '카테고리는 20자까지 적을 수 있어요.'; end if;
  if char_length(v_hint) > 60 then raise exception '힌트는 60자까지 적을 수 있어요.'; end if;
  perform pg_advisory_xact_lock(hashtext('chosung_quiz_order'));
  insert into chosung_quiz (answer, category, hint, sort_no)
  values (v_answer, v_cat, v_hint, coalesce((select max(sort_no) from chosung_quiz), 0) + 1)
  returning * into r;
  return chosung_item_json(r);
end $$;

-- 문제 고치기: p_row 에 들어 있는 키(answer·category·hint)만 고치고 나머지 칸은 그대로 둔다. 고친 문제를 돌려준다.
-- 모르는 키, 없는 문제는 오류.
create or replace function public.chosung_update(p_code text, p_id bigint, p_row jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_key    text;
  v_answer text;
  v_cat    text;
  v_hint   text;
  r chosung_quiz%rowtype;
begin
  perform check_admin(p_code);
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  for v_key in select jsonb_object_keys(p_row) loop
    if v_key not in ('answer', 'category', 'hint') then
      raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
    end if;
  end loop;
  if p_row ? 'answer' then
    if jsonb_typeof(p_row->'answer') <> 'string' then raise exception '정답을 적어 주세요.'; end if;
    v_answer := visit_trim(p_row->>'answer');
    if v_answer = '' then raise exception '정답을 적어 주세요.'; end if;
    if char_length(v_answer) > 30 then raise exception '정답은 30자까지 적을 수 있어요.'; end if;
  end if;
  if p_row ? 'category' then
    if jsonb_typeof(p_row->'category') <> 'string' then raise exception '카테고리를 정해 주세요.'; end if;
    v_cat := chosung_cat_trim(p_row->>'category');
    if v_cat = '' then raise exception '카테고리를 정해 주세요.'; end if;
    if char_length(v_cat) > 20 then raise exception '카테고리는 20자까지 적을 수 있어요.'; end if;
  end if;
  if p_row ? 'hint' then
    if jsonb_typeof(p_row->'hint') not in ('string', 'null') then
      raise exception '보낸 내용이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
    end if;
    v_hint := visit_trim(p_row->>'hint');
    if char_length(v_hint) > 60 then raise exception '힌트는 60자까지 적을 수 있어요.'; end if;
  end if;
  update chosung_quiz set
    answer   = case when p_row ? 'answer'   then v_answer else answer   end,
    category = case when p_row ? 'category' then v_cat    else category end,
    hint     = case when p_row ? 'hint'     then v_hint   else hint     end,
    updated_at = now()
  where id = p_id
  returning * into r;
  if not found then
    raise exception '그 문제를 찾을 수 없어요. 새로고침해 주세요.';
  end if;
  return chosung_item_json(r);
end $$;

-- 문제 지우기(실제로 지운다). 없는 문제는 오류.
create or replace function public.chosung_delete(p_code text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform check_admin(p_code);
  delete from chosung_quiz where id = p_id;
  if not found then
    raise exception '그 문제를 찾을 수 없어요. 새로고침해 주세요.';
  end if;
end $$;

-- 순서 옮기기: p_dir 'up' = 한 칸 위로, 'down' = 한 칸 아래로(이웃과 sort_no 를 맞바꿈). 바뀐 뒤의 전체 목록(chosung_list 와 같은 모양)을 돌려준다.
-- 맨 위에서 up·맨 아래에서 down 은 오류 없이 그대로 둔다. 없는 문제, 'up'·'down' 이 아닌 방향은 오류.
create or replace function public.chosung_move(p_code text, p_id bigint, p_dir text) returns json
language plpgsql security definer set search_path = public as $$
declare
  me chosung_quiz%rowtype;
  nb chosung_quiz%rowtype;
begin
  perform check_admin(p_code);
  if p_dir is null or p_dir not in ('up', 'down') then
    raise exception '옮길 방향이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요.';
  end if;
  perform pg_advisory_xact_lock(hashtext('chosung_quiz_order'));
  select * into me from chosung_quiz where id = p_id;
  if not found then
    raise exception '그 문제를 찾을 수 없어요. 새로고침해 주세요.';
  end if;
  if p_dir = 'up' then
    select * into nb from chosung_quiz q where (q.sort_no, q.id) < (me.sort_no, me.id) order by q.sort_no desc, q.id desc limit 1;
  else
    select * into nb from chosung_quiz q where (q.sort_no, q.id) > (me.sort_no, me.id) order by q.sort_no, q.id limit 1;
  end if;
  if found then
    -- 번호가 같은 이웃(예전 데이터)이어도 순서가 바뀌게, 번호가 같으면 한쪽만 한 칸 민다
    if nb.sort_no = me.sort_no then
      update chosung_quiz set sort_no = sort_no + case when p_dir = 'up' then -1 else 1 end where id = me.id;
    else
      update chosung_quiz set sort_no = case when id = me.id then nb.sort_no else me.sort_no end, updated_at = now()
      where id in (me.id, nb.id);
    end if;
  end if;
  return chosung_list(p_code);
end $$;

revoke all on function public.chosung_item_json(public.chosung_quiz), public.chosung_cat_trim(text) from public, anon, authenticated;
revoke all on function
  public.chosung_list(text), public.chosung_add(text, text, text, text), public.chosung_update(text, bigint, jsonb),
  public.chosung_delete(text, bigint), public.chosung_move(text, bigint, text)
  from public;
grant execute on function
  public.chosung_list(text), public.chosung_add(text, text, text, text), public.chosung_update(text, bigint, jsonb),
  public.chosung_delete(text, bigint), public.chosung_move(text, bigint, text)
  to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함

-- 비밀번호 없이 여는 초성 화면용(누구나): 위 chosung_list 와 같은 검사·같은 꼴. 읽기 전용(쓰는 open_ 함수는 없다).
-- config 의 관리자 비밀번호를 안에서 읽어 그 함수를 그대로 부른다(비밀번호는 밖으로 나가지 않음. 설정 전이면 그 함수처럼 거절).
create or replace function public.open_chosung_list() returns json
language sql security definer set search_path = public as $$
  select chosung_list((select value from config where key = 'admin_code'))
$$;

revoke all on function public.open_chosung_list() from public;
grant execute on function public.open_chosung_list() to anon, authenticated;
notify pgrst, 'reload schema';  -- Supabase API(PostgREST)가 새 함수를 바로 알게 함
