import 'dotenv/config';
import express from 'express';
import type {Request, Response} from 'express';
import multer from 'multer';
import JSZip from 'jszip';
import {createExtractorFromData} from 'node-unrar-js';
import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';
import path from 'path';
import fs from 'fs';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({limit: '50mb'}));
app.use(express.urlencoded({extended: true, limit: '50mb'}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: 200 * 1024 * 1024}, // 200MB max archive size
});

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);

function isJunkEntry(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.includes('__MACOSX/')) return true;
  const parts = normalized.split('/');
  const baseName = parts[parts.length - 1] || '';
  if (!baseName || baseName.startsWith('.') || baseName === 'Thumbs.db' || baseName === '.DS_Store') {
    return true;
  }
  const ext = path.extname(baseName).toLowerCase();
  return !IMAGE_EXTENSIONS.has(ext);
}

function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.avif':
      return 'image/avif';
    case '.bmp':
      return 'image/bmp';
    default:
      return 'image/jpeg';
  }
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

// Backend archive extraction endpoint (.cbz, .zip, .cbr, .rar)
app.post('/api/extract', upload.single('file'), async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({error: 'Файл не получен сервером.'});
      return;
    }

    const originalName = file.originalname || 'comic.cbz';
    const buffer = file.buffer;

    // Detect RAR signature: "Rar!" (0x52 0x61 0x72 0x21)
    const isRarMagic =
      buffer.length >= 4 &&
      buffer[0] === 0x52 &&
      buffer[1] === 0x61 &&
      buffer[2] === 0x72 &&
      buffer[3] === 0x21;

    const isZipMagic =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b;

    const ext = path.extname(originalName).toLowerCase();
    const extractedPages: Array<{name: string; mimeType: string; dataUrl: string}> = [];

    if (isRarMagic || (ext === '.cbr' && !isZipMagic)) {
      const arrayBuffer = buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength
      ) as ArrayBuffer;

      const extractor = await createExtractorFromData({data: arrayBuffer});
      const extracted = extractor.extract();
      const files = [...extracted.files];

      const validFiles = files
        .filter((f) => !f.fileHeader.flags.directory && !isJunkEntry(f.fileHeader.name))
        .sort((a, b) => naturalCollator.compare(a.fileHeader.name, b.fileHeader.name));

      for (const item of validFiles) {
        if (item.extraction) {
          const mimeType = getMimeType(item.fileHeader.name);
          const b64 = Buffer.from(item.extraction).toString('base64');
          extractedPages.push({
            name: item.fileHeader.name,
            mimeType,
            dataUrl: `data:${mimeType};base64,${b64}`,
          });
        }
      }
    } else {
      // ZIP / CBZ extraction
      const zip = await JSZip.loadAsync(buffer);
      const validPaths = Object.keys(zip.files)
        .filter((filePath) => {
          const entry = zip.files[filePath];
          return entry && !entry.dir && !isJunkEntry(filePath);
        })
        .sort((a, b) => naturalCollator.compare(a, b));

      for (const filePath of validPaths) {
        const entry = zip.files[filePath];
        const b64 = await entry.async('base64');
        const mimeType = getMimeType(filePath);
        extractedPages.push({
          name: filePath,
          mimeType,
          dataUrl: `data:${mimeType};base64,${b64}`,
        });
      }
    }

    if (extractedPages.length === 0) {
      res.status(422).json({
        error: 'В архиве не найдено поддерживаемых изображений (.jpg, .png, .webp).',
      });
      return;
    }

    res.json({
      pages: extractedPages,
      totalCount: extractedPages.length,
    });
  } catch (err: unknown) {
    console.error('Archive extraction error:', err);
    const message = err instanceof Error ? err.message : 'Ошибка распаковки архива';
    res.status(500).json({error: `Не удалось распаковать архив: ${message}`});
  }
});

