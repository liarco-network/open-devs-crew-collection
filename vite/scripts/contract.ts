import { parseAbi } from 'viem';

// Public subset of OpenDevsCrew (NftToken and ERC721A).
export const collection = {
  address: '0x5BfBf78d81CD7d255dFA44d9f568375131361775',
  abi: parseAbi([
    'function TOKEN_PRICE() view returns (uint256)',
    'function MAX_SUPPLY() view returns (uint256)',
    'function MAX_BATCH_SIZE() view returns (uint8)',
    'function totalSupply() view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function mint(uint256) payable',
  ]),
} as const;
