import type { Hash } from 'viem';
import type { Proposal, SafeSession } from './safe';
import { canSubmit, rejected, type MintStatus } from './mintStatus.ts';

export function trackProposal(safe: SafeSession, proposal: Proposal, update: (status: MintStatus) => void) {
  let active = true;
  let timer: ReturnType<typeof setTimeout>;

  async function poll(id: Hash) {
    try {
      const result = await safe.status(id, proposal.amount);
      if (!active) return;
      update(result);
      if (canSubmit(result.phase) || result.phase === 'unverified') return;
    } catch {
      if (!active) return;
      update({ phase: 'unknown' });
    }
    timer = setTimeout(() => poll(id), 6_000);
  }

  void proposal.response.then(result => {
    if (!active) return;
    if ('id' in result) {
      update({ phase: 'proposed' });
      void poll(result.id);
      return;
    }
    const { error } = result;
    const declined = rejected(error) ||
      (error instanceof Error && /^(user rejected|transaction (was )?rejected)[.!]?$/i.test(error.message));
    update({ phase: declined ? 'rejected' : 'uncertain' });
  });
  return () => { active = false; clearTimeout(timer); };
}
