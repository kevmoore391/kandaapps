-- Shared calendar: private links.
--
-- A private link carries a person's key for one calendar, so they can carry on
-- from another browser. If that browser already has marks of its own there, both
-- become one person's. Apply this before the page that uses it is published.

-- Sets one person's marks from [p_s] to [p_e] to [p_status], or clears them if it
-- is null. This was the middle of shared_calendar_mark(). The caller has already
-- changed the calendar's row, so only one change at a time gets here.
create function shared_calendar.put(p_calendar uuid, p_person bytea, p_s timestamp, p_e timestamp, p_status text)
returns void language plpgsql set search_path = '' as $$
declare
  s timestamp := p_s;
  e timestamp := p_e;
begin
  -- Cut a hole in what is there: one mark across it becomes two.
  insert into shared_calendar.marks
    select m.calendar_id, m.person, e, m.ends_at, m.status
      from shared_calendar.marks m
      where m.calendar_id = p_calendar and m.person = p_person and m.starts_at < s and m.ends_at > e;
  update shared_calendar.marks m set ends_at = s
    where m.calendar_id = p_calendar and m.person = p_person and m.starts_at < s and m.ends_at > s;
  delete from shared_calendar.marks m
    where m.calendar_id = p_calendar and m.person = p_person and m.starts_at >= s and m.ends_at <= e;
  update shared_calendar.marks m set starts_at = e
    where m.calendar_id = p_calendar and m.person = p_person
      and m.starts_at >= s and m.starts_at < e and m.ends_at > e;

  if p_status is not null then
    -- Join up with the same mark on either side.
    with beside as (
      delete from shared_calendar.marks m
        where m.calendar_id = p_calendar and m.person = p_person and m.status = p_status
          and (m.ends_at = s or m.starts_at = e)
        returning m.starts_at, m.ends_at)
    select least(s, min(b.starts_at)), greatest(e, max(b.ends_at)) into s, e from beside b;
    insert into shared_calendar.marks values (p_calendar, p_person, s, e, p_status);
  end if;
end $$;

-- As before, with its middle moved to put().
create or replace function public.shared_calendar_mark(
  p_token text, p_key text, p_ranges jsonb, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cal uuid := shared_calendar.find(p_token);
  me  bytea;
  r   record;
begin
  if cal is null then
    return null;
  end if;
  me := shared_calendar.person(cal, p_key);
  if p_status is not null and p_status not in ('free', 'maybe', 'busy') then
    raise exception 'bad_status';
  end if;
  if p_ranges is null or jsonb_typeof(p_ranges) <> 'array'
     or jsonb_array_length(p_ranges) not between 1 and 62 then
    raise exception 'bad_range';
  end if;
  -- One change at a time in each calendar, so marks can't end up overlapping.
  update shared_calendar.calendars set revision = revision + 1 where id = cal;

  for r in select * from jsonb_to_recordset(p_ranges) as x(s timestamp, e timestamp) loop
    if r.s is null or r.e is null or r.e <= r.s or r.e - r.s > interval '62 days'
       or date_bin('30 minutes', r.s, timestamp '2000-01-01') <> r.s
       or date_bin('30 minutes', r.e, timestamp '2000-01-01') <> r.e
       or r.s < now() at time zone 'UTC' - interval '2 days'
       or r.e > now() at time zone 'UTC' + interval '3 years' then
      raise exception 'bad_range';
    end if;
    perform shared_calendar.put(cal, me, r.s, r.e, p_status);
  end loop;

  if (select count(*) from shared_calendar.marks where calendar_id = cal) > 2000 then
    raise exception 'calendar_full';
  end if;
  return shared_calendar.state(cal, me);
end $$;

-- Makes two people one: everything [p_other] has here becomes [p_key]'s, and
-- where both marked the same time, [p_other]'s mark stays. Whoever calls it holds
-- both keys, so both are theirs.
create function public.shared_calendar_join(p_token text, p_key text, p_other text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cal   uuid := shared_calendar.find(p_token);
  me    bytea;
  other bytea;
  r     record;
begin
  if cal is null then
    return null;
  end if;
  me := shared_calendar.person(cal, p_key);
  other := shared_calendar.person(cal, p_other);
  if me <> other then
    update shared_calendar.calendars
      set revision = revision + 1, maker = case when maker = other then me else maker end
      where id = cal;
    for r in delete from shared_calendar.marks m where m.calendar_id = cal and m.person = other
        returning m.starts_at, m.ends_at, m.status loop
      perform shared_calendar.put(cal, me, r.starts_at, r.ends_at, r.status);
    end loop;
  end if;
  return shared_calendar.state(cal, me);
end $$;

revoke execute on function shared_calendar.put(uuid, bytea, timestamp, timestamp, text) from public, anon, authenticated;
revoke execute on function public.shared_calendar_join(text, text, text) from public, authenticated;
grant execute on function public.shared_calendar_join(text, text, text) to anon;
