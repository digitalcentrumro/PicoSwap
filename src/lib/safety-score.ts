export type SafetyFactor = {
  label: string;
  points: number;
  maxPoints: number;
  status: 'safe' | 'risk' | 'partial' | 'unknown';
  detail: string;
  coveredPoints: number;
};

type MarketSignals = {
  liquidityUsd?: number | null;
  volume24hUsd?: number | null;
  pairCreatedAt?: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
};

type ScoreResult = {
  score: number | null;
  coverage: number;
  confidence: 'high' | 'partial' | 'low' | 'unavailable';
  factors: SafetyFactor[];
  capReason: string | null;
};

function flag(value: unknown): boolean | null {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('status' in record) return flag(record.status);
    if ('value' in record) return flag(record.value);
    return null;
  }
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
}

function firstFlag(data: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = flag(data[key]);
    if (value !== null) return { key, value };
  }
  return null;
}

const BURN_ADDRESS = /^0x(0{40}|0{36}dead)$/i;
/** Provider tags for wallets that hold for many people (exchanges, bridges, custodians, launchpads), not one owner. */
const SHARED_WALLET_TAG = /binance|coinbase|okx|okex|bybit|kraken|kucoin|gate\.?io|htx|huobi|bitget|mexc|crypto\.com|upbit|bithumb|bitfinex|gemini|robinhood|exchange|cex|bridge|custod|treasury|multisig|safe|launch|vesting|lock/i;

/**
 * Top-10 holder share (0-100) that the safety score and the concentration flag both use, from people's wallets only:
 *  - Solana: the on-chain figure (program-owned accounts, so pools, bonding curves, vaults and lockers, left out).
 *  - EVM: the provider's holder list without contracts (pools, lockers, vesting), DEX pair addresses, locked holdings,
 *    burn addresses, and wallets tagged as exchanges or bridges. When the list can't tell wallets from contracts, or
 *    was found stale (a handful of holders on a token that clearly trades), the share is unknown rather than guessed.
 */
export function holderConcentration(data: Record<string, unknown>, solana: boolean): { percent: number | null; source: string } {
  if (data.holders_stale === true) return { percent: null, source: '' };
  if (solana) {
    const onchain = data.top10_source === 'onchain' ? percent(data.top10_holder_rate ?? data.top_10_holder_rate) : null;
    return onchain === null ? { percent: null, source: '' } : { percent: onchain, source: 'Top 10 wallets on-chain, excluding pools and program accounts' };
  }
  // An explorer's own top-10 figure (Elyscan on Elysium: pools and burn addresses already left out).
  if (data.top10_source === 'explorer') {
    const explorer = percent(data.top10_holder_rate);
    if (explorer !== null) return { percent: explorer, source: 'Top 10 wallets per the chain explorer, excluding pools and burn addresses' };
  }
  const holders = Array.isArray(data.holders) ? data.holders as Array<Record<string, unknown>> : [];
  const pairs = new Set((Array.isArray(data.dex) ? data.dex as Array<Record<string, unknown>> : [])
    .map((dex) => String(dex.pair || '').toLowerCase()).filter(Boolean));
  const { holderTotal, walletsOnly } = holderListConcentration(holders, false, Number(data.holder_count), pairs);
  if (holderTotal === null || !walletsOnly) return { percent: null, source: '' };
  return { percent: holderTotal, source: 'Top 10 wallets, excluding pools, lockers, exchanges and burn addresses' };
}

/**
 * Top-10 share from a provider holder list. Pools, lockers, vesting contracts and burn addresses are not holders
 * who can sell, so on EVM chains only wallets count (the same rule Solana uses for program-owned accounts).
 * The provider returns just the largest holders, so missing slots are filled pessimistically at the smallest
 * returned share and the result never understates risk. Returns a percentage (0-100).
 */
