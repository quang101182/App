// Banc v1.33.0 : plafond à vie de l'essai gratuit sans carte (plan `try`), 600 s d'audio par clé. Sans réseau.
// node test/test_essai_heures.mjs
import { lireEssaiSec, refusEssai, ajouterEssai, etatEssai, LIMITE_ESSAI_SEC, ERREUR_ESSAI, MESSAGE_ESSAI } from '../src/essai_heures.js';
import { refusHeures, etatAffiche } from '../src/plafond_heures.js';

let ok = 0, ko = 0;
const t = (nom, c) => { if (c) ok++; else { ko++; console.log('ROUGE :', nom); } };
const m = new Map();
const kv = {
  get: async (k) => (m.has(k) ? m.get(k) : null),
  put: async (k, v, opts) => { m.set(k, String(v)); m.set(k + ':ttl', opts && opts.expirationTtl); },
};

t('plafond = 600 s (10 minutes)', LIMITE_ESSAI_SEC === 600);
t('code', ERREUR_ESSAI === 'trial_hours_reached');
t('à zéro : passe', refusEssai(0) === null);
t('599 s : passe', refusEssai(599) === null);
t('600 s : refus', refusEssai(600)?.error?.code === ERREUR_ESSAI);
t('corps du refus exact', JSON.stringify(refusEssai(600)) === JSON.stringify({
  error: { code: 'trial_hours_reached', message: MESSAGE_ESSAI }, limit_seconds: 600,
}));
t('le message parle du pack 30 jours', MESSAGE_ESSAI.includes('10 minutes of audio') && MESSAGE_ESSAI.includes('30-day pack'));
t('fraction arrondie : 599,6 → 600 → refus', refusEssai('599.6')?.limit_seconds === 600);
t('invalide (null, "abc") : passe', refusEssai(null) === null && refusEssai('abc') === null);

// ── lecture ──────────────────────────────────────────────────────────────────
t('lecture à vide = 0', await lireEssaiSec(kv, 'k') === 0);
m.set('pv:k', '120');
t('lecture', await lireEssaiSec(kv, 'k') === 120);
t('toujours actif : aucun interrupteur à lire', ![...m.keys()].some((k) => k.includes('cfg:')));
const panne = await lireEssaiSec({ get: async () => { throw new Error('x'); } }, 'k');
t('stockage en panne : 0, donc pas de refus', panne === 0 && refusEssai(panne) === null);

// ── écriture, sur succès seulement ───────────────────────────────────────────
m.clear();
await ajouterEssai(kv, 'k', 30, 'try');
await ajouterEssai(kv, 'k', 45.4, 'try');
await ajouterEssai(kv, 'k', 0, 'try');
t('tranches additionnées en secondes entières', m.get('pv:k') === '75');
t('compteur sous pv:<key>', m.has('pv:k'));
await ajouterEssai(kv, 'pro1', 500, 'pro');
await ajouterEssai(kv, 'essai1', 500, 'trial');
t('aucun compteur pour pro ni trial', !m.has('pv:pro1') && !m.has('pv:essai1'));
await ajouterEssai(kv, null, 5, 'try');
t('sans clé : rien', ![...m.keys()].some((k) => k.endsWith('null')));
const avant = m.get('pv:k');
await ajouterEssai({ get: async () => null, put: async () => { throw new Error('x'); } }, 'k2', 5, 'try');
t('stockage en panne à l écriture : ne jette pas', m.get('pv:k') === avant);

// ── écran ────────────────────────────────────────────────────────────────────
t('partie essai de /config', JSON.stringify(etatEssai('120')) === JSON.stringify({ limit_seconds: 600, used_seconds: 120 }));

// ── le plafond MENSUEL ne refuse jamais une clé `try` ────────────────────────
t('plafond mensuel allumé : try jamais refusé', refusHeures('try', { sec: 999999, actif: true }) === null);
t('plafond mensuel allumé : try sans alerte', etatAffiche('try', { sec: 999999, actif: true }) === null);
t('pro inchangé : refus à 15 h', refusHeures('pro', { sec: 54000, actif: true })?.limit_hours === 15);
t('pro inchangé : alerte à 80 %', etatAffiche('pro', { sec: 43200, actif: true })?.pct === 80);
t('trial inchangé : refus à 2 h', refusHeures('trial', { sec: 7200, actif: true })?.limit_hours === 2);

console.log(`${ok} verts, ${ko} rouges`);
process.exit(ko ? 1 : 0);
