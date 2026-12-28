import { useTokenContext, type Phase } from '../../scripts/TokenContext';
import styles from './TransactionStatusComponent.module.scss';

const messages: Record<Phase, string> = {
  idle: '',
  checking: 'Simulating mint…',
  signature: 'Waiting for your wallet to approve and send the transaction…',
  submitted: 'Transaction submitted. Checking receipt…',
  pending: 'Pending confirmation…',
  success: 'Mint confirmed!',
  reverted: 'Transaction reverted. No tokens minted.',
  rejected: 'Transaction rejected in your wallet.',
  failed: 'Could not mint. Check your wallet and network before retrying.',
  unknown: 'Receipt unavailable. Still checking. Do not submit again.',
};

export default function TransactionStatus() {
  const { phase, hash } = useTokenContext();
  const error = ['failed', 'reverted', 'rejected', 'unknown'].includes(phase);
  return (
    <section aria-live="polite">
      {phase !== 'idle' && <p className={error ? styles.error : phase === 'success' ? styles.success : styles.progress}>
        {messages[phase]}
        {hash && <> <a href={`https://etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer">Etherscan</a></>}
      </p>}
    </section>
  );
}
