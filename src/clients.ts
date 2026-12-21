import { RestClient as HyperliquidClient } from '@siebly/hyperliquid-api';
import { MainClient as BinanceClient } from 'binance';
import { RestClientV5 as BybitClient } from 'bybit-api';
import { RestClient as OkxClient } from 'okx-api';
import { RestClientV2 as BitgetClient } from 'bitget-api';
import { SpotClient as KucoinSpotClient } from 'kucoin-api';
import { RestClient as GateClient } from 'gateio-api';
import { CBAdvancedTradeClient } from 'coinbase-api';
import { SpotClient as KrakenSpotClient } from '@siebly/kraken-api';
import { SpotClient as HtxSpotClient } from '@siebly/htx-api';
import type { ExchangeId } from './types.js';

export interface PublicExchangeClientMap {
  hyperliquid: HyperliquidClient;
  binance: BinanceClient;
  bybit: BybitClient;
  okx: OkxClient;
  bitget: BitgetClient;
  kucoin: KucoinSpotClient;
  gateio: GateClient;
  coinbase: CBAdvancedTradeClient;
  kraken: KrakenSpotClient;
  htx: HtxSpotClient;
}

const clientCache = new Map<ExchangeId, PublicExchangeClientMap[ExchangeId]>();

function createPublicClient<E extends ExchangeId>(
  exchange: E,
): PublicExchangeClientMap[E] {
  switch (exchange) {
    case 'hyperliquid':
      return new HyperliquidClient() as PublicExchangeClientMap[E];
    case 'binance':
      return new BinanceClient() as PublicExchangeClientMap[E];
    case 'bybit':
      return new BybitClient() as PublicExchangeClientMap[E];
    case 'okx':
      return new OkxClient() as PublicExchangeClientMap[E];
    case 'bitget':
      return new BitgetClient() as PublicExchangeClientMap[E];
    case 'kucoin':
      return new KucoinSpotClient() as PublicExchangeClientMap[E];
    case 'gateio':
      return new GateClient() as PublicExchangeClientMap[E];
    case 'coinbase':
      return new CBAdvancedTradeClient() as PublicExchangeClientMap[E];
    case 'kraken':
      return new KrakenSpotClient() as PublicExchangeClientMap[E];
    case 'htx':
      return new HtxSpotClient() as PublicExchangeClientMap[E];
  }
}

/**
 * Lazily instantiates and caches a public read-only Siebly SDK REST client
 * for the requested exchange.
 */
export function getPublicClient<E extends ExchangeId>(
  exchange: E,
): PublicExchangeClientMap[E] {
  const existing = clientCache.get(exchange);
  if (existing) {
    return existing as PublicExchangeClientMap[E];
  }
  const created = createPublicClient(exchange);
  clientCache.set(exchange, created);
  return created;
}

/**
 * Convenience accessor for the cached public Hyperliquid REST client.
 */
export function getHyperliquidClient(): HyperliquidClient {
  return getPublicClient('hyperliquid');
}

/**
 * Clears all cached public Siebly SDK REST clients.
 */
export function clearClientCache(): void {
  clientCache.clear();
}

/**
 * Returns the number of currently cached public Siebly SDK REST clients.
 */
export function publicClientCacheSize(): number {
  return clientCache.size;
}
