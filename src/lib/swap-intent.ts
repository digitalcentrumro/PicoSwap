/**
 * Swap by sentence: turns one typed sentence ("swap 0.5 eth to usdc on base", "buy $50 of sol", "sell half my usdc on
 * arbitrum for eth") into the swap form's fields. Pure (no network, no AI), so it runs in the browser first and on the
 * server before any model call. It only fills in what the sentence says: it never picks a token, a chain or an amount,
 * and the user still checks and signs in the swap panel.
 *
 * Also holds the validator for the AI's answer (`intentFromAi`), so both paths produce the same shape.
 */

export type IntentChain = { id: number; name: string; aliases?: readonly string[] };
export type IntentSide = { chainId?: number; chainName?: string; symbol?: string; address?: string };
/** token = a number of tokens; usd = a dollar value; fraction = a share of the balance (0–1]; max = the whole balance. */
export type AmountKind = 'token' | 'usd' | 'fraction' | 'max';
export type SwapIntent = {
  sell: IntentSide;
  buy: IntentSide;
  /** Decimal string ("0.5", "50"); for fraction, the share (0.5 = half); absent for max. */
  amount?: string;
  amountKind?: AmountKind;
  /** Which token the amount is counted in: 'sell' (exact input, the default) or 'buy' ("buy 10 SOL", "buy $50 of SOL"). */
  amountSide?: 'sell' | 'buy';
};
export type IntentParse =
  | { ok: true; intent: SwapIntent }
  | { ok: false; reason: 'empty' | 'advice' | 'unknown-chain' | 'unread'; chain?: string };

/** Relay ids of the chains people name most; used when the caller passes no chain list. */
export const DEFAULT_INTENT_CHAINS: readonly IntentChain[] = [
  { id: 1, name: 'Ethereum' }, { id: 10, name: 'Optimism' }, { id: 56, name: 'BNB' }, { id: 130, name: 'Unichain' },
  { id: 137, name: 'Polygon' }, { id: 146, name: 'Sonic' }, { id: 324, name: 'zkSync Era' }, { id: 999, name: 'HyperEVM' },
  { id: 1337, name: 'Hyperliquid' }, { id: 8453, name: 'Base' }, { id: 42161, name: 'Arbitrum' }, { id: 43114, name: 'Avalanche' },
  { id: 59144, name: 'Linea' }, { id: 534352, name: 'Scroll' }, { id: 8253038, name: 'Bitcoin' }, { id: 792703809, name: 'Solana' },
];

/** Everyday names for chains → Relay chain id. Only used where a chain is expected ("on …", "from …"). */
const CHAIN_ALIASES: Record<string, number> = {
  eth: 1, ether: 1, ethereum: 1, mainnet: 1, ethmainnet: 1, ethereummainnet: 1,
  op: 10, optimism: 10, opmainnet: 10,
  bsc: 56, bnb: 56, bnbchain: 56, bnbsmartchain: 56, binance: 56, binancesmartchain: 56,
  polygon: 137, matic: 137, poly: 137, polygonpos: 137,
  arb: 42161, arbitrum: 42161, arbitrumone: 42161, arbi: 42161,
  avax: 43114, avalanche: 43114, avalanchec: 43114, avalanchecchain: 43114,
  sol: 792703809, solana: 792703809,
  btc: 8253038, bitcoin: 8253038,
  hyperevm: 999, hyperliquidevm: 999,
  hyperliquid: 1337, hl: 1337,
  base: 8453, zksync: 324, zksyncera: 324, linea: 59144, scroll: 534352, sonic: 146, unichain: 130,
};
/** Chain aliases that are also everyday token tickers: after "to" in "from base to sol" they mean the token. */
const TOKEN_LIKE_CHAIN_WORDS = new Set(['eth', 'ether', 'sol', 'btc', 'bnb', 'avax', 'matic', 'op', 'arb', 'hl']);

