/**
 * api-gateway-pro — Cloudflare Worker v1.3.0
 * Isolated gateway for paid apps (SubWhisper Pro + NoteFlowing)
 *
 * Zero dependency on api-gateway — completely independent.
 *
 * Bindings (wrangler.toml):
 *   env.PRO_KV — KV namespace for pro keys, usage, API secrets
 *
 * Secrets (wrangler secret put):
 *   ADMIN_TOKEN — Bearer token for admin routes
 *
 * KV keys:
 *   apikey:GEMINI_KEY, apikey:GROQ_KEY, apikey:ASSEMBLYAI_KEY,
 *   apikey:DEEPSEEK_KEY, apikey:AZURE_KEY
 *   cfg:azure:region
 *   pro:<key> → { email, plan, created, usage: { transcriptions, translations } }
 *   v1.33.0 : pv:<key> → secondes d'audio servies à une clé `try` (plafond à vie, 600 s)
 *             try:<email> → l'essai gratuit a déjà été servi à cette adresse (90 j)
 *             cfg:polar_swp_pack_benefit_id → bénéfice Polar du pack 30 jours
 *
 * Routes:
 *   POST /api/trial        → Free trial without card: creates a `try` key for { email } (v1.33.0)
 *   POST /api/verify        → Verify pro key, return plan + usage
 *   POST /api/transcribe    → Proxy to Groq/AssemblyAI (pro key required)
 *   POST /api/translate     → Proxy to Gemini/DeepSeek (pro key required)
 *   POST /api/gemini/*      → Proxy to Gemini API (pro key required)
 *   POST /api/groq          → Proxy to Groq API (pro key required)
 *   POST /api/assemblyai    → Proxy to AssemblyAI API (pro key required)
 *   POST /api/deepseek      → Proxy to DeepSeek API (pro key required)
 *   POST /api/azure         → Proxy to Azure Translator (pro key required)
 *   POST /api/subscribe       → Add email subscriber (stored in KV)
 *   POST /webhook/polar       → Polar webhook (émission/révocation de clés)
 *   POST /api/activate        → Activate by email (returns pro key)
 *   POST /admin/keys/set    → Set API keys in KV
 *   POST /admin/keys/list   → List API keys
 *   POST /admin/pro/create  → Create a pro user key
 *   POST /admin/pro/list    → List pro users
 *   POST /admin/pro/revoke  → Revoke a pro key
 *   POST /admin/cfg/set     → Set an allowed cfg: value (2 names only) (v1.33.0)
 *   GET  /health            → Health check
 */

import { APPS_STT, MAI_CLES, estPanneMai, compterSecondes, appDemandee, lireMoteur, etatMoteur, basculer, noterPanne, alerterPanne, cibleMai }
  from './stt_moteur.js';
import { lireSante, suivre, texteExploitable } from './stt_sante.js';
import { refusTaille, refusCoupe, compterVolume, reprendre, etatGarde } from './stt_garde.js';   // v1.30.0
import { lireHeures, refusHeures, ajouterHeures, etatAffiche, signalerRefus } from './plafond_heures.js';   // v1.31.0
import { lireEssaiSec, refusEssai, ajouterEssai, etatEssai, LIMITE_ESSAI_SEC } from './essai_heures.js';   // v1.33.0 : plafond à vie de l'essai gratuit
import { compterCout, moteurGroq, dureeWav, jourParis, lireCouts } from './stt_cout.js';   // v1.29.0 (P8) : cout des transcriptions

// v1.33.0 (2026-12-18) - Pack 30 jours sans renouvellement + essai gratuit SANS carte (décision de Quang du 18/12/2026).
//   Le produit ne vend plus d'abonnement à essai de 14 jours avec carte. Désormais : un PACK à 30 jours, achat
//   unique chez Polar, et un ESSAI GRATUIT sans carte : 10 minutes d'audio au total, 2 transcriptions,
//   20 traductions, valable 7 jours. Aucune régression pour les clés `pro`, `trial`, `sv_`, `nf_` existantes.
//   A. Plan `try` : plafond À VIE de 600 s d'audio par clé (src/essai_heures.js, compteur `pv:<key>`, TOUJOURS
//      actif), refus 402 `trial_hours_reached` avant tout appel fournisseur, compteur augmenté sur SUCCÈS seulement.
//   B. POST /api/trial { email } : crée la clé `try` (7 j, `lsStatus:'on_trial'`, `source:'trial-free'`, aucun
//      `subscriptionId`). 5 demandes/h par e-mail, 10/h par empreinte réseau (hachée, jamais l'IP). 409 si une clé
//      vive existe déjà pour cet e-mail, 409 si l'essai a déjà été servi (`try:<email>`, 90 j, même après expiration),
//      429 dès 3 clés `try` sous la même empreinte en 30 jours.
//   C. Webhook Polar : `benefit_grant.created` du bénéfice `cfg:polar_swp_pack_benefit_id` = pack 30 jours
//      (`plan:'pro'`, `lsStatus:'pack'`, `subscriptionId:''`, pas de `endsAt`) ; un 2e achat prolonge de 30 j.
//      Absent de KV : l'événement reste ignoré comme tout bénéfice inconnu.
//   D. /config dit POURQUOI une clé existante est refusée (`code:'expired'` / `'revoked'`) ; une clé inconnue reste
//      `Invalid key`. /api/activate adapte son message (essai gratuit fini, pack fini).
//   E. /config : `expires_at`, `trial` (clé `try`), `pack` (clé pack). Additif : `apis`, `plan`, `monthlyUsage`,
//      `limits`, `hours` sont identiques pour `pro` et `trial`.
//   F. /admin/pro/create accepte `plan:'try'` (7 j forcés) et `plan:'pro'` + `lsStatus:'pack'` + `expiresIn` (jours).
//      POST /admin/cfg/set { name, value } : 2 noms autorisés, `polar_swp_pack_benefit_id` et `plafond_mensuel`.
//      /admin/swp/overview : `plafond_mensuel`, `packs`, `tries`.
//   Bancs : test/test_essai_heures.mjs, test/test_pack_try.mjs (rejeu de la même batterie contre 480da2d = v1.31.1,
//   qui DOIT rougir sur les nouveaux cas).
//   Numérotation : la 1.32.0 est livrée à part (compteurs /api/visit et /api/click, non touchés ici).
// Historique de version (1.32.0, livrée à part) : 1.32.0 (18/12/2026) : /api/visit et /api/click (GET) exposent `erreurs` (sections illisibles) au lieu de rendre 0 en silence ; champs existants inchangés (lot L0 du tableau de bord). 1.31.1 (08/11/2026) : endpoint MAI de secours = subwhisper-pro-mai (l'ancienne ressource soustitrage-mai est supprimée). 1.31.0 (01/11/2026) : plafond mensuel en heures (plafond_heures.js, Pro 15 h, essai 2 h), compteur actif, refus eteint tant que cfg:plafond_mensuel n'est pas pose. 1.30.1 (01/11/2026) : stt_garde 1.1.0, pre-alerte Telegram a 80 % du coupe-circuit. 1.30.0 (01/11/2026) : garde-fous stt_garde.js (taille maximale cote serveur, coupe-circuit, reprise par le dashboard).
// v1.34.0 (18/12/2026) - Santé MAI et Groq, garde Pro et reprise par identifiant de coupure.
// v1.35.0 (18/12/2026) - Provenance et couverture des coûts STT par jour de Paris.
const VERSION = '1.37.0'; // Abonné plus jamais refusé après son essai ; compteur de volume sans arrondi.
// v1.37.0 (2026-12-26) - Polar : 1 seule fonction (`appliquerAbonnement`) pour le webhook, l'état en attente et la synchro.
//   A. `trial_end` reste rempli APRÈS l'essai : il était recopié dans `expiresAt`, et l'abonné qui venait de payer était
//      refusé (« expired »). Un abonnement `active` n'a plus d'`expiresAt`. Essai jamais payé (`past_due`) : reste fermé.
//   B. Résiliation annulée par le client : `endsAt` est effacé (il gardait l'ancienne date et aurait été coupé).
//   C. Remboursement : ne ferme que la clé de l'achat remboursé (produit, abonnement), pas un remboursement partiel ; un
//      abonnement remboursé ne se rouvre qu'à la période SUIVANTE, payée ; 1 pack remboursé sur 2 retire ses 30 jours.
//   D. Événement plus ancien que le dernier appliqué (`modified_at`) : ignoré.
//   E. stt_garde / stt_sante : compteur à la milliseconde, plus de fausse « collecte incomplète ».
                            // 1.33.0 (18/12/2026) : pack 30 jours sans renouvellement + essai gratuit sans carte (plan `try`, POST /api/trial, plafond a vie de 600 s d'audio). 1.31.1 (08/11/2026) : endpoint MAI de secours = subwhisper-pro-mai (l'ancienne ressource soustitrage-mai est supprimée). 1.31.0 (01/11/2026) : plafond mensuel en heures (plafond_heures.js, Pro 15 h, essai 2 h), compteur actif, refus eteint tant que cfg:plafond_mensuel n'est pas pose. 1.30.1 (01/11/2026) : stt_garde 1.1.0, pre-alerte Telegram a 80 % du coupe-circuit. 1.30.0 (01/11/2026) : garde-fous stt_garde.js (taille maximale cote serveur, coupe-circuit, reprise par le dashboard).
// 1.29.0 (06/10/2026) : cout des transcriptions par moteur (P8) -- un evenement KV par transcription MAI ou Groq (aucune perte en parallele), GET /admin/stt-cout lu par le dashboard (onglet Moteurs). Module src/stt_cout.js (copie identique de la gateway principale). Aucun changement de reponse pour l'app. 1.28.0 (05/10/2026) : /config liste les NOMS de cles (1 list au lieu de 5 lectures de valeurs). 1.27.0 (05/10/2026) : alerte panne MAI seulement a la 2e panne en < 10 min (l'app reessaie 3 fois depuis v1.4.1 ; un 520 isole alertait pour rien). 1.26.0 (03/10/2026) : MAI-Transcribe-2 pour SubWhisper Pro -- POST /api/mai (quota transcription, decompte sur succes), GET /api/stt-engine?app=swp, GET|POST /admin/stt-engine?app=swp (interrupteur au dashboard, defaut groq), alerte Telegram <= 1/h sur VRAIE panne, AUCUNE bascule auto. Module src/stt_moteur.js (copie de la gateway principale).
// v1.25.3 (2026-10-01) - API Polar : version EPINGLEE (en-tete Polar-Version).
//   Polar versionne son API par trimestre depuis le 01/10/2026 ; sans en-tete, un appel suit la
//   version courante et son contrat change sous nos pieds a chaque release. 2026-10 verifiee le
//   29/09 sur nos 2 endpoints (subscriptions identique, license-keys = 2 champs ajoutes).
//   ⚠️ Une version inconnue rend 404 (mesure 01/10) : toute montee de version se teste en prod.
//   Prochaine revue : release de janvier 2027 (2026-10 supportee ~9 mois).
const POLAR_VERSION = '2026-10';
// v1.25.2 (2026-09-26) - /api/deepseek : modele verrouille cote serveur.
//   Constat : le corps du client partait tel quel vers DeepSeek -> modele au choix (deepseek-v4-pro,
//   ~6x le prix de flash), max_tokens libre, et la route est GRATUITE pour les cles sv_. Meme trou que
//   le passthrough OpenAI ferme en v1.25.0. Non exploite (0-3 sous-requetes/jour mesurees) mais ouvert.
//   Correctif : modele hors liste blanche ramene a deepseek-flash, max_tokens plafonne a 8192,
//   raisonnement force desactive (facture), corps limite a 300 000 car. (413 au-dela). Revue Groq + Codex Terra.
// v1.25.1 (2026-09-26) - Webhook Polar : un echec n'est plus definitif.
//   Constat : jeton `cfg:polar_api_key` cree le 20/08 avec 30 jours de validite, expire le 19/09.
//   Le 26/09 un vrai abonne (essai) n'a recu ni cle ni e-mail : `benefit_grant.created` -> 502, et
//   le re-essai de Polar 7 s plus tard -> « event already processed » (marque posee AVANT traitement).
//   Correctif : marque anti-rejeu posee seulement si la reponse est < 500. Jeton remplace (sans expiration).
// v1.25.0 (2026-09-21) - Cles sv_ : OpenAI limite a la VOIX, et la voix verrouillee.
//   Constat : tout X-Api-Path autre que /v1/audio/speech partait en passthrough vers OpenAI,
//   non decompte, non journalise, modele au choix du client (gpt-5.6-sol compris). Une cle sv_
//   vendue = acces gratuit a l'API OpenAI de Quang. Or l'app n'appelle JAMAIS ce chemin : en mode
//   Pro, callLLM force /api/deepseek (storyvoice/index.html). Donc : 403 sur toute autre route,
//   modele TTS sur liste blanche, input obligatoirement texte non vide (sinon 0 credit debite),
//   `instructions` plafonne (facture par OpenAI, jamais debite au client).
// v1.24.0 (2026-09-15) - Le quota ne compte que ce qui a REUSSI chez le fournisseur.
//   Constat : `incrementUsage` etait appele AVANT le proxy. Toute requete etait decomptee, y
//   compris un 429/5xx du fournisseur, un refus ou une coupure reseau. Le 14/09 (DeepSeek
//   sature), chaque nouvel essai du client consommait son quota mensuel pour une panne qui
//   n'etait pas la sienne - et le plan pro ne compte que 50 transcriptions (1 par TRANCHE audio).
//   Desormais : decompte si et seulement si le fournisseur repond 2xx (`relayerEtCompter`), la
//   tache etant confiee a waitUntil AVANT l'attente (sinon un client qui coupe echappe au decompte).
//   ⚠️ NON traite, ANTERIEUR a cette version : `incrementUsage` est un lire-modifier-ecrire KV non
//   atomique - deux succes simultanes sur la meme cle peuvent n'en compter qu'un. Le corriger
//   demande un compteur atomique (Durable Object), pas un correctif ici.
//   Une reponse 200 au contenu VIDE reste comptee : le fournisseur l'a facturee, et la reperer
//   imposerait de relire le flux ici (risque sur le chemin de toutes les requetes payantes).
//   AssemblyAI : seule la CREATION d'une transcription (POST /v2/transcript) compte - l'envoi du
//   fichier et chaque consultation d'avancement (GET) comptaient chacun comme une transcription.
//   Le compteur affiche par l'app (`bumpUsage`) ne bougeait deja qu'en cas de succes : les deux
//   disent maintenant la meme chose. Banc : test/test_quota_reussite.mjs (+ mutation v1.23.0).
// v1.23.0 (2026-08-30) - Exactitude du statut d'abonnement + comptes multiples (ADDITIF).
//   Constat du 30/08 : le dashboard annoncait « MRR REEL 9 EUR / 1 payant actif » pour une cle
//   dont AUCUN evenement `subscription.*` n'etait jamais arrive. Cause tracee dans ce fichier :
//   Polar emet `subscription.*` AVANT `benefit_grant.created`, et le handler jetait l'evenement
//   (`no key for this email`) ; la cle naissait ensuite avec un `lsStatus` SUPPOSE « active ».
//   Un chiffre suppose etait donc presente comme un fait. Trois reparations :
//     (a) un `subscription.*` sans cle est MIS EN ATTENTE (`pendingsub:swp:<email>`, TTL 30j)
//         et applique a la creation de la cle, au lieu d'etre perdu ;
//     (b) le defaut optimiste subsiste (le dashboard compte les payants sur `lsStatus ===
//         'active'` STRICT - l'enlever ferait disparaitre de vrais payants) mais il est
//         desormais ESTAMPILLE `lsStatusAssumed: true`, donc affichable comme non confirme ;
//     (c) POST /admin/swp/sync-polar-status interroge Polar et repare l'historique.
//   S'y ajoute la detection (JAMAIS le blocage) des comptes multiples : email normalise
//   (alias +tag, points, googlemail) et empreinte reseau HACHEE du premier appel.
// v1.15.0 (2026-08-03) — Source des visites (ADDITIF) : POST /api/visit accepte `src` et
//   incremente `stats:visits:<page>:src:<src>:total` ; GET renvoie `by_src` (via KV.list, meme
//   procede que `by_btn_all`). Ne s'ecrit QUE si `src` est fourni : dk/swp/nf/sv/ncf/tuc ne
//   l'envoient pas et gardent un comportement identique. `src` est sanitise cote worker aussi
//   ([a-z0-9.-], 24 car. max) — un parametre d'URL est saisissable par n'importe qui et ne doit
//   jamais creer de cle KV arbitraire. Motif : jusqu'ici les visites du hub se7 etaient un bloc
//   indistinct, le lien epingle TikTok (debloque le 03/08 a 1000 abonnes) n'aurait pas ete mesurable.
// v1.14.0 (2026-07-15) — Funnel analytics (ADDITIF, lecture seule) : GET /api/click renvoie désormais
//   `by_btn_all` = ventilation COMPLÈTE par bouton (via KV.list), en plus des 5 clés fixes conservées.
//   Permet au dashboard de lire le funnel du hub se7 (f:demo/f:chat/f:cta/f:waitlist + out:*). Zéro
//   changement de comportement pour les compteurs existants (dk/swp) ni pour aucune route SWP/NF/SV.
// v1.12.0 (2026-06-17) — StoryVoice monitoring (ADDITIF, lecture seule): endpoint /admin/sv/overview
//   (clés sv_ vendues, crédits restants/consommés, heures écoutées, revenu estimé, conversion démo→achat)
//   + 'sv' ajouté à l'agrégat /api/visit?page=all. Aucune logique SWP/NF/DK touchée.
// v1.10.0 (2026-06-17) — StoryVoice monetization: LS variant 1803132 (Pack Lecteur, 1M credits)
//   → webhook order_created credits the buyer's sv_ key by email (created if new). Fully isolated
//   from SWP/NF subscription flow. generateProKey supports 'sv_' prefix.
// v1.9.0 (2026-06-17) — Security hardening (additive, no behavior change for valid requests):
//   • safeApiPath(): X-Api-Path now validated on Gemini + AssemblyAI + OpenAI-SV proxies
//     → blocks upstream API-key exfiltration via "@host"/".host"/"//host" path tricks.
//   • timingSafeEqual(): constant-time compare for LS webhook signature + admin token.
//   KNOWN / DEFERRED (documented, intentionally not changed here):
//   • /api/activate returns the key by email (rate-limited 5/h) = SWP frictionless-onboarding
//     design tradeoff. For StoryVoice onboarding, prefer email-delivered key only.
//   • debitCredits() is a KV read-modify-write (non-atomic) → tiny TOCTOU overspend window,
//     bounded by prepaid balance + 10/min rate limit. Acceptable for now.
//   • CORS '*' kept (many legit origins: SWP/NoteFlowing/DictoKey/Factory).

