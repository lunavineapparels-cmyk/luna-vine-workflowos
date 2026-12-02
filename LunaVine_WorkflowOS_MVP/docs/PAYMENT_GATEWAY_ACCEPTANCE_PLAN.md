# Payment Gateway Acceptance Plan — Luna Vine Events

## Required customer methods

- Major credit/debit cards through Shopify Payments.
- PayPal through PayPal Wallet with Shopify Payments (U.S.).
- Venmo through PayPal Wallet for eligible U.S. customers.
- Cash App Pay through the approved Shopify/Afterpay Cash App Pay integration, subject to merchant eligibility.

The Events Worker never receives PAN/card data. It creates an event-attributed cart and redirects to Shopify Checkout. Payment method availability is therefore controlled by Shopify/provider eligibility and customer context.

## Credit/debit card certification

Run Shopify Payments test mode with: successful Visa/Mastercard/Amex/Discover; generic decline; insufficient funds; lost/stolen; expired; incorrect CVC; processing error; incorrect card number; disputed/chargeback simulation. Verify order state, no fulfillment, webhook mapping, event report, and test-mode flag.

## PayPal / Venmo certification

Shopify test mode does not display PayPal Wallet. After PayPal Wallet is activated, verify PayPal appears at checkout and Venmo appears for an eligible U.S. session/device. A production-value test must not be executed without explicit owner approval because it can create a real charge. Verify refund and event reconciliation afterward.

## Cash App Pay certification

Cash App Pay on Shopify requires a U.S. merchant with an existing proven Afterpay integration and production merchant credentials. Confirm merchant eligibility and fundraising use-case acceptability before advertising Cash App Pay. Test QR/app redirect, successful payment, decline/error path if provider tooling supports it, refund, cancellation, event attribution, and reporting.

## Release rule

Do not advertise a payment logo or method on the Events portal until that method is configured and its acceptance test is recorded as PASS.
