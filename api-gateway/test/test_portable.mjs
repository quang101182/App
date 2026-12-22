// Code d'entrée du PC portable (v1.82) : node test/test_portable.mjs — appelle le vrai Worker, hors réseau.
import worker from '../src/index.js';
let ko = 0; const dit = (n, ok) => { console.log((ok ? 'VERT ' : 'ROUGE ') + n); if (!ok) ko++; };
const m = new Map([['key:ELEVENLABS_KEY', 'x']]);
const KV = { get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }, list: async () => ({ keys: [], list_complete: true }) };
const base = { GATEWAY_KV: KV, WORKER_SECRET: 'maitre', ADMIN_TOKEN: 'admin', STUDIO_SECRET: 'studio' };
globalThis.fetch = async () => new Response('{}', { status: 200 });
const st = async (env, cle, chemin, method = 'GET') => (await worker.fetch(new Request('https://g' + chemin, { method, headers: { Authorization: 'Bearer ' + cle }, body: method === 'POST' ? '{}' : undefined }), env, { waitUntil() {} })).status;
const P = { ...base, PORTABLE_SECRET: 'portable' };
dit('maitre inchangé', await st(P, 'maitre', '/config') === 200 && await st(P, 'maitre', '/api/studio-secret') === 200);
dit('portable accepté : config, voix', await st(P, 'portable', '/config') === 200 && await st(P, 'portable', '/api/elevenlabs/v1/user/subscription') === 200);
dit('portable refusé : routes qui rendent une clé', await st(P, 'portable', '/api/studio-secret') === 401 && await st(P, 'portable', '/api/elevenlabs/v1/user') === 401 && await st(P, 'portable', '/api/elevenlabs/v1/user/') === 401);
dit('portable refusé : admin', await st(P, 'portable', '/admin/keys/get', 'POST') === 401);
dit('portable refusé : proxy', [401, 403].includes(await st(P, 'portable', '/proxy?url=https://example.com&s=portable')));
dit('code coupé = refusé, maitre toujours accepté', await st(base, 'portable', '/config') === 401 && await st(base, 'maitre', '/config') === 200);
dit('faux et vide refusés', await st(P, 'faux', '/config') === 401 && await st(P, '', '/config') === 401 && await st(base, 'undefined', '/config') === 401);
dit("pas compté comme ancien secret", !m.has('stat:worker_secret_prev_last_seen'));
process.exit(ko ? 1 : 0);
