import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { bornes, inscrire, lireSante } from '../src/stt_sante.js';
import { compterVolume } from '../src/stt_garde.js';

// Même horloge et même suffixe de coût pour comparer les écritures octet par octet.
const DateReelle = Date;
let instant = Date.parse('2026-12-18T12:00:00Z');
globalThis.Date = class extends DateReelle {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};
const j = new Date().toISOString().slice(0, 10), mois = j.slice(0, 7);
const succes = { text: 'exemple confidentiel', duration: 5 };
const succesMai = { combinedPhrases: [{ text: succes.text }], durationMilliseconds: 5000 };
let amont = succes, statut = 200;
const appels = [];
globalThis.fetch = async (url, options) => {
  appels.push(options.headers.Authorization ? 'groq' : 'mai2');
  if (statut === null) throw new TypeError('reseau simulé');
  const body = typeof amont === 'string' || amont instanceof ReadableStream ? amont : JSON.stringify(amont);
  return new Response(body, { status: statut });
};
const reference = process.argv[2] && (await import(process.argv[2])).default;
const chemin = moteur => moteur === 'mai2' ? '/api/mai' : '/api/groq';
function banc(moteur = 'groq', plan = 'pro') {
  const valeurs = new Map([
    ['pro:test', JSON.stringify({ plan })],
    ['apikey:GROQ_KEY', 'x'], ['apikey:AZURE_SPEECH_KEY', 'x'], ['apikey:ASSEMBLYAI_KEY', 'x'],
  ]);
  const meta = new Map(), lectures = [], ecritures = [], puts = [];
  const kv = {
    async get(k, type) {
      lectures.push(k);
      const v = valeurs.get(k) ?? null;
      return type === 'json' || type?.type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v, opts) {
      puts.push([k, v, opts]);
      ecritures.push(k);
      valeurs.set(k, v);
      if (opts?.metadata) meta.set(k, opts);
    },
    async delete(k) { ecritures.push(k); valeurs.delete(k); },
    async list({ prefix, cursor }) {
      lectures.push('list:' + prefix);
      const noms = [...valeurs.keys()].filter(k => k.startsWith(prefix)).sort();
      const n = Number(cursor || 0);
      const keys = noms.slice(n, n + 1).map(name => ({ name, metadata: meta.get(name)?.metadata }));
      return { keys, list_complete: n + 1 >= noms.length, cursor: String(n + 1) };
    },
  };
  const attente = [];
  async function vider() {
    while (attente.length) await Promise.all(attente.splice(0));
  }
  function lancer(path, method, body, headers = {}, passerelle = worker) {
    const auth = path.startsWith('/admin') ? { Authorization: 'Bearer test' } : { 'X-Pro-Key': 'test' };
    const req = new Request('https://banc.invalid' + path, { method, body, headers: { ...auth, ...headers } });
    return passerelle.fetch(req, { PRO_KV: kv, ADMIN_TOKEN: 'test' }, { waitUntil: p => attente.push(p) });
  }
  async function route(...args) {
    try { return await lancer(...args); } finally { await vider(); }
  }
  async function dictee(headers, passerelle, corps = 'audio') {
    const entetes = { 'Content-Length': '5', ...headers };
    if (!entetes['Content-Length']) delete entetes['Content-Length'];
    const r = await route(chemin(moteur), 'POST', corps, entetes, passerelle);
    return [r.status, await r.text()];
  }
  const admin = '/admin/stt-engine';
  return { kv, valeurs, meta, lectures, ecritures, puts, dictee, route, lancer, vider,
    get: async () => (await route(admin, 'GET')).json(),
    post: async id => (await route(admin + '?reprendre=1', 'POST', id && JSON.stringify({ coupure_id: id }))).status,
    events: () => [...meta.values()].map(o => o.metadata).filter(e => e?.issue),
  };
}

