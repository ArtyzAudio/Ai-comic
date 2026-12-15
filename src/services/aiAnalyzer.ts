import type {
  Box2D,
  ComicPanel,
  LayoutType,
  PageAnalysis,
  ReadingDirection,
  RollingStoryContext,
  TextBox,
  TextBoxKind,
} from '../types/comic';
import {getTranslations, loadSavedLanguage} from '../i18n';
import {isPuterSignedIn, waitForPuterSdk} from './puterAuth';
import {getCustomOpenRouterApiKey} from './openRouterAuth';
import {
  snapPanelBoxesToPixelGrid,
  type PageLuminanceGrid,
} from './panelGeometry';
import {detectPanelsLocally} from './localPanelDetector';

export const CURRENT_ANALYSIS_VERSION = 11;
export const CUSTOM_GEMINI_KEY_STORAGE_KEY = 'comix_ai_custom_gemini_key_v1';
export const AI_PROVIDER_STORAGE_KEY = 'comix_ai_provider_v1';
export const CUSTOM_OPENAI_KEY_STORAGE_KEY = 'comix_openai_api_key';
export const AI_ACCURACY_MODE_STORAGE_KEY = 'comix_ai_accuracy_mode_v1';
export const GEMINI_RATE_PLAN_STORAGE_KEY = 'comix_ai_gemini_rate_plan_v1';

/** Strict 13s spacing (< 5 RPM) so Google Free Tier never trips per-minute rate limits */
export const FREE_TIER_MIN_INTERVAL_MS = 13_000;
/** 2 pages per Free-Tier generateContent call -> 2x quota multiplier with zero 4-page coordinate drift */
export const MAX_GEMINI_BATCH_SIZE = 2;
/** Rolling lookahead window in Free Tier mode (current 2-page batch + next 2 batches = 6 pages) */
export const FREE_TIER_ROLLING_WINDOW_PAGES = 6;

export type AiProvider = 'local' | 'puter' | 'openrouter' | 'gemini' | 'openai';
export type AiAccuracyMode = 'balanced' | 'max';
export type GeminiRatePlan = 'free' | 'paid';
export type Gemini4ThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';

export const GEMINI_BALANCED_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
] as const;

export const GEMINI_MAX_MODELS = [
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
] as const;

const DAILY_EXHAUSTION_TTL_MS = 30 * 60 * 1000;
const dailyExhaustedModels = new Map<string, number>();

export function clearGeminiDailyExhaustionCache(): void {
  dailyExhaustedModels.clear();
}

function markModelDailyExhausted(
  model: string,
  cache: Map<string, number> = dailyExhaustedModels
): void {
  cache.set(model, Date.now());
}

function isModelDailyExhausted(
  model: string,
  cache: Map<string, number> = dailyExhaustedModels
): boolean {
  const ts = cache.get(model);
  if (!ts) return false;
  if (Date.now() - ts > DAILY_EXHAUSTION_TTL_MS) {
    cache.delete(model);
    return false;
  }
  return true;
}

let lastGeminiRequestTimestamp = 0;
let geminiRateGateChain: Promise<void> = Promise.resolve();

/**
 * Returns remaining milliseconds before the next Free-Tier Gemini request is allowed to fire.
 */
export function getGeminiFreeTierCooldownRemainingMs(): number {
  if (lastGeminiRequestTimestamp <= 0) return 0;
  return Math.max(
    0,
    FREE_TIER_MIN_INTERVAL_MS - (Date.now() - lastGeminiRequestTimestamp)
  );
}

/**
 * Serializes Free-Tier Gemini network requests with a strict >= 13,000ms gap between launches
 * so 5 RPM (`1 request / 12s`) is NEVER exceeded. The first request fires immediately (`0ms`).
 */
async function acquireGeminiRateSlot(
  ratePlan: GeminiRatePlan,
  sleepFn: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms))
): Promise<void> {
  if (ratePlan !== 'free') return;

  const prevGate = geminiRateGateChain;
  let releaseGate!: () => void;
  geminiRateGateChain = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  await prevGate;
  try {
    const waitMs = getGeminiFreeTierCooldownRemainingMs();
    if (waitMs > 0) {
      await sleepFn(waitMs);
    }
    lastGeminiRequestTimestamp = Date.now();
  } finally {
    releaseGate();
  }
}

export function getGeminiRatePlan(): GeminiRatePlan {
  if (typeof window === 'undefined') return 'free';
  try {
    return window.localStorage.getItem(GEMINI_RATE_PLAN_STORAGE_KEY) === 'paid'
      ? 'paid'
      : 'free';
  } catch {
    return 'free';
  }
}

export function setGeminiRatePlan(plan: GeminiRatePlan): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GEMINI_RATE_PLAN_STORAGE_KEY, plan);
    clearGeminiDailyExhaustionCache();
  } catch {
    // Ignore storage errors
  }
}

export function getAiAccuracyMode(): AiAccuracyMode {
  if (typeof window === 'undefined') return 'balanced';
  try {
    return window.localStorage.getItem(AI_ACCURACY_MODE_STORAGE_KEY) === 'max'
      ? 'max'
      : 'balanced';
  } catch {
    return 'balanced';
  }
}

export function setAiAccuracyMode(mode: AiAccuracyMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AI_ACCURACY_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Resolves the active Gemini model priority chain:
 * - On Free Tier, `gemini-4-neon` (paid-only) is skipped so free users never burn requests on 403/429.
 * - On Paid Tier, `Max Smart` puts `gemini-4-neon` first.
 */
export function resolveGeminiModelChain(
  accuracyMode: AiAccuracyMode,
  ratePlan: GeminiRatePlan
): readonly string[] {
  if (ratePlan === 'free') {
    return GEMINI_BALANCED_MODELS;
  }
  return accuracyMode === 'max' ? GEMINI_MAX_MODELS : GEMINI_BALANCED_MODELS;
}

export interface Gemini429Classification {
  kind: 'rpm' | 'rpd' | 'other';
  retryAfterMs: number;
}

/**
 * Distinguishes an HTTP 429 per-minute burst (`5 RPM` / `250k TPM` -> wait 13s and retry same model!)
 * from a daily quota exhaustion (`20 RPD` `PerDay` -> switch to next smart model bucket).
 */
export function classifyGemini429Error(
  status: number,
  bodyText: string
): Gemini429Classification {
  if (status !== 429) {
    return {kind: 'other', retryAfterMs: 0};
  }

  const text = bodyText || '';
  const isDailyRpd =
    /PerDay|per[\s_-]day|\bRPD\b|daily\s+quota|daily\s+limit|requests_per_day|GenerateRequestsPerDay/i.test(
      text
    );

  if (isDailyRpd) {
    return {kind: 'rpd', retryAfterMs: 0};
  }

  // Parse explicit retryDelay (e.g. "retryDelay": "13s" or "retry in 14.5s") if provided
  let retryAfterMs = FREE_TIER_MIN_INTERVAL_MS;
  const delayMatch =
    text.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i) ||
    text.match(/retry\s+in\s+([\d.]+)\s*s/i);
  if (delayMatch) {
    const parsedSec = Number(delayMatch[1]);
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      retryAfterMs = Math.max(
        FREE_TIER_MIN_INTERVAL_MS,
        Math.min(25_000, Math.ceil(parsedSec * 1000) + 800)
      );
    }
  }

  return {kind: 'rpm', retryAfterMs};
}

export class GeminiHttpError extends Error {
  status: number;
  rawBody: string;

  constructor(status: number, detail: string, rawBody: string) {
    super(`HTTP_${status}: ${detail}`);
    this.name = 'GeminiHttpError';
    this.status = status;
    this.rawBody = rawBody;
  }
}

export interface ResilientChainResult<T> {
  parsed: T;
  succeededModel: string;
  fallbackWarning?: string;
  dailyQuotaExhausted: boolean;
}

/**
 * Executes a Gemini model chain with smart 429 RPM retry vs RPD bucket rollover:
 * - On 429 RPM burst: waits 13s (`retryAfterMs`) and retries the SAME smart model (`gemini-4-hydrogen`)
 *   so temporary bursts NEVER dump the comic onto `gemini-3.5-flash-lite`!
 * - On 429 RPD daily exhaustion: remembers the exhausted model for this session and cleanly moves
 *   to `gemini-3.8-flash` (another 20 RPD = 80 pages!), only falling back to `gemini-3.5-flash-lite`
 *   when BOTH smart models' daily quotas are exhausted.
 */
