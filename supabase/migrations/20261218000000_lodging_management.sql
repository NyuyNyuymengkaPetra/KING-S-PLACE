-- Lodging management: prices, photos, admin editing, public listing and a
-- business summary for the admin dashboard. All access still goes through the
-- booking Edge Function (service_role); anonymous clients get nothing directly.

alter table public.room_types
    add column if not exists price_per_night numeric(12, 2) check (price_per_night is null or price_per_night >= 0),
    add column if not exists currency text not null default 'XAF' check (char_length(currency) between 1 and 8),
    add column if not exists image_url text check (image_url is null or char_length(image_url) <= 1000),
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists updated_at timestamptz not null default now();

-- Photos for the original four lodgings, served from the website itself.
update public.room_types set image_url = 'Images/bigappartment.jpeg' where slug = 'large-apartment' and image_url is null;
update public.room_types set image_url = 'Images/bed.jpeg' where slug = 'smaller-apartment' and image_url is null;
update public.room_types set image_url = 'Images/2bedroom.jpeg' where slug = 'studio' and image_url is null;
update public.room_types set image_url = 'Images/room.jpeg' where slug = 'single-room' and image_url is null;

grant select, insert, update on public.room_types to service_role;

-- Keep the price a guest was quoted with their booking, so revenue figures stay
-- right when prices change later.
alter table public.reservations
    add column if not exists nightly_rate numeric(12, 2);

create or replace function public.set_reservation_nightly_rate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
    if new.nightly_rate is null then
        select rt.price_per_night into new.nightly_rate
        from public.room_types rt where rt.slug = new.room_type_slug;
    end if;
    return new;
end;
$$;

drop trigger if exists reservations_set_nightly_rate on public.reservations;
create trigger reservations_set_nightly_rate
    before insert on public.reservations
    for each row execute function public.set_reservation_nightly_rate();

-- Public listing: active lodgings with how many units are free tonight.
create or replace function public.get_public_rooms()
returns table (
    slug text, name text, description text, capacity integer,
    price_per_night numeric, currency text, image_url text, available_tonight integer
)
language sql stable security definer set search_path = public, pg_temp
as $$
    select rt.slug, rt.name, rt.description, rt.capacity,
        rt.price_per_night, rt.currency, rt.image_url,
        greatest(rt.capacity - coalesce((
            select count(*)::integer from public.reservations r
            where r.room_type_slug = rt.slug and r.status in ('pending', 'confirmed')
              and r.check_in <= current_date and r.check_out > current_date
        ), 0), 0)::integer
    from public.room_types rt
    where rt.is_active
    order by rt.sort_order, rt.name;
$$;

-- Admin: create or update a lodging. A null slug creates a new one.
create or replace function public.admin_save_room_type(
    p_slug text, p_name text, p_description text, p_capacity integer,
    p_price_per_night numeric, p_currency text, p_image_url text,
    p_is_active boolean, p_sort_order integer
)
returns setof public.room_types
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
    v_base text;
    v_slug text;
    v_n integer := 1;
begin
    if p_name is null or char_length(btrim(p_name)) not between 2 and 80
       or char_length(coalesce(p_description, '')) > 1000
       or p_capacity is null or p_capacity not between 1 and 100
       or (p_price_per_night is not null and p_price_per_night < 0)
       or p_currency is null or char_length(btrim(p_currency)) not between 1 and 8 then
        raise exception 'INVALID_ROOM_TYPE' using errcode = '22023';
    end if;

    if p_slug is null then
        v_base := trim(both '-' from regexp_replace(lower(btrim(p_name)), '[^a-z0-9]+', '-', 'g'));
        if v_base = '' then v_base := 'lodging'; end if;
        v_slug := v_base;
        while exists (select 1 from public.room_types where slug = v_slug) loop
            v_n := v_n + 1;
            v_slug := v_base || '-' || v_n;
        end loop;
        insert into public.room_types (slug, name, description, capacity, price_per_night,
            currency, image_url, is_active, sort_order)
        values (v_slug, btrim(p_name), coalesce(btrim(p_description), ''), p_capacity, p_price_per_night,
            upper(btrim(p_currency)), nullif(btrim(p_image_url), ''), coalesce(p_is_active, true),
            coalesce(p_sort_order, (select coalesce(max(sort_order), 0) + 1 from public.room_types)));
    else
        v_slug := p_slug;
        update public.room_types set
            name = btrim(p_name),
            description = coalesce(btrim(p_description), ''),
            capacity = p_capacity,
            price_per_night = p_price_per_night,
            currency = upper(btrim(p_currency)),
            image_url = nullif(btrim(p_image_url), ''),
            is_active = coalesce(p_is_active, is_active),
            sort_order = coalesce(p_sort_order, sort_order),
            updated_at = now()
        where slug = p_slug;
        if not found then raise exception 'ROOM_TYPE_NOT_FOUND' using errcode = '22023'; end if;
    end if;
    return query select * from public.room_types where slug = v_slug;
