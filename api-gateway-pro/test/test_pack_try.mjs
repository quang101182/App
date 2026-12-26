/**
 * Banc v1.33.0 — pack 30 jours sans renouvellement + essai gratuit SANS carte (plan `try`).
 *
 * Ce banc appelle le VRAI worker (import de src/index.js), fournisseurs simulés par un faux `fetch`, KV en
 * mémoire. Il couvre le contrat A-F (essai, POST /api/trial, webhook Polar du pack, messages d'expiration,
 * /config additif, administration). Puis :
 *   NON-RÉGRESSION — les réponses de /config, /api/verify, /api/activate et /admin/swp/overview pour des clés
 *   `pro` et `trial` sont comparées champ par champ entre la v1.31.1 (extraite de git) et la version courante ;
 *   MUTATION — la même batterie est rejouée contre la v1.31.1 (`480da2d`) : les cas NOUVEAUX DOIVENT y rougir,
 *   les cas de non-régression DOIVENT y rester verts. Un banc vert qui ne sait pas rougir ne prouve rien.
 *
 * ⚠️ Dépôt PUBLIC : clés, e-mails, jetons et adresses ci-dessous sont FACTICES (example.com, plages de
 * documentation RFC 5737).
 *
 *   node test/test_pack_try.mjs
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ICI = dirname(fileURLToPath(import.meta.url));
const COMMIT_AVANT = '480da2d';            // v1.31.1 : ni pack, ni essai gratuit
const ADMIN = 'banc-admin-factice';
const SECRET = 'whsec_bancdetest0123456789';
const BENEFIT_SUB = 'benefit-swp-sub-factice';
const BENEFIT_PACK = 'benefit-swp-pack-factice';
const JOUR = 86400 * 1000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const IP_A = '203.0.113.10', IP_B = '203.0.113.20';   // documentation (RFC 5737), jamais routées
const MESSAGE_ESSAI_EPUISE = 'Your free trial (10 minutes of audio) is used up. Buy a 30-day pack to continue.';

// ── KV en mémoire ────────────────────────────────────────────────────────────
function makeKV(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(k, type) {
      const v = store.has(k) ? store.get(k) : null;
      if (v === null || v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v) { store.set(k, typeof v === 'string' ? v : JSON.stringify(v)); },
    async delete(k) { store.delete(k); },
    async list({ prefix }) {
      return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true, cursor: '' };
    },
  };
}

function makeEnv() {
  return {
    ADMIN_TOKEN: ADMIN,
    RESEND_API_KEY: 'resend-factice',
    PRO_KV: makeKV({
      'apikey:GEMINI_KEY': 'factice', 'apikey:GROQ_KEY': 'factice', 'apikey:AZURE_SPEECH_KEY': 'factice',
      'apikey:ASSEMBLYAI_KEY': 'factice', 'apikey:DEEPSEEK_KEY': 'factice', 'apikey:AZURE_KEY': 'factice',
      'cfg:azure:region': 'francecentral',
      'cfg:polar_webhook_secret': SECRET, 'cfg:polar_swp_benefit_id': BENEFIT_SUB,
      'cfg:polar_swp_pack_benefit_id': BENEFIT_PACK, 'cfg:polar_api_key': 'polar-factice',
    }),
  };
}

const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const settle = () => Promise.allSettled(pending.splice(0)).then(() => undefined);

// ── Faux fournisseurs ────────────────────────────────────────────────────────
let fournisseur = {};                       // { groq: {status, duration}, mai: {status, ms} }
let appels = {};
let mails = [];
function raz() { fournisseur = {}; appels = { groq: 0, mai: 0, polarCle: 0, polarSub: 0, resend: 0, autre: 0 }; mails = []; }
raz();
const JSON_H = { 'Content-Type': 'application/json' };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes('api.groq.com')) {
    appels.groq++;
    const f = fournisseur.groq || {}, s = f.status || 200;
    return new Response(s >= 400 ? '{"error":"banc"}' : JSON.stringify({ text: 'ok', duration: f.duration ?? 30 }), { status: s, headers: JSON_H });
  }
  if (u.includes('cognitiveservices.azure.com')) {
    appels.mai++;
    const f = fournisseur.mai || {}, s = f.status || 200;
    return new Response(s >= 400 ? '{"error":"banc"}' : JSON.stringify({ combinedPhrases: [], durationMilliseconds: f.ms ?? 30000 }), { status: s, headers: JSON_H });
  }
  if (u.includes('/v1/license-keys/')) {
    appels.polarCle++;
    return new Response(JSON.stringify({ key: 'SWP-' + u.split('/').pop().toUpperCase() }), { headers: JSON_H });
  }
  if (u.includes('/v1/subscriptions/')) {
    appels.polarSub++;
    return new Response(JSON.stringify({ status: 'active', current_period_end: '2027-01-18T00:00:00Z' }), { headers: JSON_H });
  }
  if (u.includes('api.resend.com')) {
    appels.resend++;
    mails.push(JSON.parse(init.body));
    return new Response('{"id":"banc"}', { headers: JSON_H });
  }
  appels.autre++;
  return new Response('[{"translations":[{"text":"ok","to":"fr"}]}]', { headers: JSON_H });
};

// ── Appels ───────────────────────────────────────────────────────────────────
async function appeler(worker, env, chemin, { methode = 'POST', cle, entetes = {}, corps } = {}) {
  // Limite de débit : 10/min par clé — le banc efface ses compteurs entre deux appels (sauf ceux de /api/trial).
  for (const k of [...env.PRO_KV.store.keys()]) if (k.startsWith('rl:') && !k.startsWith('rl:trial:')) env.PRO_KV.store.delete(k);
  const h = { 'User-Agent': UA, 'CF-Connecting-IP': IP_A, 'Content-Length': '1000', ...entetes };
  if (cle) h['X-Pro-Key'] = cle;
  const texte = corps === undefined ? '{}' : (typeof corps === 'string' ? corps : JSON.stringify(corps));
  const req = new Request(`https://gw.banc.invalid${chemin}`, { method: methode, headers: h, body: methode === 'GET' ? undefined : texte });
  let res;
  try { res = await worker.fetch(req, env, ctx); } catch (e) { await settle(); return { status: 'exception', json: null, texte: String(e) }; }
  const reponse = await res.text();
  await settle();
  let json = null; try { json = JSON.parse(reponse); } catch { /* texte */ }
  return { status: res.status, json, texte: reponse };
}
const admin = (worker, env, chemin, corps) => appeler(worker, env, chemin, { entetes: { Authorization: `Bearer ${ADMIN}` }, corps });
const config = (worker, env, cle) => appeler(worker, env, '/config', { methode: 'GET', cle });
const overview = (worker, env) => appeler(worker, env, '/admin/swp/overview', { methode: 'GET', entetes: { Authorization: `Bearer ${ADMIN}` } });

let seq = 0;
async function semerCle(env, { plan = 'pro', email = 'client@example.com', key, legacy = false, extra = {} } = {}) {
  key = key || `swp_FACTICE${String(++seq).padStart(4, '0')}`;
  const data = { email, app: 'swp', plan, created: '2026-10-01T00:00:00Z', usage: { transcriptions: 0, translations: 0 }, monthlyUsage: {}, ...extra };
  await env.PRO_KV.put(`pro:${key}`, JSON.stringify(data));
  await env.PRO_KV.put(legacy ? `email:${email}` : `email:swp:${email}`, key);
  return key;
}
const moisCourant = () => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const cleTry = (env, { email = 'essai@example.com', key, ...extra } = {}) => semerCle(env, { plan: 'try', email, key, extra: { source: 'trial-free', lsStatus: 'on_trial', expiresAt: new Date(Date.now() + 3 * JOUR).toISOString(), ...extra } });
const clePack = (env, { email = 'acheteur@example.com', key, ...extra } = {}) => semerCle(env, { plan: 'pro', email, key, extra: { source: 'polar', lsStatus: 'pack', subscriptionId: '', expiresAt: new Date(Date.now() + 10 * JOUR).toISOString(), ...extra } });
const proche = (iso, delta, tolerance = 60000) => !!iso && Math.abs(new Date(iso).getTime() - Date.now() - delta) < tolerance;
const nbCles = (env) => [...env.PRO_KV.store.keys()].filter((k) => k.startsWith('pro:')).length;
const sansPack = (env) => { env.PRO_KV.store.delete('cfg:polar_swp_pack_benefit_id'); return env; };

