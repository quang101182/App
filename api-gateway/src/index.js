/**
 * api-gateway — Cloudflare Worker v1.37
 *
 * Bindings required (wrangler.toml):
 *   env.GATEWAY_KV   — KV namespace for rate limiting, API keys, audit logs
 *
 * Secrets (wrangler secret put):
 *   WORKER_SECRET    — Bearer token for API routes
 *   ADMIN_TOKEN      — Bearer token for admin routes
 *
 * Keys stored in KV via /admin/keys/set:
 *   GEMINI_KEY, GROQ_KEY, OPENAI_KEY, DEEPL_KEY, ASSEMBLYAI_KEY
 *   DEEPSEEK_KEY, AZURE_KEY, CLAUDE_KEY, DEEPGRAM_KEY, MOONSHOT_KEY, ELEVENLABS_KEY
 *
 * Config in KV:
 *   cfg:azure:region  — Azure Translator region (e.g. "francecentral")
 *
 * Routes:
 *   POST /api/gemini/*    → Google Generative Language API
 *   POST /api/groq        → Groq OpenAI-compatible API
 *   POST /api/openai      → OpenAI API
 *   POST /api/deepl       → DeepL Translation API
 *   POST /api/assemblyai  → AssemblyAI Transcription API
 *   POST /api/deepseek    → DeepSeek API
 *   POST /api/kimi        → Moonshot AI (Kimi K2.6, OpenAI-compatible)
 *   POST /api/azure       → Azure Translator (query params forwarded)
 *   POST /api/claude      → Anthropic Claude API
 *   POST /api/deepgram/*  → Deepgram Nova-2 API (transcription + diarization)
 *   POST /api/elevenlabs/* → ElevenLabs API (TTS streaming, voices, voice clone)
 *   POST /api/music-profile/get   → Read music AI user profile from KV
 *   POST /api/music-profile/save  → Write music AI user profile to KV
 *   POST /api/send-photo           → Send base64 image to Telegram via multipart
 *   POST /api/send-video           → Send video URL to Telegram
 *   POST /admin/keys/list
 *   POST /admin/keys/set
 *   POST /admin/keys/delete
 *   POST /admin/keys/get
 *   POST /admin/keys/status
 *   GET  /health
 */

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

import { APPS_STT, MAI_CLES, estPanneMai, compterSecondes, appDemandee, lireMoteur, etatMoteur, basculer, noterPanne, alerterPanne, cibleMai }
  from './stt_moteur.js';   // v1.64 : interrupteur de moteur de transcription par app + relais MAI
import { lireSante, suivre, texteExploitable } from './stt_sante.js';
import { compterCout, coutGemini, moteurGroq, dureeWav, jourParis, lireCouts } from './stt_cout.js';   // v1.75 (P8) : coût des transcriptions

// v1.50 — route /api/glm → z.ai (Zhipu GLM, OpenAI-compatible). Cerveau swappable Jarvis (glm-4-plus).
const SCOPED_EL_MAX = 4000;   // v1.78 (17/12) : 1500 -> 4000 requetes/jour (2 fabrications Gemini en parallele : Obon complet + 3 armees, 592 pieces)
const VERSION = '1.82'; // 1.82 (22/12/2026) : PORTABLE_SECRET = code d'entrée propre au PC portable (voir checkBearer) ; le supprimer coupe le portable seul. 1.81 : Santé : vérifier l’activité non couverte après 2 h de silence.
                            // 1.80 (18/12/2026) : provenance et couverture des coûts STT par jour de Paris.
                           // 1.79 (18/12/2026) : santé des transcriptions par app et moteur, garde non prise en charge dans GET /admin/stt-engine.
                         // 1.78 (17/12/2026) : plafond du jeton ElevenLabs restreint 1500 -> 4000 requetes/jour. 1.77 (17/12/2026) : jeton RESTREINT a ElevenLabs (secret ELEVENLABS_SCOPED_SECRET) pour l'executant Gemini -- valable sur /api/elevenlabs/* SEULEMENT, plafond SCOPED_EL_MAX requetes par jour (Paris) en KV, refuse partout ailleurs (il n'est pas dans wsSecrets). Le borner limite la perte s'il fuyait chez Google. 1.76 (09/11) : POST /api/fal-queue -- file d'attente fal (deposer une demande, lire son etat / son resultat) pour les generations longues (video) que fal.run synchrone perdait en 524 au bout de 100 s ; /api/fal inchangee. 1.75 (06/10) : cout des transcriptions par app et par moteur (P8) -- un evenement KV par transcription (aucune perte en parallele), jours clos consolides, GET /admin/stt-cout lu par le dashboard (onglet Moteurs). Routes generiques /api/groq|openai|openrouter|gemini comptees quand elles transcrivent ; app = X-Stt-App > origine whisper.se7enai.com > autre. Module src/stt_cout.js (copie identique dans les 4 passerelles). 1.74 (05/10) : 1.74 (05/10) : cles d'API en cache memoire 60 s par isolat + lectures KV > 1 s tracees ('#kv-lent') -- GROQ_KEY a 5 s au datacenter CDG. 1.73 (05/10) : /config liste les NOMS de cles (1 list au lieu de 17 lectures) -- key:GROQ_KEY se lisait en 5,08 s au datacenter CDG ; journal de mesure 1.71-1.72 retire. 1.72 (05/10) : [config-timing] detaille chaque lecture lente et chaque test YouTube. 1.71 (05/10) : journal [config-timing] (auth / config / colo) pour la lenteur mobile. 1.70 (05/10) : /config rapide (lectures KV en parallele, test YouTube borne a 1,5 s, t_ms dans la reponse) -- 5,1 s depuis le reseau mobile faisait passer la LED GWY de SubWhisper au rouge. 1.69 (05/10) : alerte panne MAI seulement a la 2e panne en < 10 min (un 520 isole rattrape par le reessai alertait pour rien). 1.68 (03/10) : app `jarvis` (menu restreint MAI / Groq, defaut Groq) dans l'interrupteur du dashboard ; X-Stt-App: jarvis impute ses pannes et ses secondes a part. 1.67 (03/10) : secondes MAI facturees comptees par app (jour + mois), lues au dashboard. 1.66 (03/10) : seuls 5xx/401/403/429/reseau comptent comme panne MAI (un 400 = la requete, pas MAI). 1.65 (03/10) : /admin/stt-engine accepte aussi DASH_STT_TOKEN (jeton du dashboard, limite a cette route). 1.64 (03/10) : MAI-Transcribe-2 pour le sous-titrage -- POST /api/mai (relais Azure, compteur 60/min), GET /api/stt-engine?app=, GET|POST /admin/stt-engine?app= (interrupteur PAR APP pilote au dashboard), alerte Telegram <= 1/h sur panne MAI, AUCUNE bascule auto. Module src/stt_moteur.js.
//    // 1.63 (27/09) : retrait de la route DELETE ElevenLabs de la 1.62 -- inutile (voix de la bibliotheque utilisables sans ajout)
// v1.59 (21/09/2026) — runSoldeWatch : sondes de SOLDE pour deepseek, moonshot-kimi, runpod, piapi
// (les 4 fournisseurs rechargeables, jusque-la angles morts du cost watch). Voir la fonction.

// v1.53 — la constante CLAUDE_FALLBACK_MODEL a été SUPPRIMÉE avec le fallback silencieux
// qu'elle servait (voir proxyClaude) : le gateway ne substitue plus jamais un modèle.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin' : '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Api-Path, X-Api-Variant, X-Azure-Region, Range, X-Proxy-Cookie, X-Requested-With',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, Content-Disposition, X-Proxy-Status',
  'Access-Control-Max-Age': '86400',
};