// Gemini Vision Comic Page Analyzer & Context-Aware Russian Translation
app.post('/api/analyze-page', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY не настроен. Проверьте панель Settings > Secrets.',
      });
      return;
    }

    const {
      imageBase64,
      mimeType = 'image/jpeg',
      pageIndex = 0,
      readingDirection = 'ltr',
      forceSlice = false,
      isSpread = false,
      previousPageContext,
      accuracyMode = 'balanced',
      ratePlan = 'free',
    } = req.body as {
      imageBase64: string;
      mimeType?: string;
      pageIndex?: number;
      readingDirection?: 'ltr' | 'rtl';
      forceSlice?: boolean;
      isSpread?: boolean;
      previousPageContext?: string;
      accuracyMode?: 'balanced' | 'max';
      ratePlan?: 'free' | 'paid';
    };

    if (!imageBase64) {
      res.status(400).json({error: 'Отсутствует изображение страницы (imageBase64).'});
      return;
    }

    const cleanBase64 = imageBase64.includes('base64,')
      ? imageBase64.split('base64,')[1]
      : imageBase64;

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

    const geometryPrompt = `You are a veteran Marvel/DC comic book editor. Analyze comic Page #${pageIndex + 1}.
BASE READING DIRECTION: ${dirInstruction}.${prevContextDirective}${spreadDirective}
Return ONLY strict JSON with 0-1000 normalized coordinates [ymin, xmin, ymax, xmax].

COMIC GRAMMAR & GEOMETRY RULES (ZERO CONTRADICTIONS):
1. EVERY REAL STORY PANEL (INCLUDING STYLIZED BORDERS & SILENT PANELS):
   - Detect every distinct story panel whether separated by straight black ink borders, white/black gutters, OR stylized dividers such as black smoke, Kirby-krackle clouds, fire, energy bursts, or borderless scene shifts (NEVER merge 3-4 separate story moments divided by smoke/clouds into 1 mega-panel!).
   - Textless, silent reaction, visual-reveal, and SFX-only panels are FIRST-CLASS panels — include every single one with text_ids: [].
   - NEVER slice a single unbroken continuous panel border into artificial halves.
   - Set is_splash to true ONLY for a cover, credits page, or true single-moment full-page illustration with no separate story panels.
2. ZERO PHANTOM "BUBBLES-ONLY" PANELS:
   - NEVER create a panel box that encloses ONLY speech bubbles or captions without the speaker/artwork scene they belong to! Every speech bubble belongs to its speaker's real artwork panel, even when the bubble pokes across a border into an empty gutter.
3. FULL ESTABLISHING BACKGROUND PANEL + SEPARATE CORNER INSETS:
   - When a large scenic/establishing panel has 1-2 smaller framed inset panels sitting on top of its corners/edges, return the FULL outer border of the establishing background panel AND separate panels for each inset.
   - Keep inset speech bubbles/captions in text_ids of ONLY their inset panel, and sky/background bubbles/captions in text_ids of ONLY the establishing panel.
4. COMPLETE TEXT & PROTRUDING BUBBLE COVERAGE (text_boxes):
   - Detect EVERY speech/thought bubble, narration caption, and prominent narrative title in text_boxes ({ id, box_2d, kind: "bubble" | "caption" | "title" }), tightly enclosing the full bubble/caption perimeter including any part protruding into white/black gutters.
   - Link each text_box ID to its single true owning panel's text_ids.
5. STORY-PROVEN READING ORDER (story_beat + reading_order):
   - For each panel write a concise 8-12 word story_beat capturing dialogue continuations ("--", "...", Q&A) and visual cause -> effect.
   - Nested Sub-Column Rule: When a vertical stack of 2+ smaller panels sits beside a taller panel in the same horizontal band, finish the ENTIRE vertical sub-column top-to-bottom BEFORE moving across horizontally.
   - Double-Page Spreads: Prove from dialogue continuations, panel borders at x=500, and visual action whether one page finishes completely top-to-bottom first ("spread_left_then_right") or widescreen rows read across the spine ("spread_across_gutter").${forceSliceDirective}`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        is_splash: {type: Type.BOOLEAN},
        layout_type: {type: Type.STRING},
        text_boxes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: {type: Type.STRING},
              box_2d: {type: Type.ARRAY, items: {type: Type.INTEGER}},
              kind: {type: Type.STRING},
            },
            required: ['id', 'box_2d', 'kind'],
          },
        },
        panels: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: {type: Type.STRING},
              box_2d: {type: Type.ARRAY, items: {type: Type.INTEGER}},
              text_ids: {type: Type.ARRAY, items: {type: Type.STRING}},
              story_beat: {type: Type.STRING},
            },
            required: ['id', 'box_2d', 'text_ids', 'story_beat'],
          },
        },
        reading_order: {
          type: Type.ARRAY,
          items: {type: Type.STRING},
        },
        order_rationale: {type: Type.STRING},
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

    const targetThinking =
      accuracyMode === 'max' || isSpread || forceSlice
        ? ThinkingLevel.MEDIUM
        : ThinkingLevel.LOW;

    const FALLBACK_MODELS: Array<{
      model: string;
      thinkingLevel?: ThinkingLevel;
    }> =
      accuracyMode === 'max' && ratePlan === 'paid'
        ? [
            {model: 'gemini-4-neon', thinkingLevel: targetThinking},
            {model: 'gemini-4-hydrogen', thinkingLevel: targetThinking},
            {model: 'gemini-3.8-flash'},
            {model: 'gemini-3.5-flash-lite'},
          ]
        : [
            {model: 'gemini-4-hydrogen', thinkingLevel: targetThinking},
            {model: 'gemini-3.8-flash'},
            {model: 'gemini-3.5-flash-lite'},
          ];

    const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`TIMEOUT_${ms}MS`)),
          ms
        );
        promise
          .then((val) => {
            clearTimeout(timer);
            resolve(val);
          })
          .catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
      });
    };

    const callModelOnce = async (spec: {
      model: string;
      thinkingLevel?: ThinkingLevel;
    }) => {
      const contents = {
        parts: [
          {
            inlineData: {
              mimeType,
              data: cleanBase64,
            },
          },
          {
            text: geometryPrompt,
          },
        ],
      };

      return await withTimeout(
        ai.models.generateContent({
          model: spec.model,
          contents,
          config: {
            ...(spec.thinkingLevel !== undefined
              ? {thinkingConfig: {thinkingLevel: spec.thinkingLevel}}
              : {}),
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
        28000
      );
    };

    let parsed: Record<string, unknown> | null = null;
    let succeededModel = '';
    const failedAttempts: Array<{model: string; reason: string}> = [];

    for (let i = 0; i < FALLBACK_MODELS.length; i++) {
      const spec = FALLBACK_MODELS[i];
      try {
        const resp = await callModelOnce(spec);
        if (resp && resp.text) {
          let rawText = resp.text
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const firstBrace = rawText.indexOf('{');
          const lastBrace = rawText.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
            rawText = rawText.slice(firstBrace, lastBrace + 1);
          }
          parsed = JSON.parse(rawText) as Record<string, unknown>;
          succeededModel = spec.model;
          break;
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[ComiX AI Server] Model "${spec.model}" failed on page #${pageIndex + 1}:`,
          msg
        );
        failedAttempts.push({model: spec.model, reason: msg});
        if (i < FALLBACK_MODELS.length - 1) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
    }

    if (!parsed || !succeededModel) {
      res.status(503).json({
        error: 'Сервер ИИ временно перегружен. Нажмите «Повторить».',
      });
      return;
    }

    let fallbackWarning: string | undefined;
    const hydrogenFail = failedAttempts.find(
      (f) => f.model === 'gemini-4-hydrogen'
    );
    if (hydrogenFail) {
      fallbackWarning = `gemini-4-hydrogen failed → fell back to ${succeededModel}`;
    }

    const parsedPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
    const safeIsSplash =
      forceSlice || parsedPanels.length >= 2 ? false : Boolean(parsed.is_splash);

    res.json({
      ...parsed,
      is_splash: safeIsSplash,
      analyzedByModel: succeededModel,
      ...(fallbackWarning ? {fallbackWarning} : {}),
      has_translation: false,
    });
  } catch (_err: unknown) {
    res.status(500).json({
      error: 'Сервер ИИ временно занят. Нажмите «Повторить».',
    });
  }
});

