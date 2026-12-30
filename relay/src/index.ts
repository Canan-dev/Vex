import { sendDiscreetPush, type VapidEnv } from './webPush';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface Env extends VapidEnv {
  DB: D1Database;
}

const INBOX_ID_PATTERN = /^vex-[a-z0-9]{4}-[a-z0-9]{4}$/;
const MAX_ARMORED_LENGTH = 2_097_152; // 2 MB limit (supports messages, images & small files)
const MESSAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function corsHeaders(origin: string | null): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(origin),
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function authorizeInbox(
  request: Request,
  env: Env,
  inboxId: string
): Promise<boolean> {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return false;
  const token = header.slice(7).trim();
  if (!token || token.length < 16) return false;

  const row = await env.DB.prepare('SELECT token_hash FROM inboxes WHERE inbox_id = ?')
    .bind(inboxId)
    .first<{ token_hash: string }>();
  if (!row?.token_hash) return false;

  const actualHash = await sha256Hex(token);
  return timingSafeEqual(actualHash, row.token_hash);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Health & VAPID public key discovery
      if (request.method === 'GET' && path === '/v1/health') {
        return json(
          {
            ok: true,
            vapidPublicKey: env.VAPID_PUBLIC_KEY || undefined,
          },
          200,
          origin
        );
      }

      // Register a new anonymous inbox (stores only SHA-256 hash of secret token)
      if (request.method === 'POST' && path === '/v1/inboxes') {
        const body = (await request.json()) as { inboxId?: string; tokenHash?: string };
        const inboxId = (body.inboxId || '').trim().toLowerCase();
        const tokenHash = (body.tokenHash || '').trim().toLowerCase();

        if (!INBOX_ID_PATTERN.test(inboxId)) {
          return json({ error: 'Invalid inbox address format.' }, 400, origin);
        }
        if (!/^[a-f0-9]{64}$/.test(tokenHash)) {
          return json({ error: 'Invalid token hash.' }, 400, origin);
        }

        const existing = await env.DB.prepare('SELECT inbox_id FROM inboxes WHERE inbox_id = ?')
          .bind(inboxId)
          .first();
        if (existing) {
          return json({ error: 'Inbox address already exists. Please retry.' }, 409, origin);
        }

        await env.DB.prepare(
          'INSERT INTO inboxes (inbox_id, token_hash, created_at) VALUES (?, ?, ?)'
        )
          .bind(inboxId, tokenHash, Date.now())
          .run();

        return json({ inboxId }, 201, origin);
      }

      // POST /v1/inbox/:inboxId/messages — anyone with the address can drop VEX2 ciphertext
      const sendMatch = path.match(/^\/v1\/inbox\/([a-z0-9-]+)\/messages$/);
      if (sendMatch && request.method === 'POST') {
        const inboxId = sendMatch[1].toLowerCase();
        if (!INBOX_ID_PATTERN.test(inboxId)) {
          return json({ error: 'Invalid inbox address.' }, 400, origin);
        }

        const inbox = await env.DB.prepare('SELECT inbox_id FROM inboxes WHERE inbox_id = ?')
          .bind(inboxId)
          .first();
        if (!inbox) {
          return json({ error: 'Inbox not found.' }, 404, origin);
        }

        const body = (await request.json()) as { armored?: string };
        const armored = (body.armored || '').trim();
        if (!armored.startsWith('VEX2:')) {
          return json({ error: 'Only VEX2 sealed messages are accepted.' }, 400, origin);
        }
        if (armored.length > MAX_ARMORED_LENGTH) {
          return json({ error: 'Sealed item exceeds maximum relay size (2 MB).' }, 413, origin);
        }

        const id = crypto.randomUUID();
        const createdAt = Date.now();
        const expiresAt = createdAt + MESSAGE_TTL_MS;

        await env.DB.prepare(
          'INSERT INTO messages (id, inbox_id, armored, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
        )
          .bind(id, inboxId, armored, createdAt, expiresAt)
          .run();

        // Dispatch discreet Web Push pings (zero content, zero sender metadata)
        const subs = await env.DB.prepare(
          'SELECT id, endpoint FROM push_subscriptions WHERE inbox_id = ?'
        )
          .bind(inboxId)
          .all<{ id: string; endpoint: string }>();

        for (const sub of subs.results ?? []) {
          try {
            const status = await sendDiscreetPush(sub.endpoint, env);
            if (status === 404 || status === 410) {
              await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?')
                .bind(sub.id)
                .run();
            }
          } catch {
            // Never fail message delivery if a push endpoint is temporarily unreachable
          }
        }

        return json({ id, createdAt }, 201, origin);
      }

      // GET /v1/inbox/:inboxId/messages — authenticated recipient fetches waiting envelopes
      if (sendMatch && request.method === 'GET') {
        const inboxId = sendMatch[1].toLowerCase();
        if (!(await authorizeInbox(request, env, inboxId))) {
          return json({ error: 'Unauthorized.' }, 401, origin);
        }

        const rows = await env.DB.prepare(
          'SELECT id, armored, created_at AS createdAt FROM messages WHERE inbox_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 100'
        )
          .bind(inboxId, Date.now())
          .all<{ id: string; armored: string; createdAt: number }>();

        return json({ messages: rows.results ?? [] }, 200, origin);
      }

      // DELETE /v1/inbox/:inboxId/messages/:id — ack after saving encrypted copy locally
      const deleteMsgMatch = path.match(/^\/v1\/inbox\/([a-z0-9-]+)\/messages\/([a-z0-9-]+)$/);
      if (deleteMsgMatch && request.method === 'DELETE') {
        const inboxId = deleteMsgMatch[1].toLowerCase();
        const messageId = deleteMsgMatch[2];
        if (!(await authorizeInbox(request, env, inboxId))) {
          return json({ error: 'Unauthorized.' }, 401, origin);
        }

        await env.DB.prepare('DELETE FROM messages WHERE id = ? AND inbox_id = ?')
          .bind(messageId, inboxId)
          .run();

        return json({ ok: true }, 200, origin);
      }

      // POST/DELETE /v1/inbox/:inboxId/push — manage Web Push subscriptions
      const pushMatch = path.match(/^\/v1\/inbox\/([a-z0-9-]+)\/push$/);
      if (pushMatch && (request.method === 'POST' || request.method === 'DELETE')) {
        const inboxId = pushMatch[1].toLowerCase();
        if (!(await authorizeInbox(request, env, inboxId))) {
          return json({ error: 'Unauthorized.' }, 401, origin);
        }

        const body = (await request.json()) as {
          endpoint?: string;
          keys?: { p256dh?: string; auth?: string };
        };
        const endpoint = (body.endpoint || '').trim();
        if (!endpoint || !endpoint.startsWith('https://')) {
          return json({ error: 'Invalid push endpoint.' }, 400, origin);
        }

        if (request.method === 'DELETE') {
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE inbox_id = ? AND endpoint = ?')
            .bind(inboxId, endpoint)
            .run();
          return json({ ok: true }, 200, origin);
        }

        const p256dh = (body.keys?.p256dh || '').trim();
        const auth = (body.keys?.auth || '').trim();
        if (!p256dh || !auth) {
          return json({ error: 'Missing push encryption keys.' }, 400, origin);
        }

        await env.DB.prepare(
          `INSERT INTO push_subscriptions (id, inbox_id, endpoint, p256dh, auth, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET inbox_id = excluded.inbox_id, p256dh = excluded.p256dh, auth = excluded.auth`
        )
          .bind(crypto.randomUUID(), inboxId, endpoint, p256dh, auth, Date.now())
          .run();

        return json({ ok: true }, 201, origin);
      }

      return json({ error: 'Not found.' }, 404, origin);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error.';
      return json({ error: msg }, 500, origin);
    }
  },

  // Scheduled cleanup of expired ciphertext envelopes
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    await env.DB.prepare('DELETE FROM messages WHERE expires_at <= ?').bind(Date.now()).run();
  },
};
