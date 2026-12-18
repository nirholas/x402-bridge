# Going live on mainnet

The bridge is a local MCP server (stdio) that pays on the user's behalf. Going
live means running it in an MCP host with a funded wallet. Not done yet: the
first real paid call waits for the owner's OK and should be recorded below.

## Needs

| Item | Value |
|---|---|
| `MCP_BRIDGE_EVM_PRIVATE_KEY` | A fresh key used only for the bridge, about $1 of USDC on Base. No ETH: sellers' facilitators pay gas. |
| `MCP_BRIDGE_SVM_PRIVATE_KEY` (optional) | A fresh Solana keypair with about $1 of USDC. No SOL needed for `exact` (the facilitator is fee payer). |
| `MCP_BRIDGE_MAX_PRICE_PER_CALL_ATOMIC` | e.g. `10000` ($0.01) |
| `MCP_BRIDGE_MAX_TOTAL_ATOMIC` | e.g. `200000` ($0.20) per process |
| `MCP_BRIDGE_ALLOWED_HOSTS` / `MCP_BRIDGE_ALLOWED_PAYTO` | Recommended for an unattended agent. |
| `MCP_BRIDGE_ENABLE_BATCH` | Leave unset unless a batch-settlement seller is the target. |
| Hosting | None: it runs inside Claude Code / Claude Desktop / Cursor via `npx`. Publishing 2.0.0 to npm and the MCP Registry needs the owner. |

## First real paid call (after the owner's OK)

```bash
claude mcp add x402-bridge -e MCP_BRIDGE_EVM_PRIVATE_KEY=0x… -e MCP_BRIDGE_MAX_PRICE_PER_CALL_ATOMIC=10000 \
  -e MCP_BRIDGE_MAX_TOTAL_ATOMIC=200000 -e MCP_BRIDGE_DISCOVER_LIMIT=0 -- node /path/to/x402-bridge/src/index.js
```

Then ask: "call_paid_endpoint https://three.ws/api/x402/market-global". Expect a
result whose `_meta["x402/payment-response"]` has `success: true` and a
transaction on basescan for $0.001.

## Record

| Date | Endpoint | Tx | Notes |
|---|---|---|---|
| | | | |