export function holderListConcentration(holders: Array<Record<string, unknown>>, solana: boolean, holderCount?: number, pairAddresses: Set<string> = new Set()) {
  const all = holders.map((holder) => percent(holder.percent)).filter((value): value is number => value !== null).sort((a, b) => b - a);
  // Fewer than ten records is fine when they are every holder the token has.
  const complete = Number.isFinite(holderCount) && holderCount! > 0 && holderCount! <= all.length;
  if (all.length < 10 && !complete) return { holderTotal: null as number | null, walletsOnly: false };
  const walletsOnly = !solana && holders.every((holder) => flag(holder.is_contract) !== null);
  if (!walletsOnly) return { holderTotal: all.slice(0, 10).reduce((sum, value) => sum + value, 0), walletsOnly };
  const wallets = holders
    .filter((holder) => {
      const address = String(holder.address || '');
      return !BURN_ADDRESS.test(address) && flag(holder.is_contract) !== true && flag(holder.is_locked) !== true
        && !pairAddresses.has(address.toLowerCase()) && !SHARED_WALLET_TAG.test(String(holder.tag || ''));
    })
    .map((holder) => percent(holder.percent)).filter((value): value is number => value !== null).sort((a, b) => b - a);
  const filled = wallets.slice(0, 10).reduce((sum, value) => sum + value, 0) + (complete ? 0 : Math.max(0, 10 - wallets.length) * all[all.length - 1]);
  return { holderTotal: Math.min(100, filled), walletsOnly };
}

function percent(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return number <= 1 ? number * 100 : number <= 100 ? number : null;
}

function factorStatus(points: number, maxPoints: number, known: boolean, risky = false, coveredPoints = maxPoints): SafetyFactor['status'] {
  if (!known) return 'unknown';
  if (risky) return 'risk';
  if (coveredPoints < maxPoints) return 'partial';
  return points >= maxPoints ? 'safe' : 'risk';
}

/** How a Solana token's main pool holds its liquidity, read on-chain (see server/solana-evidence.ts). */
export type LiquidityEvidence =
  | { kind: 'burned'; venue: string; burnedPercent: number }
  | { kind: 'bonding-curve'; venue: string }
  | { kind: 'positions'; venue: string };