export async function runGeminiChainWith429Resilience<T>(params: {
  modelChain: readonly string[];
  ratePlan: GeminiRatePlan;
  label: string;
  invokeAndParse: (model: string) => Promise<T>;
  exhaustionCache?: Map<string, number>;
  sleepFn?: (ms: number) => Promise<void>;
  enforceRateSlot?: boolean;
}): Promise<ResilientChainResult<T>> {
  const {
    modelChain,
    ratePlan,
    label,
    invokeAndParse,
    exhaustionCache = dailyExhaustedModels,
    sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
    enforceRateSlot = true,
  } = params;

  // Put non-daily-exhausted models first, keeping lite model available at the tail if needed
  const activeModels = modelChain.filter(
    (m) => !isModelDailyExhausted(m, exhaustionCache)
  );
  const candidateChain =
    activeModels.length > 0
      ? activeModels
      : [modelChain[modelChain.length - 1]];

  let succeededPayload: T | null = null;
  let succeededModel = '';
  let invalidKeyError = false;
  const failedAttempts: Array<{model: string; reason: string; status?: number}> =
    [];

  for (let i = 0; i < candidateChain.length; i++) {
    const model = candidateChain[i];
    let retriedRpmOnThisModel = false;

    while (true) {
      try {
        if (enforceRateSlot) {
          await acquireGeminiRateSlot(ratePlan, sleepFn);
        }
        succeededPayload = await invokeAndParse(model);
        succeededModel = model;
        break;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'INVALID_API_KEY') {
          invalidKeyError = true;
          break;
        }

        if (err instanceof GeminiHttpError && err.status === 429) {
          const cls = classifyGemini429Error(429, err.rawBody);

          if (cls.kind === 'rpm' && !retriedRpmOnThisModel) {
            retriedRpmOnThisModel = true;
            console.warn(
              `[ComiX AI] "${model}" hit 5-RPM burst on ${label} — waiting ${(
                cls.retryAfterMs / 1000
              ).toFixed(1)}s and retrying "${model}" without downgrading...`
            );
            await sleepFn(cls.retryAfterMs);
            lastGeminiRequestTimestamp = Date.now();
            continue;
          }

          // Either explicit daily RPD exhaustion, or 429 persisted even after full 13s RPM cooldown
          markModelDailyExhausted(model, exhaustionCache);
          console.warn(
            `[ComiX AI] "${model}" daily RPD quota exhausted on ${label} — rolling over to next model bucket.`
          );
          failedAttempts.push({
            model,
            reason: cls.kind === 'rpd' ? 'HTTP_429_DAILY_RPD' : err.message,
            status: 429,
          });
          break;
        }

        console.warn(
          `[ComiX AI] Model "${model}" failed on ${label}:`,
          msg
        );
        failedAttempts.push({
          model,
          reason: msg,
          status: err instanceof GeminiHttpError ? err.status : undefined,
        });
        break;
      }
    }

    if (invalidKeyError || succeededModel) {
      break;
    }

    if (i < candidateChain.length - 1 && ratePlan !== 'free') {
      await sleepFn(350);
    }
  }

  if (invalidKeyError) {
    throw new Error(getTranslations(loadSavedLanguage()).errAiInvalidKey);
  }

  const bothSmartDailyExhausted =
    isModelDailyExhausted('gemini-4-hydrogen', exhaustionCache) &&
    isModelDailyExhausted('gemini-3.8-flash', exhaustionCache);

  if (succeededPayload === null || !succeededModel) {
    if (bothSmartDailyExhausted) {
      throw new Error(
        getTranslations(loadSavedLanguage()).errFreeDailyQuotaExhausted
      );
    }
    throw new Error(getTranslations(loadSavedLanguage()).errAiOverloaded);
  }

  const dailyQuotaExhausted =
    succeededModel === 'gemini-3.5-flash-lite' && bothSmartDailyExhausted;

  let fallbackWarning: string | undefined;
  const hydrogenFail = failedAttempts.find(
    (f) => f.model === 'gemini-4-hydrogen'
  );
  const neonFail = failedAttempts.find((f) => f.model === 'gemini-4-neon');

  if (dailyQuotaExhausted) {
    fallbackWarning = `Free Tier 20 RPD exhausted → ${succeededModel}`;
  } else if (hydrogenFail && succeededModel === 'gemini-3.5-flash-lite') {
    const codeMatch = hydrogenFail.reason.match(/HTTP_(\d{3})/);
    const codeLabel = codeMatch ? `HTTP ${codeMatch[1]}` : 'error';
    fallbackWarning = `gemini-4-hydrogen failed (${codeLabel}) → fell back to ${succeededModel}`;
  } else if (
    hydrogenFail &&
    hydrogenFail.status &&
    hydrogenFail.status !== 429
  ) {
    fallbackWarning = `gemini-4-hydrogen (HTTP ${hydrogenFail.status}) → ${succeededModel}`;
  } else if (
    neonFail &&
    (neonFail.status === 400 ||
      neonFail.status === 403 ||
      neonFail.status === 404)
  ) {
    fallbackWarning = `gemini-4-neon unavailable (HTTP ${neonFail.status}) → using ${succeededModel}`;
  }

  return {
    parsed: succeededPayload,
    succeededModel,
    fallbackWarning,
    dailyQuotaExhausted,
  };
}

let backendUnavailableDetected = false;

export function isStaticHostingEnvironment(): boolean {
  if (backendUnavailableDetected) return true;
  if (import.meta.env.BASE_URL === '/Ai-comic/') return true;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host.endsWith('.github.io') ||
    host.endsWith('.netlify.app') ||
    host.endsWith('.vercel.app') ||
    host.endsWith('.pages.dev') ||
    window.location.protocol === 'file:'
  );
}

export function getCustomGeminiApiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(CUSTOM_GEMINI_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setCustomGeminiApiKey(rawKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = rawKey.trim();
    clearGeminiDailyExhaustionCache();
    if (!trimmed) {
      window.localStorage.removeItem(CUSTOM_GEMINI_KEY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_GEMINI_KEY_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getAiProvider(): AiProvider {
  if (typeof window === 'undefined') return 'gemini';
  try {
    const val = window.localStorage.getItem(AI_PROVIDER_STORAGE_KEY);
    if (
      val === 'local' ||
      val === 'puter' ||
      val === 'openrouter' ||
      val === 'gemini' ||
      val === 'openai'
    ) {
      return val;
    }
    return 'gemini';
  } catch {
    return 'gemini';
  }
}

export function setAiProvider(provider: AiProvider): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AI_PROVIDER_STORAGE_KEY, provider);
  } catch {
    // Ignore storage errors
  }
}

export function getCustomOpenAiApiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(CUSTOM_OPENAI_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setCustomOpenAiApiKey(rawKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      window.localStorage.removeItem(CUSTOM_OPENAI_KEY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_OPENAI_KEY_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

export function hasAnyRemoteAiProviderConfigured(): boolean {
  return Boolean(
    isPuterSignedIn() ||
      getCustomOpenRouterApiKey() ||
      getCustomGeminiApiKey() ||
      getCustomOpenAiApiKey()
  );
}

export function getFirstConfiguredRemoteAiProvider(): Exclude<AiProvider, 'local'> | null {
  if (getCustomGeminiApiKey()) return 'gemini';
  if (isPuterSignedIn()) return 'puter';
  if (getCustomOpenRouterApiKey()) return 'openrouter';
  if (getCustomOpenAiApiKey()) return 'openai';
  return null;
}

export function hasAnyConfiguredAiKey(): boolean {
  if (getAiProvider() === 'local') return true;
  return hasAnyRemoteAiProviderConfigured();
}

export function hasAnyAiAuth(): boolean {
  return hasAnyConfiguredAiKey();
}

function clampCoord(val: number): number {
  if (Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(1000, Math.round(val)));
}

function normalizeBox(raw: unknown, fallback: Box2D): Box2D {
  if (!Array.isArray(raw) || raw.length < 4) return fallback;
  let ymin = clampCoord(Number(raw[0]));
  let xmin = clampCoord(Number(raw[1]));
  let ymax = clampCoord(Number(raw[2]));
  let xmax = clampCoord(Number(raw[3]));

  if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
  if (xmin > xmax) [xmin, xmax] = [xmax, xmin];

  if (ymax - ymin < 18) ymax = Math.min(1000, ymin + 28);
  if (xmax - xmin < 24) xmax = Math.min(1000, xmin + 36);

  return [ymin, xmin, ymax, xmax];
}

function extractLuminanceGridFromImage(
  img: HTMLImageElement,
  natW: number,
  natH: number
): PageLuminanceGrid | undefined {
  try {
    const maxSampleSide = 440;
    const ratio = Math.min(1, maxSampleSide / Math.max(natW, natH));
    const sw = Math.max(48, Math.round(natW * ratio));
    const sh = Math.max(48, Math.round(natH * ratio));
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sw;
    sampleCanvas.height = sh;
    const sCtx = sampleCanvas.getContext('2d', {willReadFrequently: true});
    if (!sCtx) return undefined;

    sCtx.fillStyle = '#FFFFFF';
    sCtx.fillRect(0, 0, sw, sh);
    sCtx.drawImage(img, 0, 0, sw, sh);

    const rgba = sCtx.getImageData(0, 0, sw, sh).data;
    const luma = new Uint8Array(sw * sh);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      luma[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2]) >> 8;
    }
    return {width: sw, height: sh, luma};
  } catch {
    return undefined;
  }
}

/**
 * Downscales high-res comic pages on an offscreen <canvas> before sending to Vision AI:
 * - Double-page spreads (naturalWidth > naturalHeight * 1.05): max 2200px JPEG (quality 0.82)
 * - Single pages: max 1500px JPEG (quality 0.82)
 * Also samples a fast (< 2ms) 440px grayscale luminance grid for pixel-accurate border snapping.
 */
export async function downscaleImageForAI(
  dataUrl: string
): Promise<{
  base64DataUrl: string;
  mimeType: string;
  naturalWidth: number;
  naturalHeight: number;
  isSpread: boolean;
  luminanceGrid?: PageLuminanceGrid;
}> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width || 900;
        const natH = img.naturalHeight || img.height || 1350;
        const isSpread = natW > natH * 1.05;
        const maxDimension = isSpread ? 2200 : 1500;
        const quality = 0.82;

        let targetW = natW;
        let targetH = natH;

        const longest = Math.max(targetW, targetH);
        if (longest > maxDimension) {
          const ratio = maxDimension / longest;
          targetW = Math.max(1, Math.round(targetW * ratio));
          targetH = Math.max(1, Math.round(targetH * ratio));
        }

        const luminanceGrid = extractLuminanceGridFromImage(img, natW, natH);

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            base64DataUrl: dataUrl,
            mimeType: 'image/jpeg',
            naturalWidth: natW,
            naturalHeight: natH,
            isSpread,
            luminanceGrid,
          });
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64DataUrl: compressedDataUrl,
          mimeType: 'image/jpeg',
          naturalWidth: natW,
          naturalHeight: natH,
          isSpread,
          luminanceGrid,
        });
      } catch {
        resolve({
          base64DataUrl: dataUrl,
          mimeType: 'image/jpeg',
          naturalWidth: 900,
          naturalHeight: 1350,
          isSpread: false,
        });
      }
    };
    img.onerror = () => {
      resolve({
        base64DataUrl: dataUrl,
        mimeType: 'image/jpeg',
        naturalWidth: 900,
        naturalHeight: 1350,
        isSpread: false,
      });
    };
    img.src = dataUrl;
  });
}

