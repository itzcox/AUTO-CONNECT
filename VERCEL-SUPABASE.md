# Auto Connect: Vercel + Supabase migration

## What this branch changes

The existing Vite frontend is hosted on Vercel. Its same-origin `/api/*` requests go to a Vercel Node function. That function runs the existing buyer, seller, admin, moderation and billing workflows asynchronously against Supabase PostgreSQL. Vehicle image bytes are kept in a private Supabase Storage bucket and returned only through the existing authorized media endpoint.

Supabase Auth verifies passwords, handles signup and email verification, and changes passwords. Password hashes are no longer written to the marketplace database by cloud registration. The application retains its server-side HttpOnly session cookies, local account suspension/session revocation, CSRF checks and encrypted authenticator MFA. Supabase tokens never enter browser storage. Changing or banning an account in the Supabase dashboard does not revoke these separate app sessions automatically: use the application suspension/revoke-session controls as well. Existing identity/payment provider integrations stay server-side. Staging disables listing-fee checkout and payment verification.

There is no persistent local SQLite dependency on the Vercel request path. The original SQLite implementation remains available for local development and its existing test suite; it is not the Vercel deployment backend. The cloud build translates the existing synchronous operations into awaited cloud operations so the original ownership, staff permissions and workflow validation remain the source of truth. Generated modules are rebuilt by `pnpm build:cloud` and are not hand-edited.

## Current activation status

Code migration and isolated tests are prepared in PR #3. The Supabase project `AUTO-CONNECT-test` (`xlqwhkrtoekrzqbfhgkt`, London / eu-west-2) is active. Both reviewed migrations were applied successfully: 48 application tables exist with RLS enabled, and the vehicle-media bucket is private. The security advisor reports informational “RLS Enabled No Policy” findings, expected for this private server-only schema; no browser access policies have been added.

The Vercel dashboard confirmed creation of `auto-connect-test` from the `auto-connect-test` branch, an alias of commit `5bc95837d03e847be6b5e63bb103f94dab620803`. The dashboard import succeeded using this simple branch name after the original slash-containing branch URL failed. Vercel connector project creation returned 403; dashboard creation succeeded, but the connector has not yet listed the new project.

No deployment has started. Runtime credentials, Supabase email template/delivery, administrator enrollment, backups and live end-to-end tests remain pending. Automatic approval review blocked the optional Vercel/Supabase integration pending explicit authorization for database credential access. No live SQLite data or existing passwords have been copied. New staging accounts will use Supabase Auth; old account migration requires an explicit ID-mapping and password-reset plan.

## Deployment

1. Create a separate Supabase staging project. Run `supabase/migrations/202611250001_marketplace.sql` and then `202611250002_storage.sql` as reviewed migrations. The first creates the application's private `auto_connect` schema with row-level security enabled and no browser/anonymous grants. Keep that schema out of the Supabase exposed-schema list. The second creates a private `auto-connect-vehicle-media` bucket. It must stay private.
2. Use the Supabase transaction-pooler connection string for `DATABASE_URL`. TLS certificate verification stays enabled and prepared statements are disabled for pooler compatibility. The connection role needs access to the private schema; protect this server credential. For production, use a restricted server role with only necessary schema/table/sequence permissions and suitable RLS policies rather than exposing an owner connection.
3. Set server-only Vercel variables: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_MEDIA_BUCKET=auto-connect-vehicle-media`, `SECURITY_ENCRYPTION_KEY`, `NODE_ENV=production`, `APP_ENV=staging` and the exact HTTPS `PUBLIC_ORIGIN`. Generate a fresh independent 32-byte encryption key encoded as 64 hex characters. Never prefix database credentials or the service-role key with `VITE_`. The frontend does not need either key.
4. Require email confirmation in Supabase Auth. Configure the signup-confirmation email template to include `{{ .Token }}` as the code entered on Auto Connect's Account security page. Configure SMTP and test actual delivery/rate limits before inviting testers. Do not disable email confirmation to work around delivery failures. The application accepts the provider's email OTP and does not manufacture or log codes.
5. Import `itzcox/AUTO-CONNECT` into Vercel using this migration branch, Node 24, and the checked-in `vercel.json`. Build: `pnpm build:cloud && pnpm build`. Output: `dist`. Requests use the raw Web Request handler so provider webhook signatures can be checked against exact bytes. Preview deployments need a matching `PUBLIC_ORIGIN`; if it is omitted, the API uses Vercel's generated deployment URL, not an untrusted request header.
6. Create/confirm your administrator in Supabase Auth, then run `node --env-file-if-exists=.env scripts/provision-cloud-admin.mjs AUTH_USER_UUID` from an authorized operator machine with the server credentials. This explicitly grants the app role and revokes old app sessions. No public signup can choose the administrator role. Sign in and enroll the existing authenticator before accessing admin functions.
7. Optionally seed disposable sample inventory on staging with `pnpm build:cloud` then `node --env-file-if-exists=.env scripts/seed-cloud.mjs`. Seeding is never performed on production cold starts. Use only test details and keep real payment/provider keys unconfigured during the trial.
8. Verify live signup/email confirmation, login, admin MFA, listing drafts, image upload/access, searches/favourites, participant-only conversations, staff restrictions, payment rejection on staging and database persistence across deployments. Hosted provider and browser checks are required before claiming the migration is live.

## Security and operational limits

- RLS is enabled and browser roles have no access to the private schema. The API's trusted server connection uses the existing explicit role, owner and organization checks. This architecture does not expose direct client-side SQL or a general SQL RPC.
- Image objects are private. Service-role Storage access occurs only on the backend after API authorization. Removed image metadata may leave an orphaned private object; set a retention/cleanup job before large-scale use.
- Supabase-managed Auth has provider rate limits; the cloud middleware also persists per-account login/registration and per-user security-attempt budgets in PostgreSQL so retries cannot evade them by hitting another function instance. Edge IP limits and a reviewed WAF remain deployment configuration.
- App sessions and custom MFA remain part of the server security model; Supabase MFA and Supabase session management are not being substituted silently. Support recovery and app session revocation must be tested.
- Existing SQLite backup scripts do not back up Supabase. Configure PostgreSQL/Storage backups, encrypted offsite exports and restore drills for the selected Supabase plan. Platform features and retention depend on the plan; they are not activated by this code.
- Realtime conversations currently retain the existing request/polling behavior. Supabase Realtime subscriptions are not claimed as implemented.
- Existing encrypted MFA secrets require the matching encryption key. Preserve/recover it before importing those records. Do not import old password hashes as Supabase Auth passwords.
- No hosting plan was upgraded, no paid subscription was accepted, and no Railway resource was deleted as part of this migration.

## Checks

`pnpm test` rebuilds the cloud API and runs both existing and cloud regression tests. The cloud tests use an isolated PostgreSQL engine (PGlite) for SQL/schema/API checks and a mocked Supabase Auth provider. They include private-schema denial for the anonymous role and a Web Request/cookie smoke check. They do not prove live Supabase email or Storage operation. `pnpm build:cloud && pnpm build` packages the deployment. A successful local build is not a successful hosted deployment.
