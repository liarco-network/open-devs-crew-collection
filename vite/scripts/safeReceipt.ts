import { getAddress, parseAbi, parseEventLogs, zeroAddress, type Address, type TransactionReceipt } from 'viem';
import { collection } from './contract.ts';

const transfers = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)']);

export function confirmsMint(receipt: TransactionReceipt, address: Address, amount: number) {
  if (receipt.status !== 'success') return false;
  const minted = parseEventLogs({ abi: transfers, logs: receipt.logs }).filter(log =>
    getAddress(log.address) === collection.address && log.args.from === zeroAddress && getAddress(log.args.to) === address);
  return new Set(minted.map(log => log.args.tokenId)).size === amount;
}
