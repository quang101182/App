/**
 * Banc v1.37.0 — un client qui paie garde son accès, un client remboursé ou parti le perd. Vraie route /api/verify.
 *   node test/test_abonne_apres_essai.mjs              → tout doit être vert
 *   node test/test_abonne_apres_essai.mjs --mutations  → chaque sabotage du code doit virer au rouge
 */
import { readFileSync, cpSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ici = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.BANC_SRC || join(ici, '..', 'src');

if (process.argv.includes('--mutations')) {
  const M = [
    ['fin d essai gardée', 'index.js', "if (internal === 'active') delete d.expiresAt;\n  else if (s.trial_end &&", 'if (s.trial_end &&', '&& (internal === \'on_trial\' || !avant))', ')'],
    ['endsAt gardé', 'index.js', 'if (vivant && s.cancel_at_period_end === false)', 'if (false)'],
    ['remboursé rouvert', 'index.js', '(!d.remboursee || Date.parse(data.current_period_end) > Date.parse(d.remboursee))', 'true'],
    ['ordre ignoré', 'index.js', '=> Date.parse(s.modified_at) < Date.parse(dernier)', '=> false'],
    ['remboursement sans filtre', 'index.js', ' || !(await concerneLaCle(data, d, scope, type, env))', ''],
    ['remboursement partiel', 'index.js', "data.status === 'partially_refunded'", 'false'],
    ['pack refusé après remboursement', 'index.js', 'if (!d.revoked && d.source', 'if (d.source'],
    ['statut supposé cru', 'index.js', 'd.lsStatusAssumed ? null : d.lsStatus', 'd.lsStatus'],
    ['packs confondus', 'index.js', "d.lsStatus === 'pack' && commande &&", 'false &&'],
    ['jours remboursés conservés', 'index.js', "!d.revoked && d.lsStatus === 'pack' && d.expiresAt", "d.lsStatus === 'pack' && d.expiresAt"],
    ['compteur arrondi', 'stt_garde.js', 'String(ms(total))', 'String(Math.round(total))'],
    ['tolérance large', 'stt_sante.js', '<= 0.01', '<= 5'],
  ];
  let rates = 0;
  const base = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { encoding: 'utf8' });
  if (base.status !== 0) { console.log('🔴 base rouge : sabotages sans valeur'); process.exit(1); }
  for (const [nom, f, ...r] of M) {
    const dir = mkdtempSync(join(tmpdir(), 'banc-swp-'));
    cpSync(SRC, dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    let s = readFileSync(join(dir, f), 'utf8').replaceAll('\r\n', '\n');
    for (let i = 0; i < r.length; i += 2) {
      if (!s.includes(r[i])) throw new Error('motif absent : ' + nom);
      s = s.replace(r[i], r[i + 1]);
    }
    writeFileSync(join(dir, f), s);
    const p = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, BANC_SRC: dir }, encoding: 'utf8' });
    const rouge = p.status === 1 && /❌/.test(p.stdout);
    console.log(rouge ? 'ROUGE attendu' : '🔴 NON VU', '·', nom, '·', (p.stdout.match(/❌ .*/) || [p.stderr.slice(0, 200)])[0]);
    if (!rouge) rates++;
    rmSync(dir, { recursive: true });
  }
  process.exit(rates ? 1 : 0);
}

const charger = (f) => import(pathToFileURL(join(SRC, f)));
const worker = (await charger('index.js')).default;
const { compterVolume, etatGarde } = await charger('stt_garde.js');
const { lireSante } = await charger('stt_sante.js');

const SECRET = 'whsec_bancdetest0123456789', ADMIN = 'banc-admin-token';
const jours = (n) => new Date(Date.now() + n * 86400000).toISOString();
function makeEnv() {
  const m = new Map(Object.entries({ 'cfg:polar_webhook_secret': SECRET, 'cfg:polar_swp_benefit_id': 'ben-abo',
    'cfg:polar_swp_pack_benefit_id': 'ben-pack', 'cfg:polar_api_key': 'x' }));
  return { ADMIN_TOKEN: ADMIN, PRO_KV: {
    async get(k, t) { const v = m.get(k) ?? null; return v !== null && t === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, String(v)); }, async delete(k) { m.delete(k); },
    async list({ prefix }) { return { list_complete: true, keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; } } };
}
const attente = [], ctx = { waitUntil: (p) => attente.push(p) };
let distant = null, seq = 0;
globalThis.fetch = async (u) => new Response(JSON.stringify(String(u).includes('/license-keys/')
  ? { key: 'SWP-' + String(u).split('/').pop() } : String(u).includes('/subscriptions/') ? distant : {}));
