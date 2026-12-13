import { playSound } from '../lib/sound';
import { SafetyCheckForm } from './SafetyCheckPop';
import { SafetyRating, type ScoreBand } from './ScoreGauge';
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { APP_MARKET_CHAIN_IDS, getAppChainLabel, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';
import type { SafetyFactor } from '../lib/safety-score';
import { useToast } from './ToastProvider';
import { drawQr, loadReferralLink, shortLink } from '../lib/share-card';
import { track } from '../lib/analytics';
import NoTokenNotice from './NoTokenNotice';
import { looksLikePicoToken } from '../lib/no-token';
import { COW_CHAIN_IDS } from '../lib/cow-orders';
import { DcaIcon, LimitIcon, TradeIcon } from './TradeIcons';
import { publicUrl, swapOrigin } from '../lib/site';

type SignalMarket = { name: string; symbol: string; logoUrl: string | null; priceUsd: number | null; marketCapUsd: number | null; liquidityUsd: number | null; volume24hUsd: number | null; buys24h: number | null; sells24h: number | null; priceChange24h: number | null; pairCreatedAt: number | null; pairUrl: string | null; socials: Array<{ type: string; url: string }>; websites: string[] };
type SignalData = {
  chainId: number; address: string; summary: string;
  market: SignalMarket | null;
  security: { status: 'available' | 'unavailable' | 'not-covered'; score: number | null; coverage: number; confidence: 'high' | 'partial' | 'low' | 'unavailable'; source: string[]; risks: Array<{ label: string; severity: 'high' | 'medium' | 'info' }>; facts: Array<{ label: string; value: string }>; factors: SafetyFactor[]; capReason: string | null; checks?: { run: number; passed: number } };
  updatedAt: string;
};

const chainIds = [...APP_MARKET_CHAIN_IDS];
const chainName = (id: number) => getAppChainLabel(id);
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const scorePoints = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(1);
const tokenPriceFormatters: Record<number, Intl.NumberFormat> = {
  2: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 }),
  4: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 4 }),
  6: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 6 }),
};
function tokenPrice(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return 'Price unavailable';
  if (value > 0 && value < 0.000001) return '<$0.000001';
  const maxFractionDigits = value >= 1 ? 2 : value >= 0.01 ? 4 : 6;
  return tokenPriceFormatters[maxFractionDigits].format(value);
}

/** A risk flag's short name for the share card; the report page keeps the full wording. */
function shortFlag(label: string) {
  const tax = label.match(/^(Buy|Sell|Transfer) tax reported at ([\d.]+%)/);
  if (tax) return `${tax[1]} tax ${tax[2]}`;
  const names: Array<[RegExp, string]> = [
    [/honeypot/i, 'Honeypot'], [/not be purchasable/i, "Can't buy"], [/unable to sell/i, 'Sell limits'], [/airdrop scam/i, 'Airdrop scam'],
    [/change (holder )?token balances/i, 'Balance control'], [/hidden owner/i, 'Hidden owner'], [/ownership may be reclaimed/i, 'Ownership reclaim'],
    [/blacklist/i, 'Blacklist'], [/rug-pull/i, 'Rug-pull signal'], [/tagged as malicious/i, 'Malicious authority'], [/set to frozen/i, 'Frozen accounts'],
    [/minting|mint authority/i, 'Mintable'], [/freeze authority/i, 'Freezable'], [/paused/i, 'Pausable'], [/tax (can be changed|may vary)/i, 'Changeable tax'],
    [/upgradeable proxy/i, 'Proxy contract'], [/metadata can be changed/i, 'Mutable metadata'], [/non-transferable/i, 'Non-transferable'],
    [/may be closed/i, 'Closable'], [/default account state/i, 'Account state control'], [/transfer fee settings/i, 'Changeable fee'],
    [/transfer hook/i, 'Transfer hook'], [/anti-whale limits can be changed/i, 'Changeable limits'], [/self-destruct/i, 'Self-destruct'],
    [/gas abuse/i, 'Gas abuse'], [/not verified/i, 'Unverified source'], [/counterfeit/i, 'Possible counterfeit'],
    [/token concentration/i, 'Holder concentration'], [/non-organic/i, 'Non-organic volume'],
  ];
  const named = names.find(([pattern]) => pattern.test(label));
  if (named) return named[1];
  const plain = label.replace(/\s*\(.*\)\s*/g, ' ').replace(/\s+reported$/i, '').trim();
  return plain.length > 24 ? `${plain.slice(0, 23).trimEnd()}…` : plain;
}

function signalFact(signal: SignalData, label: string) {
  return signal.security.facts.find((fact) => fact.label === label)?.value || 'Unverified';
}

function loadCardImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

