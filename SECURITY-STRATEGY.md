# AUTO CONNECT — security implementation and report

Prepared 22 November 2026 against main commit `a5cd4e3cf1656c3a752ed726876058e088edbc43`.

**Result: application security changes are prepared and tested. Production security is not fully activated.** Cloudflare, hosting controls, secret configuration, off-host backups, alert delivery and external scans still require deployment access. This report does not certify that the website is secure or that these services are running.

## The eight requested controls

| Control | Implemented or verified in the repository | Remaining activation or limitation |
| --- | --- | --- |
| 1. Cloudflare protection | Deployment procedure below covers proxied DNS, origin restrictions and HTTPS. | No Cloudflare zone or account was available. DDoS/bot protection is not activated by this PR. |
| 2. Authentication | Existing salted scrypt password hashes and minimum 12-character passwords retained. Added email verification, optional user authenticator 2FA, mandatory admin 2FA in production, replay protection, encrypted authenticator secrets and revocation of existing sessions on enrollment. | Configure mail delivery and the encryption key. Recovery remains an operator procedure. No claim of a compromised-password database check or phishing-resistant passkeys. |
| 3. Database security | Database file mode 0600, new data directories mode 0700, MFA secrets encrypted using AES-256-GCM, verification tokens and session identifiers stored as hashes. Existing parameterized queries retained. Full VIN removed from public listing serialization. | SQLite and other profile/message fields are not encrypted by this code. Encrypted hosting volumes, restricted OS/service access and protected key storage are required. |
| 4. Vulnerability monitoring | Added weekly Dependabot configuration for packages and Actions, CI tests/build/high-severity dependency audit, optional Snyk scan. Local dependency audit found no known vulnerabilities. | Workflow execution and alerts were not observed. Dependabot vulnerability/security updates must be enabled in GitHub settings. Snyk needs `SNYK_TOKEN`; without it the job explicitly reports that scanning is unconfigured. |
| 5. WAF/application protections | Existing CSRF, role checks, parameterized queries and security headers retained. Closed source-directory serving fallback, deny sensitive extensions/dotfiles and symlinks outside web root. Added request timeouts, input bounds and bounded login throttling. | A WAF is an edge service; configure Cloudflare rules separately. Per-process login limits do not replace distributed edge limits. No assurance that every possible XSS/SQLi path has been eliminated. |
| 6. Backups | Added consistent SQLite WAL-aware snapshots, streaming AES-256-GCM backup encryption, tamper detection, integrity/foreign-key checks, restore to a new file only and token/session revocation on restore. Daily timer examples run a restore check after every backup. | Timer installation, off-host replication, retention and failure alerts remain hosting work. Losing the backup key makes archives unusable. Plaintext working snapshots require an encrypted host/temp volume. |
| 7. Security testing | Added regression tests for source/secret leakage, admin MFA gating, CSRF, email token replay, MFA replay, encryption, rate limits and backup restore/tampering. Build and test suite pass. | OWASP ZAP, Mozilla Observatory and SSL Labs scans have not run: no deployed target was supplied. No browser end-to-end test or penetration-test certification is claimed. |
| 8. Continuous monitoring | Structured security events go to stdout, a security-events table and the existing admin audit log. Includes login results, MFA setup/failures, verification events, origin/CSRF denials and HTTP 401/403/429. Backup runner emits success/failure events and exits nonzero on failure. | Logs still need a protected external sink, retention, detection rules and an on-call destination. The application alone does not provide live breach alert delivery. Repeated identical events are capped to reduce log flooding. |

## Main findings corrected

1. **Project files could be served when `dist` was missing.** The old static root defaulted to the repository directory. Requests for source, configuration or local files could therefore reach files outside a compiled frontend. The static root now defaults to `public`, production refuses to start without `dist/index.html`, and sensitive paths are rejected explicitly.
2. **Administrator password-only access.** Production administrators now receive only a restricted session until authenticator setup is complete. The gate runs before buyer/seller/admin/billing modules, covering their routes as well as the original admin endpoints. Enrollment revokes every existing session; subsequent sign-in requires password plus a fresh code.
3. **Email ownership was not checked.** An authenticated verification flow now sends a random code to the account's stored email, stores only its hash, expires it after 30 minutes and consumes it once. Production blocks unverified users from writes except the necessary account-security, login and logout endpoints.
4. **Full VIN could be serialized with public vehicle data.** Public listing serialization now removes the VIN field.
5. **No executable encrypted backup/restore workflow.** The repository now includes a tested implementation and a scheduler template.

## Validation actually performed

- `pnpm install --frozen-lockfile --ignore-scripts` — passed; lockfile unchanged.
- `pnpm test` — 12 tests passed, including the existing marketplace, buyer, seller, admin and billing journeys plus the new security tests. Several tests contain multiple assertions.
- `pnpm build` — passed. The local source snapshot omitted existing binary fonts/images; Vite reported unresolved font warnings. Those unchanged assets remain in the original GitHub tree and are not deleted by this change.
- `pnpm audit --audit-level=high` — completed: no known vulnerabilities found at the time of the check. This is a point-in-time dependency result, not proof against unknown vulnerabilities.
- Email delivery was tested with a mock provider; no real verification email was sent. 2FA and backups were tested locally with disposable secrets/databases. No live user database was changed.
- Live CDN/WAF, TLS, provider email delivery, scheduled job execution, offsite backup transfer, alert delivery and browser UI behavior remain deployment acceptance checks.

## Activate authentication and storage safely