export function calculateSafetyScore(data: Record<string, unknown>, solana: boolean, market: MarketSignals, liquidityEvidence: LiquidityEvidence | null = null): ScoreResult {
  const factors: SafetyFactor[] = [];
  let total = 0;
  let covered = 0;
  const add = (label: string, points: number, maxPoints: number, known: boolean, detail: string, risky = false, coveredPoints = maxPoints) => {
    const safePoints = Math.max(0, Math.min(maxPoints, points));
    const status = factorStatus(safePoints, maxPoints, known, risky, coveredPoints);
    factors.push({ label, points: safePoints, maxPoints, status, detail, coveredPoints: known ? Math.min(maxPoints, coveredPoints) : 0 });
    total += safePoints;
    if (known) covered += Math.min(maxPoints, coveredPoints);
  };
  const booleanFactor = (label: string, keys: string[], maxPoints: number, detail: (value: boolean) => string) => {
    const result = firstFlag(data, keys);
    add(label, result?.value === false ? maxPoints : 0, maxPoints, result !== null,
      result ? detail(result.value) : 'Provider did not return this check.', result?.value === true);
    return result?.value ?? null;
  };

  booleanFactor('Mint authority', solana ? ['mintable'] : ['is_mintable'], 10,
    (active) => active ? 'Minting is enabled.' : 'Minting is disabled.');
  booleanFactor('Freeze / pause authority', solana ? ['freezable'] : ['transfer_pausable'], 8,
    (active) => active ? 'An authority can freeze or pause trading.' : 'No freeze or pause control was reported.');
  booleanFactor('Close / upgrade control', solana ? ['closable'] : ['is_proxy', 'contract_upgradeable'], 7,
    (active) => active ? 'The token can be closed or its contract may be upgraded.' : 'No close or upgrade control was reported.');
  booleanFactor('Balance-changing authority', solana ? ['balance_mutable_authority'] : ['owner_change_balance'], 5,
    (active) => active ? 'An authority may alter holder balances.' : 'No balance-changing authority was reported.');

  if (solana) {
    const transferability = firstFlag(data, ['non_transferable']);
    const hook = data.transfer_hook && typeof data.transfer_hook === 'object'
      ? flag((data.transfer_hook as Record<string, unknown>).malicious_address)
      : null;
    const feeMutable = firstFlag(data, ['transfer_fee_upgradable']);
    const hookMutable = firstFlag(data, ['transfer_hook_upgradable']);
    const knownParts = [transferability, hook, feeMutable, hookMutable].filter((part) => part !== null).length;
    const points = (transferability?.value === false ? 0.75 : 0)
      + (hook === false ? 0.75 : 0)
      + (feeMutable?.value === false ? 0.75 : 0)
      + (hookMutable?.value === false ? 0.75 : 0);
    const risky = transferability?.value === true || hook === true || feeMutable?.value === true || hookMutable?.value === true;
    const detail = risky ? 'A transfer restriction, malicious hook, or changeable transfer setting was reported.'
      : knownParts === 4 ? 'Token is transferable; no malicious hook or mutable transfer setting was reported.'
      : knownParts > 0 ? 'Only part of the transfer-control checks was returned.'
      : 'Provider did not return transfer-control checks.';
    add('Transfer access controls', points, 3, knownParts > 0, detail, risky, knownParts * 0.75);
  } else {
    const blacklist = firstFlag(data, ['is_blacklisted']);
    const whitelist = firstFlag(data, ['is_whitelisted']);
    const knownParts = Number(blacklist !== null) + Number(whitelist !== null);
    const points = (blacklist?.value === false ? 1.5 : 0) + (whitelist?.value === false ? 1.5 : 0);
    const risky = blacklist?.value === true || whitelist?.value === true;
    const detail = risky ? 'Blacklist or whitelist controls were reported.'
      : knownParts === 2 ? 'No blacklist or whitelist restriction was reported.'
      : knownParts === 1 ? 'Only one of the two access-control checks was returned.'
      : 'Provider did not return access-control checks.';
    add('Transfer access controls', points, 3, knownParts > 0, detail, risky, knownParts * 1.5);
  }

  const sourceOrMetadata = solana ? firstFlag(data, ['metadata_mutable']) : firstFlag(data, ['is_open_source']);
  const sourcePoints = sourceOrMetadata?.value === (solana ? false : true) ? 2 : 0;
  add('Source / metadata assurance', sourcePoints, 2, sourceOrMetadata !== null,
    sourceOrMetadata ? solana
      ? sourceOrMetadata.value ? 'Token metadata can still be changed.' : 'Token metadata is immutable.'
      : sourceOrMetadata.value ? 'Contract source is verified.' : 'Contract source is not verified.'
      : 'Provider did not return this check.', sourceOrMetadata?.value === (solana ? true : false));

  if (solana) {
    // GoPlus runs honeypot / buy / sell simulations only on EVM chains. On Solana, what can stop a holder
    // from selling is token-level state, which is reported for every SPL / Token-2022 token on any launchpad.
    const defaultState = data.default_account_state === undefined || data.default_account_state === null ? null : String(data.default_account_state);
    const hooks = Array.isArray(data.transfer_hook) ? data.transfer_hook as Array<Record<string, unknown>>
      : data.transfer_hook && typeof data.transfer_hook === 'object' && Object.keys(data.transfer_hook).length ? [data.transfer_hook as Record<string, unknown>] : data.transfer_hook ? null : [];
    const maliciousHook = Boolean(hooks?.some((hook) => flag(hook.malicious_address) === true));
    const honeypotKnown = defaultState !== null && hooks !== null;
    const frozenByDefault = defaultState === '2';
    add('Honeypot check', !honeypotKnown || frozenByDefault || maliciousHook ? 0 : hooks!.length ? 5 : 10, 10, honeypotKnown,
      !honeypotKnown ? 'Provider did not return account-state or transfer-hook data.'
        : frozenByDefault ? 'New token accounts start frozen, so buyers may be unable to sell.'
        : maliciousHook ? 'A transfer hook tagged as malicious runs on every transfer.'
        : hooks!.length ? 'A transfer-hook program runs on every transfer and could restrict selling.'
        : 'New accounts start unfrozen and no transfer hook is set.', frozenByDefault || maliciousHook || hooks!.length > 0);
    const nonTransferable = firstFlag(data, ['non_transferable']);
    add('Can sell all', nonTransferable?.value === false ? 7 : 0, 7, nonTransferable !== null,
      !nonTransferable ? 'Provider did not return this check.' : nonTransferable.value ? 'The token is non-transferable.' : 'The token is freely transferable.', nonTransferable?.value === true);
    const stateUpgradable = firstFlag(data, ['default_account_state_upgradable']);
    add('Can buy', stateUpgradable?.value === false ? 3 : 0, 3, stateUpgradable !== null,
      !stateUpgradable ? 'Provider did not return this check.' : stateUpgradable.value ? 'An authority can make new accounts start frozen later.' : 'New accounts cannot be switched to start frozen.', stateUpgradable?.value === true);
  } else {
    booleanFactor('Honeypot check', ['is_honeypot'], 10,
      (risky) => risky ? 'Provider flagged honeypot behavior.' : 'No honeypot behavior was reported.');
    booleanFactor('Can sell all', ['cannot_sell_all'], 7,
      (restricted) => restricted ? 'Provider reports that selling the full balance may be restricted.' : 'No sell-all restriction was reported.');
    booleanFactor('Can buy', ['cannot_buy'], 3,
      (restricted) => restricted ? 'Provider reports that the token may not be buyable.' : 'No buy restriction was reported.');
  }

  if (solana) {
    const transferFee = data.transfer_fee && typeof data.transfer_fee === 'object' ? data.transfer_fee as Record<string, any> : null;
    // An empty transfer_fee object means no Token-2022 fee is configured. It only counts as "no fee"
    // when the fee also cannot be switched on later.
    const feeLocked = firstFlag(data, ['transfer_fee_upgradable'])?.value === false;
    const noFeeConfigured = Boolean(transferFee && Object.keys(transferFee).length === 0 && feeLocked);
    const feeRate = noFeeConfigured ? 0 : Number(transferFee?.current_fee_rate?.fee_rate ?? transferFee?.fee_rate);
    const known = Boolean(transferFee && Number.isFinite(feeRate) && feeRate >= 0);
    const feePercent = known ? feeRate / 100 : null;
    const points = feePercent === null ? 0 : feePercent <= 0.1 ? 5 : feePercent <= 1 ? 4 : feePercent <= 3 ? 2.5 : feePercent <= 10 ? 1 : 0;
    add('Transfer fee', points, 5, known, noFeeConfigured ? 'No transfer fee is set, and none can be added.' : known ? `Current transfer fee: ${feePercent!.toFixed(2)}%.` : 'Provider did not return a measurable transfer fee.', known && feePercent! > 1);
  } else {
    const taxPoints = (key: string) => {
      const raw = data[key];
      if (raw === null || raw === undefined || raw === '') return null;
      const rate = Number(raw);
      if (!Number.isFinite(rate) || rate < 0 || rate > 1) return null;
      return rate <= 0.01 ? 2.5 : rate <= 0.03 ? 2 : rate <= 0.05 ? 1 : rate <= 0.1 ? 0.5 : 0;
    };
    const buy = taxPoints('buy_tax');
    const sell = taxPoints('sell_tax');
    const known = Number(buy !== null) + Number(sell !== null);
    const points = (buy ?? 0) + (sell ?? 0);
    const highTax = (buy !== null && buy <= 0.5 && Number(data.buy_tax) > 0.05)
      || (sell !== null && sell <= 0.5 && Number(data.sell_tax) > 0.05);
    add('Buy / sell tax', points, 5, known > 0,
      known ? `${known} of 2 tax checks returned; high taxes sharply reduce these points.` : 'Provider did not return tax checks.', highTax, known * 2.5);
  }

  const holders = Array.isArray(data.holders) ? data.holders as Array<Record<string, unknown>> : [];
  const ownerShare = percent(data.owner_percent ?? data.creator_percent);
  const { percent: concentration, source: concentrationSource } = holderConcentration(data, solana);
  const holderPoints = concentration === null ? ownerShare === null ? 0
    : ownerShare <= 10 ? 5
    : ownerShare <= 20 ? 3 : 0
    : concentration <= 10 ? 20
    : concentration <= 20 ? 17
    : concentration <= 30 ? 14
    : concentration <= 40 ? 10
    : concentration <= 50 ? 5 : 0;
  const hasTopTenEvidence = concentration !== null;
  const hasOwnerOnlyEvidence = !hasTopTenEvidence && ownerShare !== null;
  const holderCoverage = hasTopTenEvidence ? 20 : hasOwnerOnlyEvidence ? 5 : 0;
  const holderDetail = hasTopTenEvidence
    ? `${concentrationSource}: ${concentration.toFixed(1)}%.`
    : hasOwnerOnlyEvidence
      ? `Largest owner / creator only: ${ownerShare!.toFixed(1)}%. This partial signal cannot establish top-10 concentration.`
      : holders.length > 0
        ? `Only ${holders.length} holder records were returned; top-10 concentration is unverified.`
        : 'No usable holder-share data was returned.';
  add('Holder concentration', holderPoints, 20, hasTopTenEvidence || hasOwnerOnlyEvidence,
    holderDetail, hasTopTenEvidence && concentration! > 20 || hasOwnerOnlyEvidence && ownerShare! > 20, holderCoverage);

  const liquidity = market.liquidityUsd;
  const liquidityKnown = liquidity !== null && liquidity !== undefined && Number.isFinite(liquidity) && liquidity >= 0;
  const liquidityPoints = !liquidityKnown ? 0 : liquidity! >= 250_000 ? 10 : liquidity! >= 100_000 ? 8 : liquidity! >= 50_000 ? 7 : liquidity! >= 25_000 ? 5 : liquidity! >= 10_000 ? 3 : liquidity! >= 5_000 ? 1 : 0;
  add('Pool liquidity', liquidityPoints, 10, liquidityKnown,
    liquidityKnown ? `$${liquidity!.toLocaleString('en-US', { maximumFractionDigits: 0 })} across indexed pools.` : 'No usable liquidity data was returned.', liquidityKnown && liquidity! < 10_000);

  const lpHolders = Array.isArray(data.lp_holders) ? data.lp_holders as Array<Record<string, unknown>> : [];
  const lpRecords = lpHolders.map((holder) => ({
    locked: flag(holder.is_locked) === true || BURN_ADDRESS.test(String(holder.address || '')) ? true : flag(holder.is_locked),
    contract: flag(holder.is_contract) === true,
    share: percent(holder.percent),
  })).filter((holder) => holder.locked !== null && holder.share !== null);
  const lockedLpShareRaw = lpRecords.length
    ? Math.min(100, lpRecords.reduce((sum, holder) => sum + (holder.locked ? holder.share! : 0), 0))
    : null;
  // Unlocked LP in an ordinary wallet can be pulled by its owner. Unlocked LP inside a contract the provider
  // does not recognise (often a launchpad locker or position manager) is unverified, not proof of risk.
  const walletUnlockedLp = lpRecords.reduce((sum, holder) => sum + (!holder.locked && !holder.contract ? holder.share! : 0), 0);
  const contractUnlockedLp = lpRecords.reduce((sum, holder) => sum + (!holder.locked && holder.contract ? holder.share! : 0), 0);
  const lpUnverified = !solana && lockedLpShareRaw !== null && lockedLpShareRaw < 50 && contractUnlockedLp > walletUnlockedLp;
  const lockedLpShare = lpUnverified ? null : lockedLpShareRaw;
  const lpLockPoints = lockedLpShare === null ? 0
    : lockedLpShare >= 90 ? 5
    : lockedLpShare >= 75 ? 4
    : lockedLpShare >= 50 ? 3
    : lockedLpShare > 0 ? 1 : 0;
  if (lockedLpShare === null && liquidityEvidence) {
    // Solana: read from the main pool on-chain, whichever launchpad created the token.
    const evidence = liquidityEvidence;
    const burned = evidence.kind === 'burned' ? evidence.burnedPercent : null;
    const points = evidence.kind === 'bonding-curve' ? 5
      : burned === null ? 0 : burned >= 90 ? 5 : burned >= 75 ? 4 : burned >= 50 ? 3 : burned > 0 ? 1 : 0;
    add('Liquidity locked', points, 5, evidence.kind !== 'positions',
      evidence.kind === 'bonding-curve' ? `Liquidity sits in the ${evidence.venue}; the creator cannot withdraw it.`
        : evidence.kind === 'positions' ? `${evidence.venue} holds liquidity as positions, not LP tokens, so a lock cannot be verified.`
        : burned! >= 90 ? `${burned!.toFixed(1)}% of ${evidence.venue} LP tokens are burned.`
        : `Only ${burned!.toFixed(1)}% of ${evidence.venue} LP tokens are burned. LP held in a third-party locker is not detected yet.`,
      burned !== null && burned < 50);
  } else {
    add('Liquidity locked', lpLockPoints, 5, lockedLpShare !== null,
      lpUnverified ? `${contractUnlockedLp.toFixed(1)}% of LP sits in a contract the provider does not recognise as a locker, so the lock is unverified.`
      : lockedLpShare === null ? 'Provider did not return verifiable LP lock data.' : `${lockedLpShare.toFixed(1)}% of reported LP holder share is marked locked.`, lockedLpShare !== null && lockedLpShare < 50);
  }

  const volume = market.volume24hUsd;
  const volumeKnown = volume !== null && volume !== undefined && Number.isFinite(volume) && volume >= 0;
  const volumePoints = !volumeKnown ? 0 : volume! >= 250_000 ? 3 : volume! >= 100_000 ? 2.5 : volume! >= 50_000 ? 2 : volume! >= 10_000 ? 1 : volume! >= 1_000 ? 0.5 : 0;
  add('24h trading volume', volumePoints, 3, volumeKnown,
    volumeKnown ? `$${volume!.toLocaleString('en-US', { maximumFractionDigits: 0 })} reported in 24 hours.` : 'No usable 24-hour volume data was returned.', volumeKnown && volume! < 1_000);

  const pairCreatedAt = market.pairCreatedAt;
  const ageKnown = pairCreatedAt !== null && pairCreatedAt !== undefined && Number.isFinite(pairCreatedAt) && pairCreatedAt > 0;
  const ageDays = ageKnown ? Math.max(0, (Date.now() - pairCreatedAt!) / 86_400_000) : null;
  const trades = market.buys24h !== null && market.buys24h !== undefined && market.sells24h !== null && market.sells24h !== undefined
    ? market.buys24h + market.sells24h : null;
  const agePoints = ageDays === null ? 0 : ageDays >= 30 ? 1.25 : ageDays >= 7 ? 0.75 : 0;
  const activityPoints = trades === null ? 0 : trades >= 50 ? 0.75 : trades >= 10 ? 0.25 : 0;
  const marketHistoryKnown = ageDays !== null || trades !== null;
  add('Pair history & activity', agePoints + activityPoints, 2, marketHistoryKnown,
    ageDays !== null && trades !== null ? `${ageDays.toFixed(0)} days indexed · ${trades} trades in 24 hours.`
      : ageDays !== null ? `${ageDays.toFixed(0)} days indexed · trade count unavailable.`
      : trades !== null ? `${trades} trades in 24 hours · pair age unavailable.`
      : 'Pair age and trade-count data are unavailable.', false, Number(ageDays !== null) * 1.25 + Number(trades !== null) * 0.75);

  const criticalFlags = [
    firstFlag(data, ['is_honeypot'])?.value === true,
    firstFlag(data, ['cannot_sell_all'])?.value === true,
    flag((data.fake_token as Record<string, unknown> | undefined)?.value) === true,
    flag(data.rug_pull) === true,
  ];
  const capReason = criticalFlags.some(Boolean)
    ? criticalFlags[0] ? 'GoPlus reported honeypot behavior.'
      : criticalFlags[1] ? 'GoPlus reported sell restrictions.'
      : criticalFlags[2] ? 'GoPlus reported a possible counterfeit token.'
      : 'GoPlus reported a rug-pull indicator.'
    : null;
  const totalScore = Math.round(Math.max(0, Math.min(100, total)));
  const score = covered < 35 ? null : capReason ? Math.min(totalScore, 20) : totalScore;
  const coverage = Math.round(covered);
  const confidence: ScoreResult['confidence'] = coverage >= 80 ? 'high' : coverage >= 60 ? 'partial' : coverage >= 35 ? 'low' : 'unavailable';
  return { score, coverage, confidence, factors, capReason };
}
