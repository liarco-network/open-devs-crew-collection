import React from 'react';
import { useTokenContext } from '../../scripts/TokenContext';
import styles from './CollectionStatus.module.scss';

const CollectionStatus = () => {

  const {
    address,
    totalSupply,
    maxSupply,
    balanceOfUser,
  } = useTokenContext();

  return (
    <div className={styles.collectionStatus}>
      <div className={styles.userAddress}>
        <span className={styles.label}>Wallet address:</span>
        <span className={styles.address}>{address}</span>
      </div>

      <div className={styles.supply}>
        <span className={styles.label}>Supply</span>
        {totalSupply.toString()}/{maxSupply.toString()}
      </div>

      <div className={styles.ownedByUser}>
        <span className={styles.label}>Your tokens</span>
        {balanceOfUser.toString()}
      </div>
    </div>
  );
};

export default CollectionStatus;
