import assert from 'node:assert/strict';
import {
  ALL_EXCHANGES,
  EXCHANGE_INFOS,
  createCryptoTelemetry,
  createInstrumentedExchangeClient,
} from './index.js';

const HLP_VAULT_ADDRESS = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';

async function run(): Promise<void> {
  const telemetry = createCryptoTelemetry({
    serviceName: 'otel-crypto-exchange-smoke',
  });
  const client = createInstrumentedExchangeClient(telemetry);

  try {
    // 1. All 10 exchanges configured
    assert.equal(EXCHANGE_INFOS.length, 10);
    assert.equal(ALL_EXCHANGES.length, 10);
    console.log('[1/9] 10/10 exchanges configured');

    // 2. Distributed trace fan-out across all 10 exchanges
    const spread = await client.getCrossExchangeSpread('BTC');
    assert.equal(spread.tickers.length, 10, `Expected 10/10 tickers, got ${spread.tickers.length}; errors: ${JSON.stringify(spread.errors)}`);
    assert.equal(spread.errors.length, 0);
    const low = spread.tickers[0];
    const high = spread.tickers[spread.tickers.length - 1];
    assert.ok(low && high);
    console.log(
      `[2/9] getCrossExchangeSpread(BTC): 10/10 ok, 0 errors, low ${low.exchange} ${low.midPrice} -> high ${high.exchange} ${high.midPrice} (${spread.crossExchangeSpreadBps} bps)`,
    );

    // 3. Verify OpenTelemetry parent-child context propagation for the 10-exchange fan-out
    const afterSpread = telemetry.getRecordedSpans();
    const parentSpan = afterSpread.find((s) => s.name === 'crypto.spread.fetch');
    assert.ok(parentSpan, 'Missing crypto.spread.fetch parent span');
    const childSpans = afterSpread.filter(
      (s) =>
        s.name === 'crypto.exchange.orderbook' &&
        s.spanContext().traceId === parentSpan.spanContext().traceId &&
        s.parentSpanContext?.spanId === parentSpan.spanContext().spanId,
    );
    assert.equal(childSpans.length, 10, `Expected 10 child spans under parent trace, got ${childSpans.length}`);
    console.log(
      `[3/9] OTel trace propagation verified: traceId=${parentSpan.spanContext().traceId.slice(0, 12)}... (1 parent + 10 child spans)`,
    );

    // 4. Single-venue order book span
    const hlBook = await client.getOrderBook('hyperliquid', 'ETH', 5);
    assert.ok(hlBook.bids.length > 0 && hlBook.asks.length > 0);
    console.log(
      `[4/9] getOrderBook(hyperliquid, ETH, 5): bid ${hlBook.bids[0]?.price} / ask ${hlBook.asks[0]?.price} (${hlBook.spreadBps} bps)`,
    );

    // 5. Hyperliquid perpetual funding + OI telemetry
    const perps = await client.getHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
    assert.equal(perps.length, 4);
    console.log(
      `[5/9] getHyperliquidPerps: ${perps.map((p) => `${p.coin} ${p.markPrice} (${p.fundingAprPercent}% APR)`).join(', ')}`,
    );

    // 6. Hyperliquid OHLCV candles
    const candles = await client.getHyperliquidCandles('BTC', '1h', 12);
    assert.equal(candles.length, 12);
    console.log(`[6/9] getHyperliquidCandles(BTC, 1h, 12): last close ${candles[candles.length - 1]?.close}`);

    // 7. Hyperliquid read-only account + error span recording on invalid address
    const account = await client.getHyperliquidAccount(HLP_VAULT_ADDRESS);
    assert.ok(account.accountValue > 0);
    let rejectedInvalid = false;
    try {
      await client.getHyperliquidAccount('not-an-evm-address');
    } catch {
      rejectedInvalid = true;
    }
    assert.equal(rejectedInvalid, true);
    console.log(
      `[7/9] getHyperliquidAccount(HLP): $${account.accountValue.toLocaleString('en-US')} + invalid address error span recorded`,
    );

    // 8. Live Hyperliquid WebSocket allMids stream with OTel span events & counter
    const ticks = await client.streamHyperliquidMids({
      coins: ['BTC', 'ETH', 'SOL', 'HYPE'],
      maxTicks: 2,
      timeoutMs: 12_000,
    });
    assert.ok(ticks.length >= 1);
    const lastTick = ticks[ticks.length - 1];
    assert.ok(lastTick && lastTick.mids['BTC'] !== undefined);
    console.log(
      `[8/9] streamHyperliquidMids: ${ticks.length} ticks (${Object.entries(lastTick.mids).map(([k, v]) => `${k} ${v}`).join(', ')})`,
    );

    // 9. Flush OTel metrics & verify complete telemetry summary
    const summary = await telemetry.summarize();
    assert.ok(summary.totalSpans >= 17, `Expected >= 17 spans, got ${summary.totalSpans}`);
    assert.equal(summary.errorSpans, 1, `Expected 1 error span (invalid address), got ${summary.errorSpans}`);
    for (const expectedMetric of [
      'crypto.exchange.request.duration',
      'crypto.exchange.requests',
      'crypto.market.mid_price',
      'crypto.market.spread_bps',
      'crypto.hyperliquid.funding_apr_pct',
      'crypto.hyperliquid.ws.messages',
    ]) {
      assert.ok(
        summary.metricNames.includes(expectedMetric),
        `Missing expected OTel metric: ${expectedMetric}`,
      );
    }
    console.log(
      `[9/9] OTel summary verified: ${summary.totalSpans} spans (${summary.errorSpans} error), ${summary.uniqueTraces} traces, ${summary.metricNames.length} metrics (${summary.metricNames.join(', ')})`,
    );
  } finally {
    await telemetry.shutdown();
  }
}

run()
  .then(() => {
    console.log('ALL 9 LIVE MAINNET OTEL CHECKS PASSED');
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error('SMOKE FAILED:', err);
    process.exit(1);
  });
