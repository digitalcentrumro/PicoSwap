import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Work around Relay Kit 12.0.8 calling viem.parseUnits('') during the
// successful-swap render. Remove this patch after a published Relay release
// includes the upstream empty-amount guard.
const replacements = [
  {
    file: 'node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/widgets/SwapWidgetRenderer.js',
    importLine: "import { formatUnits, parseUnits } from 'viem';",
    helper: `
const parseUnitsOrZero = (value, decimals) => {
    const normalized = String(value ?? '').trim();
    return /^[-.]*$/.test(normalized) ? 0n : parseUnits(normalized, decimals);
};`,
    input: 'parseUnits(debouncedInputAmountValue, fromToken.decimals).toString()',
    output: 'parseUnits(debouncedOutputAmountValue, toToken.decimals).toString()',
    safeInput: 'parseUnitsOrZero(debouncedInputAmountValue, fromToken.decimals).toString()',
    safeOutput: 'parseUnitsOrZero(debouncedOutputAmountValue, toToken.decimals).toString()',
  },
  {
    file: 'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/widgets/SwapWidgetRenderer.js',
    importLine: 'const viem_1 = require("viem");',
    helper: `
const parseUnitsOrZero = (value, decimals) => {
    const normalized = String(value ?? '').trim();
    return /^[-.]*$/.test(normalized) ? 0n : viem_1.parseUnits(normalized, decimals);
};`,
    input: '(0, viem_1.parseUnits)(debouncedInputAmountValue, fromToken.decimals).toString()',
    output: '(0, viem_1.parseUnits)(debouncedOutputAmountValue, toToken.decimals).toString()',
    safeInput: 'parseUnitsOrZero(debouncedInputAmountValue, fromToken.decimals).toString()',
    safeOutput: 'parseUnitsOrZero(debouncedOutputAmountValue, toToken.decimals).toString()',
  },
];

for (const patch of replacements) {
  const file = resolve(process.cwd(), patch.file);
  const source = await readFile(file, 'utf8');

  // A future Relay Kit release may include the upstream fix itself.
  if (source.includes('parseUnitsOrZero(')) continue;
  if (!source.includes(patch.importLine)) {
    throw new Error(`Relay Kit source changed; review the empty-amount patch for ${patch.file}.`);
  }
  if (!source.includes(patch.input) || !source.includes(patch.output)) {
    throw new Error(`Expected Relay quote amount expressions were not found in ${patch.file}.`);
  }

  const patched = source
    .replace(patch.importLine, `${patch.importLine}${patch.helper}`)
    .replace(patch.input, patch.safeInput)
    .replace(patch.output, patch.safeOutput);
  await writeFile(file, patched, 'utf8');
}

// Wallet prompts: Relay Kit labels them with the connector name ("Confirm in privy"), which reads oddly
// because it names the connection layer, not the user's wallet (and a PicoSwap wallet shows no window at all). Use neutral, status-style wording.
const labelFiles = [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/utils/steps.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/utils/steps.js',
];
const labelReplacements = [
  ['`Approve in ${walletDisplayName}`', "'Waiting for approval'"],
  ['`Sign in ${walletDisplayName}`', "'Waiting for signature'"],
  ['`Confirm in ${walletDisplayName}`', "'Waiting for confirmation'"],
  ["`Approve in ${walletName || 'wallet'}`", "'Waiting for approval'"],
  ["`Confirm in ${walletName || 'wallet'}`", "'Waiting for confirmation'"],
];
for (const relative of labelFiles) {
  const file = resolve(process.cwd(), relative);
  let source = await readFile(file, 'utf8');
  let changed = false;
  for (const [from, to] of labelReplacements) {
    if (source.includes(from)) { source = source.split(from).join(to); changed = true; }
  }
  if (changed) await writeFile(file, source, 'utf8');
  else if (!source.includes("'Waiting for confirmation'")) console.warn(`[patch] Relay wallet prompt labels not found in ${relative}; review the label patch.`);
}