export interface PageAnalysisRequestPayload {
  imageBase64: string;
  mimeType: string;
  pageIndex: number;
  readingDirection: ReadingDirection;
  forceSlice: boolean;
  isSpread: boolean;
  previousPageContext?: string;
}

const CORE_EDITORIAL_GRAMMAR_RULES = (readingDirection: ReadingDirection) => `COMIC GRAMMAR & GEOMETRY RULES (ZERO CONTRADICTIONS):
1. EVERY REAL STORY PANEL (INCLUDING STYLIZED BORDERS & SILENT PANELS):
   - Detect every distinct story panel whether separated by straight black ink borders, white/black gutters, OR stylized dividers such as black smoke, Kirby-krackle clouds, fire, energy bursts, or borderless scene shifts (NEVER merge 3-4 separate story moments divided by smoke/clouds into 1 mega-panel!).
   - Textless, silent reaction, visual-reveal (e.g. giant robot fist, explosion), and SFX-only panels are FIRST-CLASS panels — include every single one with text_ids: [].
   - NEVER slice a single unbroken continuous panel border into artificial halves.
   - Set is_splash to true ONLY for a cover, credits page, or true single-moment full-page illustration with no separate story panels.
2. ZERO PHANTOM "BUBBLES-ONLY" PANELS:
   - NEVER create a panel box that encloses ONLY speech bubbles or captions without the speaker/artwork scene they belong to! Every speech bubble belongs to its speaker's real artwork panel, even when the bubble pokes across a border into an empty gutter.
3. FULL ESTABLISHING BACKGROUND PANEL + SEPARATE CORNER INSETS:
   - When a large scenic/establishing panel (e.g. ruined city, wide battle) has 1-2 smaller framed inset panels sitting on top of its corners/edges, return the FULL outer border of the establishing background panel AND separate panels for each inset.
   - Keep inset speech bubbles/captions in text_ids of ONLY their inset panel, and sky/background bubbles/captions in text_ids of ONLY the establishing panel.
4. COMPLETE TEXT & PROTRUDING BUBBLE COVERAGE (text_boxes):
   - Detect EVERY speech/thought bubble, narration caption, and prominent narrative title in text_boxes ({ id, box_2d, kind: "bubble" | "caption" | "title" }), tightly enclosing the full bubble/caption perimeter including any part protruding into white/black gutters.
   - Link each text_box ID to its single true owning panel's text_ids.
5. STORY-PROVEN READING ORDER (story_beat + reading_order):
   - For each panel write a concise 8-12 word story_beat capturing dialogue continuations ("--", "...", Q&A) and visual cause -> effect.
   - Nested Sub-Column Rule: When a vertical stack of 2+ smaller panels sits beside a taller panel in the same horizontal band, finish the ENTIRE vertical sub-column top-to-bottom BEFORE moving across horizontally (${readingDirection === 'rtl' ? 'finish right stack top-to-bottom before moving left' : 'finish left stack top-to-bottom before moving right'}).
   - Double-Page Spreads: Prove from dialogue continuations, panel borders at x=500, and visual action whether one page finishes completely top-to-bottom first ("spread_left_then_right") or widescreen rows read across the spine ("spread_across_gutter").`;

const SINGLE_PAGE_SCHEMA_PROPERTIES = {
  is_splash: {type: 'BOOLEAN'},
  layout_type: {type: 'STRING'},
  text_boxes: {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        id: {type: 'STRING'},
        box_2d: {type: 'ARRAY', items: {type: 'INTEGER'}},
        kind: {type: 'STRING'},
      },
      required: ['id', 'box_2d', 'kind'],
    },
  },
  panels: {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        id: {type: 'STRING'},
        box_2d: {type: 'ARRAY', items: {type: 'INTEGER'}},
        text_ids: {type: 'ARRAY', items: {type: 'STRING'}},
        story_beat: {type: 'STRING'},
      },
      required: ['id', 'box_2d', 'text_ids', 'story_beat'],
    },
  },
  reading_order: {
    type: 'ARRAY',
    items: {type: 'STRING'},
  },
  order_rationale: {type: 'STRING'},
};

export function buildPromptAndSchema(payload: PageAnalysisRequestPayload) {
  const {
    pageIndex,
    readingDirection,
    forceSlice,
    isSpread,
    previousPageContext,
  } = payload;

  const dirInstruction =
    readingDirection === 'rtl'
      ? 'Right-to-Left, Top-to-Bottom (Manga)'
      : 'Left-to-Right, Top-to-Bottom (Western comic)';

  const prevContextDirective = previousPageContext
    ? `\nPREVIOUS PAGE ENDING (Page #${pageIndex}): "${previousPageContext}".`
    : '';

  const spreadDirective = isSpread
    ? `\nDOUBLE-PAGE SPREAD: Classify layout_type as "spread_left_then_right" (finish ${readingDirection === 'rtl' ? 'RIGHT' : 'LEFT'} page top-to-bottom before ${readingDirection === 'rtl' ? 'LEFT' : 'RIGHT'} page) OR "spread_across_gutter" (widescreen tiers flowing across the center spine) OR "complex_custom".`
    : '';

  const forceSliceDirective = forceSlice
    ? `\nFORCE SLICE OVERRIDE: This page contains multiple distinct story panels — set is_splash to false and return EVERY individual panel.`
    : '';

  const promptText = `You are a veteran Marvel/DC comic book editor. Analyze comic Page #${pageIndex + 1}.
BASE READING DIRECTION: ${dirInstruction}.${prevContextDirective}${spreadDirective}
Return ONLY strict JSON with 0-1000 normalized coordinates [ymin, xmin, ymax, xmax].

${CORE_EDITORIAL_GRAMMAR_RULES(readingDirection)}${forceSliceDirective}`;

  const responseSchema = {
    type: 'OBJECT',
    properties: SINGLE_PAGE_SCHEMA_PROPERTIES,
    required: [
      'is_splash',
      'layout_type',
      'text_boxes',
      'panels',
      'reading_order',
      'order_rationale',
    ],
  };

  return {promptText, responseSchema};
}

export function isGemini4Model(model: string): boolean {
  return model.toLowerCase().startsWith('gemini-4-');
}