end;
$$;

-- Admin dashboard summary as one JSON document.
create or replace function public.admin_dashboard_summary()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
    with stays as (
        select r.*, (r.check_out - r.check_in) as nights,
            coalesce(r.nightly_rate, rt.price_per_night) as rate,
            rt.name as room_name, rt.currency
        from public.reservations r join public.room_types rt on rt.slug = r.room_type_slug
    ),
    month_bounds as (
        select date_trunc('month', current_date)::date as m_start,
               (date_trunc('month', current_date) + interval '1 month')::date as m_end
    )
    select jsonb_build_object(
        'today', current_date,
        'counts', jsonb_build_object(
            'pending', (select count(*) from stays where status = 'pending'),
            'confirmed', (select count(*) from stays where status = 'confirmed'),
            'declined', (select count(*) from stays where status = 'declined'),
            'last30days', (select count(*) from stays where created_at >= now() - interval '30 days')
        ),
        'tonight', jsonb_build_object(
            'occupiedUnits', (select count(*) from stays where status = 'confirmed'
                and check_in <= current_date and check_out > current_date),
            'heldUnits', (select count(*) from stays where status = 'pending'
                and check_in <= current_date and check_out > current_date),
            'totalUnits', (select coalesce(sum(capacity), 0) from public.room_types where is_active),
            'arrivals', (select count(*) from stays where status = 'confirmed' and check_in = current_date),
            'departures', (select count(*) from stays where status = 'confirmed' and check_out = current_date)
        ),
        'revenue', jsonb_build_object(
            'currency', (select coalesce(mode() within group (order by currency), 'XAF') from public.room_types where is_active),
            'confirmedThisMonth', (select coalesce(sum(nights * rate), 0) from stays, month_bounds
                where status = 'confirmed' and check_in >= m_start and check_in < m_end),
            'confirmedUpcoming', (select coalesce(sum(nights * rate), 0) from stays
                where status = 'confirmed' and check_in >= current_date),
            'pendingValue', (select coalesce(sum(nights * rate), 0) from stays where status = 'pending'),
            'unpricedBookings', (select count(*) from stays where status in ('pending', 'confirmed') and rate is null)
        ),
        'upcoming', coalesce((select jsonb_agg(u order by u.check_in) from (
            select full_name, room_name, check_in, check_out, status, phone
            from stays where status in ('pending', 'confirmed')
              and check_in >= current_date and check_in < current_date + 14
            order by check_in limit 20) u), '[]'::jsonb),
        'rooms', coalesce((select jsonb_agg(x order by x.sort_order, x.name) from (
            select rt.slug, rt.name, rt.capacity, rt.price_per_night, rt.currency, rt.is_active, rt.sort_order,
                (select count(*) from stays s where s.room_type_slug = rt.slug and s.status = 'confirmed'
                    and s.check_in <= current_date and s.check_out > current_date) as booked_tonight,
                (select count(*) from stays s where s.room_type_slug = rt.slug and s.status = 'confirmed'
                    and s.check_in >= current_date) as upcoming_confirmed,
                (select count(*) from stays s where s.room_type_slug = rt.slug and s.status = 'pending') as pending
            from public.room_types rt) x), '[]'::jsonb)
    );
$$;

revoke all on function public.get_public_rooms() from public, anon, authenticated;
revoke all on function public.admin_save_room_type(text, text, text, integer, numeric, text, text, boolean, integer) from public, anon, authenticated;
revoke all on function public.admin_dashboard_summary() from public, anon, authenticated;
grant execute on function public.get_public_rooms() to service_role;
grant execute on function public.admin_save_room_type(text, text, text, integer, numeric, text, text, boolean, integer) to service_role;
grant execute on function public.admin_dashboard_summary() to service_role;

-- Public bucket for lodging photos. Uploads happen only through the Edge
-- Function with the service-role key; anyone may view the images.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-images', 'room-images', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
