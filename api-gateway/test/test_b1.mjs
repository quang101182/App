import assert from 'node:assert/strict';
import { bornes, inscrire, lireSante } from '../src/stt_sante.js';

// node test/test_b1.mjs [../../../avant/src/index.js] (archive du commit 83b6476).
const reference = process.argv[2];
const DateReelle = Date;
let instant = Date.parse('2026-12-18T12:00:00Z');
globalThis.Date = class extends DateReelle {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};
Math.random = () => 0.125; // suffixe de coût stable pour la comparaison
const mai = '/api/mai', groq = '/api/groq', gemini = '/api/gemini/v1beta/interactions';
const admin = '/admin/stt-engine?app=';
const audio = { 'X-Api-Path': '/v1/audio/transcriptions' };
const origine = { Origin: 'https://whisper.se7enai.com' };
const texte = { text: 'extrait fictif', duration: 5 };
const azure = { combinedPhrases: [texte], durationMilliseconds: 5000 };
let appels = 0, statut = 200, amont;
globalThis.fetch = async () => {
  appels++;
  if (statut === null) throw Error('réseau simulé');
  const body = typeof amont === 'string' || amont instanceof ReadableStream ? amont : JSON.stringify(amont);
  return new Response(body, { status: statut });
};

const signaler = console.error;
console.error = (...args) => {
  if (args[1]?.message !== 'réseau simulé') signaler(...args);
};

let numero = 0;
async function banc(version = '../src/index.js') {
  // Isolat neuf, y compris le cache des clés.
  const worker = (await import(version + '?banc=' + ++numero)).default;
  const valeurs = new Map(), meta = new Map(), ops = [], attente = [];
  for (const nom of ['AZURE_SPEECH','GROQ','OPENAI','OPENROUTER','GEMINI','ASSEMBLYAI','DEEPL','FAL','DEEPGRAM','CLAUDE'])
    valeurs.set('key:' + nom + '_KEY', 'factice');
  const kv = {
    async get(k, type) {
      ops.push(['get', k, type]);
      const v = valeurs.get(k) ?? null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v, opts) {
      ops.push(['put', k, v, opts]);
      valeurs.set(k, v);
      if (opts?.metadata) meta.set(k, opts);
    },
    async delete(k) { ops.push(['delete', k]); valeurs.delete(k); },
    async list(opts) {
      ops.push(['list', opts]);
      const noms = [...valeurs.keys()].filter(k => k.startsWith(opts.prefix)).sort();
      const n = Number(opts.cursor || 0);
      const keys = noms.slice(n, n + 1).map(name => ({ name, metadata: meta.get(name)?.metadata }));
      return { keys, list_complete: n + 1 >= noms.length, cursor: String(n + 1) };
    },
  };
  function lancer(path, headers = {}, method = 'POST', body = '{}') {
    const h = new Headers({ Authorization: 'Bearer banc', ...headers });
    if (!h.get('Authorization')) h.delete('Authorization');
    const req = new Request('https://banc.invalid' + path, { method, headers: h, body: method === 'POST' ? body : undefined });
    return worker.fetch(req, { GATEWAY_KV: kv, WORKER_SECRET: 'banc', ADMIN_TOKEN: 'banc' },
      { waitUntil: p => attente.push(p) });
  }
  async function vider() { while (attente.length) await Promise.all(attente.splice(0)); }
  async function route(...args) {
    const r = await lancer(...args);
    const rep = [r.status, await r.text(), [...r.headers]];
    await vider();
    return rep;
  }
  async function get(app = 'soustitrage') {
    const [code, body] = await route(admin + app, {}, 'GET');
    assert.equal(code, 200);
    return JSON.parse(body);
  }
  return { valeurs, meta, ops, kv, lancer, vider, route, get,
    events: () => [...meta].filter(([k]) => k.startsWith('sante:')).map(([,v]) => v.metadata) };
}