export function resolveGemini4ThinkingLevel(params: {
  accuracyMode: AiAccuracyMode;
  isSpread: boolean;
  forceSlice: boolean;
}): Gemini4ThinkingLevel {
  return params.accuracyMode === 'max' || params.isSpread || params.forceSlice
    ? 'medium'
    : 'low';
}

export function buildGeminiGenerateContentRequest(params: {
  model: string;
  cleanBase64: string;
  mimeType: string;
  payload: PageAnalysisRequestPayload;
  accuracyMode: AiAccuracyMode;
}): {
  contents: Array<{
    parts: Array<
      {inlineData: {mimeType: string; data: string}} | {text: string}
    >;
  }>;
  generationConfig: {
    responseMimeType: 'application/json';
    responseSchema: Record<string, unknown>;
    thinkingConfig?: {thinkingLevel: Gemini4ThinkingLevel};
  };
} {
  const {promptText, responseSchema} = buildPromptAndSchema(params.payload);
  const generationConfig: {
    responseMimeType: 'application/json';
    responseSchema: Record<string, unknown>;
    thinkingConfig?: {thinkingLevel: Gemini4ThinkingLevel};
  } = {
    responseMimeType: 'application/json',
    responseSchema,
  };

  if (isGemini4Model(params.model)) {
    generationConfig.thinkingConfig = {
      thinkingLevel: resolveGemini4ThinkingLevel({
        accuracyMode: params.accuracyMode,
        isSpread: params.payload.isSpread,
        forceSlice: params.payload.forceSlice,
      }),
    };
  }

  return {
    contents: [
      {
        parts: [
          {
            inlineData: {
              mimeType: params.mimeType || 'image/jpeg',
              data: params.cleanBase64,
            },
          },
          {text: promptText},
        ],
      },
    ],
    generationConfig,
  };
}

export interface BatchPageInput {
  pageIndex: number;
  imageBase64: string;
  mimeType: string;
  forceSlice?: boolean;
}

export interface PreparedBatchPage {
  pageIndex: number;
  cleanBase64: string;
  mimeType: string;
  isSpread: boolean;
  forceSlice: boolean;
  luminanceGrid?: PageLuminanceGrid;
}

/**
 * Pure verified multi-page Gemini REST request builder:
 * Packs up to 4 labeled comic pages (`PAGE_INDEX: k`) into 1 `generateContent` request,
 * multiplying Google Free Tier quota (5 RPM / 20 RPD) by 4x while providing cross-page story continuity.
 */
export function buildGeminiBatchGenerateContentRequest(params: {
  model: string;
  pages: PreparedBatchPage[];
  readingDirection: ReadingDirection;
  previousPageContext?: string;
  accuracyMode: AiAccuracyMode;
}): {
  contents: Array<{
    parts: Array<
      {inlineData: {mimeType: string; data: string}} | {text: string}
    >;
  }>;
  generationConfig: {
    responseMimeType: 'application/json';
    responseSchema: Record<string, unknown>;
    thinkingConfig?: {thinkingLevel: Gemini4ThinkingLevel};
  };
} {
  const {pages, readingDirection, previousPageContext, accuracyMode} = params;
  const dirInstruction =
    readingDirection === 'rtl'
      ? 'Right-to-Left, Top-to-Bottom (Manga)'
      : 'Left-to-Right, Top-to-Bottom (Western comic)';

  const prevContextDirective = previousPageContext
    ? `\nSTORY CONTEXT BEFORE THIS BATCH: "${previousPageContext}".`
    : '';

  const expectedIndices = pages.map((p) => p.pageIndex).join(', ');
  const anySpread = pages.some((p) => p.isSpread);
  const anyForceSlice = pages.some((p) => p.forceSlice);

  const parts: Array<
    {inlineData: {mimeType: string; data: string}} | {text: string}
  > = [];

  for (const p of pages) {
    parts.push({
      text: `=== PAGE_INDEX: ${p.pageIndex} (Comic Page #${p.pageIndex + 1}${
        p.isSpread ? ' · DOUBLE-PAGE SPREAD' : ' · SINGLE PAGE'
      }${p.forceSlice ? ' · FORCE SLICE ALL PANELS' : ''}) ===`,
    });
    parts.push({
      inlineData: {
        mimeType: p.mimeType || 'image/jpeg',
        data: p.cleanBase64,
      },
    });
  }

  const batchPromptText = `You are a veteran Marvel/DC comic book editor analyzing a batch of ${pages.length} comic pages (${expectedIndices}).
BASE READING DIRECTION: ${dirInstruction}.${prevContextDirective}
Return ONLY strict JSON: { "pages": [ ... ] } containing one entry per input image with exact matching integer "pageIndex" (${expectedIndices}) and 0-1000 normalized coordinates [ymin, xmin, ymax, xmax] relative to THAT specific image.

BATCH & MULTI-PAGE CONTINUITY RULES:
- Evaluate each page's geometry and is_splash INDEPENDENTLY in its own 0-1000 coordinate frame (e.g. PAGE_INDEX: 0 may be a cover with is_splash: true while PAGE_INDEX: 1, 2, 3 are multi-panel story pages with is_splash: false!).
- Use cross-page story continuity across consecutive pages in this batch to verify dialogue flow and reading_order.

${CORE_EDITORIAL_GRAMMAR_RULES(readingDirection)}`;

  parts.push({text: batchPromptText});

  const batchResponseSchema = {
    type: 'OBJECT',
    properties: {
      pages: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            pageIndex: {type: 'INTEGER'},
            ...SINGLE_PAGE_SCHEMA_PROPERTIES,
          },
          required: [
            'pageIndex',
            'is_splash',
            'layout_type',
            'text_boxes',
            'panels',
            'reading_order',
            'order_rationale',
          ],
        },
      },
    },
    required: ['pages'],
  };

  const generationConfig: {
    responseMimeType: 'application/json';
    responseSchema: Record<string, unknown>;
    thinkingConfig?: {thinkingLevel: Gemini4ThinkingLevel};
  } = {
    responseMimeType: 'application/json',
    responseSchema: batchResponseSchema,
  };

  if (isGemini4Model(params.model)) {
    generationConfig.thinkingConfig = {
      thinkingLevel: resolveGemini4ThinkingLevel({
        accuracyMode,
        isSpread: anySpread,
        forceSlice: anyForceSlice,
      }),
    };
  }

  return {
    contents: [{parts}],
    generationConfig,
  };
}

export function extractGeminiCandidateText(json: {
  candidates?: Array<{
    content?: {parts?: Array<{text?: string; thought?: boolean}>};
  }>;
}): string {
  const parts = json.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('')
    .trim();
}

function stripJsonFences(responseText: string): string {
  let rawText = responseText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    rawText = rawText.slice(firstBrace, lastBrace + 1);
  }
  return rawText;
}

function parseModelJsonPayload(
  responseText: string,
  forceSlice: boolean
): Record<string, unknown> {
  const parsed = JSON.parse(stripJsonFences(responseText)) as Record<
    string,
    unknown
  >;
  const parsedPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
  const safeIsSplash =
    forceSlice || parsedPanels.length >= 2 ? false : Boolean(parsed.is_splash);
  return {
    ...parsed,
    is_splash: safeIsSplash,
  };
}

function parseBatchModelJsonPayload(
  responseText: string
): Array<Record<string, unknown>> {
  const parsed = JSON.parse(stripJsonFences(responseText)) as {
    pages?: unknown;
  };
  if (!Array.isArray(parsed.pages) || parsed.pages.length === 0) {
    throw new Error('EMPTY_BATCH_PAGES');
  }
  return parsed.pages as Array<Record<string, unknown>>;
}

async function fetchGeminiGenerateContentRaw(params: {
  apiKey: string;
  model: string;
  requestBody: Record<string, unknown>;
  timeoutMs: number;
  label: string;
}): Promise<string> {
  const {apiKey, model, requestBody, timeoutMs, label} = params;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    const bodyText = await res.text();
    if (!res.ok) {
      let apiErrDetail = bodyText.slice(0, 260);
      try {
        const errObj = JSON.parse(bodyText) as {
          error?: {message?: string; status?: string};
        };
        if (errObj?.error?.message) {
          apiErrDetail = `${errObj.error.status || res.status}: ${errObj.error.message}`;
        }
      } catch {
        // Keep raw snippet
      }

      if (
        res.status === 401 ||
        (res.status === 400 && bodyText.includes('API_KEY_INVALID'))
      ) {
        console.error(
          `[ComiX AI] Invalid Gemini API key on ${label} (${model}):`,
          apiErrDetail
        );
        throw new Error('INVALID_API_KEY');
      }

      throw new GeminiHttpError(res.status, apiErrDetail, bodyText);
    }

    const json = JSON.parse(bodyText) as {
      candidates?: Array<{
        content?: {parts?: Array<{text?: string; thought?: boolean}>};
      }>;
    };
    const text = extractGeminiCandidateText(json);
    if (!text) {
      throw new Error('EMPTY_RESPONSE');
    }
    return text;
  } finally {
    window.clearTimeout(timer);
  }
}

