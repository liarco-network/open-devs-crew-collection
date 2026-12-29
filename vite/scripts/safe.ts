import SafeAppsSDK from '@safe-global/safe-apps-sdk';
import {
  createClient, custom, encodeFunctionData, getAddress, isHash, parseAbi,
  parseEventLogs, toHex, zeroAddress, type Hash,
} from 'viem';
import { mainnet } from 'viem/chains';
import { getTransactionReceipt } from 'viem/actions';
import { collection } from './contract';

const sdk = new SafeAppsSDK({ allowedDomains: [/^https:\/\/app\.safe\.global$/] });
const transfers = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)']);

// Only reads can time out and be retried. Never automatically repeat a proposal.
async function read<T>(request: Promise<T>) {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Safe did not respond')), 12_000);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

// The iframe can stay mounted while the user changes Safe or signer.
export type Proposal = { amount: number; response: Promise<{ id: Hash } | { error: unknown }> };
export type SafeHistory = Map<string, Proposal>;

export async function connectSafe(history: SafeHistory) {
  const info = await read(sdk.safe.getInfo());
  if (info.chainId !== mainnet.id) throw new Error('Switch Safe to Ethereum Mainnet.');
  const address = getAddress(info.safeAddress);

  async function verify() {
    const current = await read(sdk.safe.getInfo());
    if (current.chainId !== mainnet.id || getAddress(current.safeAddress) !== address ||
        current.isReadOnly !== info.isReadOnly || current.threshold !== info.threshold) throw new Error('Safe changed');
  }

  const client = createClient({
    chain: mainnet,
    transport: custom({
      request({ method, params }) {
        switch (method) {
          case 'eth_call': return read(sdk.eth.call(params));
          case 'eth_getBalance': return read(sdk.eth.getBalance(params));
          case 'eth_getTransactionReceipt': return read(sdk.eth.getTransactionReceipt(params));
          default: throw new Error('Unsupported Safe method');
        }
      },
    }, { retryCount: 0 }),
  });

  async function prepare(amount: number, value: bigint) {
    if (info.isReadOnly) throw new Error('Read-only Safe');
    const data = encodeFunctionData({ abi: collection.abi, functionName: 'mint', args: [BigInt(amount)] });
    const to = collection.address;
    await verify();
    const result = await read(sdk.eth.call([{ from: address, to, data, value: toHex(value) }, 'latest']));
    if (result !== '0x') throw new Error('Unexpected mint simulation result');
    await verify();
    return async () => {
      const { safeTxHash } = await sdk.txs.send({ txs: [{ to, data, value: value.toString() }] });
      if (!isHash(safeTxHash)) throw new Error('Invalid proposal');
      return safeTxHash;
    };
  }

  async function status(proposal: Hash, amount: number) {
    await verify();
    const tx = await read(sdk.txs.getBySafeTxHash(proposal));
    const details = tx.detailedExecutionInfo;
    if (getAddress(tx.safeAddress) !== address || !details || !('safeTxHash' in details) ||
        details.safeTxHash.toLowerCase() !== proposal.toLowerCase()) throw new Error('Unexpected proposal');
    const hash = tx.txHash && isHash(tx.txHash) ? tx.txHash : undefined;
    switch (tx.txStatus) {
      case 'CANCELLED': return { phase: 'cancelled' } as const;
      case 'FAILED': return { phase: 'reverted', hash } as const;
      case 'AWAITING_CONFIRMATIONS':
        return { phase: 'confirmations', count: details.confirmations.length + '/' + details.confirmationsRequired } as const;
      case 'AWAITING_EXECUTION': return { phase: 'executable' } as const;
      case 'SUCCESS': break;
      default: throw new Error('Unknown proposal status');
    }
    if (!hash) return { phase: 'pending' } as const;
    const receipt = await getTransactionReceipt(client, { hash });
    if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) throw new Error('Unexpected receipt');
    if (receipt.status === 'reverted') return { phase: 'reverted', hash } as const;
    const minted = parseEventLogs({ abi: transfers, logs: receipt.logs }).filter(log =>
      getAddress(log.address) === collection.address && log.args.from === zeroAddress && getAddress(log.args.to) === address);
    if (receipt.status !== 'success' || new Set(minted.map(log => log.args.tokenId)).size !== amount) {
      return { phase: 'unverified', hash } as const;
    }
    return { phase: 'success', hash } as const;
  }

  return { address, client, verify, prepare, status, history, readOnly: info.isReadOnly, threshold: info.threshold };
}

export type SafeSession = Awaited<ReturnType<typeof connectSafe>>;