/** Words for a token → its ticker. */
const TOKEN_ALIASES: Record<string, string> = {
  ether: 'ETH', ethereum: 'ETH', bitcoin: 'BTC', solana: 'SOL', dollar: 'USDC', dollars: 'USDC', usd: 'USDC', bucks: 'USDC',
};

const VERBS = new Set(['swap', 'convert', 'exchange', 'trade', 'change', 'turn', 'buy', 'sell', 'get', 'purchase', 'bridge', 'move']);
const BUY_VERBS = new Set(['buy', 'get', 'purchase']);
const BRIDGE_VERBS = new Set(['bridge', 'move']);
const FILLER_START = new Set(['please', 'pls', 'plz', 'can', 'could', 'would', 'you', 'u', 'i', "i'd", 'id', "i'm", 'want', 'wanna', 'like', 'to', 'lets', "let's", 'just', 'hey', 'quickly', 'me', 'need']);
const SIDE_FILLERS = new Set(['my', 'the', 'of', 'worth', 'some', 'a', 'an', 'balance', 'token', 'tokens', 'coin', 'coins', 'it', 'all-of']);
const CHAIN_KEYWORDS = new Set(['on', 'from', 'via', 'over']);
const NOT_A_SYMBOL = new Set([...SIDE_FILLERS, ...CHAIN_KEYWORDS, 'to', 'for', 'into', 'with', 'using', 'and', 'in', 'half', 'all', 'max', 'everything', 'chain', 'network']);

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SYMBOL = /^[a-z0-9][a-z0-9._-]{0,14}$/i;
const NUMBER = /^(\d+(?:\.\d+)?|\.\d+)(k|m)?$/i;

/** "should I buy…", "what to buy", predictions: the parser never answers these (and they never reach the AI). */
const ADVICE = /\b(should i|shall i|what should|what (?:coin|token)s? (?:to|should)|what to (?:buy|sell)|which (?:coin|token)|best (?:coin|token)|recommend|worth (?:buying|it)|good (?:buy|investment|time)|predict|prediction|price target|going to (?:pump|moon|go up|rise|dump|crash)|will \S+(?: \S+)? (?:go up|go down|pump|moon|rise|fall|dump|crash))\b/i;

const normKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Decimal string without float noise: "1.50" → "1.5", ".5" → "0.5". */
function cleanDecimal(value: string) {
  let out = value.startsWith('.') ? `0${value}` : value;
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  out = out.replace(/^0+(?=\d)/, '');
  return out;
}

/** "1.5k" → "1500". Plain numbers keep their exact digits. Null for zero or nonsense. */
export function parseNumber(word: string): string | null {
  const match = NUMBER.exec(word);
  if (!match) return null;
  let value = cleanDecimal(match[1]!);
  const suffix = match[2]?.toLowerCase();
  if (suffix) {
    const scaled = Number(value) * (suffix === 'k' ? 1e3 : 1e6);
    if (!Number.isFinite(scaled)) return null;
    value = cleanDecimal(scaled.toFixed(6));
  }
  return Number(value) > 0 ? value : null;
}

function fractionString(share: number) {
  return cleanDecimal(share.toFixed(4));
}

/** Resolves a chain name to one of `chains` (names, aliases, everyday names). Null when unknown. */
export function resolveChain(text: string, chains: readonly IntentChain[] = DEFAULT_INTENT_CHAINS, options: { tokenWordsAreChains?: boolean } = {}): IntentChain | null {
  let key = normKey(text);
  if (!key) return null;
  if (options.tokenWordsAreChains === false && TOKEN_LIKE_CHAIN_WORDS.has(key)) return null;
  for (const chain of chains) {
    if (normKey(chain.name) === key || chain.aliases?.some((alias) => normKey(alias) === key)) return chain;
  }
  key = key.replace(/(mainnet|network|chain)$/, '') || key;
  for (const chain of chains) {
    if (normKey(chain.name) === key || chain.aliases?.some((alias) => normKey(alias) === key)) return chain;
  }
  const aliasId = CHAIN_ALIASES[key];
  return aliasId === undefined ? null : chains.find((chain) => chain.id === aliasId) ?? null;
}

