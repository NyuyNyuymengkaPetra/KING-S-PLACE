const menuToggle = document.querySelector(".menu-toggle");
const navLinks = document.querySelector(".nav-links");

if (menuToggle && navLinks) {
    menuToggle.addEventListener("click", () => {
        const isOpen = navLinks.classList.toggle("open");
        menuToggle.setAttribute("aria-expanded", String(isOpen));
    });

    navLinks.addEventListener("click", (event) => {
        if (event.target.closest("a")) {
            navLinks.classList.remove("open");
            menuToggle.setAttribute("aria-expanded", "false");
        }
    });
}

const year = document.querySelector("#current-year");
if (year) year.textContent = new Date().getFullYear();

const form = document.querySelector("#reservation-form");
const checkin = form?.elements.checkin;
const checkout = form?.elements.checkout;
const roomSelect = form?.elements.room;
const status = document.querySelector("#form-status");
const availabilityStatus = document.querySelector("#availability-status");
const submitButton = form?.querySelector('[type="submit"]');
const config = window.KINGS_PLACE_CONFIG ?? {};
const supabaseConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
const bookingConfigured = supabaseConfigured && Boolean(config.turnstileSiteKey);
const apiUrl = config.supabaseUrl ? `${config.supabaseUrl.replace(/\/$/, "")}/functions/v1/booking` : "";
let captchaWidgetId = null;
let captchaReady = false;
let reservationKey = crypto.randomUUID();
let currentAvailability = new Map();
let availabilitySequence = 0;
let availabilityTimer;

function toLocalDateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function nextLocalDate(value) {
    const [year, month, day] = value.split("-").map(Number);
    return toLocalDateString(new Date(year, month - 1, day + 1));
}

if (checkin && checkout) {
    const today = toLocalDateString(new Date());
    checkin.min = today;
    checkout.min = today;

    checkin.addEventListener("change", () => {
        checkout.min = checkin.value ? nextLocalDate(checkin.value) : today;
        if (checkout.value && checkout.value < checkout.min) checkout.value = "";
        scheduleAvailabilityCheck();
    });
    checkout.addEventListener("change", scheduleAvailabilityCheck);
}

async function bookingApi(payload) {
    const response = await fetch(apiUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "apikey": config.supabaseAnonKey,
            "Authorization": `Bearer ${config.supabaseAnonKey}`,
        },
        body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The booking service could not complete the request.");
    return data;
}

function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const existing = document.querySelector('script[data-turnstile]');
        if (existing) {
            existing.addEventListener("load", resolve, { once: true });
            existing.addEventListener("error", reject, { once: true });
            return;
        }
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.turnstile = "true";
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Spam protection could not be loaded."));
        document.head.append(script);
    });
}

async function loadRoomTypes() {
    const response = await bookingApi({ action: "room-types" });
    const options = response.roomTypes;
    if (!Array.isArray(options) || !roomSelect) throw new Error("Room options could not be loaded.");

    const selected = roomSelect.value;
    roomSelect.replaceChildren(new Option("Select room type", ""));
    options.forEach((room) => {
        const option = new Option(`${room.name} (${room.capacity} ${room.capacity === 1 ? "unit" : "units"})`, room.slug);
        roomSelect.add(option);
    });
    if (options.some((room) => room.slug === selected)) roomSelect.value = selected;
}

function updateSelectedAvailability() {
    if (!roomSelect || !availabilityStatus) return;
    if (!roomSelect.value) {
        availabilityStatus.textContent = "Select a room type to view available units.";
        return;
    }
    const selected = currentAvailability.get(roomSelect.value);
    if (!selected) return;
    if (selected.available < 1) {
        availabilityStatus.textContent = "This option is fully booked for those dates. Please select another room type or dates.";
    } else {
        availabilityStatus.textContent = `${selected.available} of ${selected.capacity} ${selected.capacity === 1 ? "unit is" : "units are"} available for these dates.`;
    }
}

async function checkAvailability() {
    if (!supabaseConfigured || !checkin?.value || !checkout?.value) {
        availabilitySequence++;
        if (availabilityStatus) {
            availabilityStatus.textContent = supabaseConfigured
                ? "Choose check-in and check-out dates to check availability."
                : "Live availability is not connected yet. Please email us to check dates.";
        }
        currentAvailability.clear();
        return;
    }

    const requestNumber = ++availabilitySequence;
    if (availabilityStatus) availabilityStatus.textContent = "Checking availability...";
    try {
        const response = await bookingApi({
            action: "availability",
            checkIn: checkin.value,
            checkOut: checkout.value,
        });
        if (requestNumber !== availabilitySequence) return;
        currentAvailability = new Map(
            (response.availability || []).map((room) => [room.slug, room]),
        );
        updateSelectedAvailability();
    } catch (error) {
        if (requestNumber !== availabilitySequence) return;
        currentAvailability.clear();
        if (availabilityStatus) availabilityStatus.textContent = error.message;
    }
}