1. Use Node 24 on a maintained host with a persistent encrypted volume. Run the application as its own unprivileged OS account. SQLite must not be placed in a public directory or exposed as a network service. Keep database, WAL, SHM, backup and temporary files inaccessible to other users.
2. Build the frontend. Set `NODE_ENV=production` and an exact HTTPS `PUBLIC_ORIGIN`, without a trailing path or slash. Production startup now fails if the frontend build, mail configuration or MFA encryption key is missing.
3. Generate **two independent** 32-byte random keys, one for `SECURITY_ENCRYPTION_KEY` and one for `BACKUP_ENCRYPTION_KEY`. Use a password/secret manager. Do not paste either into Git, frontend variables, issue comments or logs. Save protected recovery copies separately from the host. A key change requires an intentional migration; replacing the MFA key makes existing authenticator secrets unreadable.
4. Configure `RESEND_API_KEY` and a verified sender in `MAIL_FROM`. Grant only the sending permission required. The verification endpoint sends codes to the authenticated account's saved email only. Provider outages return an explicit delivery error; there is no plaintext token logging fallback.
5. The first administrator is still provisioned using `APEX_ADMIN_EMAIL` and a unique password of at least 16 characters. Remove bootstrap credentials from the running environment after provisioning. Production treats this operator-provisioned administrator email as trusted; new buyer/seller emails must be verified.
6. Sign in, open `/security`, enter the existing password and add the displayed secret to a trusted time-based authenticator app. Confirm a six-digit code. All old sessions are revoked. Wait for the next code and sign in again. Test this before inviting other administrators.
7. Test registration, verification, account writes and admin denial without 2FA on staging. Optional `REQUIRE_EMAIL_VERIFICATION=true` and `REQUIRE_ADMIN_MFA=true` let staging enforce the same gates without changing `NODE_ENV`.
8. Recovery: an authorized host operator must verify the account owner out of band, revoke all of that user's sessions, remove only their `account_mfa` row, record the recovery event and supervise reenrollment. Production admin access remains gated until a new factor is confirmed. No public password-only MFA reset endpoint is provided. Keep a separate operator recovery route; test it before launch.

## Activate Cloudflare and WAF

1. Add the production domain to the correct Cloudflare account, review DNS and proxy only the intended web/API records. Nameserver/DNS changes must be reviewed with the domain owner because they can affect email and other services.
2. Install a valid origin certificate and select **Full (strict)** TLS mode. Enable HTTPS redirects. The origin must have working HTTPS before this switch.
3. Restrict origin ingress to the trusted proxy/tunnel. Prevent public access to the raw application port. Set `TRUST_PROXY=true` only where the trusted proxy strips/replaces forwarding headers; never rely on arbitrary client-supplied forwarding headers. Application login throttling deliberately uses the socket address, so configure per-client edge limits to avoid grouping all users behind the proxy into one application bucket.
4. Enable the managed WAF rulesets and OWASP rules available to the selected plan. Start in staging, observe false positives, then enforce. Do not disable SQLi/XSS rules broadly for the admin/API routes. Managed-rule and bot features depend on the account plan.
5. Set edge login, registration, email-verification and MFA-attempt limits. Add managed challenges to suspicious interactive traffic; do not challenge provider webhooks or legitimate APIs in ways their clients cannot satisfy. Webhook signature checks remain required regardless of edge rules.
6. Validate real buyer/seller/admin use and signed Paystack/identity webhooks. Bypass cache for `/api/*`, authenticated content and account pages; never cache private responses or verification results.

Official references: [Cloudflare WAF managed rules](https://developers.cloudflare.com/waf/managed-rules/), [Full (strict) TLS](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/), [Resend email API](https://resend.com/docs/api-reference/emails/send-email).

## Activate backups and monitoring

`pnpm security:backup` requires absolute `DATABASE_PATH`, `BACKUP_DIRECTORY` and the separate `BACKUP_ENCRYPTION_KEY`. Each run creates an encrypted archive and restores it into a temporary isolated location for integrity checks. It never replaces the live database.

For a Linux systemd host, review the example service/timer in `deploy/`, adapt the OS account, node executable and paths, and install the units through the hosting operator. Put only backup environment variables in `/etc/auto-connect/backup.env`, readable by the required service account only. The example Node path must be changed if Node is installed elsewhere. The timer is daily at 02:30 UTC with a small randomized delay; it is a template, not an already installed schedule.

Replicate encrypted archives to a separately controlled private object store with versioning/retention. Keep encryption keys separate from the archive store. Start with a daily backup and 30-day retention target, then set recovery-point/recovery-time objectives based on the actual business. A daily job alone cannot meet a recovery objective shorter than 24 hours. Test a full application restore and key recovery periodically on an isolated host.

Forward structured application/systemd logs to a protected monitoring service. Alert on repeated login/MFA failures, unexpected admin actions, 401/403/429 spikes, API/database failures, `backup.failed`, and missing daily backup success. Restrict log readers and set retention; the local security and audit tables do not have automated retention in this change. Logs exclude passwords, verification tokens and MFA secrets but user IDs remain personal account data.

## External testing and release gate

Run an OWASP ZAP baseline scan against an explicitly authorized staging URL. Review passive findings first; an active scan requires a controlled target and can change data. Run Mozilla Observatory and SSL Labs against the deployed hostname to validate headers and TLS. Keep dated reports, resolve findings and rerun affected checks. These scans do not replace access-control tests or a manual security review.

Before release, confirm every external dependency: Cloudflare/WAF enabled, origin restricted, TLS validated, encrypted host storage, mail sender tested, administrator enrolled, independent key recovery tested, CI checks observed, off-host backup restored, monitoring alerts delivered, and external scan findings resolved or explicitly accepted by the responsible owner. This PR does not perform those infrastructure changes.