// ── Ad domain blocklist for network-level blocking (proxy only) ──
const AD_DOMAINS = new Set([
  'doubleclick.net','googlesyndication.com','googleadservices.com','adnxs.com','pubmatic.com',
  'openx.net','criteo.com','rubiconproject.com','casalemedia.com','sizmek.com','flashtalking.com',
  'adform.net','sovrn.com','bidswitch.net','bidvertiser.com','contextweb.com','conversant.com',
  'exoclick.com','exosrv.com','propellerads.com','popads.net','popcash.net','popunder.net',
  'juicyads.com','trafficjunky.net','trafficjunky.com','trafficfactory.biz',
  'adsterra.com','adsterra.net','hilltopads.com','clickadu.com','clickaine.com',
  'pushame.com','ad-maven.com','plugrush.com','trafficstars.com','crakrevenue.com',
  'tsyndicate.com','realsrv.com','onclkds.com','onclickds.com','onclickmax.com','onclickrev.com',
  'magsrv.com','syndication.com','ero-advertising.com','trafficjunkies.com',
  'monetag.com','a-ads.com','coinzilla.com','bitmedia.io','adcash.com','richpush.net',
  'evadav.com','notifadz.com','mondiad.com','galaksion.com','clickstar.me',
  'clictune.com','linkvertise.com','shrinkme.io','lootlinks.co',
  'amazon-adsystem.com','moatads.com','quantserve.com','scorecardresearch.com',
  'histats.com','statcounter.com','hotjar.com','mouseflow.com',
  'googletagmanager.com','google-analytics.com','facebook.net',
  'spotx.tv','vungle.com','applovin.com','chartboost.com','inmobi.com','mintegral.com',
  'taboola.com','outbrain.com','mgid.com','revcontent.com','zergnet.com',
  'liveadsexchange.com','betteradsexchange.com',
]);
function isAdDomain(hostname) {
  if (!hostname) return false;
  const h = hostname.toLowerCase();
  if (AD_DOMAINS.has(h)) return true;
  // Check parent domains (e.g. sub.exoclick.com → exoclick.com)
  const parts = h.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    if (AD_DOMAINS.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

/** All recognised key names stored in KV */
const KNOWN_KEYS = ['GEMINI_KEY', 'GROQ_KEY', 'OPENAI_KEY', 'DEEPL_KEY', 'ASSEMBLYAI_KEY', 'DEEPSEEK_KEY', 'MISTRAL_KEY', 'AZURE_KEY', 'CLAUDE_KEY', 'DEEPGRAM_KEY', 'PIAPI_KEY', 'MOONSHOT_KEY', 'OPENROUTER_KEY', 'GLM_KEY', 'ELEVENLABS_KEY', 'GCPTTS_KEY', 'FAL_KEY', 'AZURE_REGION', 'WORKER_URL', 'DIAG_FOLDER_ID', 'MCP_DRIVE_URL', 'YOUTUBE_KEYS', 'STUDIO_SECRET', 'AZURE_SPEECH_KEY', 'AZURE_SPEECH_KEY_SOUSTITRES'];
// GCPTTS_KEY = clé Google Cloud DÉDIÉE à l'API Cloud Text-to-Speech (texttospeech.googleapis.com), voix Chirp 3 HD = mêmes voix que Gemini sans cap journalier. Ajoutée 15/06/2026 pour StoryVoice.

/** Rate limit: max requests per minute window */
const RL_API_MAX   = 20;
// v1.60 (22/09/2026) : Manga Studio a SON compteur, a 60/min. Au partage des 20/min avec tout le PC, le reperage des
// personnages d'un chapitre de 49 pages (~150 appels Gemini, deja authentifies) prenait 17 min. Les autres apps
// (DictoKey & co) gardent le compteur commun et ses 20/min, inchanges. Le client se freine lui-meme a 54/min.
const RL_MANGA_MAX = 60;
// v1.64 (03/10/2026) : MAI-Transcribe-2 rend une tranche de 6 min en ~2 s : un lot de Telegramme Video
// depasserait les 20/min communs, ce que Gemini (11 s/tranche) n'atteignait jamais. Compteur propre.
const RL_MAI_MAX   = 60;
const RL_ADMIN_MAX = 10;
const RL_TTL_SEC   = 70; // KV TTL for rate-limit counters (slightly longer than 60s window)

/** Audit log TTL: 30 days in seconds */
const AUDIT_TTL_SEC = 30 * 24 * 3600;

// ─────────────────────────────────────────────────────────────────────────────
// Main fetch handler
// ─────────────────────────────────────────────────────────────────────────────

export default {
  // Le vrai routage est dans handleFetch(). Ce wrapper ne fait qu'une chose :
  // MESURER ce qui passe. Il n'a aucune logique metier, ne peut donc rien casser,
  // et journalise meme les 500 — c'est justement la qu'on veut une trace.
  async fetch(request, env, ctx) {
    const t0 = Date.now();
    const trace = {};
    let res;
    try {
      res = await handleFetch(request, env, ctx, trace);
    } catch (err) {
      console.error('[gateway] unhandled (wrapper)', err);
      res = jsonResponse({ error: 'internal server error' }, 500);
    }
    try { logCall(env, ctx, request, res, t0); } catch (e) { /* jamais bloquer sur le journal */ }
    if (trace.route) suivre(ctx, env.GATEWAY_KV, trace, res.status);
    return res;
  },

  // ── Cron : filet de securite anti-fuite pod RunPod LTX (toutes les 2 min) ──
  // Coupe tout pod ltx-gs RUNNING dont le heartbeat est perime (proxy mort / PC en veille).
  // Independant du PC de Quang -> protege meme app fermee / PC eteint.
  async scheduled(event, env, ctx) {
    // Le réveil existant passe toutes les 2 min. Une seule clôture à 08 h UTC.
    const t = new Date(event.scheduledTime);
    if (t.getUTCHours() === 8 && t.getUTCMinutes() === 0) {
      ctx.waitUntil(bilanCouts(env.GATEWAY_KV).catch(() => console.error('[cron] clôture STT indisponible')));
    }
    ctx.waitUntil(runLtxReaper(env).catch(e => console.error('[ltx-reaper] scheduled error', e)));
    ctx.waitUntil(runCostWatch(env).catch(e => console.error('[cost-watch] scheduled error', e)));
    ctx.waitUntil(runSoldeWatch(env, { dryRun: env.SOLDES_DRYRUN === '1' })
      .catch(e => console.error('[solde-watch] scheduled error', e)));
  },
};

/**
 * Journal des appels — ecrit le 29/08/2026 (P4.1 de ROADMAP-securite-cles-api.md).
 *
 * POURQUOI : le 28/08, une cle volee a fait 1200 requetes en 17 minutes chez Anthropic.
 * Ce worker n'en gardait AUCUNE trace — il a fallu une heure et les analytics Cloudflare
 * pour seulement l'ecarter des suspects. Un proxy qui depense de l'argent sans journal
 * est aveugle par construction.
 *
 * POURQUOI PAS LE KV : le rate limiter y ecrit deja une fois par requete (~1900
 * ecritures/jour mesurees le 29/08). Une rafale a 16 req/s le noierait, et le KV n'est
 * pas fait pour ca. Analytics Engine encaisse le debit, ne consomme aucun quota KV, et
 * se relit en SQL.
 *
 * NE JOURNALISE JAMAIS : ni cle, ni token, ni corps de requete. Seulement QUI, QUOI,
 * QUAND, D'OU et COMBIEN. L'IP est tronquee (/24, ou /48 en IPv6) : assez pour voir
 * qu'une rafale vient d'un meme reseau, pas assez pour etre une donnee de trafic.
 */
function logCall(env, ctx, request, res, t0) {
  if (!env.GATEWAY_LOG) return;               // binding absent = silencieux, jamais d'erreur
  const url = new URL(request.url);
  const p = url.pathname;
  // Le bruit de fond n'apprend rien et couterait des points de donnees : /health est
  // appele par toutes les LED de statut des apps, le cron s'auto-declenche.
  if (p === '/health' || p === '/favicon.ico') return;

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ipNet = ip.includes(':')
    ? ip.split(':').slice(0, 3).join(':') + '::/48'
    : ip.split('.').slice(0, 3).join('.') + '.0/24';

  // 'route' = le prefixe stable, pas le chemin complet : /api/claude/v1/messages
  // et /api/claude/v1/models doivent s'agreger ensemble pour qu'une courbe ait du sens.
  const seg = p.split('/').filter(Boolean);
  const route = seg.length >= 2 ? '/' + seg[0] + '/' + seg[1] : p;

  ctx.waitUntil(Promise.resolve().then(() => {
    env.GATEWAY_LOG.writeDataPoint({
      blobs: [
        route,                                                  // 1 /api/claude, /proxy...
        request.method,                                         // 2
        String(res.status),                                     // 3
        (request.headers.get('Origin') || '(aucune)').slice(0, 80),   // 4 quelle app appelle
        (request.headers.get('CF-IPCountry') || '??'),                // 5 d'ou
        ipNet,                                                  // 6 reseau, jamais l'IP exacte
        (request.headers.get('User-Agent') || '').slice(0, 120),      // 7
        p.slice(0, 120),                                        // 8 chemin complet (diagnostic)
      ],
      doubles: [
        Date.now() - t0,                                        // 1 duree ms
        res.status >= 400 ? 1 : 0,                              // 2 erreur ? (somme = nb erreurs)
        res.status === 401 || res.status === 403 ? 1 : 0,        // 3 refus d'auth : le signal d'une cle qui traine
      ],
      indexes: [route.slice(0, 32)],                            // echantillonnage groupe par route
    });
  }));
}

async function handleFetch(request, env, ctx, trace) {
  {
    const url    = new URL(request.url);
    const method = request.method.toUpperCase();
    const path   = url.pathname;

    // CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // ── Health (no auth) ──────────────────────────────────────────────────
      if (method === 'GET' && path === '/health') {
        return handleHealth();
      }

      // ── Page counter (no auth, public) ─────────────────────────────────────
      if (method === 'GET' && path === '/api/counter') {
        const site = url.searchParams.get('site') || 'default';
        const key = `counter:${site}`;
        const current = parseInt(await env.GATEWAY_KV.get(key) || '0');
        const next = current + 1;
        ctx.waitUntil(env.GATEWAY_KV.put(key, String(next)));
        return new Response(JSON.stringify({ count: next }), {
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }

      // ── Config (auth: WORKER_SECRET) ──────────────────────────────────────
      if (method === 'GET' && path === '/config') {
        const authErr = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        if (authErr) return authErr;
        return await handleConfig(env);
      }

      // ── Studio secret (auth: WORKER_SECRET) ───────────────────────────────
      // Jarvis récupère STUDIO_SECRET depuis le KV (jamais stocké en clair sur son
      // disque) pour piloter le proxy Generate Studio local (/start ComfyUI).
      if (method === 'GET' && path === '/api/studio-secret') {
        const authErr = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        if (authErr) return authErr;
        // Worker Secret en priorité (comme les autres clés du gateway), fallback KV.
        const secret = env.STUDIO_SECRET || (await kvGetKey(env, 'STUDIO_SECRET')) || '';
        return jsonResponse({ secret });
      }

      // ── Telegram media routes (dual auth: WORKER_SECRET or ADMIN_TOKEN) ──
      if (method === 'POST' && (path === '/api/send-photo' || path === '/api/send-video' || path === '/api/send-video-openai')) {
        const authWS = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        const authAT = authWS ? await checkBearer(request, env.ADMIN_TOKEN, 'ADMIN_TOKEN') : null;
        if (authWS && authAT) return authWS; // both failed → unauthorized
        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const rlErr = await checkRateLimit(env, ctx, 'api', ip, RL_API_MAX);
        if (rlErr) return rlErr;
        if (path === '/api/send-photo') return await handleSendPhoto(request, env);
        if (path === '/api/send-video') return await handleSendVideo(request, env);
        if (path === '/api/send-video-openai') return await handleSendVideoOpenAI(request, env);
      }

      // ── v1.77 : jeton RESTREINT à ElevenLabs (exécutant Gemini, 17/12/2026) ─────────
      // Accepté UNIQUEMENT ici ; il n'est pas dans wsSecrets(), donc toute autre route le refuse.
      // Plafond journalier : borne la perte si le jeton fuyait (il passe par un agent de Google).
      if ((method === 'GET' || method === 'POST') && path.startsWith('/api/elevenlabs') && env.ELEVENLABS_SCOPED_SECRET) {
        const authH = request.headers.get('Authorization') ?? '';
        const tok = authH.startsWith('Bearer ') ? authH.slice(7) : '';
        if (tok && await timingSafeEqual(tok, env.ELEVENLABS_SCOPED_SECRET)) {
          const jour = new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
          const cle = `scoped_el:${jour}`;
          const n = parseInt((await env.GATEWAY_KV.get(cle)) || '0', 10);
          if (n >= SCOPED_EL_MAX) return jsonResponse({ error: 'plafond journalier du jeton ElevenLabs restreint atteint', max: SCOPED_EL_MAX }, 429);
          ctx.waitUntil(env.GATEWAY_KV.put(cle, String(n + 1), { expirationTtl: 3 * 86400 }));
          return await proxyElevenlabs(request, env, path);
        }
      }

      // ── Read-only GET passthrough (ElevenLabs : voices, user, subscription, models) ──
      // v1.42 — ElevenLabs expose ces infos en GET ; le bloc POST plus bas ne les routait pas.
      if (method === 'GET' && path.startsWith('/api/elevenlabs')) {
        const authErr = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        if (authErr) return authErr;
        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const rlErr = await checkRateLimit(env, ctx, 'api', ip, RL_API_MAX);
        if (rlErr) return rlErr;
        return await proxyElevenlabs(request, env, path);
      }

      // ── v1.64 : moteur de transcription en vigueur pour une app (lu par SubWhisper / Telegramme Video) ──
      if (method === 'GET' && path === '/api/stt-engine') {
        const authErr = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        if (authErr) return authErr;
        const app = appDemandee(url);
        if (!app) return jsonResponse({ error: 'app inconnue', apps: Object.keys(APPS_STT) }, 400);
        return jsonResponse(await lireMoteur(env.GATEWAY_KV, app), 200, { 'Cache-Control': 'no-store' });
      }

      // ── v1.64 : interrupteur pilote depuis le dashboard (GET = etat, POST = bascule). Le bloc admin
      //    plus bas est POST-only : le GET de lecture doit passer ici. Auth ADMIN_TOKEN comme tout /admin/. ──
      if ((method === 'GET' || method === 'POST') && path === '/admin/stt-engine') {
        // v1.65 : DASH_STT_TOKEN = jeton du dashboard (injecte par le worker se7enai-dash derriere Access),
        // valable sur CETTE route seulement -- le dashboard n'a pas besoin de l'ADMIN_TOKEN complet (/admin/keys/get).
        const authErr = await checkBearer(request, [env.ADMIN_TOKEN, env.DASH_STT_TOKEN], 'ADMIN_TOKEN');
        if (authErr) return authErr;
        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const rlErr = await checkRateLimit(env, ctx, 'adm', ip, RL_ADMIN_MAX);
        if (rlErr) return rlErr;
        const app = appDemandee(url);
        if (!app) return jsonResponse({ error: 'app inconnue', apps: Object.keys(APPS_STT) }, 400);
        if (method === 'GET') {
          const moteur = await etatMoteur(env.GATEWAY_KV, app);
          const garde = { prise_en_charge: false, reprise_possible: false, portee: [],
            raison: 'aucun coupe-circuit de volume sur cette passerelle' };
          const sante = await lireSante(env.GATEWAY_KV, APPS_COUT);
          return jsonResponse({ ok: true, ...moteur, garde, sante }, 200, { 'Cache-Control': 'no-store' });
        }
        let corps = null; try { corps = await request.json(); } catch { /* corps invalide -> 400 plus bas */ }
        const r = await basculer(env.GATEWAY_KV, app, corps);
        return jsonResponse(r.body, r.status);
      }

      // ── v1.75 (P8) : coût des transcriptions, par jour (Paris), par app et par moteur. Même jeton que l'interrupteur. ──
      if (method === 'GET' && path === '/admin/stt-cout') {
        const authErr = await checkBearer(request, [env.ADMIN_TOKEN, env.DASH_STT_TOKEN], 'ADMIN_TOKEN');
        if (authErr) return authErr;
        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const rlErr = await checkRateLimit(env, ctx, 'adm', ip, RL_ADMIN_MAX);
        if (rlErr) return rlErr;
        return jsonResponse(await bilanCouts(env.GATEWAY_KV), 200, { 'Cache-Control': 'no-store' });
      }

      // ── LTX heartbeat (auth WORKER_SECRET, PAS de rate limit) ───────────────
      // Le proxy local poste ici toutes les 30s tant qu'il gère un pod ltx-gs. Tant que ce
      // heartbeat est frais, le cron scheduled() ne coupe PAS (session active). Hors rate limit
      // exprès : un 429 périmerait le heartbeat -> le cron tuerait un pod en cours d'usage.
      if (method === 'POST' && path === '/api/ltx_heartbeat') {
        const authErr = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        if (authErr) return authErr;
        return await handleLtxHeartbeat(request, env);
      }

      // ── API routes ────────────────────────────────────────────────────────
      if (method === 'POST' && path.startsWith('/api/')) {
        // Même périmètre avant les refus et au relais. Aucun accès KV pour préparer le journal.
        const mai = path === '/api/mai';
        trace.route = mai ? 'mai2' : routeStt(request, path);
        if (trace.route) {
          const h = (request.headers.get('X-Stt-App') || '').toLowerCase();
          const entete = Object.hasOwn(APPS_STT, h);
          trace.plateforme = mai ? (entete ? h : 'soustitrage') : appStt(request);
          trace.attribution = entete ? 'entete' : trace.plateforme === 'soustitrage' && !mai ? 'origine' : 'defaut';
        }
        const authErr = await checkBearer(request, wsSecrets(env), 'WORKER_SECRET', env);
        if (authErr) { trace.refus = 'authentification'; return authErr; }

        // Rate limit (fire-and-forget counter update)
        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const manga = (request.headers.get('User-Agent') || '').startsWith('manga-studio/');     // v1.60
        const categorie = mai ? 'mai' : (manga ? 'mgs' : 'api');
        const rlErr = await checkRateLimit(env, ctx, categorie, ip,
                                           mai ? RL_MAI_MAX : (manga ? RL_MANGA_MAX : RL_API_MAX));
        if (rlErr) {
          trace.refus = 'limite_minute';
          trace.categorie = categorie;
          return rlErr;
        }

        // Dispatch to the right upstream
        // v1.75 (P8) : les 4 routes qui peuvent transcrire passent par avecCoutStt (comptage du coût, sans effet sur la réponse)
        if (path.startsWith('/api/gemini'))   return await avecCoutStt(request, env, ctx, trace, () => proxyGemini(request, env, path, trace));
        if (path.startsWith('/api/gcptts'))   return await proxyGcpTts(request, env, path);
        if (path === '/api/groq')             return await avecCoutStt(request, env, ctx, trace, () => proxyGroq(request, env, trace));
        if (path === '/api/tavily')           return await proxyTavily(request, env);
        if (path === '/api/openai')           return await avecCoutStt(request, env, ctx, trace, () => proxyOpenai(request, env, trace));
        if (path === '/api/fal')              return await proxyFal(request, env);
        if (path === '/api/fal-queue')        return await proxyFalQueue(request, env);
        if (path === '/api/deepl')            return await proxyDeepl(request, env);
        if (path === '/api/assemblyai')       return await proxyAssemblyai(request, env);
        if (path === '/api/deepseek')         return await proxyDeepSeek(request, env);
        if (path === '/api/mistral')          return await proxyMistral(request, env);
        if (path === '/api/kimi')             return await proxyMoonshot(request, env);
        if (path === '/api/openrouter')       return await avecCoutStt(request, env, ctx, trace, () => proxyOpenRouter(request, env, trace));
        if (path === '/api/glm')              return await proxyGLM(request, env);
        if (path === '/api/azure')            return await proxyAzure(request, env, url);
        if (path === '/api/mai')              return await proxyMai(request, env, ctx, trace);
        if (path.startsWith('/api/claude'))   return await proxyClaude(request, env, path);
        if (path.startsWith('/api/deepgram')) return await proxyDeepgram(request, env, path);
        if (path.startsWith('/api/elevenlabs')) return await proxyElevenlabs(request, env, path);
        if (path === '/api/youtube-search')  return await proxyYoutubeSearch(request, env);
        if (path === '/api/music-profile/get')  return await handleMusicProfileGet(request, env);
        if (path === '/api/music-profile/save') return await handleMusicProfileSave(request, env);

        return jsonResponse({ error: 'unknown api route' }, 404);
      }

      // ── Admin routes ──────────────────────────────────────────────────────
      if (method === 'POST' && path.startsWith('/admin/')) {
        const authErr = await checkBearer(request, env.ADMIN_TOKEN, 'ADMIN_TOKEN');
        if (authErr) return authErr;

        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const rlErr = await checkRateLimit(env, ctx, 'adm', ip, RL_ADMIN_MAX);
        if (rlErr) return rlErr;

        if (path === '/admin/keys/list')   return await adminKeysList(env);
        if (path === '/admin/keys/set')    return await adminKeysSet(request, env, ctx, ip);
        if (path === '/admin/keys/delete') return await adminKeysDelete(request, env, ctx, ip);
        if (path === '/admin/keys/get')    return await adminKeysGet(request, env);
        if (path === '/admin/keys/status') return await adminKeysStatus(env);
        if (path === '/admin/tts' || path === '/admin/speech')  return await adminTTS(request, env);
        if (path === '/admin/send-video-base64')  return await adminSendVideoBase64(request, env);
        if (path === '/admin/tinify')  return await adminTinify(request, env);
        if (path === '/admin/proxy-get')  return await adminProxyGet(request, env);
        if (path === '/admin/sora-img2vid') return await adminSoraImg2Vid(request, env);
        if (path === '/admin/ltx-reaper') {
          // Exécution manuelle du reaper anti-fuite (test / bouton d'urgence). body {dry:true} = dry-run.
          let b = {}; try { b = await request.json(); } catch {}
          return jsonResponse(await runLtxReaper(env, { dryRun: !!b.dry }));
        }
        if (path === '/admin/tts-test')    return jsonResponse({ ok: true, test: true, ts: Date.now() });
        if (path === '/admin/tts-log') {
          // Log incoming request details to KV for debugging
          const hdrs = {};
          for (const [k,v] of request.headers.entries()) hdrs[k] = v;
          await env.GATEWAY_KV.put('debug:tts-log', JSON.stringify({ ts: Date.now(), headers: hdrs, method }));
          return await adminTTS(request, env);
        }

        return jsonResponse({ error: 'unknown admin route' }, 404);
      }

      // ── Web Proxy route (GET/POST) ─────────────────────────────────────
      if ((method === 'GET' || method === 'POST') && path === '/proxy') {
        return await handleProxy(request, env, ctx, url);
      }

      return jsonResponse({ error: 'not found' }, 404);

    } catch (err) {
      console.error('[gateway] unhandled error', err);
      return jsonResponse({ error: 'internal server error' }, 500);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /health
// ─────────────────────────────────────────────────────────────────────────────

function handleHealth() {
  return jsonResponse({ ok: true, version: VERSION, ts: Date.now() });
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /config — returns public config for connected apps
// ─────────────────────────────────────────────────────────────────────────────

async function handleConfig(env) {
  // v1.73 (05/10) : /config prenait 5,1 s a CHAQUE appel depuis le reseau mobile de Quang. Mesure (wrangler tail,
  // v1.71-1.72) : datacenter CDG, UNE seule lecture lente -- `key:GROQ_KEY`, 5,08 s pile, les 16 autres en
  // quelques ms ; MRS (PC) : tout en < 20 ms. La cle n'a rien de particulier (56 o, ni metadonnee ni expiration) :
  // c'est le cache KV de CDG. Or /config ne veut savoir QUE quelles cles existent : un seul list() des NOMS
  // suffit, plus rapide et sans lire aucun secret. SubWhisper abandonne a 8 s et passait la LED GWY au rouge.
  const t0 = Date.now();
  const apiKeys = KNOWN_KEYS.filter(k => k.endsWith('_KEY'));
  const [noms, workerUrl, diagFolder, mcpDriveUrl, ytKeysRaw, ytUsedRaw] = await Promise.all([
    env.GATEWAY_KV.list({ prefix: 'key:' }).then(l => new Set(l.keys.map(k => k.name))),
    resolveKey(env, 'WORKER_URL'),
    kvGetKey(env, 'DIAG_FOLDER_ID'),
    kvGetKey(env, 'MCP_DRIVE_URL'),
    kvGetKey(env, 'YOUTUBE_KEYS'),
    env.GATEWAY_KV.get(`ytusage:${new Date().toISOString().slice(0, 10)}`),
  ]);
  // List which API keys are configured (name only, no values)
  const apis = apiKeys.filter(k => noms.has(`key:${k}`)).map(k => k.replace('_KEY', ''));
  const tKv = Date.now() - t0;

  // YouTube server keys count (for client display) + daily usage counter
  const ytKeysCount = ytKeysRaw ? ytKeysRaw.split(',').filter(k => k.trim()).length : 0;
  const ytUsed = parseInt(ytUsedRaw || '0', 10);

  // YouTube quota health check — videos.list costs 1 unit (vs 100 for search.list).
  // Borne a 1,5 s par cle (v1.70) ; null = pas de reponse dans le delai, jamais un faux « quota epuise ».
  let ytQuotaOk = null;
  if (ytKeysRaw) {
    const testKeys = ytKeysRaw.split(',').map(k => k.trim()).filter(Boolean);
    // Test 2 keys from different positions (likely different projects)
    const toTest = [testKeys[0], testKeys[Math.floor(testKeys.length / 2)]].filter(Boolean);
    for (const tk of toTest) {
      try {
        const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(tk)}`,
                              { signal: AbortSignal.timeout(1500) });
        if (r.ok) { ytQuotaOk = true; break; }
        ytQuotaOk = false;
      } catch (_) { /* delai depasse ou reseau : on laisse l'etat precedent */ }
    }
  }

  return jsonResponse({ worker_url: workerUrl || '', apis, version: VERSION, diag_folder: diagFolder || '', mcp_drive_url: mcpDriveUrl || '',
    yt_server_keys: ytKeysCount, yt_server_used: ytUsed, yt_quota_ok: ytQuotaOk, t_ms: { kv: tKv, yt: Date.now() - t0 - tKv } });
}

// ─────────────────────────────────────────────────────────────────────────────
// API proxy handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/gemini/* → https://generativelanguage.googleapis.com
 *
 * Sub-path is extracted after /api/gemini.
 * Default path: /v1beta/models/gemini-pro:generateContent
 * Auth: ?key=GEMINI_KEY appended to upstream URL.
 */
async function proxyGemini(request, env, path, trace) {
  const apiKey = await resolveKey(env, 'GEMINI_KEY');
  if (!apiKey) trace.refus = 'configuration';
  if (!apiKey) return jsonResponse({ error: 'GEMINI_KEY not configured' }, 503);

  // Extract the sub-path after /api/gemini (may be empty or e.g. /v1beta/models/gemini-3.6-flash:generateContent)
  let subPath = path.slice('/api/gemini'.length) || '/v1beta/models/gemini-3.6-flash:generateContent';
  if (!subPath.startsWith('/')) subPath = '/' + subPath;

  const upstream = `https://generativelanguage.googleapis.com${subPath}?key=${apiKey}`;
  return proxyRequest(request, upstream, {}, trace);
}

/**
 * POST /api/gcptts/* → https://texttospeech.googleapis.com
 * Cloud Text-to-Speech (voix Chirp 3 HD = MÊMES voix que Gemini, API de PRODUCTION sans cap 100/jour du modèle preview).
 * Sub-path défaut: /v1/text:synthesize. Auth: ?key=GCPTTS_KEY (clé Google DÉDIÉE Cloud TTS). Ajoutée 15/06 pour StoryVoice.
 */
// ── OAuth compte de service (pour les modèles Gemini-TTS, qui exigent Vertex/IAM et REFUSENT la clé API) ──
// La clé SA (JSON) est en KV `key:GCPTTS_SA_JSON`. On signe un JWT RS256 → token OAuth (caché ~55 min). Ajouté v1.45 pour StoryVoice (ton sur Gemini).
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
  const raw = await env.GATEWAY_KV.get('key:GCPTTS_SA_JSON');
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

async function proxyGcpTts(request, env, path) {
  let subPath = path.slice('/api/gcptts'.length) || '/v1/text:synthesize';
  if (!subPath.startsWith('/')) subPath = '/' + subPath;
  const search = new URL(request.url).search;
  // Gemini-TTS (voice.model_name = gemini-*) → OAuth compte de service ; Chirp 3 HD → clé API (inchangé)
  let isGemini = false;
  try { const peek = await request.clone().json(); const mn = (peek && peek.voice && (peek.voice.model_name || peek.voice.modelName)) || ''; isGemini = /^gemini/i.test(mn); } catch (_) {}
  if (isGemini) {
    let token;
    try { token = await getGcpSaToken(env); } catch (e) { return jsonResponse({ error: 'GCP SA auth failed: ' + e.message }, 503); }
    const upstream = `https://texttospeech.googleapis.com${subPath}${search}`;
    return proxyRequest(request, upstream, { 'Authorization': `Bearer ${token}` });
  }
  const apiKey = await resolveKey(env, 'GCPTTS_KEY');
  if (!apiKey) return jsonResponse({ error: 'GCPTTS_KEY not configured' }, 503);
  const upstream = `https://texttospeech.googleapis.com${subPath}${search}${search ? '&' : '?'}key=${apiKey}`;
  return proxyRequest(request, upstream, {});
}

/**
 * POST /api/deepseek → https://api.deepseek.com/v1/chat/completions
 *
 * Header X-Api-Path overrides.
 * Auth: Bearer DEEPSEEK_KEY.
 */
async function proxyDeepSeek(request, env) {
  const apiKey = await resolveKey(env, 'DEEPSEEK_KEY');
  if (!apiKey) return jsonResponse({ error: 'DEEPSEEK_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/v1/chat/completions');
  const upstream = `https://api.deepseek.com${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` });
}

/**
 * POST /api/mistral → https://api.mistral.ai/v1/chat/completions
 *
 * Mistral La Plateforme API is OpenAI-compatible. Default path /v1/chat/completions.
 * Header X-Api-Path overrides (e.g. /v1/models to list available models).
 * Auth: Bearer MISTRAL_KEY.
 */
async function proxyMistral(request, env) {
  const apiKey = await resolveKey(env, 'MISTRAL_KEY');
  if (!apiKey) return jsonResponse({ error: 'MISTRAL_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/v1/chat/completions');
  const upstream = `https://api.mistral.ai${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` });
}

/**
 * POST /api/kimi → https://api.moonshot.ai/v1/chat/completions
 *
 * Moonshot API is OpenAI-compatible. Default path /v1/chat/completions.
 * Header X-Api-Path overrides (e.g. /v1/models to list available models).
 * Auth: Bearer MOONSHOT_KEY.
 */
async function proxyMoonshot(request, env) {
  const apiKey = await resolveKey(env, 'MOONSHOT_KEY');
  if (!apiKey) return jsonResponse({ error: 'MOONSHOT_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/v1/chat/completions');
  const upstream = `https://api.moonshot.ai${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` });
}

/**
 * POST /api/openrouter → https://openrouter.ai/api/v1/chat/completions
 *
 * OpenRouter is OpenAI-compatible (300+ models, incl. open-weight uncensored).
 * Default path /api/v1/chat/completions. Header X-Api-Path overrides (e.g. /api/v1/models).
 * Auth: Bearer OPENROUTER_KEY. Added v1.48.
 */
async function proxyOpenRouter(request, env, trace) {
  const apiKey = await resolveKey(env, 'OPENROUTER_KEY');
  if (!apiKey) trace.refus = 'configuration';
  if (!apiKey) return jsonResponse({ error: 'OPENROUTER_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/api/v1/chat/completions');
  const upstream = `https://openrouter.ai${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` }, trace);
}

/**
 * POST /api/glm → https://api.z.ai/api/paas/v4/chat/completions
 *
 * Zhipu GLM (z.ai) is OpenAI-compatible. Default path /api/paas/v4/chat/completions.
 * Header X-Api-Path overrides (e.g. /api/paas/v4/... for other endpoints).
 * Auth: Bearer GLM_KEY. Added v1.50 (cerveau swappable Jarvis, glm-4-plus).
 */
async function proxyGLM(request, env) {
  const apiKey = await resolveKey(env, 'GLM_KEY');
  if (!apiKey) return jsonResponse({ error: 'GLM_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/api/paas/v4/chat/completions');
  const upstream = `https://api.z.ai${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` });
}

/**
 * POST /api/claude/* → https://api.anthropic.com
 *
 * Sub-path: /api/claude → /v1/messages (default)
 * Auth: x-api-key header (Anthropic format) + anthropic-version.
 * Header X-Api-Path overrides the upstream path.
 */
async function proxyClaude(request, env, path) {
  const apiKey = await resolveKey(env, 'CLAUDE_KEY');
  if (!apiKey) return jsonResponse({ error: 'CLAUDE_KEY not configured' }, 503);

  let subPath = path.slice('/api/claude'.length) || '/v1/messages';
  if (!subPath.startsWith('/')) subPath = '/' + subPath;

  const upstream = `https://api.anthropic.com${subPath}`;

  // Anthropic uses x-api-key + anthropic-version (not Bearer)
  const body = await request.arrayBuffer();
  const forwardHeaders = new Headers();
  const contentType = request.headers.get('Content-Type');
  if (contentType) forwardHeaders.set('Content-Type', contentType);
  forwardHeaders.set('x-api-key', apiKey);
  forwardHeaders.set('anthropic-version', request.headers.get('anthropic-version') || '2023-06-01');

  // v1.57 (28/08/2026) — Les cles Anthropic emises depuis aout 2026 sont « identity-linked » :
  // sans l'en-tete anthropic-workspace-id, l'API repond 400 « ... is required when authenticating
  // with an identity-linked API key ». L'ID vit dans le KV (CLAUDE_WORKSPACE_ID) et non en dur,
  // pour qu'une rotation de workspace ne demande pas un redeploiement.
  // Un client peut le surcharger ; si rien n'est configure, on n'envoie rien (anciennes cles OK).
  const wsId = request.headers.get('anthropic-workspace-id') || await resolveKey(env, 'CLAUDE_WORKSPACE_ID');
  if (wsId) forwardHeaders.set('anthropic-workspace-id', wsId);

  let upstreamResp = await fetch(upstream, {
    method : request.method,
    headers: forwardHeaders,
    body   : body.byteLength > 0 ? body : undefined,
  });

  // v1.53 — LE FALLBACK SILENCIEUX EST SUPPRIMÉ. La v1.40 substituait ici un modèle de
  // repli et rejouait l'appel : le client recevait un 200 produit par un AUTRE modèle,
  // sans le savoir. Mandat Quang (règle stable depuis le 22/05, étendue aux moteurs LLM
  // le 08/07) : « il préfère que le système ne fonctionne plus du tout plutôt qu'un
  // fallback qui déraille ». Sur une app finement tunée, un moteur substitué en douce est
  // invisible et destructeur — pire qu'une panne franche, qui elle se voit et se répare.
  // Décision prise le 25/07/2026, au lendemain du retrait de `deepseek-chat` par DeepSeek.
  //
  // À la place : la panne reste ENTIÈRE, mais on la NOMME dans un en-tête de diagnostic,
  // pour que la cause se lise en trois secondes au lieu d'une session entière.
  let diag = null;
  if ((upstreamResp.status === 404 || upstreamResp.status === 400) && body.byteLength > 0) {
    try {
      const reqJson = JSON.parse(new TextDecoder().decode(body));
      if (reqJson && reqJson.model) {
        // ASCII pur : un en-tête HTTP est du latin-1, un tiret cadratin y arrive mojibaké.
        diag = `modele-refuse: ${reqJson.model} (HTTP ${upstreamResp.status}) - aucune bascule automatique, par choix`;
      }
    } catch (_) { /* body non-JSON → on renvoie la réponse d'origine telle quelle */ }
  }

  const respHeaders = new Headers();
  for (const h of ['content-type', 'content-length']) {
    const val = upstreamResp.headers.get(h);
    if (val) respHeaders.set(h, val);
  }
  for (const [k, v] of Object.entries(CORS_HEADERS)) respHeaders.set(k, v);
  if (diag) {
    respHeaders.set('X-Gateway-Diag', diag);
    // Sans Expose-Headers, un client NAVIGATEUR ne peut pas lire un en-tête custom :
    // le poser sans l'exposer revient à ne rien poser du tout.
    respHeaders.set('Access-Control-Expose-Headers', 'X-Gateway-Diag');
  }

  return new Response(upstreamResp.body, { status: upstreamResp.status, headers: respHeaders });
}

/**
 * POST /api/elevenlabs/* → https://api.elevenlabs.io
 *
 * Sub-path: /api/elevenlabs/v1/text-to-speech/{voice_id}/stream → /v1/text-to-speech/{voice_id}/stream
 * Default sub-path: /v1/voices (list voices for sanity check)
 * Auth: xi-api-key header (NOT Bearer).
 * Streams binary audio back (PCM/MP3 according to Accept header).
 */
async function proxyElevenlabs(request, env, path) {
  const apiKey = await resolveKey(env, 'ELEVENLABS_KEY');
  if (!apiKey) return jsonResponse({ error: 'ELEVENLABS_KEY not configured' }, 503);

  let subPath = path.slice('/api/elevenlabs'.length) || '/v1/voices';
  if (!subPath.startsWith('/')) subPath = '/' + subPath;

  // FIX v1.37: preserve query string (output_format, optimize_streaming_latency, etc.)
  // Sans ça ElevenLabs retournait MP3 par défaut malgré ?output_format=pcm_22050.
  const search = new URL(request.url).search;
  const upstream = `https://api.elevenlabs.io${subPath}${search}`;

  // Forward body (TTS POST = JSON, list voices = empty body OK)
  const body = await request.arrayBuffer();
  const forwardHeaders = new Headers();
  forwardHeaders.set('xi-api-key', apiKey);
  const contentType = request.headers.get('Content-Type');
  if (contentType) forwardHeaders.set('Content-Type', contentType);
  const accept = request.headers.get('Accept');
  if (accept) forwardHeaders.set('Accept', accept);

  const upstreamResp = await fetch(upstream, {
    method : request.method,
    headers: forwardHeaders,
    body   : body.byteLength > 0 ? body : undefined,
  });

  // Stream-friendly response (audio binary or JSON)
  const respHeaders = new Headers();
  for (const h of ['content-type', 'content-length', 'transfer-encoding']) {
    const val = upstreamResp.headers.get(h);
    if (val) respHeaders.set(h, val);
  }
  for (const [k, v] of Object.entries(CORS_HEADERS)) respHeaders.set(k, v);

  return new Response(upstreamResp.body, { status: upstreamResp.status, headers: respHeaders });
}


/**
 * POST /api/azure → https://api.cognitive.microsofttranslator.com/translate
 *
 * Query params (api-version, to, from) are forwarded as-is.
 * Region: from X-Azure-Region header, or KV key cfg:azure:region.
 * Auth: Ocp-Apim-Subscription-Key + Ocp-Apim-Subscription-Region.
 */
async function proxyAzure(request, env, parsedUrl) {
  const apiKey = await resolveKey(env, 'AZURE_KEY');
  if (!apiKey) return jsonResponse({ error: 'AZURE_KEY not configured' }, 503);

  const upstream = `https://api.cognitive.microsofttranslator.com/translate${parsedUrl.search}`;

  const region = request.headers.get('X-Azure-Region')
    || await resolveKey(env, 'AZURE_REGION')
    || '';

  const authHeaders = { 'Ocp-Apim-Subscription-Key': apiKey };
  if (region) authHeaders['Ocp-Apim-Subscription-Region'] = region;

  return proxyRequest(request, upstream, authHeaders);
}

/**
 * v1.64 — POST /api/mai → Azure Speech Fast Transcription, modele MAI-Transcribe-2.
 *
 * Corps multipart (`audio` + `definition`) relaye TEL QUEL : c'est l'app qui demande
 * `enhancedMode.modelOptions.timestamps = "word"` (sans lui MAI rend UNE phrase sans aucun timing).
 * En-tete optionnel `X-Stt-App` (defaut `soustitrage`) : a qui imputer une panne.
 * Panne (HTTP non 2xx ou reseau) : compteur + derniere erreur + alerte Telegram <= 1/h (des la 2e panne en < 10 min) avec le lien du
 * dashboard. AUCUNE bascule automatique (decision Quang 03/10, comme DictoKey) : l'app recoit l'erreur.
 */
function daterCout(trace) {
  try {
    trace.instant = Date.now();
    trace.jour = jourParis(0, trace.instant);
  } catch {}
}

async function coutStt(kv, app, trace, j, moteur, sec, { wav, inconnu, usd, fournisseur } = {}) {
  try {
    if (trace.initial !== 200) return;
    const duree = sec > 0 ? (wav ? 'wav' : 'mesuree') : 'absente';
    await compterCout(kv, app, moteur, sec, usd, trace.instant, {
      producteur: 'principale', jour: trace.jour, duree,
      source_prix: fournisseur ? 'fournisseur' : sec > 0 && moteur !== 'openrouter' ? 'bareme' : 'aucun',
      sans_texte: !texteExploitable(trace.moteur, j), modele_inconnu: !!inconnu,
    });
  } catch {}
}

async function proxyMai(request, env, ctx, trace) {
  let apiKey = null;
  for (const nom of MAI_CLES) { apiKey = await resolveKey(env, nom); if (apiKey) break; }
  if (!apiKey) trace.refus = 'configuration';
  if (!apiKey) return jsonResponse({ error: 'AZURE_SPEECH_KEY not configured' }, 503);
  const app = APPS_STT[(request.headers.get('X-Stt-App') || '').toLowerCase()] ? request.headers.get('X-Stt-App').toLowerCase() : 'soustitrage';
  const upstream = await cibleMai(env.GATEWAY_KV);
  const panne = async (status, message) => {
    // v1.69 : une panne isolee (rattrapee par le reessai de l'app) n'alerte plus, la 2e en < 10 min oui
    if (!(await noterPanne(env.GATEWAY_KV, app, status, message))) return;
    await alerterPanne(env.GATEWAY_KV, app, `HTTP ${status} ${message}`, (t) => costWatchTelegram(env, t));
  };
  let res;
  try {
    res = await proxyRequest(request, upstream, { 'Ocp-Apim-Subscription-Key': apiKey }, trace);
  } catch (e) {
    ctx.waitUntil(panne(0, String(e && e.message || e)));
    return jsonResponse({ error: 'stt_indisponible', detail: 'MAI injoignable' }, 502);
  }
  // v1.66 (P5.4) : seule une VRAIE panne compte et alerte -- 5xx, cle refusee (401/403), quota (429).
  // Un 400 porte sur la REQUETE (fichier illisible, langue ou modele refuses) : c'est l'app ou l'utilisateur,
  // pas MAI. Les compter faisait alerter sur un fichier corrompu, et sur chaque passage du canari model_watch.
  if (estPanneMai(res.status)) {
    const copie = res.clone();
    ctx.waitUntil(copie.text().catch(() => '').then((t) => panne(res.status, t.slice(0, 200))));
  } else if (res.ok) {
    // v1.67 (P5.3) : secondes facturees, lues dans la reponse (pas devinees depuis la taille du fichier)
    // v1.75 (P8) : + coût par app et par moteur (événement unique par transcription, voir stt_cout.js)
    const copie = res.clone();
    daterCout(trace);
    trace.lecture = copie.json();
    try {
      ctx.waitUntil(trace.lecture.then((j) => Promise.all([
        compterSecondes(env.GATEWAY_KV, app, j && j.durationMilliseconds),
        coutStt(env.GATEWAY_KV, trace.plateforme, trace, j, 'mai2', Number(j?.durationMilliseconds) / 1000),
      ]), () => coutStt(env.GATEWAY_KV, trace.plateforme, trace, null, 'mai2', 0)).catch(() => {}));
    } catch {}
  }
  return res;
}

// ── v1.75 (P8) — coût des transcriptions sur les routes GÉNÉRIQUES (/api/groq, /api/openai, /api/openrouter,
// /api/gemini). Une requête n'est comptée que si elle TRANSCRIT (chemin audio ou réponse avec jetons audio).
// À qui l'imputer : en-tête X-Stt-App (Jarvis, Télégramme Vidéo) > origine de la page (SubWhisper sur
// whisper.se7enai.com) > « autre » (affiché tel quel au dashboard, jamais réparti au hasard).
const ORIGINES_STT = { 'https://whisper.se7enai.com': 'soustitrage' };
export const APPS_COUT = ['soustitrage', 'jarvis', 'autre'];

// B1 ne distingue pas les interactions texte des interactions audio. Retirer
// Gemini du rapprochement, puis réintégrer ses montants dans le même cj et
// dans la réponse. Une seule lecture paginée, aucune copie des événements.
async function bilanCouts(kv) {
  const maintenant = Date.now();
  const audio = new Map(), figes = new Set(), aConsolider = new Map();
  const definitifAvant = jourParis(0, maintenant - 7200000);
  const vue = {
    get: k => kv.get(k),
    async put(cle, valeur, opts) {
      // Ne jamais figer un cj intermédiaire dépourvu de son montant Gemini.
      if (audio.has(cle)) aConsolider.set(cle, opts.metadata);
      else await kv.put(cle, valeur, opts);
    },
    async list(opts) {
      const page = await kv.list(opts);
      if (opts.prefix.startsWith('cj:')) {
        for (const { name, metadata } of page.keys) {
          const jour = name.split(':')[2];
          if (metadata?.t && jourParis(0, metadata.t - 7200000) > jour) figes.add(name);
        }
      }
      if (!opts.prefix.startsWith('ce:')) return page;
      const keys = page.keys.filter(({ name, metadata: m }) => {
        if (m?.m !== 'gemini' || (m.producteur && m.producteur !== 'principale')) return true;
        const [, app, jour] = name.split(':');
        const cle = 'cj:' + app + ':' + jour;
        if (figes.has(cle)) return true;
        const g = audio.get(cle) || { s: 0, u: 0, n: 0 };
        g.s += m.s; g.u += m.u; g.n++;
        audio.set(cle, g);
        return false;
      });
      return { ...page, keys };
    },
  };
  const resultat = await lireCouts(vue, APPS_COUT, maintenant, {
    producteurs: Object.fromEntries(APPS_COUT.map(app => [app, 'principale'])),
    appSante: e => e.plateforme,
    facturable: e => !!e.moteur && e.moteur !== 'gemini' && e.statut_initial === 200
      && ['succes', 'indetermines'].includes(e.issue),
  });
  resultat.hors_couverture = ['gemini'];
  for (const [cle, g] of audio) {
    const [, app, jour] = cle.split(':');
    if (jour > resultat.aujourdhui) continue;
    const { jours, details } = resultat.apps[app];
    const r = jours[jour] ??= {};
    r.gemini = { s: Math.round(g.s * 10) / 10, u: Math.round(g.u * 1e8) / 1e8, n: g.n };
    const detail = details[jour] ??= { producteur: 'principale',
      couverture: { depuis: null, facturables: null, chiffres: null, sans_prix: null, etat: 'non_couverte' } };
    const total = Math.round(Object.values(r).reduce((u, m) => u + m.u, 0) * 1e8) / 1e8;
    detail.u = total || (detail.couverture.etat === 'non_couverte' ? null : 0);
    // Un cj provisoire uniquement Gemini serait pris pour un historique
    // sans événements au prochain passage. Attendre la clôture définitive.
    if (jour < definitifAvant && !resultat.sante_indisponible) {
      const metadata = { ...aConsolider.get(cle), r, t: maintenant, detail };
      try { await kv.put(cle, '', { metadata, expirationTtl: 800 * 86400 }); } catch {}
    }
  }
  return resultat;
}

function appStt(request) {
  const h = (request.headers.get('X-Stt-App') || '').toLowerCase();
  if (Object.hasOwn(APPS_STT, h)) return h;
  return ORIGINES_STT[request.headers.get('Origin') || ''] || 'autre';
}

function routeStt(request, path) {
  const audio = /\/audio\/(transcriptions|translations)/.test(request.headers.get('X-Api-Path') || '');
  if (path === '/api/groq' && audio) return 'groq';
  if (path === '/api/openai' && audio) return 'openai';
  if (path === '/api/openrouter' && audio) return 'openrouter';
  if (path.startsWith('/api/gemini') && path.includes('/interactions')) return 'gemini';
  return null;
}

async function avecCoutStt(request, env, ctx, trace, appel) {
  const route = trace.route;
  if (!route) return appel();
  // le modèle et le fichier sont dans le CORPS de la requête : copie lue après la réponse, hors chemin critique
  const copieReq = route === 'gemini' ? null : request.clone();
  const resp = await appel();
  if (resp.ok) {
    daterCout(trace);
    try { ctx.waitUntil(compterStt(env, route, trace.plateforme, copieReq, resp.clone(), trace).catch(() => {})); } catch {}
  }
  else if (copieReq && copieReq.body) copieReq.body.cancel().catch(() => {});   // copie inutile : libérée tout de suite
  return resp;
}

async function compterStt(env, route, app, copieReq, copieResp, trace) {
  const kv = env.GATEWAY_KV;
  let j = null;
  try { trace.lecture = copieResp.json(); j = await trace.lecture; } catch { /* response_format texte : pas de durée dans la réponse */ }
  if (route === 'gemini') {
    const g = coutGemini(j && j.usage);
    if (g) await coutStt(kv, app, trace, j, 'gemini', g.sec, { usd: g.usd });
    return;
  }
  if (route === 'openrouter') {
    let modele = '';
    try { modele = String((await copieReq.json()).model || ''); } catch { /* corps illisible */ }
    const u = (j && j.usage) || {};
    const moteur = /mai-transcribe/i.test(modele) ? 'mai2-openrouter' : 'openrouter';
    const fournisseur = Number.isFinite(u.cost) && u.cost >= 0;
    await coutStt(kv, app, trace, j, moteur, Number(u.seconds) || Number(j?.duration) || 0, {
      fournisseur, usd: fournisseur ? u.cost : undefined, inconnu: !modele,
    });
    return;
  }
  // groq / openai : formulaire multipart (model + file)
  let modele = '', fichier = null;
  try { const fd = await copieReq.formData(); modele = String(fd.get('model') || ''); fichier = fd.get('file'); } catch { /* illisible */ }
  let sec = Number(j && j.duration) || Number(j && j.usage && j.usage.seconds) || 0;
  const mesure = sec > 0;
  if (!sec && fichier && typeof fichier.arrayBuffer === 'function') sec = dureeWav(await fichier.arrayBuffer());
  const moteur = route === 'groq' ? moteurGroq(modele) : (/mini/i.test(modele) ? 'openai-mini' : 'openai');
  await coutStt(kv, app, trace, j, moteur, sec, { wav: !mesure, inconnu: !modele });
}

/**
 * Validate X-Api-Path header: must start with '/' and not contain '..'.
 * Returns the validated path or the default.
 */
function safeApiPath(request, defaultPath) {
  const p = request.headers.get('X-Api-Path');
  if (!p) return defaultPath;
  if (!p.startsWith('/') || p.includes('..')) return defaultPath;
  return p;
}

/**
 * POST /api/groq → https://api.groq.com/openai/v1/chat/completions
 *
 * Header X-Api-Path overrides the upstream path.
 * Auth: Bearer GROQ_KEY.
 */
async function proxyGroq(request, env, trace) {
  const apiKey = await resolveKey(env, 'GROQ_KEY');
  if (!apiKey) trace.refus = 'configuration';
  if (!apiKey) return jsonResponse({ error: 'GROQ_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/openai/v1/chat/completions');
  const upstream = `https://api.groq.com${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` }, trace);
}

/**
 * POST /api/tavily → https://api.tavily.com/search
 *
 * v1.55 — Recherche web pour les moteurs qui n'en ont pas nativement.
 * Claude a `web_search` en tool serveur Anthropic ; DeepSeek, Kimi, Groq,
 * Mistral, GLM et OpenAI n'ont aucun équivalent — d'où le « mode dégradé »
 * de Jarvis, où basculer de cerveau faisait perdre la recherche web.
 * Body Tavily : { query, max_results?, search_depth?, include_answer? }.
 * Auth: Bearer TAVILY_KEY (KV), jamais côté client.
 */
async function proxyTavily(request, env) {
  const apiKey = await resolveKey(env, 'TAVILY_KEY');
  if (!apiKey) return jsonResponse({ error: 'TAVILY_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/search');
  const upstream = `https://api.tavily.com${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` });
}

/**
 * POST /api/openai → https://api.openai.com/v1/chat/completions
 *
 * Header X-Api-Path overrides.
 * Auth: Bearer OPENAI_KEY.
 */
async function proxyOpenai(request, env, trace) {
  const apiKey = await resolveKey(env, 'OPENAI_KEY');
  if (!apiKey) trace.refus = 'configuration';
  if (!apiKey) return jsonResponse({ error: 'OPENAI_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/v1/chat/completions');
  const upstream = `https://api.openai.com${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': `Bearer ${apiKey}` }, trace);
}

/**
 * POST /api/fal → https://fal.run/{model}  (inférence fal.ai SYNCHRONE — pas de queue/polling)
 *
 * Body JSON : { model:"fal-ai/flux/schnell", input:{prompt, image_size, ...} }. Le modèle est dans le BODY
 * (pas un header custom) → aucun header non-standard → pas de preflight CORS bloquant (v1.47).
 * Modèle validé (anti-SSRF : l'hôte fal.run est fixe). Réponse fal renvoyée telle quelle (URL ou data-URI image).
 * Auth client : Bearer WORKER_SECRET. Auth upstream : `Key FAL_KEY` (KV). Ajouté v1.46 pour StoryVoice (image thématique).
 */
async function proxyFal(request, env) {
  const apiKey = await resolveKey(env, 'FAL_KEY');
  if (!apiKey) return jsonResponse({ error: 'FAL_KEY not configured' }, 503);

  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'invalid JSON body' }, 400); }
  const model = body.model || 'fal-ai/flux/schnell';
  // Garde anti-SSRF : segments alphanum/._- séparés par / uniquement (jamais de `..`, `:`, `//` en tête → impossible de changer d'hôte)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{2,80}$/.test(model) || model.includes('..')) {
    return jsonResponse({ error: 'invalid model' }, 400);
  }
  const input = body.input || {};
  const r = await fetch(`https://fal.run/${model}`, {
    method: 'POST',
    headers: { 'Authorization': `Key ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const text = await r.text();
  return new Response(text, { status: r.status, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } });
}

/**
 * POST /api/fal-queue → file d'attente fal (https://queue.fal.run) — v1.76, 09/11/2026.
 * Pour les generations LONGUES (video) : fal.run synchrone depasse les 100 s de Cloudflare (524) et le resultat est perdu.
 *   {model, input}            → depose la demande ; fal rend {request_id, status_url, response_url, ...}
 *   {op: "status"|"result", url} → GET de l'URL rendue par fal ; SEULES les URL https://queue.fal.run/ sont acceptees (anti-SSRF).
 */
async function proxyFalQueue(request, env) {
  const apiKey = await resolveKey(env, 'FAL_KEY');
  if (!apiKey) return jsonResponse({ error: 'FAL_KEY not configured' }, 503);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'invalid JSON body' }, 400); }
  const auth = { 'Authorization': `Key ${apiKey}` };
  if (body.op === 'status' || body.op === 'result') {
    const url = String(body.url || '');
    if (!url.startsWith('https://queue.fal.run/') || url.includes('..') || url.includes('@')) {
      return jsonResponse({ error: 'invalid url' }, 400);
    }
    const r = await fetch(url, { headers: auth });
    return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } });
  }
  const model = body.model || '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{2,80}$/.test(model) || model.includes('..')) {
    return jsonResponse({ error: 'invalid model' }, 400);
  }
  const r = await fetch(`https://queue.fal.run/${model}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body.input || {}),
  });
  return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } });
}

