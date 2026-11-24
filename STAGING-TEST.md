# Auto Connect test launch

This branch builds on the security implementation and runs as a separate Railway `staging` environment. It uses a new database on a persistent volume, not live user data.

Runtime uses Node 24, `NODE_ENV=production`, `APP_ENV=staging`, HTTPS `PUBLIC_ORIGIN`, `HOST=0.0.0.0`, port 8080 and `/data/apex.sqlite` on the attached volume. Build with `pnpm install --frozen-lockfile --prod=false --ignore-scripts && pnpm build`; start with `node server.mjs`.

The test-site notice appears on every page. Payment initialization and verification are explicitly disabled. No payment or identity provider secrets are configured. Seller drafts and review workflows can be tested, but paid listing publication and provider verification remain unavailable. Sample inventory is illustrative.

Staging may start without an email provider; it does **not** bypass email-verification checks or mandatory administrator MFA. New accounts cannot make changes until verified. The initial administrator is provisioned by the host and must enroll an authenticator before admin access. The administrator may manually verify disposable tester accounts through the existing account operations controls. Real email delivery can be configured separately; codes are never shown or logged as a substitute for email.

Runtime secrets are generated independently and stored in Railway variables, never in this branch. To obtain the initial administrator credentials, use the service's `APEX_ADMIN_EMAIL` and `APEX_ADMIN_PASSWORD` variables in your own Railway dashboard. Enrollment revokes the first login session, so wait for a fresh authenticator code before signing in again. Remove the bootstrap password variable after recording credentials securely; deleting it does not change the already provisioned account password.

Before real launch, use `APP_ENV=production`, configure and test email/payment/identity providers, remove the test notice through the environment setting, review sample-inventory handling, and finish the infrastructure tasks in `SECURITY-STRATEGY.md`. Do not enter live identity documents, payment information or customer records into this test site.
