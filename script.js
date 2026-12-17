const header = document.querySelector('.site-header');
const menuToggle = document.querySelector('.menu-toggle');
const navLinks = document.querySelector('.nav-links');

window.addEventListener('scroll', () => {
    header?.classList.toggle('scrolled', window.scrollY > 24);
}, { passive: true });

menuToggle?.addEventListener('click', () => {
    const isOpen = menuToggle.classList.toggle('open');
    navLinks?.classList.toggle('open', isOpen);
    menuToggle.setAttribute('aria-expanded', String(isOpen));
    menuToggle.setAttribute('aria-label', isOpen ? 'Close navigation' : 'Open navigation');
});

navLinks?.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => {
        navLinks.classList.remove('open');
        menuToggle?.classList.remove('open');
        menuToggle?.setAttribute('aria-expanded', 'false');
        menuToggle?.setAttribute('aria-label', 'Open navigation');
    });
});

const observedSections = document.querySelectorAll('main section[id]');
const navItems = document.querySelectorAll('.nav-links a');
if ('IntersectionObserver' in window) {
    const sectionObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                navItems.forEach(item => {
                    item.classList.toggle('active', item.getAttribute('href') === `#${entry.target.id}`);
                });
            }
        });
    }, { rootMargin: '-35% 0px -55% 0px' });
    observedSections.forEach(section => sectionObserver.observe(section));

    const revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('visible');
                revealObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(element => revealObserver.observe(element));
} else {
    document.querySelectorAll('.reveal').forEach(element => element.classList.add('visible'));
}

const checkin = document.querySelector('#checkin');
const checkout = document.querySelector('#checkout');
const today = new Date();
const toDateValue = date => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

if (checkin && checkout) {
    checkin.min = toDateValue(today);
    checkout.min = toDateValue(today);

    checkin.addEventListener('change', () => {
        if (!checkin.value) return;
        const nextDay = new Date(`${checkin.value}T00:00:00`);
        nextDay.setDate(nextDay.getDate() + 1);
        checkout.min = toDateValue(nextDay);
        if (!checkout.value || checkout.value < checkout.min) checkout.value = checkout.min;
    });
}

// Lodgings: load from the booking service so admins can add lodgings, prices
// and photos without editing the page. The static cards in index.html remain
// as a fallback when the service cannot be reached.
const siteConfig = window.KINGS_PLACE_CONFIG || {};
const siteBookingUrl = siteConfig.supabaseUrl
    ? `${siteConfig.supabaseUrl.replace(/\/$/, '')}/functions/v1/booking`
    : '';
const apartmentGrid = document.querySelector('.apartment-grid');
const roomSelect = document.querySelector('#room');
const roomAvailabilityNote = document.querySelector('#room-availability');
let siteRooms = [];

const callBookingService = async payload => {
    const response = await fetch(siteBookingUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            apikey: siteConfig.supabaseAnonKey,
            Authorization: `Bearer ${siteConfig.supabaseAnonKey}`
        },
        body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'The booking service is unavailable.');
    return result;
};

