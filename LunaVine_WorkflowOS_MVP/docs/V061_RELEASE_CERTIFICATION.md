# Luna Vine WorkflowOS v0.6.1 — Events & Fundraising Release Certification

## Certification decision

Application code gate: **PASS**.
Live payment-method gate: **HOLD until merchant configuration and controlled checkout tests complete**.
Production customer launch: **HOLD**.

This certification covers the defined v0.6.1 functional, security, lifecycle, access, payment-attribution, refund/cancellation, privacy, and route-isolation conditions. It does not claim that every theoretically possible failure mode has been proven. Live third-party payment behavior must be verified after merchant activation.

## Executed test results

- Service/database/payment-reconciliation simulation: **38/38 PASS**.
- Request/route/public-private isolation simulation: **11/11 PASS**.
- Total executed application conditions: **49/49 PASS**.
- Fresh SQLite migration application for 0001–0008: **PASS**.
- Strict TypeScript compile of Events service and dependencies: **PASS**.
- Full source strict TypeScript compile with Cloudflare Worker type stub: **PASS**.

## Defects found and corrected during certification

1. Draft/review events could be addressable by public code/link. Public retrieval is now restricted to publishable lifecycle states.
2. Invalid lifecycle jumps could be attempted. Explicit lifecycle transitions are now enforced.
3. Events could be opened without an active catalog item. OPEN now requires at least one active item.
4. Invalid order windows could be saved/opened. Close-before-open is rejected.
5. Quantity tampering could be silently clamped. Fractional, negative, and over-maximum values are now rejected.
6. Late-order tokens could be issued/used in inappropriate lifecycle states. Status restrictions are now enforced.
7. Percentage fundraiser proceeds were calculated from total paid value that could include tax/shipping. They now use product subtotal.
8. Paid webhook replay with a new webhook ID could regress an already-paid/refunded state. Reconciliation is now idempotent at order level.
9. Event/group attribute tampering or Shopify line-item mismatch could be booked as paid. Mismatches now route to payment review without recognizing event revenue.
10. Unknown event-order intent references from valid Shopify webhooks could cause retry loops. They are now recorded for manual review.
11. Public fundraiser progress excluded partially/full-refunded order states instead of showing net results. It now reports net revenue/proceeds.
12. Event page could display an order form solely because a late-token string existed. The token and live order window are now validated before showing the form.

## Core conditions passed

- Unique event slug/code generation.
- Private-by-link event access.
- Draft-event non-disclosure.
- School/class/group scoping.
- Empty-cart rejection.
- Invalid group rejection.
- Quantity bounds and integer validation.
- Event and bulk coupon selection.
- Shopify cart URL contains only opaque event identifiers.
- Normal closed-event ordering blocked.
- Valid late-order access works only within token limits.
- Expired/overused late token rejected.
- Temporary Event Admin scope, expiry, and revocation enforced.
- Webhook secret missing -> fail closed.
- Invalid Shopify HMAC -> rejected.
- Signed paid webhook -> correct order reconciliation.
- Fixed fundraiser proceeds -> correct.
- Percentage proceeds -> product subtotal based.
- Duplicate paid/refund webhook idempotency.
- Tampered event attribution -> review, not revenue.
- Tampered line items -> review, not revenue.
- Partial refund -> net revenue/proceeds/quantity reduced.
- Full refund -> net revenue/proceeds zeroed.
- Paid cancellation does not erase accounting without refund.
- Unpaid linked cancellation -> CANCELLED.
- PII retention purge removes personal values but preserves financial record.
- CSV export retains net financial reporting.
- Public Worker cannot expose internal OS routes.
- Private OS requires authentication.
- Public event order requires privacy acknowledgment.
- Valid public order redirects only to Luna Vine Shopify cart.

## Live payment gateway gate

Required for full launch certification:

1. Shopify Payments activated and verified for Luna Vine Apparel.
2. Credit/debit card success and negative cases tested in Shopify test mode.
3. PayPal Wallet confirmed in Shopify Payments.
4. Venmo confirmed for an eligible U.S. customer/device.
5. Cash App Pay merchant eligibility and Afterpay/Cash App Pay integration approved and activated.
6. One controlled production payment/refund for payment methods that cannot be tested in Shopify test mode, only after explicit owner approval for any real charge.
7. Webhook reconciliation verified on deployed events Worker.
8. No auto-fulfillment during payment testing.
9. Test mode disabled before customer launch.

Until these complete, the Events platform may be deployed for configuration and non-payment testing, but real customer ordering remains HOLD.