function scheduleAvailabilityCheck() {
    clearTimeout(availabilityTimer);
    availabilityTimer = setTimeout(checkAvailability, 250);
}

if (roomSelect) roomSelect.addEventListener("change", updateSelectedAvailability);

if (form) {
    if (supabaseConfigured) {
        loadRoomTypes().catch((error) => {
            if (availabilityStatus) availabilityStatus.textContent = error.message;
        });
        if (config.turnstileSiteKey) {
            loadTurnstile()
                .then(() => {
                    captchaWidgetId = window.turnstile.render("#turnstile-container", {
                        sitekey: config.turnstileSiteKey,
                        theme: "light",
                        action: "reservation",
                    });
                    captchaReady = true;
                })
                .catch((error) => {
                    if (availabilityStatus) availabilityStatus.textContent = error.message;
                });
        } else if (availabilityStatus) {
            availabilityStatus.textContent = "Choose dates to check availability. Online requests need Turnstile setup; email inquiries are available below.";
        }
    } else if (availabilityStatus) {
        availabilityStatus.textContent = "Online booking setup is pending. Email us to check availability or request a stay.";
    }

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!form.checkValidity()) {
            form.reportValidity();
            return;
        }

        if (checkout.value <= checkin.value) {
            status.textContent = "Check-out must be after check-in.";
            checkout.focus();
            return;
        }

        const data = new FormData(form);
        if (!bookingConfigured) {
            const roomName = roomSelect.selectedOptions[0]?.textContent || data.get("room");
            const subject = `Reservation inquiry - ${roomName}`;
            const body = [
                `Name: ${data.get("name")}`,
                `Email: ${data.get("email")}`,
                `Phone: ${data.get("phone")}`,
                `Room type: ${roomName}`,
                `Check-in: ${data.get("checkin")}`,
                `Check-out: ${data.get("checkout")}`,
                "",
                `Additional requests: ${data.get("message") || "None"}`,
            ].join("\n");
            status.textContent = "Opening your email application. This inquiry will not be recorded as an online booking.";
            window.location.href = `mailto:kingsofplace@yahoo.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
            return;
        }

        if (!captchaReady || !window.turnstile || captchaWidgetId === null) {
            status.textContent = "Spam protection is not ready. Please reload the page or email us.";
            return;
        }
        const selectedAvailability = currentAvailability.get(data.get("room"));
        if (selectedAvailability && selectedAvailability.available < 1) {
            status.textContent = "This room type is fully booked for those dates. Please choose another option.";
            return;
        }
        const turnstileToken = window.turnstile.getResponse(captchaWidgetId);
        if (!turnstileToken) {
            status.textContent = "Please complete the spam-protection check before submitting.";
            return;
        }

        submitButton.disabled = true;
        status.textContent = "Sending your reservation request...";
        try {
            const result = await bookingApi({
                action: "request",
                idempotencyKey: reservationKey,
                name: data.get("name"),
                email: data.get("email"),
                phone: data.get("phone"),
                roomType: data.get("room"),
                checkIn: data.get("checkin"),
                checkOut: data.get("checkout"),
                message: data.get("message"),
                turnstileToken,
            });
            reservationKey = crypto.randomUUID();
            if (result.notifications?.guestEmail === "sent") {
                status.textContent = result.notifications.ownerEmail === "sent"
                    ? "Request received. We emailed you a receipt; your stay is pending confirmation by our team."
                    : "Request received and a receipt was emailed, but our team notification failed. Your stay is not confirmed yet; please also email us directly.";
            } else {
                status.textContent = "Request saved, but an email receipt could not be sent. Your stay is not confirmed yet; please email us directly.";
            }
            scheduleAvailabilityCheck();
        } catch (error) {
            status.textContent = error.message;
            if (error.message.includes("no longer available")) scheduleAvailabilityCheck();
        } finally {
            submitButton.disabled = false;
            if (window.turnstile && captchaWidgetId !== null) window.turnstile.reset(captchaWidgetId);
        }
    });
}

const lightbox = document.querySelector("#lightbox");
const lightboxImage = lightbox?.querySelector("img");

document.querySelectorAll(".gallery-item").forEach((item) => {
    item.addEventListener("click", () => {
        if (!lightbox || !lightboxImage) return;
        lightboxImage.src = item.dataset.full;
        lightboxImage.alt = item.querySelector("img")?.alt || "Gallery image";
        lightbox.showModal();
    });
});

lightbox?.querySelector(".lightbox-close")?.addEventListener("click", () => lightbox.close());
lightbox?.addEventListener("click", (event) => {
    if (event.target === lightbox) lightbox.close();
});