// Chain picker: a starred chain is listed twice (Starred + A-Z) with the same list value (its id), so the
// list cannot tell the rows apart - clicks on the A-Z copy are lost and keyboard/scroll focus jumps.
// Give starred rows their own value and map it back to the chain id when a row is selected.
const chainPickerFiles = [
  ['node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/common/TokenSelector/ChainFilterSidebar.js', 'value: chain.id?.toString(), showStar: false'],
  ['node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/common/TokenSelector/ChainFilterSidebar.js', 'value: chain.id?.toString(), showStar: false'],
  ['node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/common/TokenSelector/MobileChainSelector.js', 'value: chain.id.toString(), onChainStarToggle'],
  ['node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/common/TokenSelector/MobileChainSelector.js', 'value: chain.id.toString(), onChainStarToggle'],
];
const chainLookup = 'options.find((chain) => chain.id?.toString() === selectedValue)';
const chainLookupFixed = "options.find((chain) => chain.id?.toString() === String(selectedValue).replace(/^starred:/, ''))";
for (const [relative, starredRowValue] of chainPickerFiles) {
  const file = resolve(process.cwd(), relative);
  let source = await readFile(file, 'utf8');
  if (source.includes(chainLookupFixed)) continue;
  const starredAt = source.indexOf('Starred Chains');
  const rowAt = source.indexOf(starredRowValue, starredAt);
  if (!source.includes(chainLookup) || starredAt < 0 || rowAt < 0) {
    console.warn(`[patch] Relay chain picker changed; review the starred-chain patch for ${relative}.`);
    continue;
  }
  const starredValue = starredRowValue.replace(/value: chain\.id\??\.toString\(\)/, 'value: `starred:${chain.id}`');
  source = source.slice(0, rowAt) + starredValue + source.slice(rowAt + starredRowValue.length);
  source = source.split(chainLookup).join(chainLookupFixed);
  await writeFile(file, source, 'utf8');
}

// Swap success: PicoSwap shows live progress in its own floating tracker, so Relay's "Transaction Completed"
// step is redundant. Close the transaction modal right after Relay reports success (same as pressing Done).
const autoCloseMarker = '/* picoswap: auto-close on success */';
for (const relative of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/common/TransactionModal/TransactionModal.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/common/TransactionModal/TransactionModal.js',
]) {
  const file = resolve(process.cwd(), relative);
  const source = await readFile(file, 'utf8');
  if (source.includes(autoCloseMarker)) continue;
  const handlerAt = source.indexOf('onSuccess: (quote, steps) =>');
  const callAt = handlerAt < 0 ? -1 : source.indexOf('onSuccess?.({', handlerAt);
  const callEnd = callAt < 0 ? -1 : source.indexOf('});', callAt);
  if (callEnd < 0) {
    console.warn(`[patch] Relay transaction modal changed; review the auto-close patch for ${relative}.`);
    continue;
  }
  const insertAt = callEnd + 3;
  await writeFile(file, `${source.slice(0, insertAt)} ${autoCloseMarker} onOpenChange(false);${source.slice(insertAt)}`, 'utf8');
}

