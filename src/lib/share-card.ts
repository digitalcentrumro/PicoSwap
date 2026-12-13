import { inviteParam } from './invite-code';
import QRCode from 'qrcode';
import { swapOrigin } from './site';

/** Shared drawing kit for PicoSwap's 1200x630 share images (swap receipts, PicoSafety reports). */
export const CARD_W = 1200;
export const CARD_H = 630;
export const CARD_SANS = "'Instrument Sans', Inter, Arial, sans-serif";
export const CARD_MONO = "'Geist Mono', ui-monospace, Consolas, monospace";
export const CARD_COLORS = { bg: '#070b0a', text: '#eef6f2', text2: '#a2b3ab', text3: '#66776f', mint: '#a4f2ca', teal: '#3fd6c0', line: 'rgba(164, 242, 202, 0.12)' };

export type CardCtx = CanvasRenderingContext2D & { letterSpacing?: string };

export async function createCardCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d') as CardCtx | null;
  if (!ctx) throw new Error('Image generation is unavailable in this browser.');
  await Promise.all([
    document.fonts?.load(`700 44px ${CARD_SANS}`), document.fonts?.load(`600 20px ${CARD_SANS}`), document.fonts?.load(`500 14px ${CARD_MONO}`),
  ].map((loading) => loading?.catch(() => undefined)));
  return { canvas, ctx };
}

export function font(ctx: CardCtx, weight: number, size: number, mono = false) {
  ctx.font = `${weight} ${size}px ${mono ? CARD_MONO : CARD_SANS}`;
}

export function text(ctx: CardCtx, value: string, x: number, y: number, color: string, maxWidth?: number) {
  ctx.fillStyle = color;
  if (maxWidth) ctx.fillText(value, x, y, maxWidth); else ctx.fillText(value, x, y);
  return Math.min(ctx.measureText(value).width, maxWidth ?? Infinity);
}

export function pill(ctx: CardCtx, x: number, y: number, w: number, h: number, fill: string, stroke?: string) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

/** Canvas, mint aurora, fading grid and the PicoSwap logo top-left. */
export function drawCardBackground(ctx: CardCtx, accent = 'rgba(164, 242, 202, 0.16)') {
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, CARD_W, CARD_H); ctx.clip();
  ctx.fillStyle = CARD_COLORS.bg; ctx.fillRect(0, 0, CARD_W, CARD_H);
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, color); g.addColorStop(1, 'rgba(7, 11, 10, 0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, CARD_W, CARD_H);
  };
  glow(180, -60, 620, accent);
  glow(1180, 700, 560, 'rgba(63, 214, 192, 0.10)');
  const gridFade = ctx.createRadialGradient(600, 120, 40, 600, 120, 760);
  gridFade.addColorStop(0, 'rgba(164, 242, 202, 0.07)'); gridFade.addColorStop(1, 'rgba(164, 242, 202, 0)');
  ctx.strokeStyle = gridFade; ctx.lineWidth = 1;
  for (let x = 0; x <= CARD_W; x += 48) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, CARD_H); ctx.stroke(); }
  for (let y = 0; y <= CARD_H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(CARD_W, y + 0.5); ctx.stroke(); }
  ctx.restore();
  ctx.beginPath(); ctx.rect(0.5, 0.5, CARD_W - 1, CARD_H - 1); ctx.strokeStyle = 'rgba(164, 242, 202, 0.18)'; ctx.lineWidth = 1; ctx.stroke();

  ctx.save(); ctx.translate(64, 52); ctx.transform(1, 0, -0.4, 1, 0, 0); ctx.fillStyle = CARD_COLORS.mint;
  [[0, 6, 15], [7, 0, 21], [14, 10, 11]].forEach(([x, y, h]) => { ctx.beginPath(); ctx.roundRect(x + 12, y, 5, h, 3); ctx.fill(); });
  ctx.restore();
  font(ctx, 700, 25); ctx.letterSpacing = '-1.6px'; ctx.textBaseline = 'alphabetic';
  const wordWidth = text(ctx, 'picoswap', 104, 72, CARD_COLORS.text);
  text(ctx, '.xyz', 104 + wordWidth, 72, CARD_COLORS.mint);
  ctx.letterSpacing = '0px';
}

/** QR code for a link, drawn as mint modules on a dark rounded tile, with a caption underneath. */
export function drawQr(ctx: CardCtx, url: string, x: number, y: number, size: number, caption?: string) {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const pad = 14;
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 18);
  ctx.fillStyle = '#eef6f2'; ctx.fill();
  const cell = (size - pad * 2) / count;
  ctx.fillStyle = '#070b0a';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.modules.get(row, col)) ctx.fillRect(x + pad + col * cell, y + pad + row * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
  if (caption) {
    font(ctx, 600, 15); ctx.textAlign = 'center';
    text(ctx, caption, x + size / 2, y + size + 28, CARD_COLORS.text2, size + 80);
    ctx.textAlign = 'left';
  }
}

export function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not create the image.')), 'image/png'));
}

export async function copyImage(blob: Blob) {
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

/** X compose window with the text prefilled; the link goes last so X renders its preview. */
export function xIntentUrl(postText: string, url: string) {
  return `https://x.com/intent/post?text=${encodeURIComponent(postText)}&url=${encodeURIComponent(url)}`;
}

/**
 * Phones and tablets: the native share sheet, which hands the image itself to the X app.
 * Returns false on desktops (no share sheet with images there), so the caller falls back to copy + paste.
 */
export async function shareImageNatively(blob: Blob, filename: string, postText: string, url: string) {
  if (typeof navigator === 'undefined' || !navigator.share || !window.matchMedia?.('(pointer: coarse)').matches) return false;
  const file = new File([blob], filename, { type: 'image/png' });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file], text: `${postText}\n${url}` });
    return true;
  } catch (error) {
    // The person closed the share sheet: that's a finished share flow, not a reason to open X.
    return error instanceof DOMException && error.name === 'AbortError';
  }
}

export function downloadImage(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

/** The signed-in wallet's referral link, if it has a referral profile. */
export async function loadReferralLink(): Promise<string | null> {
  try {
    const response = await fetch('/api/referrals', { cache: 'no-store' });
    if (!response.ok) return null;
    const ref = inviteParam((await response.json())?.profile);
    return ref ? `${swapOrigin()}/swap?ref=${ref}` : null;
  } catch {
    return null;
  }
}

export const shortLink = (url: string) => url.replace(/^https:\/\//, '');
