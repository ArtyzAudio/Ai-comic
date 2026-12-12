# ComiX AI — Architecture & Engineering Handoff (`HANDOFF.md`)

This document describes the complete architecture, invariants, and UX/math contracts of **ComiX AI** so an engineer or AI coding agent (e.g., in Google Antigravity IDE) can extend the project safely without breaking any working behaviors.

---

## 1. High-Level Stack & Runtime

- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + `vite-plugin-pwa` (Russian UI, dark cinema `#09090D` theme).
- **Backend (optional for static deploys):** Express (`server.ts`, loaded via `tsx server.ts`), `dotenv/config`, binds to `0.0.0.0:PORT` (default `3000`), mounts `vite.middlewares` in dev and serves `dist/` in production.
- **Storage:** Client-side IndexedDB via `idb` (`src/services/storage.ts`) + `localStorage` for panel sizing presets and optional client-side Gemini API key.
- **Target Device Priority:** 11" Android tablet (Xiaomi Redmi Pad SE 16:10 — 1920×1200 landscape / 1200×1920 portrait) + iOS Safari PWA.

---

## 2. File Map & Responsibilities

| File | Responsibility |
| :--- | :--- |
| `server.ts` | Express server (`0.0.0.0`), `POST /api/analyze-page` (Gemini Vision panel/text geometry + model fallback chain), legacy `POST /api/extract`. |
| `vite.config.ts` | Vite + Tailwind + `VitePWA` config (`unrar.wasm` included in `includeAssets` & Workbox `globPatterns`, `maximumFileSizeToCacheInBytes: 5MB`, `server.host: '0.0.0.0'`). |
| `public/unrar.wasm` | Pre-copied Emscripten WASM binary from `node_modules/node-unrar-js/esm/js/unrar.wasm` served cleanly in dev & static builds. |
| `src/App.tsx` | Top-level router (Library vs Reader), sequential background AI queue (`concurrency = 1`), 1-click-per-panel navigation, floating auto-hiding HUD, translucent bottom live-preview settings sheet (`Настройки размера` + `Ещё`). |
| `src/types/comic.ts` | Shared TypeScript interfaces (`ComicMeta`, `ComicPage`, `PageAnalysis`, `ComicPanel`, `TextBox`, `ResolvedPanel`, `ReadingMode`). |
| `src/services/archiveExtractor.ts` | 100% client-side `.cbz`/`.cbr`/`.zip`/`.rar`/image extraction using magic bytes (`PK` vs `Rar!`), JSZip, and `node-unrar-js` WASM. |
| `src/services/storage.ts` | IndexedDB persistence (`comics` metadata store + `pages` store with per-page `PageAnalysis`). |
| `src/services/aiAnalyzer.ts` | Client-side 896px JPEG downscaler (`downscaleImageForAI`), `/api/analyze-page` caller with safe HTML/JSON guard, optional direct browser Gemini REST fallback (when user saves custom API key), Smart Splash Validation (`forceSlice` retry), and `isUnverifiedSinglePanelPage` auto-heal check. |
| `src/services/panelGeometry.ts` | Text-safe panel bounding box expansion (`resolveTextSafePanels`), orphan gutter caption recovery, reading-order sorting (`ltr` / `rtl`), and live padding recalculation (`normal` / `extra`). |
| `src/services/cameraEngine.ts` | **Smart Visual-Balance Panel Sizing** math (`computeWholePanelCamera`), `PanelSizeSettings` (`maxPanelHeight`, `maxPanelWidth`, `maxZoomFactor`, `inPlaceBubblePopEnabled`, `inPlaceBubbleScale`, `spotlightDimOpacity`), presets (`Книжный`, `Комфорт`, `Крупно`), `localStorage` persistence (`comix_ai_panel_size_settings_v3`). |
| `src/services/panelCropper.ts` | High-resolution DPR-safe offscreen `<canvas>` panel & bubble cropper with Blob URL caching and dark `#101015` background fill. |
| `src/services/demoComic.ts` | Built-in demo comic generator & `.cbz` exporter for instant first-run testing. |
| `src/components/TabletProView.tsx` | **«Планшет PRO»** mode: 40/60 split-stage (clickable full-page minimap left + cropped active panel right + `InPlaceBubblePopLayer` + optional 1.8× manual zoom). |
| `src/components/SmartGridView.tsx` | **«Умная сетка»** mode: continuous vertical scroll with automatic 2-up pairing for narrow panels (`< 55%` width) and `maxPanelHeight`-capped single cards. |
| `src/components/CinemaZoomView.tsx` | **«Кино-зум»** mode: native-resolution full-page DOM camera (`width: natW`, `height: natH`, CSS `scale()` downscale for razor-sharp text), adjustable spotlight dim mask, and `InPlaceBubblePopLayer`. |
| `src/components/InPlaceBubblePopLayer.tsx` | **In-Place Smart Bubble Magnification**: crops original bubbles with 1.2% padding, pops them directly over their original `box_2d` on small-scale panels, clamps inside 10px stage edges, runs 8-pass minimal overlap separation, and hides while press-and-holding the panel. |
| `src/components/BubbleOverlay.tsx` | Optional beta Russian translation bubble renderer (OFF by default). |
| `src/components/LibraryScreen.tsx` | Local comic library grid, file uploader (intentionally unrestricted `accept` for iOS Safari `.cbz`/`.cbr` picker compatibility), and PWA install banner. |