async function requestPageAnalysisDirectFromBrowser(
  apiKey: string,
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const cleanBase64 = payload.imageBase64.includes('base64,')
    ? payload.imageBase64.split('base64,')[1]
    : payload.imageBase64;

  const accuracyMode = getAiAccuracyMode();
  const ratePlan = getGeminiRatePlan();
  const modelChain = resolveGeminiModelChain(accuracyMode, ratePlan);

  const result = await runGeminiChainWith429Resilience({
    modelChain,
    ratePlan,
    label: `page #${payload.pageIndex + 1}`,
    invokeAndParse: async (model) => {
      const requestBody = buildGeminiGenerateContentRequest({
        model,
        cleanBase64,
        mimeType: payload.mimeType || 'image/jpeg',
        payload,
        accuracyMode,
      });
      const responseText = await fetchGeminiGenerateContentRaw({
        apiKey,
        model,
        requestBody: requestBody as unknown as Record<string, unknown>,
        timeoutMs: 30_000,
        label: `page #${payload.pageIndex + 1}`,
      });
      return parseModelJsonPayload(responseText, payload.forceSlice);
    },
  });

  return {
    ...result.parsed,
    analyzedByModel: result.succeededModel,
    ...(result.fallbackWarning ? {fallbackWarning: result.fallbackWarning} : {}),
    ...(result.dailyQuotaExhausted ? {dailyQuotaExhausted: true} : {}),
  };
}

async function requestPageBatchDirectFromBrowser(params: {
  apiKey: string;
  pages: PreparedBatchPage[];
  readingDirection: ReadingDirection;
  previousPageContext?: string;
}): Promise<{
  rawPages: Array<Record<string, unknown>>;
  analyzedByModel: string;
  fallbackWarning?: string;
  dailyQuotaExhausted: boolean;
}> {
  const accuracyMode = getAiAccuracyMode();
  const ratePlan = getGeminiRatePlan();
  const modelChain = resolveGeminiModelChain(accuracyMode, ratePlan);
  const label = `batch [${params.pages.map((p) => p.pageIndex + 1).join(',')}]`;

  const result = await runGeminiChainWith429Resilience({
    modelChain,
    ratePlan,
    label,
    invokeAndParse: async (model) => {
      const requestBody = buildGeminiBatchGenerateContentRequest({
        model,
        pages: params.pages,
        readingDirection: params.readingDirection,
        previousPageContext: params.previousPageContext,
        accuracyMode,
      });
      const responseText = await fetchGeminiGenerateContentRaw({
        apiKey: params.apiKey,
        model,
        requestBody: requestBody as unknown as Record<string, unknown>,
        timeoutMs: 55_000,
        label,
      });
      return parseBatchModelJsonPayload(responseText);
    },
  });

  return {
    rawPages: result.parsed,
    analyzedByModel: result.succeededModel,
    fallbackWarning: result.fallbackWarning,
    dailyQuotaExhausted: result.dailyQuotaExhausted,
  };
}

const NON_SCHEMA_JSON_TEMPLATE_SUFFIX = `

REQUIRED STRICT JSON OUTPUT FORMAT (return ONLY this JSON object, no markdown):
{
  "is_splash": false,
  "layout_type": "single_standard",
  "text_boxes": [
    { "id": "t1", "box_2d": [ymin, xmin, ymax, xmax], "kind": "bubble" }
  ],
  "panels": [
    { "id": "p1", "box_2d": [ymin, xmin, ymax, xmax], "text_ids": ["t1"], "story_beat": "short 8-12 word beat" }
  ],
  "reading_order": ["p1"],
  "order_rationale": "1-sentence story flow explanation"
}`;

const OPENAI_FALLBACK_MODELS = ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o'] as const;
export const PUTER_FALLBACK_MODELS = [
  'google/gemini-4-hydrogen',
  'google/gemini-3.8-flash',
  'google/gemini-2.5-flash',
  'gpt-4.1-mini',
  'gpt-4o-mini',
] as const;
const OPENROUTER_FALLBACK_MODELS = [
  'google/gemini-4-hydrogen',
  'google/gemini-3.8-flash',
  'google/gemini-2.5-flash',
  'openai/gpt-4.1-mini',
  'openai/gpt-4o-mini',
] as const;

