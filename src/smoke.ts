import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ALL_EXCHANGES,
  EXCHANGE_INFOS,
  ValidationError,
  clearClientCache,
  createCryptoTelemetry,
  createInstrumentedExchangeClient,
  publicClientCacheSize,
} from './index.js';

const HLP_VAULT_ADDRESS = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
const CLI_PATH = fileURLToPath(new URL('./cli.js', import.meta.url));

async function expectValidationError(
  label: string,
  fn: () => Promise<unknown>,
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    assert.ok(
      err instanceof ValidationError,
      `[${label}] expected ValidationError, got ${err instanceof Error ? err.name : String(err)}`,
    );
    return;
  }
  assert.fail(`[${label}] expected ValidationError to be thrown`);
}

function runCliExpectExit(args: string[], expectedCode: number): string {
  try {
    const out = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.equal(expectedCode, 0, `CLI [${args.join(' ')}] exited 0, expected ${expectedCode}`);
    return out;
  } catch (err: unknown) {
    const execErr = err as { status?: number; stderr?: string; stdout?: string };
    assert.equal(
      execErr.status,
      expectedCode,
      `CLI [${args.join(' ')}] exited ${String(execErr.status)}, expected ${expectedCode}: ${execErr.stderr ?? ''}`,
    );
    return execErr.stderr ?? '';
  }
}

