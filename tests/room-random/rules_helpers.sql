-- 방 규칙(임원 m1·디자인 f1·스키 나누기) 시험용 보조 함수. 로컬 임시 Postgres 에서만 쓴다(운영 DB 에서 Run 하지 말 것: people 을 지움).
-- tests/room-random/rules_test.sh 가 supabase.sql 다음에 Run 한다. 이름·부서·직급은 모두 지어낸 견본 값이다.
create schema if not exists r;

-- 견본 명단: 남자 = 임원 ne(자유시간 스키·휴식 번갈아) + 스키 ns + 휴식 nt + 안 고름 nn, 여자 = 디자인 nd + 다른 부서 no.
-- p_cfg 가 true 면 room_exec·room_design_dept 를 넣고, false 면 둘 다 지운다.
create or replace function r.seed(ne int, ns int, nt int, nn int, nd int, no int, p_cfg boolean) returns void
language plpgsql as $$
declare i int := 0; k int;
begin
  delete from public.people;
  for k in 1..ne loop i := i + 1;
    insert into public.people (dept, name, title, gender, activity) values ('견본본부', '견본' || lpad(i::text, 2, '0'), '견본임원', '남', (array['ski', 'rest'])[1 + k % 2]); end loop;
  for k in 1..ns loop i := i + 1;
    insert into public.people (dept, name, title, gender, activity) values ('견본사업부' || (1 + k % 3), '견본' || lpad(i::text, 2, '0'), '견본직급', '남', 'ski'); end loop;
  for k in 1..nt loop i := i + 1;
    insert into public.people (dept, name, title, gender, activity) values ('견본사업부' || (1 + k % 3), '견본' || lpad(i::text, 2, '0'), '견본직급', '남', 'rest'); end loop;
  for k in 1..nn loop i := i + 1;
    insert into public.people (dept, name, title, gender, activity) values ('견본사업부' || (1 + k % 3), '견본' || lpad(i::text, 2, '0'), '견본직급', '남', null); end loop;
  for k in 1..nd loop i := i + 1;
    insert into public.people (dept, name, title, gender, activity) values ('견본디자인부', '견본' || lpad(i::text, 2, '0'), '견본직급', '여', (array['ski', 'rest'])[1 + k % 2]); end loop;
  for k in 1..no loop i := i + 1;
    insert into public.people (dept, name, title, gender, activity) values ('견본지원부', '견본' || lpad(i::text, 2, '0'), '견본직급', '여', (array['ski', 'rest'])[1 + k % 2]); end loop;
  delete from public.config where key in ('room_exec', 'room_design_dept');
  if p_cfg then
    insert into public.config (key, value)
    values ('room_exec', (select coalesce(json_agg(id order by id), '[]')::text from public.people where title = '견본임원')),
           ('room_design_dept', '견본디자인부');
  end if;
  truncate public.people_log;
end $$;

-- 결과: r.ros = 시작 상황마다 명단(성별·임원·디자인·스키·먼저 넣은 방), r.res = 판마다 사람별 방
create table if not exists r.ros (scn text, id bigint, gender text, ex boolean, design boolean, ski boolean, pre text);
create table if not exists r.res (scn text, run int, id bigint, room text);

-- runs 번 되풀이(판마다 커밋). 판마다 방을 모두 비우고 pre({"이름": "방"})를 먼저 넣은 뒤:
--   'pick' = 방 없는 사람을 무작위 순서로 한 명씩 pick_room (참가자·발표용 화면과 같음)
--   'half' = 그 가운데 절반만 pick_room 하고 끊었다가 admin_shuffle('room','fill') 로 나머지
--   'fill'·'all' = admin_shuffle('room', 그 방식) 한 번
create or replace procedure r.sim(p_code text, scn text, mode text, runs int, pre jsonb)
language plpgsql as $$
declare k int; x record; o int; nfree int;
begin
  delete from r.ros where r.ros.scn = sim.scn;
  delete from r.res where r.res.scn = sim.scn;
  update public.people set room = null where room is not null;
  if pre is not null then
    update public.people p set room = e.value from jsonb_each_text(pre) e where p.name = e.key;
  end if;
  insert into r.ros
  select scn, p.id, p.gender, p.id = any (coalesce(public.room_exec_ids(), '{}')), p.dept = public.room_design_dept(),
         coalesce(p.activity = 'ski', false), p.room
  from public.people p;
  commit;
  for k in 1..runs loop
    update public.people set room = null where room is not null;
    if pre is not null then
      update public.people p set room = e.value from jsonb_each_text(pre) e where p.name = e.key;
    end if;
    if mode in ('pick', 'half') then
      select count(*) into nfree from public.people where room is null and gender is not null;
      o := 0;
      for x in select dept, name from public.people where room is null and gender is not null order by random() loop
        o := o + 1;
        exit when mode = 'half' and o > nfree / 2;
        perform public.pick_room(x.dept, x.name);
      end loop;
      if mode = 'half' then perform public.admin_shuffle(p_code, 'room', 'fill'); end if;
    else
      perform public.admin_shuffle(p_code, 'room', mode);
    end if;
    insert into r.res select scn, k, p.id, p.room from public.people p;
    commit;
  end loop;
  truncate public.people_log;
  commit;
end $$;

revoke all on all functions in schema r from public;
revoke all on all procedures in schema r from public;
