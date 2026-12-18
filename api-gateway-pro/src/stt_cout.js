// stt_cout.js — Coût des transcriptions, par app et par moteur (P8, 06/10/2026).
// Module commun aux passerelles. Le producteur vient de la configuration appelante.
//
// POURQUOI des ÉVÉNEMENTS et pas un compteur : un compteur KV « lire + ajouter + écrire » perd des incréments
// quand deux transcriptions se terminent en même temps (SubWhisper envoie ses tranches en parallèle). Ici chaque
// opération facturable écrit SA clé (nom unique) -> aucune perte. Les jours clos sont consolidés en un récapitulatif
// (`cj:`) RECALCULÉ depuis les événements : idempotent, deux consolidations simultanées écrivent la même chose.
// Le dashboard lit tout l'historique en UNE liste par app (le récapitulatif vit dans les métadonnées de la clé).
//
// Jour = jour CIVIL de Paris (pas UTC) : « aujourd'hui » au dashboard = aujourd'hui pour Quang.

/** Tarifs officiels relevés le 06/10/2026. Le coût est figé à l'instant de la transcription (un changement
 *  de tarif ne réécrit pas le passé). */
export const TARIFS = {
  // Azure — offre de lancement, fin annoncée au 31/12/2026, prix normal non publié
  'mai2':            { nom: 'MAI-Transcribe-2', usdHeure: 0.10 },
  // OpenRouter renvoie lui-même usage.cost : c'est CE chiffre qui est compté (0,10 $/h constaté)
  'mai2-openrouter': { nom: 'MAI-Transcribe-2 (OpenRouter)', usdHeure: 0.10 },
  // Groq facture 10 s minimum par requête (console.groq.com/docs/speech-to-text)
  'groq-turbo':      { nom: 'Groq Whisper turbo', usdHeure: 0.04, minSec: 10 },
  'groq-v3':         { nom: 'Groq Whisper large-v3', usdHeure: 0.111, minSec: 10 },
  // Gemini 3.5 Transcribe : 2,00 $/M jetons en entrée, 12,00 $/M en sortie, 25 jetons audio par seconde
  'gemini':          { nom: 'Gemini 3.5 Transcribe', usdMEntree: 2.00, usdMSortie: 12.00, jetonsParSec: 25 },
  // OpenAI (SubWhisper, choix manuel) : 0,006 $/min whisper-1 et gpt-4o-transcribe, 0,003 $/min mini
  'openai':          { nom: 'OpenAI Whisper', usdHeure: 0.36 },
  'openai-mini':     { nom: 'OpenAI 4o-mini-transcribe', usdHeure: 0.18 },
  // autre modèle demandé à OpenRouter : seul le coût renvoyé par OpenRouter (usage.cost) est compté
  'openrouter':      { nom: 'OpenRouter (autre modèle)' },
};

const TTL_EVENEMENT = 40 * 86400;    // marge : un jour non consolidé pendant 40 jours serait perdu
const TTL_JOUR = 800 * 86400;        // ~2 ans d'historique (le dashboard en affiche 12 mois)
const FMT_PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Jour civil de Paris, AAAA-MM-JJ (décalé de `decalage` jours). */
export function jourParis(decalage = 0, maintenant = Date.now()) {
  return FMT_PARIS.format(new Date(maintenant - decalage * 86400000));
}

/** Moteur Groq selon le modèle demandé : seul « whisper-large-v3 » (non turbo) est au tarif large-v3. */
export function moteurGroq(modele) {
  const m = String(modele || '').toLowerCase();
  return m.includes('large-v3') && !m.includes('turbo') ? 'groq-v3' : 'groq-turbo';
}

/** Coût d'une transcription à la durée. Groq : 10 s minimum facturées. */
export function coutDuree(moteur, sec) {
  const t = TARIFS[moteur];
  if (!t || !t.usdHeure || !(sec > 0)) return 0;
  return Math.max(sec, t.minSec || 0) / 3600 * t.usdHeure;
}

/** Gemini (Interactions API) : secondes + coût depuis `usage`. null si la réponse ne contient pas d'audio. */
export function coutGemini(usage) {
  if (!usage) return null;
  const audio = (usage.input_tokens_by_modality || []).find((m) => String(m.modality).toLowerCase() === 'audio');
  if (!audio || !(audio.tokens > 0)) return null;
  const t = TARIFS.gemini;
  const entree = Number(usage.total_input_tokens) || 0;
  const sortie = (Number(usage.total_output_tokens) || 0) + (Number(usage.total_thought_tokens) || 0);
  return { sec: audio.tokens / t.jetonsParSec, usd: (entree * t.usdMEntree + sortie * t.usdMSortie) / 1e6 };
}