async function comparer(b, args, preparer = () => {}, journal = false) {
  preparer(b);
  const rep = await b.route(...args);
  if (reference) {
    const avant = await banc(reference);
    preparer(avant);
    assert.deepEqual(rep, await avant.route(...args), args[0]);
    const historiques = b.ops.filter(([op,k]) => !(journal && op === 'put' && k.startsWith('sante:')));
    assert.deepEqual(historiques, avant.ops, 'opérations ordonnées ' + args[0]);
    assert.equal(b.ops.length, avant.ops.length + Number(journal));
    const mesure = ops => ['get','put'].map(type => ops.filter(([op]) => op === type).length);
    console.log(args[0], 'avant / après', mesure(avant.ops), mesure(b.ops));
  }
  return rep;
}

for (const path of [mai, groq]) {
  const b = await banc();
  amont = path === mai ? azure : texte;
  const rep = await comparer(b, [path, path === mai ? {} : audio], undefined, true);
  assert.deepEqual(rep.slice(0,2), [200, JSON.stringify(amont)]);
  assert.equal(b.events().length, 1);
  assert.equal(b.events()[0].duree_s, 5);
  assert.equal(b.ops.find(([,k]) => k.startsWith('ce:'))[3].metadata.s, 5);
  if (path === mai) for (const periode of ['2026-12','2026-12-18'])
    assert.equal(b.valeurs.get('stt:sec:soustitrage:' + periode), '5.0');
}

const limite = cat => b => b.valeurs.set('rl:' + cat + ':unknown:' + Math.floor(instant / 60000), cat === 'api' ? '20' : '60');
for (const path of [groq, '/api/deepl', '/api/assemblyai', '/api/fal', '/api/claude/v1/messages',
                    '/api/deepgram', '/api/gemini', '/api/openai', '/api/openrouter', '/api/azure', mai]) {
  for (const [headers, prep, code] of [[{}, undefined, 200], [{ Authorization: '' }, undefined, 401], [{}, limite('api'), 429]]) {
    const b = await banc();
    const rep = await comparer(b, [path, headers, path === mai ? 'GET' : 'POST'], prep);
    if (path !== mai && (code !== 200 || [groq,'/api/deepl','/api/assemblyai'].includes(path))) assert.equal(rep[0], code);
    assert.equal(b.events().length, 0, path);
    assert.doesNotMatch(JSON.stringify(b.ops), /sante:|perte:/);
  }
}
for (const app of ['soustitrage','jarvis']) {
  const b = await banc();
  const { garde, sante, ...historique } = await b.get(app);
  assert.deepEqual(garde, { prise_en_charge: false, reprise_possible: false, portee: [],
    raison: 'aucun coupe-circuit de volume sur cette passerelle' });
  assert.deepEqual(sante.hors_perimetre, ['assemblyai','deepgram','audio_non_reconnu']);
  assert.deepEqual(sante.couverture, { depuis: null, etat: 'observee' });
  if (reference) assert.deepEqual(historique, await (await banc(reference)).get(app));
  const rep = await comparer(await banc(), [admin + app, {}, 'POST', '{"engine":"mai2"}']);
  assert.equal(rep[0], 200);
  assert.equal(JSON.parse(rep[1]).engine, 'mai2');
}
assert.equal(JSON.parse((await (await banc()).route('/health', {}, 'GET'))[1]).version, '1.81');

