const PAGE_MAX = 1000, PAGES_MAX = 1000;
async function listerToutesLesCles(kv, prefix) {
  const cles = [];
  let cursor;
  for (let page = 0; page < PAGES_MAX; page++) {
    const res = await kv.list({ prefix, limit: PAGE_MAX, cursor });
    cles.push(...(res.keys || []));
    if (res.list_complete || !res.cursor) return cles;
    cursor = res.cursor;
  }
  throw new Error(`listerToutesLesCles(${prefix}) : plus de ${PAGES_MAX} pages, arrêt de sécurité`);
}

const TTL = 35 * 86400;
const iso = ms => new Date(ms).toISOString();
const fuseau = 'Europe/Paris';

// Le succès porte aussi le volume. Une seule clé pour éviter 2 écritures désynchronisées.
export async function inscrire(kv, evenement) {
  const { at, id } = evenement;
  try {
    await kv.put(`sante:${at}:${id}`, '1', { expirationTtl: TTL, metadata: evenement });
  } catch {
    // Si seul le journal est indisponible, laisser un témoin indépendant du contrôle.
    try { await kv.put(`perte:${at}:${id}`, '1', { expirationTtl: TTL }); } catch {}
  }
}

// La promesse du relais est rendue telle quelle. La lecture JSON est celle
// de la copie des compteurs, sans nouvelle branche du flux ni repli WAV.
export function suivre(ctx, kv, trace, reponse) {
  try { ctx.waitUntil(journaliser(kv, trace, reponse)); } catch {}
  return reponse;
}

export function texteExploitable(moteur, j) {
  const texte = moteur === 'mai2' ? j?.combinedPhrases?.[0]?.text : j?.text;
  return typeof texte === 'string' && texte.trim().length > 0;
}

async function journaliser(kv, trace, reponse) {
  try {
    let statut = null;
    try { statut = (await reponse).status; } catch { /* rejet transmis au client */ }
    const { moteur = null, initial = null, reseau } = trace;
    const refus = trace.storyVoice ? (statut === 429 ? 'limite_minute' : 'authentification') : trace.refus;
    let j;
    try { j = await trace.lecture; } catch { /* JSON illisible */ }
    const mai = moteur === 'mai2';
    const succes = texteExploitable(moteur, j);
    const duree = mai ? (Number.isFinite(j?.durationMilliseconds) ? j.durationMilliseconds / 1000 : null) : j?.duration;
    let issue = 'indetermines', cause = 'reponse_inexploitable';
    if (refus) { issue = 'refus_interne'; cause = refus; }
    else if (succes) { issue = 'succes'; cause = null; }
    else if (initial === 429) { issue = 'quotas_fournisseur'; cause = 'quota'; }
    else if (reseau || initial >= 500 || initial === 408) {
      issue = 'echecs_techniques';
      cause = reseau ? 'reseau' : 'http';
    } else if (!moteur) cause = 'passerelle';
    else if (initial >= 400) cause = 'http';
    const evenement = {
      id: crypto.randomUUID(), at: iso(trace.instant ?? Date.now()), jour: trace.jour, plateforme: 'swp', moteur, issue, cause,
      statut_initial: moteur ? initial : statut, lecture_degradee: !!trace.lecture_degradee,
    };
    if (succes) evenement.duree_s = Number.isFinite(duree) && duree >= 0 ? duree : null;
    await inscrire(kv, evenement);
  } catch { /* aucune panne de collecte ne remonte au relais */ }
}

// À 00 h UTC, Paris est déjà dans le même jour civil, avant le changement d'heure.
export function bornes(ms) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: fuseau });
  const heure = new Intl.DateTimeFormat('fr-FR', { timeZone: fuseau, hour: '2-digit', hourCycle: 'h23' });
  const jour = Date.parse(date.format(ms) + 'T00:00:00Z');
  function minuit(n) {
    const utc = jour + n * 86400000;
    return iso(utc - Number(heure.formatToParts(utc).find(p => p.type === 'hour').value) * 3600000);
  }
  return {
    '30min': { debut: iso(ms - 1800000), fin: iso(ms) },
    aujourdhui: { debut: minuit(0), fin: minuit(1) },
    hier: { debut: minuit(-1), fin: minuit(0) },
  };
}

