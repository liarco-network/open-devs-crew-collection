import { getConnectorClient, getConnection } from '@wagmi/core';
import { useCallback, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  getBalance, getTransaction, getTransactionCount, getTransactionReceipt,
  readContract, simulateContract, waitForTransactionReceipt, writeContract,
} from 'viem/actions';
import {
  encodeFunctionData, TransactionReceiptNotFoundError,
  type Address, type GetTransactionParameters, type Hash, type Hex,
} from 'viem';
import { mainnet } from 'viem/chains';
import { useDebounce } from 'use-debounce';
import { collection } from './contract';
import { quote } from './quantities';
import { config, rejected } from './wallet';
import type { Proposal, SafeSession } from './safe';

async function load(address: Address, safe?: SafeSession) {
  await safe?.verify();
  const client = safe?.client ?? await getConnectorClient(config, { account: address, chainId: mainnet.id });
  const [tokenPrice, maxSupply, maxBatchSize, totalSupply, balanceOfUser, funds] = await Promise.all([
    readContract(client, { ...collection, functionName: 'TOKEN_PRICE' }),
    readContract(client, { ...collection, functionName: 'MAX_SUPPLY' }),
    readContract(client, { ...collection, functionName: 'MAX_BATCH_SIZE' }),
    readContract(client, { ...collection, functionName: 'totalSupply' }),
    readContract(client, { ...collection, functionName: 'balanceOf', args: [address] }),
    getBalance(client, { address }),
  ]);
  return { tokenPrice, maxSupply, maxBatchSize, totalSupply, balanceOfUser, funds };
}

const trackingLimit = 180_000;
const finalCheckLimit = 5_000;

type MintTracking = {
  hash: Hash;
  from: Address;
  nonce?: number;
  input: Hex;
  value: bigint;
  observed: boolean;
};

export type Phase = 'idle' | 'checking' | 'signature' | 'submitted' | 'pending' |
  'success' | 'reverted' | 'rejected' | 'failed' | 'unknown' |
  'proposing' | 'proposed' | 'confirmations' | 'executable' | 'cancelled' | 'possible' | 'timeout' | 'replaced' | 'unverified' | 'uncertain';

