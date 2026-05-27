# Contributing

Thanks for taking a look at Gully Cart. The project is a pre-launch MVP, so contributions should keep the product simple, privacy-aware, and realistic for small neighborhood cart vendors.

## Local Setup

```bash
npm install
npm run dev
```

Optional Firebase features require a local `.env.local` copied from `.env.example`. Never commit real environment values.

## Development Checks

Run these before proposing changes:

```bash
npm run build
npm run test:distance
```

If you touch Cloud Functions, also install function dependencies and run an install check:

```bash
cd functions
npm install
```

## Pull Request Guidelines

- Keep changes focused on one feature, fix, or documentation improvement.
- Update README or docs when user-visible behavior, setup, environment variables, or deployment steps change.
- Avoid committing generated build output, screenshots, real customer/vendor data, Firebase aliases, or secret files.
- For production-facing changes, explain privacy, payment, and authorization impact in the PR.
- Prefer small, reviewable changes over broad rewrites.

## Product Principles

- Design for one-person cart vendors who cannot leave their carts unattended.
- Keep customer flows fast and understandable on mobile.
- Treat location, phone numbers, payment references, and order histories as sensitive operational data.
- Do not imply live public availability unless the app is actually launched.