function extractPuterResponseText(res: unknown): string {
  if (typeof res === 'string') return res.trim();
  if (!res || typeof res !== 'object') return '';
  const obj = res as {
    text?: unknown;
    message?: {content?: unknown};
    choices?: Array<{message?: {content?: unknown}}>;
  };
  if (typeof obj.text === 'string') return obj.text.trim();
  const content =
    obj.message?.content ?? obj.choices?.[0]?.message?.content ?? undefined;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') return block;
        if (block && typeof block === 'object' && 'text' in block) {
          return String((block as {text?: unknown}).text || '');
        }
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

/**
 * Direct-from-Browser Puter.js v2 Vision call (100% Free User-Pays, ZERO Google API key caps!).
 * Uses canonical Puter.js v2 vision signature `puter.ai.chat(prompt, imageDataUrl, { model })`.
 */
async function requestPageAnalysisPuterFromBrowser(
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const tr = getTranslations(loadSavedLanguage());
  await waitForPuterSdk();
  const chatFn = window.puter?.ai?.chat;
  if (!chatFn) {
    throw new Error(tr.errAiNoKey);
  }

  const imageDataUrl = payload.imageBase64.startsWith('data:')
    ? payload.imageBase64
    : `data:${payload.mimeType || 'image/jpeg'};base64,${payload.imageBase64}`;
  const {promptText} = buildPromptAndSchema(payload);
  const fullPuterPrompt = `${promptText}${NON_SCHEMA_JSON_TEMPLATE_SUFFIX}`;

  let parsedPayload: Record<string, unknown> | null = null;
  let succeededModel = '';

  for (let i = 0; i < PUTER_FALLBACK_MODELS.length; i++) {
    const model = PUTER_FALLBACK_MODELS[i];
    try {
      // Canonical Puter.js v2 vision signature: puter.ai.chat(prompt, imageURL, { model })
      const res = await chatFn(fullPuterPrompt, imageDataUrl, {
        model,
        max_tokens: 4096,
      });
      const text = extractPuterResponseText(res);
      if (text) {
        parsedPayload = parseModelJsonPayload(text, payload.forceSlice);
        succeededModel = model;
        break;
      }
    } catch (err: unknown) {
      console.warn(
        `[ComiX AI] Puter model "${model}" failed on page #${payload.pageIndex + 1}:`,
        err
      );
      if (i < PUTER_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (!parsedPayload) {
    throw new Error(tr.errAiOverloaded);
  }

  return {
    ...parsedPayload,
    analyzedByModel: succeededModel,
  };
}

/**
 * Direct-from-Browser OpenRouter Vision REST API call (1-click OAuth PKCE key)
 */
async function requestPageAnalysisOpenRouterFromBrowser(
  apiKey: string,
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const tr = getTranslations(loadSavedLanguage());
  const imageDataUrl = payload.imageBase64.startsWith('data:')
    ? payload.imageBase64
    : `data:${payload.mimeType || 'image/jpeg'};base64,${payload.imageBase64}`;
  const {promptText} = buildPromptAndSchema(payload);
  const fullPrompt = `${promptText}${NON_SCHEMA_JSON_TEMPLATE_SUFFIX}`;

  const callOpenRouterOnce = async (model: string): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 30_000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer':
            typeof window !== 'undefined' ? window.location.origin : '',
          'X-Title': 'ComiX AI',
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          response_format: {type: 'json_object'},
          messages: [
            {
              role: 'system',
              content:
                'You are an expert comic book editor and layout analyzer. Return ONLY valid JSON matching the exact schema requested.',
            },
            {
              role: 'user',
              content: [
                {
                  type: 'image_url',
                  image_url: {url: imageDataUrl, detail: 'high'},
                },
                {type: 'text', text: fullPrompt},
              ],
            },
          ],
        }),
        signal: controller.signal,
      });

      const bodyText = await res.text();
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error('INVALID_API_KEY');
        }
        if (res.status === 402) {
          throw new Error('OPENROUTER_QUOTA');
        }
        throw new Error(`HTTP_${res.status}: ${bodyText.slice(0, 200)}`);
      }

      const json = JSON.parse(bodyText) as {
        choices?: Array<{message?: {content?: string}}>;
      };
      const text = (json.choices?.[0]?.message?.content || '').trim();
      if (!text) throw new Error('EMPTY_RESPONSE');
      return text;
    } finally {
      window.clearTimeout(timer);
    }
  };

  let parsedPayload: Record<string, unknown> | null = null;
  let succeededModel = '';
  let invalidKeyError = false;
  let quotaError = false;

  for (let i = 0; i < OPENROUTER_FALLBACK_MODELS.length; i++) {
    const model = OPENROUTER_FALLBACK_MODELS[i];
    try {
      const responseText = await callOpenRouterOnce(model);
      parsedPayload = parseModelJsonPayload(responseText, payload.forceSlice);
      succeededModel = model;
      break;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'INVALID_API_KEY') {
        invalidKeyError = true;
        break;
      }
      if (msg === 'OPENROUTER_QUOTA') {
        quotaError = true;
        break;
      }
      console.warn(
        `[ComiX AI] OpenRouter model "${model}" failed on page #${payload.pageIndex + 1}:`,
        msg
      );
      if (i < OPENROUTER_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (invalidKeyError) throw new Error(tr.errAiInvalidKey);
  if (quotaError) throw new Error(tr.errOpenAiQuota);
  if (!parsedPayload) throw new Error(tr.errAiOverloaded);

  return {
    ...parsedPayload,
    analyzedByModel: succeededModel,
  };
}

/**
 * Direct-from-Browser OpenAI Vision REST API call (ChatGPT / OpenAI provider)
 */
async function requestPageAnalysisOpenAIDirectFromBrowser(
  apiKey: string,
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const tr = getTranslations(loadSavedLanguage());
  const imageDataUrl = payload.imageBase64.startsWith('data:')
    ? payload.imageBase64
    : `data:${payload.mimeType || 'image/jpeg'};base64,${payload.imageBase64}`;
  const {promptText} = buildPromptAndSchema(payload);
  const fullPrompt = `${promptText}${NON_SCHEMA_JSON_TEMPLATE_SUFFIX}`;

  const callOpenAiModelOnce = async (model: string): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 30_000);

    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 4096,
          response_format: {type: 'json_object'},
          messages: [
            {
              role: 'system',
              content:
                'You are an expert comic book editor and layout analyzer. Return ONLY valid JSON matching the exact schema requested.',
            },
            {
              role: 'user',
              content: [
                {
                  type: 'image_url',
                  image_url: {
                    url: imageDataUrl,
                    detail: 'high',
                  },
                },
                {
                  type: 'text',
                  text: fullPrompt,
                },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });

      const bodyText = await res.text();
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error('INVALID_API_KEY');
        }
        if (
          res.status === 402 ||
          bodyText.toLowerCase().includes('insufficient_quota')
        ) {
          throw new Error('OPENAI_QUOTA_EXCEEDED');
        }
        throw new Error(`HTTP_${res.status}: ${bodyText.slice(0, 200)}`);
      }

      const json = JSON.parse(bodyText) as {
        choices?: Array<{
          message?: {content?: string};
        }>;
      };
      const text = (json.choices?.[0]?.message?.content || '').trim();
      if (!text) {
        throw new Error('EMPTY_RESPONSE');
      }
      return text;
    } finally {
      window.clearTimeout(timer);
    }
  };

  let parsedPayload: Record<string, unknown> | null = null;
  let succeededModel = '';
  let invalidKeyError = false;
  let quotaExceededError = false;

  for (let i = 0; i < OPENAI_FALLBACK_MODELS.length; i++) {
    const model = OPENAI_FALLBACK_MODELS[i];
    try {
      const responseText = await callOpenAiModelOnce(model);
      parsedPayload = parseModelJsonPayload(responseText, payload.forceSlice);
      succeededModel = model;
      break;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'INVALID_API_KEY') {
        invalidKeyError = true;
        break;
      }
      if (msg === 'OPENAI_QUOTA_EXCEEDED') {
        quotaExceededError = true;
        break;
      }
      console.warn(
        `[ComiX AI] OpenAI model "${model}" failed on page #${payload.pageIndex + 1}:`,
        msg
      );
      if (i < OPENAI_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (invalidKeyError) {
    throw new Error(tr.errAiInvalidKey);
  }
  if (quotaExceededError) {
    throw new Error(tr.errOpenAiQuota);
  }
  if (!parsedPayload) {
    throw new Error(tr.errAiOverloaded);
  }

  return {
    ...parsedPayload,
    analyzedByModel: succeededModel,
  };
}

async function safeParseBackendJson(
  response: Response
): Promise<{parsed: Record<string, unknown>; isNonJsonHtml: boolean}> {
  const contentType = (
    response.headers.get('content-type') || ''
  ).toLowerCase();
  const rawText = await response.text();
  const trimmed = rawText.trim();

  if (
    !trimmed ||
    trimmed.startsWith('<') ||
    !contentType.includes('application/json')
  ) {
    if (trimmed.startsWith('{')) {
      try {
        return {
          parsed: JSON.parse(trimmed) as Record<string, unknown>,
          isNonJsonHtml: false,
        };
      } catch {
        // Fall through
      }
    }
    const tr = getTranslations(loadSavedLanguage());
    return {
      parsed: {
        error:
          response.status === 413
            ? tr.errRequestTooLarge
            : response.status === 404
              ? tr.errServerUnavailable
              : tr.errAiOverloaded,
      },
      isNonJsonHtml: true,
    };
  }

  try {
    return {
      parsed: JSON.parse(trimmed) as Record<string, unknown>,
      isNonJsonHtml: false,
    };
  } catch {
    return {
      parsed: {
        error: getTranslations(loadSavedLanguage()).errAiOverloaded,
      },
      isNonJsonHtml: true,
    };
  }
}

async function requestPageAnalysisFromBackend(
  payload: PageAnalysisRequestPayload,
  overrideProvider?: AiProvider
): Promise<Record<string, unknown>> {
  const tr = getTranslations(loadSavedLanguage());
  const provider = overrideProvider ?? getAiProvider();

  if (provider === 'puter') {
    if (isPuterSignedIn()) {
      return await requestPageAnalysisPuterFromBrowser(payload);
    }
    throw new Error(tr.errAiNoKey);
  }

  if (provider === 'openrouter') {
    const openRouterKey = getCustomOpenRouterApiKey();
    if (openRouterKey) {
      return await requestPageAnalysisOpenRouterFromBrowser(
        openRouterKey,
        payload
      );
    }
    throw new Error(tr.errAiNoKey);
  }

  if (provider === 'openai') {
    const openAiKey = getCustomOpenAiApiKey();
    if (openAiKey) {
      return await requestPageAnalysisOpenAIDirectFromBrowser(openAiKey, payload);
    }
    throw new Error(tr.errAiNoKey);
  }

  const customKey = getCustomGeminiApiKey();
  if (customKey) {
    return await requestPageAnalysisDirectFromBrowser(customKey, payload);
  }

  if (isStaticHostingEnvironment()) {
    throw new Error(tr.errAiNoKey);
  }

  // Local Express `/api/analyze-page` path (also respects Free Tier 13s spacing gate!)
  const ratePlan = getGeminiRatePlan();
  await acquireGeminiRateSlot(ratePlan);

  let lastError = tr.errAiOverloaded;

  for (let attempt = 1; attempt <= 2; attempt++) {
    let response: Response;
    try {
      response = await fetch('/api/analyze-page', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          ...payload,
          accuracyMode: getAiAccuracyMode(),
          ratePlan,
          includeTranslation: false,
          rollingContext: {
            previousSummary: '',
            characterGlossary: {},
            tone: '',
          },
        }),
      });
    } catch {
      lastError = tr.errServerUnavailable;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw new Error(lastError);
    }

    const {parsed: parsedJson, isNonJsonHtml} =
      await safeParseBackendJson(response);

    if (response.ok && !parsedJson.error) {
      return parsedJson;
    }

    if (isNonJsonHtml && (response.status === 404 || response.status === 200)) {
      backendUnavailableDetected = true;
      throw new Error(tr.errServerUnavailable);
    }

    const rawErr = String(parsedJson.error || '');
    if (
      rawErr.includes('{') ||
      rawErr.includes('<') ||
      rawErr.includes('Unexpected token') ||
      rawErr.includes('503') ||
      rawErr.includes('UNAVAILABLE') ||
      rawErr.includes('429')
    ) {
      lastError = tr.errAiOverloaded;
    } else {
      lastError = rawErr || tr.errAiNoPanels;
    }

    if (attempt < 2) {
      await new Promise(
        (r) =>
          setTimeout(r, ratePlan === 'free' ? FREE_TIER_MIN_INTERVAL_MS : 900)
      );
      lastGeminiRequestTimestamp = Date.now();
      continue;
    }
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

