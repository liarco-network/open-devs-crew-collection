import {
  TransactionReceiptNotFoundError, type Address, type Client, type GetTransactionParameters, type Hash, type Hex,
} from 'viem';
import { getTransaction, getTransactionReceipt, waitForTransactionReceipt } from 'viem/actions';
import type { MintStatus, Phase } from './mintStatus';

const trackingLimit = 180_000;
const finalCheckLimit = 5_000;

export type MintTracking = {
  hash: Hash;
  from: Address;
  to: Address;
  nonce?: number;
  input: Hex;
  value: bigint;
  observed: boolean;
};

export function trackReceipt(mint: MintTracking, getClient: () => Promise<Client>, update: (status: MintStatus) => void) {
  const { hash: tx, from: address } = mint;
  const controller = new AbortController();
  const { signal } = controller;
  let finalWindow = false;
  let possibleHash: Hash | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const finalRead = setTimeout(finalCheck, trackingLimit - finalCheckLimit);
  const deadline = setTimeout(() => {
    finish(possibleHash ? 'possible' : 'timeout', possibleHash);
  }, trackingLimit);

  function stop() {
    controller.abort();
    clearTimeout(timer);
    clearTimeout(finalRead);
    clearTimeout(deadline);
  }

  function finish(phase: Phase, hash = tx) {
    if (signal.aborted) return;
    stop();
    update({ phase, hash });
  }

  // Race the independent read against the existing poll until the same deadline.
  async function finalCheck() {
    finalWindow = true;
    clearTimeout(timer);
    try {
      const client = await getClient();
      if (signal.aborted) return;
      // A previous receipt request may still be hung. Do not join it or retry.
      const receipt = await client.request(
        { method: 'eth_getTransactionReceipt', params: [tx] },
        { dedupe: false, retryCount: 0 },
      );
      if (receipt?.transactionHash.toLowerCase() === tx.toLowerCase()) {
        if (receipt.status === '0x1') return finish('success');
        if (receipt.status === '0x0') return finish('reverted');
      }
    } catch {
      // The outstanding poll can still confirm a receipt before the deadline.
    }
  }

  async function check() {
    try {
      const client = await getClient();
      if (signal.aborted) return;
      // Remember the wallet-assigned nonce across timeouts and receipt retries.
      const monitor = {
        ...client,
        async getTransaction(params: GetTransactionParameters) {
          const found = await getTransaction(client, params);
          if (!signal.aborted && found.hash.toLowerCase() === tx.toLowerCase() &&
              found.from.toLowerCase() === address.toLowerCase() && Number.isSafeInteger(found.nonce)) {
            if (found.nonce !== mint.nonce) possibleHash = undefined;
            mint.nonce = found.nonce;
            mint.observed = true;
          }
          return found;
        },
      };
      if (!mint.observed) await monitor.getTransaction({ hash: tx }).catch(() => undefined);
      if (signal.aborted) return;
      let replacement: 'possible' | 'replaced' | 'cancelled' | undefined;
      let expectedHash: Hash | undefined = tx;
      const receipt = await getTransactionReceipt(client, { hash: tx }).catch(error => {
        if (!(error instanceof TransactionReceiptNotFoundError) || signal.aborted || finalWindow) throw error;
        update({ phase: 'pending', hash: tx });
        // Keep reading the original hash without repeatedly looking up a guessed nonce.
        if (possibleHash && !mint.observed) {
          timer = setTimeout(check, 4_000);
          return;
        }
        return waitForTransactionReceipt(monitor, {
          hash: tx, signal, timeout: 0, pollingInterval: 4_000,
          replacement: mint.nonce === undefined ? undefined : {
            from: mint.from, nonce: mint.nonce, to: mint.to, input: mint.input, value: mint.value,
          },
          onReplaced({ reason, transaction }) {
            if (signal.aborted) return;
            expectedHash = transaction.hash;
            // The pending slot may belong to another operation. Never confirm it on a guess.
            if (transaction.nonce !== mint.nonce || transaction.from.toLowerCase() !== address.toLowerCase()) {
              expectedHash = undefined;
              return;
            }
            if (!mint.observed) replacement = 'possible';
            else if (reason !== 'repriced') replacement = reason;
          },
        });
      });
      if (signal.aborted || !receipt) return;
      if (!expectedHash || receipt.transactionHash.toLowerCase() !== expectedHash.toLowerCase() ||
          (receipt.status !== 'success' && receipt.status !== 'reverted')) {
        throw new Error('Unexpected transaction receipt');
      }
      // An unverified candidate never wins the race against an original receipt.
      if (replacement === 'possible') {
        possibleHash = receipt.transactionHash;
        if (!finalWindow) timer = setTimeout(check, 4_000);
        return;
      }
      finish(replacement ?? receipt.status, receipt.transactionHash);
    } catch {
      if (signal.aborted || finalWindow) return;
      update({ phase: 'unknown', hash: tx });
      timer = setTimeout(check, 4_000);
    }
  }
  void check();
  return stop;
}
