import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import {
  WebsocketClient as HyperliquidWsClient,
  type CandleInterval,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import {
  EXCHANGE_INFOS,
  fetchHyperliquidAccount,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
  round,
} from './exchanges.js';
import type { CryptoTelemetry } from './telemetry.js';
import {
  ALL_EXCHANGES,
  type Candle,
  type CrossExchangeSpreadSnapshot,
  type ExchangeFailure,
  type ExchangeId,
  type ExchangeTicker,
  type HyperliquidAccount,
  type HyperliquidPerp,
  type MidPriceSnapshot,
  type NormalizedOrderBook,
} from './types.js';
import {
  validateAddress,
  validateCandleInterval,
  validateCandleLimit,
  validateCoins,
  validateDepth,
  validateExchangeId,
  validateExchangeList,
  validateMaxTicks,
  validateSymbol,
  validateTimeoutMs,
} from './validation.js';

const quietLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: () => {},
};

const SDK_BY_EXCHANGE = new Map<ExchangeId, string>(
  EXCHANGE_INFOS.map((info) => [info.id, info.sdk]),
);

export interface CrossExchangeSpreadOptions {
  readonly exchanges?: ReadonlyArray<ExchangeId>;
  readonly timeoutMs?: number;
}

export interface StreamHyperliquidMidsOptions {
  readonly coins?: ReadonlyArray<string>;
  readonly maxTicks?: number;
  readonly timeoutMs?: number;
  readonly onSnapshot?: (snapshot: MidPriceSnapshot) => void;
}

