-- Baseline schema for the booking workflow. Existing category rows are not overwritten.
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
on conflict (slug) do nothing;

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
grant select on public.room_types to service_role;
grant select, insert, update on public.reservations to service_role;