async function sign(body, id, ts) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`));
  return 'v1,' + btoa(String.fromCharCode(...new Uint8Array(sig)));
}
let seqW = 0;
async function webhook(worker, env, payload) {
  const body = JSON.stringify(payload);
  const id = `evt_${++seqW}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await worker.fetch(new Request('https://gw.banc.invalid/webhook/polar', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': await sign(body, id, ts) },
    body,
  }), env, ctx);
  const texte = await res.text();
  await settle();
  let json = null; try { json = JSON.parse(texte); } catch { /* texte */ }
  return { status: res.status, json };
}
const grant = (benefitId, email, licenseKeyId = 'lk-1', subscriptionId) => ({
  type: 'benefit_grant.created',
  data: { customer: { email }, benefit_id: benefitId, ...(subscriptionId ? { subscription_id: subscriptionId } : {}), properties: { license_key_id: licenseKeyId } },
});
const subEvent = (email, status, extra = {}) => ({ type: 'subscription.updated', data: { customer: { email }, status, product: { metadata: { app: 'swp' } }, ...extra } });

// Tout champ d'AVANT est présent et identique dans NOUVEAU ; aucun champ nouveau hors `autorises` (champs dont
// l'écart est vérifié à part). `ignores` = champs volatils (horodatage du calcul).
function identique(avant, apres, autorises = [], ignores = []) {
  const nettoyee = (o) => JSON.parse(JSON.stringify(o, (k, v) => (ignores.includes(k) ? undefined : v)));
  const a = nettoyee(avant), b = nettoyee(apres);
  if (!b || typeof a !== 'object' || typeof b !== 'object') return false;
  for (const k of Object.keys(a)) if (!autorises.includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  return Object.keys(b).every((k) => k in a || autorises.includes(k));
}

// ── La batterie (comportements attendus, identiques pour les deux workers visés) ─
async function batterie(worker) {
  const r = [];
  const cas = async (nom, fn) => {
    raz(); seq = 0;
    let detail;
    try { detail = await fn(); } catch (e) { detail = { ok: false, info: `exception ${e && e.message}` }; }
    r.push([nom, !!detail.ok, detail.info === undefined ? '' : String(detail.info)]);
  };

  // ══ B. POST /api/trial ════════════════════════════════════════════════════
  await cas('essai : POST /api/trial crée une clé try (200 + champs, registre, marque, aucun appel fournisseur)', async () => {
    const env = makeEnv();
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: '  Essai@Example.com ' } });
    const b = rep.json || {};
    const d = b.key ? await env.PRO_KV.get(`pro:${b.key}`, 'json') : null;
    const fp = b.key ? await env.PRO_KV.get(`fp:${b.key}`, 'json') : null;
    const ok = rep.status === 200 && b.ok === true && b.plan === 'try' && proche(b.expiresAt, 7 * JOUR)
      && JSON.stringify(b.limits) === JSON.stringify({ transcriptions: 2, translations: 20 })
      && JSON.stringify(b.trial) === JSON.stringify({ limit_seconds: 600, used_seconds: 0 })
      && !!d && d.email === 'essai@example.com' && d.app === 'swp' && d.plan === 'try' && d.source === 'trial-free'
      && d.lsStatus === 'on_trial' && !('subscriptionId' in d) && d.expiresAt === b.expiresAt && !!d.usage && !!d.monthlyUsage
      && (await env.PRO_KV.get('email:swp:essai@example.com')) === b.key
      && !!(await env.PRO_KV.get('try:essai@example.com'))
      && !!fp && /^[0-9a-f]{16}$/.test(fp.ipHash) && fp.plan === 'try'
      && appels.groq === 0 && appels.mai === 0 && appels.autre === 0;
    return { ok, info: `${rep.status} ${rep.texte.slice(0, 140)}` };
  });
  await cas('essai : e-mail d activation envoyé (libellé 10 minutes / 7 jours, aucune mention de carte)', async () => {
    const env = makeEnv();
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'essai@example.com' } });
    const mail = mails[0];
    const d = rep.json?.key ? await env.PRO_KV.get(`pro:${rep.json.key}`, 'json') : null;
    const texte = mail ? `${mail.subject}\n${mail.text}\n${mail.html}` : '';
    return { ok: appels.resend === 1 && mail.to[0] === 'essai@example.com' && /free trial/i.test(mail.subject)
      && mail.text.includes('10 minutes of audio, valid 7 days') && mail.text.includes(rep.json?.key)
      && !/card|carte|subscri/i.test(texte) && d?.emailSent === true, info: mail ? mail.subject : 'aucun mail' };
  });
  await cas('essai : already_has_key (409) si une clé vive existe déjà', async () => {
    const env = makeEnv();
    await semerCle(env, { plan: 'pro', email: 'deja@example.com', extra: { lsStatus: 'active' } });
    const avant = nbCles(env);
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'deja@example.com' } });
    return { ok: rep.status === 409 && rep.json?.error?.code === 'already_has_key'
      && rep.json.error.message === 'This email already has a SubWhisper Pro key. Open the app and enter it.'
      && nbCles(env) === avant && appels.resend === 0, info: `${rep.status} ${rep.texte.slice(0, 120)}` };
  });
  await cas('essai : already_has_key aussi via l ancien mappage email:<email>', async () => {
    const env = makeEnv();
    await semerCle(env, { plan: 'trial', email: 'ancien@example.com', legacy: true, extra: { expiresAt: new Date(Date.now() + JOUR).toISOString() } });
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'ancien@example.com' } });
    return { ok: rep.status === 409 && rep.json?.error?.code === 'already_has_key', info: `${rep.status} ${rep.texte.slice(0, 120)}` };
  });
  await cas('essai : un mappage vers une clé MORTE (pro expirée) est écrasé, la demande aboutit (200)', async () => {
    const env = makeEnv();
    await semerCle(env, { plan: 'pro', email: 'mort@example.com', extra: { expiresAt: '2026-01-01T00:00:00Z' } });
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'mort@example.com' } });
    return { ok: rep.status === 200 && (await env.PRO_KV.get('email:swp:mort@example.com')) === rep.json?.key
      && (await env.PRO_KV.get(`pro:${rep.json?.key}`, 'json'))?.plan === 'try', info: `${rep.status}` };
  });
  await cas('essai : try_already_used (409) : un seul essai par e-mail, même après expiration', async () => {
    const env = makeEnv();
    const premiere = await appeler(worker, env, '/api/trial', { corps: { email: 'une-fois@example.com' } });
    const key = premiere.json?.key;
    const d = await env.PRO_KV.get(`pro:${key}`, 'json');
    if (!d) return { ok: false, info: `première demande ${premiere.status}` };
    d.expiresAt = '2026-01-01T00:00:00Z';
    await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'une-fois@example.com' } });
    return { ok: premiere.status === 200 && rep.status === 409 && rep.json?.error?.code === 'try_already_used'
      && rep.json.error.message === 'The free trial was already used for this email.' && nbCles(env) === 1, info: `${premiere.status} puis ${rep.status} ${rep.texte.slice(0, 120)}` };
  });
  await cas('essai : try_already_used par la marque normalisée (bob+tag@example.com = bob@example.com)', async () => {
    const env = makeEnv();
    await appeler(worker, env, '/api/trial', { corps: { email: 'bob@example.com' } });
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'bob+tag@example.com' } });
    return { ok: rep.status === 409 && rep.json?.error?.code === 'try_already_used' && nbCles(env) === 1, info: `${rep.status} ${rep.texte.slice(0, 120)}` };
  });
  await cas('essai : too_many_trials (429) dès la 4e clé try sous la même empreinte en 30 j ; une autre adresse passe', async () => {
    const env = makeEnv();
    const s = [];
    for (const e of ['un@example.com', 'deux@example.com', 'trois@example.com']) s.push((await appeler(worker, env, '/api/trial', { corps: { email: e } })).status);
    const quatre = await appeler(worker, env, '/api/trial', { corps: { email: 'quatre@example.com' } });
    const ailleurs = await appeler(worker, env, '/api/trial', { corps: { email: 'cinq@example.com' }, entetes: { 'CF-Connecting-IP': IP_B } });
    return { ok: s.every((x) => x === 200) && quatre.status === 429 && quatre.json?.error?.code === 'too_many_trials'
      && quatre.json.error.message === 'Too many free trials from this network. Contact us if you think this is a mistake.'
      && ailleurs.status === 200 && nbCles(env) === 4, info: `${s.join(',')} / ${quatre.status} / ${ailleurs.status}` };
  });
  await cas('essai : les clés PRO sous la même empreinte ne comptent pas dans les 3 essais', async () => {
    const env = makeEnv();
    for (let i = 0; i < 5; i++) await semerCle(env, { email: `abonne${i}@example.com`, extra: { lsStatus: 'active' } });
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'nouveau@example.com' } });
    return { ok: rep.status === 200, info: `${rep.status}` };
  });
  await cas('essai : robot (User-Agent) refusé, rien créé', async () => {
    const env = makeEnv();
    const rep = await appeler(worker, env, '/api/trial', { corps: { email: 'robot@example.com' }, entetes: { 'User-Agent': 'curl/8.0' } });
    return { ok: rep.status === 403 && nbCles(env) === 0, info: `${rep.status}` };
  });
  await cas('essai : e-mail invalide → 400, rien créé', async () => {
    const env = makeEnv();
    const a = await appeler(worker, env, '/api/trial', { corps: { email: 'pas-une-adresse' } });
    const b = await appeler(worker, env, '/api/trial', { corps: {} });
    return { ok: a.status === 400 && b.status === 400 && nbCles(env) === 0, info: `${a.status} ${b.status}` };
  });
  await cas('essai : 5 demandes/heure par e-mail puis 429', async () => {
    const env = makeEnv();
    await semerCle(env, { email: 'insistant@example.com' });
    const s = [];
    for (let i = 0; i < 6; i++) s.push((await appeler(worker, env, '/api/trial', { corps: { email: 'insistant@example.com' } })).status);
    return { ok: s.slice(0, 5).every((x) => x === 409) && s[5] === 429, info: s.join(',') };
  });
  await cas('essai : 10 demandes/heure par empreinte réseau puis 429', async () => {
    const env = makeEnv();
    const s = [];
    for (let i = 0; i < 11; i++) {
      await semerCle(env, { email: `mail${i}@example.com` });
      s.push((await appeler(worker, env, '/api/trial', { corps: { email: `mail${i}@example.com` } })).status);
    }
    return { ok: s.slice(0, 10).every((x) => x === 409) && s[10] === 429, info: s.join(',') };
  });

  // ══ A. Plafond à vie de 600 s ═════════════════════════════════════════════
  await cas('plafond essai : 600 s atteintes → 402 trial_hours_reached AVANT le fournisseur (Groq, MAI, AssemblyAI), traduction toujours permise', async () => {
    const env = makeEnv();
    const key = await cleTry(env);
    await env.PRO_KV.put(`pv:${key}`, '600');
    const g = await appeler(worker, env, '/api/groq', { cle: key });
    const m = await appeler(worker, env, '/api/mai', { cle: key });
    const a = await appeler(worker, env, '/api/assemblyai', { cle: key });
    const d = await appeler(worker, env, '/api/deepseek', { cle: key });
    const attendu = JSON.stringify({ error: { code: 'trial_hours_reached', message: MESSAGE_ESSAI_EPUISE }, limit_seconds: 600 });
    return { ok: g.status === 402 && g.texte === attendu && m.status === 402 && a.status === 402
      && appels.groq === 0 && appels.mai === 0 && appels.autre === 1 && d.status === 200, info: `${g.status} ${g.texte.slice(0, 90)} / mai ${m.status} / deepseek ${d.status}` };
  });
  await cas('plafond essai : 599 s → passe', async () => {
    const env = makeEnv();
    const key = await cleTry(env);
    await env.PRO_KV.put(`pv:${key}`, '599');
    const g = await appeler(worker, env, '/api/groq', { cle: key });
    return { ok: g.status === 200 && appels.groq === 1, info: `${g.status}` };
  });
  await cas('plafond essai : compteur augmenté sur SUCCÈS fournisseur seulement (Groq 200 → +30 s, Groq 500 → rien, MAI 200 → +45 s, MAI 500 → rien)', async () => {
    const env = makeEnv();
    const key = await cleTry(env);
    const pv = async () => env.PRO_KV.get(`pv:${key}`);
    const tx = async () => (((await env.PRO_KV.get(`pro:${key}`, 'json')).monthlyUsage[moisCourant()] || {}).transcriptions) || 0;
    fournisseur = { groq: { status: 200, duration: 30 } };
    const g1 = await appeler(worker, env, '/api/groq', { cle: key });
    const ap1 = `${await pv()}/${await tx()}`;
    fournisseur = { groq: { status: 500 } };
    const g2 = await appeler(worker, env, '/api/groq', { cle: key });
    const ap2 = `${await pv()}/${await tx()}`;
    fournisseur = { mai: { status: 200, ms: 45000 } };
    const m1 = await appeler(worker, env, '/api/mai', { cle: key });
    const ap3 = `${await pv()}/${await tx()}`;
    // Une clé `try` n'a que 2 transcriptions/mois : on remet le compteur mensuel à zéro pour que le 4e appel
    // mesure le SEUL effet du compteur d'audio (et non le quota mensuel).
    await env.PRO_KV.put(`pro:${key}`, JSON.stringify({ ...await env.PRO_KV.get(`pro:${key}`, 'json'), monthlyUsage: {} }));
    fournisseur = { mai: { status: 500 } };
    const m2 = await appeler(worker, env, '/api/mai', { cle: key });
    const ap4 = `${await pv()}/${await tx()}`;
    return { ok: g1.status === 200 && ap1 === '30/1' && g2.status === 500 && ap2 === '30/1'
      && m1.status === 200 && ap3 === '75/2' && m2.status === 500 && ap4 === '75/0', info: `${ap1} ${ap2} ${ap3} ${ap4}` };
  });
  await cas('plafond essai : une clé PRO ne écrit jamais de compteur pv:', async () => {
    const env = makeEnv();
    const key = await semerCle(env, { email: 'pro@example.com' });
    const g = await appeler(worker, env, '/api/groq', { cle: key });
    return { ok: g.status === 200 && (await env.PRO_KV.get(`pv:${key}`)) === null, info: `${g.status}` };
  });
  await cas('plafond essai : interrupteur mensuel allumé → une clé try n est jamais refusée par le PLAFOND MENSUEL, seulement par le sien', async () => {
    const env = makeEnv();
    const key = await cleTry(env);
    await env.PRO_KV.put('cfg:plafond_mensuel', 'on');
    await env.PRO_KV.put(`pm:${moisCourant()}:${key}`, '999999');
    await env.PRO_KV.put(`pv:${key}`, '599');
    const g = await appeler(worker, env, '/api/groq', { cle: key });
    const c = await config(worker, env, key);
    await env.PRO_KV.put(`pv:${key}`, '600');
    const g2 = await appeler(worker, env, '/api/groq', { cle: key });
    return { ok: g.status === 200 && appels.groq === 1 && c.json?.hours === null && g2.status === 402
      && g2.json?.error?.code === 'trial_hours_reached' && g2.json?.limit_seconds === 600 && !('limit_hours' in g2.json), info: `${g.status} hours=${JSON.stringify(c.json?.hours)} puis ${g2.status} ${g2.texte.slice(0, 80)}` };
  });
  await cas('quota essai try : 2 transcriptions → 429 « Free trial limit reached (2 transcriptions) » sans appel fournisseur', async () => {
    const env = makeEnv();
    const key = await cleTry(env, { monthlyUsage: { [moisCourant()]: { transcriptions: 2, translations: 0 } } });
    const g = await appeler(worker, env, '/api/groq', { cle: key });
    return { ok: g.status === 429 && /Free trial limit reached \(2 transcriptions\)/.test(g.json?.error || '') && !/Monthly/.test(g.json?.error || '') && appels.groq === 0, info: `${g.status} ${g.texte.slice(0, 100)}` };
  });

  await cas('quota essai try : 20 traductions → 429 « Free trial limit reached (20 translations) », et la 19e passe', async () => {
    const env = makeEnv();
    const key = await cleTry(env, { monthlyUsage: { [moisCourant()]: { transcriptions: 0, translations: 20 } } });
    const r = await appeler(worker, env, '/api/deepseek', { cle: key });
    const env2 = makeEnv();
    const key2 = await cleTry(env2, { monthlyUsage: { [moisCourant()]: { transcriptions: 0, translations: 19 } } });
    const r2 = await appeler(worker, env2, '/api/deepseek', { cle: key2 });
    return { ok: r.status === 429 && /Free trial limit reached \(20 translations\)/.test(r.json?.error || '')
      && r2.status !== 429 && !/Free trial limit/.test(r2.json?.error || ''),
      info: `20 : ${r.status} ${r.texte.slice(0, 80)} | 19 : ${r2.status} ${r2.texte.slice(0, 80)}` };
  });

  // ══ D. Messages d'expiration ══════════════════════════════════════════════
  await cas('/config : clé expirée → 403 code expired (avec expiresAt)', async () => {
    const env = makeEnv();
    const key = await semerCle(env, { email: 'fini@example.com', extra: { expiresAt: '2026-12-01T00:00:00Z' } });
    const c = await config(worker, env, key);
    return { ok: c.status === 403 && c.json?.error === 'This key expired.' && c.json?.code === 'expired' && c.json?.expiresAt === '2026-12-01T00:00:00Z', info: `${c.status} ${c.texte.slice(0, 100)}` };
  });
  await cas('/config : clé révoquée → 403 code revoked', async () => {
    const env = makeEnv();
    const key = await semerCle(env, { email: 'annulee@example.com', extra: { revoked: true } });
    const c = await config(worker, env, key);
    return { ok: c.status === 403 && c.json?.error === 'This key was cancelled.' && c.json?.code === 'revoked', info: `${c.status} ${c.texte.slice(0, 100)}` };
  });
  await cas('/config : abonnement terminé (endsAt passé) → 403 code revoked', async () => {
    const env = makeEnv();
    const key = await semerCle(env, { email: 'termine@example.com', extra: { lsStatus: 'cancelled', endsAt: '2026-12-01T00:00:00Z' } });
    const c = await config(worker, env, key);
    return { ok: c.status === 403 && c.json?.code === 'revoked', info: `${c.status} ${c.texte.slice(0, 100)}` };
  });
  await cas('/config : clé inconnue → toujours 403 Invalid key ; /api/verify d une clé expirée → inchangé', async () => {
    const env = makeEnv();
    const c = await config(worker, env, 'swp_INCONNUE0000000000000000');
    const key = await semerCle(env, { email: 'fini2@example.com', extra: { expiresAt: '2026-12-01T00:00:00Z' } });
    const v = await appeler(worker, env, '/api/verify', { cle: key });
    return { ok: c.status === 403 && c.json?.error === 'Invalid key' && v.status === 403 && v.json?.error === 'Invalid, expired, or revoked key', info: `${c.status} ${c.texte} / verify ${v.status}` };
  });
  await cas('/api/activate : essai gratuit expiré → « Free trial ended. Buy a 30-day pack to continue. »', async () => {
    const env = makeEnv();
    await cleTry(env, { email: 'essai-fini@example.com', expiresAt: '2026-12-01T00:00:00Z' });
    const a = await appeler(worker, env, '/api/activate', { corps: { email: 'essai-fini@example.com' } });
    return { ok: a.status === 403 && a.json?.error === 'Free trial ended. Buy a 30-day pack to continue.', info: `${a.status} ${a.texte.slice(0, 100)}` };
  });
  await cas('/api/activate : pack expiré → « Your 30-day pack ended on <date>. Buy a new one to continue. »', async () => {
    const env = makeEnv();
    await clePack(env, { expiresAt: '2026-12-05T00:00:00Z' });
    const a = await appeler(worker, env, '/api/activate', { corps: { email: 'acheteur@example.com' } });
    return { ok: a.status === 403 && a.json?.error === 'Your 30-day pack ended on 2026-12-05. Buy a new one to continue.', info: `${a.status} ${a.texte.slice(0, 100)}` };
  });
  await cas('/api/activate : essai ancien / abonnement → messages actuels inchangés', async () => {
    const env = makeEnv();
    await semerCle(env, { plan: 'trial', email: 'vieux-essai@example.com', extra: { expiresAt: '2026-12-01T00:00:00Z' } });
    await semerCle(env, { email: 'vieux-annule@example.com', extra: { revoked: true } });
    const a = await appeler(worker, env, '/api/activate', { corps: { email: 'vieux-essai@example.com' } });
    const b = await appeler(worker, env, '/api/activate', { corps: { email: 'vieux-annule@example.com' } });
    return { ok: a.status === 403 && a.json?.error === 'Trial expired. Please subscribe to continue.'
      && b.status === 403 && b.json?.error === 'Subscription cancelled or expired. Please renew.', info: `${a.json?.error} | ${b.json?.error}` };
  });

  // ══ C. Pack 30 jours (webhook Polar) ══════════════════════════════════════
  await cas('pack : benefit_grant.created du bon bénéfice → clé pro/pack, expire à 30 j, sans abonnement', async () => {
    const env = makeEnv();
    const w = await webhook(worker, env, grant(BENEFIT_PACK, 'acheteur@example.com', 'pk-1'));
    const d = await env.PRO_KV.get('pro:SWP-PK-1', 'json');
    return { ok: w.status === 200 && w.json?.action === 'created_or_reactivated' && w.json?.pack === true
      && (await env.PRO_KV.get('email:swp:acheteur@example.com')) === 'SWP-PK-1'
      && d?.plan === 'pro' && d.lsStatus === 'pack' && d.source === 'polar' && d.subscriptionId === ''
      && !('endsAt' in d) && proche(d.expiresAt, 30 * JOUR) && d.revoked === false && d.polarLicenseKeyId === 'pk-1'
      && appels.polarCle === 1 && appels.polarSub === 0, info: `${w.status} ${JSON.stringify(w.json)} lsStatus=${d?.lsStatus}` };
  });
  await cas('pack : e-mail « 30-day pack, no renewal, valid until <date> »', async () => {
    const env = makeEnv();
    await webhook(worker, env, grant(BENEFIT_PACK, 'acheteur@example.com', 'pk-1'));
    const mail = mails[0];
    const d = await env.PRO_KV.get('pro:SWP-PK-1', 'json');
    const date = d ? new Date(d.expiresAt).toISOString().slice(0, 10) : '?';
    return { ok: !!d && appels.resend === 1 && mail.subject.includes('30-day pack active')
      && mail.text.includes(`Your 30-day pack, no renewal, is valid until ${date}.`) && d.emailSent === true, info: mail ? mail.subject : 'aucun mail' };
  });
  await cas('pack : un 2e achat prolonge de 30 j (max(maintenant, fin en cours) + 30 j)', async () => {
    const env = makeEnv();
    await webhook(worker, env, grant(BENEFIT_PACK, 'acheteur@example.com', 'pk-1'));
    const e1 = (await env.PRO_KV.get('pro:SWP-PK-1', 'json')).expiresAt;
    await webhook(worker, env, grant(BENEFIT_PACK, 'acheteur@example.com', 'pk-1'));
    const d = await env.PRO_KV.get('pro:SWP-PK-1', 'json');
    return { ok: proche(d.expiresAt, 60 * JOUR, 120000) && Math.abs(new Date(d.expiresAt) - new Date(e1) - 30 * JOUR) < 60000
      && d.lsStatus === 'pack' && (await env.PRO_KV.get('email:swp:acheteur@example.com')) === 'SWP-PK-1', info: `e1=${e1} e2=${d.expiresAt}` };
  });
  await cas('pack : achat sur un pack EXPIRÉ → repart de maintenant + 30 j (pas de l ancienne fin)', async () => {
    const env = makeEnv();
    await clePack(env, { key: 'swp_PACKEXPIRE000000000000', expiresAt: '2026-11-01T00:00:00Z' });
    await webhook(worker, env, grant(BENEFIT_PACK, 'acheteur@example.com', 'pk-9'));
    const d = await env.PRO_KV.get('pro:SWP-PK-9', 'json');
    return { ok: proche(d.expiresAt, 30 * JOUR) && !('endsAt' in d) && !(await env.PRO_KV.get('pro:swp_PACKEXPIRE000000000000')), info: d.expiresAt };
  });
  await cas('pack : un ancien essai (fin, résiliation, statut supposé) ne laisse rien derrière lui, pendingsub n est pas lu', async () => {
    const env = makeEnv();
    await semerCle(env, { plan: 'trial', email: 'converti@example.com', extra: { lsStatus: 'on_trial', subscriptionId: 'sub-vieux', endsAt: '2026-12-10T00:00:00Z', renewsAt: '2026-12-10T00:00:00Z', cancelAtPeriodEnd: true, lsStatusAssumed: true, expiresAt: '2026-12-10T00:00:00Z' } });
    await env.PRO_KV.put('pendingsub:swp:converti@example.com', JSON.stringify({ status: 'active' }));
    await webhook(worker, env, grant(BENEFIT_PACK, 'converti@example.com', 'pk-5'));
    const d = await env.PRO_KV.get('pro:SWP-PK-5', 'json');
    return { ok: d?.plan === 'pro' && d.lsStatus === 'pack' && !('endsAt' in d) && !('renewsAt' in d) && !('cancelAtPeriodEnd' in d)
      && !('lsStatusAssumed' in d) && d.subscriptionId === '' && proche(d.expiresAt, 30 * JOUR)
      && !!(await env.PRO_KV.get('pendingsub:swp:converti@example.com')), info: JSON.stringify(d).slice(0, 200) };
  });
  await cas('pack : achat par un ABONNÉ actif → ignoré, abonnement intact, aucune clé créée', async () => {
    const env = makeEnv();
    const key = await semerCle(env, { plan: 'pro', email: 'abonne@example.com', extra: { source: 'polar', subscriptionId: 'sub-vivant', lsStatus: 'active' } });
    const w = await webhook(worker, env, grant(BENEFIT_PACK, 'abonne@example.com', 'pk-9'));
    const d = await env.PRO_KV.get(`pro:${key}`, 'json');
    return { ok: w.status === 200 && w.json?.action === 'ignored' && w.json?.reason === 'pack on an active subscriber'
      && d?.lsStatus === 'active' && d?.subscriptionId === 'sub-vivant' && !('expiresAt' in d)
      && (await env.PRO_KV.get(`email:swp:abonne@example.com`)) === key && !(await env.PRO_KV.get('pro:SWP-PK-9')),
      info: `${w.status} ${JSON.stringify(w.json)} lsStatus=${d?.lsStatus} sub=${d?.subscriptionId}` };
  });
  await cas('essai gratuit : /api/assemblyai refusé (402), aucun appel fournisseur', async () => {
    const env = makeEnv();
    const key = await cleTry(env);
    const r = await appeler(worker, env, '/api/assemblyai', { cle: key });
    return { ok: r.status === 402 && r.json?.error?.code === 'trial_hours_reached' && appels.autre === 0 && appels.groq === 0 && appels.mai === 0,
      info: `${r.status} ${r.texte.slice(0, 100)}` };
  });
  await cas('pack : bénéfice inconnu ignoré (aucune clé, aucun appel Polar)', async () => {
    const env = makeEnv();
    const w = await webhook(worker, env, grant('benefit-d-un-autre-produit', 'x@example.com', 'lk-x'));
    return { ok: w.status === 200 && w.json?.action === 'ignored' && w.json?.reason === 'benefit of another product'
      && nbCles(env) === 0 && appels.polarCle === 0, info: JSON.stringify(w.json) };
  });
  await cas('pack : bénéfice de pack absent du KV → l événement reste ignoré comme un bénéfice inconnu', async () => {
    const env = sansPack(makeEnv());
    const w = await webhook(worker, env, grant(BENEFIT_PACK, 'x@example.com', 'lk-x'));
    return { ok: w.status === 200 && w.json?.action === 'ignored' && nbCles(env) === 0 && appels.polarCle === 0, info: JSON.stringify(w.json) };
  });
  await cas('abonnement : benefit_grant.created de l abonnement → chemin inchangé (active supposé, subscriptionId)', async () => {
    const env = makeEnv();
    const w = await webhook(worker, env, grant(BENEFIT_SUB, 'abonne@example.com', 'lk-2', 'sub-2'));
    const d = await env.PRO_KV.get('pro:SWP-LK-2', 'json');
    return { ok: w.status === 200 && w.json?.action === 'created_or_reactivated' && w.json?.pack !== true
      && d.lsStatus === 'active' && d.lsStatusAssumed === true && d.subscriptionId === 'sub-2' && d.plan === 'pro' && !('expiresAt' in d), info: JSON.stringify(d).slice(0, 160) };
  });
  await cas('pack : order.refunded et benefit_grant.revoked révoquent la clé pack (recherche par e-mail)', async () => {
    const env = makeEnv();
    await clePack(env, { key: 'swp_PACKREMBOURSE00000000' });
    await clePack(env, { key: 'swp_PACKREVOQUE00000000000', email: 'acheteur2@example.com' });
    const a = await webhook(worker, env, { type: 'order.refunded', data: { customer: { email: 'acheteur@example.com' } } });
    const b = await webhook(worker, env, { type: 'benefit_grant.revoked', data: { customer: { email: 'acheteur2@example.com' } } });
    const d1 = await env.PRO_KV.get('pro:swp_PACKREMBOURSE00000000', 'json');
    const d2 = await env.PRO_KV.get('pro:swp_PACKREVOQUE00000000000', 'json');
    const act = await appeler(worker, env, '/api/activate', { corps: { email: 'acheteur@example.com' } });
    return { ok: a.json?.action === 'revoked' && b.json?.action === 'revoked' && d1.revoked === true && d2.revoked === true && act.status === 403, info: `d1=${d1.revoked} d2=${d2.revoked}` };
  });
  await cas('pack : sync-polar-status l ignore (aucun subscriptionId, aucune requête /subscriptions/)', async () => {
    const env = makeEnv();
    await clePack(env, { key: 'swp_PACKSYNC000000000000000' });
    await semerCle(env, { email: 'abonne@example.com', extra: { source: 'polar', subscriptionId: 'sub-7', lsStatus: 'active' } });
    const s = await admin(worker, env, '/admin/swp/sync-polar-status', {});
    const d = await env.PRO_KV.get('pro:swp_PACKSYNC000000000000000', 'json');
    return { ok: s.json?.checked === 1 && appels.polarSub === 1 && d.lsStatus === 'pack' && !d.lsStatusCheckedAt, info: `checked=${s.json?.checked} sub=${appels.polarSub}` };
  });
  await cas('pack : un subscription.* d un ancien abonnement (annulé, terminé) ne touche pas la clé pack', async () => {
    const env = makeEnv();
    const key = await clePack(env);
    const avant = await env.PRO_KV.get(`pro:${key}`, 'json');
    const w = await webhook(worker, env, subEvent('acheteur@example.com', 'canceled', { ends_at: '2026-12-01T00:00:00Z', cancel_at_period_end: true }));
    const d = await env.PRO_KV.get(`pro:${key}`, 'json');
    const act = await appeler(worker, env, '/api/activate', { corps: { email: 'acheteur@example.com' } });
    return { ok: w.json?.action === 'ignored' && !('endsAt' in d) && d.expiresAt === avant.expiresAt && d.lsStatus === 'pack' && !d.cancelAtPeriodEnd
      && act.status === 200, info: `${JSON.stringify(w.json)} activate ${act.status}` };
  });

  // ══ E. /config ═════════════════════════════════════════════════════════════
  await cas('/config : clé try → trial { limit_seconds: 600, used_seconds } + expires_at, pas de pack', async () => {
    const env = makeEnv();
    const key = await cleTry(env);
    await env.PRO_KV.put(`pv:${key}`, '75');
    const c = await config(worker, env, key);
    return { ok: c.status === 200 && c.json?.plan === 'try' && JSON.stringify(c.json?.trial) === JSON.stringify({ limit_seconds: 600, used_seconds: 75 })
      && c.json?.expires_at === (await env.PRO_KV.get(`pro:${key}`, 'json')).expiresAt && !('pack' in c.json)
      && JSON.stringify(c.json?.limits) === JSON.stringify({ transcriptions: 2, translations: 20 })
      // Contrat de l'app : `hours` DOIT être null pour une clé `try` (sinon « 0 h of 10 h used this month »),
      // avec `monthlyUsage` et `limits` présents.
      && 'hours' in c.json && c.json.hours === null && 'monthlyUsage' in c.json && 'limits' in c.json
      && JSON.stringify(c.json.monthlyUsage) === JSON.stringify({ transcriptions: 0, translations: 0 }), info: c.texte.slice(0, 200) };
  });
  await cas('/config : clé pack → pack { valid_until } + expires_at, pas de trial, limites Pro', async () => {
    const env = makeEnv();
    const key = await clePack(env);
    const c = await config(worker, env, key);
    const d = await env.PRO_KV.get(`pro:${key}`, 'json');
    return { ok: c.status === 200 && JSON.stringify(c.json?.pack) === JSON.stringify({ valid_until: d.expiresAt }) && c.json?.expires_at === d.expiresAt
      && !('trial' in c.json) && c.json?.plan === 'pro' && JSON.stringify(c.json?.limits) === JSON.stringify({ transcriptions: 50, translations: 500 }), info: c.texte.slice(0, 200) };
  });

  // ══ F. Administration ══════════════════════════════════════════════════════
  await cas('admin/pro/create plan try → 7 jours forcés, on_trial, trial-free', async () => {
    const env = makeEnv();
    const r = await admin(worker, env, '/admin/pro/create', { email: 'admin-essai@example.com', plan: 'try', expiresIn: 30 });
    const d = await env.PRO_KV.get(`pro:${r.json?.key}`, 'json');
    return { ok: r.status === 200 && d?.plan === 'try' && proche(d.expiresAt, 7 * JOUR) && d.lsStatus === 'on_trial' && d.source === 'trial-free'
      && (await env.PRO_KV.get('email:swp:admin-essai@example.com')) === r.json.key, info: `${r.status} ${JSON.stringify(d).slice(0, 140)}` };
  });
  await cas('admin/pro/create pro + lsStatus pack + expiresIn 45 → pack à 45 j', async () => {
    const env = makeEnv();
    const r = await admin(worker, env, '/admin/pro/create', { email: 'admin-pack@example.com', plan: 'pro', lsStatus: 'pack', expiresIn: 45 });
    const d = await env.PRO_KV.get(`pro:${r.json?.key}`, 'json');
    return { ok: r.status === 200 && d?.plan === 'pro' && d.lsStatus === 'pack' && proche(d.expiresAt, 45 * JOUR), info: `${r.status} ${JSON.stringify(d).slice(0, 140)}` };
  });
  await cas('admin/pro/create sans lsStatus pack → inchangé (ni lsStatus ni pack)', async () => {
    const env = makeEnv();
    const r = await admin(worker, env, '/admin/pro/create', { email: 'admin-pro@example.com', expiresIn: 3 });
    return { ok: r.status === 200 && r.json?.plan === 'pro' && !('lsStatus' in r.json) && proche(r.json?.expiresAt, 3 * JOUR), info: `${r.status} ${JSON.stringify(r.json).slice(0, 120)}` };
  });
  await cas('admin/cfg/set accepte les 2 noms, écrit cfg:<name>, renvoie { ok, name }', async () => {
    const env = sansPack(makeEnv());
    const a = await admin(worker, env, '/admin/cfg/set', { name: 'polar_swp_pack_benefit_id', value: 'benefit-nouveau-factice' });
    const b = await admin(worker, env, '/admin/cfg/set', { name: 'plafond_mensuel', value: 'on' });
    return { ok: a.json?.ok === true && a.json?.name === 'polar_swp_pack_benefit_id' && (await env.PRO_KV.get('cfg:polar_swp_pack_benefit_id')) === 'benefit-nouveau-factice'
      && b.json?.ok === true && b.json?.name === 'plafond_mensuel' && (await env.PRO_KV.get('cfg:plafond_mensuel')) === 'on', info: `${a.texte} ${b.texte}` };
  });
  await cas('admin/cfg/set : le plafond_mensuel posé par la route REFUSE réellement (402 monthly_hours_reached)', async () => {
    const env = makeEnv();
    const key = await semerCle(env, { email: 'plafond@example.com' });
    await env.PRO_KV.put(`pm:${moisCourant()}:${key}`, '54000');
    const avant = await appeler(worker, env, '/api/groq', { cle: key });
    await admin(worker, env, '/admin/cfg/set', { name: 'plafond_mensuel', value: 'on' });
    const apres = await appeler(worker, env, '/api/groq', { cle: key });
    return { ok: avant.status === 200 && apres.status === 402 && apres.json?.error?.code === 'monthly_hours_reached', info: `avant ${avant.status} / apres ${apres.status}` };
  });
  await cas('admin/cfg/set refuse tout autre nom (400, rien écrit) et une valeur de plafond incohérente', async () => {
    const env = makeEnv();
    const a = await admin(worker, env, '/admin/cfg/set', { name: 'polar_api_key', value: 'factice-remplace' });
    const b = await admin(worker, env, '/admin/cfg/set', { name: 'polar_webhook_secret', value: 'x' });
    const c = await admin(worker, env, '/admin/cfg/set', { name: 'plafond_mensuel', value: 'peut-etre' });
    const d = await admin(worker, env, '/admin/cfg/set', { value: 'on' });
    return { ok: a.status === 400 && b.status === 400 && c.status === 400 && d.status === 400
      && (await env.PRO_KV.get('cfg:polar_api_key')) === 'polar-factice' && (await env.PRO_KV.get('cfg:polar_webhook_secret')) === SECRET
      && (await env.PRO_KV.get('cfg:plafond_mensuel')) === null, info: `${a.status} ${b.status} ${c.status} ${d.status}` };
  });
  await cas('admin/cfg/set : valeur vide = interrupteur retiré ; sans Bearer admin → 401', async () => {
    const env = makeEnv();
    await env.PRO_KV.put('cfg:plafond_mensuel', 'on');
    const a = await admin(worker, env, '/admin/cfg/set', { name: 'plafond_mensuel', value: '' });
    const b = await appeler(worker, env, '/admin/cfg/set', { corps: { name: 'plafond_mensuel', value: 'on' } });
    return { ok: a.status === 200 && a.json?.ok === true && (await env.PRO_KV.get('cfg:plafond_mensuel')) === null && b.status === 401, info: `${a.status} ${b.status}` };
  });
  await cas('admin/swp/overview : plafond_mensuel, packs, tries (vivantes seulement), pack hors payers_confirmed', async () => {
    const semer = async (env) => {
      await clePack(env, { key: 'swp_PACKVIVANT0000000000000' });                                     // 1 pack vivant
      await clePack(env, { key: 'swp_PACKEXPIRE000000000000', email: 'a2@example.com', expiresAt: '2026-11-01T00:00:00Z' });
      await clePack(env, { key: 'swp_PACKREVOQUE000000000000', email: 'a3@example.com', revoked: true });
      await cleTry(env, { key: 'swp_TRYVIVANT0000000000000000', email: 'e1@example.com' });              // 1 essai vivant
      await cleTry(env, { key: 'swp_TRYEXPIRE000000000000000', email: 'e2@example.com', expiresAt: '2026-11-01T00:00:00Z' });
      await semerCle(env, { email: 'payant@example.com', extra: { lsStatus: 'active' } });             // 1 payant confirmé
    };
    const e1 = makeEnv(); await semer(e1);
    const o1 = (await overview(worker, e1)).json || {};
    const e2 = makeEnv(); await semer(e2); await e2.PRO_KV.put('cfg:plafond_mensuel', 'on');
    const o2 = (await overview(worker, e2)).json || {};
    return { ok: o1.plafond_mensuel === null && o1.packs === 1 && o1.tries === 1 && o1.payers_confirmed === 1
      && o2.plafond_mensuel === 'on' && o2.packs === 1 && o2.payers_confirmed === 1, info: `plafond=${o1.plafond_mensuel} packs=${o1.packs} tries=${o1.tries} payers=${o1.payers_confirmed}` };
  });
  await cas('/health annonce 1.37.0', async () => {
    const env = makeEnv();
    const h = await appeler(worker, env, '/health', { methode: 'GET' });
    return { ok: h.json?.version === '1.37.0', info: h.json?.version };
  });
  return r;
}

