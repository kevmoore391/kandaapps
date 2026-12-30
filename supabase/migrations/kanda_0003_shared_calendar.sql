-- Shared calendar: kandaapps.com/calendar
--
-- Lives in the sidekick-trainer project, beside Orka and Shiftling.
--
-- No accounts. The link is the only way in: it carries a secret, and we keep only
-- a hash of it. A browser proves which marks are its own with a random key, kept
-- as a hash that differs for each calendar, so marks in two calendars can't be
-- tied to one person.
--
-- The tables are in a schema the API doesn't serve, with no policies and no
-- grants. The page only ever calls the five functions at the end.

create schema shared_calendar;
revoke all on schema shared_calendar from public;

create table shared_calendar.calendars (
  id         uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  -- Whoever made it. Only they can delete the whole calendar.
  maker      bytea not null,
  -- Times are clock times in this zone, the same for everyone who looks.
  zone       text not null check (zone ~ '^[A-Za-z0-9_+/-]{1,64}$'),
  -- Goes up with each change, so a page that is up to date is sent nothing.
  revision   bigint not null default 1,
  created_at timestamptz not null default now(),
  opened_on  date not null default current_date
);
create index on shared_calendar.calendars (created_at);
create index on shared_calendar.calendars (opened_on);

create table shared_calendar.marks (
  calendar_id uuid not null references shared_calendar.calendars on delete cascade,
  person      bytea not null,
  starts_at   timestamp not null,
  ends_at     timestamp not null,
  status      text not null check (status in ('free', 'maybe', 'busy')),
  -- One person's marks never overlap: see shared_calendar_mark().
  primary key (calendar_id, person, starts_at),
  check (ends_at > starts_at)
);

alter table shared_calendar.calendars enable row level security;
alter table shared_calendar.marks     enable row level security;
revoke all on all tables in schema shared_calendar from public, anon, authenticated;

-- ---- Helpers, not callable from outside -----------------------------------

create function shared_calendar.person(p_calendar uuid, p_key text)
returns bytea language plpgsql immutable set search_path = '' as $$
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{24,64}$' then
    raise exception 'bad_key';
  end if;
  return sha256(convert_to(p_calendar::text || p_key, 'UTF8'));
end $$;

-- A calendar nobody has opened for a year is gone, even before it is cleared out.
create function shared_calendar.find(p_token text)
returns uuid language sql stable set search_path = '' as $$
  select id from shared_calendar.calendars
    where token_hash = sha256(convert_to(p_token, 'UTF8'))
      and opened_on > current_date - 365;
$$;

-- Everything the page shows. Says which marks are the caller's, and nothing
-- about whose the others are.
create function shared_calendar.state(p_calendar uuid, p_person bytea)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'zone', c.zone,
    'revision', c.revision,
    'maker', c.maker = p_person,
    'marks', coalesce((
      select jsonb_agg(jsonb_build_object(
          's', m.starts_at, 'e', m.ends_at, 'status', m.status,
          'mine', m.person = p_person)
        order by m.starts_at, m.ends_at, m.status)
      from shared_calendar.marks m where m.calendar_id = c.id), '[]'::jsonb))
  from shared_calendar.calendars c where c.id = p_calendar;
$$;

-- ---- What the page calls --------------------------------------------------

