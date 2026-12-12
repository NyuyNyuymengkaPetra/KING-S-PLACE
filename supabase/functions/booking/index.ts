const localOrigins = ["http://localhost:8000", "http://127.0.0.1:8000"];

function response(
    body: Record<string, unknown>,
    status: number,
    headers: HeadersInit = {},
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
    });
}

function getAllowedOrigins(): string[] {
    return (Deno.env.get("ALLOWED_ORIGINS") ?? localOrigins.join(","))
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);
}

function corsHeaders(origin: string): HeadersInit {
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin",
    };
}

function isValidDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidUuid(value: unknown): value is string {
    return typeof value === "string"
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isValidApprovalToken(value: unknown): value is string {
    return typeof value === "string"
        && value.length === 72
        && isValidUuid(value.slice(0, 36))
        && isValidUuid(value.slice(36));
}

async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function supabaseFetch(path: string, method: "GET" | "POST", payload?: unknown): Promise<unknown> {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Supabase server configuration is incomplete.");

    const result = await fetch(`${url}/rest/v1/${path}`, {
        method,
        headers: {
            "apikey": key,
            "Authorization": `Bearer ${key}`,
            "Content-Type": "application/json",
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const text = await result.text();
    const data = text ? JSON.parse(text) : null;
    if (!result.ok) {
        const detail = typeof data?.message === "string" ? data.message : "Database request failed.";
        const error = new Error(detail);
        Object.assign(error, { status: result.status, code: data?.code });
        throw error;
    }
    return data;
}

async function verifyTurnstile(
    token: unknown,
    secret: string,
    ip: string | null,
    expectedHostname: string,
): Promise<boolean> {
    if (typeof token !== "string" || !token) return false;
    const form = new URLSearchParams({ secret, response: token });
    if (ip) form.set("remoteip", ip);
    const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
    });
    if (!result.ok) return false;
    const data = await result.json();
    return data.success === true
        && data.hostname === expectedHostname
        && data.action === "reservation";
}

async function sendEmail(
    apiKey: string,
    senderName: string,
    senderEmail: string,
    to: string,
    subject: string,
    text: string,
    replyTo?: string,
): Promise<void> {
    const result = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: to }],
            subject,
            textContent: text,
            ...(replyTo ? { replyTo: { email: replyTo } } : {}),
        }),
    });
    if (!result.ok) throw new Error(`Brevo email request failed (${result.status}).`);
}

async function sendOptionalMessage(body: string): Promise<"sent" | "not_configured" | "failed"> {
    const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID");
    const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
    const from = Deno.env.get("TWILIO_FROM");
    const to = Deno.env.get("TWILIO_TO");
    if (!accountSid && !authToken && !from && !to) return "not_configured";
    if (!accountSid || !authToken || !from || !to) {
        console.error("Twilio notification settings are incomplete.");
        return "failed";
    }

    try {
        const form = new URLSearchParams({ From: from, To: to, Body: body });
        const credentials = btoa(`${accountSid}:${authToken}`);
        const result = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
            method: "POST",
            headers: {
                "Authorization": `Basic ${credentials}`,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: form,
        });
        if (!result.ok) throw new Error(`Twilio request failed (${result.status}).`);
        return "sent";
    } catch (error) {
        console.error("Optional SMS/WhatsApp notification failed:", error);
        return "failed";
    }
}