async function verifier(path, moteur, { headers = {}, refus, categorie, prep, code = statut,
  issue = 'succes', plateforme = path === mai ? 'soustitrage' : 'autre', attribution = 'defaut' } = {}) {
  const b = await banc();
  prep?.(b);
  appels = 0;
  const args = [path, headers];
  const rep = await b.route(...args);
  assert.equal(rep[0], code, path);
  assert.equal(appels, refus ? 0 : 1);
  if (reference) {
    const avant = await banc(reference);
    prep?.(avant);
    assert.deepEqual(rep, await avant.route(...args));
  }
  assert.equal(b.events().length, 1);
  const [e] = b.events();
  assert.equal(e.plateforme, plateforme);
  assert.equal(e.attribution, attribution);
  assert.equal(e.moteur, refus ? null : moteur);
  assert.equal(e.issue, refus ? 'refus_interne' : issue);
  assert.equal(e.statut_initial, refus ? code : statut);
  assert.equal(e.categorie, categorie);
  assert.doesNotMatch(JSON.stringify(e), /extrait fictif|réseau simulé|factice|https/);
  const { sante } = await b.get();
  const g = sante.groupes[0];
  assert.equal(g.plateforme, plateforme);
  assert.equal(g.moteur, e.moteur);
  const f = g.aujourdhui;
  assert.equal(f.tentatives, refus ? 0 : 1, 'tentatives ' + refus);
  const compte = { entete: 0, origine: 0, defaut: 0 };
  if (!refus) compte[attribution]++;
  assert.deepEqual(f.attribution, compte);
  if (refus) assert.deepEqual(f.refus_internes, { [refus]: 1 });
  else assert.equal(f[issue], 1);
  if (e.issue !== 'succes') assert.deepEqual(f.derniere_erreur, { at: e.at, origine: e.moteur || 'interne',
    statut_initial: e.statut_initial, cause: refus || (statut === 429 ? 'quota' : statut === null ? 'reseau'
      : statut >= 400 ? 'http' : 'reponse_inexploitable') });
}
for (const [path, moteur, cle] of [[mai,'mai2','AZURE_SPEECH'], [groq,'groq','GROQ'], ['/api/openai','openai','OPENAI'],
                                   ['/api/openrouter','openrouter','OPENROUTER'], [gemini,'gemini','GEMINI']]) {
  const headers = [mai, gemini].includes(path) ? {} : audio;
  for (const Authorization of ['', 'Bearer faux'])
    await verifier(path, moteur, { headers: { ...headers, Authorization }, refus: 'authentification', code: 401 });
  for (const categorie of path === mai ? ['mai'] : ['api','mgs'])
    await verifier(path, moteur, { headers: { ...headers, 'User-Agent': categorie === 'api' ? 'test' : 'manga-studio/test' },
      refus: 'limite_minute', categorie, prep: limite(categorie), code: 429 });
  await verifier(path, moteur, { headers, refus: 'configuration', code: 503, prep: b => b.valeurs.delete('key:' + cle + '_KEY') });
  amont = texte;
  for (statut of [429,503,408,400,null]) {
    await verifier(path, moteur, { headers, code: statut ?? (path === mai ? 502 : 500),
      issue: statut === 429 ? 'quotas_fournisseur' : statut === 400 ? 'indetermines' : 'echecs_techniques' });
  }
  statut = 200;
  for (amont of ['{', {}, { text: ' ', combinedPhrases: [{ text: 1 }], outputs: [{ type: 'text', text: ' ' }] }])
    await verifier(path, moteur, { headers, issue: 'indetermines' });
  amont = path === mai ? azure : path === gemini ? { outputs: [{ type: 'text', text: 'extrait fictif' }] } : texte;
  await verifier(path, moteur, { headers });
  await verifier(path, moteur, { headers: { ...headers, ...origine, 'X-Stt-App': 'Jarvis' }, plateforme: 'jarvis', attribution: 'entete' });
}
amont = texte;
for (const chemin of ['transcriptions','translations'])
  await verifier(groq, 'groq', { headers: { ...origine, 'X-Api-Path': '/v1/audio/' + chemin },
    plateforme: 'soustitrage', attribution: 'origine' });