// ── Non-régression : mêmes réponses que la v1.31.1 pour `pro` et `trial` ─────
const POPULATIONS = [
  ['pro', 'clé PRO nue', () => ({ email: 'pro-conf@example.com' })],
  ['pro', 'clé PRO en cours de mois (usage)', () => ({ email: 'pro-usage@example.com', extra: { lsStatus: 'active', monthlyUsage: { [moisCourant()]: { transcriptions: 12, translations: 240 } } } })],
  ['pro', 'clé PRO sous plafond mensuel allumé à 80 %', (key) => ({ email: 'pro-plafond@example.com', cfg: ['cfg:plafond_mensuel', 'on'], pm: [key, '43200'] })],
  ['pro', 'clé PRO sous plafond mensuel test:<clé> à 50 %', (key) => ({ email: 'pro-test@example.com', cfg: ['cfg:plafond_mensuel', `test:${key}`], pm: [key, '27000'] })],
  ['pro', 'clé PRO abonnée (active, renouvellement, montant)', () => ({ email: 'pro-abo@example.com', extra: { lsStatus: 'active', subscriptionId: 'sub-1', renewsAt: '2027-01-10T00:00:00Z', amountCents: 900, currency: 'eur' } })],
  ['trial', 'clé TRIAL (essai ancien) avec fin d essai et usage', () => ({ plan: 'trial', email: 'trial-conf@example.com', extra: { lsStatus: 'on_trial', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(), monthlyUsage: { [moisCourant()]: { transcriptions: 3, translations: 9 } } } })],
  ['trial', 'clé TRIAL sous plafond allumé à 50 %', (key) => ({ plan: 'trial', email: 'trial-plafond@example.com', cfg: ['cfg:plafond_mensuel', 'on'], pm: [key, '3600'] })],
];

