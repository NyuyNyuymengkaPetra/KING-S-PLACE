const defaultOrigins = [
    "https://nyuynyuymengkapetra.github.io",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
];

type JsonObject = Record<string, unknown>;
type DbError = Error & { code?: string };

const ADMIN_ACTIONS = new Set([
    "admin-list", "admin-decision", "admin-summary", "admin-rooms", "admin-room-save", "admin-room-image",
]);

// Lodging photos are either files shipped with the website (Images/...) or
// uploads in this project's public storage bucket.
function validImageUrl(value: string): boolean {
    if (/^Images\/[A-Za-z0-9 ._-]+\.(jpe?g|png|webp)$/i.test(value)) return true;
    const base = Deno.env.get("SUPABASE_URL");
    return Boolean(base) && value.startsWith(`${base}/storage/v1/object/public/room-images/`)
        && /^[A-Za-z0-9._-]+$/.test(value.slice(`${base}/storage/v1/object/public/room-images/`.length));
}

function json(body: JsonObject, status: number, headers: HeadersInit = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
    });
}

function allowedOrigins(): string[] {
    const configuredOrigins = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
        .split(",")
        .map((value: string) => {
            try {
                const url = new URL(value.trim());
                return url.protocol === "https:" || url.protocol === "http:"
                    ? url.origin
                    : "";
            } catch {
                return "";
            }
        })
        .filter(Boolean);
    return [...new Set([...defaultOrigins, ...configuredOrigins])];
}

function cors(origin: string): HeadersInit {
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin",
    };
}

function validDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validUuid(value: unknown): value is string {
    return typeof value === "string"
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validApprovalToken(value: unknown): value is string {
    return typeof value === "string" && value.length === 72
        && validUuid(value.slice(0, 36)) && validUuid(value.slice(36));
}

async function sha256(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function supabaseFetch(path: string, method: "GET" | "POST", payload?: unknown): Promise<unknown> {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Supabase server configuration is incomplete.");
    const result = await fetch(`${url}/rest/v1/${path}`, {
        method,
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const text = await result.text();
    let data: JsonObject | null = null;
    try { data = text ? JSON.parse(text) as JsonObject : null; } catch { /* retain generic database error */ }
    if (!result.ok) {
        const error = new Error(typeof data?.message === "string" ? data.message : "Database request failed.") as DbError;
        error.code = typeof data?.code === "string" ? data.code : undefined;
        throw error;
    }
    return data;
}

async function sendEmail(apiKey: string, senderName: string, senderEmail: string, to: string,
    subject: string, text: string, replyTo?: string): Promise<void> {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: to }], subject, textContent: text,
            ...(replyTo ? { replyTo: { email: replyTo } } : {}),
        }),
    });
    if (!response.ok) throw new Error(`Brevo email request failed (${response.status}).`);
}

function emailSettings() {
    return {
        key: Deno.env.get("BREVO_API_KEY"),
        sender: Deno.env.get("BREVO_SENDER_EMAIL"),
        name: Deno.env.get("BREVO_SENDER_NAME") ?? "King's Place Guest House",
    };
}

function parsePublicSiteUrl(): URL | null {
    try {
        const value = Deno.env.get("PUBLIC_SITE_URL");
        if (!value) return null;
        const url = new URL(value);
        if (url.search || url.hash || !url.pathname.endsWith("/")
            || (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1")) return null;
        return url;
    } catch { return null; }
}

type AdminUser = { email: string };

async function requireAdmin(request: Request, headers: HeadersInit): Promise<AdminUser | Response> {
    const url = Deno.env.get("SUPABASE_URL");
    const authorization = request.headers.get("Authorization");
    const apiKey = request.headers.get("apikey");
    const allowedAdmins = (Deno.env.get("ADMIN_EMAILS") ?? "")
        .split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
    if (!allowedAdmins.length) {
        return json({ error: "Admin access is not configured. Contact the site administrator." }, 503, headers);
    }
    if (!url || !authorization || !apiKey) {
        return json({ error: "Sign in with an authorized admin account to continue." }, 401, headers);
    }

    const authResponse = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: apiKey, Authorization: authorization },
    });
    if (!authResponse.ok) {
        return json({ error: "Your admin session is invalid or expired. Sign in again." }, 401, headers);
    }
    const user = await authResponse.json();
    const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
    if (!email || !allowedAdmins.includes(email)) {
        return json({ error: "This account is not authorized to access reservation management." }, 403, headers);
    }
    return { email };
}

