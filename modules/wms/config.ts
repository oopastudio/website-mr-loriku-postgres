// Settings for the link to the Branditall warehouse (WMS-Integrated), read from the environment in one place.
// The shop is a replenishment customer of the warehouse on channel ML-TOKO (design: "Rancangan integrasi storefront
// Mr. Loriku dengan WMS-Integrated"). The key and the webhook secret stay on the server: never sent to a browser or URL.

export type WmsConfig = { apiUrl: string; apiKey: string; webhookSecret: string | null; warehouse: string; channel: string };

/** The WMS settings, or null while WMS_API_URL or WMS_API_KEY is missing (nothing is sent then). */
export function wmsConfig(env: Record<string, string | undefined> = process.env): WmsConfig | null {
  const apiUrl = env.WMS_API_URL?.trim().replace(/\/+$/, '');
  const apiKey = env.WMS_API_KEY?.trim();
  if (!apiUrl || !apiKey) return null;
  return {
    apiUrl,
    apiKey,
    webhookSecret: env.WMS_WEBHOOK_SECRET?.trim() || null,
    warehouse: env.WMS_WAREHOUSE?.trim() || 'BRD-DIL',
    channel: env.WMS_CHANNEL?.trim() || 'ML-TOKO',
  };
}

/** The supplier that stands for the warehouse: purchase orders to it become replenishment orders in the WMS. */
export const WMS_SUPPLIER_CODE = 'SUP-WMS';

/** What the WMS accepts as a SKU code (its `code` field): letters, digits and . _ - /, at most 64. */
export const WMS_CODE = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/;
export const isWmsCode = (s: string | null | undefined): s is string => !!s && s.length <= 64 && WMS_CODE.test(s);
