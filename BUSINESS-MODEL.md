# Auto Connect business model

Auto Connect is a paid advertising/listing service. Sellers pay Auto Connect to publish a listing. Buyers contact sellers and arrange the physical purchase and payment directly. Auto Connect does not collect vehicle purchase payments, hold customer funds, provide a buyer cart/checkout, or pay seller proceeds.

## Publishing
Preparing a draft is free. Submit a listing, pay its publication fee through a hosted payment page, and obtain marketplace approval. Public browsing, listing details and listing photographs enforce payment as well as the existing seller/profile and identity requirements. Demo inventory remains explicitly illustrative. Duplicate listings have separate IDs and need separate fees. Resuming the same paid listing does not charge again.

The initial implementation is a one-time fee per listing. No subscription, renewal period, expiry, commission or automatic recurring charge is introduced. The owner still needs to confirm the amount, currency, receiving payment service and any publication-duration/refund policy. Configuration remains blank and checkout disabled until that decision is made.

## Payment integration
An optional Paystack hosted-checkout adapter is prepared. It is inactive unless `LISTING_PAYMENT_PROVIDER=paystack`, a secret key and a positive fee are configured on the server. `LISTING_FEE_AMOUNT_MINOR` is the fee in the currency's smallest unit. Never place real keys in source control or chat.

The server derives the amount, currency, listing and seller. Client-supplied prices and paid flags are ignored. Signed payment notifications and server-side provider verification confirm the exact reference, amount, currency and success state before a publication entitlement is granted. A browser redirect is not payment proof. Production requires a live provider payment; test payments cannot publish production listings. Unknown listings, other sellers' payments and buyer checkout attempts are rejected.

- Webhook: `/api/listing-billing/webhook`
- Seller screen: `/dealer/dashboard?seller=billing`
- Admin screen: `/admin?section=billing`

The admin ledger is read-only. Generic legacy buyer/subscription billing routes are disabled. Live advertising revenue is derived only from verified live seller listing-fee payments. Old records are retained, not deleted or reclassified as advertising payments. A verified payment does not transfer ownership of a vehicle or imply the vehicle is sold.

Actual collection has not been activated or exercised against a live account. Production activation still needs owner-approved pricing, merchant onboarding, live webhook setup, payment return/failure checks and an advertising refund/chargeback policy. No buyer or seller was charged during development.

## Tests
Build and API/browser journeys check the new model. Mocked-provider tests cover foreign-account access, CSRF, forged client prices, amount/currency mismatch, invalid webhook signatures, idempotent pending checkout and test/live separation. Marketplace integration tests assert unpaid approval is refused, then use an isolated database fixture representing a provider-confirmed fee for the remaining listing lifecycle. Test fixtures are not exposed as application APIs.