// ── Plan limits (per calendar month) ────────────────────────────────────────
const PLAN_LIMITS = {
  pro:   { transcriptions: 50, translations: 500 },
  trial: { transcriptions: 10, translations: 100 },
  try:   { transcriptions: 2, translations: 20 },   // v1.33.0 : essai gratuit sans carte, 7 jours (plafond d'audio à vie : essai_heures.js)
};
const RATE_LIMIT_PER_MIN = 10;
// v1.33.0 : seuls interrupteurs que POST /admin/cfg/set a le droit d'écrire (`cfg:` porte aussi les jetons Polar).
const CFG_AUTORISES = new Set(['polar_swp_pack_benefit_id', 'plafond_mensuel']);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Pro-Key, X-Api-Path, X-Azure-Region',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function err(msg, status = 400) {
  return json({ error: msg }, status);
}

// ── Bot/crawler filter for public visit/click counters ──────────────────────
// New domains get hammered by CT-log crawlers, scanners and social-preview bots
// that execute JS → they inflate the visit/click counters and make the funnel
// dashboard lie. Skip the increment for obvious non-human traffic so counters
// reflect real visitors. Conservative denylist (known bot tokens only).
// CRITICAL: must NOT match the TikTok in-app webview (BytedanceWebview /
// musical_ly / trill) — those are our real target users. Verified: none of the
// tokens below appear in the TikTok webview UA.
const BOT_UA_RE = /bot\b|crawl|spider|slurp|scrape|headless|phantom|puppeteer|playwright|selenium|python|curl|wget|libwww|httpclient|okhttp|go-http|java\/|axios|node-fetch|bytespider|gptbot|claudebot|ccbot|amazonbot|applebot|googlebot|bingbot|baiduspider|semrush|ahrefs|mj12|dotbot|petalbot|dataforseo|facebookexternalhit|telegrambot|whatsapp|discordbot|slackbot|embedly|skypeuripreview|censys|masscan|zgrab|expanse/i;
function isBotUA(ua) {
  if (!ua) return true;            // empty UA = scanner/bot
  return BOT_UA_RE.test(ua);
}

// ─────────────────────────────────────────────────────────────────────────────
// v1.23.0 - Comptes multiples : DETECTER, jamais bloquer
// ─────────────────────────────────────────────────────────────────────────────

