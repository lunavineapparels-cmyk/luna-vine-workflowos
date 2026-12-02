#!/usr/bin/env bash
set -euo pipefail

echo "Luna Vine WorkflowOS v0.6 Events & Fundraising deployment"
echo "This script will NOT delete or recreate D1/R2 resources."

if ! command -v node >/dev/null 2>&1; then echo "Node.js is required."; exit 1; fi

npm install
npm test

echo "Checking Cloudflare authentication..."
npx wrangler whoami

echo "Pending production D1 migrations:"
npx wrangler d1 migrations list lunavine-workflowos-prod --remote
read -r -p "Apply pending migrations (including 0008_events_fundraising.sql)? [y/N] " yn
[[ "$yn" =~ ^[Yy]$ ]] || { echo "Stopped before production changes."; exit 0; }
npx wrangler d1 migrations apply lunavine-workflowos-prod --remote

echo "Deploying protected WorkflowOS update..."
npx wrangler deploy -c wrangler.jsonc

echo "Configure the Shopify webhook signing secret securely. The value is not stored in this script."
npx wrangler secret put SHOPIFY_WEBHOOK_SECRET -c wrangler.events.jsonc

echo "Deploying public Events Worker and custom domain..."
npx wrangler deploy -c wrangler.events.jsonc

echo "Deployment commands completed. Verify before opening any real event:"
echo "  https://os.lunavineapparel.com/api/health"
echo "  https://os.lunavineapparel.com/events"
echo "  https://events.lunavineapparel.com"
echo "Then configure Shopify paid/refund/cancel webhooks per docs/V060_DEPLOYMENT.md."
