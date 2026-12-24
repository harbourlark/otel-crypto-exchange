# otel-crypto-exchange

[![CI](https://github.com/harbourlark/otel-crypto-exchange/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/otel-crypto-exchange/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/otel-crypto-exchange.svg)](https://www.npmjs.com/package/otel-crypto-exchange)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript Strict](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

OpenTelemetry v2 distributed tracing and metrics instrumentation for **Hyperliquid WebSockets** and **10 crypto exchanges** in strict TypeScript, powered by the [Siebly](https://siebly.io) SDK family ([siebly.com](https://siebly.com) | [docs.siebly.com](https://docs.siebly.com/) | [Hyperliquid docs](https://docs.siebly.com/hyperliquid/)).

Works out of the box with **zero API keys**, in-memory span/metric inspection, optional console export, and standard **OTLP/HTTP** export to Jaeger, Grafana Tempo, Prometheus, Datadog, Honeycomb, or any OpenTelemetry Collector.

## Architecture

```text
  Caller / CLI (otel-crypto-exchange)
           |
           v
  Validation Layer (src/validation.ts -> ValidationError, order-preserving dedupe)
           |
           v
  Instrumented Exchange Client (src/instrumented.ts)
     |-- Parent Span: crypto.spread.fetch (concurrent fan-out + per-venue timeout)
     |     +-- 10x Child Spans: crypto.exchange.orderbook (shared traceId)
     |-- Client Spans: crypto.hyperliquid.{perps, candles, account}
     +-- Consumer Span: crypto.hyperliquid.ws.allMids (span events per tick)
           |
           v
  Lazy Public Siebly SDK Client Cache (src/clients.ts -> 10 active SDKs)
           |
           v
  OpenTelemetry v2 Providers (src/telemetry.ts)
     |-- InMemorySpanExporter + InMemoryMetricExporter (always on for inspect/tests)
     |-- ConsoleSpanExporter + ConsoleMetricExporter (--console / OTEL_CONSOLE=1)
     +-- OTLPTraceExporter + OTLPMetricExporter (--otlp / OTEL_EXPORTER_OTLP_ENDPOINT)
```

## Supported Exchanges (All 10 Active Siebly SDKs)

| Exchange | ID | Siebly SDK (npm) | GitHub Repo | Market Format | Docs |
| --- | --- | --- | --- | --- | --- |
| Hyperliquid | `hyperliquid` | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | `BTC-PERP` | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) |
| Binance | `binance` | [`binance`](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) | `BTCUSDT` | [docs.siebly.com/binance/](https://docs.siebly.com/binance/) |
| Bybit | `bybit` | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) | `BTCUSDT` | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) |
| OKX | `okx` | [`okx-api`](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) | `BTC-USDT` | [docs.siebly.com/okx/](https://docs.siebly.com/okx/) |
| Bitget | `bitget` | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) | `BTCUSDT` | [docs.siebly.com/bitget/](https://docs.siebly.com/bitget/) |
| KuCoin | `kucoin` | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) | `BTC-USDT` | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) |
| Gate.io | `gateio` | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) | `BTC_USDT` | [docs.siebly.com/gateio/](https://docs.siebly.com/gateio/) |
| Coinbase | `coinbase` | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) | `BTC-USD` | [docs.siebly.com/coinbase/](https://docs.siebly.com/coinbase/) |
| Kraken | `kraken` | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | `XBTUSD` | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) |
| HTX | `htx` | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | `btcusdt` | [docs.siebly.com/htx/](https://docs.siebly.com/htx/) |

## Quick Start

Install from npm:

```bash
npm install otel-crypto-exchange
```

```bash
git clone https://github.com/harbourlark/otel-crypto-exchange.git
cd otel-crypto-exchange
npm install
npm run build
npm run smoke
```

## Programmatic Usage

```ts
import {
  createCryptoTelemetry,
  createInstrumentedExchangeClient,
} from 'otel-crypto-exchange';

const telemetry = createCryptoTelemetry({
  serviceName: 'market-data-service',
  // Optional: forward spans and metrics to an OTLP/HTTP collector
  otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
  consoleExport: false,
});

const client = createInstrumentedExchangeClient(telemetry);

try {
  // 1 parent span (crypto.spread.fetch) + 10 concurrent child spans sharing one traceId
  const spread = await client.getCrossExchangeSpread('BTC', { timeoutMs: 10_000 });
  console.log(`${spread.tickers.length}/10 venues, cross-exchange spread: ${spread.crossExchangeSpreadBps} bps`);

  // Hyperliquid perpetuals funding APR & open interest
  const perps = await client.getHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
  console.log(perps);

  // Live Hyperliquid allMids WebSocket stream with span events per tick
  const ticks = await client.streamHyperliquidMids({
    coins: ['BTC', 'ETH', 'SOL', 'HYPE'],
    maxTicks: 3,
  });
  console.log(ticks);

  // Inspect recorded spans and metrics directly in-process
  const summary = await telemetry.summarize();
  console.log(summary.totalSpans, summary.metricNames);
} finally {
  await telemetry.shutdown();
}
```

## CLI Commands & Flags

```bash
# List all 10 exchanges and Siebly SDKs
node dist/cli.js exchanges

# Trace 10-exchange BTC spread fan-out
node dist/cli.js spread BTC

# Trace a subset of venues with custom timeout and JSON output
node dist/cli.js spread ETH --exchanges=hyperliquid,binance,okx --timeout=8000 --json

# Trace a single order book snapshot
node dist/cli.js book hyperliquid SOL --depth=10

# Trace Hyperliquid perpetuals funding & open interest
node dist/cli.js perps BTC,ETH,SOL,HYPE

# Trace Hyperliquid OHLCV candles
node dist/cli.js candles BTC --interval=1h --limit=12

# Trace a read-only Hyperliquid account / vault summary
node dist/cli.js account 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303

# Trace live Hyperliquid allMids WebSocket ticks and export to an OTLP collector
node dist/cli.js stream BTC,ETH --ticks=3 --otlp=http://localhost:4318
```

| Flag | Description | Default |
| --- | --- | --- |
| `--exchanges <list>` | Comma-separated exchange IDs for `spread` | all 10 |
| `--depth <n>` | Order book depth levels (`1` to `50`) | `5` |
| `--interval <iv>` | Candle interval (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`, ...) | `1h` |
| `--limit <n>` | Candle count (`1` to `500`) | `24` |
| `--ticks <n>` | WebSocket tick count for `stream` (`1` to `100`) | `2` |
| `--timeout <ms>` | Per-venue or stream timeout in ms (`500` to `120000`) | `15000` |
| `--otlp <url>` | OTLP/HTTP collector base URL (or `OTEL_EXPORTER_OTLP_ENDPOINT`) | unset |
| `--console` | Also export spans and metrics to stdout (or `OTEL_CONSOLE=1`) | `false` |
| `--json` | Print machine-readable JSON output | `false` |
| `-v, --version` | Print package version | - |
| `-h, --help` | Print CLI usage help | - |

Invalid commands, flags, or parameter values exit with status code `2` without a stack trace.

## OpenTelemetry Spans & Metrics

### Spans
| Span Name | Kind | Key Attributes |
| --- | --- | --- |
| `crypto.spread.fetch` | `INTERNAL` | `crypto.symbol`, `crypto.exchanges.requested`, `crypto.exchanges.succeeded`, `crypto.exchanges.failed`, `crypto.spread.cross_exchange_bps` |
| `crypto.exchange.orderbook` | `CLIENT` | `crypto.exchange`, `crypto.sdk`, `crypto.symbol`, `crypto.market`, `crypto.price.mid`, `crypto.spread.bps`, `crypto.latency_ms` |
| `crypto.hyperliquid.perps` | `CLIENT` | `crypto.exchange`, `crypto.sdk`, `crypto.coins.requested`, `crypto.perps.returned` |
| `crypto.hyperliquid.candles` | `CLIENT` | `crypto.exchange`, `crypto.symbol`, `crypto.candles.interval`, `crypto.candles.limit`, `crypto.candles.returned` |
| `crypto.hyperliquid.account` | `CLIENT` | `crypto.account.address`, `crypto.account.value_usd`, `crypto.account.positions` |
| `crypto.hyperliquid.ws.allMids` | `CONSUMER` | `crypto.ws.topic`, `crypto.ws.max_ticks`, `crypto.ws.ticks_received`, plus `ws.allMids.tick` span events |

### Metrics
| Instrument | Type | Unit | Description |
| --- | --- | --- | --- |
| `crypto.exchange.request.duration` | Histogram | `ms` | Latency of exchange SDK calls by `exchange`, `operation`, `status` |
| `crypto.exchange.requests` | Counter | `{request}` | Total exchange SDK requests by `exchange`, `operation`, `status` |
| `crypto.market.mid_price` | Gauge | `USD` | Latest observed market mid price by `exchange`, `symbol` |
| `crypto.market.spread_bps` | Gauge | `bps` | Top-of-book and cross-exchange spread in basis points |
| `crypto.hyperliquid.funding_apr_pct` | Gauge | `%` | Annualised Hyperliquid perpetual funding rate by `coin` |
| `crypto.hyperliquid.ws.messages` | Counter | `{message}` | WebSocket messages received by `topic` |

## Telemetry SLO & Market Analytics (`otel-crypto-exchange/analytics`)

For dashboards, alerting pipelines, and deterministic unit testing without live network calls, import the pure analytics helpers from the root package or the `otel-crypto-exchange/analytics` subpath:

```ts
import {
  evaluateTelemetrySlo,
  summariseCrossExchangeSpread,
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
} from 'otel-crypto-exchange/analytics';

const slo = evaluateTelemetrySlo(summary, {
  maxErrorRatePercent: 5,
  maxP95LatencyMs: 1500,
  minSpans: 10,
});

console.log({
  passed: slo.passed,
  p95LatencyMs: slo.p95LatencyMs,
  breaches: slo.breaches,
  slowestVenue: slo.perExchange[0]?.exchange,
});

const spreadAnalytics = summariseCrossExchangeSpread(spread);
console.log({
  medianMidPrice: spreadAnalytics.medianMidPrice,
  dispersionBps: spreadAnalytics.dispersionBps,
  p95LatencyMs: spreadAnalytics.p95LatencyMs,
});
```

Run the zero-network unit test suite with:

```bash
npm test
```

## Security & API Keys

This package is read-only and requires **zero API keys**. If you extend it with authenticated Siebly SDK clients:
- Always configure **strict IP whitelists** on every exchange API key.
- Grant only the **minimum permissions needed** for your use case (never enable withdrawal permissions).
- On Hyperliquid, use a dedicated **Hyperliquid API wallet** rather than your main wallet private key.
- Never log or attach secrets, signatures, or private keys to OpenTelemetry spans or metrics.

See [SECURITY.md](./SECURITY.md) for details.

## Further Reading

- Siebly SDK documentation: https://docs.siebly.com/
- Hyperliquid TypeScript SDK docs: https://docs.siebly.com/hyperliquid/
- Siebly ecosystem overview: https://siebly.io and https://siebly.com

## Licence

MIT
