// Zero-dependency VAPID JWT push trigger for Cloudflare Workers runtime.
// Sends an empty (discreet) push ping so the relay never leaks message content or sender identity.

export interface VapidEnv {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY_JWK?: string;
  VAPID_SUBJECT?: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function stringToBase64Url(value: string): string {
  return bytesToBase64Url(new TextEncoder().encode(value));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function createVapidJwt(
  audience: string,
  subject: string,
  privateKeyJwk: string
): Promise<string> {
  const header = stringToBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const payload = stringToBase64Url(JSON.stringify({ aud: audience, exp, sub: subject }));
  const signingInput = `${header}.${payload}`;

  const jwk = JSON.parse(privateKeyJwk) as JsonWebKey;
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      toArrayBuffer(new TextEncoder().encode(signingInput))
    )
  );

  return `${signingInput}.${bytesToBase64Url(signature)}`;
}

export async function sendDiscreetPush(endpoint: string, env: VapidEnv): Promise<number> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY_JWK) {
    return 0;
  }
  const url = new URL(endpoint);
  const audience = url.origin;
  const subject = env.VAPID_SUBJECT || 'mailto:admin@vex.app';
  const jwt = await createVapidJwt(audience, subject, env.VAPID_PRIVATE_KEY_JWK);

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      TTL: '86400',
      Urgency: 'high',
      'Content-Length': '0',
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
    },
  });
  return res.status;
}