for (const moteur of ['groq', 'mai2']) {
  amont = moteur === 'groq' ? succes : succesMai;
  const normal = banc(moteur, 'try');
  const alea = Math.random;
  Math.random = () => 0.125;
  const temoin = await normal.dictee();
  assert.deepEqual(temoin, [200, JSON.stringify(amont)]);
  assert.equal(normal.lectures.filter(k => /sante:|perte:|list:/.test(k)).length, 0);
  assert.equal(normal.ecritures.filter(k => k.startsWith('sante:')).length, 1);
  assert.equal(normal.lectures.filter(k => k === 'cc:coupe').length, 1);
  const compteurs = normal.puts.filter(([k]) => !k.startsWith('sante:'));
  assert.equal(JSON.parse(normal.valeurs.get('pro:test')).monthlyUsage[mois].transcriptions, 1);
  assert.equal(normal.valeurs.get('pv:test'), '5');
  assert.equal(normal.valeurs.get('pm:' + mois + ':test'), '5');
  assert.equal(normal.valeurs.get('cc:jour:' + j), '5');
  assert.equal(compteurs.find(([k]) => k.startsWith('ce:'))[2].metadata.s, 5);
  for (const periode of [j, mois]) {
    assert.equal(normal.valeurs.get('stt:sec:swp:' + periode), moteur === 'mai2' ? '5.0' : undefined);
  }
  if (reference) {
    const ancien = banc(moteur, 'try');
    assert.deepEqual(await ancien.dictee({}, reference), temoin);
    assert.deepEqual(normal.lectures, ancien.lectures);
    assert.deepEqual(compteurs, ancien.puts);
    assert.equal(normal.ecritures.length - ancien.ecritures.length, 1);
    console.log(moteur, 'avant / après (lectures, écritures)', ancien.lectures.length, ancien.ecritures.length,
      normal.lectures.length, normal.ecritures.length);
  }
  Math.random = alea;
  instant += 1000;
  const exemple = await normal.get();
  assert.deepEqual(exemple.garde.portee, ['swp']);
  assert.deepEqual(exemple.sante.hors_perimetre, ['assemblyai']);
  assert.equal(exemple.garde.qualite_collecte, 'observee');
  assert.equal(exemple.sante.groupes[0].aujourdhui.succes, 1);
  if (process.env.EXEMPLE && moteur === 'groq') console.log(JSON.stringify(exemple));
}
amont = succes;
{
  const b = banc();
  assert.equal((await (await b.route('/health', 'GET')).json()).version, '1.36.0');
  for (const app of ['', 'swp']) assert.deepEqual(await (await b.route('/admin/stt-engine?app=' + app, 'GET')).json(), await b.get());
  assert.equal((await b.route('/admin/stt-engine?app=inconnue', 'GET')).status, 400);
  const bascule = async version => {
    const r = await banc().route('/admin/stt-engine', 'POST', '{"engine":"mai2"}', {}, version);
    return [r.status, await r.json()];
  };
  const rep = await bascule(worker);
  assert.equal(rep[0], 200);
  assert.equal(rep[1].changed_from, 'groq');
  assert.equal(rep[1].engine, 'mai2');
  if (reference) assert.deepEqual(rep, await bascule(reference));
}

{
  const b = banc();
  // Les 2 contrôles lisent le même ancien total avant le premier put.
  const origine = b.kv.get;
  let debloquer;
  const verrou = new Promise(resolve => { debloquer = resolve; });
  let n = 0;
  b.kv.get = async (k, ...args) => {
    const v = await origine(k, ...args);
    if (k === 'cc:jour:' + j) {
      if (++n === 2) debloquer();
      await verrou;
    }
    return v;
  };
  await Promise.all([b.dictee(), b.dictee()]);
  assert.equal(b.events().length, 2);
  const e = b.events()[0];
  await inscrire(b.kv, e);
  assert.equal(b.events().length, 2, 'rejeu');
  assert.equal(b.meta.get(`sante:${e.at}:${e.id}`).expirationTtl, 3024000);
  const { garde, sante } = await b.get();
  assert.equal(garde.cumul_s, 10);
  assert.equal(garde.compteur_s, 5);
  assert.equal(garde.qualite_collecte, 'degradee');
  assert.equal(sante.groupes[0].aujourdhui.tentatives, 2);
  assert.equal(garde.ecart_s, 10 - garde.compteur_s);
  console.log('concurrence cumul/compteur', garde.cumul_s, garde.compteur_s);
}