const CARD_W = 1200;
const CARD_H = 630;
const CARD_SANS = "'Instrument Sans', Inter, Arial, sans-serif";
const CARD_MONO = "'Geist Mono', ui-monospace, Consolas, monospace";
const CARD_COLORS = { bg: '#070b0a', text: '#eef6f2', text2: '#a2b3ab', text3: '#66776f', mint: '#a4f2ca', teal: '#3fd6c0', line: 'rgba(164, 242, 202, 0.12)' };
const CARD_BAND_COLORS: Record<'good' | 'caution' | 'risky' | 'unknown', string> = { good: '#7ff0b4', caution: '#f6c76b', risky: '#ff8b84', unknown: '#66776f' };
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });

/** Shareable PicoSafety report image (1200x630), drawn entirely in code in the app's visual language. */
async function createSignalCard(signal: SignalData, link: string, isReferral: boolean): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser can’t make the card image.');
  const ctx = context;
  await Promise.all([
    document.fonts?.load(`700 44px ${CARD_SANS}`), document.fonts?.load(`600 20px ${CARD_SANS}`), document.fonts?.load(`500 14px ${CARD_MONO}`),
  ].map((loading) => loading?.catch(() => undefined)));
  const logoUrl = signal.market?.logoUrl ? `/api/token-image?url=${encodeURIComponent(signal.market.logoUrl)}` : null;
  const logo = logoUrl ? await loadCardImage(logoUrl) : null;

  const score = signal.security.score;
  const band = scoreBand(score);
  const bandColor = CARD_BAND_COLORS[band];
  const font = (weight: number, size: number, mono = false) => { ctx.font = `${weight} ${size}px ${mono ? CARD_MONO : CARD_SANS}`; };
  const spacing = (value: string) => { (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = value; };
  const text = (value: string, x: number, y: number, color: string, maxWidth?: number) => { ctx.fillStyle = color; if (maxWidth) ctx.fillText(value, x, y, maxWidth); else ctx.fillText(value, x, y); return Math.min(ctx.measureText(value).width, maxWidth ?? Infinity); };
  const pill = (x: number, y: number, w: number, h: number, fill: string, stroke?: string) => {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  };

  // ---- Background: canvas, aurora, fading grid, grain, band halo ----
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, CARD_W, CARD_H); ctx.clip();
  ctx.fillStyle = CARD_COLORS.bg; ctx.fillRect(0, 0, CARD_W, CARD_H);
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, color); g.addColorStop(1, 'rgba(7, 11, 10, 0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, CARD_W, CARD_H);
  };
  glow(180, -60, 620, 'rgba(164, 242, 202, 0.16)');
  glow(1180, 700, 560, 'rgba(63, 214, 192, 0.10)');
  glow(930, 250, 300, `${bandColor}24`);
  ctx.save();
  const gridFade = ctx.createRadialGradient(600, 120, 40, 600, 120, 760);
  gridFade.addColorStop(0, 'rgba(164, 242, 202, 0.07)'); gridFade.addColorStop(1, 'rgba(164, 242, 202, 0)');
  ctx.strokeStyle = gridFade; ctx.lineWidth = 1;
  for (let x = 0; x <= CARD_W; x += 48) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, CARD_H); ctx.stroke(); }
  for (let y = 0; y <= CARD_H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(CARD_W, y + 0.5); ctx.stroke(); }
  ctx.restore();
  const grain = document.createElement('canvas'); grain.width = 160; grain.height = 160;
  const grainCtx = grain.getContext('2d');
  if (grainCtx) {
    const pixels = grainCtx.createImageData(160, 160);
    for (let i = 0; i < pixels.data.length; i += 4) { const v = Math.random() * 255; pixels.data[i] = v; pixels.data[i + 1] = v; pixels.data[i + 2] = v; pixels.data[i + 3] = 14; }
    grainCtx.putImageData(pixels, 0, 0);
    const pattern = ctx.createPattern(grain, 'repeat');
    if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, CARD_W, CARD_H); }
  }
  ctx.restore();
  ctx.beginPath(); ctx.rect(0.5, 0.5, CARD_W - 1, CARD_H - 1); ctx.strokeStyle = 'rgba(164, 242, 202, 0.18)'; ctx.lineWidth = 1; ctx.stroke();

  // ---- Header: logo (three skewed bars + wordmark) ----
  ctx.save(); ctx.translate(64, 52); ctx.transform(1, 0, -0.4, 1, 0, 0); ctx.fillStyle = CARD_COLORS.mint;
  [[0, 6, 15], [7, 0, 21], [14, 10, 11]].forEach(([x, y, h]) => { ctx.beginPath(); ctx.roundRect(x + 12, y, 5, h, 3); ctx.fill(); });
  ctx.restore();
  font(700, 25); spacing('-1.6px'); ctx.textBaseline = 'alphabetic';
  const wordWidth = text('picoswap', 104, 72, CARD_COLORS.text);
  text('.xyz', 104 + wordWidth, 72, CARD_COLORS.mint);
  spacing('0px');

  // ---- Token identity ----
  const ax = 108, ay = 172, ar = 44;
  ctx.beginPath(); ctx.arc(ax, ay, ar + 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(164, 242, 202, 0.10)'; ctx.fill();
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fillStyle = '#141d1a'; ctx.fill();
  if (logo) { ctx.save(); ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(logo, ax - ar, ay - ar, ar * 2, ar * 2); ctx.restore(); }
  else { font(700, 36); ctx.textAlign = 'center'; text((signal.market?.symbol || signal.market?.name || '?').slice(0, 1).toUpperCase(), ax, ay + 13, CARD_COLORS.mint); ctx.textAlign = 'left'; }
  font(700, 46); spacing('-1.8px');
  text(signal.market?.name || 'Token report', 176, 170, CARD_COLORS.text, 560);
  spacing('0px'); font(600, 20);
  const symbolWidth = text(signal.market?.symbol ? `$${signal.market.symbol}` : 'Unlisted', 178, 206, CARD_COLORS.mint, 220);
  font(600, 14);
  const network = chainName(signal.chainId);
  const networkWidth = ctx.measureText(network).width + 26;
  pill(178 + symbolWidth + 14, 188, networkWidth, 26, 'rgba(255, 255, 255, 0.06)', 'rgba(255, 255, 255, 0.08)');
  text(network, 178 + symbolWidth + 27, 206, CARD_COLORS.text2);

  // ---- Price + 24h change ----
  font(500, 13, true); spacing('1.5px'); text('PRICE', 64, 270, CARD_COLORS.text3); spacing('0px');
  font(650, 64); spacing('-2.5px');
  const priceText = tokenPrice(signal.market?.priceUsd);
  const priceWidth = text(priceText, 62, 330, CARD_COLORS.text, 500);
  spacing('0px');
  const change = signal.market?.priceChange24h;
  if (change != null && Number.isFinite(change)) {
    const up = change >= 0;
    const changeText = `${up ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}%  24h`;
    font(700, 17); const changeWidth = ctx.measureText(changeText).width + 30;
    pill(62 + priceWidth + 20, 296, changeWidth, 36, up ? 'rgba(127, 240, 180, 0.12)' : 'rgba(255, 139, 132, 0.12)');
    text(changeText, 62 + priceWidth + 35, 320, up ? CARD_BAND_COLORS.good : CARD_BAND_COLORS.risky);
  }

  // ---- Why this score, in one compact row ----
  // The contract-check tally as a segmented bar ("9/10 checks passed"), then the flags as short names ("Mintable",
  // "Holder concentration"), red for high and amber for review, as plain text with a dot. Whatever doesn't fit the row
  // becomes "+N more", so any number of flags stays on one line and never overlaps the dial. With no flags and a weak
  // score, the checks costing the most points stand in; "No major risks" only beside a good score.
  type CardReason = { label: string; color: string };
  const flagReasons: CardReason[] = signal.security.risks.filter((risk) => risk.severity !== 'info')
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1))
    .map((risk) => ({ label: shortFlag(risk.label), color: risk.severity === 'high' ? CARD_BAND_COLORS.risky : CARD_BAND_COLORS.caution }))
    .filter((reason, index, all) => all.findIndex((other) => other.label === reason.label) === index);
  const factorReasons: CardReason[] = band === 'good' || band === 'unknown' ? [] : signal.security.factors
    .filter((factor) => factor.status !== 'safe' && factor.maxPoints - factor.points >= 1)
    .sort((a, b) => (b.maxPoints - b.points) - (a.maxPoints - a.points))
    .slice(0, 3)
    .map((factor) => ({ label: factor.status === 'unknown' ? `Unverified ${factor.label.toLowerCase()}` : `Weak ${factor.label.toLowerCase()}`, color: factor.status === 'unknown' ? CARD_BAND_COLORS.caution : bandColor }));
  const reasons = flagReasons.length ? flagReasons : factorReasons;
  const rowY = 380, rowEnd = 760;
  let x = 64;
  const tally = signal.security.checks;
  if (tally && tally.run > 0) {
    const segW = Math.max(6, Math.min(12, Math.floor(150 / tally.run) - 3)), segH = 16, segGap = 3;
    for (let i = 0; i < tally.run; i += 1) {
      ctx.beginPath(); ctx.roundRect(x + i * (segW + segGap), rowY - 13, segW, segH, 2);
      ctx.fillStyle = i < tally.passed ? CARD_BAND_COLORS.good : CARD_BAND_COLORS.risky; ctx.fill();
    }
    x += tally.run * (segW + segGap) + 9;
    font(600, 16);
    const all = tally.passed === tally.run;
    x += text(`${tally.passed}/${tally.run} checks passed`, x, rowY, all ? CARD_BAND_COLORS.good : CARD_COLORS.text) + 22;
  }
  if (!reasons.length && band === 'good') {
    font(600, 16);
    if (!(tally && tally.run > 0)) text('No major risks reported', x, rowY, CARD_BAND_COLORS.good);
  } else {
    font(600, 16);
    const moreWidth = (n: number) => ctx.measureText(`+${n} more`).width;
    for (let i = 0; i < reasons.length; i += 1) {
      const reason = reasons[i];
      const w = 14 + ctx.measureText(reason.label).width;
      const left = reasons.length - i - 1;
      // Room for this one, and for the "+N more" after it if more are waiting.
      if (x + w + (left ? 18 + moreWidth(left) : 0) > rowEnd) {
        text(`+${reasons.length - i} more`, x, rowY, CARD_COLORS.text2);
        break;
      }
      ctx.beginPath(); ctx.arc(x + 4, rowY - 5.5, 4, 0, Math.PI * 2); ctx.fillStyle = reason.color; ctx.fill();
      text(reason.label, x + 14, rowY, reason.color);
      x += w + 18;
    }
  }

  // ---- Score dial (same language as the page) ----
  const cx = 930, cy = 222, r = 124, sweep = 1.5 * Math.PI, start = 0.75 * Math.PI, ticks = 44;
  const step = sweep / ticks, gap = 0.028;
  ctx.lineWidth = 18; ctx.lineCap = 'butt';
  for (let i = 0; i < ticks; i += 1) {
    const filled = score != null && (i + 0.5) / ticks <= score / 100;
    ctx.beginPath(); ctx.arc(cx, cy, r, start + i * step + gap, start + (i + 1) * step - gap);
    ctx.strokeStyle = filled ? bandColor : 'rgba(238, 246, 242, 0.08)'; ctx.stroke();
  }
  ctx.textAlign = 'center';
  font(500, 13, true); text('0', cx + r * Math.cos(start) + 6, cy + r * Math.sin(start) + 30, CARD_COLORS.text3);
  text('100', cx + r * Math.cos(start + sweep) - 6, cy + r * Math.sin(start + sweep) + 30, CARD_COLORS.text3);
  font(500, 13, true); spacing('2px'); text('SAFETY SCORE', cx, cy - 58, CARD_COLORS.text3); spacing('0px');
  font(650, 104); spacing('-5px'); text(score == null ? '—' : String(score), cx, cy + 34, CARD_COLORS.text); spacing('0px');
  const bandLabel = { good: 'Low risk', caution: 'Caution', risky: 'High risk', unknown: 'Not rated' }[band];
  font(700, 18); const bandWidth = ctx.measureText(bandLabel).width;
  ctx.beginPath(); ctx.arc(cx - bandWidth / 2 - 10, cy + 70, 5, 0, Math.PI * 2); ctx.fillStyle = bandColor; ctx.fill();
  text(bandLabel, cx + 7, cy + 76, bandColor);
  ctx.textAlign = 'left';

  // ---- Metric strip ----
  // The strip leaves room on the right for the QR code (referral link when the sharer has one).
  const qrSize = 108;
  const sx = 64, sy = 432, sw = CARD_W - 128 - qrSize - 20, sh = 108;
  ctx.beginPath(); ctx.roundRect(sx, sy, sw, sh, 24); ctx.fillStyle = 'rgba(255, 255, 255, 0.035)'; ctx.fill();
  ctx.strokeStyle = CARD_COLORS.line; ctx.lineWidth = 1; ctx.stroke();
  const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : compactUsd.format(value);
  const metrics = [
    ['MARKET CAP', money(signal.market?.marketCapUsd)],
    ['LIQUIDITY', money(signal.market?.liquidityUsd)],
    ['24H VOLUME', money(signal.market?.volume24hUsd)],
    ['TOP 10 HOLDERS', signalFact(signal, 'Top 10 holder share')],
  ];
  const colW = sw / metrics.length;
  metrics.forEach(([label, value], index) => {
    const x = sx + index * colW + 30;
    if (index) { ctx.beginPath(); ctx.moveTo(sx + index * colW + 0.5, sy + 22); ctx.lineTo(sx + index * colW + 0.5, sy + sh - 22); ctx.strokeStyle = CARD_COLORS.line; ctx.stroke(); }
    font(500, 12, true); spacing('1.5px'); text(label, x, sy + 40, CARD_COLORS.text3); spacing('0px');
    font(650, 30); spacing('-1px'); text(value, x, sy + 80, CARD_COLORS.text, colW - 50); spacing('0px');
  });

  drawQr(ctx as never, link, CARD_W - 64 - qrSize, sy, qrSize);

  // ---- Footer ----
  font(500, 15);
  const checked = new Date(signal.updatedAt);
  text(`Screening signal, not financial advice · ${Number.isFinite(checked.getTime()) ? checked.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}`, 64, 588, CARD_COLORS.text3);
  ctx.textAlign = 'right';
  font(700, 17);
  const domain = '.xyz'; const brand = 'picoswap';
  const domainW = ctx.measureText(domain).width;
  text(domain, CARD_W - 64, 588, CARD_COLORS.mint);
  const brandW = ctx.measureText(brand).width;
  text(brand, CARD_W - 64 - domainW, 588, CARD_COLORS.text);
  font(500, 17);
  if (isReferral) {
    ctx.textAlign = 'right';
    font(600, 15);
    text(`Swaps on 50+ chains · ${shortLink(link)}`, CARD_W - 64, 610, CARD_COLORS.mint, 620);
    font(500, 17);
  }
  text(`Trade ${signal.market?.symbol ? `$${signal.market.symbol}` : 'it'} on `, CARD_W - 64 - domainW - brandW, 588, CARD_COLORS.text2);
  ctx.textAlign = 'left';

  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Couldn’t make the card image. Try again.')), 'image/png'));
}