async function comparaisons(actuel, ancien) {
  const r = [];
  const AUTORISES = ['expires_at', 'trial', 'pack'];
  for (const [plan, nom, recette] of POPULATIONS) {
    raz(); seq = 0;
    const monter = async () => {
      const env = makeEnv();
      const { cfg, pm, ...s } = recette('swp_FACTICE0001');
      const key = await semerCle(env, { ...s, key: 'swp_FACTICE0001' });   // même clé des deux côtés
      if (cfg) await env.PRO_KV.put(cfg[0], cfg[1]);
      if (pm) await env.PRO_KV.put(`pm:${moisCourant()}:${pm[0]}`, pm[1]);
      return { env, key };
    };
    const a = await monter(), b = await monter();
    const avant = await config(ancien, a.env, a.key), apres = await config(actuel, b.env, b.key);
    const expiresAttendu = (await b.env.PRO_KV.get(`pro:${b.key}`, 'json')).expiresAt || null;
    const okC = avant.status === 200 && apres.status === 200 && identique(avant.json, apres.json, AUTORISES) && apres.json.expires_at === expiresAttendu;
    r.push([`/config strictement inchangé · ${nom} (v1.31.1 ↔ courante)`, okC, okC ? '' : `avant=${avant.texte} apres=${apres.texte}`]);

    const email = (await a.env.PRO_KV.get(`pro:${a.key}`, 'json')).email;
    const v1 = await appeler(ancien, a.env, '/api/verify', { cle: a.key }), v2 = await appeler(actuel, b.env, '/api/verify', { cle: b.key });
    const a1 = await appeler(ancien, a.env, '/api/activate', { corps: { email } }), a2 = await appeler(actuel, b.env, '/api/activate', { corps: { email } });
    const k1 = JSON.stringify(v1.json) + JSON.stringify(a1.json).replace(a.key, 'K'), k2 = JSON.stringify(v2.json) + JSON.stringify(a2.json).replace(b.key, 'K');
    const okV = v1.status === v2.status && a1.status === a2.status && k1 === k2;
    r.push([`/api/verify et /api/activate strictement inchangés · ${nom}`, okV, okV ? '' : `${v1.status}/${v2.status} ${a1.status}/${a2.status}`]);

    const g1 = await appeler(ancien, a.env, '/api/groq', { cle: a.key }), g2 = await appeler(actuel, b.env, '/api/groq', { cle: b.key });
    const t1 = await appeler(ancien, a.env, '/api/deepseek', { cle: a.key }), t2 = await appeler(actuel, b.env, '/api/deepseek', { cle: b.key });
    const sansDate = (o) => JSON.stringify(o, (k, v) => (k === 'lastUsed' ? undefined : v));   // horodatage d'appel : varie d'un passage à l'autre
    const d1 = sansDate(await a.env.PRO_KV.get(`pro:${a.key}`, 'json')), d2 = sansDate(await b.env.PRO_KV.get(`pro:${b.key}`, 'json'));
    const okG = g1.status === g2.status && t1.status === t2.status && d1 === d2
      && (await a.env.PRO_KV.get(`pm:${moisCourant()}:${a.key}`)) === (await b.env.PRO_KV.get(`pm:${moisCourant()}:${b.key}`))
      && [...b.env.PRO_KV.store.keys()].filter((k) => k.startsWith('pv:')).length === 0;
    r.push([`transcription + traduction : mêmes statuts, même registre, même compteur mensuel · ${nom}`, okG, okG ? '' : `${g1.status}/${g2.status} ${t1.status}/${t2.status}`]);
  }
  // Vue d'ensemble : champs d'avant identiques sur une population mixte.
  raz(); seq = 0;
  const semer = async (env) => {
    await semerCle(env, { email: 'o-pro@example.com', extra: { lsStatus: 'active', subscriptionId: 's1' } });
    await semerCle(env, { email: 'o-essai@example.com', extra: { lsStatus: 'active', lsStatusAssumed: true } });
    await semerCle(env, { plan: 'trial', email: 'o-trial@example.com', extra: { lsStatus: 'on_trial', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(), cancelAtPeriodEnd: true } });
    await semerCle(env, { email: 'o-mort@example.com', extra: { revoked: true } });
  };
  const e1 = makeEnv(); await semer(e1);
  seq = 0;
  const e2 = makeEnv(); await semer(e2);   // mêmes clés des deux côtés
  const ov1 = (await overview(ancien, e1)).json, ov2 = (await overview(actuel, e2)).json;
  // Seule différence voulue hors des 3 nouveaux champs : `limits_per_plan` (recopie de PLAN_LIMITS) porte le plan `try`.
  // pro et trial y sont identiques à l'octet près.
  const l1 = ov1?.limits_per_plan, l2 = ov2?.limits_per_plan;
  const okL = !!l1 && JSON.stringify(l1.pro) === JSON.stringify(l2.pro) && JSON.stringify(l1.trial) === JSON.stringify(l2.trial)
    && JSON.stringify(l2.try) === JSON.stringify({ transcriptions: 2, translations: 20 }) && Object.keys(l2).length === 3;
  const okO = okL && identique(ov1, ov2, ['plafond_mensuel', 'packs', 'tries', 'limits_per_plan'], ['generatedAt']);
  if (!okO) {
    for (const k of new Set([...Object.keys(ov1 || {}), ...Object.keys(ov2 || {})])) {
      if (JSON.stringify(ov1?.[k]) !== JSON.stringify(ov2?.[k])) console.log(`    aperçu, champ « ${k} » :\n      avant = ${String(JSON.stringify(ov1?.[k])).slice(0, 400)}\n      apres = ${String(JSON.stringify(ov2?.[k])).slice(0, 400)}`);
    }
  }
  r.push(['/admin/swp/overview : champs d avant strictement inchangés (pro, essai supposé, trial, révoquée) ; limits_per_plan += try seulement', okO, okO ? '' : 'voir les deux réponses']);
  return r;
}

