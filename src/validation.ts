import type { CandleInterval } from '@siebly/hyperliquid-api';
import {
  ALL_EXCHANGES,
  VALID_CANDLE_INTERVALS,
  type ExchangeId,
} from './types.js';

const EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);
const INTERVAL_SET = new Set<string>(VALID_CANDLE_INTERVALS);
const SYMBOL_RE = /^[A-Z0-9]{1,20}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR' as const;
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export function normalizeBase(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '');
}

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return INTERVAL_SET.has(value);
}

export function validateSymbol(symbol: string, field = 'symbol'): string {
  if (typeof symbol !== 'string') {
    throw new ValidationError(field, `${field} must be a string`);
  }
  const normalized = normalizeBase(symbol);
  if (!SYMBOL_RE.test(normalized)) {
    throw new ValidationError(
      field,
      `Invalid ${field} "${symbol}": expected 1-20 alphanumeric base asset characters (e.g. BTC, ETH, SOL, HYPE)`,
    );
  }
  return normalized;
}

export function validateExchangeId(
  exchange: string,
  field = 'exchange',
): ExchangeId {
  if (typeof exchange !== 'string') {
    throw new ValidationError(field, `${field} must be a string`);
  }
  const normalized = exchange.trim().toLowerCase();
  if (!isExchangeId(normalized)) {
    throw new ValidationError(
      field,
      `Unknown exchange "${exchange}". Valid exchanges: ${ALL_EXCHANGES.join(', ')}`,
    );
  }
  return normalized;
}

export function validateExchangeList(
  exchanges?: ReadonlyArray<string>,
  field = 'exchanges',
): ExchangeId[] {
  if (exchanges === undefined) {
    return [...ALL_EXCHANGES];
  }
  if (!Array.isArray(exchanges) || exchanges.length === 0) {
    throw new ValidationError(
      field,
      `${field} must be a non-empty array of valid exchange IDs`,
    );
  }
  const seen = new Set<ExchangeId>();
  const result: ExchangeId[] = [];
  for (const raw of exchanges) {
    const id = validateExchangeId(raw, field);
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function validateCoins(
  coins?: ReadonlyArray<string>,
  options: {
    readonly allowEmpty?: boolean;
    readonly fallback?: ReadonlyArray<string>;
    readonly field?: string;
  } = {},
): string[] {
  const field = options.field ?? 'coins';
  const list = coins ?? options.fallback;
  if (list === undefined) {
    return [];
  }
  if (!Array.isArray(list)) {
    throw new ValidationError(field, `${field} must be an array of coin symbols`);
  }
  if (list.length === 0) {
    if (options.allowEmpty) {
      return [];
    }
    throw new ValidationError(field, `${field} must contain at least one coin symbol`);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of list) {
    const coin = validateSymbol(raw, field);
    if (!seen.has(coin)) {
      seen.add(coin);
      result.push(coin);
    }
  }
  return result;
}

export function validateIntegerRange(
  value: number | undefined,
  field: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(
      field,
      `${field} must be an integer between ${min} and ${max} (got ${String(value)})`,
    );
  }
  return value;
}

export function validateDepth(depth?: number): number {
  return validateIntegerRange(depth, 'depth', 1, 50, 10);
}

export function validateCandleInterval(interval?: string): CandleInterval {
  if (interval === undefined) {
    return '1h';
  }
  if (typeof interval !== 'string' || !isCandleInterval(interval)) {
    throw new ValidationError(
      'interval',
      `Invalid candle interval "${String(interval)}". Valid intervals: ${VALID_CANDLE_INTERVALS.join(', ')}`,
    );
  }
  return interval;
}

export function validateCandleLimit(limit?: number): number {
  return validateIntegerRange(limit, 'limit', 1, 500, 24);
}

export function validateAddress(address: string, field = 'address'): string {
  if (typeof address !== 'string' || !EVM_ADDRESS_RE.test(address.trim())) {
    throw new ValidationError(
      field,
      `Invalid Hyperliquid EVM address "${String(address)}": expected 0x followed by 40 hex characters`,
    );
  }
  return address.trim();
}

export function validateTimeoutMs(
  timeoutMs: number | undefined,
  fallback = 15_000,
): number {
  return validateIntegerRange(timeoutMs, 'timeoutMs', 500, 120_000, fallback);
}

export function validateMaxTicks(maxTicks?: number): number {
  return validateIntegerRange(maxTicks, 'maxTicks', 1, 100, 2);
}
