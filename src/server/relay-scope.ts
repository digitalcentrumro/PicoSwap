const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export type RelayRequestScope = {
  parameter: 'appId' | 'apiKeyId';
  value: string;
  key: string;
};

function configured(name: string) {
  return (process.env[name] || import.meta.env[name] || '').trim();
}

function normalizeAppId(value: string): RelayRequestScope | null {
  const match = value.match(new RegExp(`^(?:app_id_)?(${UUID})$`, 'i'));
  if (!match) return null;
  const id = match[1].toLowerCase();
  return { parameter: 'appId', value: `app_id_${id}`, key: `app:${id}` };
}

function normalizeApiKeyId(value: string): RelayRequestScope | null {
  const match = value.match(new RegExp(`^(?:key_id_)?(${UUID})$`, 'i'));
  if (!match) return null;
  const id = match[1].toLowerCase();
  return { parameter: 'apiKeyId', value: `key_id_${id}`, key: `key:${id}` };
}

/**
 * Relay's request ledger must always be queried with an explicit application or
 * API-key scope. Some existing deployments stored a key_id in RELAY_APP_ID;
 * accept that legacy configuration, while preferring a true app ID when set.
 */
export function getRelayRequestScope(): RelayRequestScope | null {
  const appConfig = configured('RELAY_APP_ID');
  if (appConfig) {
    const appId = normalizeAppId(appConfig);
    if (appId) return appId;
    const legacyKeyId = normalizeApiKeyId(appConfig);
    if (legacyKeyId && /^key_id_/i.test(appConfig)) return legacyKeyId;
  }

  const apiKeyId = configured('RELAY_API_KEY_ID');
  if (apiKeyId) {
    const normalized = normalizeApiKeyId(apiKeyId);
    if (normalized) return normalized;
  }
  if (appConfig || apiKeyId) console.error('Relay request sync disabled: Relay app or API key identifier has an unsupported format.');
  return null;
}
