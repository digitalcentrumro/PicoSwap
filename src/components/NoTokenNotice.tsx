import { NO_TOKEN_BANNER, NO_TOKEN_LONG, NO_TOKEN_SHORT } from '../lib/no-token';

/** Warning shown wherever someone might meet a fake "PicoSwap" token. */
export default function NoTokenNotice({ compact = false, banner = false, className = '' }: { compact?: boolean; banner?: boolean; className?: string }) {
  return (
    <div className={`no-token-notice${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`} role="note">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4.5M12 17.5h.01" /></svg>
      <span>{banner ? NO_TOKEN_BANNER : compact ? NO_TOKEN_SHORT : NO_TOKEN_LONG}</span>
    </div>
  );
}