Deno.serve(async (request: Request) => {
    const origin = request.headers.get("Origin") ?? "";
    if (origin && !allowedOrigins().includes(origin)) return json({ error: "Origin is not allowed." }, 403);
    const headers = origin ? cors(origin) : {};
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, headers);

    try {
        const input = await request.json() as JsonObject;
        if (!input || Array.isArray(input) || typeof input !== "object") {
            return json({ error: "Invalid request." }, 400, headers);
        }

        if (input.action === "rooms") {
            const rooms = await supabaseFetch("rpc/get_public_rooms", "POST", {});
            return json({ rooms: Array.isArray(rooms) ? rooms : [] }, 200, headers);
        }

        if (input.action === "availability") {
            if (!validDate(input.checkIn) || !validDate(input.checkOut)
                || (input.checkOut as string) <= (input.checkIn as string)) {
                return json({ error: "Choose valid check-in and check-out dates." }, 400, headers);
            }
            try {
                const rows = await supabaseFetch("rpc/get_room_availability", "POST", {
                    p_check_in: input.checkIn,
                    p_check_out: input.checkOut,
                }) as Array<{ slug: string; available: number; capacity: number }>;
                return json({
                    availability: (rows ?? []).map(({ slug, available, capacity }) => ({ slug, available, capacity })),
                }, 200, headers);
            } catch (error) {
                if ((error as DbError).code === "22023") {
                    return json({ error: "Choose dates from today onwards." }, 400, headers);
                }
                throw error;
            }
        }

        if (typeof input.action === "string" && ADMIN_ACTIONS.has(input.action)) {
            const admin = await requireAdmin(request, headers);
            if (admin instanceof Response) return admin;

            if (input.action === "admin-summary") {
                const summary = await supabaseFetch("rpc/admin_dashboard_summary", "POST", {});
                return json({ summary: summary as JsonObject }, 200, headers);
            }

            if (input.action === "admin-rooms") {
                const rooms = await supabaseFetch(
                    "room_types?select=slug,name,description,capacity,price_per_night,currency,image_url,is_active,sort_order&order=sort_order.asc,name.asc",
                    "GET",
                );
                return json({ rooms }, 200, headers);
            }

            if (input.action === "admin-room-save") {
                const room = (input.room ?? {}) as JsonObject;
                const slug = room.slug === undefined || room.slug === null || room.slug === "" ? null : room.slug;
                const price = room.pricePerNight === "" || room.pricePerNight === null || room.pricePerNight === undefined
                    ? null : Number(room.pricePerNight);
                const capacity = Number(room.capacity);
                const imageUrl = typeof room.imageUrl === "string" ? room.imageUrl.trim() : "";
                if ((slug !== null && (typeof slug !== "string" || !/^[a-z0-9-]{1,80}$/.test(slug)))
                    || typeof room.name !== "string" || room.name.trim().length < 2 || room.name.trim().length > 80
                    || (room.description !== undefined && typeof room.description !== "string")
                    || (typeof room.description === "string" && room.description.length > 1000)
                    || !Number.isInteger(capacity) || capacity < 1 || capacity > 100
                    || (price !== null && (!Number.isFinite(price) || price < 0 || price > 1e9))
                    || (imageUrl && !validImageUrl(imageUrl))) {
                    return json({ error: "Check the lodging details: name, units (1-100), price and photo." }, 400, headers);
                }
                try {
                    const saved = await supabaseFetch("rpc/admin_save_room_type", "POST", {
                        p_slug: slug,
                        p_name: room.name.trim(),
                        p_description: typeof room.description === "string" ? room.description.trim() : "",
                        p_capacity: capacity,
                        p_price_per_night: price,
                        p_currency: typeof room.currency === "string" && room.currency.trim() ? room.currency.trim() : "XAF",
                        p_image_url: imageUrl || null,
                        p_is_active: room.isActive !== false,
                        p_sort_order: Number.isInteger(room.sortOrder) ? room.sortOrder : null,
                    }) as JsonObject[];
                    return json({ room: saved?.[0] ?? null }, 200, headers);
                } catch (error) {
                    if ((error as DbError).code === "22023") {
                        return json({ error: "Check the lodging details and try again." }, 400, headers);
                    }
                    throw error;
                }
            }

            if (input.action === "admin-room-image") {
                const types: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
                const contentType = typeof input.contentType === "string" ? input.contentType : "";
                const data = typeof input.data === "string" ? input.data : "";
                if (!types[contentType] || !data || data.length > 4_300_000) {
                    return json({ error: "Upload a JPG, PNG or WebP photo of at most 3 MB." }, 400, headers);
                }
                let bytes: Uint8Array;
                try {
                    bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
                } catch {
                    return json({ error: "The photo could not be read. Try another file." }, 400, headers);
                }
                const url = Deno.env.get("SUPABASE_URL");
                const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
                if (!url || !key) throw new Error("Supabase server configuration is incomplete.");
                const objectName = `${crypto.randomUUID()}.${types[contentType]}`;
                const upload = await fetch(`${url}/storage/v1/object/room-images/${objectName}`, {
                    method: "POST",
                    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": contentType },
                    body: bytes,
                });
                if (!upload.ok) {
                    console.error("Lodging photo upload failed:", upload.status, await upload.text());
                    return json({ error: "The photo could not be uploaded. Try again." }, 502, headers);
                }
                return json({ imageUrl: `${url}/storage/v1/object/public/room-images/${objectName}` }, 200, headers);
            }

            if (input.action === "admin-list") {
                const reservations = await supabaseFetch(
                    "reservations?select=id,full_name,email,phone,room_type_slug,check_in,check_out,status,created_at,nightly_rate&order=created_at.desc&limit=200",
                    "GET",
                );
                return json({ reservations }, 200, headers);
            }


            if (!validUuid(input.reservationId)
                || (input.decision !== "confirmed" && input.decision !== "declined")) {
                return json({ error: "Choose a valid reservation and decision." }, 400, headers);
            }

            let decisionResult: Array<{
                guest_email: string;
                guest_name: string;
                room_name: string;
                check_in: string;
                check_out: string;
                new_status: string;
            }>;
            try {
                decisionResult = await supabaseFetch("rpc/admin_update_reservation_status", "POST", {
                    p_reservation_id: input.reservationId,
                    p_decision: input.decision,
                }) as typeof decisionResult;
            } catch (error) {
                const dbError = error as DbError;
                if (dbError.code === "P0001") {
                    const message = dbError.message === "REQUEST_EXPIRED"
                        ? "This request has expired and cannot be confirmed."
                        : dbError.message === "ROOM_NOT_AVAILABLE"
                        ? "No unit remains available for these dates. The request was not confirmed."
                        : "This request has already been processed.";
                    return json({ error: message }, 409, headers);
                }
                if (dbError.code === "22023") return json({ error: "The selected reservation decision is invalid." }, 400, headers);
                throw error;
            }

            const reservation = decisionResult?.[0];
            if (!reservation || reservation.new_status !== input.decision) {
                throw new Error("Admin reservation decision was not saved.");
            }
            const email = emailSettings();
            let guestEmail: "sent" | "not_configured" | "failed" = "not_configured";
            if (email.key && email.sender) {
                try {
                    const confirmed = reservation.new_status === "confirmed";
                    await sendEmail(email.key, email.name, email.sender, reservation.guest_email,
                        confirmed ? "Your King's Place stay is confirmed" : "Update on your King's Place reservation request",
                        confirmed
                            ? `Hello ${reservation.guest_name},\n\nYour stay at King's Place Guest House is confirmed.\n\nRoom: ${reservation.room_name}\nCheck-in: ${reservation.check_in}\nCheck-out: ${reservation.check_out}\n\nWe look forward to welcoming you.\n\nKing's Place Guest House`
                            : `Hello ${reservation.guest_name},\n\nWe are unable to accept your reservation request for ${reservation.check_in} to ${reservation.check_out} (${reservation.room_name}). Please contact us about alternative dates.\n\nKing's Place Guest House`);
                    guestEmail = "sent";
                } catch (error) {
                    console.error("Admin reservation decision email failed:", error);
                    guestEmail = "failed";
                }
            }
            return json({ status: reservation.new_status, guestEmail, adminEmail: admin.email }, 200, headers);
        }

        if (input.action === "decision") {
            if (!validUuid(input.reservationId) || !validApprovalToken(input.approvalToken)
                || (input.decision !== "confirmed" && input.decision !== "declined")) {
                return json({ error: "This reservation approval link is invalid." }, 400, headers);
            }
            let result: Array<{ guest_email: string; guest_name: string; room_name: string; check_in: string; check_out: string; new_status: string }>;
            try {
                result = await supabaseFetch("rpc/update_reservation_status", "POST", {
                    p_reservation_id: input.reservationId,
                    p_approval_token_hash: await sha256(input.approvalToken),
                    p_decision: input.decision,
                }) as typeof result;
            } catch (error) {
                const dbError = error as DbError;
                if (dbError.code === "P0001") return json({
                    error: dbError.message === "REQUEST_EXPIRED"
                        ? "This reservation request has expired and cannot be confirmed."
                        : "This request has already been processed or the link is invalid.",
                }, 409, headers);
                if (dbError.code === "22023") return json({ error: "The selected reservation decision is invalid." }, 400, headers);
                throw error;
            }
            const reservation = result?.[0];
            if (!reservation) throw new Error("Reservation decision was not saved.");
            const email = emailSettings();
            let guestEmail: "sent" | "not_configured" | "failed" = "not_configured";
            if (email.key && email.sender) {
                try {
                    const confirmed = reservation.new_status === "confirmed";
                    await sendEmail(email.key, email.name, email.sender, reservation.guest_email,
                        confirmed ? "Your King's Place stay is confirmed" : "Update on your King's Place reservation request",
                        confirmed
                            ? `Hello ${reservation.guest_name},\n\nYour stay at King's Place Guest House is confirmed.\n\nRoom: ${reservation.room_name}\nCheck-in: ${reservation.check_in}\nCheck-out: ${reservation.check_out}\n\nWe look forward to welcoming you.\n\nKing's Place Guest House`
                            : `Hello ${reservation.guest_name},\n\nWe are unable to accept your reservation request for ${reservation.check_in} to ${reservation.check_out} (${reservation.room_name}). Please contact us about alternative dates.\n\nKing's Place Guest House`);
                    guestEmail = "sent";
                } catch (error) {
                    console.error("Reservation decision email failed:", error);
                    guestEmail = "failed";
                }
            }
            return json({ status: reservation.new_status, guestEmail }, 200, headers);
        }

        if (input.action !== "request") return json({ error: "Unsupported booking action." }, 400, headers);
        const fields = ["name", "email", "phone", "roomType", "checkIn", "checkOut"];
        if (fields.some((field) => typeof input[field] !== "string" || !(input[field] as string).trim())
            || !validDate(input.checkIn) || !validDate(input.checkOut) || !validUuid(input.idempotencyKey)
            || (input.message !== undefined && typeof input.message !== "string")) {
            return json({ error: "Complete all required booking details and try again." }, 400, headers);
        }
        if ((input.name as string).length > 120 || (input.email as string).length > 254
            || (input.phone as string).length > 40 || (input.checkOut as string) <= (input.checkIn as string)
            || (typeof input.message === "string" && input.message.length > 2000)
            || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((input.email as string).trim())) {
            return json({ error: "Some booking details are invalid. Check the email and dates, then try again." }, 400, headers);
        }

        const email = emailSettings();
        const publicSiteUrl = parsePublicSiteUrl();
        if (!email.key || !email.sender || !publicSiteUrl) {
            return json({ error: "Online booking is not fully configured yet. Please contact us by email." }, 503, headers);
        }
        // Honeypot: the hidden "website" field is invisible to people, so only bots fill it.
        // Answer as if it worked so bots don't learn they were caught; nothing is saved or emailed.
        if (typeof input.website === "string" && input.website.trim() !== "") {
            console.warn("Booking request dropped by honeypot.");
            return json({
                reservationId: crypto.randomUUID(),
                requestReceived: true,
                notifications: { ownerEmail: "not_configured", guestEmail: "not_configured", smsOrWhatsApp: "not_configured" },
            }, 201, headers);
        }

        const approvalToken = `${crypto.randomUUID()}${crypto.randomUUID()}`;
        let saved: Array<{ reservation_id: string; created_at: string; is_new: boolean; room_name: string }>;
        try {
            saved = await supabaseFetch("rpc/create_reservation_request", "POST", {
                p_idempotency_key: input.idempotencyKey,
                p_room_type_slug: input.roomType,
                p_full_name: (input.name as string).trim(),
                p_email: (input.email as string).trim(),
                p_phone: (input.phone as string).trim(),
                p_check_in: input.checkIn,
                p_check_out: input.checkOut,
                p_message: typeof input.message === "string" ? input.message.trim() : "",
                p_approval_token_hash: await sha256(approvalToken),
            }) as typeof saved;
        } catch (error) {
            const dbError = error as DbError;
            if (dbError.code === "P0001" && dbError.message === "ROOM_NOT_AVAILABLE") {
                return json({ error: "That room type is no longer available for those dates. Please choose another date." }, 409, headers);
            }
            if (dbError.code === "22023") return json({ error: "The booking details or dates are invalid. Please check them and try again." }, 400, headers);
            throw error;
        }
        const reservation = saved?.[0];
        if (!reservation?.reservation_id) throw new Error("Reservation was not saved.");

        let ownerEmail: "sent" | "failed" | "not_configured" = "not_configured";
        let guestEmail: "sent" | "failed" | "not_configured" = "not_configured";
        if (reservation.is_new) {
            const owner = Deno.env.get("OWNER_EMAIL") ?? "kingsplaceguesthouse@gmail.com";
            const details = [
                `Guest: ${(input.name as string).trim()}`, `Email: ${(input.email as string).trim()}`,
                `Phone: ${(input.phone as string).trim()}`, `Room type: ${reservation.room_name}`,
                `Check-in: ${input.checkIn}`, `Check-out: ${input.checkOut}`,
            ].join("\n");
            const approvalUrl = new URL("booking-approval.html", publicSiteUrl);
            const decisionLink = (decision: "confirmed" | "declined") => {
                const url = new URL(approvalUrl);
                url.searchParams.set("reservationId", reservation.reservation_id);
                url.searchParams.set("approvalToken", approvalToken);
                url.searchParams.set("decision", decision);
                return url.toString();
            };
            const [ownerResult, guestResult] = await Promise.allSettled([
                sendEmail(email.key!, email.name, email.sender!, owner,
                    "New King's Place reservation request",
                    `${details}\n\nApprove: ${decisionLink("confirmed")}\nDecline: ${decisionLink("declined")}`,
                    (input.email as string).trim()),
                sendEmail(email.key!, email.name, email.sender!, (input.email as string).trim(),
                    "We received your King's Place reservation request",
                    `Thank you for contacting King's Place Guest House.\n\nWe saved your request for ${input.checkIn} to ${input.checkOut}. It is pending confirmation by our team; your stay is not confirmed yet.\n\nWe will contact you shortly.\n\nKing's Place Guest House`),
            ]);
            ownerEmail = ownerResult.status === "fulfilled" ? "sent" : "failed";
            guestEmail = guestResult.status === "fulfilled" ? "sent" : "failed";
            if (ownerResult.status === "rejected") console.error("Owner reservation email failed:", ownerResult.reason);
            if (guestResult.status === "rejected") console.error("Guest reservation email failed:", guestResult.reason);
        }

        // The RPC only returns a reservation ID after the pending row has committed.
        return json({
            reservationId: reservation.reservation_id,
            requestReceived: true,
            notifications: { ownerEmail, guestEmail },
        }, 201, headers);
    } catch (error) {
        console.error("Booking request failed:", error);
        const dbError = error as DbError;
        if (dbError.message === "Supabase server configuration is incomplete.") {
            return json({ error: "The booking database is not configured on the server. Please contact King's Place." }, 503, headers);
        }
        if (dbError.code === "42501") {
            return json({ error: "The booking service does not have permission to save this request. Please contact the site administrator." }, 503, headers);
        }
        if (dbError.code === "PGRST202" || dbError.code === "42883") {
            return json({ error: "The booking database is not initialized for reservations. Please contact the site administrator." }, 503, headers);
        }
        return json({ error: "We could not process your request right now. Please try again or email us." }, 500, headers);
    }
});