/**
 * POST /api/deepl → https://api-free.deepl.com/v2/translate
 *
 * Header X-Api-Variant: pro → uses api.deepl.com instead of api-free.deepl.com.
 * Header X-Api-Path overrides the upstream path.
 * Auth: DeepL-Auth-Key DEEPL_KEY.
 */
async function proxyDeepl(request, env) {
  const apiKey = await resolveKey(env, 'DEEPL_KEY');
  if (!apiKey) return jsonResponse({ error: 'DEEPL_KEY not configured' }, 503);

  const variant  = request.headers.get('X-Api-Variant');
  const baseHost = variant === 'pro' ? 'api.deepl.com' : 'api-free.deepl.com';
  const apiPath  = safeApiPath(request, '/v2/translate');
  const upstream = `https://${baseHost}${apiPath}`;
  return proxyRequest(request, upstream, { 'DeepL-Auth-Key': apiKey });
}

/**
 * POST /api/assemblyai → https://api.assemblyai.com/v2/transcript
 *
 * Header X-Api-Path overrides.
 * Auth: Authorization header without "Bearer" prefix.
 */
async function proxyAssemblyai(request, env) {
  const apiKey = await resolveKey(env, 'ASSEMBLYAI_KEY');
  if (!apiKey) return jsonResponse({ error: 'ASSEMBLYAI_KEY not configured' }, 503);

  const apiPath  = safeApiPath(request, '/v2/transcript');
  const upstream = `https://api.assemblyai.com${apiPath}`;
  return proxyRequest(request, upstream, { 'Authorization': apiKey });
}

