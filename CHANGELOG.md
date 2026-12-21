# Changelog

All notable changes to `otel-crypto-exchange` are documented in this file.

## [0.2.0] - 2026-12-21

### Added
- Pure zero-network telemetry SLO and market analytics module (`src/analytics.ts`), exported from both the root package and the `otel-crypto-exchange/analytics` subpath:
  - `summariseSpanLatencyByExchange()`: per-venue span counts, error rates, and min/avg/p50/p95/max latencies.
  - `evaluateTelemetrySlo()`: checks recorded `TelemetrySummary` objects against error-rate, p95 latency, and minimum-span SLO budgets.
  - `computeOrderBookImbalance()`: computes top-of-book notional depth and order book imbalance in `[-1, 1]`.
  - `summariseCrossExchangeSpread()`: computes median mid-price, cross-venue dispersion in bps, and venue latency percentiles.
  - `rankHyperliquidFundingExtremes()`: ranks highest positive and most negative Hyperliquid perpetual funding APRs with aggregate open interest and 24h volume.
- Fast deterministic zero-network `node:test` suite (`test/analytics.test.mjs`) wired into `npm test`, `prepublishOnly`, and GitHub Actions CI across Node 20 and 22.

### Changed
- Updated default `service.version` resource attribute in `createCryptoTelemetry()` to `0.2.0`.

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
