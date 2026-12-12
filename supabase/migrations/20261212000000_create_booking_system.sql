create table if not exists public.room_types (
    slug text primary key,
    name text not null,
    description text not null default '',
    capacity integer not null check (capacity > 0),
    sort_order integer not null default 0,
    is_active boolean not null default true
);

insert into public.room_types (slug, name, description, capacity, sort_order)
values
    ('large-apartment', 'Large Apartment', 'Big parlour, two bedrooms, two toilets, and a fully equipped kitchen.', 2, 1),
    ('smaller-apartment', 'Smaller Apartment', 'Smaller apartment.', 2, 2),
    ('studio', 'Studio', 'One bedroom, parlour, and a fully equipped kitchen.', 1, 3),
    ('single-room', 'Single Room', 'Single room with kitchen and toilet.', 2, 4)
on conflict (slug) do update set
    name = excluded.name,
    description = excluded.description,
    capacity = excluded.capacity,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;

create table if not exists public.reservations (
    id uuid primary key default gen_random_uuid(),
    idempotency_key uuid not null unique,
    approval_token_hash text not null unique check (char_length(approval_token_hash) = 64),
    room_type_slug text not null references public.room_types(slug),
    full_name text not null check (char_length(full_name) between 2 and 120),
    email text not null check (char_length(email) between 3 and 254),
    phone text not null check (char_length(phone) between 5 and 40),
    check_in date not null,
    check_out date not null,
    message text not null default '' check (char_length(message) <= 2000),
    status text not null default 'pending'
        check (status in ('pending', 'confirmed', 'declined', 'cancelled')),
    created_at timestamptz not null default now(),
    check (check_out > check_in)
);

create index if not exists reservations_room_dates_idx
    on public.reservations (room_type_slug, check_in, check_out)
    where status in ('pending', 'confirmed');

alter table public.room_types enable row level security;
alter table public.reservations enable row level security;

revoke all on public.room_types from anon, authenticated;
revoke all on public.reservations from anon, authenticated;

create or replace function public.get_room_availability(
    p_check_in date,
    p_check_out date
)
returns table (
    slug text,
    name text,
    description text,
    capacity integer,
    available integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
    if p_check_in is null or p_check_out is null or p_check_in < current_date or p_check_out <= p_check_in then
        raise exception 'INVALID_DATES' using errcode = '22023';
    end if;

    return query
    select
        rt.slug,
        rt.name,
        rt.description,
        rt.capacity,
        greatest(rt.capacity - coalesce(occupied.units, 0), 0)::integer as available
    from public.room_types rt
    left join lateral (
        select count(*)::integer as units
        from public.reservations r
        where r.room_type_slug = rt.slug
          and r.status in ('pending', 'confirmed')
          and r.check_in < p_check_out
          and r.check_out > p_check_in
    ) occupied on true
    where rt.is_active
    order by rt.sort_order;
end;
$$;

create or replace function public.create_reservation_request(
    p_idempotency_key uuid,
    p_room_type_slug text,
    p_full_name text,
    p_email text,
    p_phone text,
    p_check_in date,
    p_check_out date,
    p_message text,
    p_approval_token_hash text
)
returns table (
    reservation_id uuid,
    created_at timestamptz,
    is_new boolean,
    room_name text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_room public.room_types%rowtype;
    v_existing_id uuid;
    v_created_at timestamptz;
    v_occupied integer;
begin
    if p_idempotency_key is null
       or p_full_name is null or char_length(btrim(p_full_name)) not between 2 and 120
       or p_email is null or char_length(btrim(p_email)) not between 3 and 254
       or p_phone is null or char_length(btrim(p_phone)) not between 5 and 40
       or p_message is not null and char_length(p_message) > 2000
       or p_approval_token_hash is null or char_length(p_approval_token_hash) <> 64
       or p_check_in is null or p_check_out is null
       or p_check_in < current_date or p_check_out <= p_check_in then
        raise exception 'INVALID_RESERVATION' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text, 0));

    select r.id, r.created_at, rt.name
    into v_existing_id, v_created_at, v_room.name
    from public.reservations r
    join public.room_types rt on rt.slug = r.room_type_slug
    where r.idempotency_key = p_idempotency_key;

    if found then
        return query select v_existing_id, v_created_at, false, v_room.name;
        return;
    end if;

    select *
    into v_room
    from public.room_types rt
    where rt.slug = p_room_type_slug and rt.is_active
    for update;

    if not found then
        raise exception 'ROOM_TYPE_NOT_FOUND' using errcode = '22023';
    end if;

    select count(*)::integer
    into v_occupied
    from public.reservations r
    where r.room_type_slug = p_room_type_slug
      and r.status in ('pending', 'confirmed')
      and r.check_in < p_check_out
      and r.check_out > p_check_in;

    if v_occupied >= v_room.capacity then
        raise exception 'ROOM_NOT_AVAILABLE' using errcode = 'P0001';
    end if;

    insert into public.reservations as inserted (
        idempotency_key,
        approval_token_hash,
        room_type_slug,
        full_name,
        email,
        phone,
        check_in,
        check_out,
        message
    )
    values (
        p_idempotency_key,
        p_approval_token_hash,
        p_room_type_slug,
        btrim(p_full_name),
        btrim(p_email),
        btrim(p_phone),
        p_check_in,
        p_check_out,
        coalesce(p_message, '')
    )
    returning inserted.id, inserted.created_at
    into v_existing_id, v_created_at;

    return query select v_existing_id, v_created_at, true, v_room.name;