-- Makes a calendar and returns the secret for its link, which is not kept.
create function public.shared_calendar_create(p_key text, p_zone text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  secret text := translate(
    encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
  cal    uuid := gen_random_uuid();
begin
  -- Clear out what nobody uses: a year unopened, or a month if it is empty.
  delete from shared_calendar.calendars where id in (
    select c.id from shared_calendar.calendars c
      where c.opened_on <= current_date - 365
         or (c.opened_on <= current_date - 30 and not exists (
              select 1 from shared_calendar.marks m where m.calendar_id = c.id))
      limit 200);
  -- Anyone can call this, so stop a flood from filling a database other apps use.
  if (select count(*) from shared_calendar.calendars
        where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'too_many_calendars';
  end if;
  insert into shared_calendar.calendars (id, token_hash, maker, zone)
    values (cal, sha256(convert_to(secret, 'UTF8')),
            shared_calendar.person(cal, p_key), p_zone);
  return secret;
end $$;

-- The calendar, or null if there isn't one. If the page already has the latest
-- [p_revision], only the revision comes back.
create function public.shared_calendar_open(p_token text, p_key text, p_revision bigint default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cal uuid := shared_calendar.find(p_token);
  rev bigint;
begin
  if cal is null then
    return null;
  end if;
  update shared_calendar.calendars set opened_on = current_date
    where id = cal and opened_on < current_date;
  select revision into rev from shared_calendar.calendars where id = cal;
  if rev = p_revision then
    return jsonb_build_object('revision', rev);
  end if;
  return shared_calendar.state(cal, shared_calendar.person(cal, p_key));
end $$;

-- Sets the caller's own marks over [p_ranges] ([{"s": …, "e": …}]) to
-- [p_status], or clears them if it is null. Nobody else's marks change.
create function public.shared_calendar_mark(
  p_token text, p_key text, p_ranges jsonb, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cal uuid := shared_calendar.find(p_token);
  me  bytea;
  r   record;
  s   timestamp;
  e   timestamp;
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
    s := r.s;
    e := r.e;
    if s is null or e is null or e <= s or e - s > interval '62 days'
       or date_bin('30 minutes', s, timestamp '2000-01-01') <> s
       or date_bin('30 minutes', e, timestamp '2000-01-01') <> e
       or s < now() at time zone 'UTC' - interval '2 days'
       or e > now() at time zone 'UTC' + interval '3 years' then
      raise exception 'bad_range';
    end if;

    -- Cut a hole in what is there: one mark across it becomes two.
    insert into shared_calendar.marks
      select m.calendar_id, m.person, e, m.ends_at, m.status
        from shared_calendar.marks m
        where m.calendar_id = cal and m.person = me and m.starts_at < s and m.ends_at > e;
    update shared_calendar.marks m set ends_at = s
      where m.calendar_id = cal and m.person = me and m.starts_at < s and m.ends_at > s;
    delete from shared_calendar.marks m
      where m.calendar_id = cal and m.person = me and m.starts_at >= s and m.ends_at <= e;
    update shared_calendar.marks m set starts_at = e
      where m.calendar_id = cal and m.person = me
        and m.starts_at >= s and m.starts_at < e and m.ends_at > e;

    if p_status is not null then
      -- Join up with the same mark on either side.
      with beside as (
        delete from shared_calendar.marks m
          where m.calendar_id = cal and m.person = me and m.status = p_status
            and (m.ends_at = s or m.starts_at = e)
          returning m.starts_at, m.ends_at)
      select least(s, min(b.starts_at)), greatest(e, max(b.ends_at)) into s, e from beside b;
      insert into shared_calendar.marks values (cal, me, s, e, p_status);
    end if;
  end loop;

  if (select count(*) from shared_calendar.marks where calendar_id = cal) > 2000 then
    raise exception 'calendar_full';
  end if;
  return shared_calendar.state(cal, me);
end $$;

-- Takes away every mark the caller made here, past ones too.
create function public.shared_calendar_clear_mine(p_token text, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cal uuid := shared_calendar.find(p_token);
  me  bytea;
begin
  if cal is null then
    return null;
  end if;
  me := shared_calendar.person(cal, p_key);
  update shared_calendar.calendars set revision = revision + 1 where id = cal;
  delete from shared_calendar.marks where calendar_id = cal and person = me;
  return shared_calendar.state(cal, me);
end $$;

-- Deletes the calendar and everyone's marks. Only for whoever made it.
create function public.shared_calendar_delete(p_token text, p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  cal uuid := shared_calendar.find(p_token);
begin
  delete from shared_calendar.calendars
    where id = cal and maker = shared_calendar.person(cal, p_key);
  return found;
end $$;

-- New functions can be called by anyone until told otherwise.
revoke execute on all functions in schema shared_calendar from public, anon, authenticated;
revoke execute on function
  public.shared_calendar_create(text, text),
  public.shared_calendar_open(text, text, bigint),
  public.shared_calendar_mark(text, text, jsonb, text),
  public.shared_calendar_clear_mine(text, text),
  public.shared_calendar_delete(text, text)
  from public, authenticated;
grant execute on function
  public.shared_calendar_create(text, text),
  public.shared_calendar_open(text, text, bigint),
  public.shared_calendar_mark(text, text, jsonb, text),
  public.shared_calendar_clear_mine(text, text),
  public.shared_calendar_delete(text, text)
  to anon;