async function run(): Promise<void> {
  const telemetry = createCryptoTelemetry({
    serviceName: 'otel-crypto-exchange-smoke',
  });
  const client = createInstrumentedExchangeClient(telemetry);

  try {
    // 1. All 10 exchanges configured + cold client cache starts empty
    assert.equal(EXCHANGE_INFOS.length, 10);
    assert.equal(ALL_EXCHANGES.length, 10);
    clearClientCache();
    assert.equal(publicClientCacheSize(), 0);
    console.log('[1/12] 10/10 exchanges configured, cold client cache verified (size=0)');

    // 2. Distributed trace fan-out across all 10 exchanges (populates 10/10 cached clients)
    const spread = await client.getCrossExchangeSpread('BTC', { timeoutMs: 15_000 });
    assert.equal(
      spread.tickers.length,
      10,
      `Expected 10/10 tickers, got ${spread.tickers.length}; errors: ${JSON.stringify(spread.errors)}`,
    );
    assert.equal(spread.errors.length, 0);
    assert.equal(publicClientCacheSize(), 10);
    const low = spread.tickers[0];
    const high = spread.tickers[spread.tickers.length - 1];
    assert.ok(low && high);
    console.log(
      `[2/12] Cross-exchange BTC spread: 10/10 venues (low ${low.exchange} $${low.midPrice}, high ${high.exchange} $${high.midPrice}, spread ${spread.crossExchangeSpreadBps} bps, cached clients=10)`,
    );

    // 3. Parent-child trace context propagation check on spread trace
    const spansAfterSpread = telemetry.getRecordedSpans();
    const parentSpan = spansAfterSpread.find((s) => s.name === 'crypto.spread.fetch');
    assert.ok(parentSpan, 'Expected crypto.spread.fetch parent span');
    const childSpans = spansAfterSpread.filter(
      (s) =>
        s.name === 'crypto.exchange.orderbook' &&
        s.spanContext().traceId === parentSpan.spanContext().traceId &&
        s.parentSpanContext?.spanId === parentSpan.spanContext().spanId,
    );
    assert.equal(childSpans.length, 10, `Expected 10 child orderbook spans sharing parent traceId, got ${childSpans.length}`);
    console.log(
      `[3/12] Distributed trace verified: 1 parent + 10 child spans on traceId ${parentSpan.spanContext().traceId.slice(0, 12)}...`,
    );

    // 4. Warm client cache reuse + order-preserving exchange deduplication
    const deduped = await client.getCrossExchangeSpread('ETH', {
      exchanges: ['hyperliquid', 'binance', 'hyperliquid', 'okx', 'binance'],
    });
    assert.equal(deduped.tickers.length, 3);
    assert.equal(deduped.errors.length, 0);
    assert.equal(publicClientCacheSize(), 10);
    console.log('[4/12] Warm cache reuse (10/10) + order-preserving exchange deduplication verified (3/3 venues)');

    // 5. Single-exchange order book
    const book = await client.getOrderBook('hyperliquid', 'ETH', 5);
    assert.equal(book.exchange, 'hyperliquid');
    assert.ok(book.bids.length > 0 && book.asks.length > 0);
    console.log(
      `[5/12] Hyperliquid ETH order book: bid $${book.bids[0]?.price}, ask $${book.asks[0]?.price}, spread ${book.spreadBps} bps`,
    );

    // 6. Hyperliquid perpetuals funding & open interest
    const perps = await client.getHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
    assert.equal(perps.length, 4);
    console.log(
      `[6/12] Hyperliquid perps (4/4): ${perps.map((p) => `${p.coin}=$${p.markPrice} (APR ${p.fundingAprPercent}%)`).join(', ')}`,
    );

    // 7. Hyperliquid OHLCV candles
    const candles = await client.getHyperliquidCandles('BTC', '1h', 12);
    assert.equal(candles.length, 12);
    console.log(`[7/12] Hyperliquid BTC 1h candles: ${candles.length} bars, latest close $${candles[candles.length - 1]?.close}`);

    // 8. Hyperliquid read-only account summary (HLP vault)
    const account = await client.getHyperliquidAccount(HLP_VAULT_ADDRESS);
    assert.equal(account.address, HLP_VAULT_ADDRESS);
    assert.ok(account.accountValue > 0);
    console.log(
      `[8/12] Hyperliquid HLP vault account: value $${Math.round(account.accountValue).toLocaleString('en-US')}, ${account.positions.length} positions`,
    );

    // 9. Live Hyperliquid allMids WebSocket stream + span events + clean teardown
    const ticks = await client.streamHyperliquidMids({
      coins: ['BTC', 'ETH', 'SOL', 'HYPE'],
      maxTicks: 2,
      timeoutMs: 20_000,
    });
    assert.ok(ticks.length >= 1, 'Expected at least 1 live Hyperliquid allMids tick');
    console.log(`[9/12] Live Hyperliquid allMids WebSocket: ${ticks.length} ticks (BTC=$${ticks[0]?.mids['BTC']})`);

    // 10. OpenTelemetry summary: spans + all 5 metric instruments
    const summary = await telemetry.summarize();
    assert.ok(summary.totalSpans >= 18, `Expected >= 18 spans, got ${summary.totalSpans}`);
    assert.equal(summary.errorSpans, 0, `Expected 0 error spans, got ${summary.errorSpans}`);
    for (const metricName of [
      'crypto.exchange.request.duration',
      'crypto.exchange.requests',
      'crypto.market.mid_price',
      'crypto.market.spread_bps',
      'crypto.hyperliquid.ws.messages',
      'crypto.hyperliquid.funding_apr_pct',
    ]) {
      assert.ok(
        summary.metricNames.includes(metricName),
        `Expected metric "${metricName}" in ${JSON.stringify(summary.metricNames)}`,
      );
    }
    console.log(
      `[10/12] Telemetry summary: ${summary.totalSpans} spans, ${summary.errorSpans} errors, ${summary.uniqueTraces} traces, ${summary.metricNames.length} metric instruments`,
    );

    // 11. ValidationError rejection suite (10 cases)
    await expectValidationError('empty symbol', () => client.getOrderBook('hyperliquid', '   '));
    await expectValidationError('bad symbol chars', () => client.getOrderBook('hyperliquid', 'BTC!@#'));
    await expectValidationError('unknown exchange', () =>
      client.getOrderBook('not-an-exchange' as never, 'BTC'),
    );
    await expectValidationError('empty exchanges', () =>
      client.getCrossExchangeSpread('BTC', { exchanges: [] }),
    );
    await expectValidationError('depth=0', () => client.getOrderBook('hyperliquid', 'BTC', 0));
    await expectValidationError('depth=999', () => client.getOrderBook('hyperliquid', 'BTC', 999));
    await expectValidationError('bad interval', () =>
      client.getHyperliquidCandles('BTC', '2m' as never, 10),
    );
    await expectValidationError('limit=0', () => client.getHyperliquidCandles('BTC', '1h', 0));
    await expectValidationError('bad address', () => client.getHyperliquidAccount('0x1234'));
    await expectValidationError('bad maxTicks', () =>
      client.streamHyperliquidMids({ maxTicks: 0 }),
    );
    console.log('[11/12] ValidationError guard suite: 10/10 invalid inputs rejected cleanly');

    // 12. CLI verification (--help, --version, exchanges --json, 5 exit-code-2 cases)
    const helpOut = runCliExpectExit(['--help'], 0);
    assert.ok(helpOut.includes('otel-crypto-exchange'));
    const versionOut = runCliExpectExit(['--version'], 0).trim();
    assert.match(versionOut, /^\d+\.\d+\.\d+/);
    const exchangesJson = JSON.parse(runCliExpectExit(['exchanges', '--json'], 0)) as unknown[];
    assert.equal(exchangesJson.length, 10);
    runCliExpectExit(['unknown-cmd'], 2);
    runCliExpectExit(['spread', '--unknown-flag'], 2);
    runCliExpectExit(['book', 'fake-exchange', 'BTC'], 2);
    runCliExpectExit(['book', 'hyperliquid', 'BTC', '--depth=0'], 2);
    runCliExpectExit(['account', 'not-an-address'], 2);
    console.log(`[12/12] CLI verified (v${versionOut}, --help, exchanges --json, 5/5 exit-2 cases)`);

    console.log('\nALL 12/12 SMOKE CHECKS PASSED');
  } finally {
    await telemetry.shutdown();
  }
}

run().catch((err: unknown) => {
  console.error('Smoke test failed:', err);
  process.exitCode = 1;
});
