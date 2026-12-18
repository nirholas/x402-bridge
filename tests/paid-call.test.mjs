// End-to-end paid tool calls: the bridge's real buyer (buildBuyerAxios, the
// official @x402 client with the spending-cap hook) pays an x402 v2 seller
// (@three-ws/x402-server, vendored) whose facilitator is the official
// @x402/evm one over a simulated Base-mainnet USDC ledger. Real signatures, no
// network, no funds. The SSRF guard is swapped for a pass-through only because
// the seller listens on 127.0.0.1; tests/url-guard.test.mjs covers the guard.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const KEY = generatePrivateKey();
const BUYER = privateKeyToAccount(KEY);
process.env.MCP_BRIDGE_EVM_PRIVATE_KEY = KEY;
process.env.MCP_BRIDGE_MAX_PRICE_PER_CALL_ATOMIC = '50000'; // $0.05
process.env.MCP_BRIDGE_MAX_TOTAL_ATOMIC = '100000'; // $0.10
process.env.X402_MCP_BRIDGE_CHANNELS_DIR = mkdtempSync(join(tmpdir(), 'bridge-ch-'));
delete process.env.MCP_BRIDGE_ENABLE_BATCH;
delete process.env.MCP_BRIDGE_ALLOWED_PAYTO;

const { buildBuyerAxios } = await import('../src/x402-axios-client.js');
const { callPaidEndpoint } = await import('../src/tools.js');
const { decodeSvmSecretKey } = await import('../src/signers.js');
const { createX402Server } = await import('./vendor/x402-server/index.js');
const { createSimFacilitator } = await import('./helpers/sim-facilitator.mjs');

const PAY_TO = privateKeyToAccount(generatePrivateKey()).address;
const settleHook = { fn: null };
const sim = createSimFacilitator({ hooks: { settle: (p, r, real) => (settleHook.fn ? settleHook.fn(p, r, real) : real()) } });
sim.usdc.mint(BUYER.address, 10_000_000n);
const seller = createX402Server({ facilitatorClient: sim.client });
let runs = 0;
const routes = {
	'/cheap': seller.paid({ price: '10000', payTo: { base: PAY_TO } }, async (req, res) => {
		runs++;
		res.setHeader('content-type', 'application/json');
		res.end(JSON.stringify({ secret: 'paid content', sawPaymentHeaderFromModel: req.headers['x-model-injected'] ?? null }));
	}),
	'/pricey': seller.paid({ price: '60000', payTo: { base: PAY_TO } }, async (_q, res) => { runs++; res.end('{"secret":"paid content"}'); }),
	'/forty': seller.paid({ price: '40000', payTo: { base: PAY_TO } }, async (_q, res) => { runs++; res.end('{"secret":"paid content"}'); }),
};
const server = http.createServer((req, res) => (routes[new URL(req.url, 'http://x').pathname] ?? ((_q, r) => { r.statusCode = 404; r.end(); }))(req, res));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const deps = { ...(await buildBuyerAxios()), guard: async (u) => u };
const call = (path, extra = {}) => callPaidEndpoint(deps, { url: `${BASE}${path}`, ...extra });

test.after(() => server.close());

test('paid call: content plus the settlement in _meta["x402/payment-response"]', async () => {
	const r = await call('/cheap');
	assert.equal(r.isError, undefined);
	assert.equal(r.structuredContent.status, 200);
	assert.equal(r.structuredContent.data.secret, 'paid content');
	const settle = r._meta['x402/payment-response'];
	assert.equal(settle.success, true);
	assert.match(settle.transaction, /^0x[0-9a-f]{64}$/);
	assert.equal(settle.payer, BUYER.address);
	assert.equal(sim.usdc.balanceOf(PAY_TO), 10_000n);
	assert.ok(!JSON.stringify(r).includes(KEY.slice(2)), 'the key never appears in a tool result');
});

