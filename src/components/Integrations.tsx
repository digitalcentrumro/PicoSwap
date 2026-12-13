import { useLayoutEffect, useRef, useState, type CSSProperties, useEffect } from 'react';

/** Everything PicoSwap runs on that a user would recognise (Kamino and Spark removed 4 Dec 2026 with Earn). Logos are shown in one colour (white, or black in light
 *  theme). Names without a logo file show as the name alone. */
/** `official`: the brand's own one-colour files (white for dark theme, black for light), shown as they are, without the filter. */
const integrations: { name: string; role: string; logo?: string; wordmark?: boolean; href?: string; official?: { dark: string; light: string }; lead?: string }[] = [
  { name: 'Relay', role: 'Swap routing', logo: 'relay.svg', wordmark: true },
  { name: 'Privy', role: 'Wallets and sign-in' },
  { name: 'WalletConnect', role: 'Wallet connections', logo: 'walletconnect.svg' },
  { name: 'Jupiter', role: 'Solana limit orders, DCA and best-price routes', logo: 'jupiter-mark.png' },
  { name: 'CoW Protocol', role: 'Gasless limit orders', logo: 'cow-mark.png' },
  { name: 'Alchemy', role: 'Blockchain RPC and wallet alerts', logo: 'alchemy.svg' },
  { name: 'Helius', role: 'Solana data and wallet alerts', logo: 'helius.svg', wordmark: true },
  { name: 'GoPlus', role: 'Token security data', logo: 'goplus-mark.png' },
  { name: 'Zerion', role: 'Portfolio data', logo: 'zerion-mark.png' },
  { name: 'DEX Screener', role: 'Market data', logo: 'dexscreener.jpeg' },
  // CoinGecko's attribution guide for its market data (market caps of BTC and chains' own coins): the CoinGecko logo
  // from its Brand Kit (CG-Wordmark-2 white, CG-Wordmark-1 black), unmodified, linked, with the words beside it.
  { name: 'CoinGecko', role: 'Data provided by CoinGecko', wordmark: true,
    official: { dark: 'coingecko-white.svg', light: 'coingecko-black.svg' }, lead: 'Data provided by',
    href: 'https://www.coingecko.com?utm_source=picoswap&utm_medium=referral' },
  // CoinGecko's attribution guide: the GeckoTerminal logo, linked to the source of the data (the CoinGecko API).
  // Logos from CoinGecko's Brand Kit (GT-Wordmark-1 white, GT-Wordmark-3 black), unmodified.
  { name: 'GeckoTerminal', role: 'On-chain data provided by GeckoTerminal', wordmark: true,
    official: { dark: 'geckoterminal-white.svg', light: 'geckoterminal-black.svg' }, lead: 'On-chain data provided by',
    href: 'https://www.coingecko.com/en/api?utm_source=picoswap&utm_medium=referral' },
];

/** Wordmark files' own sizes: the strip sets their height, and the browser keeps their width before they load (no jump). */
const WORDMARK_SIZE: Record<string, [number, number]> = {
  'relay.svg': [447, 101], 'helius.svg': [190, 40],
  'coingecko-white.svg': [1000, 203], 'coingecko-black.svg': [1000, 203],
  'geckoterminal-white.svg': [1000, 143], 'geckoterminal-black.svg': [1000, 143],
};
const sized = (file: string) => WORDMARK_SIZE[file] ? { width: WORDMARK_SIZE[file][0], height: WORDMARK_SIZE[file][1] } : {};