// Quote USD values for PicoSwap's "you saved" line, and gas top-up on by default (only applies when the
// destination wallet has no gas; the user can still switch it off in the widget).
// quote/v3 (Relay Kit 13): fees are { usd, amount, amountFormatted } with costs as negative USD, `relayer` is gone
// (Relay's own fee is `platform`), and the gas top-up's value is details.currencyGasTopup.amountUsd. The event carries
// fees as positive USD so PicoSwap's readers stay sign-agnostic.
const feeUsd = (name) => `(fees?.${name}?.usd != null ? String(Math.abs(Number(fees.${name}.usd))) : undefined)`;
for (const relative of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/widgets/SwapWidgetRenderer.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/widgets/SwapWidgetRenderer.js',
]) {
  const file = resolve(process.cwd(), relative);
  let source = await readFile(file, 'utf8');
  if (source.includes('/* picoswap: quote usd v3 */')) continue;
  if (source.includes('/* picoswap: quote usd */')) {
    console.warn(`[patch] ${relative} has the pre-v3 quote-usd patch; reinstall @relayprotocol/relay-kit-ui to re-patch.`);
    continue;
  }
  const quoteFrom = 'const onQuoteReceived = ({ details, steps, requestId }, options) => {';
  const quoteTo = 'const onQuoteReceived = ({ details, steps, requestId, fees }, options) => { /* picoswap: quote usd v3 */';
  const amountFrom = 'amount_in: details?.currencyIn?.amountFormatted,';
  const amountTo = `amount_in: details?.currencyIn?.amountFormatted, amount_in_usd: details?.currencyIn?.amountUsd, amount_out_usd: details?.currencyOut?.amountUsd, app_fee_usd: ${feeUsd('app')}, relay_fee_usd: ${feeUsd('platform')}, execution_fee_usd: ${feeUsd('execution')}, gas_topup_usd: details?.currencyGasTopup?.amountUsd,`;
  const gasFrom = /\[gasTopUpEnabled, setGasTopUpEnabled\] = (\(0, react_1\.useState\)|useState)\(false\)/;
  if (!source.includes(quoteFrom) || !source.includes(amountFrom) || !gasFrom.test(source)) {
    console.warn(`[patch] Relay quote event changed; review the quote-usd patch for ${relative}.`);
    continue;
  }
  source = source.replace(quoteFrom, quoteTo).replace(amountFrom, amountTo).replace(gasFrom, '[gasTopUpEnabled, setGasTopUpEnabled] = $1(true)');
  await writeFile(file, source, 'utf8');
}

// No Relay transaction modal: PicoSwap's own tracker (bottom left) shows every swap from "Confirm in your wallet"
// to done, failed or refunded, so Relay's centred modal is not rendered at all. Its renderer stays mounted (it
// drives the success/validating callbacks); only the visible Modal is replaced with nothing, and an error closes
// it straight away so the widget is usable again (the error itself is shown by PicoSwap via onSwapError).
const noModalMarker = '/* picoswap: no relay modal */';
for (const [relative, modalReturn, effect, errorStep] of [
  ['node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/common/TransactionModal/TransactionModal.js',
    'return (_jsx(Modal, {', 'useEffect', 'TransactionProgressStep.Error'],
  ['node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/common/TransactionModal/TransactionModal.js',
    'return ((0, jsx_runtime_1.jsx)(Modal_js_1.Modal, {', '(0, react_1.useEffect)', 'TransactionModalRenderer_js_1.TransactionProgressStep.Error'],
]) {
  const file = resolve(process.cwd(), relative);
  const source = await readFile(file, 'utf8');
  if (source.includes(noModalMarker)) continue;
  const innerAt = source.indexOf('const InnerTransactionModal');
  const returnAt = innerAt < 0 ? -1 : source.indexOf(modalReturn, innerAt);
  if (returnAt < 0) {
    console.warn(`[patch] Relay transaction modal changed; review the no-modal patch for ${relative}.`);
    continue;
  }
  const hidden = `${noModalMarker} ${effect}(() => { if (open && progressStep === ${errorStep}) onOpenChange(false); }, [open, progressStep]);
    if (globalThis.__picoswapRelayModal !== true) return null;
    `;
  await writeFile(file, `${source.slice(0, returnAt)}${hidden}${source.slice(returnAt)}`, 'utf8');
}

