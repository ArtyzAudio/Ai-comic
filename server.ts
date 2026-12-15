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
      includeTranslation = false,
      forceSlice = false,
      rollingContext,
    } = req.body as {
      imageBase64: string;
      mimeType?: string;
      pageIndex?: number;
      readingDirection?: 'ltr' | 'rtl';
      includeTranslation?: boolean;
      forceSlice?: boolean;
      rollingContext?: {
        previousSummary?: string;
        characterGlossary?: Record<string, string>;
        tone?: string;
      };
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

    const translationPrompt = `${geometryOnlyPrompt}
4. TRANSLATION BETA ENABLED: For each item in text_boxes, ALSO extract original_text and provide a concise, natural Russian comic translation in russian_text (normal sentence case for dialogue, uppercase only for titles/shouts; same or fewer words than English). Glossary: ${glossaryEntries}.`;

    const textBoxProperties: Record<string, unknown> = {
      id: {type: Type.STRING},
      box_2d: {
        type: Type.ARRAY,
        items: {type: Type.INTEGER},
      },
      kind: {type: Type.STRING},
    };

    const textBoxRequired = ['id', 'box_2d', 'kind'];

    if (includeTranslation) {
      textBoxProperties.original_text = {type: Type.STRING};
      textBoxProperties.russian_text = {type: Type.STRING};
      textBoxProperties.speaker = {type: Type.STRING};
      textBoxRequired.push('original_text', 'russian_text');
    }

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        is_splash: {type: Type.BOOLEAN},
        text_boxes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: textBoxProperties,
            required: textBoxRequired,
          },
        },
        panels: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: {type: Type.STRING},
              box_2d: {
                type: Type.ARRAY,
                items: {type: Type.INTEGER},
              },
              text_ids: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
              },
            },
            required: ['id', 'box_2d', 'text_ids'],
          },
        },
      },
      required: ['is_splash', 'text_boxes', 'panels'],
    };

    // High-accuracy spatial detection priority chain with resilient fallbacks on 503/429
    const FALLBACK_MODELS: Array<{
      model: string;
      thinkingLevel?: ThinkingLevel;
      thinkingBudget?: number;
    }> = [
      {model: 'gemini-3.5-flash', thinkingBudget: 0},
      {model: 'gemini-3.8-flash', thinkingBudget: 0},
      {model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW},
      {model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL},
      {model: 'gemini-3.1-flash-lite', thinkingBudget: 0},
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
      thinkingBudget?: number;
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
            text: includeTranslation ? translationPrompt : geometryOnlyPrompt,
          },
        ],
      };

      const thinkingConfig: Record<string, unknown> = {};
      if (spec.thinkingLevel !== undefined) {
        thinkingConfig.thinkingLevel = spec.thinkingLevel;
      } else if (spec.thinkingBudget !== undefined) {
        thinkingConfig.thinkingBudget = spec.thinkingBudget;
      }

      try {
        return await withTimeout(
          ai.models.generateContent({
            model: spec.model,
            contents,
            config: {
              ...(Object.keys(thinkingConfig).length > 0
                ? {thinkingConfig}
                : {}),
              responseMimeType: 'application/json',
              responseSchema,
            },
          }),
          20000
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('thinking') || msg.includes('400')) {
          return await withTimeout(
            ai.models.generateContent({
              model: spec.model,
              contents,
              config: {
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            20000
          );
        }
        throw err;
      }
    };

    let responseText = '';
    let succeeded = false;

    for (let i = 0; i < FALLBACK_MODELS.length; i++) {
      const spec = FALLBACK_MODELS[i];
      try {
        const resp = await callModelOnce(spec);
        if (resp && resp.text) {
          responseText = resp.text.trim();
          succeeded = true;
          break;
        }
      } catch (_err: unknown) {
        if (i < FALLBACK_MODELS.length - 1) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
    }

    if (!succeeded || !responseText) {
      res.status(503).json({
        error: 'Сервер ИИ временно перегружен. Нажмите «Повторить».',
      });
      return;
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

    const parsed = JSON.parse(rawText);
    const parsedPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
    // Automatic guard: NEVER mark as splash if 2+ panels were detected or if forceSlice was requested
    const safeIsSplash =
      forceSlice || parsedPanels.length >= 2 ? false : Boolean(parsed.is_splash);

    res.json({
      ...parsed,
      is_splash: safeIsSplash,
      has_translation: Boolean(includeTranslation),
    });
  } catch (_err: unknown) {
    res.status(500).json({
      error: 'Сервер ИИ временно занят. Нажмите «Повторить».',
    });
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