/**
 * POST /api/deepgram/* → https://api.deepgram.com
 *
 * Sub-path: /api/deepgram → /v1/listen (default)
 * Auth: Token DEEPGRAM_KEY.
 * STREAMS the request body directly (no buffering) to handle large files (>100MB).
 */
async function proxyDeepgram(request, env, path) {
  const apiKey = await resolveKey(env, 'DEEPGRAM_KEY');
  if (!apiKey) return jsonResponse({ error: 'DEEPGRAM_KEY not configured' }, 503);

  let subPath = path.slice('/api/deepgram'.length) || '/v1/listen';
  if (!subPath.startsWith('/')) subPath = '/' + subPath;

  const url = new URL(request.url);
  const qs = url.search || '';
  const upstream = `https://api.deepgram.com${subPath}${qs}`;

  const forwardHeaders = new Headers();
  const contentType = request.headers.get('Content-Type');
  if (contentType) forwardHeaders.set('Content-Type', contentType);
  forwardHeaders.set('Authorization', `Token ${apiKey}`);
  // Forward content-length for progress tracking
  const contentLength = request.headers.get('Content-Length');
  if (contentLength) forwardHeaders.set('Content-Length', contentLength);

  // Stream body directly — no arrayBuffer() buffering — handles large files
  const upstreamResp = await fetch(upstream, {
    method : request.method,
    headers: forwardHeaders,
    body   : request.body,
  });

  const respHeaders = new Headers();
  for (const h of ['content-type', 'content-length']) {
    const val = upstreamResp.headers.get(h);
    if (val) respHeaders.set(h, val);
  }
  for (const [k, v] of Object.entries(CORS_HEADERS)) respHeaders.set(k, v);

  return new Response(upstreamResp.body, { status: upstreamResp.status, headers: respHeaders });
}

// ─────────────────────────────────────────────────────────────────────────────
// Web Proxy — GET/POST /proxy?url=...&s=WORKER_SECRET[&raw=1]
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build sniffer script dynamically — needs the proxy secret for request proxying.
 * This script does 3 things:
 * 1. Proxifies ALL fetch/XHR through the Worker (fixes CORS)
 * 2. Detects video URLs and reports to parent via postMessage
 * 3. Suppresses pushState/replaceState SecurityErrors
 */
function buildSnifferScript(secret) {
  const esc = secret.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
  return `<script>(function(){
var PB=location.origin+'/proxy?s=${encodeURIComponent(esc)}&raw=1&url=';
var PP=location.origin+'/proxy?s=${encodeURIComponent(esc)}&url=';
var V=/\\.(mp4|webm|m3u8|mov|mkv|flv|avi|ts|mpd)(\\?[^"'\\s<>]*)?/i;
var VS=/\\.(m3u8|mpd)(\\?[^"'\\s<>]*)?/i;
var DT=new Set();
var _lastTitle='';
function isExt(u){return typeof u==='string'&&u.startsWith('http')&&!u.includes('/proxy?s=');}
function GT(){try{var j=document.querySelector('script[type="application/ld+json"]');if(j){var o=JSON.parse(j.textContent||'{}');if(o.name)return o.name.split('|')[0].trim()}var og=document.querySelector('meta[property="og:title"]');if(og)return og.content;return document.title||''}catch(e){return document.title||''}}
function R(u,t){if(!u||u.length<8||DT.has(u))return;DT.add(u);try{parent.postMessage({t:'vg-video',url:u,mt:t,title:GT()},'*')}catch(e){}}

/* ── 1. Proxy ALL fetch requests + block ads ── */
var OF=window.fetch;
window.fetch=function(i,o){
  var u=typeof i==='string'?i:(i&&i.url)||'';
  if(isAd(u))return Promise.resolve(new Response('',{status:200}));
  if(V.test(u)&&!isAd(u))R(u,'fetch');
  if(isExt(u)){
    var pu=PB+encodeURIComponent(u);
    if(typeof i==='string')return OF.call(this,pu,o);
    try{return OF.call(this,new Request(pu,{method:(o&&o.method)||i.method||'GET',headers:(o&&o.headers)||i.headers,body:(o&&o.body)||i.body,mode:'cors',credentials:'omit'}))}catch(e){return OF.call(this,pu,o)}
  }
  return OF.apply(this,arguments);
};

/* ── 2. Proxy ALL XHR requests + block ads ── */
var XO=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(m,u){
  if(typeof u==='string'){
    if(isAd(u)){u='data:text/plain,';return XO.call(this,m,u,true);}
    if(V.test(u)&&!isAd(u))R(u,'xhr');
    if(isExt(u))u=PB+encodeURIComponent(u);
  }
  return XO.call(this,m,u,true);
};

/* ── 3. Detect pushState/replaceState navigation + suppress SecurityError ── */
var oPS=history.pushState,oRS=history.replaceState;
var _lastNav='';
function NN(){try{var pu=new URLSearchParams(location.search).get('url');if(pu&&pu!==_lastNav){_lastNav=pu;DT.clear();parent.postMessage({t:'vg-nav',url:pu},'*')}}catch(e){}}
history.pushState=function(){try{oPS.apply(this,arguments)}catch(e){}NN()};
history.replaceState=function(){try{oRS.apply(this,arguments)}catch(e){}NN()};
window.addEventListener('popstate',NN);

/* ── 4. Mock localStorage if blocked ── */
try{localStorage.getItem('_t')}catch(e){
  var _s={};
  Object.defineProperty(window,'localStorage',{value:{getItem:function(k){return _s[k]||null},setItem:function(k,v){_s[k]=String(v)},removeItem:function(k){delete _s[k]},clear:function(){_s={}},get length(){return Object.keys(_s).length},key:function(i){return Object.keys(_s)[i]||null}},configurable:true});
}

/* ── 4b. Sniffer-level window.open — detect video URLs in popups (early-inject already blocks) ── */
var _wOpen=window.open;
window.open=function(u){
  if(u&&typeof u==='string'&&V.test(u)&&!isAd(u))R(u,'popup');
  return null;
};

/* ── 5. Ad domain blocklist ── */
var ADS=/(\\.|-)(magsrv|tsyndicate|exoclick|trafficjunky|juicyads|popads|adsterra|clickaine|pushame|ad-maven|hilltopads|plugrush|ero-advertising|trafficstars|crakrevenue|largeconfusion|exosrv|syndication|propellerads|revcontent|outbrain|taboola|mgid|adnxs|criteo|pubmatic|rubiconproject|openx|spotx|fyber|unity3d|applovin|vungle|chartboost|inmobi|mintegral|clictune|linkvertise|shrinkme|ouo\.io|bc\.vc|1ink\.cc|lootlinks|sub2get|sub2unlock|freecash|monetag|a-ads|coinzilla|bitmedia|adcash|clickadu|richpush|zeroredirect|evadav|notifadz|mondiad|galaksion|clickstar|onclicka|onclickmax|popcash|popunder|clicknox)\\.|(doubleclick|googlesyndication|googleadservices|moatads|amazon-adsystem|facebook.*ads|histats)\\.com/i;
function isAd(u){return typeof u==='string'&&ADS.test(u);}

/* ── 5b. Intercept video.src / source.src setter ── */
try{
  var _vDesc=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
  if(_vDesc&&_vDesc.set){Object.defineProperty(HTMLMediaElement.prototype,'src',{set:function(v){if(v&&VS.test(v)&&!isAd(v))R(v,'src-set');return _vDesc.set.call(this,v)},get:_vDesc.get,configurable:true})}
  var _sDesc=Object.getOwnPropertyDescriptor(HTMLSourceElement.prototype,'src');
  if(_sDesc&&_sDesc.set){Object.defineProperty(HTMLSourceElement.prototype,'src',{set:function(v){if(v&&VS.test(v)&&!isAd(v))R(v,'source-set');return _sDesc.set.call(this,v)},get:_sDesc.get,configurable:true})}
}catch(x){}

/* ── 5c. Intercept MediaSource / HLS — catch blob URL creation ── */
try{
  var _cOU=URL.createObjectURL;
  URL.createObjectURL=function(o){var r=_cOU.apply(this,arguments);if(o&&o._vgSrc)R(o._vgSrc,'mse');return r};
  var _aS=MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer=function(){return _aS.apply(this,arguments)};
}catch(x){}

/* ── 6. Detect video URLs in DOM ── */
function S(){
  document.querySelectorAll('video,audio,source,[src],[data-src],[data-video-src]').forEach(function(e){
    var s=e.src||e.currentSrc||(e.dataset&&(e.dataset.src||e.dataset.videoSrc))||e.getAttribute('src')||'';
    /* Resolve proxied URLs back to original */
    if(s&&s.includes('/proxy?')){try{var qs=new URL(s).searchParams.get('url');if(qs)s=qs}catch(x){}}
    if(s&&V.test(s)&&!isAd(s))R(s,'dom');
    if(e.tagName==='VIDEO'&&e.currentSrc){var cs=e.currentSrc;if(cs.includes('/proxy?')){try{cs=new URL(cs).searchParams.get('url')||cs}catch(x){}}if(!isAd(cs)&&V.test(cs))R(cs,'cur')}
  });
  document.querySelectorAll('a[href]').forEach(function(a){if(V.test(a.href)&&!isAd(a.href))R(a.href,'link')});
  /* JSON-LD VideoObject detection */
  try{document.querySelectorAll('script[type="application/ld+json"]').forEach(function(s){
    try{var j=JSON.parse(s.textContent||'');var items=Array.isArray(j)?j:[j];
    items.forEach(function(o){
      if(o['@type']==='VideoObject'||o['@type']==='Video'){
        if(o.contentURL&&V.test(o.contentURL))R(o.contentURL,'jsonld');
        if(o.embedUrl&&V.test(o.embedUrl))R(o.embedUrl,'jsonld');
        if(o.url&&V.test(o.url))R(o.url,'jsonld');
        if(o.embedUrl&&!V.test(o.embedUrl))R(o.embedUrl,'embed');
      }
    })}catch(x){}
  })}catch(x){}
  /* Inline script video URL extraction */
  try{document.querySelectorAll('script:not([src])').forEach(function(s){
    var t=s.textContent||'';var re=/["'](https?:\\/\\/[^"'\\s]+\\.(?:mp4|m3u8|webm|mpd)(?:\\?[^"'\\s]*)?)["']/gi;var m;
    while((m=re.exec(t))!==null){if(!isAd(m[1]))R(m[1],'js')}})}catch(x){}
  /* Scan nested iframes (same-origin via proxy) */
  try{document.querySelectorAll('iframe').forEach(function(f){
    /* Report iframe src if it looks like a video embed */
    var fs=f.src||f.getAttribute('src')||'';
    if(fs&&fs.includes('/proxy?')){try{var iu=new URL(fs).searchParams.get('url');if(iu&&/embed|player/i.test(iu))R(iu,'iframe-embed')}catch(x){}}
    /* Scan accessible iframe content */
    try{var fd=f.contentDocument;if(fd){fd.querySelectorAll('video,source,[src]').forEach(function(e){
    var s=e.src||e.currentSrc||e.getAttribute('src')||'';
    if(s&&s.includes('/proxy?')){try{s=new URL(s).searchParams.get('url')||s}catch(x){}}
    if(s&&V.test(s)&&!isAd(s))R(s,'iframe-dom')});
    /* Also scan inline scripts in iframe */
    try{fd.querySelectorAll('script:not([src])').forEach(function(s){
      var t=s.textContent||'';var re=/["'](https?:\\/\\/[^"'\\s]+\\.(?:mp4|m3u8|webm|mpd)(?:\\?[^"'\\s]*)?)["']/gi;var m;
      while((m=re.exec(t))!==null){if(!isAd(m[1]))R(m[1],'iframe-js')}})}catch(x){}
    }}catch(x){}})}catch(x){}
}

/* ── 6b. Report dynamic iframe URLs (without proxifying — proxifying breaks players) ── */
var _reportedIframes=new WeakSet();
function reportIframes(){
  document.querySelectorAll('iframe').forEach(function(f){
    if(_reportedIframes.has(f))return;
    var s=f.src||f.getAttribute('src')||'';
    if(!s||s.startsWith('about:')||s.startsWith('javascript:')||s.startsWith('data:')||s.startsWith('blob:'))return;
    _reportedIframes.add(f);
    /* Remove ad iframes */
    if(isAd(s)){try{f.remove()}catch(x){}return;}
    /* Report embed/player URLs for video detection */
    try{
      var abs=new URL(s,location.href);
      if(abs.origin!==location.origin&&/embed|player|video|stream/i.test(abs.href)){
        R(abs.href,'iframe-dyn');
      }
    }catch(x){}
  });
}
new MutationObserver(reportIframes).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
reportIframes();

/* ── 6c: Click/History/Form interceptors moved to early-inject script in <head> ── */

/* ── 7. Report current page URL to parent ── */
try{var pu=new URLSearchParams(location.search).get('url');if(pu){_lastNav=pu;parent.postMessage({t:'vg-nav',url:pu},'*')}}catch(x){}

/* ── 8. Observe DOM changes ── */
new MutationObserver(S).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src','data-src']});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',S);else S();
/* ── 9. Detect SPA navigation via title change ── */
_lastTitle=document.title;
setInterval(function(){
  S();
  var t=document.title;
  if(t&&t!==_lastTitle){_lastTitle=t;DT.clear();try{parent.postMessage({t:'vg-nav',url:document.URL||location.href},'*')}catch(x){}}
},3000);
})();</scrip`+`t>`;
}

