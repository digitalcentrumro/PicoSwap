/** Window events shared by several components. */

/** Fired on window after every completed swap (Portfolio refresh, install nudge, IncomingWatcher's quiet time). */
export const SWAP_SUCCESS_EVENT = 'picoswap:swap-success';

/** Fired by IncomingWatcher when money arrives in a PicoSwap wallet (the checklist's "Add money" step). */
export const FUNDS_ARRIVED_EVENT = 'picoswap:funds-arrived';
