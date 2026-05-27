# Launch Payments, Privacy, And Analytics Checklist

This is a product-readiness checklist for the Cart Seller MVP. It is not legal advice; owner/legal review is required before public launch.

## Privacy And Data Capture

- Explain that the app collects customer and vendor phone numbers for OTP sign-in, account lookup, order coordination, and support.
- Explain that the app collects delivery address, selected service area, coarse coordinates, and delivery notes to show eligible carts and route orders.
- Explain that the app stores order history including vendor, customer name, item names, quantity, price snapshot, delivery fee, payment reference, payment status, and order status.
- Explain that the app records audit and analytics events for order transitions, payment changes, inventory updates, price changes, account creation, and failed operations.
- Explain who receives operational data: the selected vendor sees only order/customer delivery details needed to fulfill a paid order.

## Doorstep Payment Handling

- Store only payment status, payment method, payment amount, payment reference, vendor UPI ID, and order/payment lifecycle events.
- Do not store UPI PINs, bank credentials, full bank account credentials, card data, or sensitive payment credentials in the app.
- MVP payments are collected at delivery by the vendor: cash or direct UPI to the vendor's own UPI ID/QR.
- Vendor should mark payment collected only after receiving cash or seeing the UPI payment in their own payment app/bank notification.
- If online prepayment is added later, never trust a customer-side "I paid" button, client callback, or browser redirect as final proof of payment.

## Analytics And Debugging

- Configure `VITE_GA_MEASUREMENT_ID` for GA4 before launch.
- Track funnel events: app opened, checkout started, purchase/order placed, vendor accepted, delivered, collected, and rejected.
- Track operational dimensions: vendor ID, order ID, payment method, amount, item count, and payment status.
- Use the admin analytics view for booked GMV, collected GMV, orders, collection pending, rejected orders, average order value, live vendors, and issue signals.
- Keep console/audit logs free of UPI PINs, bank credentials, and full sensitive personal data.

## Retention And Deletion Approach

- Keep active customer/vendor profile data while the account is active and needed for delivery, support, fraud prevention, legal compliance, or dispute handling.
- Keep order and payment-status records while needed for order history, support, accounting, dispute handling, and applicable legal retention duties.
- When a verified customer asks for deletion, delete or anonymize profile, location, and support-contact data unless retention is necessary under applicable law or unresolved disputes.
- When a verified vendor asks for deletion, pause the vendor first, finish open orders/disputes, then delete or anonymize profile and inventory data that no longer needs to be retained.
- Keep audit logs with minimised personal data where possible; avoid putting free-form sensitive data into audit summaries.

## Support Escalation

- Payment dispute: use the admin issue signal, order ID, payment method/reference, vendor, amount, timestamp, and payment status.
- Delivery/order dispute: use the order ID, customer, vendor, delivery location, item snapshot, status timeline, and notes.
- Privacy/deletion request: verify requestor identity by phone OTP, record request type, scope, decision, completion date, and retained-data reason if any.
- Abuse or fraud report: pause affected vendor/customer if needed, preserve audit trail, and escalate to owner review.
- Owner: Kartik Chandna until a named operator and escalation SLA are assigned.

## Pre-Launch Owner Review

- Publish privacy policy and support contact inside the app and public listing.
- Confirm doorstep cash/UPI collection process with vendors before adding online prepayment.
- Confirm data retention periods with legal/accounting needs.
- Confirm escalation SLA for payment failures, deletion requests, delivery disputes, and abuse reports.
- Run a final audit of logs to ensure sensitive payment credentials are never captured.
