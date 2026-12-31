-- Shared calendar: a name its maker can give it, such as "Summer trip".
--
-- Everyone with the link sees the name. The page works with or without this
-- migration, so apply it before or after the page is published.

alter table shared_calendar.calendars
  add column name text check (char_length(name) between 1 and 40 and name !~ '[[:cntrl:]]');

-- As before, with the name.
create or replace function shared_calendar.state(p_calendar uuid, p_person bytea)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'zone', c.zone,
    'name', c.name,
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

-- Names the calendar, or takes its name away if [p_name] is empty. Only for
-- whoever made it.
create function public.shared_calendar_rename(p_token text, p_key text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cal   uuid := shared_calendar.find(p_token);
  me    bytea;
  clean text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  if cal is null then
    return null;
  end if;
  me := shared_calendar.person(cal, p_key);
  if char_length(clean) > 40 or clean ~ '[[:cntrl:]]' then
    raise exception 'bad_name';
  end if;
  update shared_calendar.calendars set name = clean, revision = revision + 1
    where id = cal and maker = me;
  if not found then
    raise exception 'not_maker';
  end if;
  return shared_calendar.state(cal, me);
end $$;

revoke execute on function public.shared_calendar_rename(text, text, text) from public, authenticated;
grant execute on function public.shared_calendar_rename(text, text, text) to anon;
