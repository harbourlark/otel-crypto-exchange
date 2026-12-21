# Security Policy

## Scope

`otel-crypto-exchange` is a read-only public market-data and observability package. It works with zero API keys by default and only accesses public exchange order books, perpetuals funding, candles, read-only Hyperliquid vault/account endpoints, and public WebSocket streams.

## API Key Best Practices (When Extending for Authenticated Flows)

If you extend this project with authenticated Siebly SDK calls or private exchange accounts:

- **Use strict IP whitelists** on every exchange API key so compromised credentials cannot be used from unauthorised hosts.
- **Grant only the minimum permissions needed** for the required capabilities (for example, read-only permissions for balance monitoring; never enable withdrawal permissions).
- **For Hyperliquid**, prefer a dedicated Hyperliquid API wallet (agent wallet) rather than your main wallet private key, and keep signing keys out of source control, telemetry attributes, and logs.
- **Never attach API keys, secrets, or signatures to OpenTelemetry span attributes or metric labels.**

## Reporting a Vulnerability

Please open a private security advisory or report via GitHub at https://github.com/harbourlark/otel-crypto-exchange/security or open an issue for non-sensitive bugs.