/** Durée d'un WAV depuis son en-tête RIFF (secours quand la réponse ne donne pas la durée). 0 si illisible. */
export function dureeWav(buf) {
  try {
    const b = new Uint8Array(buf);
    if (b.length < 44 || String.fromCharCode(...b.slice(0, 4)) !== 'RIFF' || String.fromCharCode(...b.slice(8, 12)) !== 'WAVE') return 0;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 12, debit = 0;
    while (p + 8 <= b.length) {
      const id = String.fromCharCode(...b.slice(p, p + 4)), taille = dv.getUint32(p + 4, true);
      if (id === 'fmt ') debit = dv.getUint32(p + 16, true);
      if (id === 'data') {
        const octets = Math.min(taille, b.length - p - 8);   // flux : taille parfois 0xFFFFFFFF
        return debit > 0 ? octets / debit : 0;
      }
      p += 8 + taille + (taille % 2);
    }
  } catch { /* illisible */ }
  return 0;
}

/** Enregistre UNE transcription. `sec` = durée audio ; `usd` = coût (calculé ici si absent) ;
 *  `sec` absent ou nul -> comptée comme « non mesurée » (affichée au dashboard, jamais cachée).
 *  Best-effort : ne jette jamais (un compteur raté ne doit pas casser une transcription). */
export async function compterCout(kv, app, moteur, sec, usd, maintenant = Date.now(), options) {
  try {
    if (!app || !TARIFS[moteur]) return;
    const s = Number(sec) > 0 ? Number(sec) : 0;
    const u = Number(usd) >= 0 && usd !== null && usd !== undefined ? Number(usd) : coutDuree(moteur, s);
    const meta = { at: maintenant, m: moteur, s: Math.round(s * 10) / 10, u: Math.round(u * 1e8) / 1e8 };
    if (!s) meta.nm = 1;
    if (options) {
      const { producteur, source_prix, duree, sans_texte, modele_inconnu } = options;
      Object.assign(meta, { producteur, source_prix, duree });
      if (source_prix === 'aucun') meta.u = 0;
      if (sans_texte) meta.sans_texte = true;
      if (modele_inconnu) meta.modele_inconnu = true;
    }
    const jour = options?.jour ?? jourParis(0, maintenant);
    const id = options ? crypto.randomUUID() : maintenant.toString(36) + Math.random().toString(36).slice(2, 8);
    await kv.put(`ce:${app}:${jour}:${options ? options.producteur + ':' : ''}${id}`, '', { metadata: meta, expirationTtl: TTL_EVENEMENT });
  } catch { /* best-effort */ }
}

async function* pages(kv, prefixe) {
  let curseur;
  do {
    const r = await kv.list({ prefix: prefixe, cursor: curseur });
    yield r.keys;
    if (!r.list_complete && (!r.cursor || r.cursor === curseur)) throw new Error('Pagination KV interrompue');
    curseur = r.list_complete ? undefined : r.cursor;
  } while (curseur);
}

// Les UUID ne sont pas chronologiques. Une ancienne clé sans heure reste incertaine.
export async function coutNonCouvert(kv, app, jour, dernier) {
  for await (const page of pages(kv, `ce:${app}:${jour}:`)) {
    if (page.some(({ metadata: m }) => !Number.isFinite(m?.at) || m.at > dernier + 300000)) return true;
  }
  return false;
}

/** Additionne des événements (ou des récapitulatifs) dans { moteur: { s, u, n, nm } }. */
export function additionner(cible, moteur, s, u, n, nm, est) {
  const c = cible[moteur] || (cible[moteur] = { s: 0, u: 0, n: 0, nm: 0 });
  c.s += s || 0; c.u += u || 0; c.n += n || 0; c.nm += nm || 0;
  if (est) c.est = 1;
  return cible;
}

function arrondir(r) {
  const o = {};
  for (const [m, v] of Object.entries(r)) {
    o[m] = { s: Math.round(v.s * 10) / 10, u: Math.round(v.u * 1e8) / 1e8, n: v.n };
    if (v.nm) o[m].nm = v.nm;
    if (v.est) o[m].est = 1;
  }
  return o;
}

