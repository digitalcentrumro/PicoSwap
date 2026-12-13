import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useToast } from './ToastProvider';
import SharePasteHint, { postCardToX, type PasteState } from './SharePasteHint';
import { track } from '../lib/analytics';
import { CARD_COLORS, CARD_H, CARD_W, canvasToBlob, copyImage, createCardCanvas, downloadImage, drawCardBackground, drawQr, font, loadReferralLink, shortLink, text } from '../lib/share-card';
import '../styles/page-profile.css';
import { publicUrl } from '../lib/site';

/**
 * PicoSwap Wrapped 2026 (/wrapped): a short story of the connected wallets' year (swaps from PicoSwap's own ledger),
 * then a share card with the wallet's invite QR (/api/wrapped).
 */

type Wrapped = {
  year: number; volumeUsd: number; swaps: number; chains: string[]; topToken: { symbol: string; usd: number } | null;
  feesPaidUsd: number; savedVsMetaMaskUsd: number;
  bestSwap: { from: string; to: string; usd: number; at: string } | null; firstSwapAt: string | null;
};

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** The year's headline. */
const tradedUsd = (w: Wrapped) => w.volumeUsd;
const tradedLine = (w: Wrapped) => plural(w.swaps, 'swap', 'swaps');

const money = (value: number) => value >= 10_000
  ? `$${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: value >= 100 ? 0 : 2 }).format(value);

type Slide = { eyebrow: string; big: string; line: string };

function slidesFor(w: Wrapped): Slide[] {
  const first = w.firstSwapAt ? new Date(w.firstSwapAt).toLocaleDateString([], { month: 'long', day: 'numeric' }) : null;
  const slides: Slide[] = [
    { eyebrow: `Your ${w.year} on PicoSwap`, big: money(tradedUsd(w)), line: `traded in ${tradedLine(w)}${first ? `, starting ${first}` : ''}.` },
  ];
  if (!w.swaps) return slides;
  return [...slides,
    { eyebrow: 'Chains', big: String(Math.max(1, w.chains.length)), line: w.chains.length ? `${w.chains.slice(0, 6).join(', ')}${w.chains.length > 6 ? ' and more' : ''}.` : 'chain so far.' },
    w.bestSwap
      ? { eyebrow: 'Your biggest swap', big: money(w.bestSwap.usd), line: `${w.bestSwap.from} → ${w.bestSwap.to}${w.topToken ? `. Most traded: ${w.topToken.symbol}.` : '.'}` }
      : { eyebrow: 'Most traded', big: w.topToken?.symbol ?? '—', line: 'Your favourite token this year.' },
    { eyebrow: 'Saved vs MetaMask', big: money(w.savedVsMetaMaskUsd), line: `You paid ${money(w.feesPaidUsd)} in PicoSwap fees. MetaMask charges 0.875%.` },
  ];
}

async function drawWrappedCard(w: Wrapped, link: string, isReferral: boolean) {
  const { canvas, ctx } = await createCardCanvas();
  drawCardBackground(ctx);
  font(ctx, 700, 15); ctx.letterSpacing = '2.6px';
  text(ctx, `PICOSWAP WRAPPED ${w.year}`, 64, 150, CARD_COLORS.mint, 700);
  ctx.letterSpacing = '-3px'; font(ctx, 700, 86);
  text(ctx, money(tradedUsd(w)), 64, 250, CARD_COLORS.text, 760);
  ctx.letterSpacing = '0px'; font(ctx, 600, 24);
  text(ctx, `traded in ${tradedLine(w)}`, 64, 296, CARD_COLORS.text2, 760);
  const stats: Array<[string, string]> = [
    ...(w.swaps ? [['SAVED VS METAMASK', money(w.savedVsMetaMaskUsd)] as [string, string]] : []),
    ...(w.swaps ? [[w.bestSwap ? 'BIGGEST SWAP' : 'TOP TOKEN', w.bestSwap ? money(w.bestSwap.usd) : (w.topToken?.symbol ?? '—')] as [string, string]] : []),
  ].slice(0, 3);
  stats.forEach(([label, value], index) => {
    const x = 64 + index * 250;
    font(ctx, 700, 12); ctx.letterSpacing = '2px'; text(ctx, label, x, 400, CARD_COLORS.text3, 230); ctx.letterSpacing = '0px';
    font(ctx, 700, 34); text(ctx, value, x, 442, CARD_COLORS.text, 230);
  });
  ctx.beginPath(); ctx.moveTo(64, 520.5); ctx.lineTo(860, 520.5); ctx.strokeStyle = CARD_COLORS.line; ctx.stroke();
  font(ctx, 600, 22);
  text(ctx, isReferral ? 'Join PicoSwap with my link' : 'Swap any token on 50+ chains from your own wallet.', 64, 566, CARD_COLORS.text, 780);
  font(ctx, 500, 17, true);
  text(ctx, shortLink(link), 64, 596, CARD_COLORS.mint, 780);
  drawQr(ctx, link, CARD_W - 64 - 220, 160, 220, isReferral ? 'Scan to join' : new URL(publicUrl('/')).host);
  void CARD_H;
  return canvasToBlob(canvas);
}

/** Wallet model v3: Wrapped covers the wallets connected on this device (up to 6), once one of them is proven. */
export default function WrappedCard({ wallets, signedIn, onSignIn, signInLabel = 'Connect' }: { wallets: string[]; signedIn: boolean; onSignIn?: () => void; signInLabel?: string }) {
  const notify = useToast();
  const reduce = useReducedMotion();
  // `soon`: the server answered that Wrapped isn't available (no longer happens since 28 Nov; kept for old servers).
  const [state, setState] = useState<{ signedIn: boolean; wrapped: Wrapped | null; soon?: boolean } | null>(null);
  const [step, setStep] = useState(0);
  const [image, setImage] = useState<{ blob: Blob; url: string; link: string; isReferral: boolean } | null>(null);
  const [paste, setPaste] = useState<PasteState>(null);

  const walletsKey = wallets.slice(0, 6).join(',');
  useEffect(() => {
    if (!signedIn) { setState({ signedIn: false, wrapped: null }); return; }
    let active = true;
    setState(null);
    setStep(0);
    setImage(null);
    const query = walletsKey ? `?wallets=${encodeURIComponent(walletsKey)}` : '';
    void fetch(`/api/wrapped${query}`, { cache: 'no-store' }).then((r) => r.json().catch(() => null)).then((data) => { if (active) setState(data && 'signedIn' in data ? data : data?.available === false ? { signedIn: true, wrapped: null, soon: true } : { signedIn: true, wrapped: null }); }).catch(() => { if (active) setState({ signedIn: true, wrapped: null }); });
    return () => { active = false; };
  }, [signedIn, walletsKey]);

  const wrapped = state?.wrapped ?? null;
  const slides = wrapped ? slidesFor(wrapped) : [];
  const onCard = Boolean(wrapped) && step >= slides.length;

  // Auto-advance through the story (4.5 s a step); any tap takes over.
  useEffect(() => {
    if (!wrapped || onCard || reduce) return;
    const timer = window.setTimeout(() => setStep((s) => s + 1), 4500);
    return () => window.clearTimeout(timer);
  }, [wrapped, onCard, step, reduce]);

  useEffect(() => {
    if (!onCard || !wrapped || image) return;
    let cancelled = false;
    track('share_card_opened', { kind: 'wrapped' });
    void (async () => {
      const referral = await loadReferralLink();
      const link = referral ?? publicUrl('/wrapped');
      const blob = await drawWrappedCard(wrapped, link, Boolean(referral));
      if (!cancelled) setImage({ blob, url: URL.createObjectURL(blob), link, isReferral: Boolean(referral) });
    })().catch(() => notify('Couldn’t make the image. Try again.', 'error'));
    return () => { cancelled = true; };
  }, [onCard, wrapped, image, notify]);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  if (!state) return <section className="wr-page" aria-busy="true"><div className="wr-story"><span className="spinner" /></div></section>;
  if (!state.signedIn) {
    return <section className="wr-page"><div className="wr-story"><div className="wr-slide"><p className="eyebrow">PicoSwap Wrapped</p><h1 className="wr-big">Your year</h1><p className="wr-line">Connect to see your year on PicoSwap.</p>{onSignIn && <button type="button" className="primary-button" onClick={onSignIn}>{signInLabel}</button>}</div></div></section>;
  }
  if (state.soon) {
    return <section className="wr-page"><div className="wr-story"><div className="wr-slide"><p className="eyebrow">PicoSwap Wrapped</p><h1 className="wr-big">15 Dec</h1><p className="wr-line">Your year on PicoSwap opens on 15 December.</p></div></div></section>;
  }
  if (!wrapped || wrapped.swaps === 0) {
    return <section className="wr-page"><div className="wr-story"><div className="wr-slide"><p className="eyebrow">PicoSwap Wrapped</p><h1 className="wr-big">Not yet</h1><p className="wr-line">Your Wrapped appears after your first swap this year.</p><a className="primary-button" href="/">Go to Swap</a></div></div></section>;
  }

  const postText = `My ${wrapped.year} on PicoSwap: ${money(tradedUsd(wrapped))} traded in ${tradedLine(wrapped)}${wrapped.swaps ? `, ${money(wrapped.savedVsMetaMaskUsd)} saved vs MetaMask` : ''} 🧾`;
  async function postToX() {
    if (!image) return;
    const outcome = await postCardToX(image.blob, 'picoswap-wrapped.png', postText, image.link);
    setPaste(outcome === 'shared' ? null : outcome);
    track('share_card_shared', { kind: 'wrapped', target: 'x', referral: image.isReferral });
  }
  async function copy() {
    if (!image) return;
    try { await copyImage(image.blob); notify('Image copied. Paste it into your post.', 'success'); } catch { notify('Your browser blocked copying. Use Download instead.', 'error'); }
  }

  return (
    <section className="wr-page" aria-labelledby="wr-title">
      <h1 id="wr-title" className="visually-hidden">PicoSwap Wrapped {wrapped.year}</h1>
      {!onCard ? <>
        <div className="wr-story" onClick={() => setStep((s) => Math.min(slides.length, s + 1))}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={step} className="wr-slide"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, filter: 'blur(8px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -18, filter: 'blur(6px)' }}
              transition={{ type: 'spring', stiffness: 180, damping: 22 }}>
              <p className="eyebrow">{slides[step].eyebrow}</p>
              <p className="wr-big num">{slides[step].big}</p>
              <p className="wr-line">{slides[step].line}</p>
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="wr-steps" role="group" aria-label="Story steps">
          {[...slides, null].map((_, index) => <button key={index} type="button" aria-label={index === slides.length ? 'Share card' : `Step ${index + 1}`} aria-current={index === step ? 'step' : undefined} onClick={() => setStep(index)} />)}
        </div>
        <div className="wr-nav">
          <button type="button" className="primary-button" onClick={() => setStep((s) => s + 1)}>{step === slides.length - 1 ? 'Make my card' : 'Next'}</button>
          <button type="button" className="text-button" onClick={() => setStep(slides.length)}>Skip to card</button>
        </div>
      </> : <>
        <motion.div className="wr-card" initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 22 }} style={{ aspectRatio: `${CARD_W} / ${CARD_H}` }}>
          {image ? <img src={image.url} alt={`PicoSwap Wrapped ${wrapped.year} card`} /> : <div className="skeleton" />}
        </motion.div>
        <SharePasteHint state={paste} filename="picoswap-wrapped.png" />
        <div className="wr-nav">
          <button type="button" className="primary-button" disabled={!image} onClick={() => void postToX()}>Post on X</button>
          <button type="button" className="text-button" disabled={!image} onClick={() => void copy()}>Copy image</button>
          <button type="button" className="text-button" disabled={!image} onClick={() => image && downloadImage(image.blob, 'picoswap-wrapped.png')}>Download</button>
          <button type="button" className="text-button" onClick={() => { setStep(0); }}>Watch again</button>
        </div>
      </>}
    </section>
  );
}
