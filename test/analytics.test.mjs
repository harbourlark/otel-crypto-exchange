import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOrderBookImbalance,
  evaluateTelemetrySlo,
  percentile,
  rankHyperliquidFundingExtremes,
  summariseCrossExchangeSpread,
  summariseSpanLatencyByExchange,
} from '../dist/analytics.js';
import {
  ALL_EXCHANGES,
  ValidationError,
  createCryptoTelemetry,
  normalizeBase,
  validateAddress,
  validateCandleInterval,
  validateDepth,
  validateExchangeList,
} from '../dist/index.js';

test('percentile handles empty, single, and multi-value sorted arrays', () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([42], 95), 42);
  assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
  assert.equal(percentile([10, 20, 30, 40, 50], 95), 50);
  assert.equal(percentile([10, 20, 30, 40, 50], 0), 10);
});

test('summariseSpanLatencyByExchange aggregates counts, error rates, and latency percentiles', () => {
  const spans = [
    {
      name: 'crypto.exchange.orderbook',
      traceId: 't1',
      spanId: 's1',
      parentSpanId: 'root',
      statusCode: 1,
      durationMs: 120,
      exchange: 'hyperliquid',
      eventCount: 0,
    },
    {
      name: 'crypto.exchange.orderbook',
      traceId: 't1',
      spanId: 's2',
      parentSpanId: 'root',
      statusCode: 1,
      durationMs: 240,
      exchange: 'hyperliquid',
      eventCount: 0,
    },
    {
      name: 'crypto.exchange.orderbook',
      traceId: 't1',
      spanId: 's3',
      parentSpanId: 'root',
      statusCode: 2,
      durationMs: 650,
      exchange: 'binance',
      eventCount: 1,
    },
    {
      name: 'crypto.spread.fetch',
      traceId: 't1',
      spanId: 'root',
      parentSpanId: null,
      statusCode: 1,
      durationMs: 700,
      exchange: null,
      eventCount: 0,
    },
  ];

  const stats = summariseSpanLatencyByExchange(spans);
  assert.equal(stats.length, 3);
  assert.equal(stats[0].exchange, 'internal');
  assert.equal(stats[0].p95Ms, 700);
  assert.equal(stats[1].exchange, 'binance');
  assert.equal(stats[1].errorCount, 1);
  assert.equal(stats[1].errorRatePercent, 100);
  assert.equal(stats[2].exchange, 'hyperliquid');
  assert.equal(stats[2].spanCount, 2);
  assert.equal(stats[2].avgMs, 180);
  assert.equal(stats[2].errorRatePercent, 0);
});

test('evaluateTelemetrySlo passes within budget and reports all breaches when exceeded', () => {
  const healthy = {
    totalSpans: 4,
    errorSpans: 0,
    uniqueTraces: 1,
    metricNames: ['crypto.exchange.request.duration'],
    spans: [
      { name: 'a', traceId: 't1', spanId: '1', parentSpanId: null, statusCode: 1, durationMs: 80, exchange: 'hyperliquid', eventCount: 0 },
      { name: 'b', traceId: 't1', spanId: '2', parentSpanId: null, statusCode: 1, durationMs: 110, exchange: 'binance', eventCount: 0 },
      { name: 'c', traceId: 't1', spanId: '3', parentSpanId: null, statusCode: 1, durationMs: 140, exchange: 'bybit', eventCount: 0 },
      { name: 'd', traceId: 't1', spanId: '4', parentSpanId: null, statusCode: 1, durationMs: 160, exchange: 'okx', eventCount: 0 },
    ],
  };

  const ok = evaluateTelemetrySlo(healthy, { maxErrorRatePercent: 5, maxP95LatencyMs: 500, minSpans: 4 });
  assert.equal(ok.passed, true);
  assert.deepEqual(ok.breaches, []);
  assert.equal(ok.p95LatencyMs, 160);

  const degraded = {
    ...healthy,
    totalSpans: 2,
    errorSpans: 1,
    spans: [
      { name: 'a', traceId: 't1', spanId: '1', parentSpanId: null, statusCode: 2, durationMs: 2500, exchange: 'hyperliquid', eventCount: 1 },
      { name: 'b', traceId: 't1', spanId: '2', parentSpanId: null, statusCode: 1, durationMs: 150, exchange: 'binance', eventCount: 0 },
    ],
  };

  const fail = evaluateTelemetrySlo(degraded, { maxErrorRatePercent: 10, maxP95LatencyMs: 1000, minSpans: 3 });
  assert.equal(fail.passed, false);
  assert.equal(fail.breaches.length, 3);
  assert.equal(fail.errorRatePercent, 50);
  assert.equal(fail.p95LatencyMs, 2500);
});