// Live Local Wi-Fi Sync: serve pre-scanned .comix.json files from local-analyses/
app.get('/api/local-analysis', (req: Request, res: Response) => {
  try {
    const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    if (!rawName) {
      res.status(400).json({error: 'Missing comic name parameter'});
      return;
    }

    const localAnalysesDir = path.resolve(__dirname, 'local-analyses');
    if (!fs.existsSync(localAnalysesDir)) {
      res.status(404).json({error: 'local-analyses directory not found'});
      return;
    }

    const safeBase = path.basename(rawName);
    const noExtBase = safeBase.replace(/\.(cbz|cbr|zip|rar|comix\.json|json)$/i, '');
    const candidates = [
      `${safeBase}.comix.json`,
      `${noExtBase}.comix.json`,
      `${safeBase}.json`,
      `${noExtBase}.json`,
      safeBase,
    ];

    let matchedPath: string | null = null;
    for (const candidate of candidates) {
      const candidatePath = path.resolve(localAnalysesDir, candidate);
      if (
        candidatePath.startsWith(localAnalysesDir + path.sep) &&
        fs.existsSync(candidatePath) &&
        fs.statSync(candidatePath).isFile()
      ) {
        matchedPath = candidatePath;
        break;
      }
    }

    // Fallback: case-insensitive / normalized stem match in local-analyses/
    if (!matchedPath) {
      const normalizeStem = (s: string) =>
        s
          .toLowerCase()
          .replace(/\.(cbz|cbr|zip|rar|comix\.json|json)$/i, '')
          .replace(/[^a-z0-9а-яё]+/gi, '');
      const targetStem = normalizeStem(noExtBase);
      if (targetStem) {
        const entries = fs.readdirSync(localAnalysesDir);
        const found = entries.find(
          (entry) =>
            entry.toLowerCase().endsWith('.json') &&
            normalizeStem(entry) === targetStem
        );
        if (found) {
          const candidatePath = path.resolve(localAnalysesDir, found);
          if (
            candidatePath.startsWith(localAnalysesDir + path.sep) &&
            fs.statSync(candidatePath).isFile()
          ) {
            matchedPath = candidatePath;
          }
        }
      }
    }

    if (!matchedPath) {
      res.status(404).json({error: 'No matching local .comix.json analysis found'});
      return;
    }

    const rawJson = fs.readFileSync(matchedPath, 'utf-8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(200).send(rawJson);
  } catch (err: unknown) {
    console.warn('[ComiX AI Server] /api/local-analysis error:', err);
    res.status(500).json({error: 'Failed to read local analysis'});
  }
});

async function startServer() {
  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ComiX AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