export interface InstrumentedExchangeClient {
  getOrderBook(
    exchange: ExchangeId,
    symbol: string,
    depth?: number,
  ): Promise<NormalizedOrderBook>;
  getCrossExchangeSpread(
    symbol: string,
    exchangesOrOptions?: ReadonlyArray<ExchangeId> | CrossExchangeSpreadOptions,
  ): Promise<CrossExchangeSpreadSnapshot>;
  getHyperliquidPerps(
    coins?: ReadonlyArray<string>,
  ): Promise<ReadonlyArray<HyperliquidPerp>>;
  getHyperliquidCandles(
    coin: string,
    interval?: CandleInterval,
    limit?: number,
  ): Promise<ReadonlyArray<Candle>>;
  getHyperliquidAccount(address: string): Promise<HyperliquidAccount>;
  streamHyperliquidMids(
    options?: StreamHyperliquidMidsOptions,
  ): Promise<ReadonlyArray<MidPriceSnapshot>>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function createInstrumentedExchangeClient(
  telemetry: CryptoTelemetry,
): InstrumentedExchangeClient {
  const { tracer, instruments } = telemetry;

  async function getOrderBook(
    rawExchange: ExchangeId,
    symbol: string,
    rawDepth = 5,
  ): Promise<NormalizedOrderBook> {
    const exchange = validateExchangeId(rawExchange);
    const base = validateSymbol(symbol);
    const depth = validateDepth(rawDepth);
    const sdk = SDK_BY_EXCHANGE.get(exchange) ?? exchange;

    return tracer.startActiveSpan(
      'crypto.exchange.orderbook',
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'crypto.exchange': exchange,
          'crypto.sdk': sdk,
          'crypto.symbol': base,
          'crypto.book.depth': depth,
        },
      },
      async (span) => {
        const started = performance.now();
        try {
          const book = await fetchOrderBook(exchange, base, depth);
          const durationMs = round(performance.now() - started, 2);
          const topBid = book.bids[0]?.price;
          const topAsk = book.asks[0]?.price;
          const midPrice =
            topBid !== undefined && topAsk !== undefined
              ? round((topBid + topAsk) / 2, 6)
              : null;

          span.setAttributes({
            'crypto.market': book.market,
            'crypto.book.bid_levels': book.bids.length,
            'crypto.book.ask_levels': book.asks.length,
            'crypto.latency_ms': book.latencyMs,
          });

          if (midPrice !== null) {
            span.setAttribute('crypto.price.mid', midPrice);
            instruments.midPriceUsd.record(midPrice, {
              exchange,
              symbol: base,
            });
          }

          if (book.spreadBps !== null) {
            span.setAttribute('crypto.spread.bps', book.spreadBps);
            instruments.spreadBps.record(book.spreadBps, {
              exchange,
              symbol: base,
            });
          }

          instruments.requestDurationMs.record(durationMs, {
            exchange,
            operation: 'orderbook',
            status: 'ok',
          });
          instruments.requestCount.add(1, {
            exchange,
            operation: 'orderbook',
            status: 'ok',
          });

          span.setStatus({ code: SpanStatusCode.OK });
          return book;
        } catch (err) {
          const durationMs = round(performance.now() - started, 2);
          instruments.requestDurationMs.record(durationMs, {
            exchange,
            operation: 'orderbook',
            status: 'error',
          });
          instruments.requestCount.add(1, {
            exchange,
            operation: 'orderbook',
            status: 'error',
          });
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: errorMessage(err),
          });
          throw err;
        } finally {
          span.end();
        }
      },
    );
  }

  async function getCrossExchangeSpread(
    symbol: string,
    exchangesOrOptions?: ReadonlyArray<ExchangeId> | CrossExchangeSpreadOptions,
  ): Promise<CrossExchangeSpreadSnapshot> {
    const base = validateSymbol(symbol);
    const rawExchanges = Array.isArray(exchangesOrOptions)
      ? exchangesOrOptions
      : (exchangesOrOptions as CrossExchangeSpreadOptions | undefined)?.exchanges;
    const rawTimeoutMs = Array.isArray(exchangesOrOptions)
      ? undefined
      : (exchangesOrOptions as CrossExchangeSpreadOptions | undefined)?.timeoutMs;

    const exchanges = validateExchangeList(rawExchanges ?? ALL_EXCHANGES);
    const timeoutMs = validateTimeoutMs(rawTimeoutMs, 15_000);

    return tracer.startActiveSpan(
      'crypto.spread.fetch',
      {
        kind: SpanKind.INTERNAL,
        attributes: {
          'crypto.symbol': base,
          'crypto.exchanges.requested': exchanges.length,
          'crypto.timeout_ms': timeoutMs,
        },
      },
      async (span) => {
        try {
          const settled = await Promise.all(
            exchanges.map(async (exchange) => {
              try {
                const book = await withTimeout(
                  getOrderBook(exchange, base, 5),
                  timeoutMs,
                  `${exchange} order book`,
                );
                const bid = book.bids[0]?.price;
                const ask = book.asks[0]?.price;
                if (bid === undefined || ask === undefined) {
                  return {
                    ok: false as const,
                    failure: { exchange, message: 'Empty order book' },
                  };
                }
                const midPrice = round((bid + ask) / 2, 6);
                const ticker: ExchangeTicker = {
                  exchange,
                  market: book.market,
                  symbol: base,
                  bestBid: bid,
                  bestAsk: ask,
                  midPrice,
                  spreadBps: book.spreadBps ?? 0,
                  latencyMs: book.latencyMs,
                };
                return { ok: true as const, ticker };
              } catch (err) {
                return {
                  ok: false as const,
                  failure: { exchange, message: errorMessage(err) },
                };
              }
            }),
          );

          const tickers: ExchangeTicker[] = [];
          const errors: ExchangeFailure[] = [];
          for (const item of settled) {
            if (item.ok) {
              tickers.push(item.ticker);
            } else {
              errors.push(item.failure);
            }
          }

          tickers.sort((a, b) => a.midPrice - b.midPrice);

          let bestBidExchange: ExchangeId | null = null;
          let bestBidPrice: number | null = null;
          let bestAskExchange: ExchangeId | null = null;
          let bestAskPrice: number | null = null;

          for (const t of tickers) {
            if (bestBidPrice === null || t.bestBid > bestBidPrice) {
              bestBidPrice = t.bestBid;
              bestBidExchange = t.exchange;
            }
            if (bestAskPrice === null || t.bestAsk < bestAskPrice) {
              bestAskPrice = t.bestAsk;
              bestAskExchange = t.exchange;
            }
          }

          const lowest = tickers[0];
          const highest = tickers[tickers.length - 1];
          const crossExchangeSpreadBps =
            lowest && highest && lowest.midPrice > 0
              ? round(
                  ((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000,
                  3,
                )
              : null;

          span.setAttributes({
            'crypto.exchanges.succeeded': tickers.length,
            'crypto.exchanges.failed': errors.length,
            ...(crossExchangeSpreadBps !== null
              ? { 'crypto.spread.cross_exchange_bps': crossExchangeSpreadBps }
              : {}),
            ...(bestBidExchange ? { 'crypto.best_bid.exchange': bestBidExchange } : {}),
            ...(bestAskExchange ? { 'crypto.best_ask.exchange': bestAskExchange } : {}),
          });

          if (crossExchangeSpreadBps !== null) {
            instruments.spreadBps.record(crossExchangeSpreadBps, {
              exchange: 'cross-exchange',
              symbol: base,
            });
          }

          span.setStatus({
            code: tickers.length > 0 ? SpanStatusCode.OK : SpanStatusCode.ERROR,
          });

          return {
            symbol: base,
            tickers,
            errors,
            bestBidExchange,
            bestBidPrice,
            bestAskExchange,
            bestAskPrice,
            crossExchangeSpreadBps,
            fetchedAt: new Date().toISOString(),
          };
        } finally {
          span.end();
        }
      },
    );
  }

  async function getHyperliquidPerps(
    rawCoins: ReadonlyArray<string> = ['BTC', 'ETH', 'SOL', 'HYPE'],
  ): Promise<ReadonlyArray<HyperliquidPerp>> {
    const coins = validateCoins(rawCoins, { allowEmpty: true });

    return tracer.startActiveSpan(
      'crypto.hyperliquid.perps',
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'crypto.exchange': 'hyperliquid',
          'crypto.sdk': '@siebly/hyperliquid-api',
          'crypto.coins.requested': coins.length,
        },
      },
      async (span) => {
        const started = performance.now();
        try {
          const perps = await fetchHyperliquidPerps(coins);
          const durationMs = round(performance.now() - started, 2);

          for (const perp of perps) {
            instruments.fundingAprPercent.record(perp.fundingAprPercent, {
              coin: perp.coin,
            });
            instruments.midPriceUsd.record(perp.markPrice, {
              exchange: 'hyperliquid',
              symbol: perp.coin,
            });
          }

          instruments.requestDurationMs.record(durationMs, {
            exchange: 'hyperliquid',
            operation: 'perps',
            status: 'ok',
          });
          instruments.requestCount.add(1, {
            exchange: 'hyperliquid',
            operation: 'perps',
            status: 'ok',
          });

          span.setAttribute('crypto.perps.returned', perps.length);
          span.setStatus({ code: SpanStatusCode.OK });
          return perps;
        } catch (err) {
          const durationMs = round(performance.now() - started, 2);
          instruments.requestDurationMs.record(durationMs, {
            exchange: 'hyperliquid',
            operation: 'perps',
            status: 'error',
          });
          instruments.requestCount.add(1, {
            exchange: 'hyperliquid',
            operation: 'perps',
            status: 'error',
          });
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: errorMessage(err),
          });
          throw err;
        } finally {
          span.end();
        }
      },
    );
  }

  async function getHyperliquidCandles(
    rawCoin: string,
    rawInterval: CandleInterval = '1h',
    rawLimit = 24,
  ): Promise<ReadonlyArray<Candle>> {
    const base = validateSymbol(rawCoin, 'coin');
    const interval = validateCandleInterval(rawInterval);
    const limit = validateCandleLimit(rawLimit);

    return tracer.startActiveSpan(
      'crypto.hyperliquid.candles',
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'crypto.exchange': 'hyperliquid',
          'crypto.sdk': '@siebly/hyperliquid-api',
          'crypto.symbol': base,
          'crypto.candles.interval': interval,
          'crypto.candles.limit': limit,
        },
      },
      async (span) => {
        const started = performance.now();
        try {
          const candles = await fetchHyperliquidCandles(base, interval, limit);
          const durationMs = round(performance.now() - started, 2);

          instruments.requestDurationMs.record(durationMs, {
            exchange: 'hyperliquid',
            operation: 'candles',
            status: 'ok',
          });
          instruments.requestCount.add(1, {
            exchange: 'hyperliquid',
            operation: 'candles',
            status: 'ok',
          });

          span.setAttribute('crypto.candles.returned', candles.length);
          span.setStatus({ code: SpanStatusCode.OK });
          return candles;
        } catch (err) {
          const durationMs = round(performance.now() - started, 2);
          instruments.requestDurationMs.record(durationMs, {
            exchange: 'hyperliquid',
            operation: 'candles',
            status: 'error',
          });
          instruments.requestCount.add(1, {
            exchange: 'hyperliquid',
            operation: 'candles',
            status: 'error',
          });
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: errorMessage(err),
          });
          throw err;
        } finally {
          span.end();
        }
      },
    );
  }

  async function getHyperliquidAccount(rawAddress: string): Promise<HyperliquidAccount> {
    const address = validateAddress(rawAddress);

    return tracer.startActiveSpan(
      'crypto.hyperliquid.account',
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'crypto.exchange': 'hyperliquid',
          'crypto.sdk': '@siebly/hyperliquid-api',
          'crypto.account.address': address,
        },
      },
      async (span) => {
        const started = performance.now();
        try {
          const account = await fetchHyperliquidAccount(address);
          const durationMs = round(performance.now() - started, 2);

          instruments.requestDurationMs.record(durationMs, {
            exchange: 'hyperliquid',
            operation: 'account',
            status: 'ok',
          });
          instruments.requestCount.add(1, {
            exchange: 'hyperliquid',
            operation: 'account',
            status: 'ok',
          });

          span.setAttributes({
            'crypto.account.value_usd': account.accountValue,
            'crypto.account.positions': account.positions.length,
          });
          span.setStatus({ code: SpanStatusCode.OK });
          return account;
        } catch (err) {
          const durationMs = round(performance.now() - started, 2);
          instruments.requestDurationMs.record(durationMs, {
            exchange: 'hyperliquid',
            operation: 'account',
            status: 'error',
          });
          instruments.requestCount.add(1, {
            exchange: 'hyperliquid',
            operation: 'account',
            status: 'error',
          });
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: errorMessage(err),
          });
          throw err;
        } finally {
          span.end();
        }
      },
    );
  }

  async function streamHyperliquidMids(
    options: StreamHyperliquidMidsOptions = {},
  ): Promise<ReadonlyArray<MidPriceSnapshot>> {
    const coins = validateCoins(options.coins, {
      fallback: ['BTC', 'ETH', 'SOL', 'HYPE'],
    });
    const maxTicks = validateMaxTicks(options.maxTicks);
    const timeoutMs = validateTimeoutMs(options.timeoutMs, 12_000);

    return tracer.startActiveSpan(
      'crypto.hyperliquid.ws.allMids',
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'crypto.exchange': 'hyperliquid',
          'crypto.sdk': '@siebly/hyperliquid-api',
          'crypto.ws.topic': 'allMids',
          'crypto.ws.max_ticks': maxTicks,
        },
      },
      async (span) => {
        const snapshots: MidPriceSnapshot[] = [];
        const ws = new HyperliquidWsClient({ connectionTimeout: 10_000 }, quietLogger);

        return new Promise<ReadonlyArray<MidPriceSnapshot>>((resolve, reject) => {
          let settled = false;

          const finish = (err?: Error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
              ws.removeAllListeners();
              ws.closeAll();
            } catch {
              // ignore close errors during teardown
            }
            span.setAttribute('crypto.ws.ticks_received', snapshots.length);
            if (err) {
              span.recordException(err);
              span.setStatus({
                code: SpanStatusCode.ERROR,
                message: err.message,
              });
              span.end();
              reject(err);
            } else {
              span.setStatus({ code: SpanStatusCode.OK });
              span.end();
              resolve(snapshots);
            }
          };

          const timer = setTimeout(() => {
            if (snapshots.length > 0) {
              finish();
            } else {
              finish(new Error(`Timed out waiting for Hyperliquid allMids after ${timeoutMs}ms`));
            }
          }, timeoutMs);

          ws.on('message', (event: WebsocketMessageEvent) => {
            if (settled || event.channel !== 'allMids') return;

            const filtered: Record<string, number> = {};
            for (const coin of coins) {
              const raw = event.data.mids[coin];
              if (raw !== undefined) {
                const parsed = Number(raw);
                if (Number.isFinite(parsed)) {
                  filtered[coin] = parsed;
                  instruments.midPriceUsd.record(parsed, {
                    exchange: 'hyperliquid-ws',
                    symbol: coin,
                  });
                }
              }
            }

            if (Object.keys(filtered).length === 0) return;

            const tickNumber = snapshots.length + 1;
            const snapshot: MidPriceSnapshot = {
              mids: filtered,
              receivedAt: new Date().toISOString(),
              tickNumber,
            };
            snapshots.push(snapshot);
            instruments.wsMessages.add(1, { topic: 'allMids' });
            span.addEvent('ws.allMids.tick', {
              'crypto.ws.tick': tickNumber,
              'crypto.ws.coins': Object.keys(filtered).length,
            });

            options.onSnapshot?.(snapshot);

            if (snapshots.length >= maxTicks) {
              finish();
            }
          });

          ws.on('exception', (err: unknown) => {
            finish(err instanceof Error ? err : new Error(String(err)));
          });

          void ws.subscribe({ type: 'allMids' }).catch((err: unknown) => {
            finish(err instanceof Error ? err : new Error(String(err)));
          });
        });
      },
    );
  }

  return {
    getOrderBook,
    getCrossExchangeSpread,
    getHyperliquidPerps,
    getHyperliquidCandles,
    getHyperliquidAccount,
    streamHyperliquidMids,
  };
}
