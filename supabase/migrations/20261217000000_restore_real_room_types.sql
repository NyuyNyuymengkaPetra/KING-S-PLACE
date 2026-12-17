-- The public site offers the four real room types again. The feature-based
-- options added in 20261215000000 are retired (kept, not deleted, so any
-- existing reservations that reference them stay valid).
update public.room_types
set is_active = false
where slug in ('two-bedrooms', 'big-parlour', 'fully-equipped-kitchen');

update public.room_types
set is_active = true
where slug in ('large-apartment', 'smaller-apartment', 'studio', 'single-room');

-- The smaller apartments share the large apartments' layout, only smaller.
update public.room_types
set description = 'Same layout as the Large Apartment in a smaller size: parlour, two bedrooms, two toilets, and a fully equipped kitchen.'
where slug = 'smaller-apartment';
