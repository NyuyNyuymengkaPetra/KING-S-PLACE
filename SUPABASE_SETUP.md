# Supabase booking deployment

The public site sends reservation requests to the `booking` Edge Function. Spam is filtered with a hidden honeypot field: requests that fill it get a fake success reply and are neither saved nor emailed. There is no CAPTCHA, so watch for junk pending requests and decline them. The function calls the database with its server-side service-role key and creates a `pending` reservation; staff approval is still required before a stay is confirmed.

## Project and public browser settings

The public settings in `booking-config.js` point to Supabase project `trctaokmpnztwfrtpegh`. They contain only the project's publishable/anon key, which is not a secret. Never put a Supabase service-role key or Brevo API key in a frontend file.

The deployed site is hosted on Cloudflare Pages at `https://king-s-place.pages.dev/`. Its origin is `https://king-s-place.pages.dev` and the admin page is `https://king-s-place.pages.dev/admin.html`.

## Required one-time setup

1. In Brevo, verify the sender domain and sender address. Reservation submission currently requires Brevo configuration so that the owner receives the existing approve/decline links.
2. In Supabase, link the project and inspect migration history before applying any SQL. The verified remote ledger has the baseline migration `20261212000000` applied; `20261215000000` and later migrations were pending at the last check. Preserve applied migration files and use forward-only migrations. Deploying the Edge Function does not apply SQL migrations.

   ```sh
   supabase login
   supabase link --project-ref trctaokmpnztwfrtpegh
   supabase migration list --project-ref trctaokmpnztwfrtpegh
   supabase functions deploy booking
   ```

3. Set the Edge Function secrets in Supabase (never in `.env`, HTML, or JavaScript):

   ```sh
   supabase secrets set \
       ALLOWED_ORIGINS="https://king-s-place.pages.dev" \
       PUBLIC_SITE_URL="https://king-s-place.pages.dev/" \
     BREVO_API_KEY="YOUR_BREVO_API_KEY" \
     BREVO_SENDER_NAME="King's Place Guest House" \
     BREVO_SENDER_EMAIL="YOUR_VERIFIED_SENDER_ADDRESS" \
   OWNER_EMAIL="kingsplaceguesthouse@gmail.com" \
   ADMIN_EMAILS="AUTHORIZED_STAFF_EMAILS_COMMA_SEPARATED"
   ```

   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the Edge Function runtime. Do not copy the service-role key into this repository.

4. In Supabase Table Editor, review `public.room_types`. The website offers Large Apartment, Smaller Apartment, Studio and Single Room; the older feature-based options are inactive. Keep each capacity in line with the real number of units.

5. To use the private web dashboard, enable Supabase Auth email sign-in, ensure each authorized staff address already has an account, set the Auth **Site URL** to `https://king-s-place.pages.dev/`, and add both `https://king-s-place.pages.dev/admin` and `https://king-s-place.pages.dev/admin.html` to the Auth redirect URL allowlist. Cloudflare Pages serves the admin route as `/admin`, which is the URL the sign-in flow uses. Keep `ADMIN_EMAILS` restricted to staff accounts. The dashboard reads and changes reservations only through the Edge Function; anonymous browser clients do not receive reservation-table access.

## Approval and data access

Reservations are stored with `pending` status and count against availability. The owner email contains one-time approve/decline links; authorized staff can also review and decide requests in `admin.html`. Only the server Edge Function can execute the `SECURITY DEFINER` booking and approval RPCs; anonymous and authenticated clients retain no table access, and RLS remains enabled. Approval emails require the Brevo secrets above.

If setup is incomplete or a provider rejects a request, the form displays an error and does not claim the reservation was saved. No test reservation is inserted during deployment checks; verify in Supabase using a real, authorized test request and remove test data only through your normal data-management process.