// Cas NOUVEAUX : la v1.31.1 DOIT rougir.          Cas d'IDENTITÉ : la v1.31.1 DOIT rester verts.
const DOIT_ROUGIR = [
  'essai : POST /api/trial crée une clé try', 'essai : e-mail d activation envoyé', 'essai : already_has_key (409)',
  'essai : already_has_key aussi via l ancien mappage', 'essai : un mappage vers une clé MORTE', 'essai : try_already_used (409)',
  'essai : try_already_used par la marque normalisée', 'essai : too_many_trials (429)', 'essai : les clés PRO sous la même empreinte',
  'essai : robot (User-Agent) refusé', 'essai : e-mail invalide → 400', 'essai : 5 demandes/heure par e-mail', 'essai : 10 demandes/heure par empreinte',
  'plafond essai : 600 s atteintes → 402', 'plafond essai : compteur augmenté sur SUCCÈS', 'plafond essai : interrupteur mensuel allumé',
  'quota essai try :', 'pack : achat par un ABONNÉ actif', 'essai gratuit : /api/assemblyai refusé',
  '/config : clé expirée → 403 code expired', '/config : clé révoquée → 403 code revoked', '/config : abonnement terminé (endsAt passé)',
  '/api/activate : essai gratuit expiré', '/api/activate : pack expiré',
  'pack : benefit_grant.created du bon bénéfice', 'pack : e-mail « 30-day pack', 'pack : un 2e achat prolonge', 'pack : achat sur un pack EXPIRÉ',
  'pack : un ancien essai', 'pack : un subscription.* d un ancien abonnement',
  '/config : clé try → trial', '/config : clé pack → pack',
  'admin/pro/create plan try', 'admin/pro/create pro + lsStatus pack',
  'admin/cfg/set accepte les 2 noms', 'admin/cfg/set : le plafond_mensuel posé par la route', 'admin/cfg/set refuse tout autre nom', 'admin/cfg/set : valeur vide',
  'admin/swp/overview : plafond_mensuel', '/health annonce 1.37.0',
];
const DOIT_RESTER_VERT = [
  'plafond essai : 599 s → passe', 'plafond essai : une clé PRO ne écrit jamais',
  '/config : clé inconnue → toujours 403', '/api/activate : essai ancien / abonnement',
  'pack : bénéfice inconnu ignoré', 'pack : bénéfice de pack absent du KV', 'abonnement : benefit_grant.created de l abonnement',
  'pack : order.refunded et benefit_grant.revoked', 'pack : sync-polar-status l ignore', 'admin/pro/create sans lsStatus pack',
];

