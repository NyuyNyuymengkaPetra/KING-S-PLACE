const adminConfig = window.KINGS_PLACE_CONFIG || {};
const loginForm = document.querySelector('#admin-login-form');
const loginStatus = document.querySelector('#admin-status');
const adminSession = document.querySelector('#admin-session');
const adminUserEmail = document.querySelector('#admin-user-email');
const reservationsContainer = document.querySelector('#admin-reservations');
const signOutButton = document.querySelector('#admin-sign-out');

const overviewContainer = document.querySelector('#admin-overview');
const lodgingsContainer = document.querySelector('#admin-lodgings');
const lodgingForm = document.querySelector('#lodging-form');
const lodgingPhotoInput = document.querySelector('#lodging-photo');
const lodgingPhotoPreview = document.querySelector('#lodging-photo-preview');
let adminRooms = [];

async function adminCall(body) {
    const { data, error } = await window.kingsPlaceSupabase.functions.invoke('booking', { body });
    if (error) {
        let message = error.message;
        try {
            const detail = await error.context?.json?.();
            if (detail?.error) message = detail.error;
        } catch { /* keep the generic message */ }
        throw new Error(message || 'The booking service could not complete the request.');
    }
    return data;
}

function money(amount, currency) {
    if (amount === null || amount === undefined) return '—';
    const value = Number(amount);
    if (!Number.isFinite(value)) return '—';
    const code = currency || 'XAF';
    return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${code === 'XAF' ? 'FCFA' : code}`;
}

function el(tag, options = {}, ...children) {
    const node = document.createElement(tag);
    if (options.className) node.className = options.className;
    if (options.text !== undefined) node.textContent = options.text;
    children.forEach(child => node.append(child));
    return node;
}

function simpleTable(headers, rows) {
    const table = el('table', { className: 'admin-table' });
    const headRow = el('tr');
    headers.forEach(label => {
        const th = el('th', { text: label });
        th.scope = 'col';
        headRow.append(th);
    });
    table.append(el('thead', {}, headRow));
    const body = el('tbody');
    rows.forEach(cells => {
        const tr = el('tr');
        cells.forEach(cell => tr.append(cell instanceof Node ? el('td', {}, cell) : el('td', { text: cell ?? '—' })));
        body.append(tr);
    });
    table.append(body);
    return table;
}

function setAdminStatus(message, state = 'info') {
    if (!loginStatus) return;
    loginStatus.textContent = message;
    loginStatus.dataset.state = state;
}

function formatDate(value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString();
}

function makeCell(text, className = '') {
    const cell = document.createElement('td');
    cell.textContent = text || '—';
    if (className) cell.className = className;
    return cell;
}

function renderReservations(reservations) {
    if (!reservationsContainer) return;
    reservationsContainer.replaceChildren();
    if (!Array.isArray(reservations) || reservations.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'admin-empty';
        empty.textContent = 'No reservation requests have been received yet.';
        reservationsContainer.append(empty);
        return;
    }

    const table = document.createElement('table');
    table.className = 'admin-table';
    const head = document.createElement('thead');
    const headerRow = document.createElement('tr');
    ['Guest', 'Contact', 'Accommodation', 'Stay dates', 'Status', 'Decision'].forEach(label => {
        const heading = document.createElement('th');
        heading.scope = 'col';
        heading.textContent = label;
        headerRow.append(heading);
    });
    head.append(headerRow);
    const body = document.createElement('tbody');

    reservations.forEach(reservation => {
        const row = document.createElement('tr');
        const guest = document.createElement('div');
        guest.className = 'admin-guest-name';
        guest.textContent = reservation.full_name;
        const created = document.createElement('small');
        created.textContent = `Received ${new Date(reservation.created_at).toLocaleString()}`;
        const guestCell = document.createElement('td');
        guestCell.append(guest, created);
        row.append(guestCell);

        const contactCell = document.createElement('td');
        const email = document.createElement('a');
        email.href = `mailto:${encodeURIComponent(reservation.email || '')}`;
        email.textContent = reservation.email || '—';
        const phone = document.createElement('small');
        phone.textContent = reservation.phone || '—';
        contactCell.append(email, phone);
        row.append(contactCell);

        const roomName = adminRooms.find(room => room.slug === reservation.room_type_slug)?.name
            || String(reservation.room_type_slug || '').replaceAll('-', ' ');
        row.append(makeCell(roomName));
        row.append(makeCell(`${formatDate(reservation.check_in)} – ${formatDate(reservation.check_out)}`));
        const statusCell = makeCell(reservation.status, `admin-status-pill status-${reservation.status}`);
        row.append(statusCell);

        const decisionCell = document.createElement('td');
        if (reservation.status === 'pending') {
            for (const [decision, label] of [['confirmed', 'Approve'], ['declined', 'Decline']]) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = decision === 'confirmed' ? 'admin-action approve' : 'admin-action decline';
                button.textContent = label;
                button.addEventListener('click', () => decideReservation(reservation.id, decision, button));
                decisionCell.append(button);
            }
        } else {
            decisionCell.textContent = 'Processed';
        }
        row.append(decisionCell);
        body.append(row);
    });

    table.append(head, body);
    reservationsContainer.append(table);
}

async function loadReservations() {
    if (!reservationsContainer || !window.kingsPlaceSupabase) return;
    reservationsContainer.textContent = 'Loading reservation requests…';
    const data = await adminCall({ action: 'admin-list' });
    if (!Array.isArray(data?.reservations)) throw new Error('The booking service returned an invalid reservation list.');
    renderReservations(data.reservations);
}

async function decideReservation(reservationId, decision, button) {
    const action = decision === 'confirmed' ? 'approve' : 'decline';
    if (!window.confirm(`Are you sure you want to ${action} this reservation?`)) return;
    button.disabled = true;
    setAdminStatus(`Saving ${action} decision…`);
    try {
        const data = await adminCall({ action: 'admin-decision', reservationId, decision });
        if (data?.status !== decision) throw new Error('The server did not confirm the reservation update.');
        setAdminStatus(data.guestEmail === 'sent'
            ? `Reservation ${data.status}; the guest was emailed.`
            : `Reservation ${data.status}; guest email is not configured or could not be sent.`,
        data.guestEmail === 'sent' ? 'success' : 'info');
        await Promise.all([loadReservations(), loadOverview()]);
    } catch (error) {
        setAdminStatus(error.message || 'The decision could not be saved.', 'error');
        button.disabled = false;
    }
}

async function updateAdminSession(session) {
    const isSignedIn = Boolean(session?.access_token);
    if (adminSession) adminSession.hidden = !isSignedIn;
    if (loginForm) loginForm.hidden = isSignedIn;
    if (adminUserEmail) adminUserEmail.textContent = session?.user?.email || '';
    if (!isSignedIn) {
        if (reservationsContainer) reservationsContainer.replaceChildren();
        return;
    }
    try {
        await loadLodgings();
        await Promise.all([loadOverview(), loadReservations()]);
        setAdminStatus('Dashboard loaded.', 'success');
    } catch (error) {
        setAdminStatus(error.message || 'Could not load the dashboard.', 'error');
    }
}

if (!adminConfig.supabaseUrl || !adminConfig.supabaseAnonKey || !window.supabase?.createClient) {
    setAdminStatus('The admin sign-in service is not configured.', 'error');
} else {
    window.kingsPlaceSupabase = window.supabase.createClient(
        adminConfig.supabaseUrl,
        adminConfig.supabaseAnonKey,
        { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } },
    );
    window.kingsPlaceSupabase.auth.getSession()
        .then(({ data }) => updateAdminSession(data.session))
        .catch(() => setAdminStatus('Could not restore the admin session. Sign in again.', 'error'));
    window.kingsPlaceSupabase.auth.onAuthStateChange((_event, session) => {
        void updateAdminSession(session);
    });

    loginForm?.addEventListener('submit', async event => {
        event.preventDefault();
        if (!loginForm.checkValidity()) {
            loginForm.reportValidity();
            return;
        }
        const email = new FormData(loginForm).get('email');
        setAdminStatus('Sending a secure sign-in link…');
        const { error } = await window.kingsPlaceSupabase.auth.signInWithOtp({
            email,
            options: { emailRedirectTo: window.location.href, shouldCreateUser: false },
        });
        setAdminStatus(error
            ? error.message
            : 'If this address is an authorized staff account, a sign-in link has been sent.',
        error ? 'error' : 'success');
    });

    signOutButton?.addEventListener('click', async () => {
        const { error } = await window.kingsPlaceSupabase.auth.signOut();
        if (error) setAdminStatus(error.message, 'error');
        else setAdminStatus('Signed out.');
    });
}

// ---- Tabs ----
const adminTabs = [...document.querySelectorAll('.admin-tab')];
function selectTab(tab) {
    adminTabs.forEach(other => {
        const selected = other === tab;
        other.setAttribute('aria-selected', String(selected));
        other.tabIndex = selected ? 0 : -1;
        const panel = document.getElementById(other.getAttribute('aria-controls'));
        if (panel) panel.hidden = !selected;
    });
}
adminTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        const next = adminTabs[(index + (event.key === 'ArrowRight' ? 1 : adminTabs.length - 1)) % adminTabs.length];
        selectTab(next);
        next.focus();
    });
});

// ---- Overview ----
function kpi(label, value, note = '') {
    return el('div', { className: 'admin-kpi' }, el('p', { text: label }), el('strong', { text: String(value) }), el('small', { text: note }));
}

async function loadOverview() {
    if (!overviewContainer) return;
    overviewContainer.textContent = 'Loading summary…';
    const { summary } = await adminCall({ action: 'admin-summary' });
    const counts = summary.counts || {};
    const tonight = summary.tonight || {};
    const revenue = summary.revenue || {};
    const currency = revenue.currency;
    const total = Number(tonight.totalUnits) || 0;
    const occupied = Number(tonight.occupiedUnits) || 0;
    const occupancy = total ? Math.round((occupied / total) * 100) : 0;

    const kpis = el('div', { className: 'admin-kpis' },
        kpi('Pending requests', counts.pending ?? 0, 'Waiting for your decision'),
        kpi('Occupancy tonight', `${occupancy}%`, `${occupied} of ${total} units confirmed${tonight.heldUnits ? ` · ${tonight.heldUnits} held by pending` : ''}`),
        kpi('Arrivals today', tonight.arrivals ?? 0, `${tonight.departures ?? 0} departures today`),
        kpi('Requests (30 days)', counts.last30days ?? 0, `${counts.confirmed ?? 0} confirmed · ${counts.declined ?? 0} declined overall`),
        kpi('Revenue this month', money(revenue.confirmedThisMonth, currency), 'Confirmed stays starting this month'),
        kpi('Upcoming revenue', money(revenue.confirmedUpcoming, currency), 'Confirmed stays from today on'),
        kpi('Pending value', money(revenue.pendingValue, currency), 'If all pending requests are approved'),
        kpi('Lodgings on site', (summary.rooms || []).filter(room => room.is_active).length, `${total} units in total`),
    );
    const parts = [kpis];
    if (revenue.unpricedBookings) {
        parts.push(el('p', { className: 'admin-note', text: `${revenue.unpricedBookings} active booking(s) have no price set, so they are not counted in revenue. Add prices under “Lodgings & prices”.` }));
    }

    parts.push(el('h2', { text: 'Next 14 days' }));
    const upcoming = summary.upcoming || [];
    parts.push(upcoming.length
        ? simpleTable(['Guest', 'Lodging', 'Check-in', 'Check-out', 'Status', 'Phone'],
            upcoming.map(row => [row.full_name, row.room_name, formatDate(row.check_in), formatDate(row.check_out), row.status, row.phone]))
        : el('p', { className: 'admin-empty', text: 'No arrivals in the next 14 days.' }));

    parts.push(el('h2', { text: 'By lodging' }));
    parts.push(simpleTable(['Lodging', 'Units', 'Price / night', 'Booked tonight', 'Upcoming confirmed', 'Pending', 'On site'],
        (summary.rooms || []).map(room => [room.name, room.capacity, money(room.price_per_night, room.currency),
            `${room.booked_tonight} of ${room.capacity}`, room.upcoming_confirmed, room.pending, room.is_active ? 'Yes' : 'Hidden'])));
    overviewContainer.replaceChildren(...parts);
}

// ---- Lodgings ----
async function loadLodgings() {
    if (!lodgingsContainer) return;
    const { rooms } = await adminCall({ action: 'admin-rooms' });
    adminRooms = Array.isArray(rooms) ? rooms : [];
    if (!adminRooms.length) {
        lodgingsContainer.replaceChildren(el('p', { className: 'admin-empty', text: 'No lodgings yet. Add the first one.' }));
        return;
    }
    lodgingsContainer.replaceChildren(simpleTable(['Photo', 'Lodging', 'Units', 'Price / night', 'On site', ''],
        adminRooms.map(room => {
            const photo = room.image_url ? Object.assign(el('img', { className: 'admin-thumb' }), { src: room.image_url, alt: '' }) : el('span', { text: '—' });
            const name = el('div', {}, el('div', { className: 'admin-guest-name', text: room.name }), el('small', { text: room.description || '' }));
            const edit = el('button', { className: 'admin-action', text: 'Edit' });
            edit.type = 'button';
            edit.addEventListener('click', () => openLodgingForm(room));
            const shown = room.is_active ? el('span', { text: 'Shown' }) : el('span', { className: 'admin-tag-hidden', text: 'Hidden' });
            return [photo, name, String(room.capacity), money(room.price_per_night, room.currency), shown, edit];
        })));
}

function setPhotoPreview(url) {
    if (!lodgingPhotoPreview) return;
    lodgingPhotoPreview.hidden = !url;
    if (url) lodgingPhotoPreview.src = url; else lodgingPhotoPreview.removeAttribute('src');
}

function openLodgingForm(room = null) {
    if (!lodgingForm) return;
    lodgingForm.reset();
    const f = lodgingForm.elements;
    f.slug.value = room?.slug || '';
    f.imageUrl.value = room?.image_url || '';
    f.name.value = room?.name || '';
    f.capacity.value = room?.capacity ?? 1;
    f.pricePerNight.value = room?.price_per_night ?? '';
    f.currency.value = room?.currency || 'XAF';
    f.description.value = room?.description || '';
    f.isActive.checked = room ? room.is_active : true;
    setPhotoPreview(room?.image_url || '');
    document.querySelector('#lodging-form-title').textContent = room ? `Edit ${room.name}` : 'Add lodging';
    lodgingForm.hidden = false;
    f.name.focus();
}

function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('The photo could not be read.'));
        reader.readAsDataURL(file);
    });
}

document.querySelector('#lodging-add')?.addEventListener('click', () => openLodgingForm());
document.querySelector('#lodging-cancel')?.addEventListener('click', () => { if (lodgingForm) lodgingForm.hidden = true; });
lodgingPhotoInput?.addEventListener('change', () => {
    const file = lodgingPhotoInput.files?.[0];
    if (file) setPhotoPreview(URL.createObjectURL(file));
});

lodgingForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const f = lodgingForm.elements;
    if (f.name.value.trim().length < 2) {
        setAdminStatus('Give the lodging a name of at least 2 characters.', 'error');
        f.name.focus();
        return;
    }
    const capacity = Number(f.capacity.value);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
        setAdminStatus('Units available must be a whole number from 1 to 100.', 'error');
        f.capacity.focus();
        return;
    }
    const submit = lodgingForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
        let imageUrl = f.imageUrl.value;
        const file = lodgingPhotoInput?.files?.[0];
        if (file) {
            if (file.size > 3 * 1024 * 1024) throw new Error('The photo must be 3 MB or smaller.');
            setAdminStatus('Uploading photo…');
            const upload = await adminCall({ action: 'admin-room-image', contentType: file.type, data: await readFileAsBase64(file) });
            imageUrl = upload.imageUrl;
        }
        setAdminStatus('Saving lodging…');
        const { room } = await adminCall({
            action: 'admin-room-save',
            room: {
                slug: f.slug.value || null,
                name: f.name.value.trim(),
                description: f.description.value.trim(),
                capacity,
                pricePerNight: f.pricePerNight.value === '' ? null : Number(f.pricePerNight.value),
                currency: f.currency.value,
                imageUrl,
                isActive: f.isActive.checked,
            },
        });
        lodgingForm.hidden = true;
        await Promise.all([loadLodgings(), loadOverview()]);
        setAdminStatus(`${room?.name || 'Lodging'} saved. ${room?.is_active ? 'It is shown on the website.' : 'It is hidden from the website.'}`, 'success');
    } catch (error) {
        setAdminStatus(error.message || 'The lodging could not be saved.', 'error');
    } finally {
        submit.disabled = false;
    }
});