// Comparer aussi les réponses d'erreur à la version de départ quand elle est fournie.
async function verifier({ moteur = 'groq', valeurs = {}, headers, corps, code, issue, cause, volume = 0,
                          execute = moteur, compteur = volume }) {
  const creer = () => {
    const b = banc(moteur);
    for (const [k,v] of Object.entries(valeurs)) b.valeurs.set(k,v);
    return b;
  };
  const dictee = async (b, version) => {
    try { return await b.dictee(headers, version, corps); }
    catch (e) {
      if (e.message !== 'reseau simulé') throw e;
      return ['rejet', e.message];
    }
  };
  const b = creer();
  appels.length = 0;
  const rep = await dictee(b);
  assert.equal(rep[0], code, cause);
  assert.deepEqual(appels, execute ? [execute] : []);
  if (reference) assert.deepEqual(rep, await dictee(creer(), reference));
  assert.equal(b.events().length, 1);
  const [e] = b.events();
  assert.equal(e.plateforme, 'swp');
  assert.equal(e.issue, issue);
  assert.equal(e.moteur, execute);
  assert.equal(e.cause, cause);
  assert.equal(e.statut_initial, execute ? statut : code);
  assert.doesNotMatch(JSON.stringify(e), /detail-amont|confidentiel|fLaC0000|reseau simulé/);
  const { garde, sante } = await b.get();
  const g = sante.groupes[0].aujourdhui;
  assert.equal(g.tentatives, execute ? 1 : 0, 'tentatives ' + cause);
  if (execute) assert.equal(g[issue], 1);
  else assert.deepEqual(g.refus_internes, { [cause]: 1 });
  if (issue !== 'succes') {
    assert.ok(!('duree_s' in e));
    assert.deepEqual(g.derniere_erreur, { at: e.at, origine: execute || 'interne', statut_initial: e.statut_initial, cause });
  }
  assert.equal(garde.cumul_s, volume);
  assert.equal(garde.compteur_s, compteur);
  assert.equal(garde.ecart_s, volume - compteur);
  return garde;
}

for (const path of ['/api/assemblyai', '/api/assemblyai/suivi', '/api/gemini', '/api/translate', '/api/azure',
                    '/api/deepseek', '/api/openai', '/api/gcptts', '/api/mai']) {
  const b = banc();
  const method = path.endsWith('suivi') || path === '/api/mai' ? 'GET' : 'POST';
  b.valeurs.set('pro:sv_test', '{}');
  for (const cle of ['', 'test', 'sv_test']) {
    const r = await b.route(path, method, method === 'POST' ? '{}' : undefined, { 'X-Pro-Key': cle });
    if (path === '/api/assemblyai' && cle === 'test') assert.equal(r.status, 200);
  }
  assert.equal(b.events().length, 0, path);
}

