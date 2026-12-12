# Supabase booking setup

The site now supports live availability, reservation requests, email receipts, and staff approval links. A reservation is **not confirmed** until a staff member approves it. Pending requests count against availability until staff approve or decline them.

## Inventory seeded by the migration

The database is initialized with:

| Room type | Units |
| --- | ---: |
| Large Apartment | 2 |
| Smaller Apartment | 2 |
| Studio | 1 |
| Single Room | 2 |

Descriptions are based on the details provided. Update `public.room_types` in Supabase if the smaller-apartment details or any inventory changes.

## 1. Create and link a Supabase project

Install the Supabase CLI, create a project, then from the repository root run:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

The migration creates the room inventory, private reservation records, date-overlap availability checks, and transaction-safe booking/approval functions. Reservation data is not readable by anonymous website visitors.

## 2. Configure email and spam protection

1. Create a Cloudflare Turnstile widget for the website hostname. Keep its **site key** public; its **secret key** is server-only.
2. Verify a sender domain in Brevo and authenticate the sender address you plan to use.
3. Configure Supabase Edge Function secrets (replace the example values):

```sh
supabase secrets set \
  ALLOWED_ORIGINS="https://YOUR_PUBLIC_DOMAIN" \
  PUBLIC_SITE_URL="https://YOUR_PUBLIC_DOMAIN" \
  TURNSTILE_SECRET_KEY="YOUR_TURNSTILE_SECRET" \
  BREVO_API_KEY="YOUR_BREVO_API_KEY" \
  BREVO_SENDER_NAME="King's Place Guest House" \
  BREVO_SENDER_EMAIL="bookings@YOUR_VERIFIED_DOMAIN" \
  OWNER_EMAIL="kingsofplace@yahoo.com"
```

For local testing, add `http://localhost:8000` or `http://127.0.0.1:8000` to `ALLOWED_ORIGINS`. Separate multiple origins with commas. Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the function runtime.

Deploy the function:

```sh
supabase functions deploy booking
```

## 3. Set public website configuration

In `booking-config.js`, set the Supabase project URL, the project's public `anon` key, and the Turnstile **site key**:

```js
window.KINGS_PLACE_CONFIG = Object.freeze({
    supabaseUrl: "https://YOUR_PROJECT_REF.supabase.co",
    supabaseAnonKey: "YOUR_PUBLIC_ANON_KEY",
    turnstileSiteKey: "YOUR_TURNSTILE_SITE_KEY",
});
```

The anon key and Turnstile site key are intended for public browser use. **Never** put the Supabase service-role key, Brevo API key, Turnstile secret, or Twilio auth token in this file or any other browser-delivered file.

Deploy the static site over HTTPS. The configured `PUBLIC_SITE_URL` must be its origin, without a trailing slash. Owner approval links point to `booking-approval.html`.

## 4. Approving and managing requests

- Brevo sends the owner an email with one-time **Approve** and **Decline** links.
- The guest receives an email receipt when the request is stored. After staff approval or decline, the guest is automatically emailed the decision.
- Requests in `pending` status temporarily reserve inventory. Review pending requests promptly; approve/decline links are single-use.
- Pending requests do not expire automatically. A request cannot be approved after its check-in date; decline stale requests to clear their status.
- If an email fails, the request remains stored. Check the Supabase Edge Function logs and contact the guest directly as needed.
- Staff can inspect reservations in the Supabase Table Editor. If changing a status directly there instead of using an approval link, contact the guest manually; direct table edits do not send a decision email.

## 5. Optional SMS or WhatsApp notifications

To notify a business-owned phone through Twilio, configure all four server-side secrets:

```sh
supabase secrets set \
  TWILIO_ACCOUNT_SID="YOUR_ACCOUNT_SID" \
  TWILIO_AUTH_TOKEN="YOUR_AUTH_TOKEN" \
  TWILIO_FROM="+15551234567" \
  TWILIO_TO="+237XXXXXXXXX"
```

For WhatsApp, use `whatsapp:+<number>` for both `TWILIO_FROM` and `TWILIO_TO`, with an approved Twilio WhatsApp sender and any required templates/recipient opt-in. SMS/WhatsApp is optional and does not block saving a booking if Twilio is unavailable.

## Local preview

With the site configuration filled in and the function allowing the local origin:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. Keep all server secrets in Supabase Function Secrets; do not add them to `.env` values used by the static site.
