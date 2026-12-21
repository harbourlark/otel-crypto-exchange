#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  EXCHANGE_INFOS,
  ValidationError,
  createCryptoTelemetry,
  createInstrumentedExchangeClient,
  validateCandleInterval,
  validateCandleLimit,
  validateDepth,
  validateExchangeId,
  validateExchangeList,
  validateMaxTicks,
  validateTimeoutMs,
  type ExchangeId,
} from './index.js';

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

interface ParsedArgs {
  readonly help: boolean;
  readonly version: boolean;
  readonly json: boolean;
  readonly consoleExport: boolean;
  readonly otlpEndpoint?: string;
  readonly exchanges?: ExchangeId[];
  readonly depth?: number;
  readonly interval?: string;
  readonly limit?: number;
  readonly ticks?: number;
  readonly timeoutMs?: number;
  readonly positionals: string[];
}

function readPackageVersion(): string {
  try {
    const pkgUrl = new URL('../package.json', import.meta.url);
    const pkg = JSON.parse(readFileSync(pkgUrl, 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printHelp(): void {
  console.log(`otel-crypto-exchange v${readPackageVersion()}
OpenTelemetry v2 tracing and metrics for Hyperliquid WebSockets and 10 crypto exchanges.

Usage:
  otel-crypto-exchange <command> [args] [flags]

Commands:
  exchanges                     List all 10 supported exchanges and Siebly SDK packages
  spread [symbol]               Trace concurrent cross-exchange spread fan-out (default: BTC)
  book <exchange> [symbol]      Trace a single exchange order book snapshot (default: BTC)
  perps [coins]                 Trace Hyperliquid perpetuals funding & OI (default: BTC,ETH,SOL,HYPE)
  candles <coin>                Trace Hyperliquid OHLCV candles (default: 1h, 24 bars)
  account <address>             Trace a read-only Hyperliquid perp account summary (0x...)
  stream [coins]                Trace live Hyperliquid allMids WebSocket ticks

Flags:
  --exchanges <list>            Comma-separated exchange IDs for spread (e.g. hyperliquid,binance,okx)
  --depth <n>                   Order book depth levels, 1-50 (default: 5)
  --interval <iv>               Candle interval (1m, 5m, 15m, 1h, 4h, 1d, etc.)
  --limit <n>                   Candle count, 1-500 (default: 24)
  --ticks <n>                   WebSocket tick count for stream, 1-100 (default: 2)
  --timeout <ms>                Per-venue or stream timeout in ms, 500-120000
  --otlp <url>                  OTLP/HTTP collector base URL (e.g. http://localhost:4318)
  --console                     Also export spans and metrics to stdout
  --json                        Print machine-readable JSON output
  -v, --version                 Show package version
  -h, --help                    Show this help message
`);
}

function parseIntFlag(raw: string, flagName: string): number {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new CliUsageError(`Flag ${flagName} requires an integer value (got "${raw}")`);
  }
  return Number.parseInt(raw, 10);
}

export function parseCliArgs(argv: ReadonlyArray<string>): ParsedArgs {
  let help = false;
  let version = false;
  let json = false;
  let consoleExport = process.env['OTEL_CONSOLE'] === '1';
  let otlpEndpoint: string | undefined;
  let exchanges: ExchangeId[] | undefined;
  let depth: number | undefined;
  let interval: string | undefined;
  let limit: number | undefined;
  let ticks: number | undefined;
  let timeoutMs: number | undefined;
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;

    if (token === '-h' || token === '--help') {
      help = true;
      continue;
    }
    if (token === '-v' || token === '--version') {
      version = true;
      continue;
    }
    if (token === '--json') {
      json = true;
      continue;
    }
    if (token === '--console') {
      consoleExport = true;
      continue;
    }

    if (token.startsWith('-')) {
      const eqIdx = token.indexOf('=');
      const flag = eqIdx === -1 ? token : token.slice(0, eqIdx);
      const inlineValue = eqIdx === -1 ? undefined : token.slice(eqIdx + 1);

      const takeValue = (): string => {
        if (inlineValue !== undefined) {
          if (inlineValue.length === 0) {
            throw new CliUsageError(`Flag ${flag} requires a value`);
          }
          return inlineValue;
        }
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new CliUsageError(`Flag ${flag} requires a value`);
        }
        i += 1;
        return next;
      };

      switch (flag) {
        case '--exchanges': {
          const raw = takeValue();
          const parts = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
          exchanges = validateExchangeList(parts);
          break;
        }
        case '--depth': {
          depth = validateDepth(parseIntFlag(takeValue(), '--depth'));
          break;
        }
        case '--interval': {
          interval = validateCandleInterval(takeValue());
          break;
        }
        case '--limit': {
          limit = validateCandleLimit(parseIntFlag(takeValue(), '--limit'));
          break;
        }
        case '--ticks': {
          ticks = validateMaxTicks(parseIntFlag(takeValue(), '--ticks'));
          break;
        }
        case '--timeout': {
          timeoutMs = validateTimeoutMs(parseIntFlag(takeValue(), '--timeout'));
          break;
        }
        case '--otlp': {
          otlpEndpoint = takeValue();
          break;
        }
        default:
          throw new CliUsageError(`Unknown flag: ${flag}`);
      }
      continue;
    }

    positionals.push(token);
  }

  return {
    help,
    version,
    json,
    consoleExport,
    otlpEndpoint,
    exchanges,
    depth,
    interval,
    limit,
    ticks,
    timeoutMs,
    positionals,
  };
}

export async function runCli(argv: ReadonlyArray<string>): Promise<void> {
  const parsed = parseCliArgs(argv);

  if (parsed.help) {
    printHelp();
    return;
  }
  if (parsed.version) {
    console.log(readPackageVersion());
    return;
  }

  const [command = 'spread', arg1, arg2] = parsed.positionals;

  if (command === 'exchanges') {
    if (parsed.json) {
      console.log(JSON.stringify(EXCHANGE_INFOS, null, 2));
    } else {
      console.table(EXCHANGE_INFOS);
    }
    return;
  }

  const validCommands = new Set(['spread', 'book', 'perps', 'candles', 'account', 'stream']);
  if (!validCommands.has(command)) {
    throw new CliUsageError(
      `Unknown command "${command}". Run with --help to see available commands.`,
    );
  }

  const telemetry = createCryptoTelemetry({
    serviceName: 'otel-crypto-exchange-cli',
    consoleExport: parsed.consoleExport,
    otlpEndpoint: parsed.otlpEndpoint,
  });
  const client = createInstrumentedExchangeClient(telemetry);

  try {
    let result: unknown;

    switch (command) {
      case 'spread': {
        const symbol = arg1 ?? 'BTC';
        const snap = await client.getCrossExchangeSpread(symbol, {
          exchanges: parsed.exchanges,
          timeoutMs: parsed.timeoutMs,
        });
        result = snap;
        if (!parsed.json) {
          console.log(
            `\nCross-exchange spread for ${snap.symbol} (${snap.tickers.length}/${parsed.exchanges?.length ?? 10} venues, spread ${snap.crossExchangeSpreadBps ?? 'n/a'} bps):`,
          );
          console.table(
            snap.tickers.map((t) => ({
              exchange: t.exchange,
              market: t.market,
              bid: t.bestBid,
              ask: t.bestAsk,
              mid: t.midPrice,
              spreadBps: t.spreadBps,
              latencyMs: t.latencyMs,
            })),
          );
        }
        break;
      }

      case 'book': {
        const exchange = validateExchangeId(arg1 ?? 'hyperliquid');
        const symbol = arg2 ?? 'BTC';
        const book = await client.getOrderBook(exchange, symbol, parsed.depth ?? 5);
        result = book;
        if (!parsed.json) {
          console.log(JSON.stringify(book, null, 2));
        }
        break;
      }

      case 'perps': {
        const coins = arg1
          ? arg1.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
          : ['BTC', 'ETH', 'SOL', 'HYPE'];
        const perps = await client.getHyperliquidPerps(coins);
        result = perps;
        if (!parsed.json) {
          console.table(perps);
        }
        break;
      }

      case 'candles': {
        const coin = arg1 ?? 'BTC';
        const interval = validateCandleInterval(parsed.interval ?? arg2 ?? '1h');
        const candles = await client.getHyperliquidCandles(coin, interval, parsed.limit ?? 24);
        result = candles;
        if (!parsed.json) {
          console.table(candles);
        }
        break;
      }

      case 'account': {
        if (!arg1) {
          throw new CliUsageError('account command requires a 0x... Hyperliquid EVM address');
        }
        const account = await client.getHyperliquidAccount(arg1);
        result = account;
        if (!parsed.json) {
          console.log(JSON.stringify(account, null, 2));
        }
        break;
      }

      case 'stream': {
        const coins = arg1
          ? arg1.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
          : ['BTC', 'ETH', 'SOL', 'HYPE'];
        const maxTicks = parsed.ticks ?? (arg2 ? parseIntFlag(arg2, 'ticks') : 2);
        const ticks = await client.streamHyperliquidMids({
          coins,
          maxTicks,
          timeoutMs: parsed.timeoutMs,
        });
        result = ticks;
        if (!parsed.json) {
          console.log(JSON.stringify(ticks, null, 2));
        }
        break;
      }
    }

    const summary = await telemetry.summarize();
    const otelSummary = {
      totalSpans: summary.totalSpans,
      errorSpans: summary.errorSpans,
      uniqueTraces: summary.uniqueTraces,
      metricNames: summary.metricNames,
    };

    if (parsed.json) {
      console.log(JSON.stringify({ result, telemetry: otelSummary }, null, 2));
    } else {
      console.log('\nOpenTelemetry summary:');
      console.log(JSON.stringify(otelSummary, null, 2));
    }
  } finally {
    await telemetry.shutdown();
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2)).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = err instanceof CliUsageError || err instanceof ValidationError ? 2 : 1;
  });
}
