$ErrorActionPreference = "Stop"
Write-Host "Luna Vine WorkflowOS v0.6 Events & Fundraising deployment"
Write-Host "This script will NOT delete or recreate D1/R2 resources."

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is required." }

npm install
npm test

Write-Host "Checking Cloudflare authentication..."
npx wrangler whoami

Write-Host "Pending production D1 migrations:"
npx wrangler d1 migrations list lunavine-workflowos-prod --remote
$answer = Read-Host "Apply pending migrations (including 0008_events_fundraising.sql)? Type YES to continue"
if ($answer -ne "YES") { Write-Host "Stopped before production changes."; exit 0 }

npx wrangler d1 migrations apply lunavine-workflowos-prod --remote

Write-Host "Deploying protected WorkflowOS update..."
npx wrangler deploy -c wrangler.jsonc

Write-Host "Configure the Shopify webhook signing secret securely. The value is not stored in this script."
npx wrangler secret put SHOPIFY_WEBHOOK_SECRET -c wrangler.events.jsonc

Write-Host "Deploying public Events Worker and custom domain..."
npx wrangler deploy -c wrangler.events.jsonc

Write-Host "Deployment commands completed. Verify before opening any real event:"
Write-Host "  https://os.lunavineapparel.com/api/health"
Write-Host "  https://os.lunavineapparel.com/events"
Write-Host "  https://events.lunavineapparel.com"
Write-Host "Then configure Shopify paid/refund/cancel webhooks per docs/V060_DEPLOYMENT.md."