// Bitcoin: Relay Kit shows 20% / 50% / MAX only for EVM and Solana balances (owner, 25 Nov: "where is 20% 50% MAX
// for BTC?"). Show them for Bitcoin too, and give MAX a fixed Bitcoin fee reserve so it never tries to spend the coins
// the network fee needs (Relay Kit has no Bitcoin fee buffer; its fallback is an EVM amount in wei).
const BTC_FEE_BUFFER_SATS = 2500;
for (const file of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/widgets/SwapWidget/index.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/widgets/SwapWidget/index.js',
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  if (source.includes("fromChain?.vmType === 'bvm')")) continue;
  const patched = source.replace(/fromChain\?\.vmType === 'evm' \|\|(\s*)fromChain\?\.vmType === 'svm'\)/g,
    (_match, space) => `fromChain?.vmType === 'evm' ||${space}fromChain?.vmType === 'svm' ||${space}fromChain?.vmType === 'bvm')`);
  if (patched === source) throw new Error(`Relay Kit source changed; review the Bitcoin percentage-buttons patch for ${file}.`);
  await writeFile(path, patched, 'utf8');
}
for (const file of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/utils/nativeMaxAmount.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/utils/nativeMaxAmount.js',
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  if (source.includes('BTC_FEE_BUFFER_SATS')) continue;
  const marker = 'const cacheKey = `${vmType}FeeBuffer:${chainId}`;';
  if (!source.includes(marker)) throw new Error(`Relay Kit source changed; review the Bitcoin fee-buffer patch for ${file}.`);
  await writeFile(path, source.replace(marker, `/* BTC_FEE_BUFFER_SATS (PicoSwap patch) */ if (vmType === 'bvm') return BigInt(${BTC_FEE_BUFFER_SATS});\n    ${marker}`), 'utf8');
}
// …and let MAX apply that reserve for Bitcoin (Relay Kit only applies native fee buffers on EVM and Solana).
for (const file of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/common/PercentageButtons.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/common/PercentageButtons.js',
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  const original = "const supportsNativeGasBuffer = fromChain.vmType === 'evm' || fromChain.vmType === 'svm';";
  if (source.includes("fromChain.vmType === 'bvm';")) continue;
  if (!source.includes(original)) throw new Error(`Relay Kit source changed; review the Bitcoin MAX reserve patch for ${file}.`);
  await writeFile(path, source.replace(original, original.replace(";", " || fromChain.vmType === 'bvm';")), 'utf8');
}

