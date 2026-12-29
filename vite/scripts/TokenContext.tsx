import { getConnectorClient, getConnection } from '@wagmi/core';
import { useCallback, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBalance, getTransactionCount, readContract, simulateContract, writeContract } from 'viem/actions';
import { encodeFunctionData, type Address } from 'viem';
import { canSubmit, rejected, type MintStatus } from './mintStatus';
import { trackProposal } from './proposals';
import { trackReceipt, type MintTracking } from './transactions';
import { mainnet } from 'viem/chains';
import { collection } from './contract';
import { quote } from './quantities';
import { config } from './wallet';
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

function useMint(address: Address, stale: boolean, data: Awaited<ReturnType<typeof load>>, refresh: () => void, safe?: SafeSession) {
  const [proposal, setProposal] = useState<Proposal | undefined>(() => safe?.history.get(address));
  const [mintAmount, setMintAmount] = useState(proposal?.amount ?? 1);
  const [status, setStatus] = useState<MintStatus>({ phase: proposal ? 'proposing' : 'idle' });
  const tracking = useRef<MintTracking>();
  const [attempt, setAttempt] = useState(0);
  const locked = useRef(!!proposal);
  const busy = !canSubmit(status.phase);

  // Guard a second click immediately, before React renders the disabled button.
  const update = useCallback((next: MintStatus) => {
    locked.current = !canSubmit(next.phase);
    setStatus(next);
  }, []);

  const { value, hasEnoughFunds, isSoldOut, valid } = quote(
    data.tokenPrice, mintAmount, data.maxBatchSize, data.totalSupply, data.maxSupply, data.funds,
  );
  const isReadyToMint = !safe?.readOnly && !stale && !busy && hasEnoughFunds && valid;

  async function mint() {
    if (!isReadyToMint || locked.current) return;
    update({ phase: 'checking' });
    try {
      if (safe) {
        const send = await safe.prepare(mintAmount, value);
        // Keep the result even if the signer changes Safe while the dialog is open.
        const response = send().then(id => ({ id }), (error: unknown) => ({ error }));
        const pending = { amount: mintAmount, response };
        safe.history.set(address, pending);
        setProposal(pending);
        update({ phase: 'proposing' });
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
      update({ phase: 'signature' });
      const tx = await writeContract(client, { ...request, chain: mainnet });
      tracking.current = { hash: tx, from: address, to: collection.address, nonce, input, value, observed: false };
      checkReceipt();
    } catch (cause) {
      update({ phase: rejected(cause) ? 'rejected' : 'failed' });
    }
  }

  useEffect(() => {
    if (!safe || !proposal) return;
    return trackProposal(safe, proposal, result => {
      update(result);
      if (!canSubmit(result.phase)) return;
      safe.history.delete(address);
      setProposal(undefined);
      if (result.phase !== 'rejected') refresh();
    });
  }, [safe, proposal, address, refresh, update]);

  useEffect(() => {
    if (!tracking.current) return;
    const getClient = () => getConnectorClient(config, { account: address, chainId: mainnet.id });
    return trackReceipt(tracking.current, getClient, result => {
      update(result);
      if (!canSubmit(result.phase)) return;
      tracking.current = undefined;
      refresh();
    });
  }, [attempt, address, refresh, update]);

  function checkReceipt() {
    if (!tracking.current) return;
    update({ phase: 'submitted', hash: tracking.current.hash });
    setAttempt(n => n + 1);
  }

  return { ...data, ...status, address, mintAmount, setMintAmount, hasEnoughFunds, isReadyToMint,
    mint, busy, retryReceipt: checkReceipt, safe, isSoldOut, value };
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
