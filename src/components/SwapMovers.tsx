import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import MoversBar, { MoverLetter, type Mover } from './MoversBar';
import type { SwapMover, SwapMovers as Movers } from '../server/movers';
import { embeddedMovers } from '../lib/movers';

/**
 * The Swap page's movers bar (owner, 4 Dec 2026): best and worst performing tokens across PicoSwap's main networks
 * (/api/movers). It starts from the list the server wrote into the page, so it is full on the first frame. A click loads
 * the token as the Buy token in the ticket.
 */
export type MoverToken = { chainId: number; address: string; name: string; symbol: string; decimals: number; logoURI: string };

/** The token's picture, or its first letter when it has none or the picture doesn't load. */
function TokenIcon({ src, symbol }: { src: string | null; symbol: string }) {
  const [broken, setBroken] = useState(false);
  return src && !broken ? <img src={src} alt="" width="16" height="16" loading="lazy" onError={() => setBroken(true)} /> : <MoverLetter symbol={symbol} />;
}

const toMover = (item: SwapMover): Mover => ({
  key: `${item.chainId}:${item.address}`,
  symbol: item.symbol,
  change: item.change,
  title: `Buy ${item.symbol}`,
  icon: <TokenIcon src={item.logo} symbol={item.symbol} />,
});

export default function SwapMovers({ onPick }: { onPick: (token: MoverToken) => void }) {
  const initial = embeddedMovers().swap;
  const movers = useQuery({
    queryKey: ['picoswap', 'movers'],
    queryFn: async () => (await fetch('/api/movers')).json() as Promise<Movers>,
    // The server's first fill takes about a minute: ask again soon while it is empty, then every 5 minutes.
    refetchInterval: (query) => (query.state.data?.at ? 5 * 60_000 : 20_000),
    staleTime: 60_000,
    ...(initial ? { initialData: initial, initialDataUpdatedAt: Date.now() } : {}),
  });
  const all = [...(movers.data?.best ?? []), ...(movers.data?.worst ?? [])];
  const pick = (key: string) => {
    const item = all.find((entry) => `${entry.chainId}:${entry.address}` === key);
    if (item) onPick({ chainId: item.chainId, address: item.address, name: item.name, symbol: item.symbol, decimals: item.decimals, logoURI: item.logo ?? '' });
  };
  return <MoversBar label="Token movers" best={(movers.data?.best ?? []).map(toMover)} worst={(movers.data?.worst ?? []).map(toMover)} onPick={pick} />;
}
