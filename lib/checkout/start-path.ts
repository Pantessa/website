// lib/checkout/start-path.ts — where "open a store" begins (2026-12-22).
//
// One constant, so the home's main button, the Checkout page and the signed-out dashboard all send a visitor to the
// same page. A signed-in visitor is passed straight on to the dashboard from there.
export const STORE_START_PATH = '/start'
/** The store's dashboard: where the start page lands once the visitor is signed in. */
export const STORE_DASHBOARD_PATH = '/dashboard/checkout'
