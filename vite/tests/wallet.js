// Inject into a fresh isolated browser context before navigation. No external transport.
function installWallet({ selectors, legacy = false }) {
  const account = '0x' + '1'.repeat(40);
  const hash = '0x' + 'a'.repeat(64);
  const replacementHash = '0x' + 'd'.repeat(64);
  const blockHash = '0x' + 'b'.repeat(64);
  const state = window.mock = {
    block: 32, chain: '0x1', approved: false, outcome: 'pending', sent: [], errors: [],
    funds: '0xde0b6b3a7640000', supply: 427, price: '10000000000000000',
  };
  function original() {
    const { to, data, value } = state.sent[0];
    return { hash, from: account, to, input: data, value, nonce: state.dropped === 'unseen' ? '0x1' : '0x7',
      blockNumber: null, type: '0x2' };
  }
  function replacement(blockNumber) {
    const tx = { ...original(), hash: replacementHash, blockNumber, blockHash };
    if (state.replacement === 'cancelled') Object.assign(tx, { to: account, input: '0x', value: '0x0' });
    if (state.replacement === 'replaced') tx.input = '0x1234';
    return tx;
  }
  const events = new Map();
  const provider = {
    on(name, handler) {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(handler);
      return this;
    },
    removeListener(name, handler) { events.get(name)?.delete(handler); return this; },
    emit(name, value) { events.get(name)?.forEach(fn => fn(value)); },
    async request({ method, params }) {
      switch (method) {
        case 'eth_accounts': return state.approved ? [account] : [];
        case 'eth_chainId': return state.chain;
        case 'net_version': return String(Number(state.chain));
        case 'eth_blockNumber': return '0x' + (state.block++).toString(16);
        case 'eth_getTransactionCount': return '0x1';
        case 'eth_getTransactionByHash':
          state.lookups = (state.lookups ?? 0) + 1;
          if (state.dropped && (state.dropped === 'unseen' || state.lookups > 1)) return null;
          return original();
        case 'eth_getTransactionBySenderAndNonce':
          state.lookup = params;
          if (state.dropped === 'late') return null;
          if (state.dropped === 'block') throw Object.assign(new Error('Unsupported method'), { code: -32601 });
          return replacement('0x20');
        case 'eth_getBlockByNumber': {
          const tx = replacement(params[0]);
          state.scanned = true;
          return { number: params[0], hash: blockHash, transactions: state.replacement ? [tx] : [] };
        }
        case 'eth_getBalance': return state.funds;
        case 'wallet_requestPermissions':
        case 'eth_requestAccounts':
          if (!state.approved) await new Promise(resolve => { state.approve = resolve; });
          state.approved = true;
          return method === 'eth_requestAccounts' ? [account] :
            [{ parentCapability: 'eth_accounts', caveats: [{ value: [account] }] }];
        case 'wallet_revokePermissions': state.approved = false; return null;
        case 'wallet_switchEthereumChain':
          state.chain = params[0].chainId;
          provider.emit('chainChanged', state.chain);
          return null;
        case 'eth_call': {
          const name = selectors[params[0].data.slice(0, 10)];
          if (name === 'mint') return '0x';
          const result = { MAX_BATCH_SIZE: 5, TOKEN_PRICE: state.price,
            MAX_SUPPLY: 10000, totalSupply: state.supply, balanceOf: 2 }[name];
          if (result !== undefined) return '0x' + BigInt(result).toString(16).padStart(64, '0');
          break;
        }
        case 'wallet_sendTransaction':
          throw Object.assign(new Error('Unsupported wallet method'), { code: -32601 });
        case 'eth_sendTransaction':
          state.sent.push(params[0]);
          return new Promise((resolve, reject) => {
            state.send = () => resolve(hash);
            state.reject = () => reject(Object.assign(new Error('User rejected'), { code: 4001 }));
            state.fail = () => reject(Object.assign(new Error('Insufficient funds'), { code: -32000 }));
          });
        case 'eth_getTransactionReceipt':
          if (!state.received) await new Promise(resolve => { state.poll = resolve; });
          state.received = true;
          state.receiptQueries = (state.receiptQueries ?? 0) + 1;
          if (state.heldReceipts) {
            if (state.holdAfterLookup && !state.lookup) return null;
            (state.heldHashes ??= []).push(params[0]);
            if (state.skipFirst && state.receiptQueries === 1) return null;
            const result = await new Promise(resolve => state.heldReceipts.push(resolve));
            if (result === 'pending') return null;
            state.outcome = result;
          }
          if (state.receiptMode === 'error') throw Object.assign(new Error('RPC unavailable'), { code: -32000 });
          if (state.receiptMode === 'hang') await new Promise(resolve => state.resume = resolve);
          if (state.outcome === 'pending' || (state.replacement && params[0] !== replacementHash)) return null;
          if (params[0] === replacementHash) state.candidateReturned = true;
          return {
            transactionHash: params[0], transactionIndex: '0x0', blockHash, blockNumber: '0x20',
            from: account, to: state.sent[0].to, gasUsed: '0x5208', cumulativeGasUsed: '0x5208',
            effectiveGasPrice: '0x1', logs: [], logsBloom: '0x' + '0'.repeat(512),
            status: state.outcome === 'success' ? '0x1' : '0x0', type: '0x2', contractAddress: null,
          };
      }
      state.errors.push(method);
      throw new Error('Unsupported mock method ' + method);
    },
  };
  window.ethereum = provider;
  if (!legacy) window.addEventListener('eip6963:requestProvider', () => {
    for (const [index, name] of ['MetaMask', 'Phantom', 'Coinbase Wallet'].entries()) {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: {
        info: { name, rdns: 'test.wallet' + index, uuid: '41efed74-4a97-45d2-b070-dfa012b49e0' + index,
          icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' },
        provider,
      } }));
    }
  });
}
