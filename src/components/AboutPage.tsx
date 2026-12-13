import { SWAP_FEES } from '../lib/fee-rules';
import { REPOSITORY_URL } from '../lib/repository';

/**
 * /about: what PicoSwap is, what it costs and why you can trust it. Few words, numbers first.
 * Styles: styles/page-about.css (canvas + thin lines, no cards; mint only on the main action).
 */
const STANDARD_FEE_TEXT = `${SWAP_FEES.otherBps / 100}%`;
const MAJORS_FEE_TEXT = `${SWAP_FEES.majorBps / 100}%`;

const PARTS = [
  {
    href: '/', name: 'Swap',
    line: 'Tokens on 50+ networks, from the wallets you already use.',
    items: ['Swap and bridge on 50+ networks', 'Limit orders and DCA', 'Buy crypto by card'],
    cta: 'Start a swap',
  },
  {
    href: '/picosafety', name: 'Research',
    line: 'Check a token and follow what wallets do before you trade.',
    items: ['PicoSafety risk score', 'Watchlist and Tracker', 'Portfolio across chains'],
    cta: 'Check a token',
  },
];

const TRUST: Array<{ title: string; text: string; href: string; external?: boolean }> = [
  { title: 'Open source', text: 'Every line of the app is public under the MIT License.', href: REPOSITORY_URL, external: true },
  { title: 'Non-custodial', text: 'You sign every trade. The app never holds funds or asks for a seed phrase.', href: '/docs/trust-and-security/security' },
  { title: 'Audited rails', text: 'Swaps and orders run on Relay, CoW Protocol and Jupiter.', href: '/docs/trading/swaps' },
  { title: 'Plain-English docs', text: 'Fees, safety checks and security, explained.', href: '/docs' },
];

const FAQ: Array<[string, string]> = [
  ['Does PicoSwap hold my funds?', 'No. You sign every trade from your own wallet. Swaps run through Relay (0x or Jupiter when they pay more), Limit and DCA through CoW Protocol and Jupiter.'],
  ['What does a swap cost?', `Bridges and stablecoin swaps are free. Major pairs cost ${MAJORS_FEE_TEXT}, everything else ${STANDARD_FEE_TEXT}. Example: $1,000 USDC to ETH on Base costs $0.50. Whoever runs an instance sets these fees.`],
  ['Can I run my own copy?', 'Yes. The code is open source under the MIT License. The README explains the setup and the provider keys you need.'],
];

export default function AboutPage() {
  return (
    <article className="about-page">
      <header className="about-hero">
        <p className="about-kicker">Open source</p>
        <h1>Swap from your own wallet</h1>
        <p className="about-lede">Swap any token on 50+ networks, with safety checks before you buy. You sign everything; the app never holds your funds.</p>
        <div className="about-actions">
          <a className="primary-button" href="/">Start a swap</a>
          <a className="about-link" href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer">View the source <span aria-hidden="true">→</span></a>
        </div>
      </header>

      <dl className="about-numbers">
        <div><dt>Swap fee</dt><dd className="num">{STANDARD_FEE_TEXT}</dd><small>{MAJORS_FEE_TEXT} majors · 0% bridges and stablecoins</small></div>
        <div><dt>Networks</dt><dd className="num">50+</dd><small>Solana, Base, Arbitrum and more</small></div>
        <div><dt>License</dt><dd className="num">MIT</dd><small>free to use, change and self-host</small></div>
      </dl>

      <section className="about-section" aria-labelledby="about-sites">
        <h2 id="about-sites">What you can do</h2>
        <div className="about-sites">
          {PARTS.map((item) => (
            <div key={item.name} className="about-site">
              <h3>{item.name}</h3>
              <p>{item.line}</p>
              <ul>{item.items.map((line) => <li key={line}>{line}</li>)}</ul>
              <a className="about-link" href={item.href}>{item.cta} <span aria-hidden="true">→</span></a>
            </div>
          ))}
        </div>
      </section>

      <section className="about-section" aria-labelledby="about-trust">
        <h2 id="about-trust">Check it yourself</h2>
        <ul className="about-trust">
          {TRUST.map((item) => (
            <li key={item.title}>
              <a href={item.href} {...(item.external || item.href.startsWith('/docs') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                <strong>{item.title}</strong>
                <span>{item.text}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="about-section" aria-labelledby="about-faq">
        <h2 id="about-faq">Common questions</h2>
        <div className="about-faq">
          {FAQ.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
        <a className="about-link" href="/docs/help/faq" target="_blank" rel="noopener noreferrer">All questions <span aria-hidden="true">→</span></a>
      </section>
    </article>
  );
}