---

## 3. Core Subsystems & Invariants (DO NOT BREAK)

### A. 100% Client-Side Archive Extraction (`src/services/archiveExtractor.ts`)
- **Zero server upload of archives:** Large `.cbr`/`.cbz` files (>32 MB) are NEVER posted to `/api/extract`.
- **Magic-byte inspection (first 8 bytes):**
  - `0x50 0x4B` (`PK`) → Always extracted via `JSZip` (handles ZIPs renamed to `.cbr`).
  - `0x52 0x61 0x72 0x21` (`Rar!`) → Always extracted via `node-unrar-js` WASM (`createExtractorFromData({ wasmBinary, data })`).
- **WASM Loading (`loadUnrarWasmBinary`):** Tries Vite-bundled `node-unrar-js/esm/js/unrar.wasm?url` first, then falls back to `/unrar.wasm` (copied into `public/unrar.wasm`), validating the `\0asm` header (`0x00 0x61 0x73 0x6D`).
- **Filtering & Sorting:** Skips `__MACOSX/`, dotfiles, `Thumbs.db`, `.DS_Store`, directories; keeps `.jpg/.jpeg/.png/.webp/.gif/.bmp/.avif`; sorts via `Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })`.

### B. IndexedDB Caching & Auto-Healing (`src/services/storage.ts`, `src/services/aiAnalyzer.ts`)
- Comics are keyed by `${fileName}_${fileSize}` so re-uploading the same archive instantly opens the cached issue.
- **Never cache failed pages:** `savePageAnalysis` is only called when Gemini returns valid panels (`panels.length > 0`).
- **Cache Auto-Healing (`CURRENT_ANALYSIS_VERSION = 3`):** `isUnverifiedSinglePanelPage(pageIndex, analysis)` detects legacy/unverified `1/1` panel analyses on pages `> 1` (`pageIndex >= 1`) and automatically schedules them for `forceSlice: true` re-analysis in the background.

### C. Gemini Geometry-Only Pipeline & Sequential Queue (`server.ts`, `src/services/aiAnalyzer.ts`, `src/App.tsx`)
- **Geometry-Only by default:** Russian translation (`betaTranslationEnabled`) is OFF by default so Gemini returns only `{ is_splash, text_boxes, panels }` in ~2–3 seconds.
- **Downscaling:** Original high-res pages are kept intact for rendering/cropping; only an 896px JPEG (`quality: 0.68`) is sent to Gemini.
- **Model Fallback Chain (identical on backend & direct browser fallback):**
  1. `gemini-3.5-flash` (`thinkingBudget: 0`)
  2. `gemini-3.8-flash` (`thinkingBudget: 0`)
  3. `gemini-4-hydrogen` (`thinkingLevel: LOW`)
  4. `gemini-3.5-flash-lite` (`thinkingLevel: MINIMAL`)
  5. `gemini-3.1-flash-lite` (`thinkingBudget: 0`)
  - 20s timeout per attempt, automatic retry without `thinkingConfig` on 400 thinking errors, 350ms gap between models.
