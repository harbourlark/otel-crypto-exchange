# Contributing

Contributions are welcome!

## Development Setup

```bash
git clone https://github.com/harbourlark/otel-crypto-exchange.git
cd otel-crypto-exchange
npm install
npm run typecheck
npm run build
npm run smoke
```

## Guidelines

- Keep TypeScript strict (`strict: true`, `noUncheckedIndexedAccess: true`) and reuse exported Siebly SDK types rather than unsafe casts.
- Never hardcode exchange REST or WebSocket URLs; let the Siebly SDK clients manage their own endpoints and transport.
- Validate all public inputs via `src/validation.ts` and throw `ValidationError` on invalid arguments.
- Ensure `npm run typecheck && npm run build && npm run smoke` passes against live mainnet before opening a pull request.
