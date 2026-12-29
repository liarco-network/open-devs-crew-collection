import type { Hash } from 'viem';

export type Phase = 'idle' | 'checking' | 'signature' | 'submitted' | 'pending' |
  'success' | 'reverted' | 'rejected' | 'failed' | 'unknown' |
  'proposing' | 'proposed' | 'confirmations' | 'executable' | 'cancelled' | 'possible' | 'timeout' | 'replaced' | 'unverified' | 'uncertain';

export type MintStatus = { phase: Phase; hash?: Hash; count?: string };

// Unknown outcomes stay locked. Retrying a receipt never authorizes another send.
export function canSubmit(phase: Phase) {
  return phase === 'idle' || phase === 'success' || phase === 'reverted' || phase === 'cancelled' ||
    phase === 'replaced' || phase === 'failed' || phase === 'rejected';
}

export function rejected(error: unknown): boolean {
  const seen = new Set<unknown>();
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error);
    if ('code' in error && error.code === 4001) return true;
    error = 'cause' in error ? error.cause : undefined;
  }
  return false;
}
