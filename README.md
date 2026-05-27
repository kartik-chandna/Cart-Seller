# Gully Cart

[![CI](https://github.com/kartik-chandna/Cart-Seller/actions/workflows/ci.yml/badge.svg)](https://github.com/kartik-chandna/Cart-Seller/actions/workflows/ci.yml)

Gully Cart is a pre-launch MVP for connecting nearby households with local fruit and vegetable cart vendors. It focuses on the operating reality of small movable carts: vendors can stay at the cart, update live stock and prices, accept nearby orders, and collect payment at the doorstep by cash or direct UPI.

> Status: prototype and portfolio build. This repository is not connected to a live public marketplace yet.

## Why This Exists

Street cart vendors already serve dense neighborhoods, but most digital commerce tools assume fixed stores, packaged inventory, and dedicated fulfillment teams. Gully Cart explores a lighter workflow for local produce:

- Customers discover carts within a close delivery radius.
- Vendors manage a simple catalog, availability, prices, and order status.
- Doorstep payments stay with the vendor through cash or UPI at delivery.
- Admin/support screens track orders, payments, issue signals, and analytics readiness.

## Current Features

- Customer and vendor onboarding with Firebase Phone Auth support.
- Customer address capture, GPS location, nearby vendor filtering, and minimum order checks.
- Vendor catalog setup with produce items, per-item pricing, availability, and stock controls.
- Live vendor radius controls and current cart location updates.
- Order lifecycle from new order to accepted, preparing, out for delivery, delivered, or rejected.
- Cash on delivery and UPI-at-door payment status tracking.
- Customer reviews after delivered orders.
- Support dashboard with GMV, payment collection, funnel metrics, issue events, audit logs, and notification settings.
- Local browser persistence for prototype testing, with optional Firestore snapshot sync after authentication.
- Firebase Cloud Functions for secure server-side geocoding, distance lookup, order creation, and review aggregation.

## Tech Stack

- React 19, TypeScript, and Vite for the web app.
- Firebase Authentication for phone OTP.
- Firestore rules, indexes, and optional snapshot sync.
- Firebase Cloud Functions on Node.js 22.
- Google Maps Geocoding and Routes APIs through Cloud Functions.
- GA4 event instrumentation through an optional environment variable.

## Getting Started

Prerequisites:

- Node.js 22 or newer.
- npm.
- Firebase CLI if you plan to deploy Firebase resources.

Install and run locally:

```bash
npm install
npm run dev
```

Open the Vite URL shown in the terminal. The app can run as a local prototype without Firebase env vars, but OTP, Firestore sync, geocoding, and route distance checks require Firebase and Google Maps configuration.

## Environment Variables

Create `.env.local` from `.env.example` and keep real values out of Git:

```bash
cp .env.example .env.local
```

| Variable | Required for | Notes |
| --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | Phone auth, Firestore sync | Firebase web app config. Public at runtime, but keep project-specific values out of the repository. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Phone auth | Add local and production domains in Firebase Auth authorized domains. |
| `VITE_FIREBASE_PROJECT_ID` | Firebase services | Must match the Firebase project. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase app config | Included for complete Firebase web config. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase app config | Included for complete Firebase web config. |
| `VITE_FIREBASE_APP_ID` | Firebase app config | Included for complete Firebase web config. |
| `VITE_GA_MEASUREMENT_ID` | Analytics | Optional GA4 measurement ID. |
| `VITE_GOOGLE_MAPS_API_KEY` | Client-side fallback geocoding | Prefer server-side calls through Cloud Functions for production. |
| `VITE_ADMIN_ACCESS_CODE` | Local admin demo gate | This is a frontend demo gate, not production authorization. Use Firebase custom claims and rules for real admin access. |
| `VITE_APP_VERSION` | Analytics metadata | Optional release/version label. |

Cloud Functions use the `GOOGLE_MAPS_API_KEY` Firebase secret. Do not commit service account keys, API keys, `.env.local`, or `.firebaserc`.

## Useful Scripts

```bash
npm run dev
npm run build
npm run preview
npm run test:distance
npm run deploy:firestore
npm run deploy:functions
npm run deploy:hosting
npm run deploy:prod
```

For Cloud Functions dependencies:

```bash
cd functions
npm install
```

## Firebase Setup

The app can be tested locally first, then connected to Firebase:

1. Create a Firebase project and enable Phone Authentication.
2. Add a Web app and copy config values into `.env.local`.
3. Add local and production domains to Firebase Auth authorized domains.
4. Set the Cloud Functions secret for Google Maps:

```bash
npx firebase-tools functions:secrets:set GOOGLE_MAPS_API_KEY
```

5. Deploy Firestore rules/indexes, functions, and hosting when ready.

More detail is available in:

- [Firebase Phone Auth Setup](docs/firebase-phone-auth-setup.md)
- [Production Backend Plan](docs/production-backend-plan.md)
- [Launch Payments, Privacy, And Analytics Checklist](docs/launch-compliance-privacy-checklist.md)

## Security And Privacy

This repository intentionally excludes real environment files and project-specific Firebase aliases. Before making a deployment public:

- Verify that `.env.local`, API keys, service account files, and Firebase project aliases are not staged.
- Restrict Firebase and Google Maps keys by domain, API, and quota.
- Treat all `VITE_` values as public in the browser bundle.
- Use Firebase custom claims and Firestore rules for real authorization.
- Complete the launch privacy checklist and publish user-facing privacy/support copy.

See [SECURITY.md](SECURITY.md) for reporting and handling guidance.

## Testing

Run the production build and distance utility test before opening a pull request:

```bash
npm run build
npm run test:distance
```

GitHub Actions runs these checks on pushes and pull requests to `main`.

## Roadmap

- Replace prototype local persistence with normalized Firestore collections.
- Add delivery runner workflows for cart pickup verification and batched neighborhood delivery.
- Improve vendor identity at pickup with cart IDs, QR scan, photos, and landmarks.
- Add production admin authorization through Firebase custom claims.
- Add real notification providers for push, email, or WhatsApp issue alerts.
- Add end-to-end tests for customer checkout, vendor order handling, and admin support flows.

## License

This project is shared publicly for portfolio and collaboration review. Reuse is not granted unless the maintainer provides explicit permission or adds an open-source license later. See [LICENSE](LICENSE).