// Deux adresses ecrites differemment peuvent viser la MEME boite : `a+x@gmail.com`,
// `a.b@googlemail.com` et `ab@gmail.com` sont un seul destinataire chez Google.
// Sert UNIQUEMENT au monitoring. Refuser un acces la-dessus couterait un client
// payant sur un faux positif - ce qu'aucune economie de quota ne justifie.
function normalizeEmail(raw) {
  const e = String(raw || '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Empreinte du PREMIER appel d'une cle. On stocke un hache tronque, jamais l'IP :
// il ne sert qu'a rapprocher deux cles l'une de l'autre. Ecrit dans une cle KV
// SEPAREE (`fp:`) et non dans `pro:<key>`, qui subit deja un read-modify-write a
// chaque appel dans `incrementUsage` - deux ecritures concurrentes s'y perdraient.
async function recordFingerprint(proKey, request, env) {
  try {
    if (await env.PRO_KV.get(`fp:${proKey}`)) return;
    const ip = request.headers.get('CF-Connecting-IP') || '';
    if (!ip) return;
    const ipHash = (await sha256Hex(`swp:${ip}`)).slice(0, 16);
    await env.PRO_KV.put(`fp:${proKey}`, JSON.stringify({ ipHash, at: new Date().toISOString() }));
  } catch (e) {
    console.log(`[fp] ${e}`); // le monitoring ne doit jamais casser un appel client
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Pro key validation
// ─────────────────────────────────────────────────────────────────────────────

async function validateProKey(proKey, env) {
  if (!proKey) return null;
  const data = await env.PRO_KV.get(`pro:${proKey}`, 'json');
  if (!data) return null;
  if (data.revoked) return null;
  // Check expiration
  if (data.expiresAt && new Date(data.expiresAt) < new Date()) return null;
  // v1.18.0 — garde-fou par DATE, indépendant des webhooks. `endsAt` porte la fin
  // d'accès d'un abonnement résilié : si le webhook de révocation se perd (panne,
  // signature refusée, worker indisponible), l'accès s'arrête quand même à la date.
  // Un abonnement sain n'a pas d'`endsAt` — seule une résiliation en pose un.
  if (data.endsAt && new Date(data.endsAt) < new Date()) return null;
  return data;
}

// v1.33.0 - Pourquoi une clé EXISTANTE est refusée. `validateProKey` garde son comportement (null = tout refus,
// c'est le contrat de toutes les routes d'API) ; seul `/config` et `/api/trial` ont besoin de la RAISON, pour
// dire à l'utilisateur si sa clé a expiré ou a été annulée au lieu d'un « Invalid key » mensonger.
//   unknown : aucune clé à ce nom  ·  revoked : `revoked` ou abonnement terminé (`endsAt` passé)  ·  expired : `expiresAt` passé
async function statutCle(proKey, env) {
  const data = await env.PRO_KV.get(`pro:${proKey}`, 'json');
  if (!data) return { statut: 'unknown', data: null };
  if (data.revoked) return { statut: 'revoked', data };
  if (data.expiresAt && new Date(data.expiresAt) < new Date()) return { statut: 'expired', data };
  if (data.endsAt && new Date(data.endsAt) < new Date()) return { statut: 'revoked', data };
  return { statut: 'ok', data };
}

// Get current month key (e.g. "2026-03")
function monthKey() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Check if usage limit is reached for this month
function checkUsageLimit(data, type) {
  const plan = data.plan || 'pro';
  const limits = PLAN_LIMITS[plan] || PLAN_LIMITS.pro;
  const mk = monthKey();
  const monthly = (data.monthlyUsage && data.monthlyUsage[mk]) || { transcriptions: 0, translations: 0 };
  // v1.33.0 - le quota d'un essai gratuit est un total, pas un quota mensuel : le message le dit.
  if (plan === 'try') {
    if (type === 'transcription' && monthly.transcriptions >= limits.transcriptions) {
      return { blocked: true, reason: `Free trial limit reached (${limits.transcriptions} transcriptions). Buy a 30-day pack to continue.`, usage: monthly, limits };
    }
    if (type === 'translation' && monthly.translations >= limits.translations) {
      return { blocked: true, reason: `Free trial limit reached (${limits.translations} translations). Buy a 30-day pack to continue.`, usage: monthly, limits };
    }
    return { blocked: false, usage: monthly, limits };
  }
  if (type === 'transcription' && monthly.transcriptions >= limits.transcriptions) {
    return { blocked: true, reason: `Monthly transcription limit reached (${limits.transcriptions})`, usage: monthly, limits };
  }
  if (type === 'translation' && monthly.translations >= limits.translations) {
    return { blocked: true, reason: `Monthly translation limit reached (${limits.translations})`, usage: monthly, limits };
  }
  return { blocked: false, usage: monthly, limits };
}

async function incrementUsage(proKey, type, env, ctx) {
  const data = await env.PRO_KV.get(`pro:${proKey}`, 'json');
  if (!data) return;
  // Legacy total usage
  if (!data.usage) data.usage = { transcriptions: 0, translations: 0 };
  if (type === 'transcription') data.usage.transcriptions++;
  if (type === 'translation') data.usage.translations++;
  // Monthly usage tracking
  const mk = monthKey();
  if (!data.monthlyUsage) data.monthlyUsage = {};
  if (!data.monthlyUsage[mk]) data.monthlyUsage[mk] = { transcriptions: 0, translations: 0 };
  if (type === 'transcription') data.monthlyUsage[mk].transcriptions++;
  if (type === 'translation') data.monthlyUsage[mk].translations++;
  // Clean old months (keep last 3)
  const months = Object.keys(data.monthlyUsage).sort();
  while (months.length > 3) { delete data.monthlyUsage[months.shift()]; }
  data.lastUsed = new Date().toISOString();
  ctx.waitUntil(env.PRO_KV.put(`pro:${proKey}`, JSON.stringify(data)));
}

// v1.24.0 - Decompte seulement si le fournisseur a REUSSI (2xx). Un echec (429, 5xx, refus,
// cle absente, exception reseau) ne consomme plus le quota du client.
// ⚠️ La tache de decompte est confiee a `waitUntil` AVANT d'attendre le fournisseur (revue
// Codex Terra, 15/09) : une 1re version attendait la reponse PUIS enregistrait le decompte.
// Un client qui coupe la connexion pendant l'attente fait annuler le Worker : le fournisseur
// traitait (et nous facturait) la requete, et rien n'etait compte. `waitUntil` garde la tache
// vivante apres la deconnexion (30 s max, cf doc Cloudflare « Context »).
function relayerEtCompter(promesseReponse, proKey, type, env, ctx) {
  ctx.waitUntil(promesseReponse.then(
    (rep) => (rep && rep.ok ? incrementUsage(proKey, type, env, ctx) : null),
    () => null,             // l'exception remonte par la promesse rendue, pas par le decompte
  ));
  return promesseReponse;
}

// Simple rate limiter (per key, per minute) using KV
async function checkRateLimit(proKey, env) {
  const now = Math.floor(Date.now() / 60000); // minute bucket
  const rlKey = `rl:${proKey}:${now}`;
  const count = parseInt(await env.PRO_KV.get(rlKey) || '0');
  if (count >= RATE_LIMIT_PER_MIN) return false;
  await env.PRO_KV.put(rlKey, String(count + 1), { expirationTtl: 120 });
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// API key helpers
// ─────────────────────────────────────────────────────────────────────────────

async function getApiKey(name, env) {
  // Try KV first, fallback to wrangler secrets
  const fromKV = await env.PRO_KV.get(`apikey:${name}`);
  if (fromKV) return fromKV;
  return env[name] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Security helpers
// ─────────────────────────────────────────────────────────────────────────────

// Only allow path-style X-Api-Path values (must start with a single "/", no "..",
// no backslash, no protocol-relative "//"). Blocks "@evil.com/...", ".evil.com",
// "//evil.com" tricks that would otherwise send the upstream API key to an
// attacker-controlled host. Falls back to the safe default for anything suspicious.
function safeApiPath(raw, fallback) {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return fallback;
  if (raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  if (raw.includes('..') || raw.includes('\\')) return fallback;
  return raw;
}

// Constant-time string comparison (avoids timing side-channels on secrets).
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Proxy helpers
// ─────────────────────────────────────────────────────────────────────────────

async function proxyGemini(request, env, apiPath) {
  const key = await getApiKey('GEMINI_KEY', env);
  if (!key) return err('Gemini API key not configured', 503);
  // v1.24.1 - repli sur un modele VIVANT. L'ancien (gemini-2.0-flash) a ete retire par Google :
  // il servait de repli a TOUTES les traductions de l'app (cf route /api/gemini ci-dessous), et
  // sa disparition a casse le produit en silence -- panne constatee le 18/09/2026.
  const path = safeApiPath(apiPath || request.headers.get('X-Api-Path'), '/v1beta/models/gemini-3.6-flash:generateContent');
  const url = `https://generativelanguage.googleapis.com${path}?key=${key}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: request.body,
  });
  return new Response(resp.body, {
    status: resp.status,
    headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
  });
}

// v1.26.0 — MAI-Transcribe-2 (Azure). Corps multipart relaye TEL QUEL (`audio` + `definition` : c'est l'app qui demande
// les timestamps par mot). Seule une VRAIE panne (5xx/401/403/429/reseau) compte et alerte -- un 400 = la requete
// (fichier illisible), pas MAI. AUCUNE bascule automatique : l'app recoit l'erreur (decision Quang 03/10, comme DictoKey).
const MAI_CHAT_ID = '5867229613';   // meme destinataire que les alertes de la gateway principale (COSTWATCH_CHAT_ID)
async function telegramPanne(env, texte) {
  const token = await getApiKey('TELEGRAM_BOT_TOKEN', env);
  if (!token) return { sent: false, reason: 'TELEGRAM_BOT_TOKEN absent' };
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: MAI_CHAT_ID, text: texte, disable_web_page_preview: true }),
    });
    return { sent: r.ok, status: r.status };
  } catch (e) { return { sent: false, reason: String(e).slice(0, 120) }; }
}

// v1.30.0 : ces deux routes relaient le corps sans le lire : la taille se juge sur l'en-tete, obligatoire.
async function gardeAudio(request, env, trace) {
  const cl = request.headers.get('Content-Length');
  if (!(Number(cl) > 0)) {
    trace.refus = 'taille';
    return err('Content-Length requis', 411);
  }
  const r = refusTaille(cl) || await refusCoupe(env.PRO_KV, trace);
  if (r) trace.refus = r.statut === 413 ? 'taille' : 'coupe_circuit';
  return r ? json(r.corps, r.statut) : null;
}

function daterCout(trace) {
  try {
    trace.instant = Date.now();
    trace.jour = jourParis(0, trace.instant);
  } catch {}
}

async function coutStt(kv, app, trace, j, moteur, sec, { wav, inconnu } = {}) {
  try {
    if (trace.initial !== 200) return;
    const duree = sec > 0 ? (wav ? 'wav' : 'mesuree') : 'absente';
    await compterCout(kv, app, moteur, sec, undefined, trace.instant, {
      producteur: 'swp', jour: trace.jour, duree,
      source_prix: sec > 0 ? 'bareme' : 'aucun',
      sans_texte: !texteExploitable(trace.moteur, j), modele_inconnu: !!inconnu,
    });
  } catch {}
}

async function proxyMai(request, env, ctx, proKey, plan, trace) {
  const garde = await gardeAudio(request, env, trace);
  if (garde) return garde;
  let cle = null;
  for (const nom of MAI_CLES) { cle = await getApiKey(nom, env); if (cle) break; }
  if (!cle) {
    trace.refus = 'configuration';
    return err('AZURE_SPEECH_KEY not configured', 503);
  }
  const app = 'swp';
  const panne = async (status, message) => {
    // v1.27.0 : une panne isolee (l'app reessaie depuis v1.4.1) n'alerte plus, la 2e en < 10 min oui
    if (!(await noterPanne(env.PRO_KV, app, status, message))) return;
    await alerterPanne(env.PRO_KV, app, `HTTP ${status} ${message}`, (t) => telegramPanne(env, t));
  };
  let resp;
  try {
    const entetes = { 'Ocp-Apim-Subscription-Key': cle };
    const ct = request.headers.get('Content-Type');
    if (ct) entetes['Content-Type'] = ct;   // jamais un en-tete vide (revue Groq 03/10)
    const cible = await cibleMai(env.PRO_KV);
    trace.moteur = 'mai2';
    trace.reseau = true;
    resp = await fetch(cible, { method: 'POST', headers: entetes, body: request.body });
  } catch (e) {
    ctx.waitUntil(panne(0, String(e && e.message || e)));
    return err('stt_indisponible: MAI injoignable', 502);
  }
  trace.reseau = false;
  trace.initial = resp.status;
  if (estPanneMai(resp.status)) {
    const copie = resp.clone();
    ctx.waitUntil(copie.text().catch(() => '').then((t) => panne(resp.status, t.slice(0, 200))));
  } else if (resp.ok) {
    // v1.29.0 (P8) : + cout par moteur (evenement unique par transcription, voir stt_cout.js)
    const copie = resp.clone();
    daterCout(trace);
    trace.lecture = copie.json();
    try {
      ctx.waitUntil(trace.lecture.then((j) => Promise.all([
        compterSecondes(env.PRO_KV, app, j && j.durationMilliseconds),
        coutStt(env.PRO_KV, app, trace, j, 'mai2', Number(j?.durationMilliseconds) / 1000),
        compterVolume(env.PRO_KV, (Number(j && j.durationMilliseconds) || 0) / 1000, (t) => telegramPanne(env, t)),
        ajouterHeures(env.PRO_KV, proKey, (Number(j && j.durationMilliseconds) || 0) / 1000),   // v1.31.0
        ajouterEssai(env.PRO_KV, proKey, (Number(j && j.durationMilliseconds) || 0) / 1000, plan),   // v1.33.0 : plafond à vie de l'essai gratuit (sans effet pour les autres plans)
      ]), () => coutStt(env.PRO_KV, app, trace, null, 'mai2', 0)).catch(() => {}));
    } catch {}
  }
  return new Response(resp.body, {
    status: resp.status,
    headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
  });
}

async function proxyGroq(request, env, ctx, proKey, plan, trace) {
  const garde = await gardeAudio(request, env, trace);
  if (garde) return garde;
  const key = await getApiKey('GROQ_KEY', env);
  if (!key) {
    trace.refus = 'configuration';
    return err('Groq API key not configured', 503);
  }
  const ct = request.headers.get('Content-Type') || '';
  const headers = { 'Authorization': `Bearer ${key}` };
  if (ct) headers['Content-Type'] = ct;
  const copieReq = request.clone();   // v1.29.0 (P8) : modele + fichier relus APRES la reponse, hors chemin critique
  trace.moteur = 'groq';
  trace.reseau = true;
  const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers,
    body: request.body,
  });
  trace.reseau = false;
  trace.initial = resp.status;
  if (resp.ok && ctx) {
    daterCout(trace);
    trace.lecture = resp.clone().json();
    try { ctx.waitUntil(compterGroq(env, copieReq, trace, proKey, plan).catch(() => {})); } catch {}
  }
  else if (copieReq.body) copieReq.body.cancel().catch(() => {});   // copie inutile : liberee tout de suite
  return new Response(resp.body, {
    status: resp.status,
    headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
  });
}

// v1.29.0 (P8) - duree lue dans la reponse (verbose_json, ce que demande l'app), sinon dans l'en-tete du WAV
async function compterGroq(env, copieReq, trace, proKey, plan) {
  let j = null, modele = '', fichier = null;
  try { j = await trace.lecture; } catch { /* format texte */ }
  try { const fd = await copieReq.formData(); modele = String(fd.get('model') || ''); fichier = fd.get('file'); } catch { /* illisible */ }
  let sec = Number(j && j.duration) || 0;
  const mesure = sec > 0;
  if (!sec && fichier && typeof fichier.arrayBuffer === 'function') sec = dureeWav(await fichier.arrayBuffer());
  // v1.33.0 - le compteur de l'essai gratuit passe EN PREMIER et ne jette jamais (essai_heures.js) : un échec d'un
  // compteur de coût ou de volume (plus bas) ne doit pas laisser une durée d'essai sans comptage.
  await ajouterEssai(env.PRO_KV, proKey, sec, plan);
  await coutStt(env.PRO_KV, 'swp', trace, j, moteurGroq(modele), sec, { wav: !mesure, inconnu: !modele });
  await compterVolume(env.PRO_KV, sec, (t) => telegramPanne(env, t));
  await ajouterHeures(env.PRO_KV, proKey, sec);   // v1.31.0
}

async function proxyAssemblyAI(request, env) {
  const key = await getApiKey('ASSEMBLYAI_KEY', env);
  if (!key) return err('AssemblyAI API key not configured', 503);
  const apiPath = safeApiPath(request.headers.get('X-Api-Path'), '/v2/transcript');
  const url = `https://api.assemblyai.com${apiPath}`;
  const resp = await fetch(url, {
    method: request.method,
    headers: {
      'Authorization': key,
      'Content-Type': request.headers.get('Content-Type') || 'application/json',
    },
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
  });
  return new Response(resp.body, {
    status: resp.status,
    headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
  });
}

// v1.25.2 - Seuls modeles DeepSeek qu'une cle client peut faire facturer (ce que les apps envoient :
// subwhisper-pro/app.html `deepseek-flash`, storyvoice `deepseek-v4-flash`). Tout autre modele est
// ramene a `deepseek-flash` ; `max_tokens` plafonne (SubWhisper Pro envoie 8192).
const DS_MODELES = new Set(['deepseek-flash', 'deepseek-v4-flash']);
const DS_MAX_TOKENS = 8192;
// Entree bornee : StoryVoice envoie <= 60 000 car. (MAX_CHARS), SubWhisper Pro des lots de 75-200 lignes.
const DS_MAX_CORPS = 300000;

async function proxyDeepSeek(request, env) {
  const key = await getApiKey('DEEPSEEK_KEY', env);
  if (!key) return err('DeepSeek API key not configured', 503);
  const brut = await request.text();
  if (brut.length > DS_MAX_CORPS) return err('request too large', 413);
  let body;
  try { body = JSON.parse(brut); } catch { return err('invalid JSON body', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('invalid JSON body', 400);
  if (!DS_MODELES.has(body.model)) body.model = 'deepseek-flash';
  // Le raisonnement est facture et pris sur max_tokens ; les deux apps l'envoient deja desactive.
  body.thinking = { type: 'disabled' };
  delete body.reasoning_effort;
  const mt = Number(body.max_tokens);
  body.max_tokens = Number.isFinite(mt) && mt > 0 ? Math.min(mt, DS_MAX_TOKENS) : DS_MAX_TOKENS;
  const resp = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return new Response(resp.body, {
    status: resp.status,
    headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
  });
}

async function proxyAzure(request, env, url) {
  const key = await getApiKey('AZURE_KEY', env);
  if (!key) return err('Azure API key not configured', 503);
  const region = request.headers.get('X-Azure-Region') || await env.PRO_KV.get('cfg:azure:region') || 'francecentral';
  const headers = {
    'Ocp-Apim-Subscription-Key': key,
    'Ocp-Apim-Subscription-Region': region,
    'Content-Type': 'application/json',
  };
  const resp = await fetch(url.href.replace(url.origin, 'https://api.cognitive.microsofttranslator.com'), {
    method: 'POST',
    headers,
    body: request.body,
  });
  return new Response(resp.body, {
    status: resp.status,
    headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// StoryVoice — prepaid-credits path (sv_ keys). FULLY ISOLATED from SubWhisper:
// never calls checkUsageLimit / PLAN_LIMITS / incrementUsage. Additive (v1.8.0).
//   Brain (summaries/Q&A) via /api/deepseek = FREE (reuses proxyDeepSeek).
//   Voice via /api/openai + X-Api-Path:/v1/audio/speech = METERED (1 credit = 1 char).
//   Premium voice via /api/gcptts (Gemini Cloud TTS, OAuth SA) = METERED ×2 (2 credits/char).
//   plan 'unlimited' (owner/family) = never metered, just a high anti-disaster guard.
// ─────────────────────────────────────────────────────────────────────────────

// ── OAuth compte de service pour Gemini-TTS (Cloud TTS, texttospeech.googleapis.com). ──
// Clé SA (JSON) en KV PRO_KV `key:GCPTTS_SA_JSON` → JWT RS256 signé → token OAuth (caché ~55 min).
// Copié du gateway normal (v1.45) pour exposer la voix Gemini premium aux clés sv_ (v1.13.0).
let _gcpSaToken = { token: null, exp: 0 };
function _b64urlBytes(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function _b64urlStr(str) { return _b64urlBytes(new TextEncoder().encode(str)); }
async function _importPkcs8(pem) {
  const b64 = pem.replace(/-----BEGIN PRIVATE KEY-----/, '').replace(/-----END PRIVATE KEY-----/, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}
async function getGcpSaToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (_gcpSaToken.token && _gcpSaToken.exp > now + 60) return _gcpSaToken.token;
  const raw = await env.PRO_KV.get('key:GCPTTS_SA_JSON');
  if (!raw) throw new Error('GCPTTS_SA_JSON not configured');
  const sa = JSON.parse(raw);
  const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const signingInput = _b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' +
    _b64urlStr(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud, iat: now, exp: now + 3600 }));
  const key = await _importPkcs8(sa.private_key);
  const sig = await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, key, new TextEncoder().encode(signingInput));
  const jwt = signingInput + '.' + _b64urlBytes(new Uint8Array(sig));
  const resp = await fetch(aud, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}` });
  const j = await resp.json().catch(() => ({}));
  if (!resp.ok || !j.access_token) throw new Error('SA token failed ' + resp.status);
  _gcpSaToken = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return j.access_token;
}

async function debitCredits(proKey, chars, env) {
  const data = await env.PRO_KV.get(`pro:${proKey}`, 'json');
  if (!data) return;
  data.credits = Math.max(0, Number(data.credits || 0) - chars);
  data.ttsCharsUsed = Number(data.ttsCharsUsed || 0) + chars;
  data.lastUsed = new Date().toISOString();
  await env.PRO_KV.put(`pro:${proKey}`, JSON.stringify(data));
}

// v1.25.0 - Seuls modeles TTS qu'une cle sv_ peut faire facturer. L'app envoie gpt-4o-mini-tts ;
// tts-1 = meme prix au caractere, garde pour les versions de l'app encore en cache. tts-1-hd (2x) exclu.
const SV_TTS_MODELES = new Set(['gpt-4o-mini-tts', 'tts-1']);
// L'app envoie « Lis en <langue> avec <ton>. » (~60 car. max). Facture par OpenAI mais JAMAIS
// debite au client (le debiter changerait le prix des clients legitimes) : le plafond borne ce
// residu. Revue Codex 21/09 : a 500 car., ~1 $/jour/cle au debit max de 10 req/min.
const SV_TTS_INSTRUCTIONS_MAX = 200;

async function handleStoryVoice(request, env, ctx, path, proKey, proData) {
  // Anti-abuse rate limit (shared helper — safe, just a per-key KV counter)
  if (!await checkRateLimit(proKey, env)) {
    return err('Rate limit exceeded. Max 10 requests/minute.', 429);
  }
  const unlimited = proData.plan === 'unlimited';

  // Brain (free): summaries / Q&A / language detection via DeepSeek
  if (path === '/api/deepseek') {
    return proxyDeepSeek(request, env);
  }

  // OpenAI: TTS uniquement (metered prepaid credits). v1.25.0 : plus aucun passthrough.
  if (path === '/api/openai') {
    const apiPath = request.headers.get('X-Api-Path') || '/v1/chat/completions';
    if (apiPath === '/v1/audio/speech') {
      let body;
      try { body = await request.json(); } catch { return err('invalid JSON body', 400); }
      if (!body || typeof body.input !== 'string' || !body.input) return err('input must be a non-empty string', 400);
      if (!SV_TTS_MODELES.has(body.model)) return err('model not allowed', 400);
      if (body.instructions !== undefined &&
          (typeof body.instructions !== 'string' || body.instructions.length > SV_TTS_INSTRUCTIONS_MAX)) {
        return err('instructions too long', 400);
      }
      const chars = body.input.length;
      const credits = Number(proData.credits || 0);
      if (!unlimited && chars > credits) {
        return json({ error: 'insufficient_credits', credits, needed: chars }, 402);
      }
      const key = await getApiKey('OPENAI_KEY', env);
      if (!key) return err('OpenAI API key not configured', 503);
      const resp = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      // Debit only on success, by the chars actually sent (fire-and-forget)
      if (resp.ok && !unlimited && chars > 0) {
        ctx.waitUntil(debitCredits(proKey, chars, env));
      }
      return new Response(resp.body, {
        status: resp.status,
        headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'audio/mpeg' },
      });
    }
    return err('OpenAI route not allowed for this key', 403);
  }

  // Gemini premium voice (Cloud TTS, OAuth SA) — METERED ×2 (Gemini ≈ 2× le coût OpenAI). Pas de cap journalier.
  if (path.startsWith('/api/gcptts')) {
    let body;
    try { body = await request.json(); } catch { return err('invalid JSON body', 400); }
    const text = (body && body.input && typeof body.input.text === 'string') ? body.input.text : '';
    const units = text.length * 2; // 2 crédits / caractère pour la voix premium Gemini
    const credits = Number(proData.credits || 0);
    if (!unlimited && units > credits) {
      return json({ error: 'insufficient_credits', credits, needed: units }, 402);
    }
    let token;
    try { token = await getGcpSaToken(env); } catch (e) { return err('GCP SA auth failed: ' + e.message, 503); }
    let subPath = path.slice('/api/gcptts'.length) || '/v1/text:synthesize';
    if (!subPath.startsWith('/')) subPath = '/' + subPath;
    subPath = safeApiPath(subPath, '/v1/text:synthesize');
    const resp = await fetch('https://texttospeech.googleapis.com' + subPath, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (resp.ok && !unlimited && units > 0) {
      ctx.waitUntil(debitCredits(proKey, units, env));
    }
    return new Response(resp.body, {
      status: resp.status,
      headers: { ...CORS_HEADERS, 'Content-Type': resp.headers.get('Content-Type') || 'application/json' },
    });
  }

  return err('Route not available for StoryVoice', 404);
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin helpers
// ─────────────────────────────────────────────────────────────────────────────

function checkAdmin(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.replace('Bearer ', '');
  if (!token || !env.ADMIN_TOKEN || !timingSafeEqual(token, env.ADMIN_TOKEN)) return false;
  return true;
}

function generateProKey(app = 'swp') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const prefix = app === 'nf' ? 'nf_' : (app === 'sv' ? 'sv_' : 'swp_');
  let key = prefix;
  for (let i = 0; i < 24; i++) key += chars[Math.floor(Math.random() * chars.length)];
  return key;
}

// ─────────────────────────────────────────────────────────────────────────────
// Newsletter subscriber (stocké en KV)
// ─────────────────────────────────────────────────────────────────────────────

async function handleSubscribe(request, env) {
  const body = await request.json().catch(() => null);
  if (!body || !body.email) return err('email required', 400);

  const email = body.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Invalid email', 400);

  // Rate limit: 10 subscribes per IP per hour
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rlKey = `rl:subscribe:${ip}`;
  const rlCount = parseInt(await env.PRO_KV.get(rlKey)) || 0;
  if (rlCount >= 10) return err('Too many attempts, try again later', 429);
  await env.PRO_KV.put(rlKey, String(rlCount + 1), { expirationTtl: 3600 });

  // Deduplicate
  const subKey = `subscriber:${email}`;
  const existing = await env.PRO_KV.get(subKey);
  if (existing) return json({ ok: true, message: 'Already subscribed' });

  // Stocké en KV — import manuel vers l'outil d'emailing
  const data = { email, name: body.name || '', source: body.source || 'nocode-flow', date: new Date().toISOString() };
  await env.PRO_KV.put(subKey, JSON.stringify(data));

  // Update subscriber count
  const countRaw = await env.PRO_KV.get('subscribers:count');
  await env.PRO_KV.put('subscribers:count', String((parseInt(countRaw) || 0) + 1));

  return json({ ok: true, message: 'Subscribed!' });
}


// ─────────────────────────────────────────────────────────────────────────────
// Activation email delivery (Resend HTTPS API) — fire-and-forget from webhook
// ─────────────────────────────────────────────────────────────────────────────
// Direct call to Resend (HTTPS:443, works from any host incl. Railway-blocked
// SMTP environments). Email sent from noreply@sub-whisper.com (verified domain)
// with reply_to: quangapps.dev@gmail.com so customer replies land in the
// business inbox.
// Requires env.RESEND_API_KEY. Silent no-op if missing.
// Convergent recommendation from 3 LLM vote (Groq+DeepSeek+Kimi) + Railway docs
// confirming SMTP block on Hobby plan — see _incidents.md 2026-05-29.

async function sendActivationEmail({ email, key, plan, trialEndsAt, app, env, pack = false, packUntil = null }) {
  if (!env.RESEND_API_KEY) return { sent: false, reason: 'no_api_key' };
  if (app !== 'swp') return { sent: false, reason: 'unsupported_app' };

  const from = env.RESEND_FROM || 'SubWhisper Pro <noreply@sub-whisper.com>';
  const replyTo = env.RESEND_REPLY_TO || 'quangapps.dev@gmail.com';
  const jour = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  // v1.33.0 - quatre offres, un seul gabarit. `try` = essai gratuit SANS carte (aucune mention de carte) ;
  // `pack` = pack 30 jours sans renouvellement. Les libellés `trial` (essai ancien) et Pro sont inchangés.
  const estPack = pack === true;
  const estEssaiGratuit = plan === 'try';
  let trialLine, subject, merci;
  if (estEssaiGratuit) {
    trialLine = `Your free trial includes 10 minutes of audio, valid 7 days${jour(trialEndsAt) ? ` (until ${jour(trialEndsAt)})` : ''}. 2 transcriptions + 20 translations in total.`;
    subject = 'Your SubWhisper Pro key — free trial';
    merci = 'Thank you for trying SubWhisper Pro.';
  } else if (estPack) {
    trialLine = `Your 30-day pack, no renewal, is valid until ${jour(packUntil)}. Included every month: 50 transcriptions + 500 translations.`;
    subject = 'Your SubWhisper Pro key — 30-day pack active';
    merci = 'Thank you for your purchase.';
  } else {
    trialLine = (plan === 'trial' && trialEndsAt)
      ? `Your free trial is active until ${jour(trialEndsAt)}. Included during the trial: 10 transcriptions + 100 translations.`
      : 'Your Pro plan is active. Included every month: 50 transcriptions + 500 translations.';
    subject = plan === 'trial'
      ? 'Your SubWhisper Pro key — free trial active'
      : 'Your SubWhisper Pro key — Pro plan active';
    merci = 'Thank you for subscribing.';
  }

  const text = `Welcome to SubWhisper Pro!

${merci} Here is your access key:

    ${key}

How to activate (30 seconds):
1. Go to https://sub-whisper.com
2. Click "Activate" and enter your email (${email}), OR click "Have a license key instead?" and paste the key above.
3. Done — you can start transcribing and translating right away.

${trialLine}

Any question or feedback, just reply to this email — I read every message personally.

Quang
SubWhisper Pro
https://sub-whisper.com
`;

  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#222;line-height:1.55">
<h2 style="color:#5e3bff;margin:0 0 16px">Welcome to SubWhisper Pro</h2>
<p>${merci} Here is your access key:</p>
<pre style="background:#f3f0ff;border:1px solid #ddd;padding:14px 16px;border-radius:8px;font-size:15px;user-select:all;word-break:break-all;margin:0">${key}</pre>
<h3 style="margin-top:24px">How to activate (30 seconds)</h3>
<ol>
<li>Go to <a href="https://sub-whisper.com/?activated=1" style="color:#5e3bff">sub-whisper.com</a></li>
<li>Click <strong>"Activate"</strong> and enter your email (<code>${email}</code>) — or click <strong>"Have a license key instead?"</strong> and paste the key above.</li>
<li>Done. Start transcribing and translating right away.</li>
</ol>
<p style="background:#f9f9f9;padding:12px 16px;border-radius:6px;border-left:3px solid #5e3bff">${trialLine}</p>
<p>Any question or feedback, just reply to this email — I read every message personally.</p>
<p style="margin-top:32px;color:#666;font-size:13px">— Quang<br>SubWhisper Pro · <a href="https://sub-whisper.com" style="color:#5e3bff">sub-whisper.com</a></p>
</body></html>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [email], reply_to: replyTo, subject, text, html }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.log(`[email] Resend ${res.status}: ${errText.slice(0, 200)}`);
      return { sent: false, reason: `resend_${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    return { sent: true, id: data.id };
  } catch (e) {
    console.log(`[email] Resend exception: ${e.message}`);
    return { sent: false, reason: 'exception' };
  }
}

// StoryVoice — livraison du code prépayé par email (Resend), bilingue FR/EN.
// ISOLÉ de sendActivationEmail (SWP) : branding StoryVoice, instructions « Réglages → Code d'accès ».
// Domaine expéditeur réutilise sub-whisper.com (vérifié Resend) avec nom d'affichage StoryVoice tant que
// StoryVoice n'a pas son propre domaine vérifié. reply-to = inbox business. Silent no-op si pas de clé.
async function sendStoryVoiceKeyEmail({ email, key, credits, env }) {
  if (!env.RESEND_API_KEY) return { sent: false, reason: 'no_api_key' };
  const from = env.RESEND_SV_FROM || 'StoryVoice <noreply@storiesvoice.org>';
  const replyTo = env.RESEND_REPLY_TO || 'quangapps.dev@gmail.com';
  const url = 'https://quang101182.github.io/storyvoice/';
  const hours = Math.round((Number(credits || 0) / 90000) * 10) / 10; // 90000 crédits ≈ 1 h (SV_CPH côté app)
  const subject = 'Votre code StoryVoice · Your StoryVoice code';
  const text = `Merci pour votre achat StoryVoice !

Voici votre code d'acces :

    ${key}

Solde : ~ ${hours} h de narration vocale.

Comment l'activer (30 s) :
1. Ouvrez ${url}
2. Cliquez sur l'engrenage (Reglages) en haut a droite.
3. Collez votre code dans " Code d'acces ", puis Enregistrer.
4. C'est pret : chargez vos livres et ecoutez la narration multi-voix.

Une question ? Repondez simplement a cet email.

— Quang · StoryVoice

────────────────────────

Thank you for your StoryVoice purchase!

Here is your access code:

    ${key}

Balance: ~ ${hours} h of voice narration.

How to activate (30s):
1. Open ${url}
2. Click the gear (Settings) at the top right.
3. Paste your code into "Access code", then Save.
4. Done: load your books and enjoy the multi-voice narration.

Any question? Just reply to this email.

— Quang · StoryVoice
`;
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#222;line-height:1.55">
<h2 style="color:#0d94b4;margin:0 0 16px">StoryVoice</h2>
<p>Merci pour votre achat ! Voici votre code d'acces :</p>
<pre style="background:#eef9fc;border:1px solid #cfe9f0;padding:14px 16px;border-radius:8px;font-size:16px;user-select:all;word-break:break-all;margin:0">${key}</pre>
<p style="color:#555;margin-top:8px">Solde : ~ <strong>${hours} h</strong> de narration vocale.</p>
<h3 style="margin-top:22px">Activation (30 s)</h3>
<ol>
<li>Ouvrez <a href="${url}" style="color:#0d94b4">StoryVoice</a></li>
<li>Cliquez sur l'engrenage <strong>&#9881; (Reglages)</strong> en haut a droite.</li>
<li>Collez votre code dans <strong>&laquo; Code d'acces &raquo;</strong>, puis Enregistrer.</li>
<li>C'est pret : chargez vos livres et ecoutez la narration multi-voix.</li>
</ol>
<hr style="border:none;border-top:1px solid #eee;margin:22px 0">
<p style="color:#666"><em>English:</em> Here is your access code (above). Open <a href="${url}" style="color:#0d94b4">StoryVoice</a> &rarr; gear &#9881; (Settings) &rarr; paste it into &quot;Access code&quot; &rarr; Save.</p>
<p>Une question ? Repondez a cet email. / Any question? Just reply.</p>
<p style="margin-top:28px;color:#666;font-size:13px">— Quang · StoryVoice</p>
</body></html>`;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [email], reply_to: replyTo, subject, text, html }),
    });
    if (!res.ok) { const e = await res.text().catch(() => ''); console.log(`[sv-email] Resend ${res.status}: ${e.slice(0, 200)}`); return { sent: false, reason: `resend_${res.status}` }; }
    const data = await res.json().catch(() => ({}));
    return { sent: true, id: data.id };
  } catch (e) { console.log(`[sv-email] Resend exception: ${e.message}`); return { sent: false, reason: 'exception' }; }
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Trace d'envoi des mails de cle ───────────────────────────────────────────
// Les envois restent « fire-and-forget » (le webhook ne doit pas echouer parce
// que Resend est lent), mais leur RESULTAT etait jusqu'ici perdu. Domaine
// expediteur non verifie, cle revoquee, quota depasse : le client payait, le
// webhook repondait `ok`, et rien ne le signalait.
// L'issue est desormais ecrite sur la cle : un mail non parti devient visible.
async function recordEmailOutcome(env, proKey, res) {
  try {
    const d = await env.PRO_KV.get(`pro:${proKey}`, 'json');
    if (!d) return;
    d.emailSent = !!(res && res.sent);
    d.emailAt = new Date().toISOString();
    if (res && res.reason) d.emailError = res.reason; else delete d.emailError;
    await env.PRO_KV.put(`pro:${proKey}`, JSON.stringify(d));
    if (!d.emailSent) console.log(`[email] FAILED for ${d.email} — ${d.emailError}`);
  } catch (e) { console.log('[email] outcome not recorded:', String(e)); }
}


// ─────────────────────────────────────────────────────────────────────────────
// Email activation (customer enters email → gets their key)
// ─────────────────────────────────────────────────────────────────────────────

// ═══════════════════════════════════════════════════════════════════════════
// Webhook Polar (Standard Webhooks) — adaptateur SubWhisper Pro + StoryVoice
// ═══════════════════════════════════════════════════════════════════════════
// Pourquoi un ADAPTATEUR et pas un second webhook copié-collé : Polar a son
// propre vocabulaire de statuts. Le reste du gateway (et le dashboard de
// monitoring) raisonne sur `lsStatus` avec le vocabulaire LemonSqueezy, et des
// clés issues de LS vivent encore dans ce KV. On traduit donc ICI, à la
// frontière, et rien en aval ne change.
//
// ⚠️ Le dashboard compte un payant sur `lsStatus === 'active'` STRICT. Écrire
// un statut Polar brut ('trialing', 'canceled') ferait disparaître des abonnés
// des compteurs sans que personne ne s'en aperçoive.
const POLAR_STATUS_TO_INTERNAL = {
  active: 'active',
  trialing: 'on_trial',
  canceled: 'cancelled',
  past_due: 'past_due',
  unpaid: 'unpaid',
  paused: 'paused',
  incomplete: 'unpaid',
  incomplete_expired: 'expired',
};

function polarB64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function polarConstantEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Standard Webhooks : contenu signé = `${id}.${timestamp}.${body}`, secret en
// base64 derrière `whsec_`, en-tête pouvant porter plusieurs `v1,<sig>`.
async function verifyPolarSignature(body, request, rawSecret) {
  const id = request.headers.get('webhook-id');
  const ts = request.headers.get('webhook-timestamp');
  const header = request.headers.get('webhook-signature');
  if (!id || !ts || !header) return false;

  // Polar horodate le contenu signé (LemonSqueezy ne le faisait pas) : un rejeu
  // tardif est refusé d'emblée, pas seulement détecté après coup.
  const ageS = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(ageS) || ageS > 300) return false;

  // ⚠️ PIEGE PAYE LE 20/08 : Polar S'ECARTE de la spec Standard Webhooks.
  // La spec signe avec le secret DECODE depuis sa base64 (prefixe `whsec_` retire).
  // Polar signe avec la CHAINE BRUTE, prefixe COMPRIS, en UTF-8. Suivre la spec
  // renvoyait 401 sur CHAQUE livraison reelle — invisible au banc maison, qui
  // forgeait ses signatures avec la meme hypothese que le code : il validait la
  // croyance, pas la realite. Seul un achat reel l'a revele.
  // Les deux derivations sont essayees, pour survivre a un futur alignement.
  const candidates = [
    new TextEncoder().encode(rawSecret),                                                  // Polar (reel)
    polarB64ToBytes(rawSecret.startsWith('whsec_') ? rawSecret.slice(6) : rawSecret),      // spec
  ];
  const received = header.split(' ').map((s) => s.split(',')[1] || '').filter(Boolean);

  for (const material of candidates) {
    let key;
    try {
      key = await crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    } catch { continue; }
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`));
    const expected = btoa(String.fromCharCode(...new Uint8Array(sig)));
    if (received.some((s) => polarConstantEquals(s, expected))) return true;
  }
  return false;
}

// La clé complète n'est jamais dans le webhook (seulement un `display_key`
// masqué). On la lit via l'API avec le jeton rangé dans le KV.
async function fetchPolarLicenseKey(env, licenseKeyId) {
  const token = await env.PRO_KV.get('cfg:polar_api_key');
  if (!token) { console.log('[polar] cfg:polar_api_key absent'); return null; }
  const res = await fetch(`https://api.polar.sh/v1/license-keys/${licenseKeyId}`, {
    headers: { Authorization: `Bearer ${token}`, 'Polar-Version': POLAR_VERSION },
  });
  if (!res.ok) { console.log(`[polar] license-keys ${res.status}`); return null; }
  const b = await res.json().catch(() => null);
  return b?.key || null;
}

async function handlePolarWebhook(request, env, ctx) {
  const rawBody = await request.text();
  const secret = await env.PRO_KV.get('cfg:polar_webhook_secret');

  // Pas de secret = endpoint ouvert. On refuse : cet endpoint crée des licences.
  if (!secret) return err('webhook not configured (cfg:polar_webhook_secret missing)', 503);
  if (!await verifyPolarSignature(rawBody, request, secret)) return err('Invalid webhook signature', 401);

  const eventId = request.headers.get('webhook-id');
  const replayKey = `wh:polar:${eventId}`;
  if (await env.PRO_KV.get(replayKey)) {
    return json({ ok: true, action: 'ignored', reason: 'event already processed' });
  }

  // v1.25.1 - la marque anti-rejeu n'est posee QU'APRES un traitement abouti.
  // Avant, elle partait avant le traitement : un 502 (jeton Polar expire, 26/09)
  // etait suivi du re-essai de Polar... refuse comme « deja traite ». Echec definitif.
  // Un 5xx laisse desormais Polar re-essayer ; un 4xx (payload invalide) ne
  // guerirait pas au re-essai, on le marque comme traite.
  const res = await processPolarEvent(rawBody, env, ctx);
  if (res.status < 500) ctx.waitUntil(env.PRO_KV.put(replayKey, '1', { expirationTtl: 2592000 }));
  return res;
}

// v1.37.0 - état d'un abonnement Polar (`s`) reporté sur la clé (`d`). `internal` : statut traduit, ou null s'il est inconnu.
function appliquerAbonnement(d, s, internal) {
  const avant = d.lsStatusAssumed ? null : d.lsStatus; // un statut seulement supposé ne prouve aucun paiement
  if (internal) {
    d.lsStatus = internal;
    d.plan = internal === 'on_trial' ? 'trial' : 'pro';
    delete d.lsStatusAssumed;
  }
  // `trial_end` n'est la fin d'accès que PENDANT l'essai. Autres statuts : inchangé, donc un essai dont le 1er paiement
  // échoue reste fermé, et un abonné en relance de paiement garde son accès.
  if (internal === 'active') delete d.expiresAt;
  else if (s.trial_end && (internal === 'on_trial' || !avant)) d.expiresAt = s.trial_end;
  d.renewsAt = s.current_period_end ?? d.renewsAt ?? null;
  const vivant = internal === 'active' || internal === 'on_trial';
  if (vivant && s.cancel_at_period_end === false) d.endsAt = s.ends_at ?? null; // résiliation annulée
  else d.endsAt = s.ends_at ?? (s.cancel_at_period_end ? s.current_period_end : null) ?? d.endsAt ?? null;
  d.cancelAtPeriodEnd = !!s.cancel_at_period_end;
  if (s.modified_at) d.polarModifiedAt = s.modified_at;
}
const plusAncien = (s, dernier) => Date.parse(s.modified_at) < Date.parse(dernier);

// v1.37.0 - la recherche se fait par e-mail : sans ce filtre, rembourser DictoKey PC fermait la clé SubWhisper Pro du même client.
async function concerneLaCle(data, d, scope, type, env) {
  const app = data.product?.metadata?.app;
  if (app && app !== scope) return false;
  if (type === 'order.refunded' && data.status === 'partially_refunded') return false;
  if (scope !== 'swp') return true;
  if (type === 'benefit_grant.revoked' && data.benefit_id) {
    const nos = await Promise.all(['cfg:polar_swp_benefit_id', 'cfg:polar_swp_pack_benefit_id'].map((n) => env.PRO_KV.get(n)));
    if (nos.some(Boolean) && !nos.includes(String(data.benefit_id))) return false;
  }
  // L'achat d'un pack n'a pas d'abonnement (null) ; champ absent = ancien format, on garde la recherche par e-mail.
  return data.subscription_id === undefined || String(data.subscription_id || '') === String(d.subscriptionId || '');
}

async function processPolarEvent(rawBody, env, ctx) {
  let payload;
  try { payload = JSON.parse(rawBody); } catch { return err('Invalid JSON', 400); }

  const type = payload.type;
  const data = payload.data || {};
  const email = String(data.customer?.email || '').toLowerCase();

  // ── StoryVoice : crédits prépayés, achat unique. Le nombre de crédits vient
  // des MÉTADONNÉES du produit — plus de table d'identifiants codée en dur
  // comme l'était `LS_VARIANTS`. Changer un pack ne demandera plus de déploiement.
  if (type === 'order.paid') {
    const meta = data.product?.metadata || {};
    if (meta.app !== 'sv') {
      return json({ ok: true, action: 'ignored', reason: 'order for a non-sv product', app: meta.app || null });
    }
    const credits = Number(meta.credits || 0);
    if (!Number.isFinite(credits) || credits <= 0) {
      return json({ ok: true, action: 'ignored', reason: 'product has no credits metadata' });
    }
    if (!email) return err('No email in webhook payload', 400);

    const emailKey = `email:sv:${email}`;
    let key = await env.PRO_KV.get(emailKey);
    let d = key ? await env.PRO_KV.get(`pro:${key}`, 'json') : null;
    if (!key || !d) {
      key = generateProKey('sv');
      d = { email, app: 'sv', plan: 'prepaid', credits: 0, created: new Date().toISOString(), revoked: false };
      await env.PRO_KV.put(emailKey, key);
    }
    d.credits = Math.max(0, Number(d.credits || 0)) + credits;
    d.lastUsed = new Date().toISOString();
    d.source = 'polar';
    if (d.revoked) d.revoked = false; // un nouvel achat réactive
    await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));

    let emailQueued = false;
    if (ctx?.waitUntil) { ctx.waitUntil(sendStoryVoiceKeyEmail({ email, key, credits: d.credits, env }).then((r) => recordEmailOutcome(env, key, r))); emailQueued = true; }
    return json({ ok: true, action: 'sv_credited', email, creditsAdded: credits, balance: d.credits, emailQueued });
  }

  // ── SubWhisper Pro : la clé est CELLE DE POLAR (activations limitées,
  // révocation automatique à l'annulation — ce que LemonSqueezy ne faisait pas).
  // `handleActivate` retrouve la clé par email et n'impose aucun format : rien
  // à changer côté client.
  if (type === 'benefit_grant.created') {
    // v1.33.0 - deux bénéfices SubWhisper Pro : l'abonnement (`cfg:polar_swp_benefit_id`) et le pack 30 jours
    // (`cfg:polar_swp_pack_benefit_id`, achat unique). Bénéfice de pack absent du KV = jamais reconnu : l'événement
    // suit le chemin de l'abonnement et reste ignoré comme tout bénéfice inconnu.
    const packBenefit = await env.PRO_KV.get('cfg:polar_swp_pack_benefit_id');
    const estPack = !!packBenefit && String(data.benefit_id || '') === packBenefit;
    if (!estPack) {
      const expectedBenefit = await env.PRO_KV.get('cfg:polar_swp_benefit_id');
      if (!expectedBenefit) return json({ ok: true, action: 'ignored', reason: 'cfg:polar_swp_benefit_id not set' });
      if (String(data.benefit_id || '') !== expectedBenefit) {
        return json({ ok: true, action: 'ignored', reason: 'benefit of another product' });
      }
    }
    if (!email) return err('No email in webhook payload', 400);

    const licenseKeyId = data.properties?.license_key_id;
    if (!licenseKeyId) return json({ ok: true, action: 'ignored', reason: 'no license_key_id' });
    const key = await fetchPolarLicenseKey(env, licenseKeyId);
    if (!key) return err('license key unreadable', 502);

    // 🪤 Un email qui a DÉJÀ une clé n'en reçoit jamais une seconde (doublons
    // Mark 29/05, thomas_olaf 02/06). On réutilise l'enregistrement existant.
    const emailKey = `email:swp:${email}`;
    const previous = (await env.PRO_KV.get(emailKey)) || (await env.PRO_KV.get(`email:${email}`));
    const d = (previous ? await env.PRO_KV.get(`pro:${previous}`, 'json') : null) || {
      email, app: 'swp', created: new Date().toISOString(),
      usage: { transcriptions: 0, translations: 0 }, monthlyUsage: {},
    };
    d.app = 'swp';

    // v1.33.0 - PACK 30 JOURS, achat unique, sans renouvellement. `expiresAt` = max(maintenant, fin du pack en
    // cours) + 30 jours : un 2e achat PROLONGE, il ne remplace pas. Aucun abonnement ici : pas de `subscriptionId`,
    // pas de `endsAt`, et `pendingsub:` n'est pas lu. Les notions d'abonnement d'un éventuel ancien enregistrement
    // (essai terminé, résiliation…) sont retirées : le dashboard ne doit le compter ni « en résiliation » ni comme
    // payant d'abonnement (`payers_confirmed` filtre `lsStatus === 'active'`).
    if (estPack) {
      // v1.33.0 - un ABONNE (ou un essai ancien) qui achète un pack : sa clé porte un abonnement Polar vivant. La
      // transformer en pack de 30 j couperait un client toujours prélevé. On ne touche à rien et Quang est prévenu
      // (remboursement ou crédit à la main). Aucun abonné actif aujourd'hui : cas rare, jamais silencieux.
      // v1.37.0 : clé fermée (remboursée) = pas d'accès en cours, le pack payé doit s'ouvrir.
      if (!d.revoked && d.source === 'polar' && d.subscriptionId && (d.lsStatus === 'active' || d.lsStatus === 'on_trial')) {
        if (ctx?.waitUntil) ctx.waitUntil(telegramPanne(env, `⚠️ SubWhisper Pro : un client ayant un abonnement en cours a acheté un pack 30 jours. À traiter à la main (remboursement ou crédit) : ${email}`).catch(() => {}));
        return json({ ok: true, action: 'ignored', reason: 'pack on an active subscriber', pack: true });
      }
      const finEnCours = !d.revoked && d.lsStatus === 'pack' && d.expiresAt ? new Date(d.expiresAt).getTime() : 0;
      const base = Math.max(Date.now(), Number.isFinite(finEnCours) ? finEnCours : 0);
      if (data.order_id) d.packs = [...(finEnCours > Date.now() && d.packs || []), String(data.order_id)];
      else delete d.packs;
      d.plan = 'pro';
      d.lsStatus = 'pack';
      d.source = 'polar';
      d.subscriptionId = '';
      d.expiresAt = new Date(base + 30 * 86400 * 1000).toISOString();
      delete d.endsAt;
      delete d.renewsAt;
      delete d.cancelAtPeriodEnd;
      delete d.lsStatusAssumed;
      delete d.polarModifiedAt;
      delete d.remboursee;
      d.revoked = false;
      d.polarLicenseKeyId = licenseKeyId;

      await env.PRO_KV.put(emailKey, key);
      await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));
      if (previous && previous !== key) ctx.waitUntil(env.PRO_KV.delete(`pro:${previous}`));
      if (ctx?.waitUntil) {
        ctx.waitUntil(sendActivationEmail({ email, key, plan: 'pro', trialEndsAt: null, app: 'swp', env, pack: true, packUntil: d.expiresAt }).then((r) => recordEmailOutcome(env, key, r)));
      }
      return json({ ok: true, action: 'created_or_reactivated', email, app: 'swp', pack: true, expiresAt: d.expiresAt });
    }

    d.plan = d.plan === 'trial' ? 'trial' : (d.plan || 'pro');
    // Meme ordre d'evenements que cote DictoKey PC : `subscription.active` peut
    // arriver avant que la cle existe, donc `lsStatus` resterait vide. Ici
    // `validateProKey` ne s'en sert pas (l'acces ne serait pas coupe), mais le
    // dashboard compte les payants sur `lsStatus === 'active'` STRICT : sans ca,
    // un vrai payant serait invisible dans les compteurs.
    // v1.23.0 - on reprend d'abord un etat arrive TROP TOT (cf `pendingsub:`), au lieu
    // de supposer. Le defaut optimiste reste en dernier recours, mais estampille.
    const pendingSub = await env.PRO_KV.get(`pendingsub:swp:${email}`, 'json');
    if (pendingSub) {
      const pendingInternal = POLAR_STATUS_TO_INTERNAL[String(pendingSub.status || '')];
      if (pendingInternal) {
        appliquerAbonnement(d, pendingSub, pendingInternal);
      }
      if (ctx?.waitUntil) ctx.waitUntil(env.PRO_KV.delete(`pendingsub:swp:${email}`));
    }
    if (!d.lsStatus) { d.lsStatus = 'active'; d.lsStatusAssumed = true; }
    d.revoked = false;
    delete d.remboursee;
    d.source = 'polar';
    d.polarLicenseKeyId = licenseKeyId;
    d.subscriptionId = String(data.subscription_id || d.subscriptionId || '');

    await env.PRO_KV.put(emailKey, key);
    await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));
    if (previous && previous !== key) ctx.waitUntil(env.PRO_KV.delete(`pro:${previous}`));
    if (ctx?.waitUntil) {
      ctx.waitUntil(sendActivationEmail({ email, key, plan: d.plan, trialEndsAt: d.expiresAt || null, app: 'swp', env }).then((r) => recordEmailOutcome(env, key, r)));
    }
    return json({ ok: true, action: 'created_or_reactivated', email, app: 'swp' });
  }

  // ── Suivi d'abonnement : on met à jour l'état, on ne crée jamais de clé ici.
  if (type.startsWith('subscription.')) {
    const app = data.product?.metadata?.app;
    if (app && app !== 'swp') {
      return json({ ok: true, action: 'ignored', reason: 'subscription of another app', app });
    }
    if (!email) return err('No email in webhook payload', 400);

    let key = await env.PRO_KV.get(`email:swp:${email}`);
    if (!key) key = await env.PRO_KV.get(`email:${email}`);
    if (!key) {
      // v1.23.0 - LE trou qui a fait mentir le MRR (constate le 30/08/2026).
      // Polar envoie `subscription.*` AVANT `benefit_grant.created` : jete ici,
      // l'etat reel (essai ? annule ? fin de periode ?) etait perdu POUR TOUJOURS,
      // et la cle naissait juste apres avec un `lsStatus` suppose « active ».
      // On le met en attente ; `benefit_grant.created` l'appliquera.
      const attente = await env.PRO_KV.get(`pendingsub:swp:${email}`, 'json');
      if (attente && plusAncien(data, attente.modified_at)) return json({ ok: true, action: 'ignored', reason: 'older event', type });
      await env.PRO_KV.put(`pendingsub:swp:${email}`, JSON.stringify({
        status: data.status || null,
        modified_at: data.modified_at || null,
        type,
        trial_end: data.trial_end || null,
        current_period_end: data.current_period_end || null,
        ends_at: data.ends_at || null,
        cancel_at_period_end: !!data.cancel_at_period_end,
        receivedAt: new Date().toISOString(),
      }), { expirationTtl: 2592000 });
      return json({ ok: true, action: 'deferred', reason: 'no key yet - state stored for the upcoming key', type, status: data.status || null });
    }
    const d = await env.PRO_KV.get(`pro:${key}`, 'json');
    if (!d) return json({ ok: true, action: 'ignored', reason: 'key without data' });
    // v1.33.0 - une clé de PACK n'a pas d'abonnement (`subscriptionId` vide). Un `subscription.*` qui arrive encore
    // pour cet e-mail vient d'un abonnement ANTÉRIEUR (essai ancien terminé, résiliation…) : l'appliquer effacerait
    // la fin du pack (`delete d.expiresAt`) ou révoquerait un client qui vient de payer son pack. On l'ignore, on le dit.
    if (d.lsStatus === 'pack' && !d.subscriptionId) {
      return json({ ok: true, action: 'ignored', reason: 'pack key: no subscription', type, status: data.status || null });
    }

    const raw = String(data.status || '');
    const internal = POLAR_STATUS_TO_INTERNAL[raw];
    // Un statut que Polar ajouterait demain ne doit pas être écrit tel quel :
    // il ferait mentir les compteurs. On conserve l'ancien et on le signale.
    if (!internal) {
      console.log(`[polar] unknown subscription status "${raw}" — state kept`);
      return json({ ok: true, action: 'ignored', reason: 'unknown status', status: raw });
    }

    if (plusAncien(data, d.polarModifiedAt)) return json({ ok: true, action: 'ignored', reason: 'older event', type });
    d.source = 'polar';
    appliquerAbonnement(d, data, internal);
    // v1.23.0 - « actif mais deja resilie » : le dashboard doit pouvoir le dire AVANT
    // l'echeance, au lieu d'afficher un abonne comme acquis jusqu'au jour ou il
    // disparait. Ne change aucun acces : l'abonnement court jusqu'a `endsAt`.

    // ── Coupure. Deux temps, et il faut les DEUX :
    //  • `subscription.canceled` = « ne se renouvellera pas ». L'accès COURT jusqu'à
    //    la fin de la période déjà payée — on ne révoque pas, on note `endsAt`.
    //  • `subscription.revoked`  = « l'accès est terminé » (Polar l'émet à échéance).
    //    Là on révoque pour de bon.
    // `unpaid` et `incomplete_expired` coupent aussi : plus personne ne paie.
    // ⚠️ L'ancien code LemonSqueezy révoquait dès `cancelled`, ce qui coupait un
    // client encore dans son mois payé. Le comportement retenu est celui décidé le
    // 17/08 pour DictoKey PC (et pour l'Android) : on va au bout du mois payé.
    if (type === 'subscription.revoked' || internal === 'unpaid' || internal === 'expired') {
      d.revoked = true;
    } else if ((internal === 'active' || internal === 'on_trial') && (!d.remboursee || Date.parse(data.current_period_end) > Date.parse(d.remboursee))) {
      d.revoked = false; // après un remboursement : seulement pour une période suivante
      delete d.remboursee;
    }

    await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));
    return json({ ok: true, action: 'updated', type, status: internal, revoked: !!d.revoked });
  }

  // Révocation explicite (remboursement, litige) — là, on coupe.
  if (type === 'benefit_grant.revoked' || type === 'order.refunded') {
    if (!email) return json({ ok: true, action: 'ignored', reason: 'no email' });
    for (const scope of ['swp', 'sv']) {
      const key = await env.PRO_KV.get(`email:${scope}:${email}`);
      if (!key) continue;
      const d = await env.PRO_KV.get(`pro:${key}`, 'json');
      if (!d || !(await concerneLaCle(data, d, scope, type, env))) continue;
      // Packs successifs : l'e-mail et `subscription_id: null` sont les mêmes, seule la commande les distingue.
      const commande = String((type === 'order.refunded' ? data.id : data.order_id) || '');
      if (d.lsStatus === 'pack' && commande && d.packs?.length) {
        if (!d.packs.includes(commande)) return json({ ok: true, action: 'ignored', reason: 'pack order already closed or unknown', type });
        d.packs = d.packs.filter((c) => c !== commande);
        if (d.packs.length) {
          d.expiresAt = new Date(new Date(d.expiresAt).getTime() - 30 * 86400 * 1000).toISOString();
          await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));
          return json({ ok: true, action: 'pack_shortened', email, expiresAt: d.expiresAt });
        }
      }
      d.revoked = true;
      if (type === 'order.refunded') d.remboursee = d.renewsAt || new Date().toISOString();
      d.lastUsed = new Date().toISOString();
      await env.PRO_KV.put(`pro:${key}`, JSON.stringify(d));
      return json({ ok: true, action: 'revoked', email, app: scope });
    }
    return json({ ok: true, action: 'ignored', reason: 'no matching key for this email' });
  }

  return json({ ok: true, action: 'ignored', type });
}

