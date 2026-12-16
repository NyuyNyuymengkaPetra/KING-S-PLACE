const params = new URLSearchParams(window.location.search);
const reservationId = params.get('reservationId');
const approvalToken = params.get('approvalToken');
const decision = params.get('decision');
const actionButton = document.querySelector('#approval-action');
const summary = document.querySelector('#approval-summary');
const status = document.querySelector('#approval-status');
const config = window.KINGS_PLACE_CONFIG || {};

// Remove the one-time token from the visible URL immediately.
window.history.replaceState(null, '', window.location.pathname);

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validId = uuidPattern.test(reservationId || '');
const validToken = typeof approvalToken === 'string' && approvalToken.length === 72
    && uuidPattern.test(approvalToken.slice(0, 36))
    && uuidPattern.test(approvalToken.slice(36));
const validDecision = decision === 'confirmed' || decision === 'declined';

if (validId && validToken && validDecision && actionButton && summary && status) {
    const confirming = decision === 'confirmed';
    summary.textContent = confirming
        ? 'Confirm this reservation request? The guest will receive an email after your decision.'
        : 'Decline this reservation request? The guest will receive an email after your decision.';
    actionButton.textContent = confirming ? 'Confirm reservation' : 'Decline request';
    actionButton.disabled = false;

    actionButton.addEventListener('click', async () => {
        const apiUrl = config.supabaseUrl
            ? `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/booking`
            : '';
        if (!apiUrl || !config.supabaseAnonKey) {
            status.textContent = 'The reservation system is not configured. Contact the site administrator.';
            return;
        }
        actionButton.disabled = true;
        status.textContent = 'Updating reservation…';
        try {
            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    apikey: config.supabaseAnonKey,
                    Authorization: `Bearer ${config.supabaseAnonKey}`
                },
                body: JSON.stringify({ action: 'decision', reservationId, approvalToken, decision })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || 'Could not update this reservation.');
            if (result.status !== decision) throw new Error('The server did not confirm the reservation update.');
            actionButton.hidden = true;
            status.textContent = result.guestEmail === 'sent'
                ? `Reservation ${result.status}. The guest has been emailed.`
                : `Reservation ${result.status}, but the guest email could not be sent. Please contact them directly.`;
        } catch (error) {
            status.textContent = error.message || 'Could not update this reservation.';
            actionButton.disabled = false;
        }
    });
} else if (summary && status) {
    summary.textContent = 'This reservation link is invalid or incomplete.';
    status.textContent = 'Ask the guest to contact King’s Place if they need help.';
}
