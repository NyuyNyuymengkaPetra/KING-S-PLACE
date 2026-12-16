# Supabase booking deployment

The public site sends reservation requests to the `booking` Edge Function. Turnstile verification is mandatory. The function calls the database with its server-side service-role key and creates a `pending` reservation; staff approval is still required before a stay is confirmed.

## Project and public browser settings

The public settings in `booking-config.js` point to Supabase project `trctaokmpnztwfrtpegh`. They contain only the project's publishable/anon key and Cloudflare Turnstile site key. These browser-visible values are not secrets. Never put a Supabase service-role key, Brevo API key, or Turnstile secret in a frontend file.

The deployed page origin is `https://nyuynyuymengkapetra.github.io`; its project page URL is `https://nyuynyuymengkapetra.github.io/KING-S-PLACE/`.

## Required one-time setup

1. In Cloudflare Turnstile, ensure the widget site key in `booking-config.js` is active and its allowed hostname includes `nyuynyuymengkapetra.github.io` (hostname only, no path). Keep the matching Turnstile secret key private.
2. In Brevo, verify the sender domain and sender address. Reservation submission currently requires Brevo configuration so that the owner receives the existing approve/decline links.
3. In Supabase, link the project and inspect migration history before applying any SQL. The verified remote ledger has the baseline migration `20261212000000` applied; `20261215000000` and later migrations were pending at the last check. Preserve applied migration files and use forward-only migrations. Deploying the Edge Function does not apply SQL migrations.

   ```sh
   supabase login
   supabase link --project-ref trctaokmpnztwfrtpegh
   supabase migration list --project-ref trctaokmpnztwfrtpegh
   supabase functions deploy booking
   ```

4. Set the Edge Function secrets in Supabase (never in `.env`, HTML, or JavaScript):

   ```sh
   supabase secrets set \
     ALLOWED_ORIGINS="https://nyuynyuymengkapetra.github.io" \
     PUBLIC_SITE_URL="https://nyuynyuymengkapetra.github.io/KING-S-PLACE/" \
     TURNSTILE_SECRET_KEY="YOUR_TURNSTILE_SECRET" \
     BREVO_API_KEY="YOUR_BREVO_API_KEY" \
     BREVO_SENDER_NAME="King's Place Guest House" \
     BREVO_SENDER_EMAIL="YOUR_VERIFIED_SENDER_ADDRESS" \
   OWNER_EMAIL="kingsofplace@yahoo.com" \
   ADMIN_EMAILS="AUTHORIZED_STAFF_EMAILS_COMMA_SEPARATED"
   ```

   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the Edge Function runtime. Do not copy the service-role key into this repository.

5. In Supabase Table Editor, review `public.room_types`. The migration adds the three public website room choices without deleting or overwriting existing categories. Their initial capacity is conservatively set to one unit each; adjust capacity only to match verified real inventory before accepting public bookings.

6. To use the private web dashboard, enable Supabase Auth email sign-in, ensure each authorized staff address already has an account, and add `https://YOUR_PUBLIC_DOMAIN/admin.html` to the Auth redirect URL allowlist. Keep `ADMIN_EMAILS` restricted to staff accounts. The dashboard reads and changes reservations only through the Edge Function; anonymous browser clients do not receive reservation-table access.

## Approval and data access

Reservations are stored with `pending` status and count against availability. The owner email contains one-time approve/decline links; authorized staff can also review and decide requests in `admin.html`. Only the server Edge Function can execute the `SECURITY DEFINER` booking and approval RPCs; anonymous and authenticated clients retain no table access, and RLS remains enabled. Approval emails require the Brevo secrets above.

If setup is incomplete or a provider rejects a request, the form displays an error and does not claim the reservation was saved. No test reservation is inserted during deployment checks; verify in Supabase using a real, authorized test request and remove test data only through your normal data-management process.
