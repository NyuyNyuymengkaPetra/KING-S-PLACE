const params = new URLSearchParams(window.location.search);
const reservationId = params.get("reservationId");
const approvalToken = params.get("approvalToken");
const decision = params.get("decision");
const actionButton = document.querySelector("#approval-action");
const summary = document.querySelector("#approval-summary");
const status = document.querySelector("#approval-status");
const config = window.KINGS_PLACE_CONFIG ?? {};

window.history.replaceState(null, "", window.location.pathname);

const isValidId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reservationId || "");
const isValidToken = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(approvalToken || "");
const isDecisionValid = decision === "confirmed" || decision === "declined";

if (isValidId && isValidToken && isDecisionValid && actionButton && summary) {
    const confirming = decision === "confirmed";
    summary.textContent = confirming
        ? "Confirm this reservation request? The guest will receive an email once you confirm."
        : "Decline this reservation request? The guest will receive an email once you decline.";
    actionButton.textContent = confirming ? "Confirm reservation" : "Decline request";
    actionButton.disabled = false;

    actionButton.addEventListener("click", async () => {
        const apiUrl = config.supabaseUrl
            ? `${config.supabaseUrl.replace(/\/$/, "")}/functions/v1/booking`
            : "";
        if (!apiUrl || !config.supabaseAnonKey) {
            status.textContent = "The reservation system is not configured. Contact the site administrator.";
            return;
        }

        actionButton.disabled = true;
        status.textContent = "Updating reservation...";
        try {
            const response = await fetch(apiUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "apikey": config.supabaseAnonKey,
                    "Authorization": `Bearer ${config.supabaseAnonKey}`,
                },
                body: JSON.stringify({
                    action: "decision",
                    reservationId,
                    approvalToken,
                    decision,
                }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || "Could not update this reservation.");

            actionButton.hidden = true;
            status.textContent = result.guestEmail === "sent"
                ? `Reservation ${result.status}. The guest has been emailed.`
                : `Reservation ${result.status}, but the guest email could not be sent. Please contact them directly.`;
        } catch (error) {
            status.textContent = error.message;
            actionButton.disabled = false;
        }
    });
} else if (summary && status) {
    summary.textContent = "This reservation link is invalid or incomplete.";
    status.textContent = "Ask the guest to contact King's Place if they need help.";
}