async function handleActivate(request, env) {
  const body = await request.json().catch(() => null);
  if (!body?.email) return err('email required', 400);
  const email = body.email.trim().toLowerCase();
  const app = body.app || 'swp';

  // Rate limit: 5 attempts per email per hour
  const rlKey = `rl:activate:${email}:${Math.floor(Date.now() / 3600000)}`;
  const attempts = parseInt(await env.PRO_KV.get(rlKey) || '0');
  if (attempts >= 5) return err('Too many activation attempts. Try again in 1 hour.', 429);
  await env.PRO_KV.put(rlKey, String(attempts + 1), { expirationTtl: 3600 });

  // Look up key by email (try app-scoped first, then legacy)
  let proKey = await env.PRO_KV.get(`email:${app}:${email}`);
  if (!proKey) proKey = await env.PRO_KV.get(`email:${email}`);
  if (!proKey) return err('No subscription found for this email. Please check your email or complete checkout first.', 404);

  // Validate key is active
  const data = await env.PRO_KV.get(`pro:${proKey}`, 'json');
  if (!data) return err('Key data missing', 500);
  if (data.revoked) return err('Subscription cancelled or expired. Please renew.', 403);
  if (data.expiresAt && new Date(data.expiresAt) < new Date()) {
    // v1.33.0 - le message dit quelle offre s'est terminée et quoi faire. Essai ancien et Pro gardent le leur.
    if (data.plan === 'try') return err('Free trial ended. Buy a 30-day pack to continue.', 403);
    if (data.lsStatus === 'pack') return err(`Your 30-day pack ended on ${new Date(data.expiresAt).toISOString().slice(0, 10)}. Buy a new one to continue.`, 403);
    return err('Trial expired. Please subscribe to continue.', 403);
  }

  return json({ ok: true, key: proKey, plan: data.plan, email: data.email });
}

