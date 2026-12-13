/**
 * Farcaster mini app support: when PicoSwap is opened inside a Farcaster client, tell the host the app is ready
 * (hides its splash screen). The SDK only loads inside an iframe or the Farcaster app's WebView, so normal visitors download nothing.
 */
export async function signalMiniAppReady() {
  if (typeof window === 'undefined') return;
  // Web clients frame the app in an iframe; the phone apps open it in a React Native WebView (no parent frame).
  const embedded = window.parent !== window || 'ReactNativeWebView' in window;
  if (!embedded) return;
  try {
    const { sdk } = await import('@farcaster/miniapp-sdk');
    if (await sdk.isInMiniApp()) await sdk.actions.ready();
  } catch { /* not a mini app host */ }
}
