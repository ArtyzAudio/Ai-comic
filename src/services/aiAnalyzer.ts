import type {
  Box2D,
  ComicPanel,
  PageAnalysis,
  ReadingDirection,
  RollingStoryContext,
  TextBox,
  TextBoxKind,
} from '../types/comic';

export const CURRENT_ANALYSIS_VERSION = 3;
export const CUSTOM_GEMINI_KEY_STORAGE_KEY = 'comix_ai_custom_gemini_key_v1';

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
 * Downscales high-res comic pages on an offscreen <canvas> to max 896px JPEG (quality 0.68)
 * before sending to Gemini Vision so geometry extraction finishes in ~1.5–2.5 seconds.
 * The original high-resolution image remains completely untouched for display & canvas cropping!
 */
export async function downscaleImageForAI(
  dataUrl: string,
  maxDimension = 896,
  quality = 0.68
): Promise<{base64DataUrl: string; mimeType: string}> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let targetW = img.naturalWidth || img.width || 900;
        let targetH = img.naturalHeight || img.height || 1350;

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
          resolve({base64DataUrl: dataUrl, mimeType: 'image/jpeg'});
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64DataUrl: compressedDataUrl,
          mimeType: 'image/jpeg',
        });
      } catch {
        resolve({base64DataUrl: dataUrl, mimeType: 'image/jpeg'});
      }
    };
    img.onerror = () => {
      resolve({base64DataUrl: dataUrl, mimeType: 'image/jpeg'});
    };
    img.src = dataUrl;
  });
}