// ─────────────────────────────────────────────────────────────────────────────
// v1.33.0 — Essai gratuit SANS CARTE : POST /api/trial { email } → clé `try`
// ─────────────────────────────────────────────────────────────────────────────
// 10 minutes d'audio au total (essai_heures.js), 2 transcriptions, 20 traductions, 7 jours. Rien à facturer au
// client — mais une facture de FOURNISSEUR derrière chaque transcription : un essai sans carte est ce que les
// robots demandent. Cinq gardes, les moins chères d'abord :
//   1. robots (isBotUA), e-mail valide ;
//   2. 5 demandes/h par e-mail, 10/h par empreinte réseau (hachée, l'IP n'est jamais stockée) ;
//   3. une clé VIVE existe déjà pour cet e-mail → 409 `already_has_key` : l'utilisateur l'a déjà ;
//   4. l'essai a déjà été servi à cette adresse, même expiré depuis → 409 `try_already_used` (`try:<email>`, 90 j) ;
//   5. 3 clés `try` ou plus sous la même empreinte en 30 jours → 429 `too_many_trials`.
// ⚠️ Les gardes 3-5 REFUSENT un accès (contrairement à `duplicateSuspects`, qui ne fait que signaler) : c'est le prix
// d'un essai sans carte. Sans `CF-Connecting-IP` (local, banc), les gardes 2-IP et 5 ne s'appliquent pas.
const JOUR_MS = 86400 * 1000;
const ESSAI_DUREE_JOURS = 7;
const ESSAI_PAR_HEURE_EMAIL = 5;
const ESSAI_PAR_HEURE_EMPREINTE = 10;
const ESSAI_MAX_PAR_EMPREINTE = 3;
const ESSAI_FENETRE_EMPREINTE_MS = 30 * JOUR_MS;

