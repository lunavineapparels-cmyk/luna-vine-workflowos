# Luna Vine WorkflowOS v0.6 — Events & Fundraising Platform

## Purpose

Events & Fundraising extends BrandOS V5.1 with a reusable commerce program for schools, PTO/PTA groups, field days, teams, nonprofits, reunions, corporate programs, community events, and other group-order or fundraising campaigns.

The public customer experience is hosted at `events.lunavineapparel.com`. Event administration remains inside the protected WorkflowOS at `os.lunavineapparel.com/events`.

## Architectural boundary

- **WorkflowOS** owns event setup, class/group structure, product mapping, temporary access, order attribution, reports, fundraising calculations, late-order controls, audit, and privacy retention.
- **Shopify** owns checkout, payment authorization, taxes, discounts, order lifecycle, refunds, and payment-card data.
- **Cloudflare Access + WorkflowOS RBAC** protect internal event administration.
- **D1** stores event configuration and order-attribution records.
- **R2** remains available for governed evidence/assets; public event pages do not expose private evidence.

WorkflowOS never stores payment-card data.

## Event lifecycle

`DRAFT → REVIEW → OPEN → CLOSED → FULFILLMENT → COMPLETED → ARCHIVED`

`CANCELLED` is available for abandoned programs. Only the Super User or Owner/Executive may open, close, reopen, cancel, or archive public ordering.

## Unique event pages

Every event receives:

- canonical event ID;
- unique URL-safe slug with random suffix;
- short public event code (`LV-XXXXXX`);
- organization and event type;
- event/order/pickup dates;
- unique group/class structure;
- event-specific catalog mapped to Shopify variant IDs;
- optional fundraiser goal and beneficiary;
- optional event, bulk, and post-event coupon codes;
- private-by-link visibility by default.

There is no public directory of school events by default.

## School use case

A school program can define classes, grades, teams, or other groups and optionally identify a teacher/coordinator. Buyers select the relevant group and an optional recipient first name/initials for sorting. The platform intentionally does **not** require student accounts, student IDs, dates of birth, academic records, medical information, or other education-record data.

Examples:

- class apparel;
- school supplies bundles;
- field-day shirts;
- spirit week;
- graduation/reunion apparel;
- PTO/PTA fundraiser;
- team or club merchandise;
- teacher/staff apparel;
- event-specific supply kits.

## Generic fundraising use case

The same engine supports nonprofits, teams, companies, reunions, community organizations, and other events. Fundraisers can be configured as:

- no fundraiser;
- fixed contribution per item;
- percentage of paid order value.

Reports show net paid revenue and net fundraiser proceeds after reconciled refunds.

## Temporary event access

Dedicated event-scoped roles:

- `EVENT_ADMIN` — manage assigned event groups, catalog, schedule, reports, and late-order links;
- `EVENT_REPORT_VIEWER` — read assigned event reports only;
- `EVENT_FULFILLMENT` — packing/pickup/report visibility for assigned event.

Assignments require an explicit expiry timestamp. Expired or revoked assignments stop authorizing the event immediately. These assignments are stored separately from global roles to prevent event-level access from leaking into other BrandOS modules.

Super User/Owner has all-event visibility and control.

## Payment and order attribution

The event page creates an opaque order intent and redirects to a Shopify cart permalink. The URL contains only opaque IDs such as:

- `event_order_intent_id`;
- `event_id`;
- `event_group_id`.

Buyer/student PII is not placed in the checkout URL.

Shopify webhooks reconcile:

- paid orders;
- refunds;
- cancellations.

Webhook processing is HMAC-verified and idempotent.

## Discounts and bulk pricing

Events can reference existing Shopify discount codes for:

- normal event discount;
- bulk-order discount activated at a quantity threshold;
- post-event Luna Vine thank-you discount.

The event engine selects the applicable code; Shopify remains the pricing/discount enforcement system of record.

## Late orders

Event admins do not reopen the event for everyone. Instead they can issue an expiring, use-limited late-order link. Tokens are stored hashed in D1 and can be revoked/expired.

## Reporting

Each event provides:

- paid order count;
- gross paid, refunded, net revenue;
- fundraiser proceeds net of reconciled refunds;
- class/group order and revenue summary;
- item/variant quantity summary net of reconciled refunded quantities;
- operational order list;
- CSV export for packing/finance reconciliation.

## Privacy and retention

Default PII retention is 180 days and configurable from 30–730 days. The paid Shopify webhook records a retention deadline. A Super User purge action removes buyer name/email/phone and optional recipient label after expiry while preserving aggregate financial/order metrics and immutable audit evidence.

## Security controls

- private-by-link public programs by default;
- no public event directory;
- payment cards never touch WorkflowOS;
- event-admin assignments are event-scoped and expiry-bound;
- only Super User/Owner controls public event lifecycle;
- temporary users cannot change bank/payout configuration;
- late-order tokens are hashed and expiration/use limited;
- webhook HMAC verification and idempotency;
- CSP, no-store, nosniff, referrer and permissions-policy headers on rendered pages;
- public Events Worker is configured `PUBLIC_EVENTS_ONLY=true` and does not expose internal WorkflowOS routes.

## Known external setup dependencies

Before public ordering is enabled:

1. Shopify Payments/checkout must be production-ready.
2. Event Shopify variants and discount codes must exist.
3. Shopify storefront password must not prevent intended event checkout.
4. `SHOPIFY_WEBHOOK_SECRET` must be configured as a Cloudflare secret on the public Events Worker.
5. Paid, refund, and cancellation webhooks must point to the public Events Worker webhook endpoints.
6. Cloudflare Access must allow approved temporary-event-admin identities to authenticate to the internal OS, while WorkflowOS remains the authorization layer.
