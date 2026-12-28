import { formatEther } from 'viem';
import React from 'react';
import { useTokenContext } from '../../scripts/TokenContext';
import styles from './MintWidget.module.scss';
import AnymalCosplays from '../../assets/animal-cosplays/anymal-cosplays.jpg';

const MintWidget = () => {
  const {
    safe,
    maxBatchSize,
    mintAmount,
    tokenPrice,
    setMintAmount,
    hasEnoughFunds,
    isReadyToMint,
    mint,
    busy,
    value,
    totalSupply,
    maxSupply,
  } = useTokenContext();

  const handleDecreaseMintAmountClick = () => {
    setMintAmount(Math.max(mintAmount - 1, 1));
  };

  const handleIncreaseMintAmountClick = () => {
    setMintAmount(Math.min(mintAmount + 1, maxBatchSize));
  };

  const handleMintClick = () => {
    void mint();
  };

  return (
    <>

      <div className={`${styles.mintWidget} ${busy ? 'loading' : ''}`}>
        <div className={styles.preview}>
            <img src={AnymalCosplays} alt="Collection preview" />
        </div>

        <div className={styles.price}>
          <strong>Total price:</strong> {formatEther(value)} ETH
          {!hasEnoughFunds && <span className={styles.insufficientFunds}>Insufficient funds!</span>}
        </div>

        <div className={styles.priceComposition}>
          <div className={styles.tokenPrice}>
            <span className={styles.label}>Token price</span>
            {formatEther(tokenPrice)} ETH
          </div>
          <div className={styles.maxBatch}>
            <span className={styles.label}>Max batch size</span>
            {maxBatchSize}
          </div>
        </div>

        <div className={styles.controls}>
          <button aria-label="Decrease quantity" disabled={busy || mintAmount === 1} className={styles.decrease} onClick={handleDecreaseMintAmountClick}>-</button>
          <span className={styles.mintAmount}>{mintAmount}</span>
          <button aria-label="Increase quantity" disabled={busy || mintAmount >= maxBatchSize || totalSupply + BigInt(mintAmount) >= maxSupply} className={styles.increase} onClick={handleIncreaseMintAmountClick}>+</button>
          <button className={styles.primary} onClick={handleMintClick} disabled={!isReadyToMint}>{safe ? 'Propose mint' : 'Mint'}</button>
        </div>
      </div>
    </>
  );
};

export default MintWidget;