/** A token word → { symbol } or { address }. Null when it can't be a token. */
export function tokenFromWord(word: string): Pick<IntentSide, 'symbol' | 'address'> | null {
  const raw = word.replace(/^\$(?=[a-z])/i, '');
  if (EVM_ADDRESS.test(raw)) return { address: raw };
  if (SOLANA_ADDRESS.test(raw) && /\d/.test(raw) && /[a-z]/.test(raw) && /[A-Z]/.test(raw)) return { address: raw };
  const lower = raw.toLowerCase();
  if (TOKEN_ALIASES[lower]) return { symbol: TOKEN_ALIASES[lower] };
  if (NOT_A_SYMBOL.has(lower) || !SYMBOL.test(raw) || /^\d+(\.\d+)?$/.test(raw)) return null;
  return { symbol: raw.toUpperCase() };
}

type ParsedSide = {
  token?: Pick<IntentSide, 'symbol' | 'address'>;
  chain?: IntentChain;
  unknownChain?: string;
  amount?: string;
  amountKind?: AmountKind;
};

/** Splits "0.5eth" → "0.5 eth", "50$" → "$50"; drops sentence punctuation; keeps address case. */
function words(text: string) {
  return text
    .normalize('NFKC')
    .replace(/[→⇒➜➔]|->|=>/g, ' to ')
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1')
    .replace(/[,;!?"“”()]+/g, ' ')
    .replace(/\.+(?=\s|$)/g, ' ')
    .replace(/(^|\s)(\d+(?:\.\d+)?|\.\d+)\s*\$(?=\s|$)/g, '$1$$$2')
    .replace(/(^|\s)(\d+(?:\.\d+)?|\.\d+)([kKmM]?)(%|[a-zA-Z]{2,})(?=\s|$)/g, (_m, lead: string, num: string, suffix: string, rest: string) => {
      // "1.5k" stays one number; "0.5eth" → "0.5 eth"; "50usd" → "50 usd"; "25%" → "25 %".
      if (rest === '%') return `${lead}${num}${suffix} %`;
      return `${lead}${num}${suffix} ${rest}`;
    })
    .split(/\s+/)
    .filter(Boolean);
}

function parseAmount(list: string[]): { amount?: string; amountKind?: AmountKind; rest: string[]; bad?: boolean } {
  const lower = list.map((w) => w.toLowerCase());
  let i = 0;
  while (i < lower.length && (lower[i] === 'a' || lower[i] === 'one' || lower[i] === 'my' || lower[i] === 'the') && i < 2) i += 1;
  const first = lower[i];
  if (first === undefined) return { rest: list };
  const take = (n: number, out: { amount?: string; amountKind?: AmountKind; bad?: boolean }) => ({ ...out, rest: list.slice(i + n) });
  if (first === 'half') return take(1, { amount: '0.5', amountKind: 'fraction' });
  if (first === 'quarter') return take(1, { amount: '0.25', amountKind: 'fraction' });
  if (first === 'third') return take(1, { amount: fractionString(1 / 3), amountKind: 'fraction' });
  if (['all', 'max', 'everything', 'entire', 'whole'].includes(first)) return take(1, { amountKind: 'max' });
  if (i > 0) return { rest: list.slice(i) };
  const dollar = /^\$(.+)$/.exec(first);
  if (dollar) {
    const amount = parseNumber(dollar[1]!);
    return amount ? take(1, { amount, amountKind: 'usd' }) : take(1, { bad: true });
  }
  const amount = parseNumber(first);
  if (!amount) return { rest: list };
  const next = lower[1];
  if (next === '%' || next === 'percent' || next === 'pct') {
    const share = Number(amount) / 100;
    return share > 0 && share <= 1 ? take(2, { amount: fractionString(share), amountKind: 'fraction' }) : take(2, { bad: true });
  }
  if (next && ['usd', 'dollar', 'dollars', 'bucks'].includes(next) && list.length > 2) return take(2, { amount, amountKind: 'usd' });
  return take(1, { amount, amountKind: 'token' });
}

function parseSide(list: string[], chains: readonly IntentChain[]): ParsedSide | null {
  const side: ParsedSide = {};
  let rest = [...list];
  // Trailing "on base", "from arbitrum one", "on bnb chain".
  for (let i = rest.length - 2; i >= 0; i -= 1) {
    const keyword = rest[i]!.toLowerCase();
    const inWord = keyword === 'in';
    if (!CHAIN_KEYWORDS.has(keyword) && !inWord) continue;
    const chain = resolveChain(rest.slice(i + 1).filter((w) => w.toLowerCase() !== 'the').join(' '), chains);
    if (chain) { side.chain = chain; rest = rest.slice(0, i); break; }
    if (!inWord && rest.length - i - 1 <= 3) { side.unknownChain = rest.slice(i + 1).join(' ').slice(0, 30); rest = rest.slice(0, i); break; }
  }
  const amount = parseAmount(rest);
  if (amount.bad) return null;
  if (amount.amountKind) { side.amountKind = amount.amountKind; if (amount.amount) side.amount = amount.amount; }
  rest = amount.rest.filter((w) => !SIDE_FILLERS.has(w.toLowerCase()));
  if (rest.length > 1) return null;
  if (rest.length === 1) {
    const token = tokenFromWord(rest[0]!);
    if (!token) return null;
    side.token = token;
  }
  return side;
}

const sideOut = (parsed: ParsedSide | undefined): IntentSide => ({
  ...(parsed?.chain ? { chainId: parsed.chain.id, chainName: parsed.chain.name } : {}),
  ...(parsed?.token ?? {}),
});

/** One sentence → the swap form's fields, or why not. */
export function parseSwapIntent(text: string, chains: readonly IntentChain[] = DEFAULT_INTENT_CHAINS): IntentParse {
  const sentence = String(text ?? '').trim().slice(0, 200);
  if (!sentence) return { ok: false, reason: 'empty' };
  if (ADVICE.test(sentence)) return { ok: false, reason: 'advice' };
  let list = words(sentence);
  let start = 0;
  while (start < list.length && FILLER_START.has(list[start]!.toLowerCase()) && !VERBS.has(list[start]!.toLowerCase())) start += 1;
  list = list.slice(start);
  const hasVerb = VERBS.has(list[0]?.toLowerCase() ?? '');
  const verb = hasVerb ? list[0]!.toLowerCase() : 'swap';
  if (hasVerb) list = list.slice(1);
  if (!list.length) return { ok: false, reason: 'unread' };

  const isBuy = BUY_VERBS.has(verb);
  const connectors = isBuy ? ['with', 'using', 'for', 'from'] : ['to', 'for', 'into', 'with'];
  // "buy sol from base" is a chain, not the token paid with: only split on "from" when what follows isn't a chain.
  let cut = -1;
  for (let i = 1; i < list.length; i += 1) {
    const word = list[i]!.toLowerCase();
    if (!connectors.includes(word)) continue;
    if (word === 'from' && resolveChain(list.slice(i + 1).join(' '), chains)) continue;
    cut = i;
    break;
  }
  // Without a verb, only "x to y" reads as a swap ("pepe" alone could mean either side).
  if (!hasVerb && cut < 0) return { ok: false, reason: 'unread' };
  const left = cut < 0 ? list : list.slice(0, cut);
  const right = cut < 0 ? [] : list.slice(cut + 1);
  const leftSide = parseSide(left, chains);
  if (!leftSide) return { ok: false, reason: 'unread' };

  let rightSide: ParsedSide | null = right.length ? parseSide(right, chains) : {};
  // Bridging: "bridge 100 usdc from base to arbitrum", "swap usdc from base to solana" (target is only a chain).
  const leftHadFrom = left.some((w) => w.toLowerCase() === 'from');
  if (!isBuy && right.length && (BRIDGE_VERBS.has(verb) || leftHadFrom)) {
    const target = resolveChain(right.filter((w) => !['the', 'chain', 'network'].includes(w.toLowerCase())).join(' '), chains, { tokenWordsAreChains: BRIDGE_VERBS.has(verb) });
    if (target && leftSide.token) rightSide = { token: leftSide.token, chain: target };
  }
  if (!rightSide) return { ok: false, reason: 'unread' };

  const [sellSide, buySide] = isBuy ? [rightSide, leftSide] : [leftSide, rightSide];
  const unknown = sellSide.unknownChain ?? buySide.unknownChain;
  if (unknown) return { ok: false, reason: 'unknown-chain', chain: unknown };
  if (!sellSide.token && !buySide.token) return { ok: false, reason: 'unread' };
  // "swap 0.5 eth to usdc on base": the closing chain names the network for both sides.
  if (!sellSide.chain && buySide.chain && !isBuy && !leftHadFrom) sellSide.chain = buySide.chain;
  if (isBuy && !buySide.chain && sellSide.chain) buySide.chain = sellSide.chain;

  const intent: SwapIntent = { sell: sideOut(sellSide), buy: sideOut(buySide) };
  const sellAmount = sellSide.amountKind ? sellSide : null;
  const buyAmount = buySide.amountKind && buySide.amountKind !== 'max' && buySide.amountKind !== 'fraction' ? buySide : null;
  const amount = sellAmount ?? buyAmount;
  if (amount?.amountKind) {
    intent.amountKind = amount.amountKind;
    if (amount.amount) intent.amount = amount.amount;
    intent.amountSide = amount === sellAmount ? 'sell' : 'buy';
  }
  return { ok: true, intent };
}

/* ---------- The AI's answer, checked the same way ---------- */

const AMOUNT_KINDS: readonly AmountKind[] = ['token', 'usd', 'fraction', 'max'];
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function aiSide(raw: unknown, chains: readonly IntentChain[]): IntentSide {
  if (!isRecord(raw)) return {};
  const out: IntentSide = {};
  if (typeof raw.chain === 'string') {
    // Only chains the app knows; anything else is left for the user to pick.
    const chain = resolveChain(raw.chain.slice(0, 40), chains);
    if (chain) { out.chainId = chain.id; out.chainName = chain.name; }
  }
  const word = typeof raw.address === 'string' && raw.address ? raw.address : typeof raw.symbol === 'string' ? raw.symbol : '';
  const token = word ? tokenFromWord(word.trim().slice(0, 64)) : null;
  if (token) Object.assign(out, token);
  return out;
}

/**
 * The model's JSON → a SwapIntent, or null when it isn't one ({"unknown":true}, no token, or malformed). Chains and
 * tokens pass the same checks as the parser's; amounts must be positive decimals (fractions in (0, 1]).
 */
export function intentFromAi(raw: unknown, chains: readonly IntentChain[] = DEFAULT_INTENT_CHAINS): SwapIntent | null {
  if (!isRecord(raw) || raw.unknown === true || raw.kind === 'unknown') return null;
  const intent: SwapIntent = { sell: aiSide(raw.sell, chains), buy: aiSide(raw.buy, chains) };
  if (!intent.sell.symbol && !intent.sell.address && !intent.buy.symbol && !intent.buy.address) return null;
  const kind = AMOUNT_KINDS.find((k) => k === raw.amountKind);
  if (kind === 'max') {
    intent.amountKind = 'max';
  } else if (kind) {
    const amount = parseNumber(String(raw.amount ?? '').trim());
    if (amount && (kind !== 'fraction' || Number(amount) <= 1)) { intent.amountKind = kind; intent.amount = amount; }
  }
  if (intent.amountKind) intent.amountSide = raw.amountSide === 'buy' && intent.amountKind !== 'max' && intent.amountKind !== 'fraction' ? 'buy' : 'sell';
  return intent;
}