// Gas on arrival is opt-in (owner, 25 Nov): Relay Kit turns its gas top-up on by default whenever the receiving wallet
// has no gas, paying part of the Buy amount out as the destination chain's coin. Start with it off: everything arrives
// as the token chosen, and the user taps "Add Gas" to add some (our quote policy only keeps topupGas the user asked for).
for (const [file, from, to] of [
  ['node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/widgets/SwapWidgetRenderer.js',
    'const [gasTopUpEnabled, setGasTopUpEnabled] = useState(true);', 'const [gasTopUpEnabled, setGasTopUpEnabled] = useState(false);'],
  ['node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/widgets/SwapWidgetRenderer.js',
    'const [gasTopUpEnabled, setGasTopUpEnabled] = (0, react_1.useState)(true);', 'const [gasTopUpEnabled, setGasTopUpEnabled] = (0, react_1.useState)(false);'],
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  if (source.includes(to)) continue;
  if (!source.includes(from)) throw new Error(`Relay Kit source changed; review the gas top-up default patch for ${file}.`);
  await writeFile(path, source.replace(from, to), 'utf8');
}

// Signed out, the swap button said "Select Solana Wallet" (owner, 27 Nov: no wallet picking any more; one sign-in
// gives every chain a PicoSwap wallet). It says "Sign in" and still opens the sign-in window (onConnectWallet).
for (const file of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/hooks/widget/useSwapButtonCta.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/hooks/widget/useSwapButtonCta.js',
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  const from = 'return `Select ${fromChain?.displayName} Wallet`;';
  // The label comes from window.__picoConnectLabel when the app sets one, else "Sign in".
  const to = "return (globalThis.__picoConnectLabel || 'Sign in'); /* PicoSwap patch: no wallet picking v2 */";
  const older = "return 'Sign in'; /* PicoSwap patch: no wallet picking */";
  if (source.includes(to)) continue;
  const base = source.includes(older) ? source.replace(older, from) : source;
  if (!base.includes(from)) { console.warn(`[patch] Relay "Select wallet" button text not found in ${file}; review the Sign in patch.`); continue; }
  await writeFile(path, base.replace(from, to), 'utf8');
}

// Sell / Buy wallet picker (owner, 27 Nov): a line above each address saying what the wallet is ("Instant" for a
// PicoSwap wallet, "External · Solflare" for one the user brought), styled apart from the address (classes in
// styles/newcomer.css; the first version was "hard to distinguish"). RelaySwapPanel puts `picoLabel` / `picoInstant`
// (and the wallet's icon as walletLogoUrl) on each wallet; wallets without a label look as before.
for (const [file, original, patched] of [
  ['node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/common/MultiWalletDropdown.js', "_jsx(Text, { style: \"subtitle2\", children: truncateAddress(wallet.address) })] }, idx));", "(wallet.picoLabel ? _jsxs(Flex, { direction: \"column\", className: \"pico-wallet-text\", children: [_jsx(Text, { style: \"subtitle3\", className: wallet.picoInstant ? \"pico-wallet-label is-instant\" : \"pico-wallet-label\", children: wallet.picoLabel }), _jsx(Text, { style: \"subtitle2\", className: \"pico-wallet-addr\", children: truncateAddress(wallet.address) })] }) : _jsx(Text, { style: \"subtitle2\", children: truncateAddress(wallet.address) }))] }, idx)); /* PicoSwap patch: wallet label v2 */"],
  ['node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/common/MultiWalletDropdown.js', "(0, jsx_runtime_1.jsx)(index_js_1.Text, { style: \"subtitle2\", children: (0, truncate_js_1.truncateAddress)(wallet.address) })] }, idx));", "(wallet.picoLabel ? (0, jsx_runtime_1.jsxs)(index_js_1.Flex, { direction: \"column\", className: \"pico-wallet-text\", children: [(0, jsx_runtime_1.jsx)(index_js_1.Text, { style: \"subtitle3\", className: wallet.picoInstant ? \"pico-wallet-label is-instant\" : \"pico-wallet-label\", children: wallet.picoLabel }), (0, jsx_runtime_1.jsx)(index_js_1.Text, { style: \"subtitle2\", className: \"pico-wallet-addr\", children: (0, truncate_js_1.truncateAddress)(wallet.address) })] }) : (0, jsx_runtime_1.jsx)(index_js_1.Text, { style: \"subtitle2\", children: (0, truncate_js_1.truncateAddress)(wallet.address) }))] }, idx)); /* PicoSwap patch: wallet label v2 */"],
]) {
  const path = resolve(process.cwd(), file);
  let source = await readFile(path, 'utf8');
  if (source.includes('/* PicoSwap patch: wallet label v2 */')) continue;
  // An earlier version of this patch: put the original back first.
  source = source.replace(/\(wallet\.picoLabel \?[^\n]*?\/\* PicoSwap patch: wallet label \*\//, original);
  if (!source.includes(original)) { console.warn(`[patch] Relay wallet picker item not found in ${file}; review the wallet label patch.`); continue; }
  await writeFile(path, source.replace(original, patched), 'utf8');
}

// The same button with no wallet at all said "Connect Wallet": also "Sign in".
for (const file of [
  'node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/widgets/SwapButton.js',
  'node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/widgets/SwapButton.js',
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  const from = "'widget-connect-wallet-button', children: \"Connect Wallet\" }";
  const to = "'widget-connect-wallet-button', children: (globalThis.__picoConnectLabel || \"Sign in\") }";
  const older = "'widget-connect-wallet-button', children: \"Sign in\" }";
  if (source.includes(to)) continue;
  const base = source.includes(older) ? source.replace(older, from) : source;
  if (!base.includes(from)) { console.warn(`[patch] Relay "Connect Wallet" button text not found in ${file}; review the Sign in patch.`); continue; }
  await writeFile(path, base.replace(from, to), 'utf8');
}

// Privy sign-in window labels (owner, 26 Nov). None of these are Privy textLocalization keys, and the file names carry
// a build hash, so files are matched by name prefix and text. A label Privy moves only prints a warning (the window
// then shows Privy's own wording); nothing breaks.
// - "More options" / "Continue with a wallet" → "Use personal wallet" (owner, 26 Nov): the email and Google sign-ins
//   come with a PicoSwap wallet; this button is for a wallet people already have.
// - "Twitter" → "X": the sign-in button and the "Continue with…" / status screen after it.
{
  const { readdir } = await import('node:fs/promises');
  const labels = [
    { prefix: 'CustomLandingScreenView', name: '"More options" label', from: /text:"(?:More options|Crypto wallets)"/g, to: 'text:"Use personal wallet"', patched: /text:"Use personal wallet"/ },
    // The standard layout's wallet button (owner, 26 Nov: "Use personal wallet"): it opens Privy's wallet picker, which
    // merges duplicates and has a search box.
    { prefix: 'CustomLandingScreenView', name: '"Continue with a wallet" label', from: /"web2-first"===e\?"(?:Continue with a wallet|Crypto wallets)"/g, to: '"web2-first"===e?"Use personal wallet"', patched: /"web2-first"===e\?"Use personal wallet"/ },
    { prefix: 'CustomLandingScreenView', name: 'Twitter → X (sign-in button)', from: /(twitter:\{logo:[\w.$]+,displayName:)"Twitter"/g, to: '$1"X"', patched: /twitter:\{logo:[\w.$]+,displayName:"X"/ },
    { prefix: 'OAuthStatusScreen', name: 'Twitter → X (sign-in status screen)', from: /(twitter:\{name:)"Twitter"/g, to: '$1"X"', patched: /twitter:\{name:"X"/ },
    // Local subdomains (http://app.localhost:4321) for testing. Privy only
    // allows plain http on "localhost" and "127.0.0.1" and refuses to start anywhere else ("Embedded wallet is only
    // available over HTTPS"); *.localhost is just as local (browsers treat it as a secure context). Dev only in effect:
    // production is https.
    { prefix: 'index-', name: 'http on *.localhost (local terminal)', from: /\["localhost","127\.0\.0\.1"\]\.includes\(window\.location\.hostname\)(?!\|\|)/g, to: '$&||window.location.hostname.endsWith(".localhost")', patched: /\["localhost","127\.0\.0\.1"\]\.includes\(window\.location\.hostname\)\|\|window\.location\.hostname\.endsWith\("\.localhost"\)/ },
  ];
  const done = new Set();
  for (const dir of ['node_modules/@privy-io/react-auth/dist/esm', 'node_modules/@privy-io/react-auth/dist/cjs']) {
    let names = [];
    try { names = await readdir(resolve(process.cwd(), dir)); } catch { continue; }
    for (const label of labels) {
      for (const name of names.filter((file) => file.startsWith(label.prefix))) {
        const path = resolve(process.cwd(), dir, name);
        const source = await readFile(path, 'utf8');
        const patched = source.replace(label.from, label.to);
        if (patched !== source) await writeFile(path, patched, 'utf8');
        if (label.patched.test(patched)) done.add(label.name);
      }
    }
  }
  for (const label of labels) if (!done.has(label.name)) console.warn(`[patch] Privy ${label.name} not found; review the sign-in label patch.`);
}

// Swap site ticket (owner, 28 Nov; SwapHome.tsx): the outcome ("You get ≈ …", "+$X back") sits directly above the swap
// button, inside the widget. SwapWidget takes one extra prop, `picoBeforeCta(state)`, rendered right before the
// SwapButton with the live quote state; without the prop nothing changes.
const ctaSlotMarker = '/* picoswap: cta slot */';
const ctaSlotState = '{ quote, isFetchingQuote, error, feeBreakdown, timeEstimate, inputAmount: amountInputValue, hasInsufficientBalance }';
for (const [file, button] of [
  ['node_modules/@relayprotocol/relay-kit-ui/_esm/src/components/widgets/SwapWidget/index.js', '_jsx(SwapButton, {'],
  ['node_modules/@relayprotocol/relay-kit-ui/_cjs/src/components/widgets/SwapWidget/index.js', '(0, jsx_runtime_1.jsx)(SwapButton_js_1.default, {'],
]) {
  const path = resolve(process.cwd(), file);
  const source = await readFile(path, 'utf8');
  if (source.includes(ctaSlotMarker)) continue;
  const props = 'onSwapValidating, onSwapError }) => {';
  if (source.split(props).length !== 2 || source.split(button).length !== 2) {
    console.warn(`[patch] Relay SwapWidget changed; review the CTA slot patch for ${file}.`);
    continue;
  }
  await writeFile(path, source
    .replace(props, `onSwapValidating, onSwapError, picoBeforeCta }) => { ${ctaSlotMarker}`)
    .replace(button, `(typeof picoBeforeCta === 'function' ? picoBeforeCta(${ctaSlotState}) : null), ${button}`), 'utf8');
}

// Keep Relay mounted across pair changes. Resolve defaultToAddress (when one is given) on every render and scope pasted
// recipients to their chain.
const liveRecipientMarker = '/* picoswap: live swap destination */';
for (const [variant, stateHook, callbackHook] of [
  ['_esm', 'useState', 'useCallback'],
  ['_cjs', '(0, react_1.useState)', '(0, react_1.useCallback)'],
]) {
  const path = resolve(process.cwd(), `node_modules/@relayprotocol/relay-kit-ui/${variant}/src/components/widgets/SwapWidgetRenderer.js`);
  const source = await readFile(path, 'utf8');
  if (source.includes(liveRecipientMarker)) continue;
  const initializer = `const [customToAddress, setCustomToAddress] = ${stateHook}(defaultToAddress);`;
  if (source.split(initializer).length !== 2) {
    console.warn(`[patch] Relay recipient state changed; review the live swap destination patch for ${path}.`);
    continue;
  }
  await writeFile(path, source.replace(initializer, `${liveRecipientMarker}
    const [chosenRecipient, setChosenRecipient] = ${stateHook}(undefined);
    const destinationChainId = toToken?.chainId;
    const customToAddress = defaultToAddress ?? (chosenRecipient?.chainId === destinationChainId ? chosenRecipient?.address : undefined);
    const setCustomToAddress = ${callbackHook}((address) => {
        if (defaultToAddress) return;
        setChosenRecipient(address ? { address, chainId: destinationChainId } : undefined);
    }, [defaultToAddress, destinationChainId]);`), 'utf8');
}

// Re-quote every 30 s instead of 12 s while a quote is on screen (audit R2, 29 Nov 2026): Relay allows 50 quotes a
// minute for the whole app, and 12 s meant 5 a minute per open form.
const requoteMarker = '/* picoswap: requote 30s */';
for (const variant of ['_esm', '_cjs']) {
  const path = resolve(process.cwd(), `node_modules/@relayprotocol/relay-kit-ui/${variant}/src/components/widgets/SwapWidgetRenderer.js`);
  const source = await readFile(path, 'utf8');
  if (source.includes(requoteMarker)) continue;
  const from = /debouncedOutputAmountValue === amountOutputValue\s*\?\s*12000/;
  if (!from.test(source)) {
    console.warn(`[patch] Relay re-quote interval changed; review the 30 s re-quote patch for ${path}.`);
    continue;
  }
  await writeFile(path, source.replace(from, (match) => match.replace('12000', `30000 ${requoteMarker}`)), 'utf8');
}