{
  const b = await banc();
  amont = azure;
  await Promise.all([b.route(mai), b.route(mai, { 'X-Stt-App': 'soustitrage' })]);
  assert.equal(b.events().length, 2);
  const [e] = b.events();
  const copie = await banc();
  await inscrire(copie.kv, e);
  await inscrire(copie.kv, e);
  assert.equal(copie.events().length, 1, 'rejeu');
  assert.equal(copie.meta.get('sante:' + e.at + ':' + e.id).expirationTtl, 3024000);
  instant += 1000;
  const exemple = await b.get('jarvis');
  if (process.env.EXEMPLE) console.log(JSON.stringify(exemple));
  assert.equal(exemple.sante.groupes.length, 1);
  const [g] = exemple.sante.groupes;
  for (const f of [g.aujourdhui, g['30min']]) {
    assert.equal(f.succes, 2);
    assert.deepEqual(f.attribution, { entete: 1, origine: 0, defaut: 1 });
  }
  assert.deepEqual(g.hier.attribution, { entete: 0, origine: 0, defaut: 0 });
  amont = texte;
  await b.route(groq, audio);
  for (const app of ['jarvis','soustitrage'])
    assert.deepEqual((await b.get(app)).sante.groupes.map(x => x.plateforme), ['soustitrage','autre']);
}
{
  const b = await banc();
  const t = Date.parse('2026-03-29T22:10:00Z');
  const f = bornes(t);
  assert.equal(f.hier.debut, '2026-03-28T23:00:00.000Z', 'Paris');
  assert.equal(f.hier.fin, '2026-03-29T22:00:00.000Z');
  assert.equal(Date.parse(f.hier.fin) - Date.parse(f.hier.debut), 23 * 3600000);
  for (const [id, at] of ['2026-03-28T23:00', '2026-03-29T21:40', '2026-03-29T22:00'].entries())
    await inscrire(b.kv, { id, at: at + ':00.000Z', moteur: 'groq', plateforme: 'autre', attribution: 'defaut', issue: 'succes' });
  const lire = ms => lireSante(b.kv, ['autre'], ms);
  const s = await lire(t);
  const [g] = s.groupes;
  assert.equal(g.hier.succes, 2);
  assert.equal(g.aujourdhui.succes, 1);
  assert.equal(g['30min'].succes, 2);
  assert.equal(s.couverture.depuis, f.hier.debut);
  const minuitUTC = Date.parse('2026-03-30T00:00:00Z');
  assert.equal((await lire(minuitUTC + 1)).couverture.etat, 'observee');
  b.valeurs.set('ce:autre:2026-03-30:test', '');
  assert.equal((await lire(minuitUTC)).couverture.etat, 'observee');
  assert.equal((await lire(minuitUTC + 1)).couverture.etat, 'inconnue');
  b.valeurs.set('perte:2026-03-29T22:01:00.000Z:test', '1');
  assert.equal((await lire(t)).couverture.etat, 'inconnue');
  assert.equal((await lire(minuitUTC)).couverture.etat, 'observee');
}

for (const path of [mai, groq]) {
  const headers = path === mai ? {} : audio;
  amont = path === mai ? azure : texte;
  const temoin = await (await banc()).route(path, headers);
  for (const panne of ['put', 'list']) {
    const b = await banc();
    const origine = b.kv[panne];
    let erreurs = 0;
    b.kv[panne] = async (k, ...args) => {
      if ((k.prefix ?? k).startsWith('sante:')) { erreurs++; throw Error(panne); }
      return origine(k, ...args);
    };
    assert.deepEqual(await b.route(path, headers), temoin);
    assert.equal(b.events().length, panne === 'put' ? 0 : 1);
    if (panne === 'put') {
      assert.equal([...b.valeurs.keys()].filter(k => k.startsWith('perte:')).length, 1, 'témoin');
      b.kv.put = origine;
      assert.deepEqual(await b.route(path, headers), temoin);
      assert.equal(b.events().length, 1);
    }
    assert.equal((await b.get()).sante.couverture.etat, 'inconnue');
    assert.ok(erreurs > 0);
  }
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
    const b = await banc();
    const put = b.kv.put;
    const verrou = Promise.withResolvers(), debut = Promise.withResolvers();
    b.kv.put = async (k, ...args) => {
      if (k.startsWith('sante:')) {
        debut.resolve();
        await verrou.promise;
      }
      return put(k, ...args);
    };
    const corps = JSON.stringify(moteur === 'mai2' ? azure : texte);
    let flux;
    amont = ouvert ? new ReadableStream({ start(c) {
      flux = c;
      c.enqueue(new TextEncoder().encode(corps));
    } }) : corps;
    const rep = await sansBlocage(b.lancer(moteur === 'mai2' ? mai : groq, moteur === 'mai2' ? {} : audio),
      ouvert ? 'attente de fin du flux' : 'attente du put');
    assert.equal(rep.status, 200);
    if (ouvert) {
      const lecteur = rep.body.getReader();
      const chunk = await sansBlocage(lecteur.read(), 'premier bloc');
      assert.equal(new TextDecoder().decode(chunk.value), corps);
      flux.close();
      assert.equal((await lecteur.read()).done, true);
    } else {
      await sansBlocage(debut.promise, 'put absent');
      assert.equal(await sansBlocage(rep.text(), 'corps bloqué'), corps);
    }
    await sansBlocage(debut.promise, 'journal absent');
    assert.equal(b.events().length, 0);
    verrou.resolve();
    await b.vider();
    assert.equal(b.events().length, 1);
  }
}
console.log('B1 OK');
