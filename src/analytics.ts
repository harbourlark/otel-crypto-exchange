import type {
  CrossExchangeSpreadSnapshot,
  ExchangeId,
  HyperliquidPerp,
  NormalizedOrderBook,
  SpanSummary,
  TelemetrySummary,
} from './types.js';

export interface ExchangeSpanLatencyStats {
  readonly exchange: string;
  readonly spanCount: number;
  readonly errorCount: number;
  readonly errorRatePercent: number;
  readonly minMs: number;
  readonly avgMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export interface TelemetrySloBudget {
  readonly maxErrorRatePercent?: number;
  readonly maxP95LatencyMs?: number;
  readonly minSpans?: number;
}

export interface TelemetrySloReport {
  readonly passed: boolean;
  readonly totalSpans: number;
  readonly errorSpans: number;
  readonly errorRatePercent: number;
  readonly p95LatencyMs: number;
  readonly breaches: ReadonlyArray<string>;
  readonly perExchange: ReadonlyArray<ExchangeSpanLatencyStats>;
}

export interface OrderBookImbalanceReport {
  readonly exchange: ExchangeId;
  readonly symbol: string;
  readonly levelsEvaluated: number;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
  readonly bidDepthUsd: number;
  readonly askDepthUsd: number;
  readonly imbalance: number;
}

export interface CrossExchangeSpreadAnalytics {
  readonly symbol: string;
  readonly venueCount: number;
  readonly errorCount: number;
  readonly bestBidExchange: ExchangeId | null;
  readonly bestBidPrice: number | null;
  readonly bestAskExchange: ExchangeId | null;
  readonly bestAskPrice: number | null;
  readonly crossExchangeSpreadBps: number | null;
  readonly medianMidPrice: number | null;
  readonly dispersionBps: number | null;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly maxLatencyMs: number;
}

export interface FundingExtremesReport {
  readonly evaluatedCount: number;
  readonly totalOpenInterestUsd: number;
  readonly totalDayVolumeUsd: number;
  readonly highestPositive: ReadonlyArray<HyperliquidPerp>;
  readonly mostNegative: ReadonlyArray<HyperliquidPerp>;
}

function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Computes a nearest-rank percentile from a sorted ascending numeric array.
 */
export function percentile(sortedValues: ReadonlyArray<number>, p: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }
  const clamped = Math.min(100, Math.max(0, p));
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((clamped / 100) * sortedValues.length) - 1),
  );
  return sortedValues[index] ?? 0;
}

/**
 * Aggregates recorded OpenTelemetry span durations and error rates by exchange attribute.
 */
export function summariseSpanLatencyByExchange(
  spans: ReadonlyArray<SpanSummary>,
): ReadonlyArray<ExchangeSpanLatencyStats> {
  const grouped = new Map<string, SpanSummary[]>();

  for (const span of spans) {
    const key = span.exchange ?? 'internal';
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(span);
    } else {
      grouped.set(key, [span]);
    }
  }

  const stats: ExchangeSpanLatencyStats[] = [];

  for (const [exchange, group] of grouped.entries()) {
    const durations = group
      .map((s) => (Number.isFinite(s.durationMs) && s.durationMs >= 0 ? s.durationMs : 0))
      .sort((a, b) => a - b);
    const errorCount = group.filter((s) => s.statusCode === 2).length;
    const sum = durations.reduce((acc, v) => acc + v, 0);
    const count = group.length;

    stats.push({
      exchange,
      spanCount: count,
      errorCount,
      errorRatePercent: count > 0 ? roundTo((errorCount / count) * 100, 2) : 0,
      minMs: roundTo(durations[0] ?? 0, 2),
      avgMs: count > 0 ? roundTo(sum / count, 2) : 0,
      p50Ms: roundTo(percentile(durations, 50), 2),
      p95Ms: roundTo(percentile(durations, 95), 2),
      maxMs: roundTo(durations[durations.length - 1] ?? 0, 2),
    });
  }

  return stats.sort((a, b) => {
    if (b.p95Ms !== a.p95Ms) return b.p95Ms - a.p95Ms;
    return a.exchange.localeCompare(b.exchange);
  });
}

/**
 * Evaluates a TelemetrySummary against latency, error-rate, and minimum-span SLO thresholds.
 */
export function evaluateTelemetrySlo(
  summary: TelemetrySummary,
  budget: TelemetrySloBudget = {},
): TelemetrySloReport {
  const maxErrorRatePercent = budget.maxErrorRatePercent ?? 5;
  const maxP95LatencyMs = budget.maxP95LatencyMs ?? 2_000;
  const minSpans = budget.minSpans ?? 1;

  const durations = summary.spans
    .map((s) => (Number.isFinite(s.durationMs) && s.durationMs >= 0 ? s.durationMs : 0))
    .sort((a, b) => a - b);

  const errorRatePercent =
    summary.totalSpans > 0
      ? roundTo((summary.errorSpans / summary.totalSpans) * 100, 2)
      : 0;
  const p95LatencyMs = roundTo(percentile(durations, 95), 2);
  const breaches: string[] = [];

  if (summary.totalSpans < minSpans) {
    breaches.push(`Recorded ${summary.totalSpans} spans, below minimum SLO requirement of ${minSpans}`);
  }
  if (errorRatePercent > maxErrorRatePercent) {
    breaches.push(`Error rate ${errorRatePercent}% exceeds SLO budget of ${maxErrorRatePercent}%`);
  }
  if (p95LatencyMs > maxP95LatencyMs) {
    breaches.push(`P95 latency ${p95LatencyMs}ms exceeds SLO budget of ${maxP95LatencyMs}ms`);
  }

  return {
    passed: breaches.length === 0,
    totalSpans: summary.totalSpans,
    errorSpans: summary.errorSpans,
    errorRatePercent,
    p95LatencyMs,
    breaches,
    perExchange: summariseSpanLatencyByExchange(summary.spans),
  };
}

