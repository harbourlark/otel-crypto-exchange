# otel-crypto-exchange

OpenTelemetry tracing and metrics instrumentation for live Hyperliquid WebSockets and 10 crypto exchanges in strict TypeScript, with OTLP HTTP export and zero API keys required for public market data.

Built on OpenTelemetry JS v2 (`@opentelemetry/api`, `@opentelemetry/sdk-trace-node`, `@opentelemetry/sdk-metrics`) and all 10 active [Siebly](https://siebly.io) exchange SDKs ([siebly.com](https://siebly.com), [docs.siebly.com](https://docs.siebly.com/)).

## What it instruments

- **Distributed trace fan-out**: `getCrossExchangeSpread('BTC')` starts a parent `crypto.spread.fetch` span and propagates OpenTelemetry context into 10 concurrent `SpanKind.CLIENT` child spans (`crypto.exchange.orderbook`), one per venue, with `crypto.exchange`, `crypto.sdk`, `crypto.symbol`, `crypto.price.mid`, and `crypto.spread.bps` attributes.
- **Error isolation and exception recording**: per-venue failures record `span.recordException(err)` and `SpanStatusCode.ERROR` without tearing down the rest of the fan-out.
- **Live Hyperliquid WebSocket telemetry**: `streamHyperliquidMids()` wraps `@siebly/hyperliquid-api` `WebsocketClient` (`allMids`) in a `SpanKind.CONSUMER` span with `ws.allMids.tick` span events, `crypto.hyperliquid.ws.messages` counter increments, `crypto.market.mid_price` gauge updates, and automatic socket teardown.
- **OpenTelemetry metrics**:
  - `crypto.exchange.request.duration` (Histogram, `ms`)
  - `crypto.exchange.requests` (Counter, by `exchange`, `operation`, `status`)
  - `crypto.market.mid_price` (Gauge, `USD`)
  - `crypto.market.spread_bps` (Gauge, `bps`)
  - `crypto.hyperliquid.funding_apr_pct` (Gauge, `%`)
  - `crypto.hyperliquid.ws.messages` (Counter)
- **Zero-config local + OTLP export**: records spans and metrics in memory out of the box (ideal for local inspection and CI), optionally prints to console (`OTEL_CONSOLE=1`), and automatically exports to any OTLP/HTTP collector (Jaeger, Grafana Tempo/Prometheus, Honeycomb, Datadog) when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

## Supported exchanges (all 10 active Siebly SDKs)

| Exchange | SDK | Docs | Repository |
| --- | --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | [docs.siebly.com/binance/](https://docs.siebly.com/binance/) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `bybit-api` | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `okx-api` | [docs.siebly.com/okx/](https://docs.siebly.com/okx/) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `bitget-api` | [docs.siebly.com/bitget/](https://docs.siebly.com/bitget/) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `kucoin-api` | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `gateio-api` | [docs.siebly.com/gateio/](https://docs.siebly.com/gateio/) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `coinbase-api` | [docs.siebly.com/coinbase/](https://docs.siebly.com/coinbase/) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [docs.siebly.com/htx/](https://docs.siebly.com/htx/) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Quick start

```bash
npm install
npm run build
npm run smoke
```

### CLI examples

```bash
# List all 10 configured exchanges and SDKs
npm start -- exchanges

# Trace a live 10-exchange BTC spread fan-out and print the OTel summary
npm start -- spread BTC

# Trace a Hyperliquid order book fetch
npm start -- book hyperliquid ETH

# Trace Hyperliquid perpetual funding and open interest
npm start -- perps BTC,ETH,SOL,HYPE

# Trace live Hyperliquid WebSocket allMids ticks
npm start -- stream BTC,ETH,SOL,HYPE 2
```

### Export to Jaeger, Grafana Tempo, or any OTLP collector

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm start -- spread BTC
```

## Library usage

```ts
import {
  createCryptoTelemetry,
  createInstrumentedExchangeClient,
} from 'otel-crypto-exchange';

const telemetry = createCryptoTelemetry({
  serviceName: 'market-data-service',
  otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
});

const client = createInstrumentedExchangeClient(telemetry);

try {
  const spread = await client.getCrossExchangeSpread('BTC');
  console.log(`${spread.tickers.length}/10 venues, spread ${spread.crossExchangeSpreadBps} bps`);

  const summary = await telemetry.summarize();
  console.log(`Recorded ${summary.totalSpans} spans across ${summary.uniqueTraces} trace(s)`);
} finally {
  await telemetry.shutdown();
}
```

## API key security

Public market data, order books, perpetual funding, candles, and Hyperliquid `allMids` WebSocket streams require no API keys. If you extend this service for private account or order endpoints:

- Keep exchange API keys strictly server-side and never log secrets or signing payloads into OpenTelemetry span attributes or events.
- Enforce strict IP whitelists on every exchange API key.
- Grant only the minimum permissions required for the capabilities your service actually uses.
- On Hyperliquid, use a dedicated approved API/agent wallet with scoped permissions rather than your primary wallet key.

## Links

- Documentation: [docs.siebly.com](https://docs.siebly.com/) and [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)
- Siebly: [siebly.io](https://siebly.io) and [siebly.com](https://siebly.com)

## Licence

MIT
