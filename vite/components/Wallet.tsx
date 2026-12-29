import { connect, disconnect, switchChain, type Connector } from '@wagmi/core';
import { useRef, useState } from 'react';
import { mainnet } from 'viem/chains';
import { rejected } from '../scripts/mintStatus';
import { config, type useWallet } from '../scripts/wallet';
import styles from '../styles/Wallet.module.scss';

export default function Wallet({ connection, connectors }: ReturnType<typeof useWallet>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrongChain = connection.isConnected && connection.chainId !== mainnet.id;

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError('');
    try {
      await action();
      dialog.current?.close();
    } catch (cause) {
      setError(rejected(cause) ? 'Request rejected in your wallet.' : message);
    } finally {
      setBusy(false);
    }
  }

  function choose(connector: Connector) {
    return run(() => connect(config, { connector }),
      'Could not connect. Unlock your wallet or open this page in its browser.');
  }

  const status = busy ? <p role="status">Check your wallet…</p> :
    error && <p role="alert">{error}</p>;

  return (
    <div className={styles.wallet}>
      {connection.isConnected ? <>
        {wrongChain && <>
          <p role="alert">Wrong network. Minting requires Ethereum Mainnet.</p>
          <button disabled={busy} onClick={() => run(
            () => switchChain(config, { chainId: mainnet.id }),
            'Switch to Ethereum Mainnet in your wallet.',
          )}>Switch to Ethereum</button>
        </>}
        <button disabled={busy} onClick={() => run(
          () => disconnect(config), 'Unable to disconnect.',
        )}>Disconnect</button>
      </> : <button disabled={busy || connection.isReconnecting} onClick={() => {
        setError('');
        dialog.current?.showModal();
        setOpen(true);
      }}>Connect Wallet</button>}
      {!open && status}
      <dialog ref={dialog} aria-labelledby="wallet-title" onClose={() => { setOpen(false); setError(''); }}>
        <h2 id="wallet-title">Choose a wallet</h2>
        <p>Use a <strong>browser extension</strong> or your wallet’s <strong>in-app browser</strong>. Verify the request in your wallet.</p>
        <p><strong>Ledger</strong> users can select their hardware account in a compatible extension.</p>
        <p>For <strong>multisig</strong>, add this page’s URL in Safe under Apps → Add Custom App.</p>
        {connectors.map(connector => (
          <button key={connector.uid} disabled={busy} onClick={() => choose(connector)}>
            {connector.id === 'injected' ? 'Browser wallet' : connector.name}
          </button>
        ))}
        {status}
        <button className={styles.close} onClick={() => dialog.current?.close()}>Close</button>
      </dialog>
    </div>
  );
}