function useMint(address: Address, stale: boolean, data: Awaited<ReturnType<typeof load>>, refresh: () => void, safe?: SafeSession) {
  const [proposal, setProposal] = useState<Proposal | undefined>(() => safe?.history.get(address));
  const [mintAmount, setMintAmount] = useState(proposal?.amount ?? 1);
  const [amount] = useDebounce(mintAmount, 200);
  const [phase, setPhase] = useState<Phase>(proposal ? 'proposing' : 'idle');
  const [hash, setHash] = useState<Hash>();
  const tracking = useRef<MintTracking>();
  const [attempt, setAttempt] = useState(0);
  const [replacementHash, setReplacementHash] = useState<Hash>();
  const [count, setCount] = useState('');
  const locked = useRef(!!proposal);
  const { value, hasEnoughFunds, isSoldOut, valid } = quote(
    data.tokenPrice, mintAmount, data.maxBatchSize, data.totalSupply, data.maxSupply, data.funds,
  );
  const busy = ['checking', 'signature', 'submitted', 'pending', 'unknown', 'proposing',
    'proposed', 'confirmations', 'executable', 'possible', 'timeout', 'unverified', 'uncertain'].includes(phase);
  const isReadyToMint = !safe?.readOnly && !stale && !busy && hasEnoughFunds && amount === mintAmount && valid;

  async function mint() {
    if (!isReadyToMint || locked.current) return;
    locked.current = true;
    setHash(undefined);
    setPhase('checking');
    setReplacementHash(undefined);
    setCount('');
    try {
      if (safe) {
        const send = await safe.prepare(mintAmount, value);
        // Keep the result even if the signer changes Safe while the dialog is open.
        const response = send().then(id => ({ id }), (error: unknown) => ({ error }));
        const pending = { amount: mintAmount, response };
        safe.history.set(address, pending);
        setProposal(pending);
        setPhase('proposing');
        return;
      }
      const client = await getConnectorClient(config, { account: address, chainId: mainnet.id });
      const { request } = await simulateContract(client, {
        ...collection, account: address, functionName: 'mint', args: [BigInt(mintAmount)], value,
      });
      // A pending nonce is only a search hint. The wallet chooses the actual nonce.
      const nonce = await getTransactionCount(client, { address, blockTag: 'pending' }).catch(() => undefined);
      const input = encodeFunctionData(request);
      const current = getConnection(config);
      if (current.address !== address || current.chainId !== mainnet.id) throw new Error('Wallet changed');
      setPhase('signature');
      const tx = await writeContract(client, { ...request, chain: mainnet });
      tracking.current = { hash: tx, from: address, nonce, input, value, observed: false };
      setHash(tx);
      setPhase('submitted');
    } catch (cause) {
      setPhase(rejected(cause) ? 'rejected' : 'failed');
      locked.current = false;
    }
  }

  useEffect(() => {
    if (!safe || !proposal) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const proposalAmount = proposal.amount;
    async function poll(session: SafeSession, id: Hash) {
      try {
        const result = await session.status(id, proposalAmount);
        if (!active) return;
        setPhase(result.phase);
        setCount(result.count ?? '');
        setHash(result.hash);
        if (result.phase === 'unverified') return;
        if (['success', 'cancelled', 'reverted'].includes(result.phase)) {
          session.history.delete(address);
          setProposal(undefined);
          locked.current = false;
          refresh();
          return;
        }
      } catch {
        if (!active) return;
        setPhase('unknown');
      }
      timer = setTimeout(() => poll(session, id), 6_000);
    }
    void proposal.response.then(result => {
      if (!active) return;
      if ('id' in result) {
        setPhase('proposed');
        void poll(safe, result.id);
        return;
      }
      const { error } = result;
      if (rejected(error) || (error instanceof Error && /^(user rejected|transaction (was )?rejected)[.!]?$/i.test(error.message))) {
        safe.history.delete(address);
        setProposal(undefined);
        setPhase('rejected');
        locked.current = false;
      } else {
        setPhase('uncertain');
      }
    });
    return () => { active = false; clearTimeout(timer); };
  }, [safe, proposal, address, refresh]);

  useEffect(() => {
    if (safe || !hash) return;
    const controller = new AbortController();
    const { signal } = controller;
    let finalWindow = false;
    let possibleHash: Hash | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const finalRead = setTimeout(() => finalCheck(hash), trackingLimit - finalCheckLimit);
    const deadline = setTimeout(() => {
      if (possibleHash) setReplacementHash(possibleHash);
      finish(possibleHash ? 'possible' : 'timeout');
    }, trackingLimit);

    function stop() {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(finalRead);
      clearTimeout(deadline);
    }

    function finish(phase: Phase) {
      if (signal.aborted) return;
      stop();
      setPhase(phase);
      if (phase === 'timeout' || phase === 'possible') return;
      locked.current = false;
      refresh();
    }

    // Race the independent read against the existing poll until the same deadline.
    async function finalCheck(tx: Hash) {
      finalWindow = true;
      clearTimeout(timer);
      try {
        const client = await getConnectorClient(config, { account: address, chainId: mainnet.id });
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

    async function check(tx: Hash) {
      try {
        const client = await getConnectorClient(config, { account: address, chainId: mainnet.id });
        if (signal.aborted) return;
        const mint = tracking.current;
        if (!mint || mint.hash !== tx) return;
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
        let replacement: Phase | undefined;
        let expectedHash: Hash | undefined = tx;
        const receipt = await getTransactionReceipt(client, { hash: tx }).catch(error => {
          if (!(error instanceof TransactionReceiptNotFoundError) || signal.aborted || finalWindow) throw error;
          setPhase('pending');
          // Keep reading the original hash without repeatedly looking up a guessed nonce.
          if (possibleHash && !mint.observed) {
            timer = setTimeout(() => check(tx), 4_000);
            return;
          }
          return waitForTransactionReceipt(monitor, {
            hash: tx, signal, timeout: 0, pollingInterval: 4_000,
            replacement: mint.nonce === undefined ? undefined : {
              from: mint.from, nonce: mint.nonce, to: collection.address, input: mint.input, value: mint.value,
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
          if (!finalWindow) timer = setTimeout(() => check(tx), 4_000);
          return;
        }
        if (expectedHash !== tx) setReplacementHash(receipt.transactionHash);
        finish(replacement ?? (receipt.status === 'success' ? 'success' : 'reverted'));
      } catch {
        if (signal.aborted || finalWindow) return;
        setPhase('unknown');
        timer = setTimeout(() => check(tx), 4_000);
      }
    }
    void check(hash);
    return stop;
  }, [hash, address, refresh, safe, attempt]);

  function retryReceipt() {
    setReplacementHash(undefined);
    setPhase('submitted');
    setAttempt(n => n + 1);
  }

  return { ...data, address, mintAmount, setMintAmount, hasEnoughFunds, isReadyToMint,
    mint, busy, phase, retryReceipt, hash: replacementHash ?? hash, safe, count, isSoldOut, value };
}

const TokenContext = createContext<ReturnType<typeof useMint> | null>(null);
export function useTokenContext() {
  const context = useContext(TokenContext);
  if (!context) throw new Error('Missing collection provider');
  return context;
}

function Loaded({ safe, address, data, refresh, stale, children }: {
  safe?: SafeSession;
  address: Address;
  data: Awaited<ReturnType<typeof load>>;
  refresh: () => void;
  stale: boolean;
  children: ReactNode;
}) {
  const value = useMint(address, stale, data, refresh, safe);
  return <TokenContext.Provider value={value}>{children}</TokenContext.Provider>;
}

export function TokenProvider({ safe, address, children }: { safe?: SafeSession; address: Address; children: ReactNode }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const next = await load(address, safe);
        if (active) { setData(next); setFailed(false); }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) timer = setTimeout(update, 12_000);
      }
    }
    void update();
    return () => { active = false; clearTimeout(timer); };
  }, [address, revision, safe]);

  return <>
    {failed && <p role="alert">Could not refresh collection data. <button onClick={refresh}>Retry</button></p>}
    {data ? <Loaded safe={safe} stale={failed} address={address} data={data} refresh={refresh}>{children}</Loaded> :
      !failed && <p role="status">Loading collection…</p>}
  </>;
}
