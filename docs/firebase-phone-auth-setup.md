# Firebase Phone Auth Setup

This app uses Firebase Authentication for real customer and vendor OTP verification.

## Google Cloud Credit

Firebase projects can be linked to a Google Cloud billing account. If your $300 Google Cloud trial credit is on that billing account, Firebase says linking that billing account upgrades the project to Blaze, and Google Cloud says free trial charges are billed against the free credit.

## Firebase Console Steps

1. Create or open a Firebase project.
2. Link the project to your Google Cloud billing account.
3. Go to **Authentication > Sign-in method**.
4. Enable **Phone** provider.
5. Go to **Project settings > General > Your apps**.
6. Add a **Web app**.
7. Copy the Firebase config values into `.env.local`.
8. Go to **Authentication > Settings > Authorized domains**.
9. Add your production domain, such as `gullycart.in`.
10. For tunnel testing, add the temporary tunnel domain you are using.

## Local Env

Create `.env.local`:

```bash
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
```

Restart Vite after changing env vars:

```bash
npm run dev -- --host 0.0.0.0 --port 5180
```

## Production Notes

- Do not disable app verification in production.
- Do not use fixed OTP codes in production.
- Firebase uses reCAPTCHA on web to prevent SMS abuse.
- Phone numbers are sent to and stored by Google for spam and abuse prevention, so the app should disclose this in privacy copy.
- SMS can be throttled during development; use Firebase test phone numbers only in non-production environments.