test('computeOrderBookImbalance calculates notional depth, mid, spread, and imbalance', () => {
  const book = {
    exchange: 'hyperliquid',
    market: 'BTC',
    symbol: 'BTC',
    bids: [
      { price: 100, size: 15 },
      { price: 99, size: 10 },
    ],
    asks: [
      { price: 101, size: 5 },
      { price: 102, size: 5 },
    ],
    spreadBps: null,
    topBidDepthUsd: 2490,
    topAskDepthUsd: 1015,
    latencyMs: 42,
    timestampMs: 1_700_000_000_000,
  };

  const report = computeOrderBookImbalance(book, 2);
  assert.equal(report.exchange, 'hyperliquid');
  assert.equal(report.bestBid, 100);
  assert.equal(report.bestAsk, 101);
  assert.equal(report.midPrice, 100.5);
  assert.equal(report.spreadBps, 99.5);
  assert.equal(report.bidDepthUsd, 2490);
  assert.equal(report.askDepthUsd, 1015);
  assert.ok(report.imbalance > 0.42 && report.imbalance < 0.43);
});

test('summariseCrossExchangeSpread computes median mid, dispersion bps, and latency percentiles', () => {
  const snapshot = {
    symbol: 'BTC',
    tickers: [
      { exchange: 'hyperliquid', market: 'BTC', symbol: 'BTC', bestBid: 99990, bestAsk: 100010, midPrice: 100000, spreadBps: 2, latencyMs: 85 },
      { exchange: 'binance', market: 'BTCUSDT', symbol: 'BTC', bestBid: 100010, bestAsk: 100030, midPrice: 100020, spreadBps: 2, latencyMs: 110 },
      { exchange: 'okx', market: 'BTC-USDT', symbol: 'BTC', bestBid: 100030, bestAsk: 100050, midPrice: 100040, spreadBps: 2, latencyMs: 220 },
    ],
    errors: [{ exchange: 'htx', message: 'timeout' }],
    bestBidExchange: 'okx',
    bestBidPrice: 100030,
    bestAskExchange: 'hyperliquid',
    bestAskPrice: 100010,
    crossExchangeSpreadBps: -2,
    fetchedAt: '2026-12-21T00:00:00.000Z',
  };

  const result = summariseCrossExchangeSpread(snapshot);
  assert.equal(result.venueCount, 3);
  assert.equal(result.errorCount, 1);
  assert.equal(result.medianMidPrice, 100020);
  assert.equal(result.dispersionBps, 4);
  assert.equal(result.p50LatencyMs, 110);
  assert.equal(result.p95LatencyMs, 220);
  assert.equal(result.maxLatencyMs, 220);
});

test('rankHyperliquidFundingExtremes separates positive and negative funding and aggregates OI/volume', () => {
  const perps = [
    { coin: 'BTC', markPrice: 90000, oraclePrice: 90000, fundingRateHourly: 0.0001, fundingAprPercent: 87.6, openInterestUsd: 1_000_000, dayVolumeUsd: 5_000_000 },
    { coin: 'ETH', markPrice: 3000, oraclePrice: 3000, fundingRateHourly: -0.0002, fundingAprPercent: -175.2, openInterestUsd: 500_000, dayVolumeUsd: 2_000_000 },
    { coin: 'SOL', markPrice: 150, oraclePrice: 150, fundingRateHourly: 0.0003, fundingAprPercent: 262.8, openInterestUsd: 250_000, dayVolumeUsd: 1_000_000 },
    { coin: 'HYPE', markPrice: 25, oraclePrice: 25, fundingRateHourly: -0.00005, fundingAprPercent: -43.8, openInterestUsd: 100_000, dayVolumeUsd: 500_000 },
  ];

  const ranked = rankHyperliquidFundingExtremes(perps, 2);
  assert.equal(ranked.evaluatedCount, 4);
  assert.equal(ranked.totalOpenInterestUsd, 1_850_000);
  assert.equal(ranked.totalDayVolumeUsd, 8_500_000);
  assert.deepEqual(ranked.highestPositive.map((p) => p.coin), ['SOL', 'BTC']);
  assert.deepEqual(ranked.mostNegative.map((p) => p.coin), ['ETH', 'HYPE']);
});

test('validation helpers and in-memory OpenTelemetry tracer work without network', async () => {
  assert.equal(ALL_EXCHANGES.length, 10);
  assert.equal(normalizeBase('btc-usdt'), 'BTC');
  assert.deepEqual(validateExchangeList(['hyperliquid', 'binance', 'hyperliquid']), ['hyperliquid', 'binance']);
  assert.equal(validateDepth(10), 10);
  assert.equal(validateCandleInterval('1h'), '1h');
  assert.equal(
    validateAddress('0xDFC24B077BC1425AD1DEA75BCB6F8158E10DF303'),
    '0xDFC24B077BC1425AD1DEA75BCB6F8158E10DF303',
  );
  assert.throws(() => validateDepth(0), ValidationError);

  const telemetry = createCryptoTelemetry({ serviceName: 'otel-unit-test' });
  try {
    const span = telemetry.tracer.startSpan('crypto.exchange.orderbook');
    span.setAttribute('crypto.exchange', 'hyperliquid');
    span.end();

    const summary = await telemetry.summarize();
    const slo = evaluateTelemetrySlo(summary, { maxErrorRatePercent: 0, maxP95LatencyMs: 500, minSpans: 1 });
    assert.equal(summary.totalSpans, 1);
    assert.equal(slo.passed, true);
    assert.equal(slo.perExchange[0].exchange, 'hyperliquid');
  } finally {
    await telemetry.shutdown();
  }
});