interface PageAnalysisRequestPayload {
  imageBase64: string;
  mimeType: string;
  pageIndex: number;
  readingDirection: ReadingDirection;
  includeTranslation: boolean;
  forceSlice: boolean;
  rollingContext: RollingStoryContext;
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
    includeTranslation,
    forceSlice,
    rollingContext,
  } = payload;

  const dirInstruction =
    readingDirection === 'rtl'
      ? 'Right-to-Left, Top-to-Bottom (Manga reading order)'
      : 'Left-to-Right, Top-to-Bottom (Western comic reading order)';

  const forceSliceDirective = forceSlice
    ? `\nCRITICAL OVERRIDE (FORCE SLICE): This page clearly has multiple panels with dialogue — find EVERY individual panel box, do NOT return 1 full-page box and do NOT set is_splash to true! Carefully locate and return EVERY individual panel on this page in reading order (e.g. 2x2, 3x2, 6-panel grid, or horizontal/vertical strips), even if clouds, smoke, borders, or background elements overlap gutters.`
    : '';

  const geometryOnlyPrompt = `You are a high-precision comic book page layout & geometry analyzer. Analyze Page #${pageIndex + 1}.
READING ORDER: ${dirInstruction}.
Return ONLY strict JSON with 0-1000 normalized bounding boxes [ymin, xmin, ymax, xmax].

RULES:
1. is_splash: Set is_splash to true ONLY for a cover, credits/text page, or a true single-illustration page with NO multiple separate panel boxes. Even if clouds, smoke, water, or explosions bleed across gutters, if there are 2 or more separate story panels or separate framed scenes, you MUST set is_splash to false and return EVERY panel!
2. text_boxes: Detect EVERY speech bubble, thought bubble, narration caption box, floating gutter caption (even in black/white margin space between panels!), and major title on the ENTIRE page.
   - Each item: { id: "t1", box_2d: [ymin, xmin, ymax, xmax], kind: "bubble" | "caption" | "title" }.
   - Make box_2d tightly enclose the full bubble/caption border AND any text inside it so nothing gets cut off.
3. panels: Scan the comic page systematically row by row, ${readingDirection === 'rtl' ? 'right to left' : 'left to right'}.
   - Pay special attention to rows with 3 narrow side-by-side vertical panels — do NOT skip the rightmost or leftmost narrow panel! Every drawn panel and every speech bubble/narration box on the page MUST be accounted for.
   - Each item: { id: "p1", box_2d: [ymin, xmin, ymax, xmax], text_ids: ["t1", "t2"] }.
   - CRITICAL: In text_ids, link EVERY text_box belonging to that panel — including speech bubbles protruding past the panel border AND any floating narration/gutter caption positioned immediately above, below, or beside that panel!
   - Only if is_splash is strictly true (cover or single illustration with zero multi-panel layout), return one panel p1 with box_2d [0, 0, 1000, 1000].${forceSliceDirective}`;

  const glossaryEntries = rollingContext?.characterGlossary
    ? Object.entries(rollingContext.characterGlossary)
        .map(([en, ru]) => `${en} -> ${ru}`)
        .join(', ')
    : 'empty';

  const promptText = includeTranslation
    ? `${geometryOnlyPrompt}\n4. TRANSLATION BETA ENABLED: For each item in text_boxes, ALSO extract original_text and provide a concise, natural Russian comic translation in russian_text (normal sentence case for dialogue, uppercase only for titles/shouts; same or fewer words than English). Glossary: ${glossaryEntries}.`
    : geometryOnlyPrompt;

  const textBoxProperties: Record<string, unknown> = {
    id: {type: 'STRING'},
    box_2d: {type: 'ARRAY', items: {type: 'INTEGER'}},
    kind: {type: 'STRING'},
  };
  const textBoxRequired = ['id', 'box_2d', 'kind'];

  if (includeTranslation) {
    textBoxProperties.original_text = {type: 'STRING'};
    textBoxProperties.russian_text = {type: 'STRING'};
    textBoxProperties.speaker = {type: 'STRING'};
    textBoxRequired.push('original_text', 'russian_text');
  }

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      is_splash: {type: 'BOOLEAN'},
      text_boxes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: textBoxProperties,
          required: textBoxRequired,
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
          },
          required: ['id', 'box_2d', 'text_ids'],
        },
      },
    },
    required: ['is_splash', 'text_boxes', 'panels'],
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
        if (spec.thinkingLevel !== undefined) {
          generationConfig.thinkingConfig = {
            thinkingLevel: spec.thinkingLevel,
          };
        } else if (spec.thinkingBudget !== undefined) {
          generationConfig.thinkingConfig = {
            thinkingBudget: spec.thinkingBudget,
          };
        }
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
    throw new Error(
      'Неверный Gemini API Key. Проверьте ключ в «Настройки → Ещё».'
    );
  }

  if (!responseText) {
    throw new Error('Сервер ИИ временно перегружен. Нажмите «Повторить».');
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
    has_translation: Boolean(payload.includeTranslation),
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
    return {
      parsed: {
        error:
          response.status === 413
            ? 'Размер запроса превысил лимит сервера.'
            : response.status === 404
              ? 'Сервер /api не найден (статический хостинг). Введите свой бесплатный Gemini API Key в «Настройки → Ещё».'
              : 'Сервер ИИ временно перегружен. Нажмите «Повторить».',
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
        error: 'Сервер ИИ временно перегружен. Нажмите «Повторить».',
      },
      isNonJsonHtml: true,
    };
  }
}