- **Background Queue (`src/App.tsx`):**
  - Strictly **`MAX_AI_CONCURRENCY = 1`** with **`BG_LAUNCH_PACING_MS = 650ms`** pacing between pages to avoid 429/503 collisions.
  - Priority order: `currentPage` → `current+1` → `current+2` → rest of issue (`current+3..N`, then `0..current-1`) until 100% cached.
- **Smart Splash Validation:** If a page `> 1` returns `<= 1` panel with `>= 4` `text_boxes` (or `is_splash: false`), automatically retries once with `forceSlice: true`.
- **Optional Static-Host Direct Mode:** If the user enters a key in `Настройки → Ещё → Свой Gemini API Key (опционально)` (`localStorage` key `comix_ai_custom_gemini_key_v1`), `aiAnalyzer.ts` calls `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` directly via `x-goog-api-key` header; otherwise defaults to `POST /api/analyze-page`.

### D. Smart Visual-Balance Panel Sizing & Native Sharpness (`src/services/cameraEngine.ts`)
- **Strict 1 Click = 1 Whole Panel:** Multi-step sub-panning is intentionally removed. Splash pages (`1/1`) always fit whole page cleanly.
- **Native-Resolution Rendering (`CinemaZoomView`):** The `<img>` is laid out at native `[natW, natH]` pixels and transformed via `scale(activeScale) translate3d(...)` so downscaling stays razor-sharp with zero browser raster blur.
- **Balanced Sizing Formula (`computeWholePanelCamera`):**
  - `basePageScale = Math.min(viewportW, viewportH) / pageNaturalWidth`
  - `naturalPageFit = Math.min((stageW * 0.96) / pageNaturalWidth, (stageH * 0.94) / pageNaturalHeight)`
  - `isWidePanel = (panelW / pageNaturalWidth) >= 0.72` → allowed up to `96%` stage width; narrow/medium panels capped by `maxPanelWidth` (default `82%`).
  - Height capped by `maxPanelHeight` (default `58%` portrait, scaled proportionally toward `80%` in landscape).
  - Micro-panels capped by `basePageScale * maxZoomFactor` (default `1.85×`).
  - Textless visual panels (`text_boxes.length === 0`) automatically stay calmer (`Math.min(fitBalanced * 0.90, basePageScale * 1.45)`).
  - `finalScale = Math.min(fitFullViewport, Math.max(naturalPageFit, balancedScale))`.

### E. In-Place Smart Bubble Magnification (`src/components/InPlaceBubblePopLayer.tsx`)
- Replaces any detached bubble dock.
- Activates ONLY when `inPlaceBubblePopEnabled === true`, not in manual 1.8× zoom, `finalScale < basePageScale * 1.32`, and `panel.text_boxes.length > 0`.
- Crops original high-res bubbles (`box_2d + 1.2%` padding), centers them directly over their original screen coordinates, scales up (`inPlaceBubbleScale`, default `1.38×`, range `1.15×..1.65×`), clamps within `10px` of stage edges, and runs an 8-pass overlap resolver.
- **Press-and-hold** anywhere on the panel (210ms) temporarily fades popped bubbles to `opacity: 0` so the user can inspect untouched art.

### F. 3 Reading Modes & Live Bottom Settings Sheet (`src/App.tsx`)
- **Modes:** `Планшет PRO` (`tablet_pro`), `Умная сетка` (`smart_grid`), `Кино-зум` (`cinema_zoom`).
- **HUD:** Auto-hiding ultra-slim floating top & bottom bars; when hidden, top-right corner pills (`Стр. X • Кадр Y/Z` + `⚙️ Размер`) sit below safe-area (`top: max(18px, calc(env(safe-area-inset-top, 0px) + 10px))`).
- **Live Settings Sheet (`max-h-[34dvh]`, translucent, NO blocking modal backdrop):**
  - Tab **«Размер»:** 3 presets (`Книжный`, `Комфорт`, `Крупно`) + 4 live sliders (`Макс. высота кадра` 40–88%, `Макс. зум мелких кадров` 1.30–2.40×, `Увеличивать мелкие пузыри на месте` toggle + 1.15–1.65×, `Затемнение фона` 0–95%).
  - Tab **«Ещё»:** Padding (`Обычный`/`+Запас`), Reading Direction (`Западный`/`Манга`), Full Page First toggle, AI Queue Progress / Pause / Finish Missing / Re-scan Page, Beta RU Translation toggle, and optional `Свой Gemini API Key`.
