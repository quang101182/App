import assert from 'node:assert/strict';

const jour = '2026-12-18', midi = Date.parse(jour + 'T11:00:00Z');
const DateReelle = Date;
let instant = midi, numero = 0;
globalThis.Date = class extends DateReelle {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};
const app = 'jarvis', producteur = 'principale';
const complet = { depuis: jour, facturables: 1, chiffres: 1, sans_prix: 0, etat: 'complete' };
const mai = { combinedPhrases: [{ text: 'oui' }], durationMilliseconds: 5000 };
const groq = { text: 'oui', duration: 5 };
const wav = Buffer.alloc(64044);
wav.write('RIFF'); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt32LE(32000, 28); wav.write('data', 36); wav.writeUInt32LE(64000, 40);
let amont, statut = 200;
globalThis.fetch = async () => new Response(typeof amont === 'string' ? amont : JSON.stringify(amont), { status: statut });

async function banc(version = '../src/index.js') {
  const worker = (await import(version + '?b3=' + ++numero)).default;
  const valeurs = new Map([
    ...['AZURE_SPEECH', 'GROQ', 'GEMINI', 'OPENROUTER', 'OPENAI'].map(n => ['key:' + n + '_KEY', 'x']),
  ]);
  const meta = new Map(), ops = [];
  const kv = {
    async get(k, type) {
      ops.push(['get', k, type]);
      const v = valeurs.get(k) ?? null;
      return type === 'json' || type?.type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v, opts) {
      ops.push(['put', k, v, opts]);
      valeurs.set(k, v);
      if (opts?.metadata) meta.set(k, opts.metadata);
    },
    async delete(k) { ops.push(['delete', k]); valeurs.delete(k); },
    async list(opts) {
      ops.push(['list', opts]);
      const noms = [...valeurs.keys()].filter(k => k.startsWith(opts.prefix)).sort();
      const n = Number(opts.cursor || 0);
      const keys = noms.slice(n, n + 1).map(name => ({ name, metadata: meta.get(name) }));
      return { keys, list_complete: n + 1 >= noms.length, cursor: String(n + 1) };
    },
  };
  const env = { GATEWAY_KV: kv, WORKER_SECRET: 'banc', ADMIN_TOKEN: 'banc' };
  async function route(path, body, headers) {
    const attente = [];
    const req = new Request('https://banc.invalid' + path, { method: body ? 'POST' : 'GET', body,
      headers: { Authorization: 'Bearer banc', ...headers } });
    const r = await worker.fetch(req, env, { waitUntil: p => attente.push(p) });
    const rep = [r.status, [...r.headers], await r.text()];
    while (attente.length) await Promise.all(attente.splice(0));
    return rep;
  }
  async function dictee(moteur, reponse, audio = 'fLaC0000', headers = {}) {
    amont = reponse;
    const fd = new FormData();
    fd.set('file', new Blob([audio]), 'a.wav');
    fd.set('model', 'whisper-large-v3-turbo');
    return route(moteur === 'mai2' ? '/api/mai' : '/api/groq', fd, {
      'X-Stt-App': app, 'X-Api-Path': '/v1/audio/transcriptions', ...headers,
    });
  }
  const lire = async () => JSON.parse((await route('/admin/stt-cout'))[2]);
  const detail = async (date = jour) => (await lire()).apps[app].details[date];
  const journal = prefix => [...meta].filter(([k]) => k.startsWith(prefix)).map(([, m]) => m);
  return { worker, env, kv, valeurs, meta, ops, dictee, lire, detail, journal, route };
}

