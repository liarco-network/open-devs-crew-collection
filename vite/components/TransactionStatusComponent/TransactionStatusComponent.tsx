import type { Phase } from '../../scripts/mintStatus';
import { useTokenContext } from '../../scripts/TokenContext';
import styles from './TransactionStatusComponent.module.scss';

const messages: Record<Phase, string> = {
  idle: '',
  proposing: 'Review the mint proposal in Safe.',
  proposed: 'Mint proposed. Checking the Safe queue…',
  confirmations: 'Waiting for Safe confirmations',
  executable: 'Ready to execute. Open the Safe transaction queue to execute the mint.',
  cancelled: 'Transaction cancelled.',
  possible: 'Possible replacement found. Check your wallet and Etherscan before submitting again.',
  replaced: 'Transaction replaced by another operation. Check Etherscan before retrying.',
  unverified: 'Could not verify the NFT transfers. Check Safe history before retrying.',
  uncertain: 'Proposal status unknown. Check the Safe queue before retrying.',
  checking: 'Simulating mint…',
  signature: 'Waiting for your wallet to approve and send the transaction…',
  submitted: 'Transaction submitted. Checking receipt…',
  pending: 'Pending confirmation…',
  timeout: 'Confirmation timed out. Check your wallet for a replacement before submitting again.',
  success: 'Mint confirmed!',
  reverted: 'Transaction reverted. No tokens minted.',
  rejected: 'Transaction rejected in your wallet.',
  failed: 'Could not mint. Check your wallet and network before retrying.',
  unknown: 'Receipt unavailable. Still checking. Do not submit again.',
};

export default function TransactionStatus() {
  const { phase, hash, count, safe, retryReceipt } = useTokenContext();
  const error = ['failed', 'reverted', 'rejected', 'unknown', 'possible', 'timeout', 'uncertain', 'unverified'].includes(phase);
  return (
    <section aria-live="polite">
      {phase !== 'idle' && <p className={error ? styles.error : phase === 'success' ? styles.success : styles.progress}>
        {safe && phase === 'cancelled' ? 'Proposal cancelled in Safe.' :
          safe && phase === 'unknown' ? 'Waiting for Safe to sync. Still checking. Do not propose again.' : messages[phase]}
        {phase === 'confirmations' && ' (' + count + ')'}
        {(phase === 'timeout' || phase === 'possible') && <> <button className="underline" onClick={retryReceipt}>Check again</button></>}
        {hash && <> <a href={`https://etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer">Etherscan</a></>}
      </p>}
    </section>
  );
}
