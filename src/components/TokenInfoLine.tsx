import { useEffect, useState } from 'react';
import '../styles/ai.css';

/**
 * "What is this token": two or three plain sentences from the token's own listing (/api/ai/token-info, generated once
 * per token and cached for everyone). Renders nothing while loading or when there is nothing to say.
 */
type Props = { chainId: number | string; address: string; className?: string };
type Answer = { text: string | null; ai: boolean };

const seen = new Map<string, Answer>();

export default function TokenInfoLine({ chainId, address, className }: Props) {
  const key = `${chainId}:${address}`;
  const [answer, setAnswer] = useState<Answer | null>(() => seen.get(key) ?? null);

  useEffect(() => {
    if (!address || chainId === '' || chainId == null) { setAnswer(null); return; }
    const known = seen.get(key);
    if (known) { setAnswer(known); return; }
    setAnswer(null);
    const controller = new AbortController();
    fetch(`/api/ai/token-info?chain=${encodeURIComponent(String(chainId))}&address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: Answer | null) => {
        if (!body || typeof body.text !== 'string' || !body.text) return;
        const value = { text: body.text, ai: Boolean(body.ai) };
        if (seen.size > 300) seen.clear();
        seen.set(key, value);
        setAnswer(value);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [key, chainId, address]);

  if (!answer?.text) return null;
  return <p className={`ai-token-info${className ? ` ${className}` : ''}`}>{answer.text}</p>;
}
