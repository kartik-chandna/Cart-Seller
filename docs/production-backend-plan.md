# Production Backend Plan

The current MVP uses a typed local database layer in the browser so the app has clear table boundaries while testing. This is prototype persistence only. Production should move these tables to a managed backend.

## Tables

- `vendors`: vendor profile, phone, cart name, UPI ID, service radius, active status, onboarded timestamp.
- `customers`: customer profile, phone, delivery address, area, coarse coordinates, delivery note.
- `orders`: vendor, customer, item snapshots, subtotal, delivery fee, total, order status, payment method, collection status.
- `payments`: order, vendor, payment method, reference, amount, status, created timestamp, collected timestamp.
- `issue_events`: severity, status, source, entity ID, title, detail, notified channels, created timestamp.
- `audit_events`: order, inventory, price, payment, account, and error timeline.
- `notifications`: recipient audience, recipient ID, title, body, linked entity, read state.
- `notification_settings`: admin alert channels such as email, WhatsApp, and push.

## Recommended Backend Path

For the next production step, use Supabase or Firebase before building a custom backend. Both are enough for auth, database, realtime updates, and admin dashboards.

Current auth decision:
- Use Firebase Authentication / Google Cloud Identity Platform for phone OTP.
- Frontend calls Firebase `signInWithPhoneNumber`.
- Firebase sends SMS and verifies OTP using `confirmationResult.confirm(code)`.
- Customer/vendor onboarding advances only after Firebase verification succeeds.

Supabase path:
- Postgres tables matching the local database layer.
- Row-level security for customer/vendor/admin access.
- Realtime subscriptions for vendor order notifications and admin issue alerts.
- Edge functions later for WhatsApp/email alerts.

Firebase path:
- Firestore collections matching the local database layer.
- Firebase Authentication for phone OTP.
- Cloud Functions for alert routing.
- Firebase Cloud Messaging for push notifications.

## Admin Dashboard

Keep customer/vendor screens workflow-only. Admin should have:

- Orders table with status, payment method, collection status, vendor, customer alias, amount, and timestamps.
- Payments table with pending vs collected amounts.
- Issue alert center with acknowledgement/resolution.
- Funnel metrics from placed to accepted to delivered to collected.
- Links to GA4 for traffic and conversion analysis.

## Notification Providers

Start with in-app/browser push for the prototype. Production alert channels can be connected in this order:

- Email: Resend, SendGrid, or AWS SES for owner/admin issue alerts.
- WhatsApp: Meta WhatsApp Cloud API or a provider like Interakt/Gupshup.
- Push: Firebase Cloud Messaging for Android/PWA notifications.

Issue notifications should be generated from `issue_events`, not from free-form UI lists. Every alert should have a linked order/payment/vendor/customer entity ID.