function vide() {
  return { tentatives: 0, succes: 0, echecs_techniques: 0, quotas_fournisseur: 0,
    indetermines: 0, refus_internes: {}, dernier_succes_at: null, derniere_erreur: null };
}

function ajouter(bilan, e) {
  if (e.moteur) bilan.tentatives++;
  if (e.issue === 'refus_interne') {
    bilan.refus_internes[e.cause] = (bilan.refus_internes[e.cause] || 0) + 1;
  } else bilan[e.issue]++;
  if (e.issue === 'succes') {
    if (!bilan.dernier_succes_at || e.at > bilan.dernier_succes_at) bilan.dernier_succes_at = e.at;
  } else if (!bilan.derniere_erreur || e.at > bilan.derniere_erreur.at) {
    bilan.derniere_erreur = { at: e.at, origine: e.moteur || 'interne',
      statut_initial: e.statut_initial, cause: e.cause };
  }
}

// Les clés ISO sont ordonnées. Chercher la première sans charger les 35 jours.
async function premiere(kv, prefix) {
  let cursor;
  do {
    const page = await kv.list({ prefix, limit: 1, cursor });
    if (page.keys.length) return page.keys[0];
    if (page.list_complete) return null;
    if (!page.cursor || page.cursor === cursor) throw new Error('curseur KV');
    cursor = page.cursor;
  } while (cursor);
}

export async function lireSante(kv, garde, ms) {
  const fenetres = bornes(ms);
  const couverture = { depuis: null, etat: 'inconnue' };
  const sante = { fuseau, fenetres, couverture, groupes: [], hors_perimetre: ['assemblyai'] };
  const j = garde.jour_utc;
  Object.assign(garde, { cumul_s: null, ecart_s: null, durees_absentes: null, durees_nulles: null,
    qualite_collecte: 'degradee' });
  try {
    const [premier, perte] = await Promise.all([
      premiere(kv, 'sante:'), premiere(kv, 'perte:' + j),
    ]);
    couverture.depuis = premier ? premier.metadata.at : null;
    const groupes = new Map();
    let degradee = false, dernier = 0, cumul = 0, absentes = 0, nulles = 0;
    for (let t = Date.parse(fenetres.hier.debut.slice(0, 10)); t <= ms; t += 86400000) {
      const cles = await listerToutesLesCles(kv, 'sante:' + iso(t).slice(0, 10));
      for (const { metadata: e } of cles) {
        if (e.at < fenetres.hier.debut || Date.parse(e.at) > ms) continue;
        dernier = Math.max(dernier, Date.parse(e.at));
        if (e.at.startsWith(j)) {
          if (e.lecture_degradee) degradee = true;
          if (e.issue === 'succes') {
            if (e.duree_s === null) absentes++;
            else if (e.duree_s === 0) nulles++;
            else cumul += e.duree_s;
          }
        }
        const cle = e.plateforme + ':' + e.moteur;
        if (!groupes.has(cle)) groupes.set(cle, { plateforme: e.plateforme, moteur: e.moteur,
          '30min': vide(), aujourdhui: vide(), hier: vide() });
        for (const [nom, { debut, fin }] of Object.entries(fenetres)) {
          if (e.at >= debut && e.at < fin) ajouter(groupes.get(cle)[nom], e);
        }
      }
    }
    sante.groupes = [...groupes.values()];
    // Bruit des décimales retiré ; tolérance FIXE (jamais par audio : elle masquerait un audio perdu).
    const brut = garde.compteur_s === null ? null : Math.round((cumul - garde.compteur_s) * 1000) / 1000;
    const ecart = brut !== null && Math.abs(brut) <= 0.01 ? 0 : brut;
    const silence = ecart < 0 && ms - dernier > 7200000;
    if (ecart !== null && !silence && !perte) couverture.etat = 'observee';
    Object.assign(garde, { cumul_s: cumul, ecart_s: ecart, durees_absentes: absentes, durees_nulles: nulles });
    if (!degradee && !silence && !perte && !absentes && ecart === 0) {
      garde.qualite_collecte = 'observee';
    }
  } catch { /* résultat inconnu, sans remplacer le cumul par zéro */ }
  return sante;
}