// ── Exécution ────────────────────────────────────────────────────────────────
let echecs = 0;
const afficher = (nom, ok, detail) => { if (!ok) echecs++; console.log(`  ${ok ? 'OK   ' : 'ECHEC'} ${nom}${detail ? `  — ${detail}` : ''}`); };

console.log('v1.37.0 (src/index.js) — comportements attendus');
const actuel = (await import('../src/index.js')).default;
const courants = await batterie(actuel);
for (const [nom, ok, detail] of courants) afficher(nom, ok, detail);

console.log(`\nNON-RÉGRESSION — mêmes réponses que la v1.31.1 (${COMMIT_AVANT}) pour pro et trial`);
let dossier, anciens = [];
try {
  const racine = execSync('git rev-parse --show-toplevel', { cwd: ICI }).toString().trim();
  dossier = mkdtempSync(join(tmpdir(), 'banc-pack-try-'));
  // L'ancien index.js importe ses modules voisins : pris AU MÊME commit, pas dans le dossier courant.
  for (const m of ['index.js', 'stt_moteur.js', 'stt_cout.js', 'stt_garde.js', 'plafond_heures.js']) {
    writeFileSync(join(dossier, m === 'index.js' ? 'index_v1311.mjs' : m), execSync(`git show ${COMMIT_AVANT}:api-gateway-pro/src/${m}`, { cwd: racine, maxBuffer: 16 << 20 }));
  }
  const ancien = (await import(pathToFileURL(join(dossier, 'index_v1311.mjs')).href)).default;
  for (const [nom, ok, detail] of await comparaisons(actuel, ancien)) afficher(nom, ok, detail);

  console.log(`\nMUTATION — la même batterie contre la v1.31.1 (${COMMIT_AVANT})`);
  anciens = await batterie(ancien);
  const rouges = anciens.filter(([, ok]) => !ok).map(([nom]) => nom);
  for (const nom of DOIT_ROUGIR) {
    const rouge = rouges.some((n) => n.startsWith(nom));
    afficher(`rougit sur la v1.31.1 : ${nom}`, rouge);
  }
  for (const nom of DOIT_RESTER_VERT) {
    const vert = anciens.some(([n, ok]) => n.startsWith(nom) && ok);
    afficher(`reste vert sur la v1.31.1 (non-régression) : ${nom}`, vert);
  }
  const attendus = [...DOIT_ROUGIR, ...DOIT_RESTER_VERT];
  for (const [nom, , detail] of anciens.filter(([nom]) => !attendus.some((d) => nom.startsWith(d)))) {
    console.log(`  (ni nouveau ni identité, lu pour information : ${nom} → ${rouges.includes(nom) ? 'rouge' : 'vert'}${detail ? ` — ${detail}` : ''})`);
  }
} catch (e) {
  echecs++;
  console.log(`  ECHEC rejeu NON joué (${e.message}) — un banc qui ne peut pas rougir ne prouve rien`);
} finally {
  if (dossier) rmSync(dossier, { recursive: true, force: true });
}

const verts = courants.filter(([, ok]) => ok).length;
console.log(`\n${courants.length} cas sur la version courante : ${verts} verts, ${courants.length - verts} rouges ; v1.31.1 : ${anciens.filter(([, ok]) => !ok).length} rouges sur ${anciens.length}`);
console.log(echecs ? `\n${echecs} ÉCHEC(S)` : '\nVERT');
process.exit(echecs ? 1 : 0);