const JOUR = 86400000;
const date = ms => new Date(ms).toISOString().slice(0, 10);
const dollars = n => Math.round(n * 1e8) / 1e8;

function groupe() {
  return { moteurs: {}, source_prix: {}, duree: {}, modele_inconnu: 0, sans_texte: 0 };
}

function ajouterCout(g, m) {
  additionner(g.moteurs, m.m, m.s, m.u, 1, m.nm, m.est);
  // L'ancien format ne permet pas de retrouver la provenance exacte.
  additionner(g.source_prix, m.source_prix || (m.u > 0 ? 'historique' : 'aucun'), m.s, m.u, 1);
  additionner(g.duree, m.duree || (m.nm ? 'absente' : 'historique'), m.s, m.u, 1);
  if (m.modele_inconnu) g.modele_inconnu++;
  if (m.sans_texte) g.sans_texte++;
}

function bilan(r, g, facturables, depuis, producteur, couvert) {
  const moteurs = Object.values(r);
  const total = dollars(moteurs.reduce((u, m) => u + m.u, 0));
  const couverture = { depuis, facturables: null, chiffres: null, sans_prix: null, etat: 'non_couverte' };
  // Non couvert : jamais un 0 USD sans dépense attestée (relecture Codex 18/12) ; seule une somme positive s'affiche.
  const detail = { producteur, couverture, u: moteurs.length && total > 0 ? total : null };
  if (!couvert) return detail;
  const sans_prix = g.source_prix.aucun?.n || 0;
  const chiffres = Object.values(g.source_prix).reduce((n, m) => n + m.n, 0) - sans_prix;
  const vide = facturables === undefined && !moteurs.length;
  facturables ??= 0;
  // Jour de démarrage : la santé ne couvre qu'une partie de la journée, les coûts toute la journée ⇒ plus de chiffrés que de
  // facturables. Non rapprochable : non couvert (constaté en réel le 18/12 : 370 chiffrés pour 59 facturables).
  if (chiffres > facturables) return detail;
  const etat = vide ? 'sans_donnees'
    : chiffres === facturables && sans_prix === 0 ? 'complete' : 'partielle';
  Object.assign(couverture, { facturables, chiffres, sans_prix, etat });
  detail.u = chiffres || etat === 'complete' ? total : null;
  return { ...detail, source_prix: arrondir(g.source_prix), duree: arrondir(g.duree),
    modele_inconnu: g.modele_inconnu, sans_texte: g.sans_texte };
}

// Lecture paginée commune aux producteurs. Ne conserver que les compteurs quotidiens.
async function rapprocher(kv, etats, options, maintenant) {
  const parApp = new Map(etats.map(e => [e.app, e]));
  // Première recherche sur tout le journal B1. Ensuite, seuls les jours
  // non figés nécessitent leurs 2 préfixes UTC (Paris est toujours en avance).
  const prefixes = new Set();
  if (etats.some(e => !e.depuis)) prefixes.add('sante:');
  else {
    const fin = Date.parse(jourParis(0, maintenant));
    for (let t = fin; t > Date.parse(jourParis(0, maintenant - 35 * JOUR)); t -= JOUR) {
      const j = date(t);
      if (etats.some(e => j >= e.depuis && !fige(e.recaps[j], j))) {
        prefixes.add('sante:' + j);
        prefixes.add('sante:' + date(t - JOUR));
      }
    }
  }
  for (const prefixe of prefixes) {
    for await (const page of pages(kv, prefixe)) {
      for (const { metadata: m } of page) {
        const e = parApp.get(options.appSante(m));
        if (!e) continue;
        const j = m.jour ?? jourParis(0, Date.parse(m.at));
        if (!e.depuis && (!e.premier || j < e.premier)) e.premier = j;
        e.sante[j] ??= 0;
        if (options.facturable(m)) e.sante[j]++;
      }
    }
  }
  for (const e of etats) {
    if (!e.depuis && e.premier) {
      await kv.put(e.cle, e.premier);
      e.depuis = e.premier;
    }
  }
}

