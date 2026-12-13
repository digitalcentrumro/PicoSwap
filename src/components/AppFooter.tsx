import type { MouseEvent, ReactNode } from 'react';
import { Integrations } from './Integrations';
import { WORKSPACE_ROUTES, type WorkspaceTab } from './AppHeader';
import { REPOSITORY_URL } from '../lib/repository';

function InternalLink({ tab, label, onNavigate, icon, className }: { tab: WorkspaceTab; label: string; onNavigate: (tab: WorkspaceTab) => void; icon?: ReactNode; className?: string }) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(tab);
  }

  return <a href={WORKSPACE_ROUTES[tab]} onClick={follow} className={className}>{icon}{label}</a>;
}

export default function AppFooter({ onNavigate }: { onNavigate: (tab: WorkspaceTab) => void }) {
  return (
    <footer className="site-footer">
      {/* Powered by opens the footer on every page and screen size. */}
      <Integrations />
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <a className="footer-logo" href="/" onClick={(event) => { event.preventDefault(); onNavigate('swap'); }} aria-label="PicoSwap home">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <span>picoswap<span className="brand-dot">.xyz</span></span>
          </a>
          <p>Open-source swaps from your own wallet. You sign everything; the app never holds your funds.</p>
          <div className="footer-socials" role="group" aria-label="Source code links">
            <a className="icon-button" href={REPOSITORY_URL} target="_blank" rel="noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49v-1.7c-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.89 1.57 2.34 1.12 2.91.85.09-.66.35-1.12.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.3 9.3 0 0 1 12 6.84c.85 0 1.7.12 2.5.34 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.94-2.34 4.8-4.57 5.06.36.32.68.94.68 1.9v2.81c0 .27.18.6.69.49A10.1 10.1 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z" /></svg>
            </a>
            <a className="icon-button" href={`${REPOSITORY_URL}/issues`} target="_blank" rel="noreferrer" aria-label="Report a bug on GitHub" title="Report a bug">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 3 2 2m6-2-2 2M9 9V8a3 3 0 0 1 6 0v1M12 10v10M3 9l4 2m-4 4h4m-3 5 4-2m13-9-4 2m4 4h-4m3 5-4-2" /><rect x="7" y="9" width="10" height="12" rx="5" /></svg>
            </a>
          </div>
        </div>

        <nav className="site-footer-column" aria-label="Products">
          <h2>Products</h2>
          <div className="site-footer-split">
            <div>
              <InternalLink tab="swap" label="Swap" onNavigate={onNavigate} />
              <InternalLink tab="watchlist" label="Watchlist" onNavigate={onNavigate} />
            </div>
            <div>
              <InternalLink tab="picosafety" label="PicoSafety" onNavigate={onNavigate} />
              <InternalLink tab="portfolio" label="Portfolio" onNavigate={onNavigate} />
              <InternalLink tab="tracker" label="Tracker" onNavigate={onNavigate} />
            </div>
          </div>
        </nav>

        <nav className="site-footer-column" aria-label="Resources">
          <h2>Resources</h2>
          <InternalLink tab="about" label="About" onNavigate={onNavigate} />
          <a href="/docs" target="_blank" rel="noreferrer">Docs</a>
          <a href="/docs/help/faq" target="_blank" rel="noreferrer">FAQ</a>
          <a href={REPOSITORY_URL} target="_blank" rel="noreferrer">GitHub</a>
        </nav>

      </div>
      <div className="site-footer-bottom">
        <span className="site-footer-copy">PicoSwap · <a href={`${REPOSITORY_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">MIT License</a></span>
        {/* The protocols the app runs on, each linking its own public audits. The app holds no funds and has no contracts
            of its own, so these are the ones that matter. */}
        <p className="footer-audited">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></svg>
          <span>Built on audited rails</span>
          <a href="https://docs.relay.link/security/contract-audits" target="_blank" rel="noreferrer"><img className="footer-audited-logo" src="/integrations/relay-mark.svg" alt="" width="14" height="14" loading="lazy" />Relay</a>
          <a href="https://github.com/cowprotocol/contracts/tree/main/audits" target="_blank" rel="noreferrer"><img className="footer-audited-logo" src="/integrations/cow-mark.png" alt="" width="14" height="14" loading="lazy" />CoW</a>
          <a href="https://docs.privy.io/security" target="_blank" rel="noreferrer"><img className="footer-audited-logo" src="/integrations/privy-mark.svg" alt="" width="14" height="14" loading="lazy" />Privy SOC 2</a>
        </p>
      </div>
    </footer>
  );
}