export function getLastPanelStoryBeat(
  analysis: PageAnalysis | undefined
): string | undefined {
  if (!analysis || !Array.isArray(analysis.panels) || analysis.panels.length === 0) {
    return undefined;
  }
  const byId = new Map(analysis.panels.map((p) => [p.id, p]));
  let lastPanel: ComicPanel | undefined;
  if (Array.isArray(analysis.reading_order) && analysis.reading_order.length > 0) {
    for (let i = analysis.reading_order.length - 1; i >= 0; i--) {
      const candidate = byId.get(analysis.reading_order[i]);
      if (candidate?.story_beat) {
        lastPanel = candidate;
        break;
      }
    }
  }
  if (!lastPanel) {
    for (let i = analysis.panels.length - 1; i >= 0; i--) {
      if (analysis.panels[i]?.story_beat) {
        lastPanel = analysis.panels[i];
        break;
      }
    }
  }
  return lastPanel?.story_beat?.trim() || undefined;
}

export function isUnverifiedSinglePanelPage(
  pageIndex: number,
  analysis: PageAnalysis | undefined,
  pageDims?: {width?: number; height?: number}
): boolean {
  if (!analysis) return false;
  const version = analysis.analysisVersion ?? 0;
  const panelCount = Array.isArray(analysis.panels) ? analysis.panels.length : 0;

  const isKnownSpread = Boolean(
    pageDims?.width && pageDims?.height && pageDims.width > pageDims.height * 1.05
  );

  if (version < CURRENT_ANALYSIS_VERSION && (isKnownSpread || panelCount >= 2)) {
    return true;
  }

  if (pageIndex <= 0) return false;
  if (panelCount > 1) return false;
  if (version >= CURRENT_ANALYSIS_VERSION && analysis.verifiedSplash === true) {
    return false;
  }
  if (version < CURRENT_ANALYSIS_VERSION) {
    return true;
  }
  return !analysis.verifiedSplash;
}

function normalizeRawDataToPageAnalysis(params: {
  data: Record<string, unknown>;
  readingDirection: ReadingDirection;
  usedForceSlice: boolean;
  luminanceGrid?: PageLuminanceGrid;
  analyzedByModelOverride?: string;
  fallbackWarningOverride?: string;
  dailyQuotaExhaustedOverride?: boolean;
}): PageAnalysis {
  const {
    data,
    readingDirection,
    usedForceSlice,
    luminanceGrid,
    analyzedByModelOverride,
    fallbackWarningOverride,
    dailyQuotaExhaustedOverride,
  } = params;
  const tr = getTranslations(loadSavedLanguage());

  const rawPanels = Array.isArray(data.panels) ? data.panels : [];
  const rawTextBoxes = Array.isArray(data.text_boxes) ? data.text_boxes : [];

  if (rawPanels.length === 0 && !data.is_splash) {
    throw new Error(tr.errAiNoPanels);
  }

  const isSplash =
    usedForceSlice || rawPanels.length >= 2 ? false : Boolean(data.is_splash);

  const validKinds = new Set<TextBoxKind>(['bubble', 'caption', 'title']);
  const textBoxes: TextBox[] = rawTextBoxes.map(
    (tb: Record<string, unknown>, idx: number) => ({
      id: String(tb.id || `t${idx + 1}`),
      box_2d: normalizeBox(tb.box_2d, [100, 100, 200, 360]),
      kind: validKinds.has(tb.kind as TextBoxKind)
        ? (tb.kind as TextBoxKind)
        : 'bubble',
    })
  );

  const mappedPanels: ComicPanel[] =
    rawPanels.length > 0 && !isSplash
      ? rawPanels.map((p: Record<string, unknown>, idx: number) => ({
          id: String(p.id || `p${idx + 1}`),
          box_2d: normalizeBox(p.box_2d, [0, 0, 1000, 1000]),
          text_ids: Array.isArray(p.text_ids)
            ? p.text_ids.map((id) => String(id))
            : [],
          story_beat: p.story_beat ? String(p.story_beat).trim() : undefined,
        }))
      : [
          {
            id: 'p1',
            box_2d: [0, 0, 1000, 1000],
            text_ids: textBoxes.map((t) => t.id),
            story_beat:
              rawPanels[0] &&
              typeof (rawPanels[0] as Record<string, unknown>).story_beat ===
                'string'
                ? String(
                    (rawPanels[0] as Record<string, unknown>).story_beat
                  ).trim()
                : undefined,
          },
        ];

  const panels: ComicPanel[] =
    !isSplash && mappedPanels.length >= 2 && luminanceGrid
      ? snapPanelBoxesToPixelGrid(mappedPanels, textBoxes, luminanceGrid)
      : mappedPanels;

  const validLayouts = new Set<LayoutType>([
    'single_standard',
    'spread_left_then_right',
    'spread_across_gutter',
    'complex_custom',
  ]);
  const layoutType: LayoutType | undefined = validLayouts.has(
    data.layout_type as LayoutType
  )
    ? (data.layout_type as LayoutType)
    : undefined;

  const panelIdSet = new Set(panels.map((p) => p.id));
  const rawOrder = Array.isArray(data.reading_order)
    ? data.reading_order.map((id) => String(id)).filter((id) => panelIdSet.has(id))
    : [];
  const readingOrder = Array.from(new Set(rawOrder));
  const orderRationale =
    typeof data.order_rationale === 'string' && data.order_rationale.trim()
      ? data.order_rationale.trim()
      : undefined;

  const analyzedByModel =
    analyzedByModelOverride ||
    (typeof data.analyzedByModel === 'string' && data.analyzedByModel.trim()
      ? data.analyzedByModel.trim()
      : undefined);
  const fallbackWarning =
    fallbackWarningOverride ||
    (typeof data.fallbackWarning === 'string' && data.fallbackWarning.trim()
      ? data.fallbackWarning.trim()
      : undefined);
  const dailyQuotaExhausted =
    dailyQuotaExhaustedOverride ?? Boolean(data.dailyQuotaExhausted);

  return {
    is_splash: isSplash,
    layout_type: layoutType,
    text_boxes: textBoxes,
    panels,
    reading_order: readingOrder.length > 0 ? readingOrder : undefined,
    order_rationale: orderRationale,
    analyzedDirection: readingDirection,
    analysisVersion: CURRENT_ANALYSIS_VERSION,
    analyzedByModel,
    fallbackWarning,
    ...(dailyQuotaExhausted ? {dailyQuotaExhausted: true} : {}),
    verifiedSplash: panels.length === 1,
    analyzedAt: Date.now(),
  };
}

export async function analyzeComicPageWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  pageIndex: number;
  readingDirection: ReadingDirection;
  forceSlice?: boolean;
  previousPageContext?: string;
  rollingContext: RollingStoryContext;
  overrideProvider?: AiProvider;
}): Promise<{
  analysis: PageAnalysis;
  updatedContext: RollingStoryContext;
}> {
  const effectiveProvider = params.overrideProvider ?? getAiProvider();
  if (effectiveProvider === 'local') {
    const analysis = await detectPanelsLocally(
      params.imageBase64,
      params.readingDirection
    );
    return {
      analysis,
      updatedContext: params.rollingContext,
    };
  }

  const tr = getTranslations(loadSavedLanguage());
  const {
    base64DataUrl,
    mimeType: compressedMime,
    isSpread,
    luminanceGrid,
  } = await downscaleImageForAI(params.imageBase64);

  let usedForceSlice = Boolean(params.forceSlice);

  let data = await requestPageAnalysisFromBackend(
    {
      imageBase64: base64DataUrl,
      mimeType: compressedMime,
      pageIndex: params.pageIndex,
      readingDirection: params.readingDirection,
      forceSlice: usedForceSlice,
      isSpread,
      previousPageContext: params.previousPageContext,
    },
    params.overrideProvider
  );

  const rawPanels = Array.isArray(data.panels) ? data.panels : [];
  const rawTextBoxes = Array.isArray(data.text_boxes) ? data.text_boxes : [];

  // Smart Splash Validation + Auto-Retry (runs through rate-slot gate automatically!)
  const isDoubtfulSinglePanel =
    params.pageIndex > 0 &&
    !usedForceSlice &&
    rawPanels.length <= 1 &&
    (rawTextBoxes.length >= 4 || !data.is_splash || rawPanels.length === 0);

  if (isDoubtfulSinglePanel) {
    try {
      const retryData = await requestPageAnalysisFromBackend(
        {
          imageBase64: base64DataUrl,
          mimeType: compressedMime,
          pageIndex: params.pageIndex,
          readingDirection: params.readingDirection,
          forceSlice: true,
          isSpread,
          previousPageContext: params.previousPageContext,
        },
        params.overrideProvider
      );
      const retryPanels = Array.isArray(retryData.panels)
        ? retryData.panels
        : [];
      if (retryPanels.length > rawPanels.length || retryPanels.length >= 1) {
        data = retryData;
        usedForceSlice = true;
      }
    } catch {
      if (rawPanels.length === 0 && !data.is_splash) {
        throw new Error(tr.errAiOverloaded);
      }
    }
  }

  const analysis = normalizeRawDataToPageAnalysis({
    data,
    readingDirection: params.readingDirection,
    usedForceSlice,
    luminanceGrid,
  });

  return {
    analysis,
    updatedContext: params.rollingContext,
  };
}

