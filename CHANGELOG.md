# Changelog

All notable changes to `otel-crypto-exchange` are documented in this file.

## [0.1.1] - 2026-12-21

### Added
- Lazy per-exchange public Siebly SDK REST client cache (`src/clients.ts`: `getPublicClient`, `getHyperliquidClient`, `clearClientCache`, `publicClientCacheSize`) reused across all 10 exchanges.
- `ValidationError` and strict input validation + order-preserving exchange/coin deduplication (`src/validation.ts`) wired across REST, instrumented client, and CLI layers.
- `CrossExchangeSpreadOptions` (`exchanges`, `timeoutMs`) with per-venue timeout isolation in `getCrossExchangeSpread()`.
- Hardened `otel-crypto-exchange` CLI (`src/cli.ts`) with `#!/usr/bin/env node`, `realpathSync` entrypoint guard, `candles` and `account` subcommands, `--exchanges`, `--depth`, `--interval`, `--limit`, `--ticks`, `--timeout`, `--otlp`, `--console`, `--json`, `-v/--version`, `-h/--help`, `--flag=value` parsing, and exit code `2` on usage or validation errors.
- Expanded 12-check live mainnet `npm run smoke` suite covering cold/warm cache reuse, 10/10 trace propagation, deduplication, WebSocket teardown, `ValidationError` guards, and CLI exit codes.
- `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

### Changed
- Updated `package.json` exports (`.`, `./cli`, `./package.json`), `bin`, `prepublishOnly`, and clean `files` list excluding `dist/smoke.*`.

## [0.1.0] - 2026-12-20

### Added
- Initial release with OpenTelemetry v2 tracing and metrics for Hyperliquid WebSockets and 10 crypto exchanges via Siebly SDKs.
