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
import {isPuterSignedIn} from './puterAuth';
import {getCustomOpenRouterApiKey} from './openRouterAuth';

export const CURRENT_ANALYSIS_VERSION = 8;
export const CUSTOM_GEMINI_KEY_STORAGE_KEY = 'comix_ai_custom_gemini_key_v1';
export const AI_PROVIDER_STORAGE_KEY = 'comix_ai_provider_v1';
export const CUSTOM_OPENAI_KEY_STORAGE_KEY = 'comix_openai_api_key';

export type AiProvider = 'puter' | 'openrouter' | 'gemini' | 'openai';

let backendUnavailableDetected = false;

/**
 * Detects whether the app is running on a static host (e.g. GitHub Pages, Netlify, Vercel,
 * Cloudflare Pages, or built with GITHUB_PAGES=true) where no Node.js `/api/*` server exists.
 */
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

export function hasAnyConfiguredAiKey(): boolean {
  return Boolean(
    isPuterSignedIn() ||
      getCustomOpenRouterApiKey() ||
      getCustomGeminiApiKey() ||
      getCustomOpenAiApiKey()
  );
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

/**
 * Downscales high-res comic pages on an offscreen <canvas> before sending to Gemini Vision:
 * - Double-page spreads (naturalWidth > naturalHeight * 1.05): max 1600px JPEG (quality 0.78)
 *   so Gemini sees every speech bubble on dense 12-panel spreads with crystal clarity!
 * - Single pages: max 1280px JPEG (quality 0.74).
 * The original high-resolution image remains completely untouched for display & cropping!
 */
export async function downscaleImageForAI(
  dataUrl: string
): Promise<{
  base64DataUrl: string;
  mimeType: string;
  naturalWidth: number;
  naturalHeight: number;
  isSpread: boolean;
}> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width || 900;
        const natH = img.naturalHeight || img.height || 1350;
        const isSpread = natW > natH * 1.05;
        const maxDimension = isSpread ? 1600 : 1280;
        const quality = isSpread ? 0.78 : 0.74;

        let targetW = natW;
        let targetH = natH;

        const longest = Math.max(targetW, targetH);
        if (longest > maxDimension) {
          const ratio = maxDimension / longest;
          targetW = Math.max(1, Math.round(targetW * ratio));
          targetH = Math.max(1, Math.round(targetH * ratio));
        }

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

interface PageAnalysisRequestPayload {
  imageBase64: string;
  mimeType: string;
  pageIndex: number;
  readingDirection: ReadingDirection;
  forceSlice: boolean;
  isSpread: boolean;
  previousPageContext?: string;
}

const DIRECT_FALLBACK_MODELS: Array<{
  model: string;
  thinkingLevel?: 'LOW' | 'MINIMAL';
  thinkingBudget?: number;
}> = [
  {model: 'gemini-3.5-flash', thinkingBudget: 0},
  {model: 'gemini-3.8-flash', thinkingBudget: 0},
  {model: 'gemini-4-hydrogen', thinkingLevel: 'LOW'},
  {model: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL'},
  {model: 'gemini-3.1-flash-lite', thinkingBudget: 0},
];

function buildPromptAndSchema(payload: PageAnalysisRequestPayload) {
  const {
    pageIndex,
    readingDirection,
    forceSlice,
    isSpread,
    previousPageContext,
  } = payload;

  const dirInstruction =
    readingDirection === 'rtl'
      ? 'Right-to-Left, Top-to-Bottom (Manga reading order)'
      : 'Left-to-Right, Top-to-Bottom (Western comic reading order)';

  const prevContextDirective = previousPageContext
    ? `\nPREVIOUS PAGE ENDING (Page #${pageIndex}): "${previousPageContext}". Use this narrative entry context to determine which panel begins Page #${pageIndex + 1}.`
    : '';

  const spreadDirective = isSpread
    ? `\nDOUBLE-PAGE SPREAD DETECTED: Examine the actual story, dialogue bridges, and gutters to decide whether this is:
   - "spread_left_then_right": two distinct pages (read ALL panels on the ${readingDirection === 'rtl' ? 'RIGHT' : 'LEFT'} page completely top-to-bottom BEFORE reading ANY panel on the ${readingDirection === 'rtl' ? 'LEFT' : 'RIGHT'} page),
   - "spread_across_gutter": widescreen rows flowing continuously ${readingDirection === 'rtl' ? 'right-to-left' : 'left-to-right'} across the center spine, OR
   - "complex_custom": hybrid/diagonal/inset narrative flow.`
    : '';

  const forceSliceDirective = forceSlice
    ? `\nCRITICAL OVERRIDE (FORCE SLICE): This page clearly has multiple panels with dialogue — find EVERY individual panel box, do NOT return 1 full-page box and do NOT set is_splash to true! Carefully locate and return EVERY individual panel on this page, even if clouds, smoke, borders, or background elements overlap gutters.`
    : '';

  const promptText = `You are an expert comic book editor and layout analyzer. Analyze Page #${pageIndex + 1}.
BASE READING DIRECTION: ${dirInstruction}.${prevContextDirective}${spreadDirective}
Return ONLY strict JSON with 0-1000 normalized bounding boxes [ymin, xmin, ymax, xmax].

STEP-BY-STEP EDITORIAL RULES:
1. READ ALL SPEECH BUBBLES AND CAPTIONS ON THE ENTIRE PAGE FIRST before choosing reading_order!
2. is_splash: Set is_splash to true ONLY for a cover, credits/text page, or a true single-illustration page with NO multiple separate panel boxes. Even if clouds, smoke, water, or explosions bleed across gutters, if there are 2 or more separate story panels, set is_splash to false and return EVERY panel!
3. CRITICAL — VISUAL & SILENT PANELS ARE FIRST-CLASS: Comics tell stories through pictures just as much as words! NEVER skip or omit a bordered panel, a tall vertical column, a dramatic silent reaction, a teaser reveal (e.g., a giant robot fist), or an SFX-only action panel (e.g., ZRRRRAKKZZZ) just because it has ZERO speech bubbles! Visually sweep all 4 edges (far left, far right, top, bottom, and corners) to confirm every visual panel on the page is included in panels and in reading_order!
4. layout_type: Classify the page as one of: "single_standard", "spread_left_then_right", "spread_across_gutter", or "complex_custom".
5. text_boxes: Detect EVERY speech bubble, thought bubble, narration caption box, floating gutter caption, and major title on the ENTIRE page.
   - Each item: { id: "t1", box_2d: [ymin, xmin, ymax, xmax], kind: "bubble" | "caption" | "title" }.
   - Make box_2d tightly enclose the full bubble/caption border AND all text inside it.
6. panels: Detect EVERY drawn panel on the page (pay special attention to rows with 3 narrow side-by-side panels, tall vertical columns, silent/SFX-only panels, and inset panels).
   - Each item: { id: "p1", box_2d: [ymin, xmin, ymax, xmax], text_ids: ["t1", "t2"], story_beat: "6-12 word summary of dialogue/action" }.
   - STRICT BORDER INTEGRITY RULE: NEVER arbitrarily split a single continuous panel (such as a tall vertical column enclosed by ONE unbroken outer border with NO interior horizontal divider/gutter) into two separate overlapping panels! Return it as ONE complete panel — the reader's Smart Text Focus will automatically zoom into its top and bottom dialogue cleanly after showing the whole column first. Also ensure every panel's box_2d captures the complete character/artwork inside its actual border without cutting off shoulders/limbs at the bottom edge.
   - BORDER-STRADDLING BUBBLES: Ensure EVERY panel's box_2d strictly includes all speech bubbles belonging to that panel without slicing left/right edges. If a speech bubble physically straddles a panel border (overlapping two adjacent panels), include that bubble's ID in text_ids for ANY panel whose border cuts through it so no word is ever left half-cut!
   - LARGE / FULL-HEIGHT PANELS: On large/full-height panels (like a full-page group shot or tall vertical splash with dialogue), detect EVERY speech bubble/caption inside it in text_boxes and link them in text_ids — and do NOT link bubbles belonging to smaller inset panels to the background panel behind them.
   - CRITICAL — FULL SCENIC / ESTABLISHING PANELS (NEVER DRAW A "BUBBLES-ONLY" BOX!): In modern comics, a large establishing/background panel (showing a landscape, ruined city, stones/rubble, battlefield, room, or wide scene) frequently has 1 or 2 smaller framed inset panels sitting on top of its corners or edges. You MUST give the background/establishing panel its FULL TRUE OUTER BORDER enclosing the ENTIRE artwork (buildings, ground, stones, rubble, characters, AND its floating speech bubbles) — NEVER draw a small rectangle tightly hugging ONLY floating speech bubbles in the sky while cutting off the scenery underneath! Overlapping boxes are 100% expected and encouraged whenever inset panels sit inside a larger establishing panel. Our reader will automatically show the full establishing scene first and then zoom into its speech bubbles.
   - story_beat: Write a concise 6–12 word summary of the panel's dialogue/action, explicitly noting sentence bridges (e.g. ends with "--", starts with "--", Q&A, or cause -> effect).
   - Only if is_splash is strictly true, return one panel p1 with box_2d [0, 0, 1000, 1000].
7. UNIVERSAL COMIC LAYOUT GRAMMAR & reading_order:
   - NESTED SUB-COLUMN STACK RULE: When a horizontal tier/row contains a vertical stack of 2+ smaller panels on the ${readingDirection === 'rtl' ? 'right' : 'left'} beside a taller panel on the ${readingDirection === 'rtl' ? 'left' : 'right'} (where the stack's combined height roughly matches the tall panel), you MUST read the ENTIRE vertical stack top-to-bottom FIRST (Top -> Bottom) BEFORE moving to the tall panel on the other side! Conversely, if a tall panel is on the ${readingDirection === 'rtl' ? 'right' : 'left'} beside stacked panels on the ${readingDirection === 'rtl' ? 'left' : 'right'}, read the tall panel first, then the stacked panels top-to-bottom.
   - NARRATIVE & VISUAL CONTINUITY PROOF: Always verify reading_order by checking: (a) broken/continued dialogue ("--" at end of bubble -> "--" or continuation in next panel, same character mid-sentence or mid-scream), (b) question -> answer & speaker reactions, (c) visual cause -> effect (attack -> hit -> reaction; talking about a giant robot -> silent panel revealing the robot's fist), and (d) double-page spread type (split ${readingDirection === 'rtl' ? 'Right Page -> Left Page' : 'Left Page -> Right Page'} vs widescreen across-gutter rows).
   - reading_order: Return the exact ordered array of ALL panel IDs (including silent/visual-only/SFX-only panels) determined by READING the actual story and applying the layout grammar above.
   - order_rationale: 1 short sentence explaining why this reading sequence makes story sense.${forceSliceDirective}`;

  const responseSchema = {
    type: 'OBJECT',
    properties: {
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
    },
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

/**
 * Optional Direct-from-Browser Gemini REST API call for 100% Free Static Hosting
 * (Netlify / Vercel / GitHub Pages) when the user sets their own Gemini API Key in Settings -> «Ещё».
 * Uses the exact same prompt, JSON schema, and model fallback chain as server.ts!
 */
async function requestPageAnalysisDirectFromBrowser(
  apiKey: string,
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const cleanBase64 = payload.imageBase64.includes('base64,')
    ? payload.imageBase64.split('base64,')[1]
    : payload.imageBase64;
  const {promptText, responseSchema} = buildPromptAndSchema(payload);

  const callDirectModelOnce = async (
    spec: (typeof DIRECT_FALLBACK_MODELS)[number],
    includeThinking: boolean
  ): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);

    try {
      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema,
      };
      if (includeThinking) {
        // Enable light reasoning on ALL pages (single pages and double-page spreads)
        // so Gemini genuinely reads the story, sub-columns, and silent panels before ordering.
        // Gracefully omitted on retry if a fallback model doesn't support thinkingConfig.
        generationConfig.thinkingConfig = {
          thinkingLevel: 'LOW',
        };
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        spec.model
      )}:generateContent`;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inlineData: {
                    mimeType: payload.mimeType || 'image/jpeg',
                    data: cleanBase64,
                  },
                },
                {text: promptText},
              ],
            },
          ],
          generationConfig,
        }),
        signal: controller.signal,
      });

      const bodyText = await res.text();
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error('INVALID_API_KEY');
        }
        if (res.status === 400 && bodyText.includes('API_KEY_INVALID')) {
          throw new Error('INVALID_API_KEY');
        }
        if (
          includeThinking &&
          res.status === 400 &&
          bodyText.toLowerCase().includes('thinking')
        ) {
          return await callDirectModelOnce(spec, false);
        }
        throw new Error(`HTTP_${res.status}`);
      }

      const json = JSON.parse(bodyText) as {
        candidates?: Array<{
          content?: {parts?: Array<{text?: string}>};
        }>;
      };
      const text =
        json.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || '')
          .join('')
          .trim() || '';
      if (!text) {
        throw new Error('EMPTY_RESPONSE');
      }
      return text;
    } finally {
      window.clearTimeout(timer);
    }
  };

  let responseText = '';
  let invalidKeyError = false;

  for (let i = 0; i < DIRECT_FALLBACK_MODELS.length; i++) {
    const spec = DIRECT_FALLBACK_MODELS[i];
    try {
      responseText = await callDirectModelOnce(spec, true);
      if (responseText) break;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'INVALID_API_KEY') {
        invalidKeyError = true;
        break;
      }
      if (i < DIRECT_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (invalidKeyError) {
    throw new Error(getTranslations(loadSavedLanguage()).errAiInvalidKey);
  }

  if (!responseText) {
    throw new Error(getTranslations(loadSavedLanguage()).errAiOverloaded);
  }

  let rawText = responseText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    rawText = rawText.slice(firstBrace, lastBrace + 1);
  }

  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const parsedPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
  const safeIsSplash =
    payload.forceSlice || parsedPanels.length >= 2
      ? false
      : Boolean(parsed.is_splash);

  return {
    ...parsed,
    is_splash: safeIsSplash,
  };
}

const OPENAI_FALLBACK_MODELS = ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o'] as const;
const PUTER_FALLBACK_MODELS = [
  'google/gemini-2.5-flash',
  'gpt-4o-mini',
  'gpt-4.1-mini',
] as const;
const OPENROUTER_FALLBACK_MODELS = [
  'google/gemini-2.5-flash',
  'openai/gpt-4.1-mini',
  'openai/gpt-4o-mini',
] as const;

function parseModelJsonPayload(
  responseText: string,
  forceSlice: boolean
): Record<string, unknown> {
  let rawText = responseText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    rawText = rawText.slice(firstBrace, lastBrace + 1);
  }
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const parsedPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
  const safeIsSplash =
    forceSlice || parsedPanels.length >= 2 ? false : Boolean(parsed.is_splash);
  return {
    ...parsed,
    is_splash: safeIsSplash,
  };
}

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
 * Direct-from-Browser Puter.js AI Vision call (100% Free User-Pays, ZERO API keys needed!)
 */
async function requestPageAnalysisPuterFromBrowser(
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const tr = getTranslations(loadSavedLanguage());
  const chatFn = window.puter?.ai?.chat;
  if (!chatFn) {
    throw new Error(tr.errAiNoKey);
  }

  const imageDataUrl = payload.imageBase64.startsWith('data:')
    ? payload.imageBase64
    : `data:${payload.mimeType || 'image/jpeg'};base64,${payload.imageBase64}`;
  const {promptText} = buildPromptAndSchema(payload);

  let responseText = '';
  for (let i = 0; i < PUTER_FALLBACK_MODELS.length; i++) {
    const model = PUTER_FALLBACK_MODELS[i];
    try {
      const res = await chatFn(
        [
          {
            role: 'user',
            content: [
              {type: 'text', text: promptText},
              {type: 'image_url', image_url: {url: imageDataUrl}},
            ],
          },
        ],
        {model, temperature: 0.1, max_tokens: 4096}
      );
      const text = extractPuterResponseText(res);
      if (text) {
        responseText = text;
        break;
      }
    } catch {
      if (i < PUTER_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (!responseText) {
    throw new Error(tr.errAiOverloaded);
  }

  return parseModelJsonPayload(responseText, payload.forceSlice);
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

  const callOpenRouterOnce = async (model: string): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 25000);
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
                  image_url: {url: imageDataUrl, detail: 'high'},
                },
                {type: 'text', text: promptText},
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
        throw new Error(`HTTP_${res.status}`);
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

  let responseText = '';
  let invalidKeyError = false;
  let quotaError = false;

  for (let i = 0; i < OPENROUTER_FALLBACK_MODELS.length; i++) {
    const model = OPENROUTER_FALLBACK_MODELS[i];
    try {
      responseText = await callOpenRouterOnce(model);
      if (responseText) break;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'INVALID_API_KEY') {
        invalidKeyError = true;
        break;
      }
      if (msg === 'OPENROUTER_QUOTA') {
        quotaError = true;
        break;
      }
      if (i < OPENROUTER_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (invalidKeyError) throw new Error(tr.errAiInvalidKey);
  if (quotaError) throw new Error(tr.errOpenAiQuota);
  if (!responseText) throw new Error(tr.errAiOverloaded);

  return parseModelJsonPayload(responseText, payload.forceSlice);
}

/**
 * Direct-from-Browser OpenAI Vision REST API call (ChatGPT / OpenAI provider)
 * for 100% static hosting without a Node.js backend.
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

  const callOpenAiModelOnce = async (model: string): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 25000);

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
                  text: promptText,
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
        throw new Error(`HTTP_${res.status}`);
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

  let responseText = '';
  let invalidKeyError = false;
  let quotaExceededError = false;

  for (let i = 0; i < OPENAI_FALLBACK_MODELS.length; i++) {
    const model = OPENAI_FALLBACK_MODELS[i];
    try {
      responseText = await callOpenAiModelOnce(model);
      if (responseText) break;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'INVALID_API_KEY') {
        invalidKeyError = true;
        break;
      }
      if (msg === 'OPENAI_QUOTA_EXCEEDED') {
        quotaExceededError = true;
        break;
      }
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
  if (!responseText) {
    throw new Error(tr.errAiOverloaded);
  }

  let rawText = responseText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    rawText = rawText.slice(firstBrace, lastBrace + 1);
  }

  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const parsedPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
  const safeIsSplash =
    payload.forceSlice || parsedPanels.length >= 2
      ? false
      : Boolean(parsed.is_splash);

  return {
    ...parsed,
    is_splash: safeIsSplash,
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
    // Attempt JSON.parse only if it actually looks like a JSON object
    if (trimmed.startsWith('{')) {
      try {
        return {
          parsed: JSON.parse(trimmed) as Record<string, unknown>,
          isNonJsonHtml: false,
        };
      } catch {
        // Fall through to clean Russian error below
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
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  const tr = getTranslations(loadSavedLanguage());
  const provider = getAiProvider();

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

  // If user configured a custom Gemini API key (saved in localStorage), call Gemini directly from browser!
  const customKey = getCustomGeminiApiKey();
  if (customKey) {
    return await requestPageAnalysisDirectFromBrowser(customKey, payload);
  }

  // On static hosting (e.g. GitHub Pages), never call /api/analyze-page to avoid 404s.
  if (isStaticHostingEnvironment()) {
    throw new Error(tr.errAiNoKey);
  }

  let lastError = tr.errAiOverloaded;

  for (let attempt = 1; attempt <= 2; attempt++) {
    let response: Response;
    try {
      response = await fetch('/api/analyze-page', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          ...payload,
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

    // If static host returned HTML (e.g. SPA fallback index.html on 200/404), stop retrying immediately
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
      await new Promise((r) => setTimeout(r, 900));
      continue;
    }
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

/**
 * Extracts a concise summary of the last panel on a page to pass as `previousPageContext`
 * into the next page's story-aware AI analysis.
 */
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

/**
 * Checks if an existing cached page analysis needs automatic background healing/upgrade:
 * - Any cached multi-panel page or double-page spread from < CURRENT_ANALYSIS_VERSION (v5)
 *   so cached pages cleanly re-analyze with story-aware AI reading_order + never-slice-a-bubble guard.
 * - Any unverified legacy 1/1 panel on page > 1 (pageIndex >= 1).
 */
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

  // Upgrade cached spreads and multi-panel pages from v<5 to v5 (story-aware AI reading_order)
  if (version < CURRENT_ANALYSIS_VERSION && (isKnownSpread || panelCount >= 2)) {
    return true;
  }

  if (pageIndex <= 0) return false; // Cover page 1 is allowed to be 1/1
  if (panelCount > 1) return false;
  if (version >= CURRENT_ANALYSIS_VERSION || analysis.verifiedSplash === true) {
    return false;
  }
  return true;
}

export async function analyzeComicPageWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  pageIndex: number;
  readingDirection: ReadingDirection;
  forceSlice?: boolean;
  previousPageContext?: string;
  rollingContext: RollingStoryContext;
}): Promise<{
  analysis: PageAnalysis;
  updatedContext: RollingStoryContext;
}> {
  const tr = getTranslations(loadSavedLanguage());
  const {base64DataUrl, mimeType: compressedMime, isSpread} =
    await downscaleImageForAI(params.imageBase64);

  let usedForceSlice = Boolean(params.forceSlice);

  let data = await requestPageAnalysisFromBackend({
    imageBase64: base64DataUrl,
    mimeType: compressedMime,
    pageIndex: params.pageIndex,
    readingDirection: params.readingDirection,
    forceSlice: usedForceSlice,
    isSpread,
    previousPageContext: params.previousPageContext,
  });

  let rawPanels = Array.isArray(data.panels) ? data.panels : [];
  let rawTextBoxes = Array.isArray(data.text_boxes) ? data.text_boxes : [];

  // Smart Splash Validation + Auto-Retry
  const isDoubtfulSinglePanel =
    params.pageIndex > 0 &&
    !usedForceSlice &&
    rawPanels.length <= 1 &&
    (rawTextBoxes.length >= 4 || !data.is_splash || rawPanels.length === 0);

  if (isDoubtfulSinglePanel) {
    try {
      await new Promise((r) => setTimeout(r, 350));
      const retryData = await requestPageAnalysisFromBackend({
        imageBase64: base64DataUrl,
        mimeType: compressedMime,
        pageIndex: params.pageIndex,
        readingDirection: params.readingDirection,
        forceSlice: true,
        isSpread,
        previousPageContext: params.previousPageContext,
      });
      const retryPanels = Array.isArray(retryData.panels)
        ? retryData.panels
        : [];
      if (retryPanels.length > rawPanels.length || retryPanels.length >= 1) {
        data = retryData;
        rawPanels = retryPanels;
        rawTextBoxes = Array.isArray(retryData.text_boxes)
          ? retryData.text_boxes
          : rawTextBoxes;
        usedForceSlice = true;
      }
    } catch {
      if (rawPanels.length === 0 && !data.is_splash) {
        throw new Error(tr.errAiOverloaded);
      }
    }
  }

  // NEVER save a fallback 1/1 panel if Gemini returned zero panels on a non-splash page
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

  const panels: ComicPanel[] =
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
  // Deduplicate reading_order while preserving Gemini's exact story sequence
  const readingOrder = Array.from(new Set(rawOrder));
  const orderRationale =
    typeof data.order_rationale === 'string' && data.order_rationale.trim()
      ? data.order_rationale.trim()
      : undefined;

  const analysis: PageAnalysis = {
    is_splash: isSplash,
    layout_type: layoutType,
    text_boxes: textBoxes,
    panels,
    reading_order: readingOrder.length > 0 ? readingOrder : undefined,
    order_rationale: orderRationale,
    analyzedDirection: params.readingDirection,
    analysisVersion: CURRENT_ANALYSIS_VERSION,
    verifiedSplash: panels.length === 1,
    analyzedAt: Date.now(),
  };

  return {
    analysis,
    updatedContext: params.rollingContext,
  };
}
