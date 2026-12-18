// The paid-call path shared by call_paid_endpoint and every Bazaar tool.
//
// Result rules (x402 transports-v2/mcp.md, applied to a bridge that pays on the
// agent's behalf):
//   - success: the endpoint's response, with the seller's SettlementResponse in
//     `_meta["x402/payment-response"]` (and in `paymentReceipt` for older hosts);
//   - any failure after a payment was signed (seller still answers 402, settle
//     failed, settlement pending): `isError: true` and NO paid content. A pending
//     settlement names the transaction and tells the agent not to retry, because
//     a retry signs a new payment.

import { asErrorContent } from './content.js';
import { assertPayableUrl } from './url-guard.js';
import { extractReceipt } from './x402-axios-client.js';

// Headers the model may not set: payment headers belong to the x402 client.
const FORBIDDEN_HEADERS = new Set(['payment-signature', 'x-payment', 'host', 'content-length']);

export function sanitizeHeaders(headers) {
	if (!headers || typeof headers !== 'object') return undefined;
	const out = {};
	for (const [k, v] of Object.entries(headers)) {
		if (FORBIDDEN_HEADERS.has(String(k).toLowerCase())) continue;
		out[k] = String(v);
	}
	return out;
}

function decodeBase64Json(raw) {
	if (!raw || typeof raw !== 'string') return undefined;
	try {
		return JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
	} catch {
		return undefined;
	}
}

function settlementFrom(httpClient, headers) {
	if (!headers) return undefined;
	return extractReceipt(httpClient, { headers })
		?? decodeBase64Json(headers['payment-response'])
		?? decodeBase64Json(headers['x-payment-response']);
}

/**
 * Call a (possibly) x402-paid URL through the paying axios instance and turn the
 * outcome into an MCP tool result.
 * @param {{ api: import('axios').AxiosInstance, httpClient: any, guard?: (url: string) => Promise<string> }} deps
 * @param {{ url: string, method?: string, body?: unknown, params?: Record<string, unknown>, headers?: Record<string, string> }} args
 * @param {string} [label]
 */
export async function callPaidEndpoint(deps, args, label = 'call_paid_endpoint') {
	const guard = deps.guard ?? assertPayableUrl;
	let safeUrl;
	try {
		// SSRF chokepoint: scheme policy + resolved-address check before any
		// payment-wrapped request leaves the process.
		safeUrl = await guard(args.url);
	} catch (err) {
		return asErrorContent(`${label} refused: ${err?.message || err}`);
	}
	const method = String(args.method || 'GET').toUpperCase();
	let res;
	let failure = null;
	try {
		res = await deps.api.request({
			url: safeUrl,
			method,
			data: args.body ?? undefined,
			params: args.params,
			headers: sanitizeHeaders(args.headers),
		});
	} catch (err) {
		res = err?.response;
		failure = err;
	}
	const settle = settlementFrom(deps.httpClient, res?.headers);
	const meta = settle ? { 'x402/payment-response': settle } : undefined;
	if (settle?.errorReason === 'settlement_pending' && settle.transaction) {
		return asErrorContent(
			`${label} failed: the seller broadcast the payment but has not confirmed it (tx ${settle.transaction} on ${settle.network}). ` +
			'Do NOT retry this call: a retry signs and pays again. Check the transaction instead.',
			meta,
		);
	}
	if (failure || !res || res.status < 200 || res.status >= 300) {
		const status = res?.status ? ` (HTTP ${res.status}${settle?.errorReason ? `, ${settle.errorReason}` : ''})` : '';
		return asErrorContent(`${label} failed${status}: ${failure?.message || 'no paid content returned'}`, meta);
	}
	if (settle && settle.success === false) {
		// A 2xx that reports a failed settlement: do not hand over the content.
		return asErrorContent(`${label} failed: the seller reported settlement failure (${settle.errorReason || 'unknown'}); no content returned.`, meta);
	}
	const value = { status: res.status, data: res.data, paymentReceipt: settle ?? null };
	const text = JSON.stringify(value, null, 2);
	return {
		content: [{ type: 'text', text }],
		structuredContent: value,
		...(settle ? { _meta: { 'x402/payment-response': settle } } : {}),
	};
}
