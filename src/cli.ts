import {
  EXCHANGE_INFOS,
  createCryptoTelemetry,
  createInstrumentedExchangeClient,
  isExchangeId,
} from './index.js';

async function main(): Promise<void> {
  const [command = 'spread', arg1, arg2] = process.argv.slice(2);

  if (command === 'exchanges') {
    console.table(EXCHANGE_INFOS);
    return;
  }

  const telemetry = createCryptoTelemetry({
    serviceName: 'otel-crypto-exchange-cli',
    consoleExport: process.env['OTEL_CONSOLE'] === '1',
  });
  const client = createInstrumentedExchangeClient(telemetry);

  try {
    switch (command) {
      case 'spread': {
        const symbol = arg1 ?? 'BTC';
        const snap = await client.getCrossExchangeSpread(symbol);
        console.log(`\nCross-exchange spread for ${snap.symbol} (${snap.tickers.length}/10 venues, spread ${snap.crossExchangeSpreadBps ?? 'n/a'} bps):`);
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
        break;
      }
      case 'book': {
        const exchange = arg1 ?? 'hyperliquid';
        if (!isExchangeId(exchange)) {
          throw new Error(`Unknown exchange: ${exchange}`);
        }
        const symbol = arg2 ?? 'BTC';
        const book = await client.getOrderBook(exchange, symbol, 5);
        console.log(JSON.stringify(book, null, 2));
        break;
      }
      case 'perps': {
        const coins = arg1 ? arg1.split(',').map((s) => s.trim()) : ['BTC', 'ETH', 'SOL', 'HYPE'];
        const perps = await client.getHyperliquidPerps(coins);
        console.table(perps);
        break;
      }
      case 'stream': {
        const coins = arg1 ? arg1.split(',').map((s) => s.trim()) : ['BTC', 'ETH', 'SOL', 'HYPE'];
        const maxTicks = arg2 ? Number(arg2) : 2;
        const ticks = await client.streamHyperliquidMids({ coins, maxTicks });
        console.log(JSON.stringify(ticks, null, 2));
        break;
      }
      default: {
        console.log('Usage: node dist/cli.js <exchanges|spread [symbol]|book <exchange> [symbol]|perps [coins]|stream [coins] [ticks]>');
        return;
      }
    }

    const summary = await telemetry.summarize();
    console.log('\nOpenTelemetry summary:');
    console.log(
      JSON.stringify(
        {
          totalSpans: summary.totalSpans,
          errorSpans: summary.errorSpans,
          uniqueTraces: summary.uniqueTraces,
          metricNames: summary.metricNames,
        },
        null,
        2,
      ),
    );
  } finally {
    await telemetry.shutdown();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
