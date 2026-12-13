import { motion } from 'motion/react';

const spring = { type: 'spring', stiffness: 260, damping: 26 } as const;

export type TradeProduct = 'swap' | 'limit' | 'dca';

/** The three Swap products stay together in the trading panel. */
export function TradeProductTabs({ mode, onMode, only, group }: { mode: TradeProduct; onMode: (mode: TradeProduct) => void;
  /** Show only these (Recent Runners: DCA exists on Solana only). */
  only?: TradeProduct[];
  /** A second set of tabs on another page gets its own light, so the two never animate into each other. */
  group?: string }) {
  const products: Array<{ id: TradeProduct; label: string }> = ([
    { id: 'swap', label: 'Swap' },
    { id: 'limit', label: 'Limit' },
    { id: 'dca', label: 'DCA' },
  ] as Array<{ id: TradeProduct; label: string }>).filter((product) => !only || only.includes(product.id));
  return (
    <nav className="trade-product-tabs" aria-label="Trade product">
      {products.map((product) => (
        <button key={product.id} type="button" aria-pressed={mode === product.id} onClick={() => { if (mode !== product.id) onMode(product.id); }}>
          <span>{product.label}</span>
          {mode === product.id && <motion.i layoutId={group ? `trade-product-tab-light-${group}` : 'trade-product-tab-light'} className="trade-product-tab-light" transition={spring} aria-hidden="true" />}
        </button>
      ))}
    </nav>
  );
}
