#!/usr/bin/env node
/**
 * scripts/produce-guides.mjs
 * =====================================================================
 * One-shot producer for the product guide videos: for each language it records
 * short screen tours of every navigable section (Playwright chromium
 * `recordVideo`, 1280×720) and muxes a synchronized voiceover on top with
 * ffmpeg.
 *
 * VOICE ENGINES — configurable via env. DEFAULT: AZ → Google Gemini native TTS;
 * EN & RU → Microsoft Azure Speech. (Gemini's preview TTS is capped at ~100
 * requests/day, so we spend it only on Azerbaijani; Azure is fast and uncapped
 * for the rest.) `tts()` looks up `ENGINE[lang]` and calls the matching engine.
 * Overrides:
 *   TTS_ENGINE=gemini   force ALL languages onto one engine (or =azure).
 *   TTS_ENGINE=rehearsal  no voice at all: each scene gets silence as long as its
 *              narration would roughly take, so a scenario's selectors and pacing can
 *              be checked before any voice quota is spent. Its files go to
 *              video/.tmp-guides/rehearsal and never to video/player.
 *   ENGINE_AZ=azure / ENGINE_RU=gemini / ENGINE_EN=gemini  per-language override.
 *   ENGINE_RU=prerecorded / ENGINE_EN=prerecorded  the narration of that language was
 *              made elsewhere and already lies in video/.tmp-guides/audio/<slug>.<lang>/
 *              scene-NN.mp3: the recorder only lays it over the picture and calls no
 *              voice service. A scene with no file stops the film; FORCE re-records the
 *              picture and keeps these files.
 * There is NO local TTS and NO local fallback — AGENTS.md forbids it, so an
 * exhausted engine skips the section rather than degrading to a local voice.
 * NOTE: Gemini's preview model is heavily rate-limited (~1–2 req / ~60s), so
 * routing English through Gemini too makes the English pass slow (Azure is fast).
 *
 * SCENARIOS come from `video/scenarios/browser-guided.json` (125 keys, kept in
 * step with `src/lib/nav-items.ts`). The script cross-checks that map against
 * the live nav so no section is silently dropped.
 *
 * OUTPUT is what the app actually serves (src/app/api/help-videos/[file]):
 *   video/player/{slug}.{lang}.VOICE.mp4   + poster {slug}.{lang}.poster.jpg
 *
 * USAGE
 *   node scripts/produce-guides.mjs <BASE_URL> [langs] [section ...]
 *     BASE_URL   e.g. http://127.0.0.1:3000 (default HELP_VIDEO_BASE_URL)
 *     langs      "en" or "az,ru" (default "az,en,ru")
 *     section…   optional scenario keys to limit the run (default: all)
 *
 * FLAGS (env)
 *   GUIDE_VIDEO_W / GUIDE_VIDEO_H  frame + viewport size (default 1280×720);
 *              e.g. 1080×1080 (feed) or 1080×1920 (Reels) for marketing cuts
 *   GUIDE_OUT_DIR  write mp4/poster/srt here instead of video/player — use it
 *              for anything that must NOT land in the help-video manifest
 *   GUIDE_BURN_SUBS=1  burn the scene narration into the picture as subtitles
 *              (an .srt is always written next to the mp4)
 *   GUIDE_DEVICE_SCALE  render at N device px per CSS px; the CSS viewport becomes
 *              frame ÷ N (1080×1920 at 2 → a 540×960 phone-sized page, so the
 *              app renders its mobile layout at full video resolution). Done with
 *              a real window DPR (--force-device-scale-factor + window size, no
 *              viewport emulation): the screencast only ever delivers CSS-pixel
 *              frames under emulated deviceScaleFactor, and Playwright pads rather
 *              than upscales them.
 *   GUIDE_CHROMIUM_PATH  a Chromium to record with instead of Playwright's own
 *   GUIDE_TIMEZONE / GUIDE_BROWSER_LOCALE  browser clock + number/time format,
 *              e.g. Asia/Baku + az-AZ so on-screen times read like a Baku user's
 *   GUIDE_TIGHT=1  cut the silent page-load gaps between scenes (every route
 *              change otherwise leaves 2–4 s of loading with no voice)
 *   GUIDE_TIGHT_GRACE=1800  with GUIDE_TIGHT: a press that finishes up to this many ms after its voice stays in
 *              the picture (a short pause) instead of being cut in the middle; default 0
 *   FORCE=1    re-record/overwrite existing valid videos (else resume = skip)
 *   CLEAN=1    delete the target {slug}.{lang}.VOICE.mp4/.poster.jpg first
 *              (implied by FORCE)
 *   RESEED=1   reseed demo data before each language via scripts/demo-fill.mjs
 *   DEMO_API   API/base URL passed to demo-fill (default = BASE_URL)
 *   DEMO_CMD   override reseed command (default: node scripts/demo-fill.mjs)
 *
 * PREREQS: ffmpeg + ffprobe in PATH, playwright chromium installed, a running
 * app stand, and keys in .env — GEMINI_API_KEY (primary voice) plus
 * AZURE_SPEECH_KEY / AZURE_SPEECH_REGION (English). Gemini's preview TTS model
 * is heavily rate-limited (~1–2 requests per ~60s window); a full single-
 * language pass therefore takes ~1.5–2h. A billed key raises the quota.
 * =====================================================================
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { GEMINI_TTS_SUCCESSOR, geminiTtsModelRetired, geminiTtsPcm, geminiTtsRequest, geminiTtsTooShort } from "./lib/gemini-tts.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, request } from "playwright";
import { requireHelpVideoAuth } from "./help-video/auth-config.mjs";
import { showLiveAddress } from "./help-video/live-address.mjs";
import { forgetPhones, servePhone } from "./help-video/time-phone/phone.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const scenarioPath = resolve(repoRoot, "video/scenarios/browser-guided.json");
const navItemsPath = resolve(repoRoot, "src/lib/nav-items.ts");
const tourDefinitionsPath = resolve(repoRoot, "src/lib/tour-definitions.ts");
// A rehearsal has no voice: its videos must never be mistaken for a help film.
const REHEARSAL = process.env.TTS_ENGINE === "rehearsal";
const outDir = resolve(repoRoot, process.env.GUIDE_OUT_DIR || (REHEARSAL ? "video/.tmp-guides/rehearsal" : "video/player"));
if (REHEARSAL && outDir === resolve(repoRoot, "video/player")) {
  throw new Error("TTS_ENGINE=rehearsal writes silent videos; point GUIDE_OUT_DIR anywhere but video/player");
}
const tmpRoot = resolve(repoRoot, "video/.tmp-guides");
// Kept apart, or a later voiced run would reuse the rehearsal's silent scenes as its narration.
const audioRoot = resolve(tmpRoot, REHEARSAL ? "audio-rehearsal" : "audio");

loadProjectEnv();

// ── CLI + flags ────────────────────────────────────────────────────────────
const positionals = process.argv.slice(2).filter((v) => !v.startsWith("-"));
const requestedBaseUrl = (positionals[0] || process.env.HELP_VIDEO_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const {
  baseUrl,
  email: helpVideoEmail,
  password: helpVideoPassword,
  organizationSlug: helpVideoOrganizationSlug,
} = requireHelpVideoAuth(requestedBaseUrl);
const langs = (positionals[1] || process.env.GUIDE_LANGS || "az,en,ru")
  .split(",").map((v) => v.trim()).filter(Boolean);
const requestedSections = positionals.slice(2);

const FORCE = envFlag("FORCE");
const CLEAN = envFlag("CLEAN") || FORCE;
const RESEED = envFlag("RESEED");
const DEMO_API = process.env.DEMO_API || baseUrl;
const DEMO_CMD = process.env.DEMO_CMD || "node scripts/demo-fill.mjs";

// Prod safety: when the target is NOT a local host, default to READ-ONLY so the
// recorder never clicks create/delete/send buttons on a live app (it moves the
// cursor to the target and hovers instead). Override with ALLOW_MUTATIONS=1 only
// against a throwaway/demo tenant. READONLY=1 forces it on for any target.
const isRemoteTarget = !/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/.test(baseUrl);
// READONLY also trips on NODE_ENV=production, so running ON the prod server via a
// localhost URL is still safe. ALLOW_MUTATIONS=1 opts out (throwaway tenant only).
const READONLY = envFlag("READONLY")
  || ((isRemoteTarget || process.env.NODE_ENV === "production") && !envFlag("ALLOW_MUTATIONS"));

// Voice-per-language routing. Default is Gemini for EVERY language (user
// decision: all narration via Gemini). Set TTS_ENGINE to force ALL languages to
// one engine regardless (e.g. TTS_ENGINE=gemini — the "only Gemini" switch), or
// override a single language with ENGINE_AZ / ENGINE_RU / ENGINE_EN (e.g.
// ENGINE_EN=azure to put English back on Azure).
const forcedEngine = process.env.TTS_ENGINE || null;
const ENGINE = {
  az: forcedEngine || process.env.ENGINE_AZ || "gemini", // Gemini's scarce quota only for AZ
  ru: forcedEngine || process.env.ENGINE_RU || "azure",  // EN/RU → Azure (fast, no daily cap)
  en: forcedEngine || process.env.ENGINE_EN || "azure",
};

// Timing knobs. LEAD: the voice starts first, the cursor/action fires LEAD ms
// later so narration never trails the motion. TAIL: hold after the voice ends.
const LEAD_MS = Number(process.env.GUIDE_LEAD_MS || 650);
const TAIL_MS = Number(process.env.GUIDE_TAIL_MS || 700);
const END_PAD_MS = Number(process.env.GUIDE_END_PAD_MS || 1200);
const PREROLL_SETTLE_MS = Number(process.env.GUIDE_PREROLL_MS || 900);

// Viewport == video size (1:1) so there is no scaling: the poster screenshot
// matches the recorded frame exactly, cursor coords need no remapping, and the
// aspect ratio can't distort or letterbox.
const videoSize = {
  width: Number(process.env.GUIDE_VIDEO_W || 1280),
  height: Number(process.env.GUIDE_VIDEO_H || 720),
};
const deviceScale = Number(process.env.GUIDE_DEVICE_SCALE || 1);
const BURN_SUBS = envFlag("GUIDE_BURN_SUBS");
const TIGHT = envFlag("GUIDE_TIGHT");
const TIGHT_GRACE_MS = Math.max(0, Number(process.env.GUIDE_TIGHT_GRACE || 0) || 0);
const viewport = { width: Math.round(videoSize.width / deviceScale), height: Math.round(videoSize.height / deviceScale) };

// CSS injected at document-start on EVERY page (so it also covers the clean
// poster, taken before the cursor). Hides the floating help widget AND the
// product-tour overlay (`z-[10000]` is used ONLY by the tour renderer, verified)
// — the tour auto-starts ~800ms after mount and the localStorage pre-seed alone
// loses that hydration race, so CSS is the reliable kill. Also carries the
// cursor + click-pulse styles. Defined here (top of module) so it is initialized
// before the top-level run loop calls installInitScripts (avoids a TDZ error).
const GUIDE_CSS = [
  "[data-help-video-widget],aside[class*='fixed'][class*='bottom-'],[class*='fixed'][class*='bottom-'][class*='right-']{display:none!important}",
  '[class~="z-[10000]"],.z-\\[10000\\],[style*="z-index: 10002"]{display:none!important}', // product-tour overlay (spotlight, and its card: tour-step.tsx)
  "nextjs-portal{display:none!important}", // a dev stand's «N Issues» badge
  "#ld-pilot-cursor{position:fixed;z-index:2147483647;width:28px;height:28px;left:0;top:0;pointer-events:none;transform:translate(-100px,-100px);transition:transform .12s linear;filter:drop-shadow(0 10px 14px rgba(15,23,42,.25));}",
  "#ld-pilot-cursor:before{content:'';position:absolute;left:7px;top:1px;width:0;height:0;border-right:18px solid transparent;border-bottom:25px solid #fff;transform:rotate(-24deg);}",
  "#ld-pilot-cursor:after{content:'';position:absolute;left:8px;top:3px;width:0;height:0;border-right:13px solid transparent;border-bottom:19px solid #111827;transform:rotate(-24deg);}",
  ".ld-pilot-pulse{position:fixed;z-index:2147483645;width:64px;height:64px;border:4px solid #FF4D00;border-radius:999px;pointer-events:none;transform:translate(-50%,-50%) scale(.3);opacity:.75;animation:ldPilotPulse .5s ease-out forwards;}",
  "@keyframes ldPilotPulse{to{transform:translate(-50%,-50%) scale(1.25);opacity:0;}}",
  // Marketing overlays (h.card / h.caption). Injected DOM only — the product is
  // never modified. Sizes use vmin so one scenario reads at 1:1 and 9:16 alike.
  "#ld-reel-card{pointer-events:none;position:fixed;inset:0;z-index:2147483640;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2.4vmin;padding:8vmin;text-align:center;color:#fff;font-family:Inter,system-ui,sans-serif;animation:ldReelIn .45s ease-out both;}",
  "#ld-reel-card .t{font-size:8.2vmin;font-weight:800;line-height:1.08;letter-spacing:-.02em;max-width:88vmin;}",
  "#ld-reel-card .s{font-size:4.6vmin;font-weight:500;opacity:.88;max-width:84vmin;}",
  "#ld-reel-card img{height:11vmin;margin-bottom:1vmin;}",
  "#ld-reel-card .cta{margin-top:2vmin;padding:2.4vmin 6vmin;border-radius:999px;background:#FF4D00;color:#fff;font-size:4.8vmin;font-weight:700;box-shadow:0 1.6vmin 4vmin rgba(255,77,0,.35);}",
  "#ld-reel-card .u{font-size:3.4vmin;opacity:.8;letter-spacing:.02em;}",
  "#ld-reel-card .chips{display:flex;flex-wrap:wrap;justify-content:center;gap:1.4vmin;max-width:84vmin;}",
  "#ld-reel-card .chips span{padding:1vmin 2.4vmin;border-radius:999px;background:rgba(255,255,255,.14);font-size:3vmin;font-weight:600;}",
  "#ld-reel-caption{pointer-events:none;position:fixed;left:50%;top:3.2vmin;z-index:2147483641;transform:translateX(-50%);max-width:90vw;padding:1.8vmin 3.6vmin;border-radius:2vmin;background:rgba(17,24,39,.9);color:#fff;font-family:Inter,system-ui,sans-serif;font-size:4.2vmin;font-weight:700;line-height:1.2;text-align:center;box-shadow:0 1.2vmin 3.6vmin rgba(15,23,42,.3);animation:ldReelIn .35s ease-out both;}",
  "#ld-reel-caption em{font-style:normal;color:#FF7A3D;}",
  "@keyframes ldReelIn{from{opacity:0;transform:translate(var(--ld-tx,0),1.2vmin)}to{opacity:1;transform:translate(var(--ld-tx,0),0)}}",
  "#ld-reel-caption{--ld-tx:-50%;}",
].join("\n");

// Gemini native TTS config. Supports MULTIPLE keys (rotation / daily-quota
// failover): when one key hits its ~100/day cap, the recorder switches to the
// next. Provide extras as GEMINI_API_KEY2, GEMINI_API_KEY3, … (or …_2, …_3), or
// comma-separate several inside any one of those vars. Order = priority.
const geminiKeys = (() => {
  const raw = [];
  for (const base of ["GEMINI_API_KEY", "GOOGLE_AI_API_KEY", "GOOGLE_GENAI_API_KEY"]) {
    for (const suffix of ["", "2", "3", "4", "5", "6", "7", "8", "9", "_2", "_3", "_4", "_5"]) {
      const v = process.env[`${base}${suffix}`];
      if (v) raw.push(v);
    }
  }
  const keys = [];
  for (const v of raw) for (const k of String(v).split(",").map((s) => s.trim()).filter(Boolean)) if (!keys.includes(k)) keys.push(k);
  return keys;
})();
const geminiKey = geminiKeys[0] || ""; // back-compat: preflight check + single refs
let gKeyIdx = 0;                        // which key is in use right now
const gExhausted = new Set();           // key indices that hit their DAILY quota
// `let`: when Google has shut the configured preview model down, narration
// continues on its successor instead of stopping (scripts/lib/gemini-tts.mjs).
let geminiModel = process.env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const geminiVoice = process.env.GEMINI_TTS_VOICE || "Kore";
const geminiMaxRetries = Number(process.env.GEMINI_MAX_RETRIES || 10);
const geminiWindowMs = Number(process.env.GEMINI_WINDOW_MS || 60000);

// Azure Speech config (English only, per ENGINE map).
const azureKey = firstEnv("AZURE_SPEECH_KEY", "SPEECH_KEY", "AZURE_AI_SPEECH_KEY");
const azureRegion = firstEnv("AZURE_SPEECH_REGION", "SPEECH_REGION", "AZURE_AI_SPEECH_REGION");
const azureEndpoint = firstEnv("AZURE_SPEECH_ENDPOINT", "SPEECH_ENDPOINT").replace(/\/$/, "");
const azureFormat = process.env.AZURE_SPEECH_OUTPUT_FORMAT || "audio-24khz-160kbitrate-mono-mp3";
const azureVoices = {
  az: process.env.AZURE_SPEECH_VOICE_AZ || "az-AZ-BabekNeural",
  en: process.env.AZURE_SPEECH_VOICE_EN || "en-US-JennyNeural",
  ru: process.env.AZURE_SPEECH_VOICE_RU || "ru-RU-DmitryNeural",
};
const azureLangs = { az: "az-AZ", en: "en-US", ru: "ru-RU" };

const scenarios = JSON.parse(readFileSync(scenarioPath, "utf8"));

// Hand-authored, per-section rich scenarios live in an OPTIONAL JS module
// (`video/scenarios/overrides.mjs`) whose entries have `scenes:[{ voice{lang},
// do:async(page,lang,h)=>{} }]` — the cursor really drives the section's real
// buttons/tabs/features. An override wins over the generic JSON for that slug.
const overridesPath = resolve(repoRoot, "video/scenarios/overrides.mjs");
let overrides = {};
if (existsSync(overridesPath)) {
  try { overrides = (await import(pathToFileURL(overridesPath).href)).default || {}; }
  catch (e) { console.warn(`  ⚠ overrides load failed: ${e.message}`); }
}
const getScenario = (slug) => overrides[slug] || scenarios[slug];
const unitsOf = (scenario) => scenario.scenes || scenario.steps || [];

// ── Section selection + coverage check against the live nav ─────────────────
// Known slugs = the generic browser-guided set PLUS any hand-authored override
// (e.g. "deal-detail") that has no nav entry of its own.
const allSlugs = [...new Set([...Object.keys(scenarios), ...Object.keys(overrides)])];
for (const slug of requestedSections) {
  if (!scenarios[slug] && !overrides[slug]) {
    throw new Error(`Unknown section "${slug}". Known: ${allSlugs.slice(0, 8).join(", ")}…`);
  }
}
const sections = requestedSections.length ? requestedSections : allSlugs;
reportNavCoverage();

mkdirSync(outDir, { recursive: true });
mkdirSync(audioRoot, { recursive: true });

// ── Preflight: fail loud if an engine we need has no credentials ────────────
// Rehearsal is decided before .env is read (it picks the output folder): one named there, or for a single
// language, would write silent narration where the films live.
if (Object.values(ENGINE).includes("rehearsal") && !(REHEARSAL && Object.values(ENGINE).every((engine) => engine === "rehearsal"))) {
  throw new Error("A rehearsal is all-or-nothing: set TTS_ENGINE=rehearsal in the shell, not in .env or ENGINE_<lang>");
}
const neededEngines = new Set(langs.map((l) => ENGINE[l]));
if (neededEngines.has("gemini") && !geminiKey) {
  throw new Error("GEMINI_API_KEY is required for Gemini voices (az/ru). Set it in .env — do not commit it.");
}
if (neededEngines.has("azure") && !azureKey) {
  throw new Error("AZURE_SPEECH_KEY is required for the English (azure) voice. Set it in .env.");
}
if (neededEngines.has("azure") && !azureRegion && !azureEndpoint) {
  throw new Error("AZURE_SPEECH_REGION or AZURE_SPEECH_ENDPOINT is required for the English voice.");
}

console.log(`▶ base=${baseUrl}  langs=${langs.join(",")}  sections=${sections.length}  FORCE=${FORCE} RESEED=${RESEED}`);
console.log(`▶ engines: ${langs.map((l) => `${l}→${ENGINE[l]}`).join("  ")}${neededEngines.has("gemini") ? `  (Gemini keys: ${geminiKeys.length}${geminiKeys.length > 1 ? " — rotating on daily quota" : ""})` : ""}`);
console.log(`▶ target=${isRemoteTarget ? "REMOTE" : "local"}  READONLY=${READONLY}${READONLY ? " (clicks→hover, no mutations)" : ""}`);
if (isRemoteTarget && !READONLY) console.warn("  ⚠ MUTATIONS ENABLED against a remote target — only do this on a throwaway/demo tenant.");

const summary = [];
const quotaState = { exhausted: false }; // set when the daily Gemini quota is hit
for (const lang of langs) {
  await produceLanguage(lang);
  if (quotaState.exhausted) break; // quota is project-wide → stop remaining languages
}

console.log("\n════════ SUMMARY ════════");
for (const row of summary) console.log(row);
if (quotaState.exhausted) {
  console.log("\n⛔ Stopped: daily Gemini TTS quota reached. Videos generated so far are saved.");
  console.log("   Re-run the SAME command (WITHOUT FORCE) after the quota resets (~midnight Pacific /");
  console.log("   ~11:00 Baku) to resume — already-done sections are skipped, so it picks up where it left off.");
}
const failed = summary.filter((r) => r.includes("FAIL")).length;
if (failed) {
  console.error(`\n${failed} section(s) failed — see log above.`);
  process.exit(1);
}

// ═════════════════════════════════════════════════════════════════════════
// Per-language pipeline
// ═════════════════════════════════════════════════════════════════════════
async function produceLanguage(lang) {
  console.log(`\n╔══ LANGUAGE: ${lang} (voice: ${ENGINE[lang]}) ══════════════════`);

  // 1) Reseed demo data in this language so on-screen lists/titles match the
  //    voiceover language. Log-but-don't-crash: a failed reseed must not abort
  //    the recording of a whole language.
  if (RESEED && isRemoteTarget && !envFlag("CONFIRM_PROD")) {
    console.warn("  ⚠ RESEED skipped: target is remote/prod. Reseeding writes to the DB — set CONFIRM_PROD=1 to allow (demo tenant only).");
  } else if (RESEED) {
    try {
      console.log(`  ↻ reseeding demo data (DEMO_LANG=${lang}) …`);
      const [cmd, ...cmdArgs] = DEMO_CMD.split(" ");
      const res = spawnSync(cmd, [...cmdArgs, DEMO_API], {
        cwd: repoRoot,
        stdio: "inherit",
        env: { ...process.env, DEMO_RESET: "1", DEMO_LANG: lang },
      });
      if (res.status !== 0) console.warn(`  ⚠ reseed exited ${res.status} — continuing with existing data.`);
    } catch (error) {
      console.warn(`  ⚠ reseed failed (${error.message}) — continuing with existing data.`);
    }
  }

  // 2) Pre-generate ALL scene audio for this language (no browser open, so the
  //    session can't idle-expire while Gemini's rate-limit window ticks). Each
  //    scene mp3's measured duration drives how long we hold it on screen.
  console.log(`  ♪ generating scene audio for ${sections.length} section(s) …`);
  const audioBySection = {};
  for (const slug of sections) {
    if (isValidRender(videoOut(slug, lang), posterOut(slug, lang)) && !FORCE) {
      continue; // resume: no audio needed for a section we will skip
    }
    try {
      audioBySection[slug] = await ensureSceneAudio(slug, lang);
    } catch (error) {
      if (error.code === "GEMINI_DAILY_QUOTA") {
        console.warn(`\n  ⛔ ${error.message}. Stopping audio generation; will record what's ready.`);
        quotaState.exhausted = true;
        break; // record whatever already has audio, then stop
      }
      console.error(`  ✖ audio ${slug}.${lang}: ${error.message}`);
      summary.push(`FAIL  ${slug}.${lang}  (audio: ${error.message})`);
    }
  }

  // 3) One login per language (single "role"), then record every section.
  const api = await request.newContext({ baseURL: baseUrl });
  const userId = await loginWithRetry(api);
  const browser = await chromium.launch({
    headless: true,
    // A machine whose Chromium is not the one this Playwright downloads (a cloud container) names its own.
    ...(process.env.GUIDE_CHROMIUM_PATH ? { executablePath: process.env.GUIDE_CHROMIUM_PATH } : {}),
    // Without these two, headless glyph hinting packs letters together («ASANxidmət», «Təcilihalda»).
    args: [
      "--font-render-hinting=none", "--enable-font-subpixel-positioning",
      // The paper an employee signs stands in the phone's frame without the site's own headers: to Chromium such a page comes
      // from nowhere, and it may not ask this computer for anything.
      ...(process.env.TIME_PHONE_DIR ? ["--disable-features=LocalNetworkAccessChecks"] : []),
      ...(deviceScale > 1 ? [`--force-device-scale-factor=${deviceScale}`, `--window-size=${viewport.width},${viewport.height}`, "--hide-scrollbars"] : []),
    ],
  });
  globalThis.__guideViewport = viewport; // scenarios read it: viewportSize() is null without emulation
  const context = await browser.newContext({
    storageState: await api.storageState(),
    ...(deviceScale > 1 ? { viewport: null } : { viewport, deviceScaleFactor: 1 }),
    recordVideo: { dir: tmpRoot, size: videoSize },
    // The app's service worker fetches pages itself, past page.route(): a scenario's own page (a drawn telephone) got a 404.
    serviceWorkers: "block",
    ...(process.env.GUIDE_TIMEZONE ? { timezoneId: process.env.GUIDE_TIMEZONE } : {}),
    ...(process.env.GUIDE_BROWSER_LOCALE ? { locale: process.env.GUIDE_BROWSER_LOCALE } : {}),
    // The «Kadr uçotu» films hold an employee's phone over the page (time-phone/phone.mjs): the CRM's own rules let no
    // frame in, and the screen at the office door shows its code only when the browser says it stands there.
    ...(process.env.TIME_PHONE_DIR ? { bypassCSP: true, permissions: ["geolocation"], geolocation: { latitude: 40.4093, longitude: 49.8671, accuracy: 12 } } : {}),
  });
  forgetPhones(); // a new browser: nobody has signed in on a phone in it yet
  await servePhone(context);
  await showLiveAddress(context);
  await context.addCookies([{ name: "NEXT_LOCALE", value: lang, url: baseUrl }]);
  await installInitScripts(context, lang, userId);
  // A film taken anew already has its «first time in this section» window, and it would stand over the whole take:
  // the section counts as offered to the person who films (their own preference, kept on the server). On a stand of our
  // own every section does: a film walks into its neighbours too, and theirs stood over «Goods write-off» (2026-12-26).
  if (!READONLY) {
    const own = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(`${baseUrl}/`);
    const every = own ? [...readFileSync(resolve(repoRoot, "src/content/help/video-assets.ts"), "utf8").matchAll(/slug:\s*"([a-z0-9-]+)",\s*routes:\s*\[\s*"/g)].map(([, slug]) => slug) : [];
    const seen = [...new Set([...sections, ...every])];
    for (let at = 0; at < seen.length; at += 50) {
      const offered = await api.put("/api/v1/users/me/preferences", { data: { helpVideoSeen: seen.slice(at, at + 50) } }).catch(() => null);
      if (!offered?.ok()) console.warn("  ⚠ the first-visit window could not be marked as shown");
    }
  }

  try {
    for (const slug of sections) {
      const out = videoOut(slug, lang);
      const poster = posterOut(slug, lang);
      if (isValidRender(out, poster) && !FORCE) {
        console.log(`  ⏭ ${slug}.${lang} already rendered — skip (FORCE=1 to redo)`);
        summary.push(`SKIP  ${slug}.${lang}`);
        continue;
      }
      const audio = audioBySection[slug];
      if (!audio) {
        // No audio: if the daily quota stopped us early, this section is simply
        // deferred to a later run — not a failure. Otherwise it's a real gap.
        if (!quotaState.exhausted) summary.push(`FAIL  ${slug}.${lang}  (no audio)`);
        continue;
      }
      if (CLEAN) { rmSync(out, { force: true }); rmSync(poster, { force: true }); }
      try {
        await recordSection(context, slug, lang, audio, out, poster);
        summary.push(`OK    ${slug}.${lang}`);
        console.log(`  ✔ ${slug}.${lang} → ${rel(out)}`);
      } catch (error) {
        summary.push(`FAIL  ${slug}.${lang}  (${error.message})`);
        console.error(`  ✖ ${slug}.${lang}: ${error.message}`);
      }
    }
  } finally {
    await context.close();
    await browser.close();
    await api.dispose();
  }
}

// ═════════════════════════════════════════════════════════════════════════
// Recording a single section  →  one webm (per page) + clean poster + mux
// ═════════════════════════════════════════════════════════════════════════
async function recordSection(context, slug, lang, audio, out, poster) {
  const scenario = getScenario(slug);
  const units = unitsOf(scenario);
  const isDo = Boolean(scenario.scenes);
  const page = await context.newPage();
  // Hints «Necə işləyir?» the person of the film has already read (`read: ["panel"]`): they do not open themselves again.
  if (scenario.read?.length) await page.addInitScript((ids) => { for (const id of ids) localStorage.setItem(`ld-erp-guide:${id}`, "read"); }, scenario.read);
  // recordVideo for this page starts ~now; anchor scene offsets to this instant.
  const t0 = Date.now();
  let posterSaved = false;
  const offsets = []; // video-ms at which each scene's voice should start
  const finished = []; // …and at which its last press was done

  try {
    let currentRoute = null;

    // A page without an <h1> (the employee kabinet, the signing page) names what it waits for in the scene's
    // `ready`; otherwise the take sat 20 s on a finished page before its voice began.
    const gotoRoute = async (route, ready = []) => {
      await page.goto(`${baseUrl}${route}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.locator(["h1", ...ready].join(", ")).first().waitFor({ state: "visible", timeout: 20000 })
        .catch(() => page.locator("main, body").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {}));
      await applyGuideStyles(page); // hide tour/widget + style cursor BEFORE the poster
      await page.waitForTimeout(PREROLL_SETTLE_MS);
      await dismissTours(page); // click the tour's skip so it completes and won't re-open
      await collapseSidebar(page); // focus the guide on its content, not the left menu
      currentRoute = route;
    };

    await gotoRoute(units[0]?.route || scenario.route);

    // CLEAN poster: capture BEFORE injecting the cursor overlay so the still is
    // a pristine screenshot of the landing view.
    await page.screenshot({ path: poster, type: "jpeg", quality: 90 }).catch(() => {});
    posterSaved = true;

    await injectCursor(page);
    // Re-pointed at each scene below so h.holdUntil() knows which narration it
    // is pacing against.
    const sceneRef = { t0, startMs: 0, durMs: 0 };
    const helpers = makeHelpers(page, sceneRef); // cursor move/click/hover/fill for `do` scenes

    for (let i = 0; i < units.length; i += 1) {
      const unit = units[i];
      const durMs = audio[i]?.durationMs ?? 6000;

      // An address only the page before knows — a customer's own link to the invoice just sent — is given by a function.
      const route = typeof unit.route === "function" ? await unit.route(page, lang) : unit.route;
      if (route && route !== currentRoute) {
        await gotoRoute(route, [unit.ready ?? []].flat().filter(Boolean));
        await injectCursor(page); // navigation blew away the overlay
      }
      // A scene may name the element its picture depends on (`ready`); the
      // voice waits for it, so a page that fetches after mount (analytics
      // KPIs) is not caught mid-spinner.
      if (unit.ready) {
        // Waited for by its selector: an element that is not there yet has no locator to be found by firstLocator.
        const anyOf = [].concat(unit.ready).map((sel) => page.locator(sel)).reduce((one, other) => one.or(other));
        await anyOf.first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
      }

      offsets[i] = Date.now() - t0;           // when scene i's voice begins
      sceneRef.startMs = offsets[i];
      sceneRef.durMs = durMs;
      await sleep(LEAD_MS);                    // voice leads, cursor follows
      try {
        if (isDo) await unit.do?.(page, lang, helpers);
        else await performAction(page, unit);
      } catch (e) { log(`      · scene ${i + 1} action skipped: ${e.message}`); }
      // A film that opens another screen in its first scene (a call's card, from the queue) is known by
      // that screen, not by the one it starts on: its scenario names the scene the poster is taken after.
      if (scenario.posterAfterScene === i + 1) await cleanPoster(page, poster);

      finished[i] = Date.now() - t0;
      // Hold the scene for exactly its narration length (+ tail).
      const targetEnd = offsets[i] + durMs + TAIL_MS;
      const remain = targetEnd - (Date.now() - t0);
      if (remain > 0) await sleep(remain);
      // With GUIDE_TIGHT whatever a scene does after its voice is cut away: on a slowed-down computer the film
      // talks about a press nobody sees (2026-12-23). The take says so — it is recorded again.
      else if (TIGHT && remain < -400 - TIGHT_GRACE_MS) console.log(`    ! scene ${i + 1} ran over its voice by ${-remain} ms`);
    }

    await sleep(END_PAD_MS); // ensure the video always outlasts the last voice
  } finally {
    await page.close(); // finalizes this page's webm
  }

  // saveAs() waits until the encoder has flushed the whole file; path() alone
  // can hand over a webm that is still being written — at 1080×1080 the tail
  // (the end card) went missing and tpad froze the last written frame.
  const recorded = await page.video().path();
  const webm = recorded.replace(/\.webm$/, ".final.webm");
  await page.video().saveAs(webm);
  rmSync(recorded, { force: true });
  const cues = isDo ? buildCues(units, audio, offsets, lang) : [];
  const ends = units.map((_, i) => {
    if (typeof offsets[i] !== "number") return undefined;
    const voiceEnd = offsets[i] + (audio[i]?.durationMs ?? 0) + TAIL_MS;
    return Math.min(Math.max(voiceEnd, (finished[i] ?? 0) + 150), voiceEnd + TIGHT_GRACE_MS);
  });
  muxSection(webm, audio, offsets, out, cues, ends);
  rmSync(webm, { force: true });

  if (!posterSaved || !existsSync(poster)) {
    // Extremely defensive: derive a poster from the first video frame.
    execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", out,
      "-vf", "select=eq(n\\,0)", "-vframes", "1", poster], { stdio: "inherit" });
  }
  if (!isValidRender(out, poster)) throw new Error("post-render verification failed");
}

async function performAction(page, step) {
  if (step.preclick) {
    const pre = await firstLocator(page, step.preclick);
    await pre?.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  const target = await firstLocator(page, step.target);
  await target?.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {});
  const pointer = await firstLocator(page, step.pointerTarget || step.target);
  const box = await pointer?.boundingBox().catch(() => null);
  const x = box ? box.x + box.width / 2 : viewport.width / 2;
  const y = box ? box.y + Math.min(box.height / 2, 40) : viewport.height / 2;

  await page.mouse.move(x, y, { steps: 18 }); // real move → DOM cursor overlay follows
  await page.waitForTimeout(250);

  // In READONLY mode we never fire mutating interactions: the cursor still
  // travels to the target and pulses, but no click/typing occurs — safe on prod.
  if (READONLY && (step.action === "click" || step.action === "fill")) {
    await pointer?.hover({ timeout: 6000 }).catch(() => {});
    await pulse(page, x, y);
    return;
  }

  switch (step.action) {
    case "click":
      await page.mouse.click(x, y).catch(() => {});
      await pulse(page, x, y);
      break;
    case "fill": {
      const field = await firstLocator(page, step.fillTarget || step.target);
      if (field && step.value) {
        await field.click({ timeout: 6000 }).catch(() => {});
        await field.selectText({ timeout: 4000 }).catch(() => {});           // replace, don't append
        await field.pressSequentially(localized(step.value, step.__lang), { delay: 24, timeout: 20000 }).catch(() => {});
      }
      break;
    }
    case "hover":
      await pointer?.hover({ timeout: 6000 }).catch(() => {}); // let tooltips appear
      break;
    default: // "scroll" / undefined → gentle reveal scroll
      await page.mouse.wheel(0, 240).catch(() => {});
  }
}

// ═════════════════════════════════════════════════════════════════════════
// ffmpeg mux: overlay per-scene narration onto the recorded webm
// ═════════════════════════════════════════════════════════════════════════
function muxSection(webm, audio, offsetsMs, out, cues = [], endsMs = []) {
  // Trim the dead "page still loading" head: recording starts at page creation,
  // but scene 0's narration only begins at offsets[0] — which can be ~20s on
  // live pages (map, feeds) where networkidle settles slowly, leaving a silent
  // intro. Seek the video past it and shift every scene's audio down by the same
  // amount, keeping a short lead before the first voice.
  const LEAD_IN_MS = 400;
  const defined = offsetsMs.filter((o) => typeof o === "number" && o >= 0);
  const headTrimMs = defined.length ? Math.max(0, Math.round(Math.min(...defined) - LEAD_IN_MS)) : 0;
  // `map(ms)` turns a recording time into an output time. Default: the head
  // trim only. GUIDE_TIGHT: keep just each scene's window [voice − lead-in,
  // voice end + tail] and splice them, so page loads between scenes vanish.
  let segments = null;
  let map = (ms) => ms - headTrimMs;
  if (TIGHT && defined.length) {
    const raw = [];
    for (let i = 0; i < offsetsMs.length; i += 1) {
      if (typeof offsetsMs[i] !== "number") continue;
      const next = offsetsMs.slice(i + 1).find((o) => typeof o === "number");
      const end = next === undefined ? endsMs[i] + END_PAD_MS : Math.min(next - LEAD_IN_MS, endsMs[i]);
      raw.push({ src: Math.max(0, offsetsMs[i] - LEAD_IN_MS), end: Math.max(end, offsetsMs[i] + 200) });
    }
    segments = [];
    for (const seg of raw) {
      const last = segments[segments.length - 1];
      if (last && seg.src - last.end < 250) last.end = Math.max(last.end, seg.end);
      else segments.push({ ...seg });
    }
    let dst = 0;
    for (const seg of segments) { seg.dst = dst; dst += seg.end - seg.src; }
    map = (ms) => {
      const seg = segments.find((sg) => ms >= sg.src && ms < sg.end) || segments.findLast((sg) => ms >= sg.src) || segments[0];
      return seg.dst + (ms - seg.src);
    };
  }
  const inputs = ["-y", "-hide_banner", "-loglevel", "error"];
  if (!segments && headTrimMs > 0) inputs.push("-ss", (headTrimMs / 1000).toFixed(3));
  inputs.push("-i", webm);
  const filters = [];
  const mixLabels = [];
  let n = 0;
  let audioEndMs = 0; // when the last scene's narration ends, in video-ms
  for (let i = 0; i < audio.length; i += 1) {
    if (!audio[i]?.path || !existsSync(audio[i].path)) continue;
    inputs.push("-i", audio[i].path);
    n += 1;
    const off = Math.max(0, Math.round(map(offsetsMs[i] ?? 0)));
    filters.push(`[${n}:a]adelay=${off}|${off}[a${n}]`);
    mixLabels.push(`[a${n}]`);
    audioEndMs = Math.max(audioEndMs, off + (audio[i].durationMs || 0));
  }
  if (!n) throw new Error("no scene audio to mux");

  // Playwright's webm duration can be SHORTER than wall-clock for static pages,
  // which used to truncate the final narration. Pad the video by cloning its
  // last frame past the last voice, then cut the output exactly at the voice end
  // (+ a short tail) — so every scene's narration plays fully, with no dead air.
  // The last scene's press may finish after its voice (GUIDE_TIGHT_GRACE): the film ends with it, not in its middle.
  const lastEnd = segments && TIGHT_GRACE_MS ? map(endsMs.findLast((end) => typeof end === "number") - 1) : 0;
  const outSec = ((Math.max(audioEndMs, lastEnd) + 900) / 1000).toFixed(2);
  // Subtitles: cue times are video-ms; shift them by the same head trim as the
  // audio. The .srt always lands next to the mp4; burning is opt-in.
  let subsFilter = "";
  if (cues.length) {
    const srt = out.replace(/\.mp4$/, ".srt");
    writeFileSync(srt, toSrt(cues.map((c) => ({ ...c, startMs: map(c.startMs), endMs: map(c.endMs) }))));
    if (BURN_SUBS) {
      // libass scales FontSize/MarginV from a 288-px-tall script to the frame
      // HEIGHT, so a 9:16 frame would get letters twice as big as a 1:1 one;
      // scale by width/height to keep the same pixel size on both.
      const fontSize = Math.max(6, Math.round(12 * Math.min(1, videoSize.width / videoSize.height)));
      const style = `FontName=DejaVu Sans,FontSize=${fontSize},Bold=1,PrimaryColour=&H00FFFFFF,BackColour=&H80000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=18,Alignment=2`;
      subsFilter = `,subtitles=filename='${srt.replace(/'/g, "\\'")}':force_style='${style}'`;
    }
  }
  const post = `scale=${videoSize.width}:${videoSize.height},format=yuv420p,tpad=stop_mode=clone:stop_duration=${outSec}${subsFilter}[v]`;
  if (segments) {
    // One pass over the film: a `trim` for every piece reads the recording as many times over, and ffmpeg keeps the frames
    // the later pieces have not asked for — 13 GB for four minutes of 1920×1080 (2026-12-26, killed for memory).
    const at = (ms) => (ms / 1000).toFixed(3);
    let end = 0;
    const jumps = segments.map((sg) => { const gap = sg.src - end; end = sg.end; return `gte(T,${at(sg.src)})*${at(gap)}`; });
    filters.unshift(`[0:v]select='${segments.map((sg) => `gte(t,${at(sg.src)})*lt(t,${at(sg.end)})`).join("+")}',setpts='PTS-(${jumps.join("+")})/TB',${post}`);
  } else {
    filters.unshift(`[0:v]${post}`);
  }
  filters.push(`${mixLabels.join("")}amix=inputs=${n}:normalize=0:dropout_transition=0[aout]`);

  execFileSync("ffmpeg", [
    ...inputs,
    "-filter_complex", filters.join(";"),
    "-map", "[v]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-b:a", "160k",
    "-movflags", "+faststart",
    "-t", outSec, // output length = last narration end (+tail); video is padded to reach it
    out,
  ], { stdio: "inherit" });
}

// Subtitle cues from the narration itself: each scene's voice text is split
// into short sentence-sized chunks, and the scene's measured audio length is
// shared between them by character count — so the text tracks the voice without
// a separate timing pass. `scene.subtitle{lang}` overrides the spoken text.
function buildCues(units, audio, offsets, lang) {
  const cues = [];
  const MAX = Number(process.env.GUIDE_SUB_CHARS || 64);
  for (let i = 0; i < units.length; i += 1) {
    const text = localized(units[i].subtitle, lang) || localized(units[i].voice, lang) || "";
    const dur = audio[i]?.durationMs || 0;
    if (!text.trim() || !dur || typeof offsets[i] !== "number") continue;
    const chunks = [];
    for (const sentence of text.split(/(?<=[.!?…])\s+/).filter(Boolean)) {
      let line = "";
      for (const word of sentence.split(/\s+/)) {
        if (line && (line + " " + word).length > MAX) { chunks.push(line); line = word; }
        else line = line ? `${line} ${word}` : word;
      }
      if (line) chunks.push(line);
    }
    const total = chunks.reduce((a, c) => a + c.length, 0) || 1;
    let t = offsets[i];
    for (const c of chunks) {
      const len = (c.length / total) * dur;
      cues.push({ startMs: Math.round(t), endMs: Math.round(t + len), text: c });
      t += len;
    }
  }
  return cues;
}

function toSrt(cues) {
  const ts = (ms) => {
    const v = Math.max(0, Math.round(ms));
    const pad = (n, w = 2) => String(n).padStart(w, "0");
    return `${pad(Math.floor(v / 3600000))}:${pad(Math.floor(v / 60000) % 60)}:${pad(Math.floor(v / 1000) % 60)},${pad(v % 1000, 3)}`;
  };
  return cues.map((c, i) => `${i + 1}\n${ts(c.startMs)} --> ${ts(c.endMs)}\n${c.text}\n`).join("\n");
}

// ═════════════════════════════════════════════════════════════════════════
// TTS layer  —  ENGINE[lang] dispatch; NO local fallback
// ═════════════════════════════════════════════════════════════════════════
async function ensureSceneAudio(slug, lang) {
  const scenario = getScenario(slug);
  const units = unitsOf(scenario);
  const dir = resolve(audioRoot, `${slug}.${lang}`);
  mkdirSync(dir, { recursive: true });
  const out = [];
  for (let i = 0; i < units.length; i += 1) {
    const text = scenario.scenes
      ? (localized(units[i].voice, lang) || localized(units[i].heading, lang))
      : sceneText(scenario, units[i], lang);
    const mp3 = resolve(dir, `scene-${String(i + 1).padStart(2, "0")}.mp3`);
    // Narration made elsewhere is never made again here: FORCE retakes the picture over the same voice.
    if (!existsSync(mp3) || (FORCE && ENGINE[lang] !== "prerecorded")) {
      await tts(text, lang, mp3);
    }
    if (!scenario.scenes) units[i].__lang = lang; // for the declarative "fill" action
    out.push({ path: mp3, durationMs: Math.round(ffprobeDuration(mp3) * 1000) });
  }
  return out;
}

async function tts(text, lang, outMp3) {
  const engine = ENGINE[lang];
  if (engine === "rehearsal") return rehearsalSilence(text, outMp3);
  if (engine === "gemini") return geminiTTS(text, outMp3);
  if (engine === "azure") return azureTTS(text, lang, outMp3);
  if (engine === "prerecorded") {
    throw new Error(`ENGINE_${lang.toUpperCase()}=prerecorded, and this scene has no narration file: ${outMp3}`);
  }
  throw new Error(`No TTS engine mapped for lang "${lang}" (ENGINE=${JSON.stringify(ENGINE)})`);
}

// Silence as long as the narration would roughly take (about 2.2 words a second,
// which is Gemini's pace in Azerbaijani): the scene holds as it would with a voice.
function rehearsalSilence(text, outMp3) {
  const words = String(text).split(/\s+/u).filter(Boolean).length;
  const seconds = Math.max(2, words / 2.2 + 0.4).toFixed(2);
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
    "-t", seconds, "-q:a", "9", outMp3], { stdio: "inherit" });
}

// Gemini native TTS → base64 L16 PCM 24k mono → mp3. Honors the fixed ~60s
// preview-model window on 429 (short back-offs are useless — the window is
// fixed), retrying up to geminiMaxRetries.
async function geminiTTS(text, outMp3) {
  const nKeys = Math.max(1, geminiKeys.length);
  const throwIfAllExhausted = () => {
    if (gExhausted.size >= nKeys) {
      const err = new Error(`daily TTS quota reached on all ${nKeys} Gemini key(s)`);
      err.code = "GEMINI_DAILY_QUOTA";
      throw err;
    }
  };
  const rotate = () => { let g = 0; do { gKeyIdx = (gKeyIdx + 1) % nKeys; } while (gExhausted.has(gKeyIdx) && g++ < nKeys); };
  const maxAttempts = geminiMaxRetries * nKeys;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    throwIfAllExhausted();
    while (gExhausted.has(gKeyIdx)) gKeyIdx = (gKeyIdx + 1) % nKeys;
    const keyNo = gKeyIdx + 1;
    const { url, body } = geminiTtsRequest({ model: geminiModel, key: geminiKeys[gKeyIdx], text, voice: geminiVoice });
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000), // never hang forever on a stalled connection
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));

    if (res.status === 429) {
      const b = (await res.text?.().catch(() => "")) || "";
      const retrySec = parseRetrySeconds(res, b);
      // Daily quota (RPD) on THIS key → mark it exhausted and FAIL OVER to the
      // next key. Only when EVERY key is daily-exhausted do we stop the run
      // gracefully (already-generated audio + videos are kept; re-run resumes).
      if (retrySec != null && retrySec > 120) {
        gExhausted.add(gKeyIdx);
        console.log(`      ⏳ Gemini key #${keyNo} daily quota reached${nKeys > 1 ? ` — failing over (${gExhausted.size}/${nKeys} keys exhausted)` : ""}`);
        throwIfAllExhausted();
        rotate();
        continue;
      }
      // Per-minute (RPM) throttle → if another key exists, switch; else wait.
      if (nKeys > 1) { rotate(); await sleep(600); continue; }
      const wait = Math.min(retrySec != null ? retrySec * 1000 : geminiWindowMs, geminiWindowMs) + 500;
      console.log(`      ⏳ Gemini 429 (rate/min) — waiting ${Math.round(wait / 1000)}s (attempt ${attempt}/${maxAttempts})`);
      await sleep(wait);
      continue;
    }
    if (!res.ok) {
      const detail = (await res.text?.().catch(() => "")) || "";
      // Retry transient 5xx a couple of times; otherwise fail (no local fallback).
      if (res.status >= 500 && attempt < maxAttempts) { await sleep(3000); continue; }
      // The preview model is gone for good, not busy: carry on with the model
      // Google replaced it with, and say so where the operator will read it.
      if (geminiTtsModelRetired(geminiModel, res.status)) {
        console.log(`      ! ${geminiModel} has been shut down by Google — narrating with ${GEMINI_TTS_SUCCESSOR} from here on`);
        geminiModel = GEMINI_TTS_SUCCESSOR;
        continue;
      }
      throw new Error(`Gemini TTS ${res.status} (key #${keyNo}): ${String(detail).slice(0, 300)}`);
    }

    const json = await res.json();
    const audio = geminiTtsPcm(json, geminiModel);
    if (!audio) throw new Error(`Gemini TTS returned no audio: ${JSON.stringify(json).slice(0, 300)}`);
    // A tenth of a second for a whole sentence is the preview model's way of
    // failing without an error; narrating a step with it would leave it mute.
    if (geminiTtsTooShort(audio, text) && attempt < maxAttempts) {
      console.log(`      ⏳ Gemini returned audio far too short for the text — asking again (attempt ${attempt}/${maxAttempts})`);
      await sleep(3000);
      continue;
    }
    const pcm = resolve(dirname(outMp3), `${basename(outMp3)}.pcm`);
    writeFileSync(pcm, audio);
    execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error",
      "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", pcm,
      "-codec:a", "libmp3lame", "-q:a", "3", outMp3], { stdio: "inherit" });
    rmSync(pcm, { force: true });
    await sleep(1000); // gentle spacing between successful calls
    return;
  }
  throw new Error(`Gemini TTS exhausted ${maxAttempts} attempts across ${nKeys} key(s)`);
}

// Azure Speech (English only) → mp3.
async function azureTTS(text, lang, outMp3) {
  const voice = azureVoices[lang] || azureVoices.en;
  const xmlLang = azureLangs[lang] || "en-US";
  const url = azureEndpoint
    ? `${azureEndpoint}/tts/cognitiveservices/v1`
    : `https://${azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const ssml = [
    `<speak version="1.0" xml:lang="${xmlLang}" xmlns="http://www.w3.org/2001/10/synthesis">`,
    `  <voice name="${voice}"><prosody rate="-4%">${escapeXml(text)}</prosody></voice>`,
    "</speak>",
  ].join("\n");
  const delays = [0, 2000, 6000, 12000];
  let lastErr;
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt]) await sleep(delays[attempt]);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": azureKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": azureFormat,
        "User-Agent": "leaddrive-produce-guides",
      },
      body: ssml,
      signal: AbortSignal.timeout(45000), // never hang forever on a stalled connection
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    if (res.ok) {
      writeFileSync(outMp3, Buffer.from(await res.arrayBuffer()));
      return;
    }
    lastErr = new Error(`Azure Speech ${res.status}: ${String(await res.text?.().catch(() => "")).slice(0, 200)}`);
    console.warn(`      ⚠ ${lastErr.message} (retry ${attempt + 1}/${delays.length})`);
  }
  throw lastErr; // never falls back to local TTS
}

function sceneText(scenario, step, lang) {
  // Each scene is voiced by its own narration line; the scenario `goal` is
  // generic boilerplate shared by every section, so it is intentionally not
  // spoken (it would repeat identically across all 139 videos).
  return localized(step.voice, lang)
    || localized(step.caption, lang)
    || localized(step.heading, lang)
    || localized(scenario.title, lang)
    || "";
}

// ═════════════════════════════════════════════════════════════════════════
// Browser plumbing (login, locale, cursor overlay, hidden widget)
// ═════════════════════════════════════════════════════════════════════════
// Log in and confirm a session; retry a few times so a transient /auth 429
// (login throttler) or cold-start doesn't abort a whole language.
async function loginWithRetry(api, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    if (i) await sleep(2000 * i);
    try {
      const csrf = await (await api.get("/api/auth/csrf")).json();
      await api.post("/api/auth/callback/credentials", {
        form: {
          csrfToken: csrf.csrfToken,
          email: helpVideoEmail,
          password: helpVideoPassword,
          organizationSlug: helpVideoOrganizationSlug,
          redirect: "false",
          json: "true",
        },
        maxRedirects: 0,
      });
      const session = await (await api.get("/api/auth/session")).json().catch(() => ({}));
      const userId = session?.user?.id || session?.userId;
      if (userId) return userId;
      lastErr = new Error("login succeeded but no session user");
    } catch (error) {
      lastErr = error;
    }
    console.warn(`  ⚠ login attempt ${i + 1}/${attempts} failed: ${lastErr.message}`);
  }
  throw new Error(`login failed after ${attempts} attempts: ${lastErr?.message}`);
}

async function installInitScripts(context, lang, userId) {
  const completedTours = readTourIds();
  await context.addInitScript(({ lang, userId, completedTours }) => {
    try {
      // Keep the document locale in step with the UI language so CSS
      // text-transform:uppercase can't miscast under a hard-coded <html lang>.
      document.documentElement.lang = lang;
      // Belt: mark every tour completed so it never auto-starts. (The hide CSS
      // in applyGuideStyles is the reliable kill; this just reduces churn.)
      localStorage.setItem("leaddrive_tours_anonymous", JSON.stringify(completedTours));
      localStorage.setItem(`leaddrive_tours_${userId}`, JSON.stringify(completedTours));
      sessionStorage.setItem("ld_hide_help_widget", "1");
    } catch {}
  }, { lang, userId, completedTours });
}

// Inject the hide/cursor CSS via addStyleTag (into <head>, AFTER load) — a
// document-start <style> gets stripped by React hydration, but a post-load
// <head> style persists. Called right after each navigation, before the poster.
async function applyGuideStyles(page) {
  await page.addStyleTag({ content: GUIDE_CSS }).catch(() => {});
}

// Actively dismiss the auto-started product tour. The tour (tour-step.tsx)
// renders the popover CARD as its own fixed element (inline z-index 10002),
// SEPARATE from the full-screen backdrop — so we target the small fixed node
// with z-index >= 10000 that CONTAINS a button and click its first button (the
// × → onSkip), which marks the tour complete and unmounts both card + backdrop.
// Retries a few times in case the card animates in late. Client-only (no server
// mutation), safe under READONLY.
// Collapse the left navigation sidebar so each guide video focuses on the
// section's content rather than the (identical, distracting) menu. The sidebar's
// collapsed flag is React state reset to expanded on every full page.goto, so
// this runs after each navigation; a fresh page is always expanded, so the
// single toggle click is idempotent. Best-effort — a miss just leaves it open.
async function collapseSidebar(page) {
  // The button was a chevron until the menu was redrawn on 2026-12-21; since then it carries a test id,
  // and with the chevron alone every film was recorded with the menu open.
  await page.locator("[data-testid='sidebar-collapse'], button:has(svg.lucide-chevron-left)").first()
    .click({ timeout: 3000 }).catch(() => {});
  // Longer than the menu's own closing plus the lead-in kept before a scene: with GUIDE_TIGHT the cut would
  // otherwise land while the menu is still open, and it flashes in the frame on every change of screen.
  await page.waitForTimeout(1000);
}

async function dismissTours(page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const clicked = await page.evaluate(() => {
      const card = [...document.querySelectorAll("div,section,aside")].find((el) => {
        const cs = getComputedStyle(el);
        return cs.position === "fixed"
          && parseInt(cs.zIndex || "0", 10) >= 10000
          && el.offsetWidth > 0 && el.offsetWidth < window.innerWidth * 0.9
          && el.querySelector("button");
      });
      if (!card) return false;
      card.querySelector("button").click(); // header × → onSkip → tour completes
      return true;
    }).catch(() => false);
    if (!clicked) return;
    await page.waitForTimeout(350);
  }
}

// The poster is a still of the page itself: the drawn cursor and its click pulse leave for the shot.
async function cleanPoster(page, poster) {
  const cursor = (visibility) => page.evaluate((v) => {
    const el = document.getElementById("ld-pilot-cursor");
    if (el) el.style.visibility = v;
    if (v) for (const pulse of document.querySelectorAll(".ld-pilot-pulse")) pulse.remove();
  }, visibility).catch(() => {});
  await cursor("hidden");
  await page.screenshot({ path: poster, type: "jpeg", quality: 90 }).catch(() => {});
  await cursor("");
}

async function injectCursor(page) {
  // The hide/cursor CSS is already present via the init script; here we only
  // (re)create the cursor element + its mousemove follower after navigation.
  await page.evaluate(() => {
    if (!document.getElementById("ld-pilot-cursor")) {
      const cursor = document.createElement("div");
      cursor.id = "ld-pilot-cursor";
      document.body.appendChild(cursor);
      window.addEventListener("mousemove", (e) => {
        cursor.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      }, { passive: true });
    }
  }).catch(() => {});
}

async function pulse(page, x, y) {
  await page.evaluate(({ x, y }) => {
    const el = document.createElement("div");
    el.className = "ld-pilot-pulse";
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 560);
  }, { x, y }).catch(() => {});
}

// ═════════════════════════════════════════════════════════════════════════
// Helpers
// ═════════════════════════════════════════════════════════════════════════
// Cursor-driven helpers passed to hand-authored `do` scenes: they move the
// VISIBLE cursor to a real element, then hover / click / type — so the recording
// shows the cursor purposefully using the section's real controls (not wandering).
// `scene` is a live ref the recorder re-points at every scene: { t0, startMs,
// durMs }. It is what makes h.holdUntil(fraction) possible — a scenario can
// place its beats as fractions of the narration instead of fixed sleeps, so the
// same scenario stays in sync across languages (az narration runs ~2× longer
// than en/ru, and fixed pauses would freeze the screen on the short ones).
function makeHelpers(page, scene) {
  const point = async (sel) => {
    const loc = await firstLocator(page, sel);
    await loc?.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {});
    const box = await loc?.boundingBox().catch(() => null);
    const x = box ? box.x + box.width / 2 : viewport.width / 2;
    const y = box ? box.y + Math.min(box.height / 2, 40) : viewport.height / 2;
    await page.mouse.move(x, y, { steps: 18 });
    return { loc, x, y };
  };
  return {
    firstLocator: (sel) => firstLocator(page, sel),
    sleep,
    // Hold until `fraction` of THIS scene's narration has played (0…1, clamped
    // to 0.98 so a beat can never outlive its own scene). Returns immediately if
    // that moment already passed, so a slow action just eats its own beat
    // instead of pushing the rest of the scene out of sync.
    async holdUntil(fraction) {
      if (!scene?.durMs) return;
      const target = scene.startMs + Math.min(Math.max(fraction, 0), 0.98) * scene.durMs;
      const remain = target - (Date.now() - scene.t0);
      if (remain > 0) await sleep(remain);
    },
    async moveTo(sel) { await point(sel); await page.waitForTimeout(200); },
    async hover(sel) { const { loc } = await point(sel); await loc?.hover({ timeout: 6000 }).catch(() => {}); await page.waitForTimeout(300); },
    async click(sel) {
      const { loc, x, y } = await point(sel);
      await page.waitForTimeout(250);
      await (loc?.click({ timeout: 8000 }).catch(() => page.mouse.click(x, y).catch(() => {})));
      await pulse(page, x, y);
      await page.waitForTimeout(400);
    },
    async fill(sel, text) {
      const { loc } = await point(sel);
      await loc?.click({ timeout: 6000 }).catch(() => {});
      await loc?.selectText({ timeout: 4000 }).catch(() => {});
      await loc?.pressSequentially(String(text), { delay: 26, timeout: 20000 }).catch(() => {});
    },
    // A longer text, replaced and typed so that it ends at `until` (0…1) of the scene's narration.
    async typeIn(sel, text, until = 0.9) {
      const { loc } = await point(sel);
      await loc?.click({ timeout: 6000 }).catch(() => {});
      await loc?.fill("").catch(() => {});
      const left = scene?.durMs ? scene.startMs + until * scene.durMs - (Date.now() - scene.t0) : 4000;
      const typed = Array.from(String(text));
      const steps = Math.min(typed.length, Math.max(8, Math.round(Math.max(left, 800) / 60)));
      const began = Date.now();
      for (let i = 1, at = 0; i <= steps; i += 1) {
        const to = Math.round((typed.length * i) / steps);
        // Inserted, not filled: fill() selects the whole field first, and the frame flashes blue.
        await page.keyboard.insertText(typed.slice(at, to).join("")).catch(() => {});
        at = to;
        await sleep(Math.max(0, began + (left * i) / steps - Date.now()));
      }
    },
    // Full-screen card over the live page (hook / end frame). `dim` 0…1 is how
    // dark the page behind gets; `logo` shows /logo.svg; `chips` a row of tags.
    async card({ title = "", sub = "", cta = "", url = "", chips = [], logo = false, dim = 0.6 } = {}) {
      await page.evaluate((o) => {
        document.getElementById("ld-reel-card")?.remove();
        const el = document.createElement("div");
        el.id = "ld-reel-card";
        el.style.background = `rgba(10,14,26,${o.dim})`;
        const add = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; n.textContent = text; el.appendChild(n); return n; };
        if (o.logo) { const img = document.createElement("img"); img.src = "/logo.svg"; img.alt = ""; el.appendChild(img); }
        if (o.title) add("div", "t", o.title);
        if (o.sub) add("div", "s", o.sub);
        if (o.chips.length) { const row = add("div", "chips", ""); for (const c of o.chips) { const s = document.createElement("span"); s.textContent = c; row.appendChild(s); } }
        if (o.cta) add("div", "cta", o.cta);
        if (o.url) add("div", "u", o.url);
        document.body.appendChild(el);
      }, { title, sub, cta, url, chips, logo, dim }).catch(() => {});
    },
    // Short headline pill at the top of the frame (subtitles own the bottom).
    // `*word*` renders the word in the accent colour. `box` moves it off the
    // top centre onto an empty zone of the page, e.g. { left: "62vw", top:
    // "42vh", width: "34vw" }. Overlays never take pointer events, so the
    // scenario can keep clicking the page underneath.
    async caption(text, { box = null } = {}) {
      await page.evaluate(({ t, box }) => {
        document.getElementById("ld-reel-caption")?.remove();
        if (!t) return;
        const el = document.createElement("div");
        el.id = "ld-reel-caption";
        if (box) {
          el.style.setProperty("--ld-tx", "0");
          el.style.left = box.left; el.style.top = box.top; el.style.maxWidth = box.width; el.style.width = box.width;
        }
        for (const [i, part] of t.split("*").entries()) {
          const n = document.createElement(i % 2 ? "em" : "span");
          n.textContent = part;
          el.appendChild(n);
        }
        document.body.appendChild(el);
      }, { t: text, box }).catch(() => {});
    },
    async clearOverlays() {
      await page.evaluate(() => { for (const id of ["ld-reel-card", "ld-reel-caption"]) document.getElementById(id)?.remove(); }).catch(() => {});
    },
    // Zoom the app onto one zone (for 9:16, where the four-pane inbox is
    // unreadable at full width). Transforms the app root, not <body>, so the
    // fixed cursor and overlays keep screen coordinates. `scale` ≤ 1 or a null
    // selector resets. Playwright boxes follow transforms, so clicks still land.
    async focus(sel, scale = 1.6) {
      // Measure the zone untransformed, so re-focusing never compounds.
      await page.evaluate(() => {
        for (const r of document.body.children) { r.style.transition = "none"; r.style.transform = ""; }
      }).catch(() => {});
      const loc = sel ? await firstLocator(page, sel) : null;
      const box = loc ? await loc.boundingBox().catch(() => null) : null;
      await page.evaluate(({ box, scale, vw, vh }) => {
        const roots = [...document.body.children].filter((n) => !/^ld-/.test(n.id || "")
          && !n.classList.contains("ld-pilot-pulse") && n.tagName !== "SCRIPT");
        for (const r of roots) {
          r.style.transition = "transform .6s ease";
          if (!box || scale <= 1) { r.style.transform = ""; continue; }
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          // Keep the zone centred but never pan past the page edge.
          const tx = Math.min(0, Math.max(vw - vw * scale, vw / 2 - cx * scale));
          const ty = Math.min(0, Math.max(vh - vh * scale, vh / 2 - cy * scale));
          r.style.transformOrigin = "0 0";
          r.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`;
        }
      }, { box, scale, vw: viewport.width, vh: viewport.height }).catch(() => {});
      await page.waitForTimeout(650);
    },
  };
}

async function firstLocator(page, selectorOrList) {
  const list = Array.isArray(selectorOrList) ? selectorOrList : [selectorOrList];
  for (const sel of list.filter(Boolean)) {
    const loc = page.locator(sel).first();
    if (await loc.count().catch(() => 0)) return loc;
  }
  const main = page.locator("main").first();
  if (await main.count().catch(() => 0)) return main;
  return page.locator("body").first();
}

function videoOut(slug, lang) { return resolve(outDir, `${slug}.${lang}.VOICE.mp4`); }
function posterOut(slug, lang) { return resolve(outDir, `${slug}.${lang}.poster.jpg`); }

function isValidRender(mp4, poster) {
  if (!existsSync(mp4) || !existsSync(poster)) return false;
  try {
    const meta = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height",
      "-of", "json", mp4,
    ], { encoding: "utf8" }));
    const v = meta.streams?.find((s) => s.codec_type === "video");
    const hasAudio = meta.streams?.some((s) => s.codec_type === "audio");
    return Boolean(hasAudio) && v?.width === videoSize.width && v?.height === videoSize.height
      && Number(meta.format?.duration || 0) >= 6;
  } catch { return false; }
}

function ffprobeDuration(file) {
  return Number(execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", file,
  ], { encoding: "utf8" }).trim()) || 0;
}

function readTourIds() {
  try {
    const text = readFileSync(tourDefinitionsPath, "utf8");
    return [...text.matchAll(/^\s{2}([A-Za-z0-9_]+):\s*\{/gm)].map((m) => m[1]);
  } catch { return []; }
}

// Warn (don't fail) if the live nav has items with no matching scenario, so a
// newly-added section can't ship without a guide. Matches primarily on the
// kebab-cased tKey (the scenario keys track tKeys, not raw hrefs), with an
// href fallback — this is accurate enough to flag genuinely-missing sections
// without the false positives a naive href→slug map produces.
function reportNavCoverage() {
  let items = [];
  try {
    const src = readFileSync(navItemsPath, "utf8");
    items = [...src.matchAll(/href:\s*"([^"]+)"[^}]*?tKey:\s*"([^"]+)"/g)]
      .map((m) => ({ href: m[1], tKey: m[2] }));
  } catch { return; }
  const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  const norm = (href) => href.replace(/^\//, "").replace(/\//g, "-");
  const keys = new Set(allSlugs);
  const matched = (it) => {
    const k = kebab(it.tKey);
    const b = norm(it.href);
    return keys.has(k) || keys.has(b)
      || keys.has(k.replace(/-nav$/, "")) || keys.has(b.replace(/-nav$/, ""))
      || allSlugs.some((s) => s === k || s === b
        || b.startsWith(`${s}-`) || k.startsWith(`${s}-`) || s.startsWith(`${b}-`));
  };
  const missing = items.filter((it) => !matched(it));
  console.log(`▶ coverage: ${allSlugs.length} scenarios vs ${items.length} nav items`);
  if (missing.length) {
    console.warn(`  ⚠ ${missing.length} nav route(s) with no scenario — add them to browser-guided.json:`);
    for (const m of missing) console.warn(`    ${m.href}  (tKey: ${m.tKey})`);
  }
}

function localized(value, lang) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  return value[lang] || value.en || value.ru || value.az || "";
}

// Seconds until Gemini will accept another request: prefer the Retry-After
// header, else parse the 429 body ("Please retry in 17h51m03s" style).
function parseRetrySeconds(res, body) {
  const h = res.headers?.get?.("retry-after");
  if (h && Number.isFinite(Number(h))) return Number(h);
  const m = String(body || "").match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Math.round(Number(m[3] || 0));
}

function basename(p) { return p.split("/").pop(); }
function rel(p) { return p.replace(`${repoRoot}/`, ""); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function log(msg) { if (process.env.GUIDE_VERBOSE) console.log(msg); }
function envFlag(name) { return ["1", "true", "yes"].includes(String(process.env[name] || "").toLowerCase()); }

function escapeXml(v) {
  return String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function firstEnv(...names) {
  for (const n of names) { if (process.env[n]) return process.env[n]; }
  return "";
}

function loadProjectEnv() {
  for (const name of [".env.local", ".env"]) {
    const path = resolve(repoRoot, name);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!m) continue;
      const [, key, raw] = m;
      if (process.env[key] !== undefined) continue;
      let val = raw.trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  }
}