test('per-call cap: a $0.06 endpoint is refused before signing; nothing settles', async () => {
	const settledBefore = sim.calls.settle;
	const r = await call('/pricey');
	assert.equal(r.isError, true);
	assert.match(r.content[0].text, /per-call cap|exceeds|spend/i);
	assert.doesNotMatch(r.content[0].text, /"secret"/);
	assert.equal(sim.calls.settle, settledBefore);
});

test('settle failure: isError and no paid content (handler output withheld by the seller)', async () => {
	settleHook.fn = async () => ({ success: false, errorReason: 'insufficient_funds', transaction: '', network: 'eip155:8453' });
	try {
		const r = await call('/cheap');
		assert.equal(r.isError, true);
		assert.doesNotMatch(JSON.stringify(r), /"secret"/);
		assert.equal(r._meta['x402/payment-response'].errorReason, 'insufficient_funds');
	} finally {
		settleHook.fn = null;
	}
});

test('settlement pending: isError naming the tx and telling the agent not to retry', async () => {
	const tx = `0x${'ef'.repeat(32)}`;
	settleHook.fn = async () => ({ success: false, errorReason: 'settlement_pending', transaction: tx, network: 'eip155:8453' });
	try {
		const r = await call('/cheap');
		assert.equal(r.isError, true);
		assert.match(r.content[0].text, new RegExp(tx));
		assert.match(r.content[0].text, /Do NOT retry/);
		assert.doesNotMatch(JSON.stringify(r), /"secret"/);
	} finally {
		settleHook.fn = null;
	}
});

test('session ceiling: once $0.10 is committed, further payments are refused before signing', async () => {
	// So far: $0.01 settled + $0.01 (settle failed) + $0.01 (pending) are reserved = $0.03.
	const a = await call('/forty'); // → $0.07
	assert.equal(a.isError, undefined);
	const b = await call('/forty'); // would be $0.11
	assert.equal(b.isError, true);
	assert.match(b.content[0].text, /session spend cap/);
	const settled = sim.calls.settle;
	const c = await call('/cheap'); // $0.08 fits
	assert.equal(c.isError, undefined);
	assert.equal(sim.calls.settle, settled + 1);
});

test('model-supplied payment headers are stripped', async () => {
	const { sanitizeHeaders } = await import('../src/tools.js');
	assert.deepEqual(sanitizeHeaders({ 'PAYMENT-SIGNATURE': 'x', 'X-Payment': 'y', Host: 'evil', 'x-model-injected': 'ok' }), { 'x-model-injected': 'ok' });
});

test('key hygiene: malformed SVM keys never echo key material in errors', () => {
	const secretish = '[12,34,56,"SECRETFRAGMENT"';
	assert.throws(() => decodeSvmSecretKey(secretish), (e) => !e.message.includes('SECRETFRAGMENT') && /not valid JSON/.test(e.message));
	assert.throws(() => decodeSvmSecretKey('0OIl-not-base58-SECRET'), (e) => !e.message.includes('SECRET'));
});

test('batch-settlement is not registered unless MCP_BRIDGE_ENABLE_BATCH=1', () => {
	assert.equal(deps.client.hasRegisteredScheme?.('eip155:8453', 'batch-settlement') ?? false, false);
});

test('batch deposits are clipped to the remaining session ceiling and counted against it', async () => {
	const { buildDepositStrategy } = await import('../src/x402-axios-client.js');
	const strategy = buildDepositStrategy();
	// $0.08 of $0.10 is committed by the tests above: $0.02 remains.
	assert.equal(strategy({ depositAmount: '5000000', requestAmount: '10000', minimumDepositAmount: '0' }), '20000');
	assert.equal(strategy({ depositAmount: '5000000', requestAmount: '10000', minimumDepositAmount: '0' }), false, 'nothing left for another deposit');
	const r = await call('/cheap');
	assert.equal(r.isError, true, 'the deposit used the rest of the ceiling');
});
