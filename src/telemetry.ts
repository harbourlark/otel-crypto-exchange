import {
  type Counter,
  type Gauge,
  type Histogram,
  type Meter,
  type Tracer,
} from '@opentelemetry/api';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  AggregationTemporality,
  ConsoleMetricExporter,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import {
  BatchSpanProcessor,
  ConsoleSpanExporter,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import type { SpanSummary, TelemetrySummary } from './types.js';

export interface TelemetryOptions {
  readonly serviceName?: string;
  readonly serviceVersion?: string;
  readonly consoleExport?: boolean;
  readonly otlpEndpoint?: string;
  readonly metricExportIntervalMs?: number;
}

export interface CryptoMetricInstruments {
  readonly requestDurationMs: Histogram;
  readonly requestCount: Counter;
  readonly midPriceUsd: Gauge;
  readonly spreadBps: Gauge;
  readonly fundingAprPercent: Gauge;
  readonly wsMessages: Counter;
}

export interface CryptoTelemetry {
  readonly tracer: Tracer;
  readonly meter: Meter;
  readonly instruments: CryptoMetricInstruments;
  readonly tracerProvider: NodeTracerProvider;
  readonly meterProvider: MeterProvider;
  getRecordedSpans(): ReadonlyArray<ReadableSpan>;
  collectMetrics(): Promise<ReadonlyArray<ResourceMetrics>>;
  summarize(): Promise<TelemetrySummary>;
  resetMemory(): void;
  shutdown(): Promise<void>;
}

function hrTimeToMs(hrTime: readonly [number, number]): number {
  return Number((hrTime[0] * 1_000 + hrTime[1] / 1_000_000).toFixed(2));
}

export function createCryptoTelemetry(options: TelemetryOptions = {}): CryptoTelemetry {
  const serviceName = options.serviceName ?? 'otel-crypto-exchange';
  const serviceVersion = options.serviceVersion ?? '0.2.0';
  const otlpEndpoint = options.otlpEndpoint ?? process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
  const metricExportIntervalMs = options.metricExportIntervalMs ?? 60_000;

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_VERSION]: serviceVersion,
  });

  const memorySpanExporter = new InMemorySpanExporter();
  const spanProcessors: SpanProcessor[] = [
    new SimpleSpanProcessor(memorySpanExporter),
  ];

  if (options.consoleExport) {
    spanProcessors.push(new SimpleSpanProcessor(new ConsoleSpanExporter()));
  }

  if (otlpEndpoint) {
    const base = otlpEndpoint.replace(/\/$/, '');
    spanProcessors.push(
      new BatchSpanProcessor(
        new OTLPTraceExporter({ url: `${base}/v1/traces` }),
      ),
    );
  }

  const tracerProvider = new NodeTracerProvider({
    resource,
    spanProcessors,
  });
  tracerProvider.register();

  const memoryMetricExporter = new InMemoryMetricExporter(
    AggregationTemporality.CUMULATIVE,
  );
  const memoryMetricReader = new PeriodicExportingMetricReader({
    exporter: memoryMetricExporter,
    exportIntervalMillis: metricExportIntervalMs,
  });

  const readers: PeriodicExportingMetricReader[] = [memoryMetricReader];

  if (options.consoleExport) {
    readers.push(
      new PeriodicExportingMetricReader({
        exporter: new ConsoleMetricExporter(),
        exportIntervalMillis: metricExportIntervalMs,
      }),
    );
  }

  if (otlpEndpoint) {
    const base = otlpEndpoint.replace(/\/$/, '');
    readers.push(
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${base}/v1/metrics` }),
        exportIntervalMillis: Math.min(metricExportIntervalMs, 15_000),
      }),
    );
  }

  const meterProvider = new MeterProvider({
    resource,
    readers,
  });

  const tracer = tracerProvider.getTracer(serviceName, serviceVersion);
  const meter = meterProvider.getMeter(serviceName, serviceVersion);

  const instruments: CryptoMetricInstruments = {
    requestDurationMs: meter.createHistogram('crypto.exchange.request.duration', {
      description: 'Latency of crypto exchange SDK requests in milliseconds',
      unit: 'ms',
    }),
    requestCount: meter.createCounter('crypto.exchange.requests', {
      description: 'Total count of crypto exchange SDK requests by venue and status',
      unit: '{request}',
    }),
    midPriceUsd: meter.createGauge('crypto.market.mid_price', {
      description: 'Latest observed market mid price in USD/USDT',
      unit: 'USD',
    }),
    spreadBps: meter.createGauge('crypto.market.spread_bps', {
      description: 'Latest observed top-of-book or cross-exchange spread in basis points',
      unit: 'bps',
    }),
    fundingAprPercent: meter.createGauge('crypto.hyperliquid.funding_apr_pct', {
      description: 'Annualised Hyperliquid perpetual funding rate in percent',
      unit: '%',
    }),
    wsMessages: meter.createCounter('crypto.hyperliquid.ws.messages', {
      description: 'Count of live Hyperliquid WebSocket messages received',
      unit: '{message}',
    }),
  };

  async function collectMetrics(): Promise<ReadonlyArray<ResourceMetrics>> {
    await meterProvider.forceFlush();
    return memoryMetricExporter.getMetrics();
  }

  async function summarize(): Promise<TelemetrySummary> {
    const spans = memorySpanExporter.getFinishedSpans();
    const metrics = await collectMetrics();
    const metricNames = new Set<string>();

    for (const rm of metrics) {
      for (const sm of rm.scopeMetrics) {
        for (const m of sm.metrics) {
          metricNames.add(m.descriptor.name);
        }
      }
    }

    const traceIds = new Set<string>();
    let errorSpans = 0;

    const spanSummaries: SpanSummary[] = spans.map((span) => {
      const traceId = span.spanContext().traceId;
      traceIds.add(traceId);
      if (span.status.code === 2) {
        errorSpans += 1;
      }
      const exchangeAttr = span.attributes['crypto.exchange'];
      return {
        name: span.name,
        traceId,
        spanId: span.spanContext().spanId,
        parentSpanId: span.parentSpanContext?.spanId ?? null,
        statusCode: span.status.code,
        durationMs: hrTimeToMs(span.duration),
        exchange: typeof exchangeAttr === 'string' ? exchangeAttr : null,
        eventCount: span.events.length,
      };
    });

    return {
      totalSpans: spans.length,
      errorSpans,
      uniqueTraces: traceIds.size,
      metricNames: [...metricNames].sort(),
      spans: spanSummaries,
    };
  }

  return {
    tracer,
    meter,
    instruments,
    tracerProvider,
    meterProvider,
    getRecordedSpans: () => memorySpanExporter.getFinishedSpans(),
    collectMetrics,
    summarize,
    resetMemory: () => {
      memorySpanExporter.reset();
      memoryMetricExporter.reset();
    },
    shutdown: async () => {
      await Promise.all([
        tracerProvider.shutdown(),
        meterProvider.shutdown(),
      ]);
    },
  };
}