function scoreBand(score: number | null): ScoreBand {
  if (score == null) return 'unknown';
  return score >= 75 ? 'good' : score >= 50 ? 'caution' : 'risky';
}


async function readJson<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error || 'Something went wrong. Try again.');
  return result as T;
}

export type SafetyTokenRef = { address: string; symbol: string; name: string; logo?: string };

export default function PicoSafetyPage({ onRequestHandled, request, chainIcon, onTrade, onOrder }: {
  onRequestHandled: () => void; request?: { chainId: number; address: string; nonce: number } | null; chainIcon?: (chainId: number) => string | undefined;
  /** Opens Swap with this token as the one to buy. */
  onTrade?: (chainId: number, token: SafetyTokenRef) => void;
  /** Opens Limit or DCA with this token to buy. */
  onOrder?: (mode: 'limit' | 'dca', chainId: number, token: SafetyTokenRef) => void;
}) {
  const notify = useToast();
  const [chainId, setChainId] = useState(RELAY_SOLANA_CHAIN_ID);
  const [tokenAddress, setTokenAddress] = useState('');
  const [signal, setSignal] = useState<SignalData | null>(null);
  const [signalBusy, setSignalBusy] = useState(false);
  const [shareCard, setShareCard] = useState<{ key: string; url: string; blob: Blob } | null>(null);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [shareLink, setShareLink] = useState<{ url: string; isReferral: boolean }>({ url: publicUrl('/picosafety'), isReferral: false });
  useEffect(() => {
    let cancelled = false;
    void loadReferralLink().then((url) => { if (!cancelled && url) setShareLink({ url, isReferral: true }); });
    return () => { cancelled = true; };
  }, []);


  const shareCardKey = signal ? `${signal.chainId}:${signal.address}:${signal.updatedAt}:${shareLink.url}` : '';
  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    if (!signal) { setShareCard(null); return; }
    void createSignalCard(signal, shareLink.url, shareLink.isReferral).then((blob) => {
      if (cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setShareCard({ key: shareCardKey, url: objectUrl, blob });
    }).catch(() => { if (!cancelled) setShareCard(null); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [signal, shareCardKey, shareLink]);

  /** `manual`: the visitor pressed Check, so a saved scan older than 10 minutes is refreshed. A token opened from a row
   *  shows the saved scan (kept 24 hours) at once. */
  async function scan(addressValue = tokenAddress, chainValue = chainId, manual = false) {
    setSignalBusy(true); setSignal(null);
    try {
      const query = new URLSearchParams({ chainId: String(chainValue), address: addressValue.trim(), ...(manual ? { fresh: '1' } : {}) });
      const result = await readJson<SignalData>(await fetch(`/api/signals?${query}`));
      setSignal(result);
      // A clear verdict gets its cue: reassuring for a good score, cautionary for a risky one (caution stays quiet).
      const band = scoreBand(result.security.score);
      if (band === 'good') playSound('safe');
      else if (band === 'risky') playSound('risky');
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Couldn’t check this token. Try again.', 'error'); }
    finally { setSignalBusy(false); }
  }

  async function copySignalCard(silent = false) {
    if (!shareCard || shareCard.key !== shareCardKey) return;
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Your browser can’t copy images.');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': shareCard.blob })]);
      if (!silent) notify('Image copied. Paste it into your post.', 'success');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Couldn’t copy the image. Try again.', 'error');
    }
  }

  async function shareSignalCard() {
    if (!shareCard || shareCard.key !== shareCardKey || !signal) return;
    const symbol = signal.market?.symbol ? `$${signal.market.symbol}` : signal.market?.name || 'this token';
    const file = new File([shareCard.blob], `picoswap-${(signal.market?.symbol || 'token').toLowerCase()}.png`, { type: 'image/png' });
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `PicoSwap · ${symbol}`, text: `Trade ${symbol} on PicoSwap`, url: swapOrigin() });
        setShareMenuOpen(false);
      } catch (cause) {
        if (!(cause instanceof DOMException && cause.name === 'AbortError')) notify('Couldn’t open sharing. Pick an app below.', 'error');
      }
      return;
    }
    setShareMenuOpen((open) => !open);
  }

  function shareTo(platform: 'x' | 'facebook' | 'telegram' | 'discord') {
    if (!signal) return;
    const symbol = signal.market?.symbol ? `$${signal.market.symbol}` : signal.market?.name || 'this token';
    const rating = signal.security.score == null ? 'not rated' : `${signal.security.score}/100`;
    const text = `Trade ${symbol} on PicoSwap · Safety score ${rating}`;
    // Link to this token's report so the post previews its own score card; keep the referral code if there is one.
    const tokenLink = new URL(publicUrl('/picosafety'));
    tokenLink.searchParams.set('chain', String(signal.chainId));
    tokenLink.searchParams.set('token', signal.address);
    const ref = shareLink.isReferral ? new URL(shareLink.url).searchParams.get('ref') : null;
    if (ref) tokenLink.searchParams.set('ref', ref);
    const site = tokenLink.toString();
    track('share_card_shared', { kind: 'picosafety', target: platform, referral: shareLink.isReferral });
    const target = platform === 'x' ? `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(site)}`
      : platform === 'facebook' ? `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(site)}`
      : platform === 'telegram' ? `https://t.me/share/url?url=${encodeURIComponent(site)}&text=${encodeURIComponent(text)}`
      : 'https://discord.com/app';
    window.open(target, '_blank', 'noopener,noreferrer');
    void copySignalCard(true);
    notify('Image copied. Paste it into your post.', 'success');
    setShareMenuOpen(false);
  }

  useEffect(() => {
    if (!request) return;
    setChainId(request.chainId);
    setTokenAddress(request.address);
    void scan(request.address, request.chainId);
    onRequestHandled();
  // `nonce` intentionally retriggers requests for the same token from different rows.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  const score = signal?.security.score ?? null;
  const band = scoreBand(score);
  const market = signal?.market ?? null;
  const change = market?.priceChange24h;
  const xSocials = market?.socials.filter((social) => /twitter|(^|\b)x(\b|$)/i.test(social.type) || /(^|\.)x\.com|twitter\.com/i.test(social.url)) ?? [];
  const compactUsd = (value: number | null | undefined) => value == null ? 'Unavailable' : usd.format(value);

  return (
    <section className="picosafety-page">
      {/* No top heading on the page (owner, 4 Dec 2026); the title stays for screen readers. */}
      <h1 className="visually-hidden">PicoSafety</h1>

      <section className="signal-check" aria-labelledby="signal-check-title">
        <h2 id="signal-check-title" className="visually-hidden">PicoSafety token check</h2>
        <form className="signal-search" onSubmit={(event) => { event.preventDefault(); if (!signalBusy && tokenAddress.trim()) void scan(tokenAddress, chainId, true); }}>
          <label className="signal-search-chain"><span className="visually-hidden">Chain</span><select value={chainId} onChange={(event) => setChainId(Number(event.target.value))}>{chainIds.map((id) => <option key={id} value={id}>{chainName(id)}</option>)}</select></label>
          <label className="signal-search-input">
            <span className="visually-hidden">Token address</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={tokenAddress} onChange={(event) => setTokenAddress(event.target.value)} placeholder="Paste a token address" maxLength={64} spellCheck={false} autoComplete="off" />
          </label>
          <button className="primary-button" type="submit" disabled={signalBusy || !tokenAddress.trim()}>{signalBusy ? <><span className="spinner" aria-hidden="true" />Checking…</> : 'Check token'}</button>
        </form>
        {!signal && !signalBusy && <p className="tools-disclaimer">Scored 0–100 from GoPlus, DEX Screener and on-chain checks. Higher is safer. A check that can’t run scores 0.</p>}
      </section>

      {/* Desktop frame: before a check, the page is the PicoSafety pop-up's form, centred (no dock); after one, the report
          takes the whole page and "Check another token" brings the form back. Phones keep the form above. */}
      {!signal && !signalBusy && <div className="safety-stage">
        <SafetyCheckForm key={`${chainId}`} chainIcon={chainIcon ?? (() => undefined)} initialChainId={chainId} initialAddress={tokenAddress}
          onCheck={(id, address) => { setChainId(id); setTokenAddress(address); void scan(address, id, true); }} />
      </div>}
      {signal && <button type="button" className="safety-again" onClick={() => setSignal(null)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>Check another token
      </button>}

      {signalBusy && !signal && <div className="panel signal-result signal-result-loading" role="status" aria-label="Checking token">
        <div className="signal-hero">
          {looksLikePicoToken(market?.name, market?.symbol) && <NoTokenNotice className="signal-no-token" />}
          <div className="signal-identity">
            <div className="signal-token"><span className="skeleton signal-skel-avatar" /><div><span className="skeleton signal-skel-title" /><span className="skeleton signal-skel-line" /></div></div>
            <span className="skeleton signal-skel-price" />
            <div className="signal-skel-row"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>
          </div>
          <div className="signal-score"><span className="skeleton signal-skel-gauge" /></div>
        </div>
      </div>}

      {signal && <article className="panel signal-result reveal" aria-label="Token check result">
        <header className="signal-hero" style={{ '--i': 0 } as CSSProperties}>
          <div className="signal-identity">
            <nav className="signal-share-links" aria-label="Token links">
              {market?.pairUrl && <a href={market.pairUrl} target="_blank" rel="noreferrer">View market <span aria-hidden="true">↗</span></a>}
              {market?.websites.map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer">{index === 0 ? 'Website' : `Website ${index + 1}`} <span aria-hidden="true">↗</span></a>)}
              {xSocials.map((social) => <a key={social.url} href={social.url} target="_blank" rel="noreferrer">X <span aria-hidden="true">↗</span></a>)}
            </nav>
            <div className="signal-token">
              <span className="signal-avatar" aria-hidden="true">
                <span>{(market?.symbol || market?.name || '?').slice(0, 1).toUpperCase()}</span>
                {market?.logoUrl && <img src={`/api/token-image?url=${encodeURIComponent(market.logoUrl)}`} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }} />}
              </span>
              <div>
                <h3>{market?.name || 'Token report'}</h3>
                <div className="signal-token-meta">
                  {market?.symbol && <strong>${market.symbol}</strong>}
                  <span className="chip">{chainName(signal.chainId)}</span>
                </div>
              </div>
            </div>
            <div className="signal-price">
              <strong className="num">{tokenPrice(market?.priceUsd)}</strong>
              {change != null && <span className={`chip ${change >= 0 ? 'chip-up' : 'chip-down'} num`}>{change > 0 ? '+' : ''}{change.toFixed(2)}% 24h</span>}
            </div>
            <p className="signal-address mono">{signal.address}</p>
            {market && <dl className="signal-market">
              <div><dt>Market cap</dt><dd className="num">{compactUsd(market.marketCapUsd)}</dd></div>
              <div><dt>Liquidity</dt><dd className="num">{compactUsd(market.liquidityUsd)}</dd></div>
              <div><dt>24h volume</dt><dd className="num">{compactUsd(market.volume24hUsd)}</dd></div>
              <div><dt>Pair age</dt><dd>{market.pairCreatedAt ? new Date(market.pairCreatedAt).toLocaleDateString() : 'Unavailable'}</dd></div>
              <div><dt>24h buys / sells</dt><dd className="num">{market.buys24h == null || market.sells24h == null ? 'Unavailable' : `${market.buys24h.toLocaleString()} / ${market.sells24h.toLocaleString()}`}</dd></div>
            </dl>}
          </div>
          <SafetyRating score={score} band={band} coverage={signal.security.coverage} status={signal.security.status} />
        </header>

        {signal.security.capReason && <p className="signal-score-cap" style={{ '--i': 1 } as CSSProperties}><strong>Capped at 20/100.</strong> {signal.security.capReason}</p>}

        <section className="signal-section" style={{ '--i': 2 } as CSSProperties} aria-labelledby="signal-risks-title">
          <h3 id="signal-risks-title">Risks</h3>
          {signal.security.risks.length > 0 ? <ul className="signal-risks">{signal.security.risks.map((risk) => <li className={`chip risk-${risk.severity} ${risk.severity === 'high' ? 'chip-down' : risk.severity === 'medium' ? 'chip-warn' : ''}`} key={`${risk.label}:${risk.severity}`}><span>{risk.severity === 'high' ? 'High' : risk.severity === 'medium' ? 'Review' : 'Info'}</span>{risk.label}</li>)}</ul> : <p className="signal-no-risks">No risks found. Checks that couldn’t run are not counted as safe.</p>}
        </section>

        <div className="signal-detail-grid" style={{ '--i': 3 } as CSSProperties}>
          {signal.security.facts.length > 0 && <section className="signal-section" aria-labelledby="signal-facts-title">
            <h3 id="signal-facts-title">Token details</h3>
            <dl className="signal-facts">{signal.security.facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
          </section>}
          {signal.security.factors.length > 0 && <section className="signal-section signal-score-breakdown" aria-label="Safety score breakdown">
            <div className="signal-breakdown-heading"><h3>Score breakdown</h3><small>Checks that can’t run score 0</small></div>
            <ul className="signal-factor-grid">{signal.security.factors.map((factor) => (
              <li className={`signal-factor factor-${factor.status}`} key={factor.label} title={factor.detail}>
                <div className="signal-factor-label"><strong>{factor.label}</strong><span className="num">{scorePoints(factor.points)} / {scorePoints(factor.maxPoints)}</span></div>
                <span className="signal-factor-bar" aria-hidden="true"><i style={{ '--fill': `${factor.maxPoints > 0 ? Math.max(0, Math.min(100, (factor.points / factor.maxPoints) * 100)) : 0}%` } as CSSProperties} /></span>
                <small>{factor.detail}</small>
              </li>
            ))}</ul>
          </section>}
        </div>

        {(onTrade || onOrder) && (() => {
          const token: SafetyTokenRef = { address: signal.address, symbol: market?.symbol || 'TOKEN', name: market?.name || market?.symbol || 'Token', logo: market?.logoUrl ? `/api/token-image?url=${encodeURIComponent(market.logoUrl)}` : undefined };
          const limitChain = signal.chainId === RELAY_SOLANA_CHAIN_ID || (COW_CHAIN_IDS as readonly number[]).includes(signal.chainId);
          // Their own section below the report (owner, 26 Nov), and Trade names the token ("Trade BONK").
          return (
            <section className="signal-section signal-trade" style={{ '--i': 4 } as CSSProperties} aria-labelledby="signal-trade-title">
            <h3 id="signal-trade-title">Trade {token.symbol}</h3>
            <div className="signal-actions">
              {onTrade && <button type="button" className="primary-button" onClick={() => onTrade(signal.chainId, token)}><TradeIcon />Trade {token.symbol}</button>}
              {onOrder && <button type="button" className="secondary-button" disabled={!limitChain} title={limitChain ? `Limit order to buy ${token.symbol}` : 'Limit isn’t available on this network'} onClick={() => onOrder('limit', signal.chainId, token)}><LimitIcon />Limit</button>}
              {onOrder && <button type="button" className="secondary-button" disabled={signal.chainId !== RELAY_SOLANA_CHAIN_ID} title={signal.chainId === RELAY_SOLANA_CHAIN_ID ? `DCA into ${token.symbol}` : 'DCA works for Solana tokens only'} onClick={() => onOrder('dca', signal.chainId, token)}><DcaIcon />DCA</button>}
            </div>
            </section>
          );
        })()}

        <section className="signal-section signal-share" style={{ '--i': 4 } as CSSProperties} aria-labelledby="signal-share-title">
          <div className="signal-share-copy">
            <h3 id="signal-share-title">Share this check</h3>
            <p>A card with the score and market data, ready to post.</p>
            <div className="signal-card-toolbar">
              <button className="signal-card-icon-button" type="button" title="Copy card image" aria-label="Copy card image" disabled={shareCard?.key !== shareCardKey} onClick={() => void copySignalCard()}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg><span>Copy</span></button>
              <button className="signal-card-icon-button" type="button" title="Share card" aria-label="Share card" aria-expanded={shareMenuOpen} disabled={shareCard?.key !== shareCardKey} onClick={() => void shareSignalCard()}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.7 6.6-4.4M8.7 13.3l6.6 4.4"/></svg><span>Share</span></button>
              {shareMenuOpen && <div className="signal-share-menu" role="menu" aria-label="Share token card">
                <p>Pick an app. The card image is copied so you can paste it.</p>
                <button type="button" role="menuitem" onClick={() => shareTo('x')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-4.9-6.4L6.4 22H3.2l7.3-8.4L2.8 2h6.4l4.4 5.9L18.9 2zm-1.1 18h1.7L8.3 3.9H6.5L17.8 20z"/></svg>X</button>
                <button type="button" role="menuitem" onClick={() => shareTo('facebook')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 21v-8h2.7l.4-3h-3.1V8.1c0-.9.3-1.5 1.6-1.5h1.7V3.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3V10H7.3v3h2.8v8h3.4z"/></svg>Facebook</button>
                <button type="button" role="menuitem" onClick={() => shareTo('telegram')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 3.4-3.3 16c-.2 1.1-.8 1.4-1.7.9l-4.7-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.4-4.8 8.8-8c.4-.4-.1-.6-.6-.2L6.4 13.4l-4.6-1.4c-1-.3-1-1 .2-1.5L20 3.2c.8-.3 1.9.2 1.7.2z"/></svg>Telegram</button>
                <button type="button" role="menuitem" onClick={() => shareTo('discord')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.7 5.1A18 18 0 0 0 15.3 4l-.5 1a16 16 0 0 0-5.6 0l-.5-1a18 18 0 0 0-4.4 1.1C1.5 9.2.8 13.2 1.2 17.1a18 18 0 0 0 5.4 2.7l1.2-2a11 11 0 0 1-1.9-.9l.5-.4a12.5 12.5 0 0 0 11.2 0l.5.4a12 12 0 0 1-1.9.9l1.2 2a18 18 0 0 0 5.4-2.7c.5-4.5-.8-8.5-3.1-12zM8.7 14.8c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z"/></svg>Discord</button>
              </div>}
            </div>
          </div>
          {shareCard?.key === shareCardKey
            ? <div className="signal-share-preview"><img src={shareCard.url} alt={`${market?.name || 'Token'} PicoSwap safety card`} /></div>
            : <div className="signal-card-loading skeleton" role="status"><span className="visually-hidden">Generating share card…</span></div>}
        </section>
      </article>}

    </section>
  );
}
