// essai_heures.js v1.0.0 (18/12/2026) : plafond À VIE de l'essai gratuit sans carte de SubWhisper Pro (plan `try`), décision de Quang.
//
// 600 secondes d'audio (10 minutes) par clé, compteur KV `pv:<key>` en secondes entières. TOUJOURS ACTIF : pas
// d'interrupteur, un essai gratuit n'a pas de « publication des limites » à attendre (contrairement à `cfg:plafond_mensuel`).
// Refus en 402 AVANT tout appel fournisseur (402 et non 429 : l'app réessaie 3 fois sur un 429, cf plafond_heures.js).
// Le compteur augmente APRÈS SUCCÈS du fournisseur seulement, de la durée de la tranche (comme `ajouterHeures`).
// ⚠️ Stockage en panne : l'appel passe, jamais de refus. ⚠️ KV n'est pas atomique : le compteur peut sous-compter en
// parallèle. Garde-fou, pas une facture.

export const LIMITE_ESSAI_SEC = 600;
export const ERREUR_ESSAI = 'trial_hours_reached';
export const MESSAGE_ESSAI = 'Your free trial (10 minutes of audio) is used up. Buy a 30-day pack to continue.';
const TTL_COMPTEUR = 90 * 86400;   // la clé `try` vit 7 jours : de quoi relire le compteur sur toute sa vie

const cleCompteur = (proKey) => `pv:${proKey}`;
const entier = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };

/** Secondes d'audio déjà servies à cette clé. Stockage en panne : 0 (l'appel passe). */
export async function lireEssaiSec(kv, proKey) {
  try {
    return entier(await kv.get(cleCompteur(proKey)));
  } catch (e) {
    console.error('[essai-heures]', e && e.message);
    return 0;
  }
}

/** Corps du refus (`error.message` : lu tel quel par l'app), ou null sous la limite. */
export function refusEssai(sec) {
  if (entier(sec) < LIMITE_ESSAI_SEC) return null;
  return { error: { code: ERREUR_ESSAI, message: MESSAGE_ESSAI }, limit_seconds: LIMITE_ESSAI_SEC };
}

/** Après SUCCÈS du fournisseur : ajoute la durée de la tranche. Sans effet pour les autres plans. Ne jette jamais. */
export async function ajouterEssai(kv, proKey, sec, plan) {
  try {
    if (plan !== 'try') return;
    const s = entier(sec);
    if (!s || !proKey) return;
    const cle = cleCompteur(proKey);
    await kv.put(cle, String(entier(await kv.get(cle)) + s), { expirationTtl: TTL_COMPTEUR });
  } catch (e) {
    console.error('[essai-heures]', e && e.message);
  }
}

/** Partie « essai » de /config : consommé et plafond, pour l'écran de l'app. */
export function etatEssai(sec) {
  return { limit_seconds: LIMITE_ESSAI_SEC, used_seconds: entier(sec) };
}
