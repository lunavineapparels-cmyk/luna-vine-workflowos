# WorkflowOS v0.6 Events Deployment

## Production topology

### Internal BrandOS Worker

Existing Worker: `lunavine-workflowos-prod`

- domain: `os.lunavineapparel.com`
- Cloudflare Access protected
- D1: `lunavine-workflowos-prod`
- R2: `lunavine-workflowos-prod-assets`
- deploy config: `wrangler.jsonc`

### Public Events Worker

New Worker: `lunavine-events-prod`

- domain: `events.lunavineapparel.com`
- public customer routes only
- shares the same D1 event data
- deploy config: `wrangler.events.jsonc`
- `PUBLIC_EVENTS_ONLY=true` prevents exposure of internal OS routes

## Safe deployment order

### 1. Backup / source checkpoint

Record the currently known-good production Git commit before deploying. Do not recreate or replace the D1 database or R2 bucket.

### 2. Install dependencies and run tests

From `LunaVine_WorkflowOS_MVP`:

```bash
npm install
npm test
```

### 3. Apply D1 migration 0008

```bash
npx wrangler d1 migrations list lunavine-workflowos-prod --remote
npx wrangler d1 migrations apply lunavine-workflowos-prod --remote
```

The new migration is additive. It creates Events/Fundraising tables, event roles/permissions, indexes, and help content.

### 4. Deploy the internal OS update

```bash
npx wrangler deploy -c wrangler.jsonc
```

Verify:

- `https://os.lunavineapparel.com/api/health`
- `https://os.lunavineapparel.com/events`
- event registration;
- temporary assignment with expiry;
- reports and CSV;
- existing Control Tower, Release Gate, Evidence, Finance, Help and Access Admin regression checks.

### 5. Configure public Events Worker secret

Do **not** put the Shopify webhook secret in source control.

```bash
npx wrangler secret put SHOPIFY_WEBHOOK_SECRET -c wrangler.events.jsonc
```

Paste the webhook signing secret only into the secure Wrangler prompt.

### 6. Deploy public Events Worker

```bash
npx wrangler deploy -c wrangler.events.jsonc
```

This config requests the custom domain `events.lunavineapparel.com` and shares the production D1/R2 bindings. Confirm Cloudflare shows the custom domain as active with TLS.

### 7. Configure Shopify webhooks

Use the deployed public Events Worker `workers.dev` URL for webhook delivery if Shopify does not allow the store-attached custom domain as a manual webhook destination.

Create these topics:

- Orders paid → `/api/webhooks/shopify/orders-paid`
- Refunds create → `/api/webhooks/shopify/refunds-create`
- Orders cancelled → `/api/webhooks/shopify/orders-cancelled`

The same `SHOPIFY_WEBHOOK_SECRET` configured in the Worker must correspond to the webhook signing secret for these subscriptions.

### 8. Cloudflare Access for temporary event admins

The public portal is not protected by Access. The internal `os.lunavineapparel.com/events` admin area remains protected.

Ensure Cloudflare Access can authenticate approved temporary event-admin emails (for example, email OTP or an approved identity provider). WorkflowOS event assignments then enforce event scope and expiration. Never use a shared account.

### 9. Create a controlled test event

Create one internal test program and keep it DRAFT while configuring:

- one organization;
- two classes/groups;
- at least one Shopify variant;
- event close date;
- one temporary report viewer with short expiry;
- optional event discount code.

Then open it and verify:

1. private event URL renders;
2. public code resolves;
3. buyer selects class/group and item quantity;
4. redirect enters Shopify cart/checkout;
5. order attributes contain opaque event IDs only;
6. paid webhook reconciles the event order;
7. event dashboard updates paid revenue/proceeds;
8. refund webhook reduces net revenue/proceeds/quantity;
9. expired admin assignment loses access;
10. late-order link works only before token expiry/use limit.

### 10. Launch gate

Do not announce a school/fundraiser ordering event until:

- payment/checkout is production-ready;
- product/variant pricing is validated;
- event dates/pickup text are confirmed;
- privacy notice/support path is confirmed;
- organizer/admin roles are assigned with expirations;
- webhook reconciliation is verified;
- a successful end-to-end test order is documented.

## Rollback

Code rollback: redeploy the prior known-good Worker version/commit. Do not delete D1 tables during rollback. Events tables are additive and can remain dormant while the previous application version runs.

If the public Events Worker has an issue, disable/remove its custom domain route or redeploy its prior version; the internal WorkflowOS and Shopify storefront remain separate.

## Guided scripts

For Windows PowerShell:

```powershell
./scripts/deploy-v060-events.ps1
```

For macOS/Linux/Git Bash:

```bash
./scripts/deploy-v060-events.sh
```

The scripts stop before production migration unless explicitly confirmed and prompt for the Shopify webhook secret through Wrangler. They never embed the secret in source.