async function handleProxy(request, env, ctx, parsedUrl) {
  // Auth via query param 's' (VideoGrab : seule app à emprunter cette route).
  // v1.58 — cette porte ne connaissait QUE env.WORKER_SECRET : la rotation à double
  // clé du 01/08 (v1.57) ne couvrait que checkBearer, donc VideoGrab v5.2, installé
  // avec l'ancien secret, s'est mis à répondre "Unauthorized". Une rotation « sans
  // coupure » doit couvrir TOUTES les portes, pas seulement la principale.
  const secret   = parsedUrl.searchParams.get('s') || '';
  const accepted = wsSecrets(env);
  if (!accepted.length) {
    return new Response('Unauthorized', { status: 401, headers: CORS_HEADERS });
  }
  let matched = -1;
  for (let i = 0; i < accepted.length; i++) {
    if (await timingSafeEqual(secret, accepted[i])) { matched = i; break; }
  }
  if (matched < 0) {
    return new Response('Unauthorized', { status: 401, headers: CORS_HEADERS });
  }
  if (matched > 0) await noteLegacySecretUse(env);

  const targetUrl = parsedUrl.searchParams.get('url');
  if (!targetUrl) return jsonResponse({ error: 'missing url parameter' }, 400);

  // Validate URL
  let target;
  try { target = new URL(targetUrl); } catch { return jsonResponse({ error: 'invalid url' }, 400); }

  // Block obvious dangerous schemes
  if (!['http:', 'https:'].includes(target.protocol)) {
    return jsonResponse({ error: 'only http/https allowed' }, 400);
  }

  // ── Network-level ad domain blocking (returns 204 No Content) ──
  if (isAdDomain(target.hostname)) {
    return new Response('', { status: 204, headers: CORS_HEADERS });
  }

  // Rate limit: 120 req/min for proxy (generous for browsing)
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const rlErr = await checkRateLimit(env, ctx, 'prx', ip, 120);
  if (rlErr) return rlErr;

  const isRaw = parsedUrl.searchParams.has('raw');

  // Build fetch headers — realistic Chrome browser fingerprint
  const fetchHeaders = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Accept': isRaw ? '*/*' : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,fr-FR;q=0.8,fr;q=0.7',
    'Accept-Encoding': 'gzip, deflate, br',
    'Referer': target.origin + '/',
    'Sec-Ch-Ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
    'Sec-Ch-Ua-Mobile': '?1',
    'Sec-Ch-Ua-Platform': '"Android"',
    'Sec-Fetch-Dest': isRaw ? 'empty' : 'document',
    'Sec-Fetch-Mode': isRaw ? 'cors' : 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    'DNT': '1',
    'Cache-Control': 'max-age=0',
  };

  // Forward Range header (video seeking)
  const range = request.headers.get('Range');
  if (range) fetchHeaders['Range'] = range;

  // Forward cookies if provided
  const cookie = request.headers.get('X-Proxy-Cookie');
  if (cookie) fetchHeaders['Cookie'] = cookie;

  // For POST requests, forward the body
  let fetchBody = undefined;
  if (request.method === 'POST') {
    fetchBody = request.body;
    const ct = request.headers.get('Content-Type');
    if (ct) fetchHeaders['Content-Type'] = ct;
  }

  let resp;
  try {
    resp = await fetch(targetUrl, {
      method: request.method,
      headers: fetchHeaders,
      body: fetchBody,
      redirect: 'follow',
    });
  } catch (err) {
    return jsonResponse({ error: 'fetch failed: ' + err.message }, 502);
  }

  // ── Fallback via Fly.io if target blocks CF datacenter IPs (403) ──
  if (resp.status === 403) {
    const flyUrl = await env.GATEWAY_KV.get('FLY_PROXY_URL'); // e.g. https://subwhisper-ffmpeg.fly.dev
    const flySecret = await env.GATEWAY_KV.get('FLY_SECRET');
    if (flyUrl && flySecret) {
      try {
        const flyResp = await fetch(`${flyUrl}/webproxy`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${flySecret}`,
          },
          body: JSON.stringify({
            url: targetUrl,
            method: request.method,
            raw: isRaw,
            headers: {
              cookie: cookie || undefined,
              range: request.headers.get('Range') || undefined,
            },
          }),
        });
        if (flyResp.ok || (flyResp.status >= 200 && flyResp.status < 500 && flyResp.status !== 403)) {
          resp = flyResp;
        }
      } catch (e) {
        // Fly.io fallback failed — use original 403 response
      }
    }
  }

  const contentType = resp.headers.get('content-type') || '';

  // ── Raw mode or non-HTML → stream directly ──
  if (isRaw || !contentType.includes('text/html')) {
    const headers = new Headers();
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Range, X-Proxy-Cookie');
    headers.set('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Disposition');
    if (contentType) headers.set('Content-Type', contentType);
    for (const h of ['content-length', 'accept-ranges', 'content-range', 'content-disposition', 'last-modified', 'etag']) {
      const v = resp.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new Response(resp.body, { status: resp.status, headers });
  }

  // ── HTML mode → rewrite for iframe navigation ──
  let html = await resp.text();
  const finalUrl = resp.url || targetUrl;
  const base = new URL(finalUrl);
  const basePath = base.origin + base.pathname.replace(/[^/]*$/, '');
  const proxyPrefix = `/proxy?s=${encodeURIComponent(secret)}&url=`;

  // Remove existing <base> tags
  html = html.replace(/<base\s[^>]*>/gi, '');

  // Insert <base> tag for resource resolution (images, css, js load directly from origin)
  if (/<head/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${basePath}" target="_self">`);
  } else {
    html = `<base href="${basePath}" target="_self">` + html;
  }

  // NOTE: <a href> rewriting REMOVED — dynamic click interceptor (vg-click) handles navigation
  // Static rewriting caused double navigation (iframe follows rewritten link + parent.navigate via vg-click)

  // Rewrite <form action>
  html = html.replace(/(<form\s[^>]*action\s*=\s*["'])([^"']*)(["'])/gi, (m, pre, action, post) => {
    if (!action || action.startsWith('javascript:')) return m;
    try {
      const abs = new URL(action || finalUrl, finalUrl).href;
      return `${pre}${proxyPrefix}${encodeURIComponent(abs)}${post}`;
    } catch { return m; }
  });

  // Rewrite <iframe src> — only cross-origin iframes need proxy, same-origin use <base> tag
  const pageOrigin = new URL(finalUrl).origin;
  html = html.replace(/(<iframe\s[^>]*src\s*=\s*["'])([^"']*)(["'])/gi, (m, pre, src, post) => {
    if (!src || src.startsWith('about:') || src.startsWith('javascript:') || src.startsWith('data:')) return m;
    try {
      const abs = new URL(src, finalUrl);
      if (abs.origin === pageOrigin) return m; // same-origin → loads via <base>, no proxy needed
      return `${pre}${proxyPrefix}${encodeURIComponent(abs.href)}${post}`;
    } catch { return m; }
  });

  // Remove CSP meta tags
  html = html.replace(/<meta\s[^>]*http-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>/gi, '');

  // Inject anti-ad CSS — hide common ad overlays, popups, sticky banners
  const antiAdCSS = `<style id="vg-adblock">
[id*="pop"]:not(video):not([class*="play"]):not([class*="player"]),
[class*="popup"]:not(video):not([class*="play"]):not([class*="player"]),
[class*="popunder"],
[class*="overlay-ad"],
[class*="ad-overlay"],
[id*="overlay"]:not(video):not([class*="play"]):not([class*="player"]):not([class*="video"]),
.adsb,[class*="adsbygoogle"],
[class*="ad-banner"],[class*="adbanner"],
[id*="adcontainer"],[class*="adcontainer"],
[class*="ad-slot"],[class*="adslot"],
div[class*="sticky-ad"],div[class*="stickyad"],
div[onclick*="window.open"],
a[target="_blank"][rel*="nofollow"][style*="position"]:not([href*="t.me"]):not([href*="telegram"]),
div[style*="z-index"][style*="position: fixed"]:not([class*="play"]):not([class*="video"]):not([class*="modal"]):not([class*="menu"]):not([class*="nav"]):not([class*="header"]):not([class*="cookie"]):not([class*="consent"]),
iframe[src*="ad"],iframe[src*="pop"],iframe[src*="banner"]
{display:none!important;visibility:hidden!important;pointer-events:none!important;height:0!important;width:0!important;overflow:hidden!important}
</style>`;
  if (/<head/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>${antiAdCSS}`);
  } else {
    html = antiAdCSS + html;
  }

  // Build sniffer + location polyfill
  const snifferScript = buildSnifferScript(secret);

  // Inject location polyfill at the TOP of <head> (before any other scripts)
  const locationPolyfill = `<script>(function(){
try{var u=new URLSearchParams(location.search).get('url');if(!u)return;var o=new URL(u);
Object.defineProperty(document,'URL',{get:function(){return o.href},configurable:true});
Object.defineProperty(document,'documentURI',{get:function(){return o.href},configurable:true});
try{Object.defineProperty(document,'referrer',{get:function(){return o.origin+'/'},configurable:true})}catch(e){}
try{Object.defineProperty(document,'domain',{value:o.hostname,writable:true,configurable:true})}catch(e){}
window.__vg_origUrl=o;window.__vg_origHref=o.href;
}catch(e){}})();</scrip`+`t>`;

  // Early-inject: anti-popup + click interceptor + History patch — MUST run before site scripts
  const earlyIntercept = `<script>(function(){
'use strict';
if(window.parent===window)return;
var OH=window.__vg_origHref;
function orig(){return OH||location.href}

/* ══ ANTI-PUB (4 couches) — runs BEFORE any site script ══ */

/* 1. Smart popup blocker (AdGuard style) — track real user clicks */
var _lastUserAct=0;
var _adRx=/popads|popcash|popunder|clickadu|adsterra|hilltopads|propellerads|exoclick|juicyads|trafficjunky|doubleclick|googlesyndication|googleadservices|onclkds|onclickmax|realsrv|tsyndicate|magsrv|monetag|adcash|richpush|evadav|clictune|linkvertise/i;
document.addEventListener('click',function(){_lastUserAct=Date.now()},true);
document.addEventListener('touchend',function(){_lastUserAct=Date.now()},true);
var _wo=window.open;
window.open=function(u){
  if(!u||typeof u!=='string')return null;
  if(_adRx.test(u))return null;
  var since=Date.now()-_lastUserAct;
  if(since>1500)return null;
  try{parent.postMessage({t:'vg-click',url:new URL(u,orig()).href},'*')}catch(x){}
  return null;
};

/* 2. Block location redirects */
try{
  window.location.assign=function(u){if(u&&typeof u==='string'){if(_adRx.test(u))return;try{parent.postMessage({t:'vg-click',url:new URL(u,orig()).href},'*')}catch(x){}}};
  window.location.replace=function(u){if(u&&typeof u==='string'){if(_adRx.test(u))return;try{parent.postMessage({t:'vg-click',url:new URL(u,orig()).href},'*')}catch(x){}}};
}catch(x){}

/* 3. Block document.write ad script injections */
try{var _dw=document.write,_dwln=document.writeln;
  document.write=function(h){if(typeof h==='string'&&/<script/i.test(h)&&/window\\.open|location\\s*=|top\\.location/i.test(h))return;return _dw.apply(this,arguments)};
  document.writeln=function(h){if(typeof h==='string'&&/<script/i.test(h)&&/window\\.open|location\\s*=|top\\.location/i.test(h))return;return _dwln.apply(this,arguments)};
}catch(x){}

/* 4. Touch/click overlay blocker (mobile anti-clickjack) */
window.addEventListener('touchstart',function(e){
  var el=e.target;if(!el||!el.parentNode)return;
  try{
    var s=window.getComputedStyle(el);
    var op=parseFloat(s.opacity)||1;
    var zi=parseInt(s.zIndex)||0;
    if(op<0.15&&(s.position==='fixed'||s.position==='absolute')&&zi>500){
      e.preventDefault();e.stopImmediatePropagation();el.remove();return;
    }
    if(s.position==='fixed'&&zi>9000&&el.offsetWidth>window.innerWidth*0.8&&!el.querySelector('video,iframe[src*="player"],iframe[src*="embed"],.plyr,.video-js')){
      e.preventDefault();e.stopImmediatePropagation();el.remove();
    }
  }catch(x){}
},true);

/* 5. Periodic overlay killer (every 2s) */
function killOverlays(){
  try{document.querySelectorAll('div,section,aside').forEach(function(d){
    var s=window.getComputedStyle(d);
    var zi=parseInt(s.zIndex)||0;
    if(s.position==='fixed'&&zi>9000&&d.offsetWidth>window.innerWidth*0.5&&!d.querySelector('video,iframe[src*="player"],iframe[src*="embed"],.plyr,.video-js,[class*="player"],[id*="player"]')){
      d.remove();
    }
  })}catch(x){}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',killOverlays);
else killOverlays();
setInterval(killOverlays,2000);

/* ══ Block History API SPA navigation ══ */
var _oP=history.pushState,_oR=history.replaceState;
var _curPath=(function(){try{return new URL(orig()).pathname}catch(x){return location.pathname}})();
history.pushState=function(s,t,u){if(!u)return _oP.apply(this,arguments);
  try{var a=new URL(u,orig());if(a.pathname!==_curPath){parent.postMessage({t:'vg-click',url:a.href},'*');return}
  }catch(x){}return _oP.apply(this,arguments)};
history.replaceState=function(s,t,u){return _oR.apply(this,arguments)};
/* Intercept clicks on links — capture phase on window, first handler registered */
var SK=/^(javascript:|mailto:|tel:|data:|blob:)/i;
window.addEventListener('click',function(e){
  var a=e.target.closest('a[href]');if(!a)return;
  var h=a.getAttribute('href');if(!h||SK.test(h))return;
  if(h==='#'||(h.charAt(0)==='#'&&h.indexOf('/')<0))return;
  e.preventDefault();e.stopImmediatePropagation();e.stopPropagation();
  try{var abs=new URL(h,orig()).href;
  if(abs.startsWith('http')){
    try{document.body.style.pointerEvents='none';document.body.style.opacity='0.3'}catch(x){}
    parent.postMessage({t:'vg-click',url:abs},'*')}}catch(x){}
},true);
/* Intercept form submissions */
window.addEventListener('submit',function(e){
  var f=e.target;if(!f||f.tagName!=='FORM')return;
  e.preventDefault();e.stopImmediatePropagation();
  var act=f.getAttribute('action')||'';
  try{var abs=new URL(act||orig(),orig()).href;
  parent.postMessage({t:'vg-click',url:abs},'*')}catch(x){}
},true);
})();</scrip`+`t>`;

  // Insert polyfill + early interceptor as first scripts in <head>
  if (/<head([^>]*)>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/, `<head$1>${locationPolyfill}${earlyIntercept}`);
  }

  // Inject sniffer script before </body> (or at end)
  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, snifferScript + '</body>');
  } else {
    html += snifferScript;
  }

  // Return clean HTML — NO X-Frame-Options, NO CSP
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Core proxy helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Forward the incoming request body (as-is) to `upstreamUrl`.
 * Injects `authHeaders` into the upstream request.
 * Strips the client-side Authorization and X-Api-* headers from the forwarded request.
 * Returns the upstream response with CORS headers appended.
 */
// ─────────────────────────────────────────────────────────────────────────────
// POST /api/youtube-search — YouTube Data API v3 with multi-key rotation + KV cache
// Body: { q: "search query" }
// Returns: { videoId, title, cached } or { error }
// ─────────────────────────────────────────────────────────────────────────────

const YT_CACHE_TTL = 7 * 24 * 3600; // 7 days

async function proxyYoutubeSearch(request, env) {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'invalid JSON body' }, 400); }
  const query = (body.q || '').trim();
  if (!query) return jsonResponse({ error: 'missing q parameter' }, 400);
  // v1.41 — titre/artiste fournis séparément pour EXIGER le match du titre
  // (sinon une recherche "Artiste Titre" matchait l'artiste et renvoyait un autre
  // morceau du même artiste, ou un upload pirate). Rétro-compatible si absents.
  const aiTitle = (body.title || '').trim();
  const aiArtist = (body.artist || '').trim();

  // 1. Check KV cache first (before counting — cached = free)
  // v1.41 — clé versionnée (v2) + titre pour invalider le cache empoisonné v1.40
  const cacheKey = `ytcache:v2:${query.toLowerCase().replace(/\s+/g, ' ')}|${aiTitle.toLowerCase()}`;
  const cached = await env.GATEWAY_KV.get(cacheKey);
  if (cached) {
    try {
      const data = JSON.parse(cached);
      return jsonResponse({ videoId: data.videoId, title: data.title || '', cached: true });
    } catch { /* cache corrupted, continue to search */ }
  }

  // 0. Increment daily usage counter (only for real API calls, not cached)
  const today = new Date().toISOString().slice(0, 10);
  const usageKey = `ytusage:${today}`;
  env.GATEWAY_KV.get(usageKey).then(raw => {
    const count = parseInt(raw || '0', 10) + 1;
    env.GATEWAY_KV.put(usageKey, String(count), { expirationTtl: 172800 }).catch(() => {});
  }).catch(() => {});

  // 2. Load YOUTUBE_KEYS from KV (comma-separated string)
  const keysRaw = await resolveKey(env, 'YOUTUBE_KEYS');
  if (!keysRaw) return jsonResponse({ error: 'YOUTUBE_KEYS not configured' }, 503);
  const keys = keysRaw.split(',').map(k => k.trim()).filter(Boolean);
  if (!keys.length) return jsonResponse({ error: 'YOUTUBE_KEYS is empty' }, 503);

  // 3. Try each key with rotation — shuffle to spread load across projects
  const shuffled = keys.slice().sort(() => Math.random() - 0.5);
  let lastError = null;
  let quotaHits = 0;
  for (const apiKey of shuffled) {
    // After 3 consecutive 403s, all projects are likely exhausted — stop wasting API calls
    if (quotaHits >= 3) break;
    try {
      // Search top 12 results (more candidates pour filtrage post-search).
      // v1.38 — videoEmbeddable=true + videoSyndicated=true filtrent côté
      // Google les vidéos non-embeddables global flag + non-syndicated.
      // v1.39 — regionCode=FR + check additionnel post-search (status.embeddable
      // + regionRestriction) car YouTube laisse passer des vidéos avec
      // status.embeddable=true mais bloquées dans certaines régions par les
      // labels Sony/Universal/Warner. Le user est en France → on cible FR.
      const ytUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoSyndicated=true&regionCode=FR&relevanceLanguage=fr&maxResults=12&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(ytUrl);
      if (resp.status === 403) {
        lastError = 'quota exceeded';
        quotaHits++;
        continue;
      }
      if (!resp.ok) {
        lastError = `YouTube API error ${resp.status}`;
        continue;
      }
      const data = await resp.json();
      const items = data.items || [];
      if (!items.length) return jsonResponse({ videoId: null, title: null, cached: false });

      const ids = items.map(i => i.id?.videoId).filter(Boolean);
      // Duration filter: 90s–300s + v1.39 status/region filter
      let bestId = ids[0], bestTitle = items[0].snippet?.title || '';
      let lowConfidence = false;  // v1.41 — true si le meilleur candidat ne matche pas le titre demandé
      if (ids.length > 0) {
        try {
          // v1.39 — part=status,contentDetails,snippet pour avoir embeddable +
          // regionRestriction. status.embeddable peut être TRUE alors que la
          // vidéo est region-restricted (label upload). Le double check filtre
          // ces faux positifs qui causent error 150 dans l'iframe player.
          const vUrl = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet,status&id=${ids.join(',')}&key=${encodeURIComponent(apiKey)}`;
          const vResp = await fetch(vUrl);
          if (vResp.ok) {
            const vData = await vResp.json();
            // v1.41 — scoring EXIGEANT le match du titre + préférence chaîne officielle.
            // Cause racine du "mauvais audio" : sans contrainte de titre, une recherche
            // "Artiste Titre" matchait l'artiste et renvoyait un autre morceau du même
            // artiste (ou un upload pirate au même nom d'artiste). On exige donc que les
            // mots du TITRE demandé soient présents, et on préfère les chaînes Topic/VEVO/
            // artiste (audio officiel) aux agrégateurs/bootlegs.
            const STOP = new Set(['the','and','feat','ft','official','audio','officiel','video','lyric','lyrics','with','for','from','your','you','a']);
            const aiTitleToks = aiTitle.toLowerCase().replace(/\(.*?\)|\[.*?\]/g,' ').replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
            const artistToks = aiArtist.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(w => w.length > 1);
            const qLow = query.toLowerCase();
            const titleMatchRatio = (t) => { if (!aiTitleToks.length) return 1; return aiTitleToks.filter(w => t.includes(w)).length / aiTitleToks.length; };
            const scoreCandidate = (item) => {
              const t = (item.snippet?.title || '').toLowerCase();
              const ch = (item.snippet?.channelTitle || '').toLowerCase();
              let s = 0;
              // exigence TITRE (le levier #1 anti mauvais-morceau)
              const tm = titleMatchRatio(t);
              s += tm * 20;
              if (aiTitleToks.length && tm < 0.5) s -= 40;  // mauvais morceau → quasi-rejet
              // artiste présent dans le titre OU la chaîne
              if (artistToks.length) { const inT = artistToks.every(w => t.includes(w)); const inCh = artistToks.every(w => ch.includes(w)); s += (inT || inCh) ? 6 : -4; }
              // chaîne officielle (audio officiel = Topic/VEVO/chaîne artiste)
              if (/-\s*topic$/.test(ch)) s += 12;
              else if (ch.includes('vevo')) s += 10;
              else if (artistToks.length && artistToks.every(w => ch.includes(w))) s += 8;
              else if (ch.includes('official')) s += 4;
              // type
              if (t.includes('official audio') || t.includes('audio officiel')) s += 5;
              else if (t.includes('lyric')) s += 3;
              // anti-bootleg / fake
              if (/new song|leak|snippet|unreleased|fan made|fanmade|mashup|ai cover|reupload|re-upload/.test(t)) s -= 15;
              // anti-remix/cover/live/etc.
              if (t.includes('remix') && !qLow.includes('remix')) s -= 6;
              if (t.includes('cover') && !qLow.includes('cover')) s -= 6;
              if (t.includes('live') && !qLow.includes('live')) s -= 4;
              if (t.includes('karaoke') || t.includes('instrumental')) s -= 8;
              if (t.includes('reaction') || t.includes('tutorial')) s -= 10;
              if (t.includes('slowed') || t.includes('reverb') || t.includes('sped up')) s -= 7;
              if (t.includes('1 hour') || t.includes('10 hour') || t.includes('mix ')) s -= 8;
              if (t.includes('music video') || t.includes('official video') || / mv[\s\]|)]/i.test(t)) s -= 2;
              return s;
            };
            const sorted = (vData.items || []).slice().sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
            // v1.39 — Filtre dur sur status.embeddable + regionRestriction FR.
            // Une vidéo passe le filter SEULEMENT si :
            //   1. status.embeddable === true (flag global)
            //   2. status.privacyStatus === 'public'
            //   3. PAS dans contentDetails.regionRestriction.blocked.includes('FR')
            //   4. Si .allowed existe et n'inclut pas 'FR' → exclue
            const isPlayableInFR = (v) => {
              const st = v.status || {};
              if (!st.embeddable) return false;
              if (st.privacyStatus !== 'public') return false;
              const rr = v.contentDetails?.regionRestriction || {};
              if (Array.isArray(rr.blocked) && rr.blocked.includes('FR')) return false;
              if (Array.isArray(rr.allowed) && rr.allowed.length && !rr.allowed.includes('FR')) return false;
              return true;
            };
            const isDurationOk = (v) => {
              const dur = v.contentDetails?.duration || '';
              const m = dur.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
              if (!m) return false;
              const secs = (parseInt(m[1]||0)*3600) + (parseInt(m[2]||0)*60) + parseInt(m[3]||0);
              return secs >= 90 && secs <= 300;
            };
            // Ordre de préférence : durée OK + region OK > region OK seul > rien
            const valid = sorted.find(v => isPlayableInFR(v) && isDurationOk(v))
                       || sorted.find(v => isPlayableInFR(v));
            const chosen = valid || sorted[0];
            if (chosen) { bestId = chosen.id; bestTitle = chosen.snippet?.title || bestTitle; }
            // v1.41 — le morceau choisi matche-t-il le titre demandé ? Sinon lowConfidence.
            lowConfidence = aiTitleToks.length > 0 && chosen && titleMatchRatio((chosen.snippet?.title || '').toLowerCase()) < 0.5;
          }
        } catch (_) { /* status check failed, use first result */ }
      }

      // 4. Cache result in KV (fire-and-forget) — JAMAIS cacher un mauvais match
      if (bestId && !lowConfidence) {
        env.GATEWAY_KV.put(cacheKey, JSON.stringify({ videoId: bestId, title: bestTitle }), { expirationTtl: YT_CACHE_TTL }).catch(() => {});
      }

      return jsonResponse({ videoId: bestId, title: bestTitle, cached: false, lowConfidence });
    } catch (err) {
      lastError = err.message;
      continue;
    }
  }

  // All keys exhausted
  return jsonResponse({ error: 'all YouTube keys exhausted', detail: lastError }, 429);
}

