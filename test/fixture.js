import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getBase58Decoder } from '@solana/kit';
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http';
import { BRIEF_URL, MINT, NETWORK, RPC_URL } from '../src/policy.js';

export const capture = JSON.parse(readFileSync(new URL('../fixtures/brief-402.json', import.meta.url)));
export const offer = capture.accepts.find(row => row.network === NETWORK);
export const example = capture.extensions.bazaar.info.output.example;
export const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
// Inert public address and byte markers for protocol tests. No cryptographic operations.
export const buyer = getBase58Decoder().decode(new Uint8Array(32).fill(9));
export function signatureMarker() { return new Uint8Array(64).fill(17); }
export function stubSigner(signTransactions = async () => [{ [buyer]: signatureMarker() }]) {
  return { address: buyer, signTransactions };
}
export function challenge(required = capture) {
  return new Response(null, { status: 402, headers: { 'payment-required': encodePaymentRequiredHeader(required) } });
}
export function settlementHeader(fields = {}) {
  return encodePaymentResponseHeader({ success: true, network: NETWORK, payer: buyer,
    transaction: getBase58Decoder().decode(signatureMarker()), ...fields });
}

export function mockRpc(t, handle) {
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).origin, new URL(RPC_URL).origin);
    const call = JSON.parse(init.body);
    methods.push(call.method);
    let result;
    if (handle) result = await handle(call);
    if (result === undefined) {
      if (call.method === 'getAccountInfo') {
        // Minimal SPL mint layout. The test's destination ATA does not exist.
        const bytes = Buffer.alloc(82);
        bytes[44] = 6;
        bytes[45] = 1;
        const value = call.params[0] !== MINT ? null : {
          data: [bytes.toString('base64'), 'base64'], owner: tokenProgram, executable: false,
          lamports: 1, rentEpoch: 0, space: bytes.length,
        };
        result = { context: { slot: 1 }, value };
      } else if (call.method === 'getLatestBlockhash') {
        result = { context: { slot: 1 }, value: { blockhash: MINT, lastValidBlockHeight: 9 } };
      } else throw new Error('Unexpected fixture RPC method ' + call.method);
    }
    return Response.json({ jsonrpc: '2.0', id: call.id, result });
  });
  return methods;
}

export function sequence(...replies) {
  const calls = [];
  return {
    calls,
    request: async (url, options) => {
      assert.equal(url, BRIEF_URL);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'manual');
      calls.push(options);
      assert.ok(calls.length <= replies.length, 'Unexpected extra request');
      const reply = replies[calls.length - 1];
      return typeof reply === 'function' ? reply(options) : reply;
    },
  };
}
