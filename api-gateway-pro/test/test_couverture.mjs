import assert from 'node:assert/strict';
import worker from '../src/index.js';

for (const route of ['click', 'visit']) {
  const clic = route === 'click';
  const section = clic ? 'by_btn_all' : 'by_src';
  for (const panne of ['aucune', 'liste', 'valeur', 'absente', ...(clic ? ['fixe'] : [])]) {
    const kv = {
      async get(k) {
        if (panne === 'fixe' && k.endsWith(':hero:total')) throw Error();
        if (k.endsWith(':test:total')) {
          if (panne === 'valeur') throw Error();
          return panne === 'absente' ? null : '4';
        }
        return k.includes(':btn:') ? null : k.endsWith(':total') ? '13' : '2';
      },
      async list({prefix}) {
        if (panne === 'liste') throw Error();
        return {keys: [{name: prefix + 'test:total'}], list_complete: true};
      }
    };
    const res = await worker.fetch(new Request('https://test.invalid/api/' + route + '?page=site'), {PRO_KV: kv}, {});
    const {erreurs, ...ancien} = await res.json();
    assert.deepEqual(ancien, {page: 'site', total: 13, today: 2,
      ...(clic ? {by_btn: {hero: 0, pricing: 0, nav: 0, cta: 0, sticky: 0}} : {}),
      [section]: ['liste', 'valeur'].includes(panne) ? {} : {test: panne === 'absente' ? 0 : 4}});
    assert.deepEqual(erreurs, panne === 'aucune' ? [] : [panne === 'fixe' ? 'by_btn' : section]);
    console.log(route, panne, 'OK');
  }
}