async function proxyRequest(request, upstreamUrl, authHeaders, trace) {
  // Read body as raw bytes to forward regardless of content-type
  const body = await request.arrayBuffer();

  // Build clean headers for upstream (forward Content-Type, strip client auth/meta)
  const forwardHeaders = new Headers();
  const contentType = request.headers.get('Content-Type');
  if (contentType) forwardHeaders.set('Content-Type', contentType);

  // Inject upstream auth headers
  for (const [k, v] of Object.entries(authHeaders)) {
    forwardHeaders.set(k, v);
  }

  // Un refus local, même 503, ne constitue pas une tentative fournisseur.
  if (trace?.route) {
    trace.moteur = trace.route;
    trace.reseau = true;
  }
  const upstreamResp = await fetch(upstreamUrl, {
    method : request.method,
    headers: forwardHeaders,
    body   : body.byteLength > 0 ? body : undefined,
  });

  if (trace?.route) {
    trace.reseau = false;
    trace.initial = upstreamResp.status;
  }

  // Build response — whitelist safe headers only, append CORS
  const respHeaders = new Headers();
  for (const h of ['content-type', 'content-length']) {
    const val = upstreamResp.headers.get(h);
    if (val) respHeaders.set(h, val);
  }
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    respHeaders.set(k, v);
  }

  // v1.54 — Diagnostic « nom de modèle refusé ». Ce helper est partagé par TOUS les
  // providers LLM (DeepSeek, Mistral, Groq, Kimi, OpenRouter, GLM, OpenAI) : c'est le
  // seul endroit qui les couvre tous. On ne substitue RIEN (cf. suppression du fallback
  // silencieux en v1.53) — on nomme la cause pour qu'elle se lise en trois secondes.
  // Le 24/07/2026, DeepSeek a retiré `deepseek-chat` et les apps n'ont vu qu'un « 400 ».
  if ((upstreamResp.status === 400 || upstreamResp.status === 404) && body.byteLength > 0) {
    try {
      const reqJson = JSON.parse(new TextDecoder().decode(body));
      if (reqJson && reqJson.model) {
        // ASCII pur : un en-tête HTTP est du latin-1, un tiret cadratin y arrive mojibaké.
        respHeaders.set('X-Gateway-Diag',
          `modele-refuse: ${reqJson.model} (HTTP ${upstreamResp.status}) - aucune bascule automatique, par choix`);
        respHeaders.set('Access-Control-Expose-Headers', 'X-Gateway-Diag');
      }
    } catch (_) { /* body non-JSON → réponse inchangée */ }
  }

  return new Response(upstreamResp.body, {
    status : upstreamResp.status,
    headers: respHeaders,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/music-profile/get — Read music AI profile from KV
// ─────────────────────────────────────────────────────────────────────────────
async function handleMusicProfileGet(request, env) {
  let userId = 'default';
  try { const b = await request.json(); userId = b.userId || 'default'; } catch (_) {}
  const raw = await env.GATEWAY_KV.get(`musicai:profile:${userId}`);
  return jsonResponse(raw ? JSON.parse(raw) : {});
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/music-profile/save — Merge incoming profile with stored, write to KV
// v1.40 — anti perte de données multi-device : on FUSIONNE les tableaux sensibles
// (likeHistory / dislikeHistory / blacklist) avec ce qui est déjà en KV, au lieu
// d'un PUT brut (last-write-wins). PC et mobile partagent userId='default' : sans
// merge, le 2e save écrasait les likes de l'autre appareil. Les scalaires dérivés
// (tasteDNA, artistEquity, genreStats) sont régénérables → incoming gagne, sauf
// les compteurs monotones (totalSuggestions → max).
// ─────────────────────────────────────────────────────────────────────────────
const MUSICAI_LIMITS = { blacklist: 1800, likeHistory: 500, dislikeHistory: 200 };

function _mkKey(o) { return (o && (o.title || '') + '|||' + (o.artist || '')); }

// Union de deux tableaux d'objets {title,artist,ts,...}, dédup par title|||artist
// en gardant l'entrée au ts le plus récent, trié par ts, plafonné.
function _mergeRecords(stored, incoming, cap) {
  const map = new Map();
  for (const arr of [stored, incoming]) {
    if (!Array.isArray(arr)) continue;
    for (const it of arr) {
      if (!it || typeof it !== 'object') continue;
      const k = _mkKey(it);
      const prev = map.get(k);
      if (!prev || (it.ts || 0) >= (prev.ts || 0)) map.set(k, it);
    }
  }
  const out = [...map.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return cap && out.length > cap ? out.slice(-cap) : out;
}

function mergeMusicProfile(stored, incoming) {
  if (!stored || typeof stored !== 'object' || Object.keys(stored).length === 0) return incoming;
  const merged = { ...stored, ...incoming };
  // Tableaux sensibles → fusion (jamais d'écrasement)
  merged.likeHistory    = _mergeRecords(stored.likeHistory,    incoming.likeHistory,    MUSICAI_LIMITS.likeHistory);
  merged.dislikeHistory = _mergeRecords(stored.dislikeHistory, incoming.dislikeHistory, MUSICAI_LIMITS.dislikeHistory);
  // blacklist = tableau de strings "title|||artist" → union
  const bl = new Set([...(Array.isArray(stored.blacklist) ? stored.blacklist : []),
                      ...(Array.isArray(incoming.blacklist) ? incoming.blacklist : [])]);
  merged.blacklist = [...bl].slice(-MUSICAI_LIMITS.blacklist);
  // genreStats → max par genre (pas de double comptage, pas de perte d'un genre découvert ailleurs)
  const gs = {};
  for (const src of [stored.genreStats, incoming.genreStats]) {
    if (src && typeof src === 'object') for (const [k, v] of Object.entries(src)) gs[k] = Math.max(gs[k] || 0, Number(v) || 0);
  }
  merged.genreStats = gs;
  // Compteur monotone
  merged.totalSuggestions = Math.max(Number(stored.totalSuggestions) || 0, Number(incoming.totalSuggestions) || 0);
  return merged;
}

async function handleMusicProfileSave(request, env) {
  const body = await request.json();
  const userId = body.userId || 'default';
  const incoming = body.profile;
  if (!incoming || typeof incoming !== 'object') {
    return jsonResponse({ error: 'missing profile object' }, 400);
  }
  // Charger l'existant et fusionner (anti perte multi-device)
  let stored = null;
  try { const raw = await env.GATEWAY_KV.get(`musicai:profile:${userId}`); if (raw) stored = JSON.parse(raw); } catch (_) {}
  const profile = mergeMusicProfile(stored, incoming);
  profile.lastServerSync = Date.now();
  // Enforce max size ~512KB for safety
  const json = JSON.stringify(profile);
  if (json.length > 512 * 1024) {
    return jsonResponse({ error: 'profile too large (max 512KB)' }, 413);
  }
  await env.GATEWAY_KV.put(`musicai:profile:${userId}`, json);
  return jsonResponse({ ok: true, size: json.length, merged: !!stored, likes: (profile.likeHistory || []).length, blacklist: (profile.blacklist || []).length });
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/send-photo — send image to Telegram via multipart (base64 input)
// POST /api/send-video — send video to Telegram via URL
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/send-photo
 * Body: { chatId, base64, caption?, botToken }
 * Decodes base64 → Blob, sends multipart to Telegram sendPhoto.
 * Max body ~10MB.
 */
async function handleSendPhoto(request, env) {
  const body = await request.json();
  const { chatId, base64, caption, botToken } = body;

  if (!chatId || !base64 || !botToken) {
    return jsonResponse({ error: 'missing required fields: chatId, base64, botToken' }, 400);
  }

  // Guard: ~10MB base64 limit (decoded ~7.5MB)
  if (base64.length > 10 * 1024 * 1024) {
    return jsonResponse({ error: 'base64 payload too large (max 10MB)' }, 413);
  }

  try {
    // Decode base64 to binary
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/png' });

    // Build FormData
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', blob, 'image.png');
    if (caption) {
      form.append('caption', caption);
      form.append('parse_mode', 'Markdown');
    }

    // Send to Telegram
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      body: form,
    });

    const data = await resp.json();
    return jsonResponse(data, resp.ok ? 200 : resp.status);
  } catch (err) {
    return jsonResponse({ error: 'send-photo failed: ' + (err.message || String(err)) }, 500);
  }
}

/**
 * POST /api/send-video
 * Body: { chatId, videoUrl, caption?, botToken }
 * Sends video URL to Telegram sendVideo (Telegram fetches the URL).
 */
async function handleSendVideo(request, env) {
  const body = await request.json();
  const { chatId, videoUrl, caption, botToken } = body;

  if (!chatId || !videoUrl || !botToken) {
    return jsonResponse({ error: 'missing required fields: chatId, videoUrl, botToken' }, 400);
  }

  try {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('video', videoUrl); // Telegram accepts a direct URL
    if (caption) {
      form.append('caption', caption);
      form.append('parse_mode', 'Markdown');
    }

    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendVideo`, {
      method: 'POST',
      body: form,
    });

    const data = await resp.json();
    return jsonResponse(data, resp.ok ? 200 : resp.status);
  } catch (err) {
    return jsonResponse({ error: 'send-video failed: ' + (err.message || String(err)) }, 500);
  }
}

/**
 * POST /api/send-video-openai
 * Body: { videoId, chatId, caption?, botToken }
 * Downloads video from OpenAI API (using OPENAI_KEY from KV), uploads to Telegram.
 */
async function handleSendVideoOpenAI(request, env) {
  const body = await request.json();
  const { videoId, chatId, caption, botToken } = body;

  if (!videoId || !chatId || !botToken) {
    return jsonResponse({ error: 'missing required fields: videoId, chatId, botToken' }, 400);
  }

  try {
    const openaiKey = await kvGetKey(env, 'OPENAI_KEY');
    if (!openaiKey) {
      return jsonResponse({ error: 'OPENAI_KEY not configured in gateway' }, 500);
    }

    // Download video from OpenAI
    const dlResp = await fetch(`https://api.openai.com/v1/videos/${videoId}/content`, {
      headers: { 'Authorization': `Bearer ${openaiKey}` },
    });

    if (!dlResp.ok) {
      const errText = await dlResp.text();
      return jsonResponse({ error: `OpenAI download failed: ${dlResp.status} ${errText.substring(0, 200)}` }, 502);
    }

    const videoBlob = await dlResp.blob();

    // Upload to Telegram
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('video', videoBlob, 'video.mp4');
    if (caption) {
      form.append('caption', caption);
      form.append('parse_mode', 'Markdown');
    }

    const tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendVideo`, {
      method: 'POST',
      body: form,
    });

    const tgData = await tgResp.json();
    return jsonResponse(tgData, tgResp.ok ? 200 : tgResp.status);
  } catch (err) {
    return jsonResponse({ error: 'send-video-openai failed: ' + (err.message || String(err)) }, 500);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin route handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /admin/keys/list
 * Returns each known key as "set (N chars)" or "not set".
 */
/**
 * Un nom de clé désigne-t-il un SECRET (à masquer) ou une simple config (URL,
 * région, identifiant de dossier) qu'il est utile de lire en clair ?
 */
function isSecretName(name) {
  return /(_KEY|_KEYS|_SECRET|_TOKEN|_SA_JSON|^OPENAIKEY$)/.test(name);
}

/**
 * Masque une valeur secrète : on garde de quoi l'identifier, pas de quoi s'en servir.
 * Ex: "sk-proj-abc…xyz9 (164 chars)"
 */
function maskSecret(val) {
  if (typeof val !== 'string' || !val) return 'not set';
  const head = val.slice(0, val.startsWith('sk-') ? 7 : 4);
  const tail = val.slice(-4);
  return `${head}…${tail} (${val.length} chars)`;
}

async function adminKeysList(env) {
  // SECURITE (01/08/2026) — cet endpoint renvoyait les 46 secrets EN CLAIR, et il
  // était protégé par un ADMIN_TOKEN qui a été public sur GitHub du 06/03 au 01/08.
  // Il ne sert qu'à faire l'inventaire : une valeur masquée suffit à vérifier qu'une
  // clé est bien configurée. Pour récupérer une valeur réelle : /admin/keys/get,
  // une clé à la fois et nommément. Voir security-incident-2026-08-01/ROADMAP.md
  const result = {};
  const put = async (name) => {
    const val = await kvGetKey(env, name);
    if (!val) { result[name] = 'not set'; return; }
    result[name] = isSecretName(name) ? maskSecret(val) : val;
  };
  // KNOWN_KEYS toujours présents (avec statut)
  for (const name of KNOWN_KEYS) await put(name);
  // Clés custom (ex: *_SHARE) via KV.list
  const listed = await env.GATEWAY_KV.list({ prefix: 'key:' });
  for (const item of listed.keys) {
    const name = item.name.replace(/^key:/, '');
    if (!KNOWN_KEYS.includes(name)) await put(name);
  }
  return jsonResponse(result);
}

/**
 * POST /admin/keys/set
 * Body: { key: "GEMINI_KEY", value: "AIza..." }
 */
async function adminKeysSet(request, env, ctx, ip) {
  const body = await request.json().catch(() => null);
  if (!body || !body.key || !body.value) {
    return jsonResponse({ error: 'missing required fields: key, value' }, 400);
  }
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.key)) {
    return jsonResponse({ error: `invalid key name "${body.key}". Use uppercase letters, digits, underscores.` }, 400);
  }

  await kvSetKey(env, body.key, body.value);

  // Async audit log
  ctx.waitUntil(writeAuditLog(env, { action: 'set', key_name: body.key, ip }));

  return jsonResponse({ ok: true, key: body.key });
}

/**
 * POST /admin/keys/delete
 * Body: { key: "GEMINI_KEY" }
 */
async function adminKeysDelete(request, env, ctx, ip) {
  const body = await request.json().catch(() => null);
  if (!body || !body.key) {
    return jsonResponse({ error: 'missing required field: key' }, 400);
  }
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.key)) {
    return jsonResponse({ error: `invalid key name "${body.key}". Use uppercase letters, digits, underscores.` }, 400);
  }

  await kvDeleteKey(env, body.key);

  ctx.waitUntil(writeAuditLog(env, { action: 'delete', key_name: body.key, ip }));

  return jsonResponse({ ok: true, key: body.key });
}

/**
 * POST /admin/keys/get
 * Body: { key: "GEMINI_KEY" }
 * Returns the raw value stored in KV for the given key name.
 */
async function adminKeysGet(request, env) {
  const body = await request.json().catch(() => null);
  if (!body || !body.key) {
    return jsonResponse({ error: 'missing required field: key' }, 400);
  }
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.key)) {
    return jsonResponse({ error: `invalid key name "${body.key}". Use uppercase letters, digits, underscores.` }, 400);
  }

  const value = await kvGetKey(env, body.key);
  if (value === null) {
    return jsonResponse({ ok: false, error: 'not found' }, 404);
  }
  return jsonResponse({ ok: true, key: body.key, value });
}

/**
 * POST /admin/keys/status
 * Pings each configured upstream API with a minimal authenticated request.
 * Returns { statuses: { GEMINI_KEY: { ok, status }, ... } }
 */
async function adminKeysStatus(env) {
  const checks = {
    GEMINI_KEY    : pingGemini,
    GROQ_KEY      : pingGroq,
    OPENAI_KEY    : pingOpenai,
    DEEPL_KEY     : pingDeepl,
    ASSEMBLYAI_KEY: pingAssemblyai,
    DEEPSEEK_KEY  : pingDeepSeek,
    MISTRAL_KEY   : pingMistral,
    AZURE_KEY     : pingAzure,
    CLAUDE_KEY    : pingClaude,
    DEEPGRAM_KEY  : pingDeepgram,
    PIAPI_KEY     : pingPiapi,
    // AZURE_REGION, WORKER_URL are config values — skip ping
  };

  const statuses = {};

  await Promise.all(
    KNOWN_KEYS.map(async (name) => {
      const apiKey = await resolveKey(env, name);
      if (!apiKey) {
        statuses[name] = { ok: false, status: 'not configured' };
        return;
      }
      try {
        const result = await checks[name](apiKey);
        statuses[name] = result;
      } catch (err) {
        statuses[name] = { ok: false, status: `error: ${err.message}` };
      }
    })
  );

  return jsonResponse({ statuses });
}

// ─────────────────────────────────────────────────────────────────────────────
// Ping helpers (minimal API health checks)
// ─────────────────────────────────────────────────────────────────────────────

async function pingGemini(apiKey) {
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
    { method: 'GET' }
  );
  return { ok: resp.ok, status: resp.status };
}

async function pingGroq(apiKey) {
  const resp = await fetch('https://api.groq.com/openai/v1/models', {
    method : 'GET',
    headers: { 'Authorization': `Bearer ${apiKey}` },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingOpenai(apiKey) {
  const resp = await fetch('https://api.openai.com/v1/models', {
    method : 'GET',
    headers: { 'Authorization': `Bearer ${apiKey}` },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingDeepl(apiKey) {
  // Try free tier first; detect pro vs free by attempting both if needed
  // The variant is unknown at this level so we try free-tier endpoint
  const resp = await fetch('https://api-free.deepl.com/v2/usage', {
    method : 'GET',
    headers: { 'DeepL-Auth-Key': apiKey },
  });
  // A 403 on free tier with a pro key is common — try pro variant
  if (resp.status === 403) {
    const respPro = await fetch('https://api.deepl.com/v2/usage', {
      method : 'GET',
      headers: { 'DeepL-Auth-Key': apiKey },
    });
    return { ok: respPro.ok, status: respPro.status, variant: 'pro' };
  }
  return { ok: resp.ok, status: resp.status, variant: 'free' };
}

async function pingDeepSeek(apiKey) {
  const resp = await fetch('https://api.deepseek.com/v1/models', {
    method : 'GET',
    headers: { 'Authorization': `Bearer ${apiKey}` },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingMistral(apiKey) {
  const resp = await fetch('https://api.mistral.ai/v1/models', {
    method : 'GET',
    headers: { 'Authorization': `Bearer ${apiKey}` },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingAzure(apiKey) {
  const resp = await fetch('https://api.cognitive.microsofttranslator.com/languages?api-version=3.0', {
    method : 'GET',
    headers: { 'Ocp-Apim-Subscription-Key': apiKey },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingAssemblyai(apiKey) {
  const resp = await fetch('https://api.assemblyai.com/v2/account', {
    method : 'GET',
    headers: { 'Authorization': apiKey },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingClaude(apiKey) {
  const resp = await fetch('https://api.anthropic.com/v1/models', {
    method : 'GET',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
  });
  return { ok: resp.ok, status: resp.status };
}

async function pingPiapi(apiKey) {
  const resp = await fetch('https://api.piapi.ai/api/v1/task/nonexistent', {
    method : 'GET',
    headers: { 'X-API-Key': apiKey },
  });
  // 400 "failed to find task" = API responds (key valid), 401/403 = bad key
  return { ok: resp.status === 400 || resp.ok, status: resp.status };
}

async function pingDeepgram(apiKey) {
  const resp = await fetch('https://api.deepgram.com/v1/projects', {
    method : 'GET',
    headers: { 'Authorization': `Token ${apiKey}` },
  });
  return { ok: resp.ok, status: resp.status };
}

// ─────────────────────────────────────────────────────────────────────────────
// Rate limiting (KV-based, sliding 1-minute window)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check and increment rate-limit counter for `type` (api|adm) and `ip`.
 * Uses fire-and-forget (ctx.waitUntil) for the KV increment to avoid latency.
 * Returns a 429 Response if limit exceeded, otherwise null.
 */
async function checkRateLimit(env, ctx, type, ip, maxPerMin) {
  const window = Math.floor(Date.now() / 60000);
  const kvKey  = `rl:${type}:${ip}:${window}`;

  // Read current count synchronously (needed to decide whether to reject)
  const raw   = await env.GATEWAY_KV.get(kvKey);
  const count = raw ? parseInt(raw, 10) : 0;

  if (count >= maxPerMin) {
    return jsonResponse(
      { error: 'rate limit exceeded', retry_after: 60 },
      429,
      { 'Retry-After': '60' }
    );
  }

  // Increment counter fire-and-forget
  ctx.waitUntil(
    env.GATEWAY_KV.put(kvKey, String(count + 1), { expirationTtl: RL_TTL_SEC })
      .catch(err => console.error('[gateway] rl increment error', err))
  );

  return null; // allowed
}

// ─────────────────────────────────────────────────────────────────────────────
// KV helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Read a named API key: first from KV (managed), fallback to env secret. */
async function resolveKey(env, name) {
  const fromKV = await kvGetKey(env, name);
  if (fromKV) return fromKV;
  // Fallback to env secret (set via `wrangler secret put`)
  return env[name] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// LTX pod reaper — filet de sécurité anti-fuite RunPod (cron + heartbeat)
//
// Problème : le watchdog anti-fuite est LOCAL (proxy _studio_llm_proxy.py). Quand le PC de
// Quang dort/s'éteint, le proxy gèle -> plus personne ne coupe le pod -> fuite (incident
// 28->29/06 : pod ltx-gs resté ~11h à 3,29 $/h, ~38 $ + auto-topups déclenchés).
//
// Solution : le proxy poste un heartbeat (POST /api/ltx_heartbeat) toutes les 30s tant qu'il
// gère un pod. Ce cron (toutes les 2 min) coupe tout pod `ltx-gs` RUNNING dont le heartbeat
// est périmé (> 5 min => proxy mort/PC en veille) ou orphelin. Garde-fous : JAMAIS le pod fixe
// Muse 7w8fxrvukudn7q, JAMAIS un pod d'uptime < 2 min (protège un démarrage).
// ─────────────────────────────────────────────────────────────────────────────
const RUNPOD_GQL              = 'https://api.runpod.io/graphql';
const RUNPOD_UA               = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const LTX_POD_NAME            = 'ltx-gs';            // nom donné aux pods éphémères LTX (deploy_ltx_pod)
const LTX_PROTECTED_POD       = '7w8fxrvukudn7q';   // pod Muse fixe (volume 150Go) — NE JAMAIS terminer
const LTX_REAPER_GRACE_MS     = 5 * 60 * 1000;      // heartbeat périmé au-delà => proxy mort / PC en veille
const LTX_REAPER_MIN_UPTIME_S = 120;                // ne coupe jamais un pod tout juste démarré

async function runpodGraphql(token, query, variables) {
  const r = await fetch(RUNPOD_GQL, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': RUNPOD_UA },
    body: JSON.stringify(variables ? { query, variables } : { query }),
  });
  return r.json().catch(() => ({}));
}

/** POST /api/ltx_heartbeat — le proxy signale qu'un pod LTX est géré localement. body {podId, busy}. podId vide => clear. */
async function handleLtxHeartbeat(request, env) {
  let body; try { body = await request.json(); } catch { return jsonResponse({ error: 'invalid JSON' }, 400); }
  const podId = (body && body.podId ? String(body.podId) : '').trim();
  if (!podId) { await env.GATEWAY_KV.delete('ltx:hb'); return jsonResponse({ ok: true, cleared: true }); }
  if (!/^[a-z0-9]{6,24}$/i.test(podId)) return jsonResponse({ error: 'invalid podId' }, 400);
  await env.GATEWAY_KV.put('ltx:hb', JSON.stringify({ podId, busy: !!(body && body.busy), ts: Date.now() }), { expirationTtl: 3600 });
  return jsonResponse({ ok: true });
}

// ─────────────────────────────────────────────────────────────────────────────
// Cost watch — surveillance AUTONOME des couts OpenAI (cron)
//
// POURQUOI : le watcher local (cloudcli-dashboard/cost_watch.py, tache Windows 09:15)
// ne tourne QUE si le PC de Quang est allume. Or le 28/08/2026 une cle Anthropic volee
// a brule 97,79 $ en 17 minutes A 03H46, PC ETEINT : aucune surveillance locale n'aurait
// pu voir passer ca. Meme raisonnement que le LTX reaper juste en dessous.
// Ce jumeau tourne chez Cloudflare, 24/7, independamment du PC.
//
// Il ALERTE, il ne bloque rien (le plafond dur cote OpenAI est la digue ; ceci est le
// detecteur). Deux motifs, comme la version locale :
//   - seuil absolu    : une grosse journee reste une grosse journee
//   - ANOMALIE        : >= 4x la mediane des 14 j, MEME SOUS LE SEUIL. C'est le motif
//                       qui compte : le 17/09 etait a 1,50 $ (invisible a 5 $) mais
//                       75x la mediane, et c'etait le premier jour de la derive.
// ─────────────────────────────────────────────────────────────────────────────
const COSTWATCH_SEUIL_JOUR = 5.00;   // USD / jour
const COSTWATCH_FACTEUR    = 4.0;    // x mediane 14 j
const COSTWATCH_PLANCHER   = 0.50;   // en dessous : bruit, on ne crie pas
const COSTWATCH_CHAT_ID    = '5867229613';

async function costWatchTelegram(env, texte) {
  const token = await resolveKey(env, 'TELEGRAM_BOT_TOKEN');
  if (!token) return { sent: false, reason: 'TELEGRAM_BOT_TOKEN absent' };
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: COSTWATCH_CHAT_ID, text: texte, disable_web_page_preview: true }),
    });
    return { sent: r.ok, status: r.status };
  } catch (e) {
    return { sent: false, reason: String(e).slice(0, 120) };
  }
}

/** Coeur du cost watch. opts.force => ignore la garde "1x/jour" (pour tester). */
async function runCostWatch(env, opts = {}) {
  const force = !!opts.force;
  const out = { ts: Date.now(), ran: false, alerts: [], days: {} };

  // Garde : le cron tourne toutes les 2 min, on ne veut qu'UN passage par jour.
  const auj = new Date().toISOString().slice(0, 10);
  if (!force) {
    const last = await env.GATEWAY_KV.get('costwatch:lastday');
    if (last === auj) return out;
  }

  const adminKey = await resolveKey(env, 'OPENAI_ADMIN_KEY');
  if (!adminKey) {
    out.error = 'OPENAI_ADMIN_KEY absente (KV key:OPENAI_ADMIN_KEY ou secret)';
    return out;   // on NE marque PAS la garde : on reessaiera au prochain cron
  }

  const debut = Math.floor(Date.now() / 1000) - 15 * 86400;
  let data;
  try {
    const r = await fetch(
      `https://api.openai.com/v1/organization/costs?start_time=${debut}&bucket_width=1d&limit=16`,
      { headers: { Authorization: `Bearer ${adminKey}` } });
    if (!r.ok) { out.error = `API costs HTTP ${r.status}`; return out; }
    data = await r.json();
  } catch (e) {
    out.error = 'API costs injoignable: ' + String(e).slice(0, 120);
    return out;
  }

  const jours = {};
  for (const b of (data.data || [])) {
    const d = new Date(b.start_time * 1000).toISOString().slice(0, 10);
    let t = 0;
    for (const res of (b.results || [])) t += ((res.amount || {}).value || 0);
    jours[d] = (jours[d] || 0) + t;
  }
  out.days = jours;
  if (!Object.keys(jours).length) { out.error = 'aucun jour renvoye'; return out; }

  const hier = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const passes = Object.keys(jours).filter(d => d !== auj && d !== hier).map(d => jours[d]).sort((a, b) => a - b);
  const mediane = passes.length
    ? (passes.length % 2 ? passes[(passes.length - 1) / 2]
                         : (passes[passes.length / 2 - 1] + passes[passes.length / 2]) / 2)
    : 0;

  for (const jour of [hier, auj]) {
    const m = jours[jour] || 0;
    if (m < COSTWATCH_PLANCHER) continue;
    if (m >= COSTWATCH_SEUIL_JOUR) {
      out.alerts.push(`[seuil] openai : ${m.toFixed(2)} USD le ${jour} (seuil ${COSTWATCH_SEUIL_JOUR.toFixed(2)})`);
    } else if (mediane > 0 && m >= COSTWATCH_FACTEUR * mediane) {
      out.alerts.push(`[anomalie] openai : ${m.toFixed(2)} USD le ${jour} = ${Math.round(m / mediane)}x la mediane 14 j (${mediane.toFixed(2)} USD)`);
    }
  }

  out.ran = true;
  out.mediane = mediane;
  await env.GATEWAY_KV.put('costwatch:lastday', auj, { expirationTtl: 172800 });

  // L'ENVOI D'ABORD, LA TRACE ENSUITE. Ecrire l'etat avant d'envoyer laisserait
  // `telegram` absent du KV : on ne saurait jamais si l'alerte est REELLEMENT partie.
  // Un detecteur dont on ignore s'il a alerte ne vaut rien (constate au 1er run, 21/09).
  if (out.alerts.length) {
    const msg = 'ALERTE COUTS API (gateway, autonome)\n\n' + out.alerts.join('\n')
              + '\n\nDetail : python cloudcli-dashboard/cost_watch.py';
    out.telegram = await costWatchTelegram(env, msg);
  } else {
    out.telegram = { sent: false, reason: 'aucune alerte a envoyer' };
  }
  await env.GATEWAY_KV.put('costwatch:last', JSON.stringify(out), { expirationTtl: 1209600 });
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// runSoldeWatch — les fournisseurs RECHARGEABLES (v1.59, 21/09/2026)
//
// deepseek, moonshot-kimi, runpod et piapi n'exposent pas de depense quotidienne, seulement
// un SOLDE. On releve donc le solde une fois par jour (1er cron apres minuit UTC) et la
// depense est la BAISSE entre deux releves consecutifs. Une hausse = une recharge : ce jour-la
// est inconnu (depense et recharge melangees) et n'est ni compte ni alerte.
//
// Alertes, comme le jumeau OpenAI : seuil absolu, ANOMALIE (>= 4x la mediane des baisses
// passees, des 3 points d'historique), plus SOLDE BAS. Une sonde qui ne repond pas est une
// alerte « casse » : un watcher qui ne sait pas doit crier.
//
// Garde et trace SEPAREES de runCostWatch : une panne de la cle Admin OpenAI ne doit pas
// eteindre la surveillance des soldes.
//
// LIMITES ASSUMEES (revue 21/09) : une recharge le MEME jour qu'une grosse conso la masque ;
// un jour sans releve n'est pas compare (improbable : cron toutes les 2 min) ; l'anomalie
// attend 3 points d'historique (le seuil absolu couvre l'intervalle). Filet dans les 3 cas :
// l'alerte SOLDE BAS. opts.dryRun (var SOLDES_DRYRUN=1, pour
// `wrangler dev --test-scheduled`) : sondes reelles, AUCUNE ecriture KV, AUCUN Telegram.
// ─────────────────────────────────────────────────────────────────────────────
// Les seuils sont en USD. DeepSeek peut facturer en CNY : converti au taux approximatif
// ci-dessous POUR LES SEUILS SEULEMENT (ordre de grandeur, pas de la comptabilite).
const SOLDE_CNY_USD = 0.14;
const SOLDE_FOURNISSEURS = {
  // v1.61 : 5 -> 1 $. Journee normale ~0,10 $ ; le vol du 23-26/09 (1,35 a 1,72 $/j) passait sous 5 $.
  deepseek: { seuilJour: 1.00,  soldeBas: 1.00 },
  moonshot: { seuilJour: 5.00,  soldeBas: 1.00 },
  runpod:   { seuilJour: 15.00, soldeBas: 5.00 },   // pods GPU : une session LTX coute ~3 $/h
  piapi:    { seuilJour: 5.00,  soldeBas: 1.00 },
};

/** Chaque sonde renvoie { solde, devise } ou leve une Error au message court. */
const SONDES_SOLDE = {
  async deepseek(env) {
    const k = await resolveKey(env, 'DEEPSEEK_KEY');
    if (!k) throw new Error('DEEPSEEK_KEY absente');
    const r = await fetch('https://api.deepseek.com/user/balance', { headers: { Authorization: `Bearer ${k}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const infos = j.balance_infos || [];
    const b = infos.find(x => x.currency === 'USD') || infos[0];
    if (!b || b.total_balance === undefined) throw new Error('format inattendu (balance_infos)');
    return { solde: Number(b.total_balance), devise: b.currency };
  },
  async moonshot(env) {
    const k = await resolveKey(env, 'MOONSHOT_KEY');
    if (!k) throw new Error('MOONSHOT_KEY absente');
    const r = await fetch('https://api.moonshot.ai/v1/users/me/balance', { headers: { Authorization: `Bearer ${k}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const v = j.data && j.data.available_balance;
    if (v === undefined) throw new Error('format inattendu (data.available_balance)');
    return { solde: Number(v), devise: 'USD' };
  },
  async runpod(env) {
    const k = await resolveKey(env, 'RUNPOD_KEY');
    if (!k) throw new Error('RUNPOD_KEY absente');
    const d = await runpodGraphql(k, 'query{ myself{ clientBalance currentSpendPerHr } }');
    const m = d && d.data && d.data.myself;
    if (!m || m.clientBalance === undefined || m.clientBalance === null) {
      throw new Error(d && d.errors ? JSON.stringify(d.errors).slice(0, 100) : 'format inattendu (myself.clientBalance)');
    }
    return { solde: Number(m.clientBalance), devise: 'USD', parHeure: Number(m.currentSpendPerHr || 0) };
  },
  async piapi(env) {
    const k = await resolveKey(env, 'PIAPI_KEY');
    if (!k) throw new Error('PIAPI_KEY absente');
    const r = await fetch('https://api.piapi.ai/account/info', { headers: { 'X-API-Key': k } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const d = j.data || {};
    const v = d.equivalent_in_usd !== undefined ? d.equivalent_in_usd : undefined;
    if (v === undefined) throw new Error('format inattendu (data.equivalent_in_usd)');
    return { solde: Number(v), devise: 'USD' };
  },
};

function _medianeSolde(xs) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Baisses journalieres a partir de { 'YYYY-MM-DD': solde }. Recharge (hausse) => jour ignore. */
function baissesDepuisSoldes(soldes) {
  const jours = Object.keys(soldes).sort();
  const out = {};
  for (let i = 1; i < jours.length; i++) {
    const avant = jours[i - 1], ap = jours[i];
    if ((Date.parse(ap) - Date.parse(avant)) !== 86400000) continue;   // trou : pas de comparaison
    const baisse = soldes[avant] - soldes[ap];
    if (baisse >= 0) out[ap] = Math.round(baisse * 1e6) / 1e6;
  }
  return out;
}

async function runSoldeWatch(env, opts = {}) {
  const dryRun = !!opts.dryRun;
  const out = { ts: Date.now(), ran: false, dryRun, alerts: [], soldes: {} };
  const auj = new Date().toISOString().slice(0, 10);
  if (!dryRun && !opts.force) {
    const last = await env.GATEWAY_KV.get('soldewatch:lastday');
    if (last === auj) return runSoldeIntraday(env, auj);
  }

  let hist = {};
  try { hist = JSON.parse((await env.GATEWAY_KV.get('soldewatch:hist')) || '{}'); } catch { hist = {}; }

  for (const [nom, sonde] of Object.entries(SONDES_SOLDE)) {
    const conf = SOLDE_FOURNISSEURS[nom];
    let rel;
    try {
      rel = await sonde(env);
      if (!Number.isFinite(rel.solde)) throw new Error('solde non numerique');
    } catch (e) {
      out.soldes[nom] = { erreur: String(e.message || e).slice(0, 140) };
      out.alerts.push(`[casse] ${nom} : sonde de solde muette (${out.soldes[nom].erreur})`);
      continue;
    }
    const taux = rel.devise === 'CNY' ? SOLDE_CNY_USD : 1;
    const h = hist[nom] || {};
    h[auj] = rel.solde;
    for (const d of Object.keys(h).sort().slice(0, -16)) delete h[d];   // 16 jours glissants
    hist[nom] = h;

    const baisses = baissesDepuisSoldes(h);
    const dBaisse = baisses[auj];                          // conso des ~24 h avant ce releve
    const passees = Object.keys(baisses).filter(d => d !== auj).map(d => baisses[d]);
    const mediane = _medianeSolde(passees);
    out.soldes[nom] = { solde: rel.solde, devise: rel.devise, baisse24h: dBaisse ?? null,
                        mediane: passees.length ? mediane : null, ...(rel.parHeure !== undefined ? { parHeure: rel.parHeure } : {}) };

    if (dBaisse !== undefined && dBaisse * taux >= COSTWATCH_PLANCHER) {
      if (dBaisse * taux >= conf.seuilJour) {
        out.alerts.push(`[seuil] ${nom} : ${dBaisse.toFixed(2)} ${rel.devise} consommes en 24 h (seuil ${conf.seuilJour.toFixed(2)} USD)`);
      } else if (passees.length >= 3 && mediane > 0 && dBaisse >= COSTWATCH_FACTEUR * mediane) {
        out.alerts.push(`[anomalie] ${nom} : ${dBaisse.toFixed(2)} ${rel.devise} en 24 h = ${Math.round(dBaisse / mediane)}x la mediane (${mediane.toFixed(2)})`);
      }
    }
    if (rel.solde * taux < conf.soldeBas) {
      out.alerts.push(`[solde-bas] ${nom} : ${rel.solde.toFixed(2)} ${rel.devise} restants (plancher ${conf.soldeBas.toFixed(2)} USD)`);
    }
  }

  out.ran = true;
  if (dryRun) {
    console.log('[solde-watch] DRYRUN', JSON.stringify(out));
    return out;
  }
  await env.GATEWAY_KV.put('soldewatch:hist', JSON.stringify(hist));
  await env.GATEWAY_KV.put('soldewatch:lastday', auj, { expirationTtl: 172800 });
  // L'ENVOI D'ABORD, LA TRACE ENSUITE (meme raison que runCostWatch).
  if (out.alerts.length) {
    const msg = 'ALERTE SOLDES API (gateway, autonome)\n\n' + out.alerts.join('\n')
              + '\n\nTrace : GATEWAY_KV soldewatch:last';
    out.telegram = await costWatchTelegram(env, msg);
  } else {
    out.telegram = { sent: false, reason: 'aucune alerte a envoyer' };
  }
  await env.GATEWAY_KV.put('soldewatch:last', JSON.stringify(out), { expirationTtl: 1209600 });
  return out;
}

// v1.61 (26/09/2026) — controle HORAIRE entre deux releves quotidiens.
// Constat : cle DeepSeek volee du 23 au 26/09. Le releve n'avait lieu qu'une fois par jour (~00 h UTC) :
// les 7,40 $ brules le 26 n'auraient ete vus que le 27. Et la mediane s'empoisonne des le 2e jour de vol.
// Ici : au plus une fois par heure, baisse depuis le releve du jour (hist[auj]) vs seuilJour.
// Une seule alerte par fournisseur et par jour. N'ecrit JAMAIS dans l'historique (reste quotidien).
async function runSoldeIntraday(env, auj) {
  const out = { ts: Date.now(), intraday: true, alerts: [], soldes: {} };
  if (await env.GATEWAY_KV.get('soldewatch:intraday_verrou')) return out;
  await env.GATEWAY_KV.put('soldewatch:intraday_verrou', '1', { expirationTtl: 3600 });
  let hist = {};
  try { hist = JSON.parse((await env.GATEWAY_KV.get('soldewatch:hist')) || '{}'); } catch { hist = {}; }
  for (const [nom, sonde] of Object.entries(SONDES_SOLDE)) {
    const base = (hist[nom] || {})[auj];
    if (!Number.isFinite(base)) continue;
    if (await env.GATEWAY_KV.get(`soldewatch:alerte:${nom}:${auj}`)) continue;
    let rel;
    try { rel = await sonde(env); } catch { continue; }      // une sonde muette est signalee par le releve quotidien
    if (!Number.isFinite(rel.solde)) continue;
    const taux = rel.devise === 'CNY' ? SOLDE_CNY_USD : 1;
    const baisse = base - rel.solde;                          // < 0 = recharge : rien a dire
    out.soldes[nom] = { solde: rel.solde, devise: rel.devise, baisseDepuisReleve: Math.round(baisse * 100) / 100 };
    if (baisse * taux >= SOLDE_FOURNISSEURS[nom].seuilJour) {
      out.alerts.push(`[intraday] ${nom} : ${baisse.toFixed(2)} ${rel.devise} consommes depuis le releve de ce matin `
                    + `(seuil ${SOLDE_FOURNISSEURS[nom].seuilJour.toFixed(2)} USD/jour)`);
      await env.GATEWAY_KV.put(`soldewatch:alerte:${nom}:${auj}`, '1', { expirationTtl: 172800 });
    }
  }
  if (out.alerts.length) {
    const msg = 'ALERTE SOLDES API (gateway, controle horaire)\n\n' + out.alerts.join('\n')
              + '\n\nUne cle volee se voit ici en premier. Trace : GATEWAY_KV soldewatch:intraday';
    out.telegram = await costWatchTelegram(env, msg);
  }
  await env.GATEWAY_KV.put('soldewatch:intraday', JSON.stringify(out), { expirationTtl: 1209600 });
  return out;
}

/** Coeur du reaper : liste les pods, décide, termine. opts.dryRun => ne termine pas, renvoie juste les décisions. */
async function runLtxReaper(env, opts = {}) {
  const dryRun = !!opts.dryRun;
  const out = { ts: Date.now(), dryRun, checked: 0, killed: [], kept: [], errors: [] };
  const readKey  = await resolveKey(env, 'RUNPOD_KEY');
  const writeKey = await resolveKey(env, 'RUNPOD_WRITE_KEY');
  if (!readKey || !writeKey) { out.errors.push('runpod keys missing'); return out; }

  const d = await runpodGraphql(readKey, 'query{ myself{ pods{ id name desiredStatus runtime{ uptimeInSeconds } } } }');
  if (d.errors) out.errors.push(JSON.stringify(d.errors).slice(0, 200));
  const pods = (((d.data || {}).myself || {}).pods) || [];

  const hbRaw = await env.GATEWAY_KV.get('ltx:hb');
  let hb = null; try { hb = hbRaw ? JSON.parse(hbRaw) : null; } catch {}
  const now = Date.now();
  const hbFresh = !!(hb && hb.podId && (now - hb.ts) < LTX_REAPER_GRACE_MS);
  out.heartbeat = hb ? { podId: hb.podId, ageS: Math.round((now - hb.ts) / 1000), fresh: hbFresh } : null;

  for (const p of pods) {
    if (p.id === LTX_PROTECTED_POD) continue;   // pod Muse fixe : jamais touché
    if (p.name !== LTX_POD_NAME) continue;       // uniquement les pods éphémères LTX
    if (p.desiredStatus !== 'RUNNING') continue;
    out.checked++;
    const uptime = (p.runtime && p.runtime.uptimeInSeconds) || 0;
    if (uptime < LTX_REAPER_MIN_UPTIME_S) { out.kept.push({ id: p.id, why: 'fresh-start', uptime }); continue; }
    let why = null;
    if (!hbFresh) why = 'no-heartbeat';                  // proxy mort / PC en veille
    else if (hb.podId !== p.id) why = 'orphan';          // pod orphelin distinct du pod géré
    if (!why) { out.kept.push({ id: p.id, why: 'active-session', uptime }); continue; }
    if (dryRun) { out.killed.push({ id: p.id, why, uptime, dryRun: true }); continue; }
    const td = await runpodGraphql(writeKey, 'mutation{ podTerminate(input:{podId:"' + p.id + '"}) }');
    const okKill = !td.errors;
    out.killed.push({ id: p.id, why, uptime, ok: okKill, err: td.errors ? JSON.stringify(td.errors).slice(0, 160) : undefined });
    await env.GATEWAY_KV.put('ltx:reaper:' + now + ':' + p.id, JSON.stringify({ podId: p.id, why, uptime, ok: okKill }), { expirationTtl: 7 * 24 * 3600 });
  }
  return out;
}

// v1.74 (05/10) : cache memoire PAR ISOLAT (60 s) des cles d'API. Mesure du 05/10 : au datacenter CDG,
// `key:GROQ_KEY` se lisait en 5,08 s A CHAQUE appel (cache KV local inoperant pour cette cle) ; /config en
// est sorti (v1.73, list des noms) mais /api/groq a besoin de la VALEUR. Avec ce cache, une lecture lente
// coute au pire 1 fois par minute et par isolat, plus a chaque appel. 60 s = delai max de prise en compte
// d'une rotation faite ailleurs (le set/delete local invalide tout de suite).
// Toute lecture > 1 s est tracee dans Analytics Engine (blob1 = '#kv-lent') : la lenteur se MESURE.
const _cacheCles = new Map();
const CACHE_CLES_MS = 60 * 1000;

async function kvGetKey(env, name) {
  const c = _cacheCles.get(name);
  if (c && Date.now() - c.t < CACHE_CLES_MS) return c.v;
  const d = Date.now();
  const v = await env.GATEWAY_KV.get(`key:${name}`);
  const ms = Date.now() - d;
  if (ms > 1000 && env.GATEWAY_LOG) {
    try { env.GATEWAY_LOG.writeDataPoint({ blobs: ['#kv-lent', name], doubles: [ms], indexes: ['#kv-lent'] }); } catch (_) { /* jamais bloquer */ }
  }
  _cacheCles.set(name, { v, t: Date.now() });
  return v;
}

async function kvSetKey(env, name, value) {
  _cacheCles.delete(name);
  return env.GATEWAY_KV.put(`key:${name}`, value);
}

async function kvDeleteKey(env, name) {
  _cacheCles.delete(name);
  return env.GATEWAY_KV.delete(`key:${name}`);
}

async function writeAuditLog(env, { action, key_name, ip }) {
  const entry = JSON.stringify({
    action,
    key_name,
    ip,
    timestamp: new Date().toISOString(),
  });
  const kvKey = `audit:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
  return env.GATEWAY_KV.put(kvKey, entry, { expirationTtl: AUDIT_TTL_SEC });
}

// ─────────────────────────────────────────────────────────────────────────────
// Auth helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Constant-time comparison via HMAC to prevent timing attacks.
 */
async function timingSafeEqual(a, b) {
  const enc  = new TextEncoder();
  const key  = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const [sa, sb] = await Promise.all([
    crypto.subtle.sign('HMAC', key, enc.encode(a)),
    crypto.subtle.sign('HMAC', key, enc.encode(b)),
  ]);
  const va = new Uint8Array(sa), vb = new Uint8Array(sb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

/**
 * Validate "Authorization: Bearer <token>" header against the expected secret.
 * Uses constant-time comparison to prevent timing attacks.
 * Returns null if valid, or a 401/503 Response if invalid/missing.
 */
const ROUTES_QUI_RENDENT_UNE_CLE = new Set(['/api/studio-secret', '/api/elevenlabs/v1/user']);

async function checkBearer(request, expectedSecret, secretName, env = null) {
  // Accepte une valeur unique OU une liste (rotation sans coupure : on tolère
  // l'ancien secret le temps que toutes les apps installées soient mises à jour).
  const expected = (Array.isArray(expectedSecret) ? expectedSecret : [expectedSecret]).filter(Boolean);
  if (!expected.length) {
    return jsonResponse({ error: `server misconfiguration: ${secretName} not set` }, 503);
  }
  const auth     = request.headers.get('Authorization') ?? '';
  const spaceIdx = auth.indexOf(' ');
  const scheme   = spaceIdx > -1 ? auth.slice(0, spaceIdx) : auth;
  const token    = spaceIdx > -1 ? auth.slice(spaceIdx + 1) : '';
  if (scheme !== 'Bearer') return jsonResponse({ error: 'unauthorized' }, 401);

  let matched = -1;
  for (let i = 0; i < expected.length; i++) {
    if (await timingSafeEqual(token, expected[i])) { matched = i; break; }
  }
  // v1.82 — PC portable : son propre code, accepté là où WORKER_SECRET l'est, sauf les routes qui RENDENT une clé.
  // En cas de vol : supprimer PORTABLE_SECRET (Cloudflare) ; le bureau et les applis continuent. /admin et /proxy le refusent.
  if (matched < 0 && secretName === 'WORKER_SECRET' && env && env.PORTABLE_SECRET
      && !ROUTES_QUI_RENDENT_UNE_CLE.has(new URL(request.url).pathname.replace(/\/+$/, ''))
      && await timingSafeEqual(token, env.PORTABLE_SECRET)) return null;
  if (matched < 0) return jsonResponse({ error: 'unauthorized' }, 401);

  if (matched > 0) await noteLegacySecretUse(env);
  return null;
}

/**
 * Secrets acceptés sur TOUTES les routes authentifiées — celles qui lisent un
 * en-tête Bearer (checkBearer) comme celle qui lit le paramètre `?s=` (/proxy) :
 * le courant, et le précédent tant que des applications installées ne sont pas
 * mises à jour (WORKER_SECRET_PREV).
 * Retirer WORKER_SECRET_PREV quand 'stat:worker_secret_prev_last_seen' est ancien.
 */
function wsSecrets(env) {
  return [env.WORKER_SECRET, env.WORKER_SECRET_PREV].filter(Boolean);
}

/**
 * Un appelant utilise encore l'ANCIEN secret -> on garde la trace du jour.
 * C'est ce compteur qui dira, avec des chiffres, quand on peut retirer l'ancien
 * — il doit donc être alimenté par CHAQUE porte d'entrée, sans quoi il annonce
 * une migration terminée alors qu'une application vit encore sur l'ancien secret.
 */
async function noteLegacySecretUse(env) {
  if (!env || !env.GATEWAY_KV) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const seen  = await env.GATEWAY_KV.get('stat:worker_secret_prev_last_seen');
    if (seen !== today) await env.GATEWAY_KV.put('stat:worker_secret_prev_last_seen', today);
  } catch (_) { /* jamais bloquer une requête légitime pour une statistique */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// Response helper
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// POST /admin/tts — OpenAI TTS proxy (returns base64 audio)
// Body: { text, voice?, model? }
// ─────────────────────────────────────────────────────────────────────────────

async function adminTTS(request, env) {
  // DEBUG: Log every request to KV for diagnosis
  const hdrs = {};
  for (const [k,v] of request.headers.entries()) hdrs[k] = v;
  await env.GATEWAY_KV.put('TTS_DEBUG_LOG', JSON.stringify({ ts: Date.now(), method: request.method, headers: hdrs }));

  const body = await request.json();

  // Support base64-encoded payload to bypass CF WAF body inspection
  let text, voice, model;
  if (body.payload) {
    try {
      const decoded = JSON.parse(atob(body.payload));
      text = decoded.t;
      voice = decoded.v;
      model = decoded.m;
    } catch (e) {
      return jsonResponse({ error: 'invalid payload encoding', detail: e.message }, 400);
    }
  } else {
    text = body.text;
    voice = body.voice;
    model = body.model;
  }
  if (!text) return jsonResponse({ error: 'text required' }, 400);

  const openaiKey = await env.GATEWAY_KV.get('key:OPENAI_KEY');
  if (!openaiKey) return jsonResponse({ error: 'OPENAI_KEY not configured' }, 503);

  const resp = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${openaiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: model || 'tts-1',
      voice: voice || 'onyx',
      input: text,
      response_format: 'mp3',
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    // Always return 200 to avoid n8n httpRequest throwing on error status codes
    // Include the real status in the JSON body for debugging
    return jsonResponse({ ok: false, error: `TTS API ${resp.status}`, detail: errText.substring(0, 500), openaiStatus: resp.status });
  }

  const audioBuffer = await resp.arrayBuffer();
  const bytes = new Uint8Array(audioBuffer);

  // Convert to base64
  let base64 = '';
  const CHUNK = 32768;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    base64 += String.fromCharCode.apply(null, slice);
  }
  base64 = btoa(base64);

  return jsonResponse({ ok: true, base64, size: bytes.length });
}

/**
 * POST /admin/send-video-base64
 * Body: { chatId, videoBase64, caption?, botToken }
 * Converts base64 video to binary blob and sends to Telegram via sendVideo.
 */
async function adminSendVideoBase64(request, env) {
  const body = await request.json();
  const { chatId, videoBase64, caption, botToken } = body;

  if (!chatId || !videoBase64 || !botToken) {
    return jsonResponse({ error: 'missing required fields: chatId, videoBase64, botToken' }, 400);
  }

  try {
    // Convert base64 to binary
    const binaryStr = atob(videoBase64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const videoBlob = new Blob([bytes], { type: 'video/mp4' });

    // Upload to Telegram
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('video', videoBlob, 'tiktok_autogen.mp4');
    if (caption) {
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
    }

    const tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendVideo`, {
      method: 'POST',
      body: form,
    });

    const tgData = await tgResp.json();
    return jsonResponse({ ok: tgResp.ok, data: tgData }, tgResp.ok ? 200 : tgResp.status);
  } catch (err) {
    return jsonResponse({ error: 'send-video-base64 failed: ' + (err.message || String(err)) }, 500);
  }
}

/**
 * POST /admin/tinify
 * Body: { imageBase64, width?, height? }
 * Compresses image via Tinify API, optionally resizes, returns compressed base64.
 */
/**
 * POST /admin/sora-img2vid
 * Body: { imageBase64, prompt, seconds?, size? }
 * Sends a screenshot to Sora image-to-video API and returns the job ID.
 */
async function adminSoraImg2Vid(request, env) {
  try {
    const body = await request.json();
    const { imageBase64, prompt, seconds, size } = body;
    if (!imageBase64 || !prompt) return jsonResponse({ error: 'imageBase64 and prompt required' }, 400);

    const openaiKey = await env.GATEWAY_KV.get('key:OPENAI_KEY');
    if (!openaiKey) return jsonResponse({ error: 'OPENAI_KEY not set' }, 500);

    // Step 1: Upload image to OpenAI Files API
    const binary = atob(imageBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/jpeg' });

    const uploadForm = new FormData();
    uploadForm.append('file', blob, 'screenshot.jpg');
    uploadForm.append('purpose', 'user_data');

    const uploadResp = await fetch('https://api.openai.com/v1/files', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + openaiKey },
      body: uploadForm
    });
    const uploadData = await uploadResp.json();
    if (!uploadResp.ok) return jsonResponse({ ok: false, error: 'File upload failed: ' + (uploadData.error?.message || JSON.stringify(uploadData)) }, uploadResp.status);

    // Step 2: Create video with JSON body + input_reference as object
    const videoBody = {
      model: 'sora-2',
      prompt: prompt,
      size: size || '720x1280',
      seconds: String(seconds || '12'),
      input_reference: { file_id: uploadData.id }
    };

    const resp = await fetch('https://api.openai.com/v1/videos', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + openaiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(videoBody)
    });

    const data = await resp.json();
    if (!resp.ok) return jsonResponse({ ok: false, error: data.error?.message || JSON.stringify(data) }, resp.status);
    return jsonResponse({ ok: true, id: data.id });
  } catch (e) {
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
}

/**
 * POST /admin/proxy-get
 * Body: { url }
 * Fetches URL via GET and returns the JSON response. Used to proxy API polls from n8n.
 */
async function adminProxyGet(request, env) {
  try {
    const body = await request.json();
    const url = body.url;
    if (!url) return jsonResponse({ error: 'url required' }, 400);
    const resp = await fetch(url, { method: 'GET', headers: { 'Accept': 'application/json' } });
    const data = await resp.json();
    return jsonResponse({ ok: true, status: resp.status, data });
  } catch (e) {
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
}

async function adminTinify(request, env) {
  const body = await request.json();
  const { imageBase64, width, height } = body;

  if (!imageBase64) {
    return jsonResponse({ error: 'imageBase64 required' }, 400);
  }

  const tinifyKey = await env.GATEWAY_KV.get('key:TINIFY_KEY');
  if (!tinifyKey) {
    return jsonResponse({ ok: false, error: 'TINIFY_KEY not configured' }, 503);
  }

  try {
    // Convert base64 to binary
    const binaryStr = atob(imageBase64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    // Step 1: Shrink via Tinify
    const shrinkResp = await fetch('https://api.tinify.com/shrink', {
      method: 'POST',
      headers: {
        'Authorization': 'Basic ' + btoa('api:' + tinifyKey),
        'Content-Type': 'application/octet-stream',
      },
      body: bytes,
    });

    if (!shrinkResp.ok) {
      const errText = await shrinkResp.text();
      return jsonResponse({ ok: false, error: 'Tinify shrink ' + shrinkResp.status, detail: errText.substring(0, 300) });
    }

    const shrinkData = await shrinkResp.json();
    const outputUrl = shrinkData.output?.url;
    if (!outputUrl) {
      return jsonResponse({ ok: false, error: 'No output URL from Tinify' });
    }

    // Step 2: Resize + convert to JPEG (if width/height provided)
    let finalResp;
    if (width && height) {
      finalResp = await fetch(outputUrl, {
        method: 'POST',
        headers: {
          'Authorization': 'Basic ' + btoa('api:' + tinifyKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          resize: { method: 'cover', width, height },
          convert: { type: 'image/jpeg' },
        }),
      });
    } else {
      // Just download the compressed version
      finalResp = await fetch(outputUrl, {
        headers: { 'Authorization': 'Basic ' + btoa('api:' + tinifyKey) },
      });
    }

    if (!finalResp.ok) {
      return jsonResponse({ ok: false, error: 'Tinify resize/download ' + finalResp.status });
    }

    // Convert result to base64
    const resultBuffer = await finalResp.arrayBuffer();
    const resultBytes = new Uint8Array(resultBuffer);
    let base64 = '';
    const CHUNK = 32768;
    for (let i = 0; i < resultBytes.length; i += CHUNK) {
      const slice = resultBytes.subarray(i, Math.min(i + CHUNK, resultBytes.length));
      base64 += String.fromCharCode.apply(null, slice);
    }
    base64 = btoa(base64);

    const origKB = Math.round(imageBase64.length * 3 / 4 / 1024);
    const compKB = Math.round(base64.length * 3 / 4 / 1024);

    return jsonResponse({ ok: true, base64, origKB, compKB });
  } catch (err) {
    return jsonResponse({ error: 'tinify failed: ' + (err.message || String(err)) }, 500);
  }
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}
