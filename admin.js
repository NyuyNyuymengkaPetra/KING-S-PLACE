const adminConfig = window.KINGS_PLACE_CONFIG || {};
const loginForm = document.querySelector('#admin-login-form');
const loginStatus = document.querySelector('#admin-status');
const adminSession = document.querySelector('#admin-session');
const adminUserEmail = document.querySelector('#admin-user-email');
const reservationsContainer = document.querySelector('#admin-reservations');
const signOutButton = document.querySelector('#admin-sign-out');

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

        const roomName = String(reservation.room_type_slug || '').replaceAll('-', ' ');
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
    const { data, error } = await window.kingsPlaceSupabase.functions.invoke('booking', {
        body: { action: 'admin-list' }
    });
    if (error) throw new Error(error.message || 'Reservation requests could not be loaded.');
    if (!Array.isArray(data?.reservations)) throw new Error('The booking service returned an invalid reservation list.');
    renderReservations(data.reservations);
}

async function decideReservation(reservationId, decision, button) {
    const action = decision === 'confirmed' ? 'approve' : 'decline';
    if (!window.confirm(`Are you sure you want to ${action} this reservation?`)) return;
    button.disabled = true;
    setAdminStatus(`Saving ${action} decision…`);
    try {
        const { data, error } = await window.kingsPlaceSupabase.functions.invoke('booking', {
            body: { action: 'admin-decision', reservationId, decision }
        });
        if (error) throw new Error(error.message || 'The decision could not be saved.');
        if (data?.status !== decision) throw new Error('The server did not confirm the reservation update.');
        setAdminStatus(data.guestEmail === 'sent'
            ? `Reservation ${data.status}; the guest was emailed.`
            : `Reservation ${data.status}; guest email is not configured or could not be sent.`,
        data.guestEmail === 'sent' ? 'success' : 'info');
        await loadReservations();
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
        await loadReservations();
        setAdminStatus('Reservation queue loaded.', 'success');
    } catch (error) {
        setAdminStatus(error.message || 'Could not load reservations.', 'error');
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
