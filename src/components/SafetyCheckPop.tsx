import { useEffect, useRef, useState } from 'react';
import ChainLogo, { chainLogoById } from './ChainLogo';
import { APP_MARKET_CHAIN_IDS, getAppChainLabel, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';

/**
 * The PicoSafety check form (desktop frame): chains with their logos on the left; the token address and Check on the
 * right. The PicoSafety page shows it centred before a check (the menu link opens that page; there is no pop-up).
 */
const CHAINS = [...APP_MARKET_CHAIN_IDS];
const FIRST_EVM = CHAINS.find((id) => id !== RELAY_SOLANA_CHAIN_ID) ?? 1;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Chains with their logos on the left, the token address and Check on the right. */
export function SafetyCheckForm({ chainIcon, onCheck, busy = false, initialChainId = RELAY_SOLANA_CHAIN_ID, initialAddress = '' }: {
  chainIcon: (chainId: number) => string | undefined;
  onCheck: (chainId: number, address: string) => void;
  busy?: boolean;
  initialChainId?: number;
  initialAddress?: string;
}) {
  const [chainId, setChainId] = useState<number>(initialChainId);
  const [address, setAddress] = useState(initialAddress);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  /** A pasted address picks the matching chain family (0x… → EVM, base58 → Solana); the exact EVM chain stays yours. */
  function change(value: string) {
    setAddress(value);
    const text = value.trim();
    if (EVM_ADDRESS.test(text) && chainId === RELAY_SOLANA_CHAIN_ID) setChainId(FIRST_EVM);
    else if (SOLANA_ADDRESS.test(text) && chainId !== RELAY_SOLANA_CHAIN_ID) setChainId(RELAY_SOLANA_CHAIN_ID);
  }
  const token = address.trim();
  const ready = token.length >= 32 && !busy;

  return (
      <form className="safety-pop" onSubmit={(event) => { event.preventDefault(); if (ready) onCheck(chainId, token); }}>
        <div className="safety-pop-chains" role="radiogroup" aria-label="Chain">
          {CHAINS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={chainId === id} onClick={() => { setChainId(id); input.current?.focus(); }}>
              <ChainLogo src={chainIcon(id) ?? chainLogoById(id)} name={getAppChainLabel(id)} className="safety-pop-logo" />
              <span>{getAppChainLabel(id)}</span>
            </button>
          ))}
        </div>
        <div className="safety-pop-main">
          <h2 id="safety-pop-title">PicoSafety</h2>
          <p>Paste a token address. Get a 0–100 safety score before you trade. Higher is safer.</p>
          <label className="safety-pop-field">
            <span>Token address on {getAppChainLabel(chainId)}</span>
            <input ref={input} value={address} onChange={(event) => change(event.target.value)} placeholder={chainId === RELAY_SOLANA_CHAIN_ID ? 'Paste a Solana token address' : 'Paste a 0x… token address'}
              maxLength={64} spellCheck={false} autoComplete="off" />
          </label>
          <button type="submit" className="primary-button safety-pop-check" disabled={!ready}>{busy ? 'Checking…' : 'Check'}</button>
        </div>
      </form>
  );
}