async function hook(env, type, data) {
  const body = JSON.stringify({ type, data: { customer: { email: 'c@client.fr' }, ...data } }), id = 'e' + ++seq, ts = String(Math.floor(Date.now() / 1000));
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = 'v1,' + btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${id}.${ts}.${body}`)))));
  const r = await worker.fetch(new Request('https://gw.test/webhook/polar', { method: 'POST', body,
    headers: { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': sig } }), env, ctx);
  await Promise.allSettled(attente.splice(0));
  return r.json();
}
const PERIODE = jours(30);
const abo = (status, x = {}) => ['subscription.updated', { id: 'sub-1', status, product: { metadata: { app: 'swp' } },
  cancel_at_period_end: false, ends_at: null, trial_end: jours(-0.01), current_period_end: PERIODE, modified_at: jours(0), ...x }];
const cle = (benefit_id = 'ben-abo', subscription_id = 'sub-1', lk = 'LK') => ['benefit_grant.created', { benefit_id, subscription_id, properties: { license_key_id: lk } }];
const acces = async (env, k = 'SWP-LK') => (await worker.fetch(new Request('https://gw.test/api/verify', { method: 'POST', headers: { 'X-Pro-Key': k } }), env, ctx)).status === 200;
let rouge = 0;
const ok = (nom, c) => { console.log(c ? '  ✅' : '  ❌', nom); if (!c) rouge++; };
async function abonne(x) { const e = makeEnv(); await hook(e, ...abo('trialing', { trial_end: jours(3), modified_at: jours(-1) })); await hook(e, ...cle()); if (x !== null) await hook(e, ...abo('active', x)); return e; }

let e = await abonne(null);
ok('essai en cours : accès', await acces(e));
await hook(e, ...abo('past_due'));
ok('essai → paiement échoué : garde seulement la fin d essai déjà connue', (await e.PRO_KV.get('pro:SWP-LK', 'json')).expiresAt > jours(2));
e = await abonne();
ok('A. essai → payé : accès (webhook)', await acces(e));
await hook(e, ...abo('past_due', { modified_at: jours(0.001) }));
ok('A. abonné en relance de paiement : accès', await acces(e));
e = makeEnv(); await hook(e, ...abo('active')); await hook(e, ...cle());
ok('A. état arrivé avant la clé : accès', await acces(e));
e = await abonne(null); distant = abo('active')[1];
await worker.fetch(new Request('https://gw.test/admin/swp/sync-polar-status', { method: 'POST', headers: { Authorization: 'Bearer ' + ADMIN } }), e, ctx);
ok('A. synchro manuelle : accès, fin d essai retirée', await acces(e) && !(await e.PRO_KV.get('pro:SWP-LK', 'json')).expiresAt);

e = await abonne({ cancel_at_period_end: true, ends_at: jours(-0.001) });
ok('B. résilié, période finie : fermé', !(await acces(e)));
e = await abonne({ cancel_at_period_end: true, ends_at: jours(5) });
await hook(e, ...abo('active', { modified_at: jours(0.001) }));
ok('B. résiliation annulée : plus de date de fin', (await e.PRO_KV.get('pro:SWP-LK', 'json')).endsAt === null);
await hook(e, ...abo('trialing', { trial_end: jours(-1), modified_at: jours(-2) }));
ok('D. vieil événement « essai » reçu en retard : ignoré', await acces(e));

const remb = (x = {}) => ['order.refunded', { status: 'refunded', subscription_id: 'sub-1', product: { metadata: { app: 'swp' } }, ...x }];
e = await abonne({ cancel_at_period_end: true, ends_at: jours(30) });
await hook(e, ...remb({ product: { metadata: { app: 'dkpc' } }, subscription_id: 'sub-dk' }));
ok('C. remboursement d un AUTRE produit : accès gardé', await acces(e));
await hook(e, 'benefit_grant.revoked', { benefit_id: 'ben-dictokey', subscription_id: 'sub-1' });
ok('C. bénéfice d un AUTRE produit retiré : accès gardé', await acces(e));
await hook(e, ...remb({ status: 'partially_refunded' }));
ok('C. remboursement partiel : accès gardé', await acces(e));
await hook(e, ...remb());
ok('C. remboursement complet : fermé', !(await acces(e)));
await hook(e, ...abo('active', { cancel_at_period_end: true, ends_at: jours(30), modified_at: jours(0.001) }));
ok('C. remboursé et résilié : reste fermé', !(await acces(e)));
await hook(e, ...cle('ben-pack', null, 'PK'));
ok('C. il rachète un pack : accès', await acces(e, 'SWP-PK'));
e = await abonne(); await hook(e, ...remb()); await hook(e, ...abo('active', { modified_at: jours(0.001) }));
ok('C. remboursé, non résilié, même période : reste fermé', !(await acces(e)));
await hook(e, ...abo('active', { current_period_end: jours(60), modified_at: jours(0.002) }));
ok('C. mois suivant payé : rouvert', await acces(e));
e = makeEnv(); await hook(e, ...cle()); await hook(e, ...abo('past_due'));
ok('A. statut supposé puis paiement échoué, essai fini : fermé', !(await acces(e)));
const pack = (order_id, lk) => ['benefit_grant.created', { benefit_id: 'ben-pack', subscription_id: null, order_id, properties: { license_key_id: lk } }];
e = makeEnv(); await hook(e, ...pack('o1', 'P1')); await hook(e, ...pack('o2', 'P2')); await hook(e, ...remb({ id: 'o1', subscription_id: null }));
await hook(e, 'benefit_grant.revoked', { benefit_id: 'ben-pack', subscription_id: null, order_id: 'o1' });
const fin = (await e.PRO_KV.get('pro:SWP-P2', 'json')).expiresAt;
ok('C. 2 packs, 1 remboursé (2 événements) : accès, 30 jours retirés une seule fois', await acces(e, 'SWP-P2') && fin > jours(29) && fin < jours(31));
await hook(e, ...remb({ id: 'o2', subscription_id: null }));
ok('C. 2e pack remboursé : fermé', !(await acces(e, 'SWP-P2')));
await hook(e, ...pack('o3', 'P3'));
ok('C. nouveau pack après remboursement : 30 jours, pas plus', await acces(e, 'SWP-P3') && (await e.PRO_KV.get('pro:SWP-P3', 'json')).expiresAt < jours(31));
e = makeEnv(); await hook(e, ...cle('ben-pack', null, 'PK')); await hook(e, 'benefit_grant.revoked', { benefit_id: 'ben-abo', subscription_id: 'sub-vieux' });
ok('C. fin d un ancien abonnement : le pack payé reste ouvert', await acces(e, 'SWP-PK'));
await hook(e, ...remb({ subscription_id: null }));
ok('C. pack remboursé : fermé', !(await acces(e, 'SWP-PK')));

// Volume : mêmes durées dans le compteur et dans le journal, KV avec métadonnées.
async function sante(durees, perdue = 0) {
  const m = new Map(), now = Date.now();
  const kv = { async get(k) { return m.get(k)?.v ?? null; }, async put(k, v, o) { m.set(k, { v, metadata: o?.metadata }); }, async delete(k) { m.delete(k); },
    async list({ prefix }) { return { list_complete: true, keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, x]) => ({ name, metadata: x.metadata })) }; } };
  for (const [i, s] of durees.entries()) {
    if (i >= perdue) await compterVolume(kv, s, null, now);
    const at = new Date(now).toISOString();
    await kv.put(`sante:${at}:${i}`, '', { metadata: { at, plateforme: 'swp', moteur: 'mai2', issue: 'succes', duree_s: s } });
  }
  const g = await etatGarde(kv, now, ['swp']); await lireSante(kv, g, now); return g;
}
let g = await sante([59.24, 59.24]);
ok('E. 2 audios réels du 26/12 (118,48 s) : collecte complète', g.qualite_collecte === 'observee' && g.compteur_s === 118.48);
g = await sante(Array.from({ length: 300 }, (_, i) => 3.337 + i / 7));
ok('E. 300 audios : aucune dérive', g.qualite_collecte === 'observee');
g = await sante([0.8, 40.1, 12.3], 1);
ok('E. 1 audio de 0,8 s perdu : toujours signalé', g.qualite_collecte === 'degradee');
console.log(rouge ? `🔴 ${rouge} échec(s)` : '🟢 tout est vert');
process.exit(rouge ? 1 : 0);