for (const [moteur, reponse, u] of [['mai2', mai, 0.00013889], ['groq', groq, 0.00011111]]) {
  const b = await banc();
  const temoin = await b.dictee(moteur, reponse);
  assert.equal(temoin[0], 200);
  const operations = banc => banc.ops.filter(([op, k]) => op !== 'put' || !/^(ce|sante):/.test(k));
  const lectures = banc => operations(banc).filter(([op]) => ['get', 'list'].includes(op)).length;
  if (process.argv[2]) {
    const avant = await banc(process.argv[2]);
    assert.deepEqual(await avant.dictee(moteur, reponse), temoin);
    assert.deepEqual(operations(b), operations(avant));
    console.log(moteur, 'lectures avant/après', lectures(avant), lectures(b), 'opérations identiques hors journaux', operations(b).length);
  }
  assert.equal(lectures(b), moteur === 'mai2' ? 6 : 2);
  const couts = b.journal('ce:');
  assert.equal(couts.length, 1);
  assert.equal(couts[0].producteur, producteur);
  assert.equal(couts[0].source_prix, 'bareme');
  assert.equal(couts[0].duree, 'mesuree');
  const d = await b.detail();
  assert.deepEqual(d.couverture, complet);
  assert.deepEqual(d.source_prix.bareme, { s: 5, n: 1, u });
  assert.equal(d.u, u);
  assert.deepEqual((await b.lire()).apps[app].jours[jour][moteur === 'mai2' ? moteur : 'groq-turbo'], { s: 5, n: 1, u });
  if (process.env.EXEMPLE && moteur === 'mai2') console.log(JSON.stringify(await b.lire()));

  const silence = await banc();
  await silence.dictee(moteur, moteur === 'mai2' ? { durationMilliseconds: 5000 } : { duration: 5 });
  assert.equal(silence.journal('sante:')[0].issue, 'indetermines');
  assert.equal(silence.journal('ce:')[0]?.sans_texte, true);
  assert.deepEqual((await silence.detail()).couverture, complet);
  assert.equal((await silence.detail()).sans_texte, 1);

  const panne = await banc(), put = panne.kv.put;
  panne.kv.put = async (k, ...args) => {
    if (k.startsWith('ce:')) throw Error('coût perdu');
    return put(k, ...args);
  };
  assert.deepEqual(await panne.dictee(moteur, reponse), temoin);
  assert.deepEqual((await panne.detail()).couverture, { ...complet, chiffres: 0, etat: 'partielle' });
  assert.equal((await panne.detail()).u, null);

  const nuit = await banc(), enregistrer = nuit.kv.put;
  instant = Date.parse(jour + 'T22:59:59.900Z');
  nuit.kv.put = async (k, ...args) => {
    if (/^(ce|sante):/.test(k)) instant += 200;
    return enregistrer(k, ...args);
  };
  await nuit.dictee(moteur, reponse);
  assert.equal(nuit.journal('sante:')[0].at, jour + 'T22:59:59.900Z');
  assert.equal(nuit.journal('sante:')[0].jour, jour);
  assert.ok([...nuit.meta.keys()].some(k => k.startsWith('ce:' + app + ':' + jour + ':' + producteur + ':')));
  assert.deepEqual((await nuit.detail()).couverture, complet);
  instant = midi + 86400000;
  const vide = await nuit.detail('2026-12-19');
  assert.equal(vide.couverture.etat, 'sans_donnees');
  assert.equal(vide.u, null);
  assert.deepEqual(nuit.meta.get('cj:' + app + ':' + jour).detail, d);
  instant = midi;
}

for (statut of [400, 429, 503]) {
  const b = await banc();
  await b.dictee('groq', {});
  assert.equal(b.journal('sante:')[0].statut_initial, statut);
  assert.equal(b.journal('ce:').length, 0);
  assert.equal((await b.detail()).couverture.facturables, 0);
}
statut = 200;
const refus = await banc();
refus.valeurs.delete('key:GROQ_KEY');
assert.ok((await refus.dictee('groq', groq))[0] >= 400);
assert.equal(refus.journal('sante:')[0].issue, 'refus_interne');
assert.equal(refus.journal('ce:').length, 0);
const secours = await banc();
await secours.dictee('groq', { text: 'oui' }, wav);
assert.deepEqual((await secours.detail()).duree.wav, { n: 1, s: 2, u: 0.00011111 });
const inconnu = await banc();
await inconnu.dictee('mai2', 'illisible');
assert.equal(inconnu.journal('ce:')[0].source_prix, 'aucun');
assert.equal(inconnu.journal('ce:')[0].duree, 'absente');
assert.deepEqual((await inconnu.detail()).couverture, { ...complet, chiffres: 0, sans_prix: 1, etat: 'partielle' });