function IntegrationItem({ name, role, logo, wordmark, href, official, lead, hidden = false }: (typeof integrations)[number] & { hidden?: boolean }) {
  const content = <>
    {lead && <span className="integration-lead">{lead}</span>}
    {official && <>
      <img src={`/integrations/${official.dark}`} alt="" {...sized(official.dark)} loading="lazy" className="integration-wordmark is-official on-dark" />
      <img src={`/integrations/${official.light}`} alt="" {...sized(official.light)} loading="lazy" className="integration-wordmark is-official on-light" />
    </>}
    {logo && (logo.endsWith('.jpeg')
      ? <span className="dex-logo" aria-hidden="true" />
      : <img src={`/integrations/${logo}`} alt="" {...(wordmark ? sized(logo) : { width: 22, height: 18 })} loading="lazy" className={wordmark ? 'integration-wordmark' : 'integration-mark'} />)}
    {!wordmark && !official && <span>{name}</span>}
  </>;
  const label = hidden ? undefined : `${name}, ${role}`;
  return (
    <li aria-hidden={hidden || undefined}>
      {href
        ? <a className="integration-item is-link" href={href} target="_blank" rel="noopener noreferrer" title={role} aria-label={label} tabIndex={hidden ? -1 : undefined}>{content}</a>
        : <span className="integration-item" title={role} role={label ? 'img' : undefined} aria-label={label}>{content}</span>}
    </li>
  );
}

/** "Powered by" strip: a slow, seamless marquee of what PicoSwap is built on (GeckoTerminal links out, as its attribution asks). The list repeats
 *  as often as needed to fill the strip, then the whole set runs twice so the loop never shows an empty gap. */
export function Integrations() {
  const marquee = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLUListElement>(null);
  const [repeat, setRepeat] = useState(1);
  useLayoutEffect(() => {
    const box = marquee.current;
    const list = track.current;
    if (!box || !list) return;
    const fit = () => {
      const items = [...list.children].slice(0, integrations.length) as HTMLElement[];
      if (!items.length) return;
      const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
      const oneList = items.reduce((sum, item) => sum + item.getBoundingClientRect().width + gap, 0);
      if (oneList <= 0) return;
      // The strip's width never depends on its content (contain: inline-size), and copies are capped, so this can't feed itself.
      const next = Math.min(6, Math.max(1, Math.ceil(box.clientWidth / oneList)));
      setRepeat((current) => (current === next ? current : next));
    };
    fit();
    const images = [...list.querySelectorAll('img')];
    images.forEach((img) => img.addEventListener('load', fit));
    const resize = new ResizeObserver(fit);
    resize.observe(box);
    return () => {
      images.forEach((img) => img.removeEventListener('load', fit));
      resize.disconnect();
    };
  }, []);
  // Phones with reduced motion: the strip stands still and swipes, so it starts in the middle of the list (logos on
  // both sides). Desktop always runs the loop.
  useLayoutEffect(() => {
    const el = marquee.current;
    if (!el || !window.matchMedia('(prefers-reduced-motion: reduce) and (max-width: 860px)').matches) return;
    let touched = false;
    const center = () => { if (!touched) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; };
    const stop = () => { touched = true; };
    center();
    const images = [...el.querySelectorAll('img')];
    images.forEach((img) => img.addEventListener('load', center));
    el.addEventListener('pointerdown', stop, { passive: true });
    el.addEventListener('wheel', stop, { passive: true });
    return () => {
      images.forEach((img) => img.removeEventListener('load', center));
      el.removeEventListener('pointerdown', stop);
      el.removeEventListener('wheel', stop);
    };
  }, []);
  // The strip only moves while it is on screen (it starts when it scrolls into view, stops when it leaves), and stops
  // while it's hovered or focused, so a logo can be read and clicked. Paused off-screen, it costs nothing.
  useEffect(() => {
    const el = marquee.current;
    if (!el || typeof IntersectionObserver === 'undefined') { el?.setAttribute('data-running', ''); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) el.setAttribute('data-running', ''); else el.removeAttribute('data-running');
    }, { threshold: 0.2 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const set = Array.from({ length: repeat }, (_, round) => integrations.map((item) => ({ ...item, key: `${item.name}-${round}`, hidden: round > 0 }))).flat();
  return (
    <section className="integrations" aria-labelledby="integrations-title">
      <h2 id="integrations-title">Powered by</h2>
      <div className="integration-marquee" ref={marquee}>
        <ul className="integration-track" ref={track} style={{ '--marquee-time': `${60 * repeat}s` } as CSSProperties}>
          {set.map(({ key, ...item }) => <IntegrationItem key={key} {...item} />)}
          {set.map(({ key, ...item }) => <IntegrationItem key={`${key}-loop`} {...item} hidden />)}
        </ul>
      </div>
    </section>
  );
}
