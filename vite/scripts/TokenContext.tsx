import { getConnectorClient, getConnection } from '@wagmi/core';
import { useCallback, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBalance, getTransactionReceipt, readContract, simulateContract, writeContract } from 'viem/actions';
import { TransactionReceiptNotFoundError, type Address, type Hash } from 'viem';
import { mainnet } from 'viem/chains';
import { useDebounce } from 'use-debounce';
import { collection } from './contract';
import { quote } from './quantities';
import { config, rejected } from './wallet';
import type { SafeSession } from './safe';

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

export type Phase = 'idle' | 'checking' | 'signature' | 'submitted' | 'pending' |
  'success' | 'reverted' | 'rejected' | 'failed' | 'unknown' |
  'proposing' | 'proposed' | 'confirmations' | 'executable' | 'cancelled' | 'unverified' | 'uncertain';

function useMint(address: Address, stale: boolean, data: Awaited<ReturnType<typeof load>>, refresh: () => void, safe?: SafeSession) {
  const [mintAmount, setMintAmount] = useState(1);
  const [amount] = useDebounce(mintAmount, 200);
  const [phase, setPhase] = useState<Phase>('idle');
  const [hash, setHash] = useState<Hash>();
  const [proposal, setProposal] = useState<Hash>();
  const [count, setCount] = useState('');
  const locked = useRef(false);
  const { value, hasEnoughFunds, isSoldOut, valid } = quote(
    data.tokenPrice, mintAmount, data.maxBatchSize, data.totalSupply, data.maxSupply, data.funds,
  );
  const busy = ['checking', 'signature', 'submitted', 'pending', 'unknown', 'proposing',
    'proposed', 'confirmations', 'executable', 'unverified', 'uncertain'].includes(phase);
  const isReadyToMint = !safe?.readOnly && !stale && !busy && hasEnoughFunds && amount === mintAmount && valid;

  async function mint() {
    if (!isReadyToMint || locked.current) return;
    locked.current = true;
    setHash(undefined);
    setPhase('checking');
    setProposal(undefined);
    setCount('');
    try {
      if (safe) {
        const send = await safe.prepare(mintAmount, value);
        setPhase('proposing');
        try {
          setProposal(await send());
          setPhase('proposed');
        } catch (error) {
          if (rejected(error) || (error instanceof Error && /user rejected|transaction rejected/i.test(error.message))) {
            setPhase('rejected');
            locked.current = false;
          } else {
            setPhase('uncertain');
          }
        }
        return;
      }
      const client = await getConnectorClient(config, { account: address, chainId: mainnet.id });
      const { request } = await simulateContract(client, {
        ...collection, account: address, functionName: 'mint', args: [BigInt(mintAmount)], value,
      });
      const current = getConnection(config);
      if (current.address !== address || current.chainId !== mainnet.id) throw new Error('Wallet changed');
      setPhase('signature');
      const tx = await writeContract(client, { ...request, chain: mainnet });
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
    async function poll(session: SafeSession, id: Hash) {
      try {
        const result = await session.status(id, mintAmount);
        if (!active) return;
        setPhase(result.phase);
        setCount(result.count ?? '');
        setHash(result.hash);
        if (result.phase === 'unverified') return;
        if (['success', 'cancelled', 'reverted'].includes(result.phase)) {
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
    void poll(safe, proposal);
    return () => { active = false; clearTimeout(timer); };
  }, [safe, proposal, mintAmount, refresh]);

  useEffect(() => {
    if (safe || !hash) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check(tx: Hash) {
      try {
        const client = await getConnectorClient(config, { account: address, chainId: mainnet.id });
        const receipt = await getTransactionReceipt(client, { hash: tx });
        if (!active) return;
        setPhase(receipt.status === 'success' ? 'success' : 'reverted');
        locked.current = false;
        refresh();
      } catch (cause) {
        if (!active) return;
        setPhase(cause instanceof TransactionReceiptNotFoundError ? 'pending' : 'unknown');
        timer = setTimeout(() => check(tx), 4_000);
      }
    }
    void check(hash);
    return () => { active = false; clearTimeout(timer); };
  }, [hash, address, refresh, safe]);

  return { ...data, address, mintAmount, setMintAmount, hasEnoughFunds, isReadyToMint,
    mint, busy, phase, hash, safe, count, isSoldOut, value };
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