for (const [model, source] of [['mai-transcribe-2', 'bareme'], ['autre', 'aucun']]) {
  const b = await banc();
  amont = { usage: { seconds: 5 } };
  await b.route('/api/openrouter', JSON.stringify({ model }), {
    'X-Stt-App': app, 'X-Api-Path': '/v1/audio/transcriptions',
  });
  assert.equal(b.journal('ce:')[0].source_prix, source);
  assert.equal(b.journal('ce:')[0].sans_texte, true);
  assert.equal((await b.detail()).couverture.sans_prix, Number(source === 'aucun'));
}

const mixte = await banc();
const jarvis = { 'X-Stt-App': 'jarvis', 'X-Api-Path': '/v1/audio/transcriptions' };
amont = { text: 'oui', usage: { cost: 0.02 } };
await mixte.route('/api/openrouter', JSON.stringify({ model: 'autre' }), jarvis);
assert.equal(mixte.journal('ce:')[0].source_prix, 'fournisseur');
assert.equal(mixte.journal('ce:')[0].duree, 'absente');
assert.deepEqual((await mixte.detail()).couverture, complet);
const gemini = '/api/gemini/v1beta/interactions';
for (const usage of [undefined, { input_tokens_by_modality: [{ modality: 'text', tokens: 100 }] }]) {
  amont = { outputs: [{ type: 'text', text: 'oui' }], usage };
  assert.equal((await mixte.route(gemini, '{}', jarvis))[0], 200);
  assert.equal(mixte.journal('ce:').length, 1);
  assert.deepEqual((await mixte.detail()).couverture, complet);
}
amont = { outputs: [{ type: 'text', text: 'oui' }], usage: {
  total_input_tokens: 100, input_tokens_by_modality: [{ modality: 'audio', tokens: 100 }],
} };
await mixte.route(gemini, '{}', jarvis);
assert.equal(mixte.journal('ce:').length, 2);
assert.deepEqual(mixte.journal('ce:')[1], { at: instant, m: 'gemini', s: 4, u: 0.0002, producteur, source_prix: 'bareme', duree: 'mesuree' });
const seul = await banc();
await seul.route(gemini, '{}', jarvis);
assert.equal((await seul.detail()).couverture.facturables, 0);
assert.equal((await seul.detail()).u, 0.0002);
amont = { text: 'oui', duration: 5 };
await mixte.route('/api/openai', '{}', { 'X-Api-Path': jarvis['X-Api-Path'] });
amont = mai;
await mixte.route('/api/mai', '{}');
const bilan = await mixte.lire();
assert.deepEqual(bilan.hors_couverture, ['gemini']);
assert.equal(bilan.apps.jarvis.jours[jour].gemini.s, 4);
assert.equal(bilan.apps.autre.jours[jour].openai.n, 1);
assert.equal(bilan.apps.soustitrage.jours[jour].mai2.n, 1);
for (const a of Object.values(bilan.apps)) assert.deepEqual(a.details[jour].couverture, complet);
assert.equal((await mixte.detail()).u, 0.0202);
instant = Date.parse('2026-12-18T23:30:00Z');
assert.equal((await seul.detail()).u, 0.0002);
instant = midi + 86400000;
assert.equal((await seul.detail()).couverture.facturables, 0);
assert.equal(seul.meta.get('cj:jarvis:' + jour).r.gemini.n, 1);
const attente = [];
await mixte.worker.scheduled({ scheduledTime: Date.parse('2026-12-19T08:00:00Z') }, mixte.env, { waitUntil: p => attente.push(p) });
await Promise.all(attente);
const clos = mixte.meta.get('cj:jarvis:' + jour);
assert.deepEqual(clos.detail, bilan.apps.jarvis.details[jour]);
assert.deepEqual(clos.r, bilan.apps.jarvis.jours[jour]);
assert.ok(Buffer.byteLength(JSON.stringify(clos)) <= 1024);
instant += 40 * 86400000;
for (const k of mixte.valeurs.keys()) if (/^(ce|sante):/.test(k)) mixte.valeurs.delete(k);
assert.deepEqual(await mixte.detail(), clos.detail);

console.log('B3 OK', producteur);
