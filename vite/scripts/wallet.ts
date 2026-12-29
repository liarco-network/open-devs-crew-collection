import {
  createConfig, getConnection, getConnectors, injected, reconnect,
  watchConnection, watchConnectors,
} from '@wagmi/core';
import { custom } from 'viem';
import { mainnet } from 'viem/chains';
import { useEffect, useState } from 'react';

// Extension calls use getConnectorClient. Never fall back to a public RPC.
export const config = createConfig({
  chains: [mainnet],
  connectors: [injected()],
  multiInjectedProviderDiscovery: true,
  ...(typeof window === "undefined" ? { storage: null } : {}),
  transports: {
    [mainnet.id]: custom({
      request: async () => { throw new Error('Select an injected wallet first'); },
    }),
  },
});

let restored = false;

export function useWallet() {
  const [mounted, setMounted] = useState(false);
  const [connection, setConnection] = useState(() => getConnection(config));
  const [connectors, setConnectors] = useState(() => getConnectors(config));
  useEffect(() => {
    if (window.parent !== window) return;
    setMounted(true);
    const stopConnection = watchConnection(config, { onChange: setConnection });
    const stopConnectors = watchConnectors(config, { onChange: setConnectors });
    setConnection(getConnection(config));
    setConnectors(getConnectors(config));
    if (!restored) {
      restored = true;
      void reconnect(config);
    }
    return () => { stopConnection(); stopConnectors(); };
  }, []);
  const announced = connectors.filter(c => c.id !== 'injected');
  return { connection, connectors: !mounted ? [] : announced.length ? announced : connectors };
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