/**
 * Multi-Page Batch Analyzer (up to 4 pages in a single `generateContent` request):
 * - Multiplies Google Free Tier daily quota (20 RPD) by 4x (80-160 smart-model pages/day!)
 *   and respects 5 RPM cleanly via the global 13s request spacing gate.
 * - Falls back to single-page analysis when `pages.length === 1` or on non-Gemini providers,
 *   and splits into smaller halves if a 4-page batch ever hits a JSON truncation/parse error.
 */
export async function analyzePageBatch(params: {
  pages: BatchPageInput[];
  readingDirection: ReadingDirection;
  previousPageContext?: string;
  rollingContext: RollingStoryContext;
}): Promise<{
  analyses: Map<number, PageAnalysis>;
  updatedContext: RollingStoryContext;
}> {
  const {pages, readingDirection, previousPageContext, rollingContext} = params;
  const analyses = new Map<number, PageAnalysis>();

  if (pages.length === 0) {
    return {analyses, updatedContext: rollingContext};
  }

  const batchSlice = pages.slice(0, MAX_GEMINI_BATCH_SIZE);
  const provider = getAiProvider();
  const customGeminiKey = getCustomGeminiApiKey();

  // Single-page path (or non-Gemini / Paid Tier / local backend fallback)
  if (
    batchSlice.length === 1 ||
    provider !== 'gemini' ||
    getGeminiRatePlan() !== 'free' ||
    (!customGeminiKey && !isStaticHostingEnvironment())
  ) {
    let prevBeat = previousPageContext;
    for (const item of batchSlice) {
      const singleRes = await analyzeComicPageWithGemini({
        imageBase64: item.imageBase64,
        mimeType: item.mimeType,
        pageIndex: item.pageIndex,
        readingDirection,
        forceSlice: item.forceSlice,
        previousPageContext: prevBeat,
        rollingContext,
      });
      analyses.set(item.pageIndex, singleRes.analysis);
      prevBeat = getLastPanelStoryBeat(singleRes.analysis) || prevBeat;
    }
    return {analyses, updatedContext: rollingContext};
  }

  if (!customGeminiKey && isStaticHostingEnvironment()) {
    throw new Error(getTranslations(loadSavedLanguage()).errAiNoKey);
  }

  // Downscale & sample luminance grids for all 2..4 pages in parallel
  const preparedPages: PreparedBatchPage[] = await Promise.all(
    batchSlice.map(async (item) => {
      const downscaled = await downscaleImageForAI(item.imageBase64);
      const cleanBase64 = downscaled.base64DataUrl.includes('base64,')
        ? downscaled.base64DataUrl.split('base64,')[1]
        : downscaled.base64DataUrl;
      return {
        pageIndex: item.pageIndex,
        cleanBase64,
        mimeType: downscaled.mimeType || 'image/jpeg',
        isSpread: downscaled.isSpread,
        forceSlice: Boolean(item.forceSlice),
        luminanceGrid: downscaled.luminanceGrid,
      };
    })
  );

  let batchResponse: {
    rawPages: Array<Record<string, unknown>>;
    analyzedByModel: string;
    fallbackWarning?: string;
    dailyQuotaExhausted: boolean;
  };

  try {
    batchResponse = await requestPageBatchDirectFromBrowser({
      apiKey: customGeminiKey,
      pages: preparedPages,
      readingDirection,
      previousPageContext,
    });
  } catch (err: unknown) {
    // If JSON parsing/truncation failed on a 3-4 page batch (NOT an invalid key or quota error),
    // cleanly split in half and retry smaller batches!
    const msg = err instanceof Error ? err.message : String(err);
    const isSplitRetryable =
      batchSlice.length >= 2 &&
      (msg.includes('JSON') ||
        msg.includes('SyntaxError') ||
        msg.includes('Unexpected') ||
        msg.includes('EMPTY_BATCH_PAGES'));

    if (!isSplitRetryable) {
      throw err;
    }

    const mid = Math.ceil(batchSlice.length / 2);
    const leftRes = await analyzePageBatch({
      pages: batchSlice.slice(0, mid),
      readingDirection,
      previousPageContext,
      rollingContext,
    });
    for (const [k, v] of leftRes.analyses.entries()) {
      analyses.set(k, v);
    }
    const lastLeftAnalysis = analyses.get(batchSlice[mid - 1].pageIndex);
    const rightRes = await analyzePageBatch({
      pages: batchSlice.slice(mid),
      readingDirection,
      previousPageContext:
        getLastPanelStoryBeat(lastLeftAnalysis) || previousPageContext,
      rollingContext,
    });
    for (const [k, v] of rightRes.analyses.entries()) {
      analyses.set(k, v);
    }
    return {analyses, updatedContext: rollingContext};
  }

  const {rawPages, analyzedByModel, fallbackWarning, dailyQuotaExhausted} =
    batchResponse;

  // Match returned items to preparedPages by exact pageIndex (with 1-based offset & positional fallback)
  const expectedIndexSet = new Set(preparedPages.map((p) => p.pageIndex));
  const byExactIndex = new Map<number, Record<string, unknown>>();

  for (const rawItem of rawPages) {
    const idx = Number(rawItem.pageIndex);
    if (Number.isInteger(idx) && expectedIndexSet.has(idx) && !byExactIndex.has(idx)) {
      byExactIndex.set(idx, rawItem);
    }
  }

  // Check if model returned 1-based page numbers (e.g. [1,2,3,4] instead of [0,1,2,3])
  if (
    byExactIndex.size < preparedPages.length &&
    rawPages.length === preparedPages.length
  ) {
    const allMatchPlusOne = preparedPages.every(
      (p, i) => Number(rawPages[i]?.pageIndex) === p.pageIndex + 1
    );
    if (allMatchPlusOne) {
      byExactIndex.clear();
      preparedPages.forEach((p, i) => {
        byExactIndex.set(p.pageIndex, rawPages[i]);
      });
    } else if (byExactIndex.size === 0) {
      preparedPages.forEach((p, i) => {
        byExactIndex.set(p.pageIndex, rawPages[i]);
      });
    }
  }

  const doubtfulFollowUps: BatchPageInput[] = [];

  for (let i = 0; i < preparedPages.length; i++) {
    const prep = preparedPages[i];
    const rawItem = byExactIndex.get(prep.pageIndex);
    const origInput = batchSlice[i];

    if (!rawItem) {
      doubtfulFollowUps.push(origInput);
      continue;
    }

    const rPanels = Array.isArray(rawItem.panels) ? rawItem.panels : [];
    const rText = Array.isArray(rawItem.text_boxes) ? rawItem.text_boxes : [];
    const isDoubtful =
      prep.pageIndex > 0 &&
      !prep.forceSlice &&
      rPanels.length <= 1 &&
      (rText.length >= 4 || !rawItem.is_splash || rPanels.length === 0);

    if (isDoubtful) {
      doubtfulFollowUps.push({...origInput, forceSlice: true});
      continue;
    }

    try {
      const normalized = normalizeRawDataToPageAnalysis({
        data: rawItem,
        readingDirection,
        usedForceSlice: prep.forceSlice,
        luminanceGrid: prep.luminanceGrid,
        analyzedByModelOverride: analyzedByModel,
        fallbackWarningOverride: fallbackWarning,
        dailyQuotaExhaustedOverride: dailyQuotaExhausted,
      });
      analyses.set(prep.pageIndex, normalized);
    } catch {
      doubtfulFollowUps.push({...origInput, forceSlice: prep.pageIndex > 0});
    }
  }

  // Verify any doubtful 1/1 interior page individually (paced through the 13s Free-Tier gate)
  for (const followUp of doubtfulFollowUps) {
    try {
      const singleRes = await analyzeComicPageWithGemini({
        imageBase64: followUp.imageBase64,
        mimeType: followUp.mimeType,
        pageIndex: followUp.pageIndex,
        readingDirection,
        forceSlice: followUp.forceSlice,
        previousPageContext,
        rollingContext,
      });
      analyses.set(followUp.pageIndex, singleRes.analysis);
    } catch (err: unknown) {
      if (analyses.size === 0) {
        throw err;
      }
    }
  }

  return {analyses, updatedContext: rollingContext};
}
