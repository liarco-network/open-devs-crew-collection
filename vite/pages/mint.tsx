import type { SafeHistory, SafeSession } from '../scripts/safe';
import Wallet from '../components/Wallet';
import TransactionStatus from '../components/TransactionStatusComponent/TransactionStatusComponent';
import React, { useEffect, useState } from 'react';
import { useWallet } from '../scripts/wallet';
import { TokenProvider, useTokenContext } from '../scripts/TokenContext';
import CollectionStatus from '../components/CollectionStatus/CollectionStatus';
import MintWidget from '../components/MintWidget/MintWidget';
import OdcLogo from '../assets/logo.png';
import DiscordChannels from '../assets/discord-channels.png';

import styles from '../styles/Mint.module.scss';

function Connected() {
  const { isSoldOut } = useTokenContext();
  return <>
    <CollectionStatus />
    <TransactionStatus />
    {isSoldOut ?
      <section className={styles.collectionSoldOut}>
        <h2>Sold out!</h2>
        <p>You can trade with our beloved holders on any Ethereum marketplace such as <a href="https://opensea.io/collection/open-devs-crew" target="_blank" rel="noreferrer">OpenSea</a>.</p>
      </section> : <MintWidget />}
  </>;
}

function SafeMint() {
  const [safe, setSafe] = useState<SafeSession>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const history: SafeHistory = new Map();
    async function sync() {
      try {
        const { connectSafe } = await import('../scripts/safe');
        if (!active) return;
        const next = await connectSafe(history);
        if (!active) return;
        setSafe(previous => previous?.address === next.address && previous.readOnly === next.readOnly &&
          previous.threshold === next.threshold ? previous : next);
        setError('');
      } catch (cause) {
        if (!active) return;
        setSafe(undefined);
        setError(cause instanceof Error && cause.message.startsWith('Switch Safe')
          ? cause.message : 'Could not connect. Retrying in Safe Wallet…');
      }
      timer = setTimeout(sync, 6_000);
    }
    void sync();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  if (!safe) return <section className={styles.infoBox}>
    <p role={error ? 'alert' : 'status'}>{error || 'Connecting to Safe…'}</p>
  </section>;
  return <>
    <section className={styles.infoBox}>
      <h1>Safe · Ethereum Mainnet</h1>
      <p>{safe.readOnly ? 'Read-only access. Connect a signer in Safe to propose a mint.' :
        'Required confirmations: ' + safe.threshold + '. The Safe will pay for and receive the NFTs.'}</p>
      <p>Check the Safe queue before proposing again if you leave this page.</p>
    </section>
    <TokenProvider key={safe.address} address={safe.address} safe={safe}><Connected /></TokenProvider>
  </>;
}

const Mint = () => {
  const [embedded, setEmbedded] = useState(false);
  useEffect(() => setEmbedded(window.parent !== window), []);
  const { connection } = useWallet();
  const MINT_START_TIMESTAMP = (new Date('October 28, 2022 17:00:00 UTC')).getTime() / 1000;
  const isMintTime = ((new Date()).getTime() / 1000) >= MINT_START_TIMESTAMP;
  const timeUntilMint = MINT_START_TIMESTAMP - ((new Date()).getTime() / 1000) + 1;

  const [ isContractConnected, setIsContractConnected ] = useState(isMintTime);


  useEffect(() => {
    let timeoutHandle: ReturnType<typeof setTimeout>;

    if (!isMintTime) {
      timeoutHandle = setTimeout(() => setIsContractConnected(true), timeUntilMint * 1000);
    }

    return () => {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
    };
  }, []);

  return (
    <>
      <main className={styles.mintPage}>
        <div className={styles.mintingDapp}>
          <img className={styles.logo} src={OdcLogo} alt="Open Devs Crew logo" />

          {isContractConnected && embedded ? <SafeMint /> : isContractConnected ?
            connection.isConnected && connection.address && connection.connector && connection.chainId === 1 ?
              <>
                <TokenProvider address={connection.address} key={connection.connector.uid + connection.address}>
                  <Connected />
                </TokenProvider>
                <Wallet />
              </>
            :
              <div className={styles.infoBox}>
                <section className={styles.welcomeText}>
                  <h1>Mint is live!</h1>
                  <span>Please make sure you read all the information about this collection on the <a href={import.meta.env.BASE_URL} target="_blank" rel="noreferrer">main website</a>.</span>
                  <span>You can either connect you wallet below or mint directly through <a href={'https://etherscan.io/address/0x5BfBf78d81CD7d255dFA44d9f568375131361775'} target="_blank" rel="noreferrer">etherscan</a>.</span>
                </section>

                <div className={styles.connectButton}>
                  <Wallet />
                </div>
              </div>
          :
            <div className={styles.infoBox}>
              <p>Mint is not open yet!</p>
              <p>Please join us during the mint event on <strong>Friday Oct. 28th</strong> at <strong>17:00 UTC</strong>.</p>
            </div>
          }
          <section className={styles.infoBox}>
              <p><strong>Need support?</strong></p>
              <span>Join us on our <a href="https://discord.com/channels/889036571385409556" rel="noreferrer" target="_blank">Discord channel</a></span>
              <img className="rounded-lg" src={DiscordChannels} alt="" />
              <span className={styles.footnote}>If you are not part of the <strong>HashLips Discord Server</strong> yet, you can <a href="https://discord.gg/TPmGaMXdHw" rel="noreferrer" target="_blank">click here to join</a></span>
            </section>
        </div>
      </main>
    </>
  );
};

export default Mint;
