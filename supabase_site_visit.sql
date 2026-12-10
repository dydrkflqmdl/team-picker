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