// Même hachage que `recordFingerprint` : 16 caractères, rapprochables dans le dashboard, jamais réversibles en IP.
async function empreinteRequete(request) {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!ip) return null;
  return (await sha256Hex(`swp:${ip}`)).slice(0, 16);
}

// Clés `try` créées sous cette empreinte dans les 30 derniers jours : parcours des `fp:` (une entrée KV par clé
// pro ; l'empreinte est une VALEUR, pas un préfixe). Stockage en panne : 0 — on ne refuse pas sur un compteur illisible.
async function compterEssaisEmpreinte(env, ipHash, maintenant = Date.now()) {
  if (!ipHash) return 0;
  try {
    const depuis = new Date(maintenant - ESSAI_FENETRE_EMPREINTE_MS);
    let n = 0, cursor;
    do {
      const page = await env.PRO_KV.list({ prefix: 'fp:', cursor });
      // Lectures en parallèle sur la page : une entrée `fp:` par clé, autant de lectures que de clés.
      const valeurs = await Promise.all(page.keys.map((k) => env.PRO_KV.get(k.name, 'json').catch(() => null)));
      for (let i = 0; i < page.keys.length; i++) {
        const v = valeurs[i];
        if (!v || v.ipHash !== ipHash || !(new Date(v.at || 0) >= depuis)) continue;
        if (v.plan === 'try') { n++; continue; }
        // Empreinte posée par `recordFingerprint` (sans `plan`) sur une clé `try` créée par un admin.
        if (!v.plan) {
          const d = await env.PRO_KV.get(`pro:${page.keys[i].name.slice(3)}`, 'json');
          if (d && d.plan === 'try') n++;
        }
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    return n;
  } catch (e) {
    console.log(`[trial] empreinte illisible : ${e}`);
    return 0;
  }
}

async function handleTrial(request, env, ctx) {
  // 1. Robots et e-mail.
  if (isBotUA(request.headers.get('user-agent') || '')) return err('Invalid request', 403);
  const body = await request.json().catch(() => null);
  const email = String(body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Invalid email', 400);

  // 2. Limites de débit (comptées à chaque demande, refusée ou non : c'est le robot qu'on borne).
  const heure = Math.floor(Date.now() / 3600000);
  const ipHash = await empreinteRequete(request);
  for (const [cle, max] of [
    [`rl:trial:mail:${email}:${heure}`, ESSAI_PAR_HEURE_EMAIL],
    [`rl:trial:fp:${ipHash || 'inconnu'}:${heure}`, ESSAI_PAR_HEURE_EMPREINTE],
  ]) {
    const n = parseInt(await env.PRO_KV.get(cle) || '0');
    if (n >= max) return err('Too many trial requests. Try again in 1 hour.', 429);
    await env.PRO_KV.put(cle, String(n + 1), { expirationTtl: 3600 });
  }

  // 3. Une clé vivante existe déjà (préfixe par appli, puis l'ancien préfixe).
  const existante = (await env.PRO_KV.get(`email:swp:${email}`)) || (await env.PRO_KV.get(`email:${email}`));
  if (existante && (await statutCle(existante, env)).statut === 'ok') {
    return json({ error: { code: 'already_has_key', message: 'This email already has a SubWhisper Pro key. Open the app and enter it.' } }, 409);
  }

  // 4. Un seul essai gratuit par adresse, même après expiration. Seconde marque sur l'adresse NORMALISÉE
  //    (+tag, points, googlemail) : `a+x@gmail.com` n'obtient pas un 2e essai.
  const marqueEmail = `try:${email}`;
  const marqueNorm = `try:n:${normalizeEmail(email)}`;
  if ((await env.PRO_KV.get(marqueEmail)) || (await env.PRO_KV.get(marqueNorm))) {
    return json({ error: { code: 'try_already_used', message: 'The free trial was already used for this email.' } }, 409);
  }

  // 5. Trop d'essais depuis le même réseau.
  if ((await compterEssaisEmpreinte(env, ipHash)) >= ESSAI_MAX_PAR_EMPREINTE) {
    return json({ error: { code: 'too_many_trials', message: 'Too many free trials from this network. Contact us if you think this is a mistake.' } }, 429);
  }

  // 6. Création. Aucun `subscriptionId` : rien côté abonnement, `sync-polar-status` ne la verra jamais.
  const now = new Date();
  const key = generateProKey('swp');
  const expiresAt = new Date(now.getTime() + ESSAI_DUREE_JOURS * JOUR_MS).toISOString();
  const data = {
    email, app: 'swp', plan: 'try', source: 'trial-free', created: now.toISOString(),
    usage: { transcriptions: 0, translations: 0 }, monthlyUsage: {},
    expiresAt, lsStatus: 'on_trial', revoked: false,
  };
  await env.PRO_KV.put(`pro:${key}`, JSON.stringify(data));
  await env.PRO_KV.put(`email:swp:${email}`, key);   // écrase un mappage vers une clé morte (étape 3)
  await env.PRO_KV.put(marqueEmail, key, { expirationTtl: 90 * 86400 });
  await env.PRO_KV.put(marqueNorm, key, { expirationTtl: 90 * 86400 });
  if (ipHash) await env.PRO_KV.put(`fp:${key}`, JSON.stringify({ ipHash, at: now.toISOString(), plan: 'try' }));
  if (ctx?.waitUntil) {
    ctx.waitUntil(sendActivationEmail({ email, key, plan: 'try', trialEndsAt: expiresAt, app: 'swp', env }).then((r) => recordEmailOutcome(env, key, r)));
  }
  return json({ ok: true, key, plan: 'try', expiresAt, limits: PLAN_LIMITS.try, trial: { limit_seconds: LIMITE_ESSAI_SEC, used_seconds: 0 } });
}

// ─────────────────────────────────────────────────────────────────────────────
// Main handler
// ─────────────────────────────────────────────────────────────────────────────

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Health
    if (method === 'GET' && path === '/health') {
      return json({ status: 'ok', version: VERSION, service: 'api-gateway-pro' });
    }

    // ── Visit counter (multi-page: swp, ncf) ─────────────────────────
    if (path === '/api/visit') {
      const page = url.searchParams.get('page') || 'swp';
      const today = new Date().toISOString().slice(0, 10);
      // If page=all, return all counters
      if (page === 'all') {
        const [swpT, ncfT, nfT, dkT, tucT, svT, se7T] = await Promise.all([
          env.PRO_KV.get('stats:visits:swp:total'),
          env.PRO_KV.get('stats:visits:ncf:total'),
          env.PRO_KV.get('stats:visits:nf:total'),
          env.PRO_KV.get('stats:visits:dk:total'),
          env.PRO_KV.get('stats:visits:tuc:total'),
          env.PRO_KV.get('stats:visits:sv:total'),
          env.PRO_KV.get('stats:visits:se7:total'),
        ]);
        return json({ swp: parseInt(swpT) || 0, ncf: parseInt(ncfT) || 0, nf: parseInt(nfT) || 0, dk: parseInt(dkT) || 0, tuc: parseInt(tucT) || 0, sv: parseInt(svT) || 0, se7: parseInt(se7T) || 0 });
      }
      const prefix = `stats:visits:${page}`;
      // v1.15.0 — ventilation par SOURCE. `src` est fourni par le site (?src=tiktok sur le lien
      // épinglé du profil TikTok, débloqué le 03/08 au passage des 1000 abonnés ; sinon domaine
      // du referrer, sinon 'direct'). Sanitisé ICI AUSSI et pas seulement côté client : un
      // paramètre d'URL est saisissable par n'importe qui, il ne doit jamais créer de clé KV
      // arbitraire. Absent ⇒ on n'écrit rien : les pages qui n'envoient pas `src` (dk/swp/nf/sv)
      // gardent exactement le comportement d'avant.
      const srcRaw = (url.searchParams.get('src') || '').toLowerCase();
      const src = srcRaw.replace(/[^a-z0-9.-]/g, '').slice(0, 24);
      const totalRaw = await env.PRO_KV.get(`${prefix}:total`);
      const todayRaw = await env.PRO_KV.get(`${prefix}:${today}`);
      let total = parseInt(totalRaw) || 0;
      let todayCount = parseInt(todayRaw) || 0;
      // Only count real (non-bot) sessions — see isBotUA().
      if (method === 'POST' && !isBotUA(request.headers.get('user-agent') || '')) {
        total++;
        todayCount++;
        const writes = [
          env.PRO_KV.put(`${prefix}:total`, String(total)),
          env.PRO_KV.put(`${prefix}:${today}`, String(todayCount), { expirationTtl: 90 * 86400 }),
        ];
        if (src) {
          const srcKey = `${prefix}:src:${src}:total`;
          const srcRawVal = await env.PRO_KV.get(srcKey);
          writes.push(env.PRO_KV.put(srcKey, String((parseInt(srcRawVal) || 0) + 1)));
        }
        ctx.waitUntil(Promise.all(writes));
      }
      // GET : ventilation complète par source (même procédé que `by_btn_all` de /api/click).
      let by_src = {};
      const erreurs = [];
      if (method !== 'POST') {
        try {
          const listed = await env.PRO_KV.list({ prefix: `${prefix}:src:` });
          const vals = await Promise.all(listed.keys.map((k) => env.PRO_KV.get(k.name)));
          listed.keys.forEach((k, i) => {
            const m = k.name.match(/:src:(.+):total$/);
            if (m) by_src[m[1]] = parseInt(vals[i]) || 0;
          });
          if (listed.list_complete === false || vals.some(v => !/^\d+$/.test(v))) erreurs.push('by_src');
        } catch (e) { by_src = {}; erreurs.push('by_src'); }
      }
      return json({ page, total, today: todayCount, by_src, erreurs });
    }

    // ── Click counter (Play Store CTA tracking) ────────────────────────
    if (path === '/api/click') {
      const page = url.searchParams.get('page') || 'dk';
      // v1.16.0 (17/08) — `btn` s'ecrivait BRUT dans une cle KV. C'est un parametre d'URL :
      // n'importe qui pouvait creer `stats:clicks:se7:btn:<ce qu'il veut>:total`, le voir
      // apparaitre dans le dashboard (`by_btn_all` liste tout le prefixe) et faire grossir le KV
      // a volonte. `src` avait deja ete sanitise ici meme pour cette raison exacte (l.921-928) —
      // le meme raisonnement n'avait simplement jamais ete applique a `btn`.
      // Alphabet volontairement large : les cles LEGITIMES portent des ':' (`f:dl_view:win`) et
      // des espaces (`out:SubWhisper Pro`). Toutes passent ce filtre — verifie sur les 14 cles
      // reellement en base le 17/08. Ce qui ne passe pas retombe sur 'unknown' plutot que d'etre
      // tronque en une cle voisine plausible : un compteur faux est pire qu'un compteur nomme.
      const btnRawParam = url.searchParams.get('btn') || 'unknown';
      const btn = /^[A-Za-z0-9 :._-]{1,32}$/.test(btnRawParam) ? btnRawParam : 'unknown';
      const today = new Date().toISOString().slice(0, 10);
      const prefix = `stats:clicks:${page}`;
      if (method === 'POST') {
        const totalRaw = await env.PRO_KV.get(`${prefix}:total`);
        const todayRaw = await env.PRO_KV.get(`${prefix}:${today}`);
        const btnRaw = await env.PRO_KV.get(`${prefix}:btn:${btn}:total`);
        let total = parseInt(totalRaw) || 0;
        let todayCount = parseInt(todayRaw) || 0;
        let btnTotal = parseInt(btnRaw) || 0;
        // Only count real (non-bot) clicks — see isBotUA().
        if (!isBotUA(request.headers.get('user-agent') || '')) {
          total++;
          todayCount++;
          btnTotal++;
          ctx.waitUntil(Promise.all([
            env.PRO_KV.put(`${prefix}:total`, String(total)),
            env.PRO_KV.put(`${prefix}:${today}`, String(todayCount), { expirationTtl: 90 * 86400 }),
            env.PRO_KV.put(`${prefix}:btn:${btn}:total`, String(btnTotal)),
          ]));
        }
        return json({ page, btn, total, today: todayCount });
      }
      // GET: return all click stats
      const erreurs = [];
      const bouton = async nom => {
        try { return await env.PRO_KV.get(`${prefix}:btn:${nom}:total`); }
        catch {
          if (!erreurs.includes('by_btn')) erreurs.push('by_btn');
          return null;
        }
      };
      const [totalRaw, todayRaw, heroRaw, pricingRaw, navRaw, ctaRaw, stickyRaw] = await Promise.all([
        env.PRO_KV.get(`${prefix}:total`),
        env.PRO_KV.get(`${prefix}:${today}`),
        bouton('hero'),
        bouton('pricing'),
        bouton('nav'),
        bouton('cta'),
        bouton('sticky'),
      ]);
      // v1.14.0 ADDITIF : ventilation COMPLÈTE par bouton via KV.list (funnel dashboards, ex se7).
      // Les 5 clés fixes ci-dessus sont conservées pour compat. Non bloquant si la list échoue.
      // Le btn peut contenir des ':' (ex 'f:demo', 'out:DictoKey') → on retire le préfixe et le suffixe ':total'.
      const by_btn_all = {};
      try {
        const listPrefix = `${prefix}:btn:`;
        let cursor;
        do {
          const res = await env.PRO_KV.list({ prefix: listPrefix, cursor });
          await Promise.all(res.keys.map(async (k) => {
            const name = k.name.slice(listPrefix.length).replace(/:total$/, '');
            if (name) {
              const val = await env.PRO_KV.get(k.name);
              by_btn_all[name] = parseInt(val) || 0;
              if (!/^\d+$/.test(val) && !erreurs.includes('by_btn_all')) erreurs.push('by_btn_all');
            }
          }));
          cursor = res.list_complete ? null : res.cursor;
        } while (cursor);
      } catch (e) { if (!erreurs.includes('by_btn_all')) erreurs.push('by_btn_all'); }
      return json({
        page, total: parseInt(totalRaw) || 0, today: parseInt(todayRaw) || 0,
        by_btn: {
          hero: parseInt(heroRaw) || 0,
          pricing: parseInt(pricingRaw) || 0,
          nav: parseInt(navRaw) || 0,
          cta: parseInt(ctaRaw) || 0,
          sticky: parseInt(stickyRaw) || 0,
        },
        by_btn_all, erreurs,
      });
    }


    if (path === '/webhook/polar' && method === 'POST') {
      return handlePolarWebhook(request, env, ctx);
    }

    // ── Email activation ──────────────────────────────────────────────────

    if (path === '/api/activate' && method === 'POST') {
      return handleActivate(request, env);
    }

    // ── /config — validates pro key and returns available APIs ────────────

    if (path === '/config') {
      const proKey = request.headers.get('X-Pro-Key') || request.headers.get('Authorization')?.replace('Bearer ', '');
      if (!proKey) return err('X-Pro-Key required', 401);
      // v1.33.0 - une clé qui EXISTE dit pourquoi elle est refusée (expirée / annulée) ; une clé inconnue reste « Invalid key ».
      const { statut, data: proData } = await statutCle(proKey, env);
      if (statut === 'expired') return json({ error: 'This key expired.', code: 'expired', expiresAt: proData.expiresAt || null }, 403);
      if (statut === 'revoked') return json({ error: 'This key was cancelled.', code: 'revoked' }, 403);
      if (statut !== 'ok') return err('Invalid key', 403);
      // Check which API keys are configured -- v1.28.0 (05/10) : un list() des NOMS (+ secrets wrangler) au lieu de
      // 5 lectures de VALEURS en serie. Sur la gateway principale, une seule cle se lisait en 5 s au datacenter CDG
      // et faisait passer la LED de connexion au rouge ; /config n'a besoin que de savoir si la cle existe.
      const apiNames = ['GEMINI', 'GROQ', 'ASSEMBLYAI', 'DEEPSEEK', 'AZURE'];
      const noms = new Set((await env.PRO_KV.list({ prefix: 'apikey:' })).keys.map(k => k.name));
      const apis = apiNames.filter(name => noms.has(`apikey:${name}_KEY`) || env[name + '_KEY']);
      const mk = monthKey();
      const monthly = (proData.monthlyUsage && proData.monthlyUsage[mk]) || { transcriptions: 0, translations: 0 };
      const limits = PLAN_LIMITS[proData.plan] || PLAN_LIMITS.pro;
      // v1.33.0 - ADDITIF : `expires_at` partout ; `trial` pour une clé `try` ; `pack` pour une clé pack. Pour `pro`
      // et `trial`, les champs d'avant (`apis`, `plan`, `monthlyUsage`, `limits`, `hours`) sont identiques.
      const essai = proData.plan === 'try' ? etatEssai(await lireEssaiSec(env.PRO_KV, proKey)) : undefined;
      const pack = proData.lsStatus === 'pack' ? { valid_until: proData.expiresAt || null } : undefined;
      return json({
        apis, plan: proData.plan, monthlyUsage: monthly, limits, hours: etatAffiche(proData.plan, await lireHeures(env.PRO_KV, proKey)),
        expires_at: proData.expiresAt || null,
        ...(essai ? { trial: essai } : {}),
        ...(pack ? { pack } : {}),
      });
    }

    // ── Admin routes ──────────────────────────────────────────────────────

    if (path.startsWith('/admin/')) {
      if (!checkAdmin(request, env)) return err('Unauthorized', 401);

      // v1.26.0 - interrupteur de moteur STT de SubWhisper Pro (onglet Moteurs du dashboard)
      if (path === '/admin/stt-engine' && (method === 'GET' || method === 'POST')) {
        if (method === 'POST' && url.searchParams.get('reprendre') === '1') {
          const corps = await request.json().catch(() => null);
          const resultat = await reprendre(env.PRO_KV, corps?.coupure_id);
          return json(resultat, resultat.ok ? 200 : 409);
        }
        const app = appDemandee(url);
        if (!app) return json({ error: 'app inconnue', apps: Object.keys(APPS_STT) }, 400);
        if (method === 'GET') {
          const moteur = await etatMoteur(env.PRO_KV, app);
          const ms = Date.now();
          const garde = await etatGarde(env.PRO_KV, ms, ['swp']);
          const sante = await lireSante(env.PRO_KV, garde, ms);
          return json({ ok: true, ...moteur, garde, sante });
        }
        let corps = null; try { corps = await request.json(); } catch { /* 400 plus bas */ }
        const r = await basculer(env.PRO_KV, app, corps);
        return json(r.body, r.status);
      }

      // v1.29.0 (P8) - cout des transcriptions de SubWhisper Pro, par jour (Paris) et par moteur
      if (path === '/admin/stt-cout' && method === 'GET') {
        return json(await lireCouts(env.PRO_KV, ['swp'], Date.now(), {
          producteurs: { swp: 'swp' },
          appSante: () => 'swp',
          facturable: e => !!e.moteur && e.statut_initial === 200 && ['succes', 'indetermines'].includes(e.issue),
        }));
      }

      // Set API key
      if (path === '/admin/keys/set' && method === 'POST') {
        const body = await request.json();
        if (!body.name || !body.value) return err('name and value required');
        await env.PRO_KV.put(`apikey:${body.name}`, body.value);
        return json({ ok: true, key: body.name });
      }

      // List API keys
      if (path === '/admin/keys/list') {
        const keys = ['GEMINI_KEY', 'GROQ_KEY', 'ASSEMBLYAI_KEY', 'DEEPSEEK_KEY', 'AZURE_KEY'];
        const result = {};
        for (const k of keys) {
          const v = await env.PRO_KV.get(`apikey:${k}`);
          result[k] = v ? '***' + v.slice(-4) : null;
        }
        return json(result);
      }

      // Create pro user
      if (path === '/admin/pro/create' && method === 'POST') {
        const body = await request.json();
        if (!body.email) return err('email required');
        const app = body.app || 'swp';
        const key = generateProKey(app);
        const data = {
          email: body.email,
          app,
          plan: body.plan || 'pro',
          created: new Date().toISOString(),
          usage: { transcriptions: 0, translations: 0 },
          monthlyUsage: {},
          revoked: false,
        };
        // v1.33.0 - gestes admin des deux nouvelles offres. `plan:'try'` = essai gratuit sans carte : 7 jours FORCÉS
        // (expiresIn / expiresAt ignorés), mêmes étiquettes que POST /api/trial. `plan:'pro'` + `lsStatus:'pack'` =
        // pack 30 jours : `expiresIn` en jours (30 par défaut), pas d'abonnement.
        const estPack = body.lsStatus === 'pack';
        if (data.plan === 'try') {
          data.source = 'trial-free';
          data.lsStatus = 'on_trial';
          data.expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
        } else if (estPack) {
          data.plan = 'pro';
          data.lsStatus = 'pack';
          data.source = 'polar';
          const jours = Number.isFinite(Number(body.expiresIn)) && Number(body.expiresIn) > 0 ? Number(body.expiresIn) : 30;
          data.expiresAt = new Date(Date.now() + jours * 86400 * 1000).toISOString();
        } else {
          // Optional expiration (e.g. for trial keys): body.expiresIn (days) or body.expiresAt (ISO)
          if (body.expiresAt) data.expiresAt = body.expiresAt;
          else if (body.expiresIn) {
            const exp = new Date();
            exp.setDate(exp.getDate() + body.expiresIn);
            data.expiresAt = exp.toISOString();
          }
        }
        await env.PRO_KV.put(`pro:${key}`, JSON.stringify(data));
        await env.PRO_KV.put(`email:${app}:${body.email.toLowerCase()}`, key);
        return json({ ok: true, key, ...data });
      }

      // v1.33.0 - Interrupteurs nommés, sans passer par wrangler. DEUX noms, pas un de plus : cette route écrit
      // `cfg:<name>`, et `cfg:` porte aussi les jetons Polar (api_key, webhook_secret) — un `name` libre serait
      // un moyen de les écraser. Valeur vide = interrupteur retiré.
      if (path === '/admin/cfg/set' && method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body || typeof body.name !== 'string' || !CFG_AUTORISES.has(body.name)) {
          return err(`name not allowed (allowed: ${[...CFG_AUTORISES].join(', ')})`, 400);
        }
        const value = body.value === undefined || body.value === null ? '' : String(body.value);
        if (body.name === 'plafond_mensuel' && value !== '' && value !== 'on' && !value.startsWith('test:')) {
          return err('plafond_mensuel: value must be "on", "test:<key>" or empty (off)', 400);
        }
        if (value === '') await env.PRO_KV.delete(`cfg:${body.name}`);
        else await env.PRO_KV.put(`cfg:${body.name}`, value);
        return json({ ok: true, name: body.name, value: value === '' ? null : value });
      }

      // List pro users
      if (path === '/admin/pro/list') {
        const list = await env.PRO_KV.list({ prefix: 'pro:' });
        const users = [];
        for (const k of list.keys) {
          const data = await env.PRO_KV.get(k.name, 'json');
          users.push({ key: k.name.replace('pro:', ''), ...data });
        }
        return json({ users, count: users.length });
      }

      // Reset/set monthly usage for a pro key (geste commercial, debug)
      if (path === '/admin/pro/reset-usage' && method === 'POST') {
        const body = await request.json();
        if (!body.key) return err('key required');
        const data = await env.PRO_KV.get(`pro:${body.key}`, 'json');
        if (!data) return err('Key not found', 404);
        const mk = body.month || monthKey();
        const transcriptions = Number.isFinite(body.transcriptions) ? body.transcriptions : 0;
        const translations = Number.isFinite(body.translations) ? body.translations : 0;
        data.monthlyUsage = data.monthlyUsage || {};
        const previous = data.monthlyUsage[mk] || { transcriptions: 0, translations: 0 };
        data.monthlyUsage[mk] = { transcriptions, translations };
        await env.PRO_KV.put(`pro:${body.key}`, JSON.stringify(data));
        return json({ ok: true, key: body.key, month: mk, previous, current: data.monthlyUsage[mk] });
      }

      // Revoke pro key
      if (path === '/admin/pro/revoke' && method === 'POST') {
        const body = await request.json();
        if (!body.key) return err('key required');
        const data = await env.PRO_KV.get(`pro:${body.key}`, 'json');
        if (!data) return err('Key not found', 404);
        data.revoked = true;
        await env.PRO_KV.put(`pro:${body.key}`, JSON.stringify(data));
        return json({ ok: true, revoked: body.key });
      }


      // Test activation email delivery — bypasses LS webhook signature, calls
      // sendActivationEmail directly so we can validate the real subscription_created
      // path end-to-end without creating a real LS sub. Admin only.
      if (path === '/admin/test-activation-email' && method === 'POST') {
        const body = await request.json();
        if (!body.email) return err('email required');
        const result = await sendActivationEmail({
          email: body.email,
          key: body.key || 'swp_TEST_ADMIN_DELIVERY_KEY',
          plan: body.plan || 'trial',
          trialEndsAt: body.trialEndsAt || new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString(),
          app: body.app || 'swp',
          env,
        });
        return json({ ok: true, result });
      }

      // SWP-only overview (monitoring dashboard)
      // v1.23.0 - Verite sur les abonnements Polar, a la demande. Equivalent du
      // /admin/swp/sync-ls-status de l'ere LemonSqueezy : le webhook tient l'etat en
      // temps reel, ceci REPARE l'historique (evenement perdu, arrive avant la cle,
      // ou statut seulement suppose). Bearer admin, pas de body.
      if (path === '/admin/swp/sync-polar-status' && method === 'POST') {
        const token = await env.PRO_KV.get('cfg:polar_api_key');
        if (!token) return err('cfg:polar_api_key missing', 503);
        const list = await env.PRO_KV.list({ prefix: 'pro:' });
        const results = [];
        for (const k of list.keys) {
          const d = await env.PRO_KV.get(k.name, 'json');
          if (!d || d.app !== 'swp' || d.source !== 'polar' || !d.subscriptionId) continue;
          const before = d.lsStatus || null;
          const res = await fetch(`https://api.polar.sh/v1/subscriptions/${d.subscriptionId}`, {
            headers: { Authorization: `Bearer ${token}`, 'Polar-Version': POLAR_VERSION },
          });
          if (res.status === 404) {
            // Abonnement introuvable chez Polar : cle orpheline. On le DIT, on ne
            // revoque pas tout seul - une revocation se decide, elle ne se devine pas.
            d.lsStatus = 'not_found';
            delete d.lsStatusAssumed;
            d.lsStatusCheckedAt = new Date().toISOString();
            await env.PRO_KV.put(k.name, JSON.stringify(d));
            results.push({ email: d.email, before, after: 'not_found' });
            continue;
          }
          if (!res.ok) {
            results.push({ email: d.email, before, after: null, error: `http_${res.status}` });
            continue;
          }
          const s = await res.json().catch(() => ({}));
          const internal = POLAR_STATUS_TO_INTERNAL[String(s.status || '')] || null;
          appliquerAbonnement(d, s, internal);
          if (!internal && s.status) {
            console.log(`[polar] unknown subscription status "${s.status}" - state kept`);
          }
          if (s.started_at) d.startedAt = s.started_at;
          if (typeof s.amount === 'number') d.amountCents = s.amount;
          if (s.currency) d.currency = s.currency;
          d.lsStatusCheckedAt = new Date().toISOString();
          await env.PRO_KV.put(k.name, JSON.stringify(d));
          results.push({
            email: d.email, before, after: d.lsStatus, rawStatus: s.status || null,
            cancelAtPeriodEnd: !!d.cancelAtPeriodEnd, endsAt: d.endsAt || null,
            amountCents: d.amountCents ?? null, currency: d.currency || null,
          });
        }
        return json({ ok: true, checked: results.length, results });
      }

      if (path === '/admin/swp/overview' && method === 'GET') {
        const list = await env.PRO_KV.list({ prefix: 'pro:' });
        const mk = monthKey();
        const today = new Date().toISOString().slice(0, 10);
        let total = 0, trial = 0, pro = 0, revoked = 0;
        // v1.5.5 — usage_this_month now counts ALL keys (revoked included) so the real
        // monthly API consumption / cost is visible even after a key is revoked (abuse, churn).
        // usage_this_month_active keeps the non-revoked-only view for "current active load".
        let mTranscriptions = 0, mTranslations = 0;
        let mTranscriptionsActive = 0, mTranslationsActive = 0;
        const customers = [];
        for (const k of list.keys) {
          const data = await env.PRO_KV.get(k.name, 'json');
          if (!data) continue;
          const keyName = k.name.replace('pro:', '');
          const isSwp = data.app === 'swp' || (!data.app && keyName.startsWith('swp_'));
          if (!isSwp) continue;
          total++;
          if (data.revoked) revoked++;
          else if (data.plan === 'trial') trial++;
          else if (data.plan === 'pro') pro++;
          const monthly = (data.monthlyUsage && data.monthlyUsage[mk]) || { transcriptions: 0, translations: 0 };
          mTranscriptions += monthly.transcriptions || 0;
          mTranslations += monthly.translations || 0;
          if (!data.revoked) {
            mTranscriptionsActive += monthly.transcriptions || 0;
            mTranslationsActive += monthly.translations || 0;
          }
          customers.push({
            key: keyName,
            email: data.email,
            plan: data.plan,
            revoked: !!data.revoked,
            created: data.created || null,
            expiresAt: data.expiresAt || null,
            lastUsed: data.lastUsed || null,
            subscriptionId: data.subscriptionId || null,
            lsStatus: data.lsStatus || null, // v1.6.0 — real LS status for honest payer/MRR classification
            lsStatusCheckedAt: data.lsStatusCheckedAt || null,
            // v1.23.0 — « active » constate ou seulement suppose ? Un dashboard qui
            // ne peut pas faire la difference finit par annoncer un MRR invente.
            lsStatusAssumed: !!data.lsStatusAssumed,
            cancelAtPeriodEnd: !!data.cancelAtPeriodEnd,
            renewsAt: data.renewsAt || null,
            endsAt: data.endsAt || null,
            amountCents: data.amountCents ?? null,
            currency: data.currency || null,
            emailNormalized: normalizeEmail(data.email),
            usageMonth: monthly,
            usageTotal: data.usage || { transcriptions: 0, translations: 0 },
          });
        }
        customers.sort((a, b) => {
          const ka = a.lastUsed || a.created || '';
          const kb = b.lastUsed || b.created || '';
          return kb.localeCompare(ka);
        });

        // v1.23.0 — Comptes multiples. Deux signaux, aucun bloquant :
        //   • meme adresse une fois normalisee (alias +tag, points, googlemail)
        //   • meme empreinte reseau au premier appel (hachee, l'IP n'est pas stockee)
        // Le cas du 30/08 (deux essais le meme jour) n'aurait ete vu QUE par le
        // second : `@me.com` et `@googlemail.com` sont deux adresses reellement
        // distinctes. Un seul des deux signaux ne suffit donc pas.
        const fpList = await env.PRO_KV.list({ prefix: 'fp:' });
        const fpByKey = {};
        for (const f of fpList.keys) {
          const v = await env.PRO_KV.get(f.name, 'json');
          if (v && v.ipHash) fpByKey[f.name.replace('fp:', '')] = v.ipHash;
        }
        for (const c of customers) c.ipHash = fpByKey[c.key] || null;

        const groupBy = (field) => {
          const buckets = {};
          for (const c of customers) {
            const v = c[field];
            if (!v) continue;
            (buckets[v] = buckets[v] || []).push(c);
          }
          return Object.entries(buckets)
            .filter(([, arr]) => arr.length > 1)
            .map(([value, arr]) => ({
              value,
              emails: arr.map((c) => c.email),
              keys: arr.map((c) => c.key),
              plans: arr.map((c) => c.plan),
              created: arr.map((c) => c.created),
              usage: arr.map((c) => c.usageTotal),
            }));
        };
        const duplicateSuspects = {
          by_normalized_email: groupBy('emailNormalized'),
          by_ip_hash: groupBy('ipHash'),
        };
        const [visitsTotalRaw, visitsTodayRaw, plafondMensuelRaw] = await Promise.all([
          env.PRO_KV.get('stats:visits:swp:total'),
          env.PRO_KV.get(`stats:visits:swp:${today}`),
          env.PRO_KV.get('cfg:plafond_mensuel'),
        ]);
        // v1.33.0 - les deux nouvelles offres, vivantes seulement (non révoquées, non expirées). `payers_confirmed`
        // filtre `lsStatus === 'active'` : un pack (`lsStatus:'pack'`) n'y entre jamais, il est compté ici.
        const vivante = (c) => !c.revoked && !(c.expiresAt && new Date(c.expiresAt) < new Date());
        return json({
          generatedAt: new Date().toISOString(),
          month: mk,
          customers: { total, trial, pro, revoked },
          plafond_mensuel: plafondMensuelRaw || null,
          packs: customers.filter((c) => vivante(c) && c.lsStatus === 'pack').length,
          tries: customers.filter((c) => vivante(c) && c.plan === 'try').length,
          usage_this_month: { transcriptions: mTranscriptions, translations: mTranslations },
          usage_this_month_active: { transcriptions: mTranscriptionsActive, translations: mTranslationsActive },
          limits_per_plan: PLAN_LIMITS,
          // v1.23.0 — de quoi afficher un chiffre honnete cote dashboard sans
          // qu'il ait a redecouvrir la regle : un payant CONFIRME est un abonnement
          // `active`, non revoque, dont le statut n'est pas suppose.
          payers_confirmed: customers.filter((c) => !c.revoked && c.lsStatus === 'active' && !c.lsStatusAssumed).length,
          payers_unconfirmed: customers.filter((c) => !c.revoked && c.lsStatus === 'active' && c.lsStatusAssumed).length,
          cancelling: customers.filter((c) => !c.revoked && c.cancelAtPeriodEnd).length,
          duplicate_suspects: duplicateSuspects,
          site_visits: {
            total: parseInt(visitsTotalRaw) || 0,
            today: parseInt(visitsTodayRaw) || 0,
          },
          customers_list: customers,
        });
      }

      // StoryVoice-only overview (monitoring dashboard) — read-only, isolé des clés SWP/NF.
      // v1.12.0 : crédits prépayés (1 crédit = 1 caractère TTS). granted = remaining + used.
      if (path === '/admin/sv/overview' && method === 'GET') {
        const list = await env.PRO_KV.list({ prefix: 'pro:' });
        const today = new Date().toISOString().slice(0, 10);
        // Tarifs des packs (desc) — pour estimer le revenu à partir des crédits accordés
        const PACKS = [
          { credits: 3000000, eur: 64.90 },
          { credits: 1000000, eur: 24.90 },
          { credits: 300000, eur: 7.90 },
        ];
        let totalCust = 0, active = 0, revoked = 0;
        let creditsRemaining = 0, creditsUsed = 0, revenueEst = 0;
        const customers = [];
        for (const k of list.keys) {
          const data = await env.PRO_KV.get(k.name, 'json');
          if (!data) continue;
          const keyName = k.name.replace('pro:', '');
          const isSv = data.app === 'sv' || (!data.app && keyName.startsWith('sv_'));
          if (!isSv) continue;
          totalCust++;
          if (data.revoked) revoked++; else active++;
          const rem = Math.max(0, Number(data.credits || 0));
          const used = Math.max(0, Number(data.ttsCharsUsed || 0));
          const granted = rem + used;
          creditsRemaining += rem; creditsUsed += used;
          // Estimation revenu : décompose les crédits accordés en packs (greedy desc)
          let g = granted, eur = 0;
          for (const p of PACKS) { while (g >= p.credits) { g -= p.credits; eur += p.eur; } }
          if (g > 0) eur += (g / PACKS[PACKS.length - 1].credits) * PACKS[PACKS.length - 1].eur;
          revenueEst += eur;
          customers.push({
            key: keyName, email: data.email || null, plan: data.plan || 'prepaid',
            revoked: !!data.revoked, created: data.created || null, lastUsed: data.lastUsed || null,
            creditsRemaining: rem, creditsUsed: used, creditsGranted: granted,
          });
        }
        customers.sort((a, b) => String(b.lastUsed || b.created || '').localeCompare(String(a.lastUsed || a.created || '')));
        const [visTotalRaw, visTodayRaw] = await Promise.all([
          env.PRO_KV.get('stats:visits:sv:total'),
          env.PRO_KV.get(`stats:visits:sv:${today}`),
        ]);
        const visits = parseInt(visTotalRaw) || 0;
        return json({
          generatedAt: new Date().toISOString(),
          customers: { total: totalCust, active, revoked },
          credits: { remaining: creditsRemaining, used: creditsUsed, granted: creditsRemaining + creditsUsed },
          hours_listened: Math.round((creditsUsed / 90000) * 10) / 10,
          revenue_eur_est: Math.round(revenueEst * 100) / 100,
          site_visits: { total: visits, today: parseInt(visTodayRaw) || 0 },
          conversion_pct: visits > 0 ? Math.round((totalCust / visits) * 1000) / 10 : null,
          customers_list: customers,
        });
      }

      // List newsletter subscribers
      if (path === '/admin/subscribers' && method === 'GET') {
        const list = await env.PRO_KV.list({ prefix: 'subscriber:' });
        const subs = [];
        for (const key of list.keys) {
          const val = await env.PRO_KV.get(key.name, 'json');
          if (val) subs.push(val);
        }
        const count = await env.PRO_KV.get('subscribers:count');
        return json({ count: parseInt(count) || subs.length, subscribers: subs });
      }

      return err('Unknown admin route', 404);
    }

    // ── Pro API routes (require pro key) ──────────────────────────────────

    if (path.startsWith('/api/')) {
      // Extract pro key from header
      const proKey = request.headers.get('X-Pro-Key') || request.headers.get('Authorization')?.replace('Bearer ', '');

      // Verify endpoint (no key needed — used to check key validity)
      if (path === '/api/verify') {
        if (!proKey) return err('X-Pro-Key header required', 401);
        const data = await validateProKey(proKey, env);
        if (!data) return err('Invalid, expired, or revoked key', 403);
        const mk = monthKey();
        const monthly = (data.monthlyUsage && data.monthlyUsage[mk]) || { transcriptions: 0, translations: 0 };
        const limits = PLAN_LIMITS[data.plan] || PLAN_LIMITS.pro;
        return json({ valid: true, plan: data.plan, email: data.email, usage: data.usage, monthlyUsage: monthly, limits, credits: data.credits, expiresAt: data.expiresAt || null });
      }

      // ── Newsletter subscribe (no pro key needed) ───────────────────────
      if (path === '/api/subscribe' && method === 'POST') {
        return handleSubscribe(request, env);
      }

      // ── v1.33.0 : essai gratuit sans carte (no pro key needed) ─────────
      if (path === '/api/trial' && method === 'POST') {
        return handleTrial(request, env, ctx);
      }

      const journalSTT = path === '/api/groq' || (path === '/api/mai' && method === 'POST');
      const refuser = (refus, rep) => journalSTT ? suivre(ctx, env.PRO_KV, { refus }, rep) : rep;

      // All other API routes require valid pro key
      if (!proKey) return refuser('authentification', err('X-Pro-Key header required', 401));
      const proData = await validateProKey(proKey, env);
      if (!proData) return refuser('authentification', err('Invalid, expired, or revoked pro key', 403));

      // v1.23.0 - empreinte (hachee) du premier appel de la cle, pour le seul
      // monitoring des comptes multiples. Sort immediatement si deja enregistree.
      if (ctx?.waitUntil) ctx.waitUntil(recordFingerprint(proKey, request, env));

      // ── StoryVoice (sv_ keys): fully isolated prepaid-credits path. Returns BEFORE
      // any SubWhisper usage logic runs (checkUsageLimit / PLAN_LIMITS / incrementUsage). ──
      if (proKey.startsWith('sv_')) {
        const rep = handleStoryVoice(request, env, ctx, path, proKey, proData);
        return journalSTT ? suivre(ctx, env.PRO_KV, { storyVoice: true }, rep) : rep;
      }

      // v1.26.0 - moteur STT a utiliser (lu par l'app au debut d'une transcription) : ne consomme rien
      if (path === '/api/stt-engine' && method === 'GET') {
        const app = appDemandee(url);
        if (!app) return json({ error: 'app inconnue', apps: Object.keys(APPS_STT) }, 400);
        return json(await lireMoteur(env.PRO_KV, app));
      }

      // Rate limit check
      if (!await checkRateLimit(proKey, env)) {
        return refuser('limite_minute', err('Rate limit exceeded. Max 10 requests/minute.', 429));
      }

      // Determine usage type for this route
      const usageType = (path === '/api/groq' || path === '/api/mai' || path === '/api/assemblyai' || path.startsWith('/api/assemblyai/'))
        ? 'transcription' : 'translation';

      // v1.31.0 : plafond en heures, avant tout appel au fournisseur (l'upload et le suivi AssemblyAI restent permis).
      const creeAudio = path === '/api/mai' || path === '/api/groq' || ((path === '/api/assemblyai' || path.startsWith('/api/assemblyai/'))
        && method === 'POST' && !safeApiPath(request.headers.get('X-Api-Path'), '/v2/transcript').startsWith('/v2/upload'));
      if (creeAudio) {
        const refus = refusHeures(proData.plan, await lireHeures(env.PRO_KV, proKey));
        if (refus) {
          ctx.waitUntil(signalerRefus(env.PRO_KV, proKey, (t) => telegramPanne(env, t)));
          return refuser('plafond_mois', json(refus, 402));
        }
        // v1.33.0 : plafond À VIE de l'essai gratuit (10 min d'audio), toujours actif, avant tout appel fournisseur.
        if (proData.plan === 'try') {
          const refuse = refusEssai(await lireEssaiSec(env.PRO_KV, proKey));
          if (refuse) return refuser('essai', json(refuse, 402));
        }
      }

      // Check monthly usage limit
      const limitCheck = checkUsageLimit(proData, usageType);
      if (limitCheck.blocked) {
        return refuser('plafond_mois', json({ error: limitCheck.reason, usage: limitCheck.usage, limits: limitCheck.limits }, 429));
      }

      // v1.24.0 - decompte seulement sur succes du fournisseur (`relayerEtCompter`).
      // ⚠️ PAS de `await` devant les proxys : la tache de decompte doit etre enregistree AVANT
      // l'attente (client qui coupe = Worker annule, cf `relayerEtCompter`).
      // Gemini proxy
      if (path.startsWith('/api/gemini')) {
        // v1.24.1 - l'app met le modele dans l'URL (/api/gemini/v1beta/models/<modele>:generateContent)
        // et n'envoie PAS X-Api-Path. Le gateway ne lisait que l'en-tete : il ignorait donc le modele
        // demande et retombait sur son repli -- un modele retire -> 404 sur toutes les traductions
        // Gemini de SubWhisper Pro (constate 18/09/2026). On lit desormais l'URL, mais UNIQUEMENT si
        // elle a exactement la forme d'un appel de modele : tout autre suffixe garde le repli.
        // L'en-tete reste prioritaire (clients qui l'envoient deja). Banc : test/test_gemini_modele.mjs
        const suffixe = path.slice('/api/gemini'.length);
        const depuisUrl = /^\/v1(beta)?\/models\/[A-Za-z0-9._-]+:[A-Za-z]+$/.test(suffixe) ? suffixe : null;
        const apiPath = request.headers.get('X-Api-Path') || depuisUrl;
        return relayerEtCompter(proxyGemini(request, env, apiPath), proKey, 'translation', env, ctx);
      }

      // MAI proxy (v1.26.0) - meme quota et meme decompte que Groq : une tranche transcrite = une transcription
      if (path === '/api/mai' && method === 'POST') {
        const trace = {};
        const rep = relayerEtCompter(proxyMai(request, env, ctx, proKey, proData.plan, trace), proKey, 'transcription', env, ctx);
        return suivre(ctx, env.PRO_KV, trace, rep);
      }

      // Groq proxy
      if (path === '/api/groq') {
        const trace = {};
        const rep = relayerEtCompter(proxyGroq(request, env, ctx, proKey, proData.plan, trace), proKey, 'transcription', env, ctx);
        return suivre(ctx, env.PRO_KV, trace, rep);
      }

      // AssemblyAI proxy - seule la CREATION d'une transcription compte (ni l'upload, ni le suivi GET).
      // ⚠️ Critere NEGATIF (tout POST sauf /v2/upload), jamais une egalite stricte sur
      // '/v2/transcript' : `/v2/transcript?x` cree une transcription et echapperait au decompte.
      if (path === '/api/assemblyai' || path.startsWith('/api/assemblyai/')) {
        // v1.33.0 - l'essai gratuit ne passe jamais par AssemblyAI : sa durée n'alimente pas le plafond de 600 s.
        if (proData.plan === 'try') return json(refusEssai(LIMITE_ESSAI_SEC), 402);
        const cheminAAI = safeApiPath(request.headers.get('X-Api-Path'), '/v2/transcript');
        const creation = method === 'POST' && !cheminAAI.startsWith('/v2/upload');
        const repAAI = proxyAssemblyAI(request, env);
        return creation ? relayerEtCompter(repAAI, proKey, 'transcription', env, ctx) : repAAI;
      }

      // DeepSeek proxy
      if (path === '/api/deepseek') {
        return relayerEtCompter(proxyDeepSeek(request, env), proKey, 'translation', env, ctx);
      }

      // Azure Translator proxy
      if (path === '/api/azure') {
        return relayerEtCompter(proxyAzure(request, env, url), proKey, 'translation', env, ctx);
      }

      return err('Unknown API route', 404);
    }

    return err('Not found', 404);
  },
};
