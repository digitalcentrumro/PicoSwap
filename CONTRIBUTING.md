# Contributing to PicoSwap

Thanks for helping. Bug reports, fixes, new chain support and documentation improvements are all welcome.

## Before you start

- **Bugs:** open an issue with steps to reproduce, what you expected and what happened. Include the browser, wallet and chain if relevant.
- **Features:** open an issue first to discuss the idea, so nobody spends time on a change that will not be merged.
- **Security issues:** do not open a public issue. See [SECURITY.md](SECURITY.md).

## Development setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

See the [README](README.md#configuration) for the provider keys you need. Never commit `.env.local` or any key, seed phrase or private key; `.gitignore` already excludes `.env*` except `.env.example`.

## Making a change

1. Fork the repository and create a branch from `main`.
2. Keep the change focused: one fix or feature per pull request.
3. Follow the existing style: TypeScript, React function components, and the CSS conventions in [DESIGN.md](DESIGN.md).
4. Add or update tests in `tests/` for logic changes, especially anything touching money, fees, signing or rate limits.
5. Run the checks locally:

   ```bash
   npm test
   npm run build
   ```

6. Open a pull request describing what changed and why. Screenshots help for UI changes.

## Guidelines

- **Server-only secrets stay server-only.** Variables without a `PUBLIC_` prefix must never be read in browser code.
- **Users sign everything.** The app must never hold user funds or keys. Changes that move funds need extra review.
- **Chains** are added through `src/lib/chain-registry.ts`; see [docs/chain-onboarding.md](docs/chain-onboarding.md).
- **User docs** live in `src/content/docs` and are rendered by the app at `/docs`.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
