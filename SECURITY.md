# Security Policy

## Supported Status

Gully Cart is currently a pre-launch prototype. Security fixes are welcome for the main branch, but the project is not yet operating as a live public marketplace.

## Reporting A Vulnerability

Please do not open a public issue for sensitive vulnerabilities, leaked credentials, auth bypasses, payment-handling issues, or private data exposure. Use a private GitHub security advisory if available, or contact the maintainer directly through the GitHub profile.

For non-sensitive bugs, use the bug report template.

## Secret Handling

- Do not commit `.env`, `.env.local`, `.env.*`, `.firebaserc`, service account JSON files, Firebase tokens, Google Maps keys, or analytics IDs.
- Treat all `VITE_` variables as public once the app is built, because Vite injects them into the browser bundle.
- Store server-only secrets such as `GOOGLE_MAPS_API_KEY` in Firebase Functions secrets.
- Restrict Firebase and Google Maps keys by allowed domains, APIs, and quotas.
- Rotate any key immediately if it is accidentally committed or shared.

## Production Authorization Notes

The local admin passcode is a demo gate only. Real admin authorization should use Firebase Authentication, custom claims, Firestore rules, server-side checks, and audit logging.

## Data Sensitivity

The app can process phone numbers, addresses, coarse coordinates, order histories, payment references, and support events. Avoid logging or committing personal data, payment credentials, OTPs, UPI PINs, bank details, or full customer/vendor datasets.