const formatPrice = (amount, currency) => {
    if (amount === null || amount === undefined || amount === '') return '';
    const value = Number(amount);
    if (!Number.isFinite(value)) return '';
    const code = currency || 'XAF';
    const label = code === 'XAF' ? 'FCFA' : code;
    return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${label}`;
};

const renderRoomCards = rooms => {
    if (!apartmentGrid || !rooms.length) return;
    apartmentGrid.replaceChildren(...rooms.map((room, index) => {
        const card = document.createElement('article');
        card.className = 'apartment-card reveal visible';

        const imageWrap = document.createElement('div');
        imageWrap.className = 'card-image';
        const image = document.createElement('img');
        image.src = room.image_url || 'Images/main building.jpeg';
        image.alt = room.name;
        image.loading = 'lazy';
        imageWrap.append(image);
        if (room.available_tonight < room.capacity) {
            const badge = document.createElement('span');
            const full = room.available_tonight < 1;
            badge.className = full ? 'badge-booked' : 'badge-partial';
            badge.textContent = full ? 'Fully booked tonight' : `${room.available_tonight} of ${room.capacity} left tonight`;
            imageWrap.append(badge);
        }

        const body = document.createElement('div');
        body.className = 'card-body';
        const label = document.createElement('p');
        label.className = 'card-label';
        label.textContent = `Space ${String(index + 1).padStart(2, '0')}`;
        const title = document.createElement('h3');
        title.textContent = room.name;
        const text = document.createElement('p');
        text.className = 'card-text';
        const units = `${room.capacity} ${room.capacity === 1 ? 'unit' : 'units'}`;
        text.textContent = room.description ? `${units} · ${room.description}` : units;
        body.append(label, title, text);

        const booked = Array.isArray(room.booked_nights) ? room.booked_nights : [];
        if (booked.length) {
            const list = document.createElement('p');
            list.className = 'card-booked';
            const heading = document.createElement('strong');
            heading.textContent = 'Booked soon: ';
            list.append(heading);
            const shown = booked.slice(0, 6);
            shown.forEach((night, i) => {
                const chip = document.createElement('span');
                chip.className = night.available < 1 ? 'night-chip full' : 'night-chip';
                const date = new Date(`${night.date}T00:00:00`);
                const label = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
                chip.textContent = night.available < 1 ? `${label} · full` : `${label} · ${night.available} left`;
                list.append(chip);
            });
            if (booked.length > shown.length) list.append(` +${booked.length - shown.length} more`);
            body.append(list);
        }

        const price = formatPrice(room.price_per_night, room.currency);
        if (price) {
            const priceLine = document.createElement('p');
            priceLine.className = 'card-price';
            const strong = document.createElement('strong');
            strong.textContent = price;
            priceLine.append(strong, ' / night');
            body.append(priceLine);
        }

        const link = document.createElement('a');
        link.href = '#reserve';
        link.setAttribute('aria-label', `Reserve the ${room.name}`);
        link.append('Reserve this space ');
        const arrow = document.createElement('span');
        arrow.textContent = '→';
        link.append(arrow);
        link.addEventListener('click', () => {
            if (roomSelect && [...roomSelect.options].some(option => option.value === room.slug && !option.disabled)) {
                roomSelect.value = room.slug;
            }
        });
        body.append(link);

        card.append(imageWrap, body);
        return card;
    }));
};

const renderRoomOptions = (availability = null) => {
    if (!roomSelect || !siteRooms.length) return;
    const selected = roomSelect.value;
    const placeholder = new Option('Select a space', '', false, false);
    placeholder.disabled = true;
    const options = siteRooms.map(room => {
        const free = availability ? availability.get(room.slug) : undefined;
        const price = formatPrice(room.price_per_night, room.currency);
        let text = price ? `${room.name} — ${price} / night` : room.name;
        const full = free !== undefined && free < 1;
        if (full) text += ' (fully booked for these dates)';
        const option = new Option(text, room.slug);
        option.disabled = full;
        return option;
    });
    roomSelect.replaceChildren(placeholder, ...options);
    const keep = options.find(option => option.value === selected && !option.disabled);
    roomSelect.value = keep ? selected : '';
    if (!keep) placeholder.selected = true;
};

let availabilityRequest = 0;
const refreshAvailability = async () => {
    const checkinValue = document.querySelector('#checkin')?.value;
    const checkoutValue = document.querySelector('#checkout')?.value;
    if (!siteRooms.length || !checkinValue || !checkoutValue || checkoutValue <= checkinValue) return;
    const requestId = ++availabilityRequest;
    try {
        const result = await callBookingService({ action: 'availability', checkIn: checkinValue, checkOut: checkoutValue });
        if (requestId !== availabilityRequest) return;
        const map = new Map((result.availability || []).map(row => [row.slug, row.available]));
        renderRoomOptions(map);
        if (roomAvailabilityNote) {
            const fullCount = siteRooms.filter(room => map.get(room.slug) < 1).length;
            roomAvailabilityNote.textContent = fullCount
                ? `${fullCount} of ${siteRooms.length} spaces are fully booked for these dates.`
                : 'All spaces have availability for these dates.';
        }
    } catch (error) {
        if (requestId === availabilityRequest && roomAvailabilityNote) roomAvailabilityNote.textContent = '';
    }
};

if (siteBookingUrl && siteConfig.supabaseAnonKey) {
    callBookingService({ action: 'rooms' })
        .then(result => {
            siteRooms = Array.isArray(result.rooms) ? result.rooms : [];
            renderRoomCards(siteRooms);
            renderRoomOptions();
            refreshAvailability();
        })
        .catch(() => { /* keep the static cards and options */ });
    document.querySelector('#checkin')?.addEventListener('change', refreshAvailability);
    document.querySelector('#checkout')?.addEventListener('change', refreshAvailability);
}

const reservationForm = document.querySelector('#reservation-form');
const formStatus = document.querySelector('#form-status');
if (reservationForm && formStatus) {
    const submitButton = reservationForm.querySelector('button[type="submit"]');
    const config = window.KINGS_PLACE_CONFIG || {};
    const bookingUrl = config.supabaseUrl
        ? `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/booking`
        : '';
    let submitting = false;
    let idempotencyKey = crypto.randomUUID();
    let submissionSignature = '';

    const setStatus = (message, state = 'info') => {
        formStatus.textContent = message;
        formStatus.dataset.state = state;
    };

    const bookingApi = async payload => {
        const response = await fetch(bookingUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: config.supabaseAnonKey,
                Authorization: `Bearer ${config.supabaseAnonKey}`
            },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'The booking service could not process your request. Please try again.');
        return result;
    };

    if (!bookingUrl || !config.supabaseAnonKey) {
        setStatus('Online booking is not configured yet. Please contact us by email.', 'error');
    }

    reservationForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (submitting) return;
        if (!reservationForm.checkValidity()) {
            reservationForm.reportValidity();
            return;
        }

        const checkinValue = reservationForm.elements.checkin.value;
        const checkoutValue = reservationForm.elements.checkout.value;
        if (checkoutValue <= checkinValue) {
            setStatus('Check-out must be after check-in.', 'error');
            reservationForm.elements.checkout.focus();
            return;
        }
        if (!bookingUrl || !config.supabaseAnonKey) {
            setStatus('Online booking is not configured yet. Please contact us by email.', 'error');
            return;
        }

        const fields = new FormData(reservationForm);
        const bookingDetails = {
            name: fields.get('name'),
            email: fields.get('email'),
            phone: fields.get('phone'),
            roomType: fields.get('room'),
            checkIn: checkinValue,
            checkOut: checkoutValue
        };
        const signature = JSON.stringify(bookingDetails);
        if (submissionSignature && submissionSignature !== signature) idempotencyKey = crypto.randomUUID();
        submissionSignature = signature;
        submitting = true;
        if (submitButton) {
            submitButton.disabled = true;
            submitButton.setAttribute('aria-busy', 'true');
        }
        setStatus('Sending your reservation request securely…', 'info');
        try {
            const result = await bookingApi({
                action: 'request',
                idempotencyKey,
                ...bookingDetails,
                website: fields.get('website') || ''
            });
            if (result.requestReceived !== true || typeof result.reservationId !== 'string' || !result.reservationId) {
                throw new Error('The server did not confirm that your request was saved. Please try again.');
            }
            setStatus('Request received and saved. Your stay is pending confirmation by our team; it is not confirmed yet.', 'success');
            idempotencyKey = crypto.randomUUID();
            submissionSignature = '';
            reservationForm.reset();
            const todayValue = toDateValue(new Date());
            reservationForm.elements.checkin.min = todayValue;
            reservationForm.elements.checkout.min = todayValue;
            if (roomAvailabilityNote) roomAvailabilityNote.textContent = '';
            if (siteRooms.length) renderRoomOptions();
        } catch (error) {
            const message = error instanceof TypeError
                ? 'Could not connect to the booking service. Please try again or contact us by email.'
                : error.message;
            setStatus(message || 'We could not save your request. Please try again or contact us by email.', 'error');
        } finally {
            submitting = false;
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.removeAttribute('aria-busy');
            }
        }
    });
}

const lightbox = document.querySelector('#lightbox');
const lightboxImage = document.querySelector('#lightbox-image');
document.querySelectorAll('.gallery-item').forEach(item => {
    item.addEventListener('click', () => {
        if (!lightbox || !lightboxImage) return;
        lightboxImage.src = item.dataset.full;
        lightboxImage.alt = item.querySelector('img')?.alt || "King's Place property";
        if (typeof lightbox.showModal === 'function') lightbox.showModal();
    });
});
document.querySelector('.lightbox-close')?.addEventListener('click', () => lightbox?.close());
lightbox?.addEventListener('click', event => {
    if (event.target === lightbox) lightbox.close();
});
