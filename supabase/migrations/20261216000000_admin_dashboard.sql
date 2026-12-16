-- Add an atomic admin decision RPC. The Edge Function validates Supabase Auth
-- identity against the server-side ADMIN_EMAILS allowlist before calling it.
-- Reservation rows and existing approval-token workflow remain unchanged.
create or replace function public.admin_update_reservation_status(
    p_reservation_id uuid,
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
    v_check_out date;
    v_capacity integer;
    v_occupied integer;
    v_guest_email text;
    v_guest_name text;
    v_room_name text;
    v_new_status text;
begin
    if p_decision not in ('confirmed', 'declined') then
        raise exception 'INVALID_DECISION' using errcode = '22023';
    end if;

    select r.room_type_slug, r.check_in, r.check_out
    into v_room_type_slug, v_check_in, v_check_out
    from public.reservations r
    where r.id = p_reservation_id and r.status = 'pending';
    if not found then
        raise exception 'REQUEST_NOT_PENDING' using errcode = 'P0001';
    end if;

    -- Serialize confirmations with booking creation for this accommodation.
    select rt.capacity into v_capacity
    from public.room_types rt
    where rt.slug = v_room_type_slug
    for update;
    if not found then
        raise exception 'ROOM_TYPE_NOT_FOUND' using errcode = '22023';
    end if;

    select r.check_in, r.check_out
    into v_check_in, v_check_out
    from public.reservations r
    where r.id = p_reservation_id and r.status = 'pending'
    for update;
    if not found then
        raise exception 'REQUEST_NOT_PENDING' using errcode = 'P0001';
    end if;

    if p_decision = 'confirmed' then
        if v_check_in < current_date then
            raise exception 'REQUEST_EXPIRED' using errcode = 'P0001';
        end if;

        select count(*)::integer into v_occupied
        from public.reservations r
        where r.room_type_slug = v_room_type_slug
          and r.id <> p_reservation_id
          and r.status in ('pending', 'confirmed')
          and r.check_in < v_check_out
          and r.check_out > v_check_in;
        if v_occupied >= v_capacity then
            raise exception 'ROOM_NOT_AVAILABLE' using errcode = 'P0001';
        end if;
    end if;

    update public.reservations r
    set status = p_decision
    where r.id = p_reservation_id and r.status = 'pending'
    returning r.email, r.full_name,
        (select rt.name from public.room_types rt where rt.slug = r.room_type_slug),
        r.check_in, r.check_out, r.status
    into v_guest_email, v_guest_name, v_room_name, v_check_in, v_check_out, v_new_status;
    if not found then
        raise exception 'REQUEST_NOT_PENDING' using errcode = 'P0001';
    end if;

    return query
    select v_guest_email, v_guest_name, v_room_name, v_check_in, v_check_out, v_new_status;
end;
$$;

revoke all on function public.admin_update_reservation_status(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_update_reservation_status(uuid, text) to service_role;