end;
$$;

create or replace function public.update_reservation_status(
    p_reservation_id uuid,
    p_approval_token_hash text,
    p_decision text
)
returns table (
    guest_email text,
    guest_name text,
    room_name text,
    check_in date,
    check_out date,
    new_status text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_room_type_slug text;
    v_check_in date;
    v_guest_email text;
    v_guest_name text;
    v_room_name text;
    v_check_out date;
    v_new_status text;
begin
    if p_decision not in ('confirmed', 'declined') then
        raise exception 'INVALID_DECISION' using errcode = '22023';
    end if;

    select r.room_type_slug, r.check_in
    into v_room_type_slug, v_check_in
    from public.reservations r
    where r.id = p_reservation_id
      and r.approval_token_hash = p_approval_token_hash
      and r.status = 'pending';

    if not found then
        raise exception 'REQUEST_NOT_PENDING' using errcode = 'P0001';
    end if;

    if p_decision = 'confirmed' and v_check_in < current_date then
        raise exception 'REQUEST_EXPIRED' using errcode = 'P0001';
    end if;

    perform 1
    from public.room_types rt
    where rt.slug = v_room_type_slug
    for update;

    update public.reservations r
    set status = p_decision
    where r.id = p_reservation_id
      and r.approval_token_hash = p_approval_token_hash
      and r.status = 'pending'
    returning
        r.email,
        r.full_name,
        (select rt.name from public.room_types rt where rt.slug = r.room_type_slug),
        r.check_in,
        r.check_out,
        r.status
    into
        v_guest_email,
        v_guest_name,
        v_room_name,
        v_check_in,
        v_check_out,
        v_new_status;

    if not found then
        raise exception 'REQUEST_NOT_PENDING' using errcode = 'P0001';
    end if;

    return query
    select v_guest_email, v_guest_name, v_room_name, v_check_in, v_check_out, v_new_status;
end;
$$;

revoke all on function public.get_room_availability(date, date) from public, anon, authenticated;
revoke all on function public.create_reservation_request(uuid, text, text, text, text, date, date, text, text) from public, anon, authenticated;
revoke all on function public.update_reservation_status(uuid, text, text) from public, anon, authenticated;
grant select on public.room_types to service_role;
grant execute on function public.get_room_availability(date, date) to service_role;
grant execute on function public.create_reservation_request(uuid, text, text, text, text, date, date, text, text) to service_role;
grant execute on function public.update_reservation_status(uuid, text, text) to service_role;