async function charger(kv, app, options) {
  const producteur = options?.producteurs[app];
  const cle = `cout:sante:${producteur}:${app}`;
  const recaps = {}, couts = {};
  const historique = await kv.get(`cout:depuis:${app}`);
  const depuis = options ? await kv.get(cle) : null;
  for await (const page of pages(kv, `cj:${app}:`)) {
    for (const k of page) recaps[k.name.split(':')[2]] = k.metadata || {};
  }
  for await (const page of pages(kv, `ce:${app}:`)) {
    for (const { name, metadata: m } of page) {
      if (!m?.m || (options && m.producteur && m.producteur !== producteur)) continue;
      const j = name.split(':')[2];
      ajouterCout(couts[j] ??= groupe(), m);
    }
  }
  return { app, producteur, cle, historique, depuis, recaps, couts, sante: {} };
}

function fige(recap, j) {
  return recap?.detail && jourParis(0, recap.t - 7200000) > j;
}

// Itérer sur des dates civiles, sans soustraire 24 h à un minuit de changement d'heure.
async function consolider(kv, e, maintenant, aujourdhui, options) {
  const { app, producteur, historique, depuis, recaps, couts, sante } = e;
  const sortie = { depuis: historique || null, jours: {} };
  const dates = new Set([...Object.keys(recaps), ...Object.keys(couts)]);
  if (options) {
    Object.assign(sortie, { producteur, details: {} });
    const debut = [depuis, historique?.slice(0, 10), ...dates].filter(Boolean).sort()[0];
    const fin = Date.parse(aujourdhui);
    for (let t = Math.max(Date.parse(debut), fin - TTL_JOUR * 1000); t <= fin; t += JOUR) dates.add(date(t));
  }
  const limite = jourParis(0, maintenant - 35 * JOUR);
  const definitifAvant = jourParis(0, maintenant - 7200000);
  for (const j of dates) {
    if (j > aujourdhui) continue;
    const ancien = recaps[j];
    const gele = ancien?.t && jourParis(0, ancien.t - 7200000) > j;
    const g = couts[j] || groupe();
    const b = ancien?.b;
    if (b) for (const [m, v] of Object.entries(b)) additionner(g.moteurs, m, v.s, v.u, v.n, v.nm, 1);
    const historiqueSeul = !couts[j] && ancien?.r && j < aujourdhui;
    const r = gele || historiqueSeul ? ancien.r : arrondir(g.moteurs);
    if (Object.keys(r).length) sortie.jours[j] = r;
    let detail;
    if (options) {
      // Le jour où le TTL commence à mordre peut déjà être tronqué.
      // Un récapitulatif figé AVANT B3 (sans detail) garde son montant ancien : sa couverture ne se recalcule pas (relecture Codex 18/12).
      const couvert = !e.indisponible && depuis && j >= depuis && j > limite && !b && !(historiqueSeul && Object.keys(r).length)
        && !(gele && !ancien?.detail);
      detail = fige(ancien, j)
        ? { ...ancien.detail, couverture: { ...ancien.detail.couverture, depuis } }
        : bilan(r, g, sante[j], depuis, producteur, couvert);
      sortie.details[j] = detail;
    }
    if (e.indisponible || j === aujourdhui || (gele && (!options || ancien.detail))) continue;
    if (!couts[j] && (!detail || detail.couverture.etat === 'non_couverte')) continue;
    if (j >= definitifAvant && !couts[j]) continue;
    const metadata = { r, t: maintenant, ...(b && { b }), ...(detail && { detail }) };
    try { await kv.put(`cj:${app}:${j}`, '', { metadata, expirationTtl: TTL_JOUR }); }
    catch { /* Résultat disponible en mémoire. Nouvel essai à la prochaine lecture. */ }
  }
  return sortie;
}

export async function lireCouts(kv, apps, maintenant = Date.now(), options) {
  const aujourdhui = jourParis(0, maintenant);
  const sortie = { ok: true, version: 1, fuseau: 'Europe/Paris', aujourdhui, tarifs: TARIFS, apps: {} };
  const etats = await Promise.all(apps.map(app => charger(kv, app, options)));
  if (options) {
    try { await rapprocher(kv, etats, options, maintenant); }
    catch {
      // Un journal illisible ne doit ni effacer les jours figés ni figer un faux zéro.
      sortie.sante_indisponible = true;
      for (const e of etats) e.indisponible = true;
    }
  }
  for (const e of etats) sortie.apps[e.app] = await consolider(kv, e, maintenant, aujourdhui, options);
  return sortie;
}