/**
 * Computes notional top-of-book depth and order book imbalance in [-1, 1] for telemetry anomaly checks.
 */
export function computeOrderBookImbalance(
  book: NormalizedOrderBook,
  levels = 5,
): OrderBookImbalanceReport {
  const depth = Math.max(1, Math.floor(levels));
  const bids = book.bids.slice(0, depth);
  const asks = book.asks.slice(0, depth);

  const bidDepthUsd = bids.reduce((acc, lvl) => acc + lvl.price * lvl.size, 0);
  const askDepthUsd = asks.reduce((acc, lvl) => acc + lvl.price * lvl.size, 0);
  const totalDepth = bidDepthUsd + askDepthUsd;
  const imbalance = totalDepth > 0 ? (bidDepthUsd - askDepthUsd) / totalDepth : 0;

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const midPrice =
    bestBid !== null && bestAsk !== null ? roundTo((bestBid + bestAsk) / 2, 6) : null;
  const spreadBps =
    bestBid !== null && bestAsk !== null && midPrice !== null && midPrice > 0
      ? roundTo(((bestAsk - bestBid) / midPrice) * 10_000, 2)
      : book.spreadBps;

  return {
    exchange: book.exchange,
    symbol: book.symbol,
    levelsEvaluated: Math.max(bids.length, asks.length),
    bestBid,
    bestAsk,
    midPrice,
    spreadBps,
    bidDepthUsd: roundTo(bidDepthUsd, 2),
    askDepthUsd: roundTo(askDepthUsd, 2),
    imbalance: roundTo(imbalance, 4),
  };
}

/**
 * Summarises cross-exchange mid-price dispersion and venue latency percentiles from a spread snapshot.
 */
export function summariseCrossExchangeSpread(
  snapshot: CrossExchangeSpreadSnapshot,
): CrossExchangeSpreadAnalytics {
  const mids = snapshot.tickers
    .map((t) => t.midPrice)
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  const latencies = snapshot.tickers
    .map((t) => (Number.isFinite(t.latencyMs) && t.latencyMs >= 0 ? t.latencyMs : 0))
    .sort((a, b) => a - b);

  let medianMidPrice: number | null = null;
  if (mids.length > 0) {
    const midIndex = Math.floor(mids.length / 2);
    if (mids.length % 2 === 1) {
      medianMidPrice = roundTo(mids[midIndex] ?? 0, 6);
    } else {
      const left = mids[midIndex - 1] ?? 0;
      const right = mids[midIndex] ?? 0;
      medianMidPrice = roundTo((left + right) / 2, 6);
    }
  }

  let dispersionBps: number | null = null;
  if (mids.length >= 2 && medianMidPrice !== null && medianMidPrice > 0) {
    const minMid = mids[0] ?? 0;
    const maxMid = mids[mids.length - 1] ?? 0;
    dispersionBps = roundTo(((maxMid - minMid) / medianMidPrice) * 10_000, 2);
  } else if (mids.length === 1) {
    dispersionBps = 0;
  }

  return {
    symbol: snapshot.symbol,
    venueCount: snapshot.tickers.length,
    errorCount: snapshot.errors.length,
    bestBidExchange: snapshot.bestBidExchange,
    bestBidPrice: snapshot.bestBidPrice,
    bestAskExchange: snapshot.bestAskExchange,
    bestAskPrice: snapshot.bestAskPrice,
    crossExchangeSpreadBps: snapshot.crossExchangeSpreadBps,
    medianMidPrice,
    dispersionBps,
    p50LatencyMs: roundTo(percentile(latencies, 50), 2),
    p95LatencyMs: roundTo(percentile(latencies, 95), 2),
    maxLatencyMs: roundTo(latencies[latencies.length - 1] ?? 0, 2),
  };
}

/**
 * Ranks Hyperliquid perpetual contracts by highest positive and most negative annualised funding rate.
 */
export function rankHyperliquidFundingExtremes(
  perps: ReadonlyArray<HyperliquidPerp>,
  limit = 5,
): FundingExtremesReport {
  const maxItems = Math.max(1, Math.floor(limit));
  const totalOpenInterestUsd = perps.reduce(
    (acc, p) => acc + (Number.isFinite(p.openInterestUsd) ? p.openInterestUsd : 0),
    0,
  );
  const totalDayVolumeUsd = perps.reduce(
    (acc, p) => acc + (Number.isFinite(p.dayVolumeUsd) ? p.dayVolumeUsd : 0),
    0,
  );

  const highestPositive = [...perps]
    .filter((p) => p.fundingAprPercent > 0)
    .sort((a, b) => b.fundingAprPercent - a.fundingAprPercent)
    .slice(0, maxItems);

  const mostNegative = [...perps]
    .filter((p) => p.fundingAprPercent < 0)
    .sort((a, b) => a.fundingAprPercent - b.fundingAprPercent)
    .slice(0, maxItems);

  return {
    evaluatedCount: perps.length,
    totalOpenInterestUsd: roundTo(totalOpenInterestUsd, 2),
    totalDayVolumeUsd: roundTo(totalDayVolumeUsd, 2),
    highestPositive,
    mostNegative,
  };
}
