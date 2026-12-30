# Vex Zero-Knowledge Relay

A tiny Cloudflare Worker + D1 relay that stores **only `VEX2:...` ciphertext** and sends **discreet Web Push pings** (*"Vex · New sealed message"* — zero content, zero sender metadata).

## Deploy (3 steps)

1. **Create the D1 database and apply the schema:**
   ```bash
   cd relay
   npx wrangler d1 create vex-relay
   # Copy the returned database_id into wrangler.toml
   npx wrangler d1 execute vex-relay --remote --file=./schema.sql
   ```

2. **Generate VAPID keys for Web Push & save as secrets:**
   ```bash
   node -e "const crypto = require('crypto'); const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }); const pub = publicKey.export({ format: 'jwk' }); const priv = privateKey.export({ format: 'jwk' }); const rawPub = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]).toString('base64url'); console.log('VAPID_PUBLIC_KEY=' + rawPub); console.log('VAPID_PRIVATE_KEY_JWK=' + JSON.stringify(priv));"
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY_JWK
   npx wrangler secret put VAPID_SUBJECT   # e.g. mailto:you@example.com
   ```

3. **Deploy the Worker & connect Vex:**
   ```bash
   npx wrangler deploy
   ```
   Copy your Worker URL (e.g. `https://vex-relay.<your-subdomain>.workers.dev`) and set it as `VITE_RELAY_URL` in your Vercel project settings (or enter it right inside the Vex **Inbox** tab).