for (const moteur of ['mai2', 'groq']) {
  const mai = moteur === 'mai2';
  for (const [cause, code, options] of [
    ['authentification', 401, { headers: { 'X-Pro-Key': '' } }],
    ['authentification', 403, { headers: { 'X-Pro-Key': 'invalide' } }],
    ['authentification', 403, { headers: { 'X-Pro-Key': 'sv_test' } }],
    ['authentification', 404, { headers: { 'X-Pro-Key': 'sv_test' }, valeurs: { 'pro:sv_test': '{}' } }],
    ['configuration', 503, { valeurs: { [mai ? 'apikey:AZURE_SPEECH_KEY' : 'apikey:GROQ_KEY']: '' } }],
    ['limite_minute', 429, { valeurs: { ['rl:test:' + Math.floor(instant / 60000)]: '10' } }],
    ['plafond_mois', 402, { valeurs: { 'cfg:plafond_mensuel': 'on', ['pm:' + mois + ':test']: '54000' } }],
    ['plafond_mois', 429, { valeurs: { 'pro:test': JSON.stringify({ monthlyUsage: { [mois]: { transcriptions: 50 } } }) } }],
    ['essai', 402, { valeurs: { 'pro:test': '{"plan":"try"}', 'pv:test': '600' } }],
    ['taille', 411, { headers: { 'Content-Length': '' } }],
    ['taille', 413, { headers: { 'Content-Length': '40000000' } }],
    ['coupe_circuit', 503, { valeurs: { 'cc:coupe': '{"at":"2026-01-01T00:00:00Z"}' } }],
  ]) await verifier({ moteur, cause, code, ...options, execute: null, issue: 'refus_interne' });

  amont = { error: 'detail-amont' };
  for (statut of [429, 503, 408, null]) {
    await verifier({ moteur, code: statut ?? (mai ? 502 : 'rejet'),
      issue: statut === 429 ? 'quotas_fournisseur' : 'echecs_techniques',
      cause: statut === 429 ? 'quota' : statut === null ? 'reseau' : 'http' });
  }
  statut = 200;
  amont = '{';
  await verifier({ moteur, code: 200, issue: 'indetermines', cause: 'reponse_inexploitable' });
  for (const duree of [5, 0, undefined]) {
    amont = mai ? { combinedPhrases: [succes], durationMilliseconds: duree === undefined ? undefined : duree * 1000 }
                : { text: succes.text, duration: duree };
    const garde = await verifier({ moteur, code: 200, issue: 'succes', cause: null, volume: duree ?? 0 });
    assert.equal(garde.durees_nulles, Number(duree === 0));
    assert.equal(garde.durees_absentes, Number(duree === undefined));
    if (duree === undefined) assert.equal(garde.qualite_collecte, 'degradee');
  }
  for (const text of [undefined, '  ', 123]) {
    amont = mai ? { combinedPhrases: [{ text }], durationMilliseconds: 5000 } : { text, duration: 5 };
    await verifier({ moteur, code: 200, issue: 'indetermines', cause: 'reponse_inexploitable', compteur: 5 });
  }
  amont = mai ? succesMai : succes;
  const temoin = await banc(moteur).dictee();
  for (const panne of ['put', 'get', 'list']) {
    const b = banc(moteur);
    const origine = b.kv[panne];
    b.kv[panne] = (k, ...args) => {
      if (panne === 'list' || (panne === 'get' ? k === 'cc:coupe' : k.startsWith('sante:'))) throw Error(panne);
      return origine(k, ...args);
    };
    appels.length = 0;
    assert.deepEqual(await b.dictee(), temoin);
    assert.deepEqual(appels, [moteur]);
    assert.equal(b.valeurs.get('cc:jour:' + j), '5');
    assert.equal(b.events().length, panne === 'put' ? 0 : 1);
    if (panne === 'get') b.kv.get = origine;
    if (panne === 'put') assert.equal(b.ecritures.filter(k => k.startsWith('perte:')).length, 1);
    const bilan = await b.get();
    assert.equal(bilan.garde.qualite_collecte, 'degradee', panne);
    assert.equal(bilan.garde.cumul_s, panne === 'list' ? null : panne === 'put' ? 0 : 5);
    if (panne !== 'get') assert.equal(bilan.sante.couverture.etat, 'inconnue');
    else assert.equal(b.events()[0].lecture_degradee, true);
  }
}
{
  const b = banc();
  const t = Date.parse('2026-03-29T22:10:00Z');
  const f = bornes(t);
  assert.equal(f.hier.debut, '2026-03-28T23:00:00.000Z', 'Paris');
  assert.equal(f.hier.fin, '2026-03-29T22:00:00.000Z');
  assert.equal(Date.parse(f.hier.fin) - Date.parse(f.hier.debut), 23 * 3600000);
  for (const [id, at] of ['2026-03-28T23:00', '2026-03-29T21:40', '2026-03-29T22:00'].entries()) {
    await inscrire(b.kv, { id, at: at + ':00.000Z', moteur: 'groq', plateforme: 'swp', issue: 'succes', duree_s: 1.25 });
  }
  const garde = { jour_utc: '2026-03-29', compteur_s: 2 };
  const s = await lireSante(b.kv, garde, t);
  const g = s.groupes[0];
  assert.equal(g.hier.succes, 2);
  assert.equal(g.aujourdhui.succes, 1);
  assert.equal(g['30min'].succes, 2);
  assert.equal(garde.cumul_s, 2.5);
  assert.equal(s.couverture.depuis, '2026-03-28T23:00:00.000Z');
  garde.jour_utc = '2026-03-30';
  assert.equal((await lireSante(b.kv, garde, t + 6600000)).couverture.etat, 'observee');
  assert.equal((await lireSante(b.kv, garde, t + 7200000)).couverture.etat, 'inconnue');
  assert.equal(garde.cumul_s, 0);
}
{
  const b = banc();
  async function conflit(id) {
    const avant = b.ecritures.length;
    assert.equal(await b.post(id), 409, 'conflit ' + id);
    assert.equal(b.ecritures.length, avant);
  }
  await conflit('absente');
  await compterVolume(b.kv, 72000);
  const a = (await b.get()).garde.coupure_id;
  assert.ok(a);
  await conflit();
  for (const body of ['{}', '{']) {
    const avant = b.ecritures.length;
    assert.equal((await b.route('/admin/stt-engine?reprendre=1', 'POST', body)).status, 409);
    assert.equal(b.ecritures.length, avant);
  }
  await conflit('ancien');
  await compterVolume(b.kv, 1);
  assert.equal(await b.post(a), 200);
  assert.equal(b.valeurs.get('cc:repris:' + j), '72001');
  assert.ok(b.valeurs.has('reprise:' + j + ':' + a));
  await conflit(a);
  await compterVolume(b.kv, 72000);
  const autre = (await b.get()).garde;
  assert.notEqual(autre.coupure_id, a);
  assert.equal(autre.retenu_s, 72000);
  await conflit(a);
  // Nouvelle coupure entre GET et POST, sans reprise enregistrée pour la précédente.
  const lu = autre.coupure_id;
  b.valeurs.set('cc:coupe', JSON.stringify({ ...autre.coupe, coupure_id: 'suivante' }));
  await conflit(lu);
  b.valeurs.set('cc:coupe', JSON.stringify(autre.coupe));
  assert.equal(await b.post(autre.coupure_id), 200);
  b.valeurs.set('cc:coupe', JSON.stringify({ at: '2026-11-01T10:00:00Z' }));
  const heritage = (await b.get()).garde.coupure_id;
  assert.equal(heritage, (await b.get()).garde.coupure_id);
  const reprise = await b.route('/admin/stt-engine?reprendre=1&app=inconnue', 'POST', JSON.stringify({ coupure_id: heritage }));
  assert.equal(reprise.status, 200);
  assert.deepEqual(await reprise.json(), { ok: true, repris: true });
}

