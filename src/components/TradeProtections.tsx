/**
 * "Protections" at the bottom of the trading panels (owner, 29 Nov 2026: users should see they are protected). Each
 * badge appears only where it is true for this trade (mev-protection notes, 29 Nov):
 *  - Limit orders on CoW chains: front-running and MEV protection (batch auctions), and no gas to place or cancel.
 * Icon + a few words, no boxes; the detail is in each one's tooltip.
 */
type Badge = { id: string; label: string; tip: string };

const SHIELD = 'M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Z M8.8 12.2l2.2 2.2 4.3-4.4';

export function limitProtections(cowChain: boolean): Badge[] {
  return cowChain ? [
    { id: 'frontrun', label: 'Front-running protection', tip: 'Orders are settled in batch auctions by CoW Protocol: nobody can jump ahead of yours.' },
    { id: 'mev', label: 'MEV protection', tip: 'Orders are signed messages, never public transactions, so they can’t be sandwiched.' },
    { id: 'gasless', label: 'No gas to place or cancel', tip: 'Placing and cancelling an order is a signature, not a transaction.' },
  ] : [
    { id: 'price', label: 'Your price or better', tip: 'The order fills only at your price or better.' },
  ];
}

export default function TradeProtections({ badges }: { badges: Badge[] }) {
  if (!badges.length) return null;
  return (
    <section className="trade-protections" aria-label="Protections">
      <h3>Protections</h3>
      <ul>
        {badges.map((badge) => (
          <li key={badge.id} title={badge.tip}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={SHIELD} /></svg>
            <span>{badge.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