async function requestPageAnalysisFromBackend(
  payload: PageAnalysisRequestPayload
): Promise<Record<string, unknown>> {
  // If user configured a custom Gemini API key (saved in localStorage), call Gemini directly from browser!
  const customKey = getCustomGeminiApiKey();
  if (customKey) {
    return await requestPageAnalysisDirectFromBrowser(customKey, payload);
  }

  // On static hosting (e.g. GitHub Pages), never call /api/analyze-page to avoid 404s.
  if (isStaticHostingEnvironment()) {
    throw new Error(
      'Не указан Gemini API ключ. Введите бесплатный ключ в «Настройки → Ещё».'
    );
  }

  let lastError = 'Сервер ИИ временно перегружен. Нажмите «Повторить».';

  for (let attempt = 1; attempt <= 2; attempt++) {
    let response: Response;
    try {
      response = await fetch('/api/analyze-page', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
    } catch {
      lastError =
        'Не удалось связаться с сервером /api. Для статического хостинга укажите свой Gemini API Key в «Настройки → Ещё».';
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
      throw new Error(
        'Сервер /api недоступен (статический хостинг). Добавьте свой бесплатный Gemini API Key в «Настройки → Ещё».'
      );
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
      lastError = 'Сервер ИИ временно перегружен. Нажмите «Повторить».';
    } else {
      lastError = rawErr || 'Не удалось проанализировать страницу.';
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
 * Checks if an existing cached page analysis on page > 1 (pageIndex >= 1) is an unverified
 * legacy 1/1 panel that needs automatic background healing.
 */
export function isUnverifiedSinglePanelPage(
  pageIndex: number,
  analysis: PageAnalysis | undefined
): boolean {
  if (!analysis) return false;
  if (pageIndex <= 0) return false; // Cover page 1 is allowed to be 1/1
  const panelCount = Array.isArray(analysis.panels) ? analysis.panels.length : 0;
  if (panelCount > 1) return false;
  if (
    (analysis.analysisVersion !== undefined &&
      analysis.analysisVersion >= CURRENT_ANALYSIS_VERSION) ||
    analysis.verifiedSplash === true
  ) {
    return false;
  }
  return true;
}

export async function analyzeComicPageWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  pageIndex: number;
  readingDirection: ReadingDirection;
  includeTranslation?: boolean;
  forceSlice?: boolean;
  rollingContext: RollingStoryContext;
}): Promise<{
  analysis: PageAnalysis;
  updatedContext: RollingStoryContext;
}> {
  const {base64DataUrl, mimeType: compressedMime} = await downscaleImageForAI(
    params.imageBase64,
    896,
    0.68
  );

  let usedForceSlice = Boolean(params.forceSlice);

  let data = await requestPageAnalysisFromBackend({
    imageBase64: base64DataUrl,
    mimeType: compressedMime,
    pageIndex: params.pageIndex,
    readingDirection: params.readingDirection,
    includeTranslation: Boolean(params.includeTranslation),
    forceSlice: usedForceSlice,
    rollingContext: params.rollingContext,
  });

  let rawPanels = Array.isArray(data.panels) ? data.panels : [];
  let rawTextBoxes = Array.isArray(data.text_boxes) ? data.text_boxes : [];

  // Smart Splash Validation + Auto-Retry:
  // Whenever Gemini returns <= 1 panel on any page > 1 (pageIndex >= 1) and detected >= 4 text_boxes
  // (a multi-dialogue comic page, NOT a poster!) or returned 0 panels, automatically retry once with forceSlice: true!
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
        includeTranslation: Boolean(params.includeTranslation),
        forceSlice: true,
        rollingContext: params.rollingContext,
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
      // If initial response was empty and retry also failed, throw so we NEVER cache an errored 1/1 fallback
      if (rawPanels.length === 0 && !data.is_splash) {
        throw new Error('Сервер ИИ временно перегружен. Нажмите «Повторить».');
      }
    }
  }

  // NEVER save a fallback 1/1 panel if Gemini returned zero panels on a non-splash page
  if (rawPanels.length === 0 && !data.is_splash) {
    throw new Error('Не удалось распознать кадры страницы. Нажмите «Повторить».');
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
      original_text: tb.original_text
        ? String(tb.original_text).trim()
        : undefined,
      russian_text: tb.russian_text
        ? String(tb.russian_text).trim()
        : undefined,
      speaker: tb.speaker ? String(tb.speaker).trim() : undefined,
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
        }))
      : [
          {
            id: 'p1',
            box_2d: [0, 0, 1000, 1000],
            text_ids: textBoxes.map((t) => t.id),
          },
        ];

  const analysis: PageAnalysis = {
    is_splash: isSplash,
    text_boxes: textBoxes,
    panels,
    has_translation: Boolean(params.includeTranslation || data.has_translation),
    analysisVersion: CURRENT_ANALYSIS_VERSION,
    verifiedSplash: panels.length === 1,
    analyzedAt: Date.now(),
  };

  return {
    analysis,
    updatedContext: params.rollingContext,
  };
}
