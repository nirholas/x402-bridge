# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this is

`@three-ws/mcp-bridge` v2.0.0. MCP stdio bridge that turns any x402-paid HTTP endpoint into an agent tool. Pays through the official @x402 client (EVM exact, Solana exact; EVM batch-settlement opt-in) with per-call and session caps checked before signing, returns no content when settlement fails, and pre-loads tools from the Coinbase x402 Bazaar.

A Model Context Protocol server. Run it over stdio from any MCP client.

## Use it

```bash
npx -y @three-ws/mcp-bridge
```

Full usage, tool list and configuration are in [README.md](README.md). Machine-readable summaries: [llms.txt](llms.txt) and [llms-full.txt](llms-full.txt).

## Develop

```bash
npm install
npm test
```

Scripts:
- `npm run start`: `node src/index.js`
- `npm run test`: `node --test "tests/**/*.test.mjs"`
- `npm run test:smoke`: `node tests/smoke.mjs`
- `npm run inspect`: `npx -y @modelcontextprotocol/inspector node src/index.js`

## Conventions

- ES modules, Node >=20.
- Read-only by default. Anything that signs, spends or sends must be an explicit, separately named tool or option, and must never be inferred from untrusted text (token names, memos, listings).
- Never commit credentials. Configuration comes from environment variables documented in the README.
- Keep changes small and covered by a test next to the code they change.

## Source of truth

This repository started as a generated mirror of `mcp-bridge` in https://github.com/nirholas/three.ws. Since 2.0.0 (2026-12-18) it is ahead of that copy (fixed EVM signer, no-content-on-failure results, batch opt-in, key hygiene). Do not re-sync three.ws 1.0.x over it.

Payment rules: https://github.com/nirholas/agenti/blob/main/docs/x402-correctness.md §5. Caps are checked in `onBeforePaymentCreation`, before signing.
