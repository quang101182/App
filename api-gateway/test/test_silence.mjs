import assert from 'node:assert/strict';
import { compterCout } from '../src/stt_cout.js';
import { inscrire, lireSante } from '../src/stt_sante.js';

const ms = Date.parse('2026-12-18T15:00:00Z');
const minute = 60000;
for (const [age, decalages, attendu, pages, ancien] of [
  [180, [-1], 'observee', 1],
  [180, [5], 'observee', 1],
  [180, [6], 'inconnue', 1],
  [30, [6], 'observee', 0],
  [120, [6], 'observee', 0],
  [180, [-1], 'inconnue', 1, true],
  [180, [-2, -1], 'observee', 2],
  [180, [-1, 6], 'inconnue', 2],
  [180, [-1440], 'observee', 1, true],
]) {
  const dernier = ms - age * minute;
  const cles = [];
  let listes = 0, lectures = 0;
  const kv = {
    async put(name, valeur, { metadata }) { cles.push({ name, metadata }); },
    async get() { lectures++; },
    async list({ prefix, cursor }) {
      if (prefix.startsWith('ce:')) listes++;
      const n = Number(cursor || 0);
      const filtre = cles.filter(k => k.name.startsWith(prefix)).sort((a, b) => a.name.localeCompare(b.name));
      return { keys: filtre.slice(n, n + 1), list_complete: n + 1 >= filtre.length, cursor: String(n + 1) };
    },
  };
  await inscrire(kv, { id: 1, at: new Date(dernier).toISOString(), plateforme: 'autre',
    attribution: 'defaut', moteur: 'groq', issue: 'succes', duree_s: 5 });
  for (const [i, delta] of decalages.entries()) {
    const at = dernier + delta * minute;
    // Le préfixe du producteur suit le temps base 36 dans l'ordre des clés.
    const options = i === decalages.length - 1 ? { producteur: 'principale', source_prix: 'bareme', duree: 'mesuree' } : undefined;
    await compterCout(kv, 'autre', 'mai2', 5, undefined, at, options);
    const cle = cles.at(-1);
    assert.match(cle.name, options ? /:principale:[a-f0-9-]{36}$/ : new RegExp(':' + at.toString(36) + '[a-z0-9]+$'));
    assert.equal(cle.metadata.at, at);
    if (ancien) delete cle.metadata.at;
  }
  const s = await lireSante(kv, ['autre'], ms);
  assert.equal(s.couverture.etat, attendu, `santé il y a ${age} min, coût décalé de ${decalages} min`);
  assert.equal(listes, pages);
  assert.equal(lectures, 0);
}
console.log('Silence OK');