// Groq compte le WAV en secours. Le journal conserve la mesure JSON.
for (const duration of [0, undefined]) {
  const wav = Buffer.alloc(44 + 8000);
  wav.write('RIFF'); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt32LE(8000, 28); wav.write('data', 36); wav.writeUInt32LE(8000, 40);
  const corps = new FormData();
  corps.set('file', new Blob([wav]), 'audio.wav');
  amont = { text: succes.text, duration };
  const garde = await verifier({ corps, code: 200, issue: 'succes', cause: null, compteur: 1 });
  assert.equal(garde.durees_nulles, Number(duration === 0));
  assert.equal(garde.durees_absentes, Number(duration === undefined));
  assert.equal(garde.qualite_collecte, 'degradee');
}

async function sansBlocage(promesse, message) {
  let timer;
  try {
    return await Promise.race([promesse, new Promise((_, rejeter) => {
      timer = setTimeout(() => rejeter(Error(message)), 1500);
    })]);
  } finally { clearTimeout(timer); }
}

for (const moteur of ['mai2', 'groq']) {
  for (const ouvert of [false, true]) {
    const b = banc(moteur);
    const put = b.kv.put;
    const verrou = Promise.withResolvers(), debut = Promise.withResolvers();
    b.kv.put = async (k, ...args) => {
      if (k.startsWith('sante:')) {
        debut.resolve();
        await verrou.promise;
      }
      return put(k, ...args);
    };
    const texte = JSON.stringify(moteur === 'mai2' ? succesMai : succes);
    let flux;
    amont = ouvert ? new ReadableStream({ start(c) {
      flux = c;
      c.enqueue(new TextEncoder().encode(texte));
    } }) : texte;
    const rep = await sansBlocage(b.lancer(chemin(moteur), 'POST', 'audio', { 'Content-Length': '5' }),
      ouvert ? 'attente de fin du flux' : 'attente du put');
    assert.equal(rep.status, 200);
    if (ouvert) {
      const lecteur = rep.body.getReader();
      const chunk = await sansBlocage(lecteur.read(), 'premier bloc');
      assert.equal(new TextDecoder().decode(chunk.value), texte);
      flux.close();
      assert.equal((await lecteur.read()).done, true);
    } else {
      await sansBlocage(debut.promise, 'put absent');
      assert.equal(await sansBlocage(rep.text(), 'corps bloqué'), texte);
    }
    await sansBlocage(debut.promise, 'journal absent');
    assert.equal(b.events().length, 0);
    verrou.resolve();
    await b.vider();
    assert.equal(b.events().length, 1);
  }
}
// 1 succès de 5 s. Seule l'activité non expliquée rend le silence suspect.
for (const [minutes, secondes, etat, qualite] of [
  [180, 5, 'observee', 'observee'],
  [180, 6, 'inconnue', 'degradee'],
  [30, 6, 'observee', 'degradee'],
  [120, 6, 'observee', 'degradee'],
  [180, 4, 'observee', 'degradee'],
  [30, null, 'inconnue', 'degradee'],
  [180, null, 'inconnue', 'degradee'],
]) {
  const b = banc();
  const ms = Date.parse('2026-12-18T15:00:00Z');
  const garde = { jour_utc: '2026-12-18', compteur_s: secondes };
  const at = new Date(ms - minutes * 60000).toISOString();
  await inscrire(b.kv, { id: 1, at, plateforme: 'swp', moteur: 'groq', issue: 'succes', duree_s: 5 });
  const s = await lireSante(b.kv, garde, ms);
  const cas = `${minutes} min, ${secondes} s`;
  assert.equal(garde.ecart_s, secondes === null ? null : 5 - secondes, cas);
  assert.equal(s.couverture.etat, etat, cas);
  assert.equal(garde.qualite_collecte, qualite, cas);
}

console.log('B1/B2 OK');