Deno.serve(async (request) => {
    const origin = request.headers.get("Origin") ?? "";
    const allowedOrigins = getAllowedOrigins();
    if (origin && !allowedOrigins.includes(origin)) {
        return response({ error: "Origin is not allowed." }, 403);
    }
    const cors = origin ? corsHeaders(origin) : {};
    if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
        return response({ error: "Method not allowed." }, 405, cors);
    }

    try {
        const input = await request.json();
        if (!input || typeof input !== "object" || Array.isArray(input)) {
            return response({ error: "Invalid request." }, 400, cors);
        }

        if (input.action === "room-types") {
            const roomTypes = await supabaseFetch(
                "room_types?select=slug,name,capacity&is_active=eq.true&order=sort_order.asc",
                "GET",
            );
            return response({ roomTypes }, 200, cors);
        }

        if (input.action === "availability") {
            if (!isValidDate(input.checkIn) || !isValidDate(input.checkOut)) {
                return response({ error: "Choose valid check-in and check-out dates." }, 400, cors);
            }
            const availability = await supabaseFetch("rpc/get_room_availability", "POST", {
                p_check_in: input.checkIn,
                p_check_out: input.checkOut,
            });
            return response({ availability }, 200, cors);
        }

        if (input.action === "decision") {
            if (!isValidUuid(input.reservationId)
                || !isValidApprovalToken(input.approvalToken)
                || !["confirmed", "declined"].includes(input.decision)) {
                return response({ error: "This reservation approval link is invalid." }, 400, cors);
            }

            let decisionResult: Array<{
                guest_email: string;
                guest_name: string;
                room_name: string;
                check_in: string;
                check_out: string;
                new_status: "confirmed" | "declined";
            }>;
            try {
                decisionResult = await supabaseFetch("rpc/update_reservation_status", "POST", {
                    p_reservation_id: input.reservationId,
                    p_approval_token_hash: await sha256Hex(input.approvalToken),
                    p_decision: input.decision,
                }) as typeof decisionResult;
            } catch (error) {
                const databaseError = error as Error & { code?: string };
                if (databaseError.code === "P0001") {
                    return response({
                        error: databaseError.message === "REQUEST_EXPIRED"
                            ? "This reservation request has expired and cannot be confirmed."
                            : "This request has already been processed or the link is invalid.",
                    }, 409, cors);
                }
                if (databaseError.code === "22023") {
                    return response({ error: "The selected reservation decision is invalid." }, 400, cors);
                }
                throw error;
            }

            const result = decisionResult?.[0];
            if (!result) throw new Error("Reservation decision was not saved.");

            let guestEmail: "sent" | "not_configured" | "failed" = "not_configured";
            const brevoKey = Deno.env.get("BREVO_API_KEY");
            const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL");
            const senderName = Deno.env.get("BREVO_SENDER_NAME") ?? "King's Place Guest House";
            if (brevoKey && senderEmail) {
                try {
                    const confirmed = result.new_status === "confirmed";
                    await sendEmail(
                        brevoKey,
                        senderName,
                        senderEmail,
                        result.guest_email,
                        confirmed ? "Your King's Place stay is confirmed" : "Update on your King's Place reservation request",
                        confirmed
                            ? `Hello ${result.guest_name},\n\nYour stay at King's Place Guest House is confirmed.\n\nRoom: ${result.room_name}\nCheck-in: ${result.check_in}\nCheck-out: ${result.check_out}\n\nWe look forward to welcoming you.\n\nKing's Place Guest House`
                            : `Hello ${result.guest_name},\n\nWe are unable to accept your reservation request for ${result.check_in} to ${result.check_out} (${result.room_name}). Please contact us if you would like help with alternative dates.\n\nKing's Place Guest House`,
                    );
                    guestEmail = "sent";
                } catch (error) {
                    console.error("Reservation decision email failed:", error);
                    guestEmail = "failed";
                }
            }
            return response({ status: result.new_status, guestEmail }, 200, cors);
        }

        if (input.action !== "request") {
            return response({ error: "Unsupported booking action." }, 400, cors);
        }

        const fields = ["name", "email", "phone", "roomType", "checkIn", "checkOut"];
        if (fields.some((field) => typeof input[field] !== "string" || !input[field].trim())
            || !isValidDate(input.checkIn) || !isValidDate(input.checkOut)
            || !isValidUuid(input.idempotencyKey)
            || (input.message !== undefined && typeof input.message !== "string")) {
            return response({ error: "Complete all required booking details and try again." }, 400, cors);
        }
        if (input.name.length > 120 || input.email.length > 254 || input.phone.length > 40
            || input.message?.length > 2000 || input.checkOut <= input.checkIn) {
            return response({ error: "Some booking details are invalid or too long." }, 400, cors);
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
            return response({ error: "Enter a valid email address." }, 400, cors);
        }

        const brevoKey = Deno.env.get("BREVO_API_KEY");
        const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL");
        const senderName = Deno.env.get("BREVO_SENDER_NAME") ?? "King's Place Guest House";
        const publicSiteSetting = Deno.env.get("PUBLIC_SITE_URL");
        if (!brevoKey || !senderEmail || !publicSiteSetting) {
            return response({ error: "Online booking is not fully configured yet. Please email us instead." }, 503, cors);
        }
        let publicSiteUrl: URL;
        try {
            publicSiteUrl = new URL(publicSiteSetting);
            if (publicSiteUrl.pathname !== "/" || publicSiteUrl.search || publicSiteUrl.hash
                || (publicSiteUrl.protocol !== "https:" && publicSiteUrl.hostname !== "localhost"
                    && publicSiteUrl.hostname !== "127.0.0.1")) {
                throw new Error("PUBLIC_SITE_URL must be a secure website origin.");
            }
        } catch {
            return response({ error: "Online booking is not fully configured yet. Please email us instead." }, 503, cors);
        }

        const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
        if (!turnstileSecret) {
            return response({ error: "Online booking is not fully configured yet. Please email us instead." }, 503, cors);
        }
        const verified = await verifyTurnstile(
            input.turnstileToken,
            turnstileSecret,
            request.headers.get("cf-connecting-ip"),
            publicSiteUrl.hostname,
        );
        if (!verified) return response({ error: "Spam verification failed. Please try again." }, 400, cors);

        const approvalToken = `${crypto.randomUUID()}${crypto.randomUUID()}`;
        const approvalTokenHash = await sha256Hex(approvalToken);
        let result: Array<{ reservation_id: string; created_at: string; is_new: boolean; room_name: string }>;
        try {
            result = await supabaseFetch("rpc/create_reservation_request", "POST", {
                p_idempotency_key: input.idempotencyKey,
                p_room_type_slug: input.roomType,
                p_full_name: input.name.trim(),
                p_email: input.email.trim(),
                p_phone: input.phone.trim(),
                p_check_in: input.checkIn,
                p_check_out: input.checkOut,
                p_message: input.message?.trim() ?? "",
                p_approval_token_hash: approvalTokenHash,
            }) as Array<{ reservation_id: string; created_at: string; is_new: boolean; room_name: string }>;
        } catch (error) {
            const databaseError = error as Error & { code?: string };
            if (databaseError.code === "P0001" && databaseError.message === "ROOM_NOT_AVAILABLE") {
                return response({ error: "That room type is no longer available for those dates. Please choose another date." }, 409, cors);
            }
            if (databaseError.code === "22023") {
                return response({ error: "The booking details or dates are invalid. Please check them and try again." }, 400, cors);
            }
            throw error;
        }

        const reservation = result?.[0];
        if (!reservation) throw new Error("Reservation was not saved.");

        let ownerEmailStatus: "sent" | "not_configured" | "failed" = "not_configured";
        let guestEmailStatus: "sent" | "not_configured" | "failed" = "not_configured";
        const ownerEmail = Deno.env.get("OWNER_EMAIL") ?? "kingsofplace@yahoo.com";
        if (reservation.is_new && brevoKey && senderEmail) {
            const details = [
                `Guest: ${input.name.trim()}`,
                `Email: ${input.email.trim()}`,
                `Phone: ${input.phone.trim()}`,
                `Room type: ${reservation.room_name}`,
                `Check-in: ${input.checkIn}`,
                `Check-out: ${input.checkOut}`,
                `Additional requests: ${input.message?.trim() || "None"}`,
            ].join("\n");
            try {
                const approvalLink = (decision: "confirmed" | "declined") => {
                    const params = new URLSearchParams({
                        reservationId: reservation.reservation_id,
                        approvalToken,
                        decision,
                    });
                    return `${publicSiteUrl.origin}/booking-approval.html?${params}`;
                };
                const ownerDetails = [
                    details,
                    "",
                    `Approve: ${approvalLink("confirmed")}`,
                    `Decline: ${approvalLink("declined")}`,
                ].join("\n");
                const emailResults = await Promise.allSettled([
                    sendEmail(
                        brevoKey,
                        senderName,
                        senderEmail,
                        ownerEmail,
                        "New King's Place reservation request",
                        ownerDetails,
                        input.email.trim(),
                    ),
                    sendEmail(
                        brevoKey,
                        senderName,
                        senderEmail,
                        input.email.trim(),
                        "We received your King's Place reservation request",
                        `Thank you for contacting King's Place Guest House.\n\nWe received your request for ${input.checkIn} to ${input.checkOut}. It is pending confirmation by our team; your stay is not confirmed yet.\n\nWe will contact you shortly.\n\nKing's Place Guest House`,
                    ),
                ]);
                ownerEmailStatus = emailResults[0].status === "fulfilled" ? "sent" : "failed";
                guestEmailStatus = emailResults[1].status === "fulfilled" ? "sent" : "failed";
                emailResults.forEach((emailResult) => {
                    if (emailResult.status === "rejected") {
                        console.error("Reservation email notification failed:", emailResult.reason);
                    }
                });
            } catch (error) {
                console.error("Reservation email notification failed:", error);
                ownerEmailStatus = "failed";
                guestEmailStatus = "failed";
            }
        }

        const messageStatus = reservation.is_new
            ? await sendOptionalMessage(
                `New reservation request: ${input.name.trim()} | ${reservation.room_name} | ${input.checkIn} to ${input.checkOut} | ${input.phone.trim()}`,
            )
            : "not_configured";

        return response({
            reservationId: reservation.reservation_id,
            requestReceived: true,
            notifications: {
                ownerEmail: ownerEmailStatus,
                guestEmail: guestEmailStatus,
                smsOrWhatsApp: messageStatus,
            },
        }, 201, cors);
    } catch (error) {
        console.error("Booking request failed:", error);
        return response({ error: "We could not process your request right now. Please try again or email us." }, 500, cors);
    }
});
