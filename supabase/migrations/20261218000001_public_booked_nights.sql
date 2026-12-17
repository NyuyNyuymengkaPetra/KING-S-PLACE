-- Show guests which nights are already taken: for each active lodging, list
-- the nights in the next 30 days that have at least one unit booked
-- (pending or confirmed), with how many units remain.
drop function if exists public.get_public_rooms();

create function public.get_public_rooms()
returns table (
    slug text, name text, description text, capacity integer,
    price_per_night numeric, currency text, image_url text,
    available_tonight integer, booked_nights jsonb
)
language sql stable security definer set search_path = public, pg_temp
as $$
    select rt.slug, rt.name, rt.description, rt.capacity,
        rt.price_per_night, rt.currency, rt.image_url,
        greatest(rt.capacity - coalesce((
            select count(*)::integer from public.reservations r
            where r.room_type_slug = rt.slug and r.status in ('pending', 'confirmed')
              and r.check_in <= current_date and r.check_out > current_date
        ), 0), 0)::integer,
        coalesce((
            select jsonb_agg(jsonb_build_object('date', n.night, 'available', greatest(rt.capacity - n.taken, 0))
                             order by n.night)
            from (
                select d::date as night,
                    (select count(*)::integer from public.reservations r
                     where r.room_type_slug = rt.slug and r.status in ('pending', 'confirmed')
                       and r.check_in <= d::date and r.check_out > d::date) as taken
                from generate_series(current_date, current_date + 29, interval '1 day') d
            ) n
            where n.taken > 0
        ), '[]'::jsonb)
    from public.room_types rt
    where rt.is_active
    order by rt.sort_order, rt.name;
$$;

revoke all on function public.get_public_rooms() from public, anon, authenticated;
grant execute on function public.get_public_rooms() to service_role;
