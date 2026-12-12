import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {
  ComicMeta,
  ComicPage,
  PaddingMode,
  ReadingDirection,
  ReadingMode,
} from './types/comic';
import {
  buildComicId,
  deleteComic,
  getAllComics,
  getComicMeta,
  getComicPages,
  saveNewComic,
  savePageAnalysis,
  updateComicDirection,
  updateReadingProgress,
} from './services/storage';
import {extractFilesToPages} from './services/archiveExtractor';
import {
  analyzeComicPageWithGemini,
  getCustomGeminiApiKey,
  isStaticHostingEnvironment,
  isUnverifiedSinglePanelPage,
  setCustomGeminiApiKey,
} from './services/aiAnalyzer';
import {resolveTextSafePanels} from './services/panelGeometry';
import {predecodePageImage} from './services/panelCropper';
import {
  getActivePresetId,
  loadSavedPanelSizeSettings,
  PANEL_SIZE_PRESETS,
  savePanelSizeSettings,
  type PanelSizePresetId,
  type PanelSizeSettings,
} from './services/cameraEngine';
import {exportComicAsCbzBlob, generateDemoComicData} from './services/demoComic';
import {LibraryScreen} from './components/LibraryScreen';
import {ApiKeyModal} from './components/ApiKeyModal';
import {TabletProView} from './components/TabletProView';
import {SmartGridView} from './components/SmartGridView';
import {CinemaZoomView} from './components/CinemaZoomView';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Settings,
  X,
} from 'lucide-react';

const MAX_AI_CONCURRENCY = 1;
const BG_LAUNCH_PACING_MS = 650;
const USER_NAV_IDLE_YIELD_MS = 1500;
const MAX_BG_AUTO_RETRIES = 2;

function getDefaultTabletReadingMode(): ReadingMode {
  if (typeof window === 'undefined') return 'tablet_pro';
  // Landscape / wide (>= 768px and wider than tall) -> Планшет PRO; Portrait -> Умная сетка
  return window.innerWidth >= 768 && window.innerWidth >= window.innerHeight
    ? 'tablet_pro'
    : 'smart_grid';
}

function getIsNativeFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as Document & {webkitFullscreenElement?: Element | null};
  return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
}

function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & {standalone?: boolean};
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    Boolean(nav.standalone)
  );
}

function isRegularIOSSafariTab(): boolean {
  if (typeof window === 'undefined' || isStandalonePWA()) return false;
  const ua = window.navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
}

export default function App() {
  const [comics, setComics] = useState<ComicMeta[]>([]);
  const [activeComic, setActiveComic] = useState<ComicMeta | null>(null);
  const [pages, setPages] = useState<ComicPage[]>([]);

  // Extraction & Library error states
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionMessage, setExtractionMessage] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Tablet Reader Mode & Navigation states
  const [readingMode, setReadingMode] = useState<ReadingMode>(
    getDefaultTabletReadingMode
  );
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [activePanelIndex, setActivePanelIndex] = useState(0); // -1 = full page overview in Cinema Zoom
  const [gridAnchorPage, setGridAnchorPage] = useState(0);
  const [gridJumpNonce, setGridJumpNonce] = useState(0);

  // Clean Cinema HUD & Live-Preview Bottom Settings Sheet states
  const [hudVisible, setHudVisible] = useState(true);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState<boolean>(
    getIsNativeFullscreen
  );
  const [isImmersive, setIsImmersive] = useState(false);
  const [showIosFullscreenToast, setShowIosFullscreenToast] = useState(false);
  const iosFullscreenToastShownRef = useRef(false);
  const iosToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fullscreenRemeasureTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const [showSettingsPopover, setShowSettingsPopover] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'size' | 'more'>('size');
  const [paddingMode, setPaddingMode] = useState<PaddingMode>('normal');
  const [showFullPageFirst, setShowFullPageFirst] = useState(false);
  /** Live-Preview Panel Size & Zoom Settings (default: maxPanelFill=65%, maxZoomFactor=1.40x, loupe=1.45x, dim=78%) */
  const [panelSizeSettings, setPanelSizeSettings] = useState<PanelSizeSettings>(
    loadSavedPanelSizeSettings
  );
  /** Optional Beta Russian Translation — OFF by default so Geometry-Only AI runs 3x faster! */
  const [betaTranslationEnabled, setBetaTranslationEnabled] = useState(false);
  const [fontScaleMultiplier, setFontScaleMultiplier] = useState(1.0);
  /** Optional browser-side Gemini API key (for 100% free static hosting without Node.js backend) */
  const isStaticHost = useMemo(() => isStaticHostingEnvironment(), []);
  const [customGeminiKeyInput, setCustomGeminiKeyInput] = useState<string>(
    getCustomGeminiApiKey
  );
  const [hasSavedCustomKey, setHasSavedCustomKey] = useState<boolean>(() =>
    Boolean(getCustomGeminiApiKey())
  );
  const [showApiKeyModal, setShowApiKeyModal] = useState<boolean>(
    () => isStaticHostingEnvironment() && !getCustomGeminiApiKey()
  );

  const handleSaveApiKeyFromModal = useCallback((trimmedKey: string) => {
    setCustomGeminiApiKey(trimmedKey);
    setCustomGeminiKeyInput(trimmedKey);
    setHasSavedCustomKey(Boolean(trimmedKey));
    setShowApiKeyModal(false);
    setQueueTick((t) => t + 1);
  }, []);

  // Smart Full-Issue Background Processing Queue (strictly 1 page at a time, 650ms pacing)
  const [isQueuePaused, setIsQueuePaused] = useState(false);
  const [analyzingPages, setAnalyzingPages] = useState<number[]>([]);
  const [queueTick, setQueueTick] = useState(0);

  const inFlightPagesRef = useRef<Set<number>>(new Set());
  const retryCountsRef = useRef<Map<number, number>>(new Map());
  const retryTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const lastLaunchAtRef = useRef<number>(0);
  const lastUserNavAtRef = useRef<number>(0);

  const markUserNavigated = useCallback(() => {
    lastUserNavAtRef.current = Date.now();
  }, []);

  const activeComicRef = useRef<ComicMeta | null>(null);
  activeComicRef.current = activeComic;
  const pagesRef = useRef<ComicPage[]>([]);
  pagesRef.current = pages;
  const currentPageIndexRef = useRef<number>(0);
  currentPageIndexRef.current = currentPageIndex;
  const betaTranslationRef = useRef<boolean>(false);
  betaTranslationRef.current = betaTranslationEnabled;

  const updatePanelSizeSettings = useCallback(
    (patch: Partial<PanelSizeSettings>) => {
      setPanelSizeSettings((prev) => {
        const next: PanelSizeSettings = {
          maxPanelHeight:
            patch.maxPanelHeight !== undefined
              ? Math.max(40, Math.min(88, Math.round(patch.maxPanelHeight)))
              : prev.maxPanelHeight,
          maxPanelWidth:
            patch.maxPanelWidth !== undefined
              ? Math.max(55, Math.min(96, Math.round(patch.maxPanelWidth)))
              : prev.maxPanelWidth,
          maxZoomFactor:
            patch.maxZoomFactor !== undefined
              ? Number(
                  Math.max(1.3, Math.min(2.4, patch.maxZoomFactor)).toFixed(2)
                )
              : prev.maxZoomFactor,
          inPlaceBubblePopEnabled:
            patch.inPlaceBubblePopEnabled !== undefined
              ? patch.inPlaceBubblePopEnabled
              : prev.inPlaceBubblePopEnabled,
          inPlaceBubbleScale:
            patch.inPlaceBubbleScale !== undefined
              ? Number(
                  Math.max(
                    1.15,
                    Math.min(1.65, patch.inPlaceBubbleScale)
                  ).toFixed(2)
                )
              : prev.inPlaceBubbleScale,
          spotlightDimOpacity:
            patch.spotlightDimOpacity !== undefined
              ? Math.max(
                  0,
                  Math.min(95, Math.round(patch.spotlightDimOpacity))
                )
              : prev.spotlightDimOpacity,
        };
        savePanelSizeSettings(next);
        return next;
      });
    },
    []
  );

  const applyPreset = useCallback(
    (presetId: PanelSizePresetId) => {
      const preset = PANEL_SIZE_PRESETS[presetId];
      if (!preset) return;
      updatePanelSizeSettings({
        maxPanelHeight: preset.maxPanelHeight,
        maxPanelWidth: preset.maxPanelWidth,
        maxZoomFactor: preset.maxZoomFactor,
      });
    },
    [updatePanelSizeSettings]
  );

  const clearBackgroundTracking = useCallback(() => {
    retryTimersRef.current.forEach((timer) => clearTimeout(timer));
    retryTimersRef.current.clear();
    retryCountsRef.current.clear();
    inFlightPagesRef.current.clear();
    setAnalyzingPages([]);
  }, []);

  useEffect(() => {
    return () => {
      retryTimersRef.current.forEach((timer) => clearTimeout(timer));
      retryTimersRef.current.clear();
    };
  }, []);

  // Load library from IndexedDB on mount (seed demo issue if empty)
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const stored = await getAllComics();
        if (stored.length === 0) {
          const demo = generateDemoComicData();
          await saveNewComic(demo.meta, demo.pages);
          if (mounted) setComics([demo.meta]);
        } else if (mounted) {
          setComics(stored);
        }
      } catch (err) {
        console.error('Failed to initialize IndexedDB library:', err);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const refreshLibraryList = useCallback(async () => {
    const list = await getAllComics();
    setComics(list);
  }, []);

  const openComicById = useCallback(async (comicId: string) => {
    const meta = await getComicMeta(comicId);
    const loadedPages = await getComicPages(comicId);
    if (!meta || loadedPages.length === 0) {
      setErrorBanner('Не удалось открыть комикс из локального хранилища.');
      return;
    }

    const startPage = Math.min(
      Math.max(0, meta.lastPageIndex || 0),
      loadedPages.length - 1
    );
    const preferredMode = getDefaultTabletReadingMode();

    clearBackgroundTracking();
    setActiveComic(meta);
    setPages(loadedPages);
    setReadingMode(preferredMode);
    setCurrentPageIndex(startPage);
    setGridAnchorPage(startPage);
    setGridJumpNonce((n) => n + 1);
    setActivePanelIndex(Math.max(0, meta.lastBubbleIndex || 0));
    setHudVisible(true);
    setShowSettingsPopover(false);
    setIsQueuePaused(false);
    setQueueTick((t) => t + 1);
  }, [clearBackgroundTracking]);

  const handleUploadFiles = useCallback(
    async (fileList: File[]) => {
      setErrorBanner(null);
      setIsExtracting(true);
      setExtractionMessage('Проверка локального кэша...');

      try {
        if (fileList.length === 1) {
          const candidateId = buildComicId(fileList[0].name, fileList[0].size);
          const existingMeta = await getComicMeta(candidateId);
          if (existingMeta) {
            setIsExtracting(false);
            await openComicById(candidateId);
            return;
          }
        }

        const extracted = await extractFilesToPages(fileList, (msg) =>
          setExtractionMessage(msg)
        );
        const comicId = buildComicId(extracted.fileName, extracted.fileSize);

        const existing = await getComicMeta(comicId);
        if (existing) {
          setIsExtracting(false);
          await openComicById(comicId);
          return;
        }

        const newMeta: ComicMeta = {
          id: comicId,
          title: extracted.title,
          fileName: extracted.fileName,
          fileSize: extracted.fileSize,
          pageCount: extracted.pages.length,
          analyzedCount: 0,
          lastPageIndex: 0,
          lastBubbleIndex: 0,
          coverDataUrl: extracted.pages[0]?.dataUrl || '',
          readingDirection: 'ltr',
          rollingContext: {
            previousSummary: '',
            characterGlossary: {},
            tone: 'выразительный комикс',
          },
          addedAt: Date.now(),
          updatedAt: Date.now(),
        };

        await saveNewComic(newMeta, extracted.pages);
        await refreshLibraryList();
        setIsExtracting(false);
        await openComicById(comicId);
      } catch (err: unknown) {
        setIsExtracting(false);
        const msg =
          err instanceof Error ? err.message : 'Ошибка при загрузке комикса';
        setErrorBanner(msg);
      }
    },
    [openComicById, refreshLibraryList]
  );

  const handleLoadDemoComic = useCallback(async () => {
    const demo = generateDemoComicData();
    const existing = await getComicMeta(demo.meta.id);
    if (!existing) {
      await saveNewComic(demo.meta, demo.pages);
      await refreshLibraryList();
    }
    await openComicById(demo.meta.id);
  }, [openComicById, refreshLibraryList]);

  const handleDownloadDemoCbz = useCallback(async () => {
    const demo = generateDemoComicData();
    const blob = await exportComicAsCbzBlob(demo.pages);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Chrono_Noir_01_Eclipse.cbz';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleDeleteComic = useCallback(
    async (comicId: string) => {
      await deleteComic(comicId);
      await refreshLibraryList();
    },
    [refreshLibraryList]
  );

  /**
   * Core Geometry-Only (or Beta Translation) Page Analyzer.
   * Supports concurrency up to 2 background jobs, automatic retry on 429/503,
   * forceSlice re-analysis, and NEVER caches failed/errored pages in IndexedDB.
   */
  const runPageAnalysis = useCallback(
    async (
      targetPageIndex: number,
      options?: {
        forceReanalyze?: boolean;
        overrideTranslation?: boolean;
        forceSlice?: boolean;
      }
    ) => {
      const forceReanalyze = Boolean(options?.forceReanalyze);
      const forceSlice = Boolean(options?.forceSlice);
      const currentMeta = activeComicRef.current;
      const currentPages = pagesRef.current;
      if (!currentMeta) return;

      const targetPage = currentPages[targetPageIndex];
      if (!targetPage) return;

      const wantTranslation =
        options?.overrideTranslation !== undefined
          ? options.overrideTranslation
          : betaTranslationRef.current;

      const needsAutoHeal1of1 = isUnverifiedSinglePanelPage(
        targetPageIndex,
        targetPage.analysis
      );
      const effectiveForceSlice = forceSlice || needsAutoHeal1of1;

      if (
        targetPage.analysis &&
        !forceReanalyze &&
        !effectiveForceSlice &&
        (!wantTranslation || targetPage.analysis.has_translation)
      ) {
        return;
      }

      if (inFlightPagesRef.current.has(targetPageIndex)) return;

      const isPriorityCurrent =
        forceReanalyze ||
        forceSlice ||
        targetPageIndex === currentPageIndexRef.current;

      if (
        !isPriorityCurrent &&
        inFlightPagesRef.current.size >= MAX_AI_CONCURRENCY
      ) {
        return;
      }

      const existingRetryTimer = retryTimersRef.current.get(targetPageIndex);
      if (existingRetryTimer) {
        clearTimeout(existingRetryTimer);
        retryTimersRef.current.delete(targetPageIndex);
      }

      inFlightPagesRef.current.add(targetPageIndex);
      lastLaunchAtRef.current = Date.now();
      setAnalyzingPages(Array.from(inFlightPagesRef.current));

      setPages((prev) =>
        prev.map((p) =>
          p.index === targetPageIndex
            ? {...p, status: 'analyzing', errorMessage: undefined}
            : p
        )
      );

      try {
        const {analysis, updatedContext} = await analyzeComicPageWithGemini({
          imageBase64: targetPage.dataUrl,
          mimeType: targetPage.mimeType,
          pageIndex: targetPageIndex,
          readingDirection: currentMeta.readingDirection,
          includeTranslation: wantTranslation,
          forceSlice: effectiveForceSlice,
          rollingContext: currentMeta.rollingContext,
        });

        // Strict guard: NEVER cache an empty/invalid analysis
        if (
          !analysis ||
          !Array.isArray(analysis.panels) ||
          analysis.panels.length === 0
        ) {
          throw new Error('Не удалось распознать кадры на странице.');
        }

        await savePageAnalysis(
          currentMeta.id,
          targetPageIndex,
          analysis,
          updatedContext
        );

        retryCountsRef.current.delete(targetPageIndex);

        if (activeComicRef.current?.id === currentMeta.id) {
          setPages((prev) => {
            const next = prev.map((p) =>
              p.index === targetPageIndex
                ? {
                    ...p,
                    analysis,
                    status: 'done' as const,
                    errorMessage: undefined,
                  }
                : p
            );
            const doneCount = next.filter(
              (p) =>
                Boolean(p.analysis) &&
                !isUnverifiedSinglePanelPage(p.index, p.analysis)
            ).length;
            setActiveComic((c) =>
              c ? {...c, analyzedCount: doneCount} : null
            );
            return next;
          });

          if (currentPageIndexRef.current === targetPageIndex) {
            setActivePanelIndex((prev) => {
              if (effectiveForceSlice || forceReanalyze) {
                return showFullPageFirst && readingMode === 'cinema_zoom'
                  ? -1
                  : 0;
              }
              return showFullPageFirst && readingMode === 'cinema_zoom'
                ? -1
                : Math.max(0, prev);
            });
          }
        }
        await refreshLibraryList();
      } catch (err: unknown) {
        // NEVER call savePageAnalysis on error — keep failed pages retryable!
        if (activeComicRef.current?.id !== currentMeta.id) return;

        const msg =
          err instanceof Error
            ? err.message
            : 'Сервер ИИ временно перегружен. Нажмите «Повторить».';

        const prevRetries = retryCountsRef.current.get(targetPageIndex) || 0;
        const shouldAutoRetry =
          !forceReanalyze && !forceSlice && prevRetries < MAX_BG_AUTO_RETRIES;

        if (shouldAutoRetry) {
          const nextAttempt = prevRetries + 1;
          retryCountsRef.current.set(targetPageIndex, nextAttempt);
          setPages((prev) =>
            prev.map((p) =>
              p.index === targetPageIndex
                ? {
                    ...p,
                    status: p.analysis ? ('done' as const) : ('pending' as const),
                    errorMessage: undefined,
                  }
                : p
            )
          );
          const backoffMs = 1200 * nextAttempt;
          const retryTimer = setTimeout(() => {
            retryTimersRef.current.delete(targetPageIndex);
            setQueueTick((t) => t + 1);
          }, backoffMs);
          retryTimersRef.current.set(targetPageIndex, retryTimer);
        } else {
          setPages((prev) =>
            prev.map((p) =>
              p.index === targetPageIndex
                ? {...p, status: 'error' as const, errorMessage: msg}
                : p
            )
          );
        }
      } finally {
        inFlightPagesRef.current.delete(targetPageIndex);
        setAnalyzingPages(Array.from(inFlightPagesRef.current));
        setQueueTick((t) => t + 1);
      }
    },
    [refreshLibraryList, showFullPageFirst, readingMode]
  );

  /**
   * Smart Full-Issue Background Queue:
   * 1. Highest priority: current page immediately (even if queue is paused)
   * 2. Priority lookahead: current + 1, current + 2
   * 3. Automatically keeps processing ALL remaining pages (1..N) sequentially
   *    with max concurrency = 2 and gentle 400ms pacing until 100% are cached in IndexedDB.
   */
  useEffect(() => {
    if (!activeComic) return;
    const currentPages = pagesRef.current;
    if (currentPages.length === 0) return;

    const needsAnalysis = (p: ComicPage | undefined, idx: number) => {
      if (!p) return false;
      if (inFlightPagesRef.current.has(idx)) return false;
      if (retryTimersRef.current.has(idx)) return false;
      if (p.status === 'analyzing' || p.status === 'error') return false;
      if (!p.analysis) return true;
      if (isUnverifiedSinglePanelPage(idx, p.analysis)) return true;
      if (betaTranslationEnabled && !p.analysis.has_translation) return true;
      return false;
    };

    // Priority 0: Current active page starts immediately (even if another background job was running or queue is paused)
    const activePage = currentPages[currentPageIndex];
    if (needsAnalysis(activePage, currentPageIndex)) {
      if (inFlightPagesRef.current.size === 0) {
        runPageAnalysis(currentPageIndex);
      }
      return;
    }

    if (isQueuePaused) return;
    if (inFlightPagesRef.current.size >= MAX_AI_CONCURRENCY) return;

    // Build full-issue priority order: +1, +2, then forward to N, then wrap 0..current-1
    const priorityOrder: number[] = [];
    for (let offset = 1; offset <= 2; offset++) {
      const idx = currentPageIndex + offset;
      if (idx < currentPages.length) priorityOrder.push(idx);
    }
    for (let idx = currentPageIndex + 3; idx < currentPages.length; idx++) {
      priorityOrder.push(idx);
    }
    for (let idx = 0; idx < currentPageIndex; idx++) {
      priorityOrder.push(idx);
    }

    const nextIdx = priorityOrder.find((idx) =>
      needsAnalysis(currentPages[idx], idx)
    );
    if (nextIdx === undefined) return;

    const elapsed = Date.now() - lastLaunchAtRef.current;
    const pacingDelay = Math.max(0, BG_LAUNCH_PACING_MS - elapsed);
    const navElapsed = Date.now() - lastUserNavAtRef.current;
    const navYieldDelay = Math.max(0, USER_NAV_IDLE_YIELD_MS - navElapsed);
    const delayMs = Math.max(pacingDelay, navYieldDelay);

    const timer = setTimeout(() => {
      if (inFlightPagesRef.current.size >= MAX_AI_CONCURRENCY) return;
      // Re-check user navigation yield so background canvas JPEG downscaling / IndexedDB
      // writes never compete with active panel/page transitions
      if (Date.now() - lastUserNavAtRef.current < USER_NAV_IDLE_YIELD_MS) {
        setQueueTick((t) => t + 1);
        return;
      }
      runPageAnalysis(nextIdx);
      setQueueTick((t) => t + 1);
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    activeComic,
    currentPageIndex,
    isQueuePaused,
    betaTranslationEnabled,
    queueTick,
    runPageAnalysis,
  ]);

  const handleFinishMissingPages = useCallback(() => {
    retryTimersRef.current.forEach((timer) => clearTimeout(timer));
    retryTimersRef.current.clear();
    retryCountsRef.current.clear();
    setPages((prev) =>
      prev.map((p) =>
        p.status === 'error'
          ? {
              ...p,
              status: p.analysis ? ('done' as const) : ('pending' as const),
              errorMessage: undefined,
            }
          : p
      )
    );
    setIsQueuePaused(false);
    setQueueTick((t) => t + 1);
  }, []);

  // Pre-decode next page image in background after current glide finishes for zero-stutter page flips
  useEffect(() => {
    if (!activeComic || pages.length === 0) return;
    const nextPage = pages[currentPageIndex + 1];
    if (!nextPage?.dataUrl) return;
    const timer = setTimeout(() => {
      predecodePageImage(nextPage.dataUrl);
    }, 280);
    return () => clearTimeout(timer);
  }, [activeComic, currentPageIndex, pages]);

  // Debounced reading progress persistence so IndexedDB writes don't compete with panel transitions
  useEffect(() => {
    if (!activeComic) return;
    const timer = setTimeout(() => {
      updateReadingProgress(
        activeComic.id,
        currentPageIndex,
        Math.max(0, activePanelIndex)
      );
    }, 450);
    return () => clearTimeout(timer);
  }, [activeComic, currentPageIndex, activePanelIndex]);

  const currentPage: ComicPage | undefined = pages[currentPageIndex];
  const currentReadingDir: ReadingDirection =
    activeComic?.readingDirection || 'ltr';

  const currentResolvedPanels = useMemo(
    () =>
      resolveTextSafePanels(
        currentPage?.analysis,
        paddingMode,
        currentReadingDir
      ),
    [currentPage?.analysis, paddingMode, currentReadingDir]
  );

  const totalPanelsOnPage = currentResolvedPanels.length;

  const jumpToPage = useCallback(
    (targetIdx: number, startAtLastPanel = false) => {
      markUserNavigated();
      const clamped = Math.max(0, Math.min(pages.length - 1, targetIdx));
      const targetPage = pages[clamped];
      const targetPanels = resolveTextSafePanels(
        targetPage?.analysis,
        paddingMode,
        currentReadingDir
      );

      setCurrentPageIndex(clamped);
      setGridAnchorPage(clamped);
      setGridJumpNonce((n) => n + 1);

      if (startAtLastPanel) {
        setActivePanelIndex(Math.max(0, targetPanels.length - 1));
      } else if (readingMode === 'cinema_zoom' && showFullPageFirst) {
        setActivePanelIndex(-1);
      } else {
        setActivePanelIndex(0);
      }
      setQueueTick((t) => t + 1);
    },
    [pages, paddingMode, currentReadingDir, readingMode, showFullPageFirst]
  );

  // STRICT 1-Click = 1-Whole-Panel Next Navigation (auto-hides HUD for 100% screen height)
  const handleNextPanelOrPage = useCallback(() => {
    markUserNavigated();
    if (readingMode === 'smart_grid') {
      if (currentPageIndex < pages.length - 1) {
        jumpToPage(currentPageIndex + 1, false);
      }
      return;
    }

    // Smoothly auto-hide HUD when stepping through panels in Кино-зум / Планшет PRO
    setHudVisible(false);
    setShowSettingsPopover(false);

    if (currentPage?.analysis && totalPanelsOnPage > 0) {
      if (activePanelIndex < totalPanelsOnPage - 1) {
        setActivePanelIndex((prev) => prev + 1);
        return;
      }
    }

    if (currentPageIndex < pages.length - 1) {
      jumpToPage(currentPageIndex + 1, false);
    }
  }, [
    readingMode,
    currentPage?.analysis,
    totalPanelsOnPage,
    activePanelIndex,
    currentPageIndex,
    pages.length,
    jumpToPage,
  ]);

  // STRICT 1-Click = 1-Whole-Panel Previous Navigation (auto-hides HUD for 100% screen height)
  const handlePrevPanelOrPage = useCallback(() => {
    markUserNavigated();
    if (readingMode === 'smart_grid') {
      if (currentPageIndex > 0) {
        jumpToPage(currentPageIndex - 1, false);
      }
      return;
    }

    // Smoothly auto-hide HUD when stepping through panels in Кино-зум / Планшет PRO
    setHudVisible(false);
    setShowSettingsPopover(false);

    const minIndex =
      readingMode === 'cinema_zoom' && showFullPageFirst ? -1 : 0;

    if (currentPage?.analysis && activePanelIndex > minIndex) {
      setActivePanelIndex((prev) => prev - 1);
      return;
    }

    if (currentPageIndex > 0) {
      jumpToPage(currentPageIndex - 1, true);
    }
  }, [
    readingMode,
    showFullPageFirst,
    currentPage?.analysis,
    activePanelIndex,
    currentPageIndex,
    jumpToPage,
  ]);

  // Cross-device native Fullscreen sync + macOS Safari 350ms animation re-measure
  useEffect(() => {
    const clearRemeasureTimers = () => {
      fullscreenRemeasureTimersRef.current.forEach((t) => clearTimeout(t));
      fullscreenRemeasureTimersRef.current = [];
    };

    const triggerViewportRemeasure = () => {
      window.dispatchEvent(new Event('resize'));
    };

    const handleFullscreenChange = () => {
      const active = getIsNativeFullscreen();
      setIsNativeFullscreen(active);
      if (!active) {
        setIsImmersive(false);
      }

      // Immediately re-measure, plus follow-up re-measures at 150ms & 400ms
      // to handle macOS Safari's ~350ms fullscreen transition animation cleanly.
      clearRemeasureTimers();
      triggerViewportRemeasure();
      fullscreenRemeasureTimersRef.current.push(
        setTimeout(triggerViewportRemeasure, 150),
        setTimeout(triggerViewportRemeasure, 400)
      );
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener(
      'webkitfullscreenchange',
      handleFullscreenChange as EventListener
    );

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener(
        'webkitfullscreenchange',
        handleFullscreenChange as EventListener
      );
      clearRemeasureTimers();
      if (iosToastTimerRef.current) {
        clearTimeout(iosToastTimerRef.current);
        iosToastTimerRef.current = null;
      }
    };
  }, []);

  const toggleImmersiveMode = useCallback((showIosHintIfEligible: boolean) => {
    setIsImmersive((prev) => {
      const next = !prev;
      if (next) {
        setHudVisible(false);
        setShowSettingsPopover(false);
        if (
          showIosHintIfEligible &&
          isRegularIOSSafariTab() &&
          !iosFullscreenToastShownRef.current
        ) {
          iosFullscreenToastShownRef.current = true;
          setShowIosFullscreenToast(true);
          if (iosToastTimerRef.current) {
            clearTimeout(iosToastTimerRef.current);
          }
          iosToastTimerRef.current = setTimeout(() => {
            setShowIosFullscreenToast(false);
          }, 7000);
        }
      } else {
        setHudVisible(true);
      }
      return next;
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const rootEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };

    // 1. Exit native fullscreen if currently active
    if (getIsNativeFullscreen()) {
      try {
        if (typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore exit errors
      }
      setIsImmersive(false);
      return;
    }

    // 2. In standalone PWA mode (iOS Home Screen / Android PWA), toggle Pure Immersion Mode
    if (isStandalonePWA()) {
      toggleImmersiveMode(false);
      return;
    }

    // 3. Try native Fullscreen API first (macOS Safari, Android Chrome, Desktop browsers)
    const canRequestNative =
      typeof rootEl.requestFullscreen === 'function' ||
      typeof rootEl.webkitRequestFullscreen === 'function';

    if (canRequestNative) {
      try {
        if (typeof rootEl.requestFullscreen === 'function') {
          await rootEl.requestFullscreen();
        } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
          await rootEl.webkitRequestFullscreen();
        }
        setHudVisible(false);
        setShowSettingsPopover(false);
        return;
      } catch {
        // Fall through to Pure Immersion Mode fallback (e.g. iOS Safari)
      }
    }

    // 4. Fallback for iPhone / iOS Safari regular tab -> Pure Immersion Mode + one-time hint toast
    toggleImmersiveMode(true);
  }, [toggleImmersiveMode]);

  // Keyboard shortcuts (ArrowRight/Space -> Next, ArrowLeft -> Prev, F -> Fullscreen, H -> HUD toggle)
  useEffect(() => {
    if (!activeComic || showApiKeyModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        handleNextPanelOrPage();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevPanelOrPage();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        if (isImmersive) {
          setIsImmersive(false);
          setHudVisible(true);
        } else {
          setHudVisible((v) => !v);
        }
        setShowSettingsPopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeComic,
    showApiKeyModal,
    isImmersive,
    handleNextPanelOrPage,
    handlePrevPanelOrPage,
    toggleFullscreen,
  ]);

  const handleToggleReadingDirection = async () => {
    if (!activeComic) return;
    const nextDir: ReadingDirection =
      activeComic.readingDirection === 'ltr' ? 'rtl' : 'ltr';
    await updateComicDirection(activeComic.id, nextDir);
    setActiveComic({...activeComic, readingDirection: nextDir});
  };

  const handleCloseToLibrary = async () => {
    clearBackgroundTracking();
    setIsImmersive(false);
    await refreshLibraryList();
    setActiveComic(null);
    setPages([]);
  };

  const toggleFullScreenHud = useCallback(() => {
    if (isImmersive) {
      setIsImmersive(false);
      setHudVisible(true);
      setShowSettingsPopover(false);
      return;
    }
    setHudVisible((v) => !v);
    setShowSettingsPopover(false);
  }, [isImmersive]);

  if (!activeComic || pages.length === 0) {
    return (
      <>
        <LibraryScreen
          comics={comics}
          isExtracting={isExtracting}
          extractionMessage={extractionMessage}
          errorBanner={errorBanner}
          onDismissError={() => setErrorBanner(null)}
          onUploadFiles={handleUploadFiles}
          onOpenComic={openComicById}
          onDeleteComic={handleDeleteComic}
          onLoadDemoComic={handleLoadDemoComic}
          onDownloadDemoCbz={handleDownloadDemoCbz}
          hasApiKey={hasSavedCustomKey}
          isStaticHost={isStaticHost}
          onOpenApiKeyModal={() => setShowApiKeyModal(true)}
        />
        {showApiKeyModal && (
          <ApiKeyModal
            initialValue={customGeminiKeyInput}
            onSave={handleSaveApiKeyFromModal}
            onDismiss={() => setShowApiKeyModal(false)}
          />
        )}
      </>
    );
  }

  const analyzedCount = pages.filter(
    (p) =>
      Boolean(p.analysis) && !isUnverifiedSinglePanelPage(p.index, p.analysis)
  ).length;
  const failedCount = pages.filter((p) => p.status === 'error').length;
  const isAllAnalyzed = analyzedCount >= pages.length;
  const isAnyAnalyzing = analyzingPages.length > 0;
  const isCurrentPageAnalyzing = analyzingPages.includes(currentPageIndex);

  const isCurrentPageUnanalyzed = Boolean(
    currentPage &&
      (!currentPage.analysis ||
        isUnverifiedSinglePanelPage(currentPageIndex, currentPage.analysis))
  );
  const currentPageError =
    currentPage?.status === 'error' ? currentPage.errorMessage : undefined;
  const showForceSliceButton =
    currentPageIndex > 0 &&
    Boolean(currentPage?.analysis) &&
    totalPanelsOnPage === 1 &&
    !isCurrentPageAnalyzing;

  const panelProgressLabel = (() => {
    if (readingMode === 'smart_grid' || !currentPage?.analysis) {
      return `Стр. ${currentPageIndex + 1}/${pages.length}`;
    }
    if (activePanelIndex < 0) {
      return `Стр. ${currentPageIndex + 1}/${pages.length} • Вся стр.`;
    }
    const clampedNum = Math.min(activePanelIndex + 1, totalPanelsOnPage);
    return `Стр. ${currentPageIndex + 1}/${pages.length} • Кадр ${clampedNum}/${totalPanelsOnPage}`;
  })();

  const compactCornerLabel = (() => {
    if (
      readingMode !== 'smart_grid' &&
      currentPage?.analysis &&
      activePanelIndex >= 0
    ) {
      const clampedNum = Math.min(activePanelIndex + 1, totalPanelsOnPage);
      return `Стр. ${currentPageIndex + 1} • Кадр ${clampedNum}/${totalPanelsOnPage}`;
    }
    return `Стр. ${currentPageIndex + 1}/${pages.length}`;
  })();

  const activePresetId = getActivePresetId(panelSizeSettings);
  const isFullscreenActive = isNativeFullscreen || isImmersive;

  return (
    <div className="fixed inset-0 w-full h-[100dvh] bg-[#09090D] text-[#F4F4F6] overflow-hidden select-none">
      {/* 1. FULL-VIEWPORT READING STAGE (100% of screen behind floating HUD) */}
      {readingMode === 'tablet_pro' && currentPage && (
        <TabletProView
          page={currentPage}
          activePanelIndex={Math.max(0, activePanelIndex)}
          panelSizeSettings={panelSizeSettings}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          betaTranslationEnabled={betaTranslationEnabled}
          fontScaleMultiplier={fontScaleMultiplier}
          onSelectPanelIndex={(idx) => {
            markUserNavigated();
            setActivePanelIndex(idx);
            setHudVisible(false);
            setShowSettingsPopover(false);
          }}
          onNextPanel={handleNextPanelOrPage}
          onPrevPanel={handlePrevPanelOrPage}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {readingMode === 'smart_grid' && (
        <SmartGridView
          pages={pages}
          anchorPageIndex={gridAnchorPage}
          jumpNonce={gridJumpNonce}
          maxPanelFill={panelSizeSettings.maxPanelHeight}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          betaTranslationEnabled={betaTranslationEnabled}
          fontScaleMultiplier={fontScaleMultiplier}
          onVisiblePageChange={(idx) => {
            setCurrentPageIndex((prev) => (prev === idx ? prev : idx));
          }}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {readingMode === 'cinema_zoom' && currentPage && (
        <CinemaZoomView
          page={currentPage}
          activePanelIndex={activePanelIndex}
          panelSizeSettings={panelSizeSettings}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          betaTranslationEnabled={betaTranslationEnabled}
          fontScaleMultiplier={fontScaleMultiplier}
          onNextPanel={handleNextPanelOrPage}
          onPrevPanel={handlePrevPanelOrPage}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {/* 2. NON-OVERLAPPING AI GEOMETRY STATUS / ERROR PILL (Only when current page is analyzing or errored) */}
      {(isCurrentPageUnanalyzed || isCurrentPageAnalyzing || Boolean(currentPageError)) &&
        readingMode !== 'smart_grid' && (
          <div
            className={`fixed left-1/2 -translate-x-1/2 z-30 transition-all duration-200 max-w-[92vw] ${
              hudVisible ? 'top-12 mt-safe' : 'top-2.5 mt-safe'
            }`}
          >
            {currentPageError && !isCurrentPageAnalyzing ? (
              <div className="px-3 py-1.5 rounded-xl bg-rose-950/95 border border-rose-500/50 text-rose-100 text-xs flex items-center gap-2 shadow-2xl">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate max-w-[200px] sm:max-w-xs">
                  {currentPageError}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsQueuePaused(false);
                    runPageAnalysis(currentPageIndex, {forceReanalyze: true});
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#09090D] font-bold text-xs shrink-0 cursor-pointer"
                >
                  Повторить
                </button>
              </div>
            ) : (
              <div className="px-3 py-1 rounded-full bg-[#0B0B10]/92 border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 shadow-xl whitespace-nowrap">
                <RefreshCw className="w-3 h-3 animate-spin text-amber-400" />
                <span>
                  {betaTranslationEnabled
                    ? `ИИ разбирает и переводит стр. ${currentPageIndex + 1}...`
                    : `ИИ нарезает кадры стр. ${currentPageIndex + 1}...`}
                </span>
              </div>
            )}
          </div>
        )}

      {/* 2b. UNOBTRUSIVE FORCE-SLICE BUTTON ON NON-COVER 1/1 PAGES */}
      {showForceSliceButton && !isImmersive && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setIsQueuePaused(false);
            runPageAnalysis(currentPageIndex, {
              forceReanalyze: true,
              forceSlice: true,
            });
          }}
          className={`fixed left-3 z-30 mb-safe px-2.5 py-1.5 rounded-lg bg-[#14141F]/92 hover:bg-[#1E1E2E] border border-amber-400/35 hover:border-amber-400/70 text-[11px] font-semibold text-amber-300 flex items-center gap-1.5 shadow-xl transition-opacity duration-200 cursor-pointer ${
            hudVisible ? 'bottom-12' : 'bottom-3'
          }`}
          title="Принудительно разбить страницу на отдельные кадры"
        >
          <Scissors className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Нарезать принудительно</span>
        </button>
      )}

      {/* 2c. ONE-TIME iOS SAFARI FULLSCREEN HINT TOAST */}
      {showIosFullscreenToast && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 mb-safe max-w-[92vw] sm:max-w-md px-3.5 py-2.5 rounded-2xl bg-[#14141F]/96 border border-amber-400/35 text-xs text-slate-100 shadow-2xl flex items-center gap-2.5"
        >
          <span className="leading-snug">
            На iPhone для полного экрана без панели Safari:{' '}
            <strong className="text-amber-300">Поделиться → На экран «Домой»</strong>
          </span>
          <button
            onClick={() => setShowIosFullscreenToast(false)}
            aria-label="Закрыть подсказку"
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3. TINY TRANSLUCENT CORNER PILL WHEN HUD IS HIDDEN (Hidden in Pure Immersion Mode) */}
      {!hudVisible && !isImmersive && (
        <div
          style={{
            top: 'max(18px, calc(env(safe-area-inset-top, 0px) + 10px))',
          }}
          className="fixed right-3 z-40 flex items-center gap-1.5"
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              setHudVisible(true);
            }}
            className="px-2.5 py-1 rounded-full bg-[#0B0B10]/90 hover:bg-[#14141F] border border-white/15 text-[11px] font-mono-num font-semibold text-amber-300 shadow-lg cursor-pointer"
            title="Показать панель управления (H)"
          >
            {compactCornerLabel}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setHudVisible(true);
              setSettingsTab('size');
              setShowSettingsPopover(true);
            }}
            className="px-2.5 py-1 rounded-full bg-[#0B0B10]/92 hover:bg-[#14141F] border border-amber-400/40 text-[11px] font-bold text-amber-300 flex items-center gap-1 shadow-lg cursor-pointer"
            title="Открыть настройки размера кадра"
          >
            <Settings className="w-3 h-3 text-amber-400" />
            <span>Размер</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              void toggleFullscreen();
            }}
            className={`h-6 w-7 rounded-full border flex items-center justify-center shadow-lg transition-colors cursor-pointer ${
              isFullscreenActive
                ? 'bg-amber-400 text-[#09090D] border-amber-300'
                : 'bg-[#0B0B10]/92 hover:bg-[#14141F] border-white/20 text-slate-200 hover:text-amber-300'
            }`}
            title={
              isFullscreenActive
                ? 'Выйти из полного экрана (F)'
                : 'На весь экран (F)'
            }
            aria-label={
              isFullscreenActive ? 'Выйти из полного экрана' : 'На весь экран'
            }
          >
            {isFullscreenActive ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}

      {/* 4. ULTRA-SLIM AUTO-HIDING FLOATING TOP HUD */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 pt-safe px-2.5 sm:px-4 py-1 bg-[#0B0B10]/94 border-b border-white/10 transition-transform transition-opacity duration-200 ${
          hudVisible
            ? 'translate-y-0 opacity-100'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-1.5 h-9">
          {/* Left: Back to Library */}
          <button
            onClick={handleCloseToLibrary}
            className="h-8 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1.5 text-xs font-semibold text-slate-200 transition-colors cursor-pointer shrink-0"
            title="Назад в библиотеку"
          >
            <ArrowLeft className="w-4 h-4 text-amber-400" />
            <span className="hidden md:inline">Библиотека</span>
          </button>

          {/* Center: 3 Tablet-Optimized Reading Modes */}
          <div className="flex items-center bg-[#14141F] p-0.5 rounded-lg border border-white/10 shrink-0">
            <button
              onClick={() => {
                setReadingMode('tablet_pro');
                setActivePanelIndex((p) => Math.max(0, p));
              }}
              className={`h-7 px-2 sm:px-3 text-[11px] sm:text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap ${
                readingMode === 'tablet_pro'
                  ? 'bg-amber-400 text-[#09090D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <span className="sm:hidden">PRO</span>
              <span className="hidden sm:inline">Планшет PRO</span>
            </button>
            <button
              onClick={() => {
                setReadingMode('smart_grid');
                setGridAnchorPage(currentPageIndex);
                setGridJumpNonce((n) => n + 1);
              }}
              className={`h-7 px-2 sm:px-3 text-[11px] sm:text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap ${
                readingMode === 'smart_grid'
                  ? 'bg-amber-400 text-[#09090D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <span className="sm:hidden">Сетка</span>
              <span className="hidden sm:inline">Умная сетка</span>
            </button>
            <button
              onClick={() => {
                setReadingMode('cinema_zoom');
                setActivePanelIndex(showFullPageFirst ? -1 : Math.max(0, activePanelIndex));
              }}
              className={`h-7 px-2 sm:px-3 text-[11px] sm:text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap ${
                readingMode === 'cinema_zoom'
                  ? 'bg-amber-400 text-[#09090D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <span className="sm:hidden">Кино</span>
              <span className="hidden sm:inline">Кино-зум</span>
            </button>
          </div>

          {/* Right: [ИИ: X/N] Progress Badge + [⛶] Fullscreen + [Размер / ⚙️] Settings */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                setSettingsTab('more');
                setShowSettingsPopover((v) => !v);
              }}
              className={`hidden md:flex h-7 px-2 rounded-lg border text-[11px] font-mono-num font-semibold items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                failedCount > 0 && !isAnyAnalyzing
                  ? 'bg-rose-500/15 border-rose-400/40 text-rose-200 hover:bg-rose-500/25'
                  : isAllAnalyzed
                    ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/20'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
              title="Статус фонового анализа всего выпуска"
            >
              {isAnyAnalyzing ? (
                <RefreshCw className="w-3 h-3 animate-spin text-amber-400 shrink-0" />
              ) : isAllAnalyzed ? (
                <Check className="w-3 h-3 text-emerald-400 shrink-0" />
              ) : failedCount > 0 ? (
                <AlertCircle className="w-3 h-3 text-rose-400 shrink-0" />
              ) : null}
              <span>
                ИИ:{' '}
                <strong
                  className={
                    isAllAnalyzed ? 'text-emerald-300' : 'text-amber-400'
                  }
                >
                  {analyzedCount}
                </strong>
                /{pages.length}
              </span>
            </button>

            <button
              onClick={() => {
                void toggleFullscreen();
              }}
              className={`h-8 w-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer shrink-0 ${
                isFullscreenActive
                  ? 'bg-amber-400 text-[#09090D] border-amber-300'
                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
              }`}
              title={
                isFullscreenActive
                  ? 'Выйти из полного экрана (F)'
                  : 'На весь экран (F)'
              }
              aria-label={
                isFullscreenActive ? 'Выйти из полного экрана' : 'На весь экран'
              }
            >
              {isFullscreenActive ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              onClick={() => {
                setSettingsTab('size');
                setShowSettingsPopover((v) => !v);
              }}
              className={`h-8 px-2.5 flex items-center justify-center gap-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                showSettingsPopover
                  ? 'bg-amber-400 text-[#09090D] border-amber-300'
                  : 'bg-white/10 hover:bg-white/15 text-amber-300 border-amber-400/35'
              }`}
              title="Настройки размера кадра и чтения"
              aria-label="Размер и настройки"
            >
              <Settings className="w-3.5 h-3.5 shrink-0" />
              <span>Размер</span>
            </button>
          </div>
        </div>
      </header>

      {/* 5. TRANSLUCENT BOTTOM LIVE-PREVIEW SETTINGS SHEET («Настройки размера» — NO full-screen backdrop!) */}
      {hudVisible && showSettingsPopover && (
        <div
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          className="fixed bottom-11 left-1/2 -translate-x-1/2 z-50 mb-safe w-[96vw] max-w-2xl max-h-[34dvh] overflow-y-auto rounded-2xl bg-[#121218]/96 border border-white/15 px-3.5 py-2.5 shadow-[0_-10px_40px_rgba(0,0,0,0.85)] space-y-2.5 text-xs"
        >
          {/* Compact Header Row: Title + [Размер | Ещё] Tabs + Close */}
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
            <div className="flex items-center gap-2">
              <span className="font-bold text-white text-xs sm:text-sm whitespace-nowrap">
                Настройки размера
              </span>
              <div className="flex items-center bg-[#09090D]/90 p-0.5 rounded-lg border border-white/10">
                <button
                  onClick={() => setSettingsTab('size')}
                  className={`px-2.5 py-1 rounded-md font-bold text-[11px] transition-colors cursor-pointer ${
                    settingsTab === 'size'
                      ? 'bg-amber-400 text-[#09090D]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Размер
                </button>
                <button
                  onClick={() => setSettingsTab('more')}
                  className={`px-2.5 py-1 rounded-md font-bold text-[11px] transition-colors cursor-pointer flex items-center gap-1 ${
                    settingsTab === 'more'
                      ? 'bg-amber-400 text-[#09090D]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <span>Ещё</span>
                  <span className="font-mono-num opacity-80">
                    ({analyzedCount}/{pages.length})
                  </span>
                </button>
              </div>
            </div>

            <button
              onClick={() => setShowSettingsPopover(false)}
              className="w-6 h-6 rounded-md bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
              title="Закрыть настройки"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {settingsTab === 'size' ? (
            <div className="space-y-2.5">
              {/* 1. 3 Quick Presets row: Книжный (50%/1.60x) | Комфорт (58%/1.85x) | Крупно (74%/2.15x) */}
              <div className="grid grid-cols-3 gap-1.5 bg-[#09090D]/80 p-1 rounded-xl border border-white/10">
                {(['book', 'comfort', 'large'] as const).map((presetId) => {
                  const preset = PANEL_SIZE_PRESETS[presetId];
                  const isActive = activePresetId === presetId;
                  return (
                    <button
                      key={presetId}
                      onClick={() => applyPreset(presetId)}
                      className={`py-1.5 px-2 rounded-lg font-bold text-[11px] sm:text-xs transition-all cursor-pointer flex items-center justify-center gap-1 ${
                        isActive
                          ? 'bg-amber-400 text-[#09090D] shadow-md'
                          : 'text-slate-300 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      <span>{preset.label}</span>
                      <span
                        className={`text-[10px] font-mono-num ${
                          isActive ? 'text-[#09090D]/80' : 'text-slate-400'
                        }`}
                      >
                        {preset.maxPanelHeight}% • {preset.maxZoomFactor.toFixed(2)}×
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* 2 & 3. Two-column responsive sliders for Макс. высота кадра (40%..88%) & Макс. зум мелких кадров (1.30x..2.40x) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Slider 1: Макс. высота кадра */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold text-[11px]">
                      Макс. высота кадра
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono-num font-bold text-[11px]">
                      {panelSizeSettings.maxPanelHeight}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={88}
                    step={1}
                    value={panelSizeSettings.maxPanelHeight}
                    onChange={(e) =>
                      updatePanelSizeSettings({
                        maxPanelHeight: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
                  />
                </div>

                {/* Slider 2: Макс. зум мелких кадров */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold text-[11px]">
                      Макс. зум мелких кадров
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono-num font-bold text-[11px]">
                      {panelSizeSettings.maxZoomFactor.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.3}
                    max={2.4}
                    step={0.05}
                    value={panelSizeSettings.maxZoomFactor}
                    onChange={(e) =>
                      updatePanelSizeSettings({
                        maxZoomFactor: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
                  />
                </div>
              </div>

              {/* 4 & 5. Two-column row: Увеличивать мелкие пузыри на месте (toggle + scale slider 1.15x..1.65x) & Затемнение фона (0%..95%) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Toggle + Slider 3: Увеличивать мелкие пузыри на месте */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-slate-200 font-semibold text-[11px] truncate">
                      Увеличивать мелкие пузыри на месте
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {panelSizeSettings.inPlaceBubblePopEnabled && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono-num font-bold text-[11px]">
                          {panelSizeSettings.inPlaceBubbleScale.toFixed(2)}×
                        </span>
                      )}
                      <button
                        onClick={() =>
                          updatePanelSizeSettings({
                            inPlaceBubblePopEnabled:
                              !panelSizeSettings.inPlaceBubblePopEnabled,
                          })
                        }
                        className={`px-2 py-0.5 rounded-md font-bold text-[11px] cursor-pointer ${
                          panelSizeSettings.inPlaceBubblePopEnabled
                            ? 'bg-amber-400 text-[#09090D]'
                            : 'bg-white/10 text-slate-300'
                        }`}
                      >
                        {panelSizeSettings.inPlaceBubblePopEnabled
                          ? 'Вкл'
                          : 'Выкл'}
                      </button>
                    </div>
                  </div>
                  {panelSizeSettings.inPlaceBubblePopEnabled && (
                    <div className="flex items-center gap-2 pt-0.5">
                      <span className="text-[10px] text-slate-400 whitespace-nowrap">
                        Масштаб пузырей (зажать — скрыть):
                      </span>
                      <input
                        type="range"
                        min={1.15}
                        max={1.65}
                        step={0.01}
                        value={panelSizeSettings.inPlaceBubbleScale}
                        onChange={(e) =>
                          updatePanelSizeSettings({
                            inPlaceBubbleScale: Number(e.target.value),
                          })
                        }
                        className="flex-1 accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
                      />
                    </div>
                  )}
                </div>

                {/* Slider 4: Затемнение фона */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold text-[11px]">
                      Затемнение фона
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono-num font-bold text-[11px]">
                      {panelSizeSettings.spotlightDimOpacity}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={95}
                    step={1}
                    value={panelSizeSettings.spotlightDimOpacity}
                    onChange={(e) =>
                      updatePanelSizeSettings({
                        spotlightDimOpacity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
                  />
                </div>
              </div>
            </div>
          ) : (
            /* Second compact tab «Ещё»: existing utility controls */
            <div className="space-y-2.5 pt-0.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {/* Запас вокруг текста */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    Запас вокруг текста:
                  </span>
                  <div className="flex items-center bg-[#09090D] p-0.5 rounded-lg border border-white/10">
                    <button
                      onClick={() => setPaddingMode('normal')}
                      className={`px-2 py-0.5 rounded font-bold text-[11px] cursor-pointer ${
                        paddingMode === 'normal'
                          ? 'bg-amber-400 text-[#09090D]'
                          : 'text-slate-300'
                      }`}
                    >
                      Обычный
                    </button>
                    <button
                      onClick={() => setPaddingMode('extra')}
                      className={`px-2 py-0.5 rounded font-bold text-[11px] cursor-pointer ${
                        paddingMode === 'extra'
                          ? 'bg-amber-400 text-[#09090D]'
                          : 'text-slate-300'
                      }`}
                    >
                      +Запас
                    </button>
                  </div>
                </div>

                {/* Направление чтения */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    Направление чтения:
                  </span>
                  <button
                    onClick={handleToggleReadingDirection}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                  >
                    {currentReadingDir === 'rtl'
                      ? 'Манга (←)'
                      : 'Западный (→)'}
                  </button>
                </div>

                {/* Показывать всю страницу сначала */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    Вся страница сначала:
                  </span>
                  <button
                    onClick={() => setShowFullPageFirst((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg font-bold text-[11px] shrink-0 cursor-pointer ${
                      showFullPageFirst
                        ? 'bg-amber-400 text-[#09090D]'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {showFullPageFirst ? 'Вкл' : 'Выкл'}
                  </button>
                </div>
              </div>

              {/* ИИ прогресс / Доделать пропущенные / Пересканировать страницу / Перевод RU (бета) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 text-slate-300 font-mono-num text-[11px]">
                    {isAnyAnalyzing && (
                      <RefreshCw className="w-3 h-3 animate-spin text-amber-400 shrink-0" />
                    )}
                    <span>
                      ИИ прогресс:{' '}
                      <strong
                        className={
                          isAllAnalyzed ? 'text-emerald-400' : 'text-amber-400'
                        }
                      >
                        {analyzedCount}
                      </strong>
                      /{pages.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {!isAllAnalyzed && (
                      <button
                        onClick={() => {
                          setIsQueuePaused((p) => !p);
                          setQueueTick((t) => t + 1);
                        }}
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                      >
                        {isQueuePaused ? (
                          <>
                            <Play className="w-3 h-3 text-amber-400" />
                            <span>Продолжить</span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-3 h-3 text-amber-400" />
                            <span>Пауза</span>
                          </>
                        )}
                      </button>
                    )}

                    {(!isAllAnalyzed || failedCount > 0) && (
                      <button
                        onClick={handleFinishMissingPages}
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 font-semibold text-[11px] cursor-pointer"
                      >
                        Доделать пропущенные
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setIsQueuePaused(false);
                        runPageAnalysis(currentPageIndex, {
                          forceReanalyze: true,
                        });
                      }}
                      disabled={isCurrentPageAnalyzing}
                      className="px-2 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-50 border border-amber-400/40 text-amber-300 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${
                          isCurrentPageAnalyzing ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Пересканировать стр. {currentPageIndex + 1}</span>
                    </button>
                  </div>
                </div>

                {/* Перевод RU (бета) */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className="text-slate-200 font-semibold text-[11px] whitespace-nowrap">
                      Перевод RU (бета):
                    </span>
                    {betaTranslationEnabled && (
                      <input
                        type="range"
                        min={0.75}
                        max={1.45}
                        step={0.05}
                        value={fontScaleMultiplier}
                        onChange={(e) =>
                          setFontScaleMultiplier(Number(e.target.value))
                        }
                        title="Размер шрифта перевода"
                        className="flex-1 accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
                      />
                    )}
                  </div>
                  <button
                    onClick={() => {
                      const nextVal = !betaTranslationEnabled;
                      setBetaTranslationEnabled(nextVal);
                      if (
                        nextVal &&
                        currentPage &&
                        !currentPage.analysis?.has_translation
                      ) {
                        runPageAnalysis(currentPageIndex, {
                          forceReanalyze: true,
                          overrideTranslation: true,
                        });
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg font-bold text-[11px] shrink-0 cursor-pointer ${
                      betaTranslationEnabled
                        ? 'bg-amber-400 text-[#09090D]'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {betaTranslationEnabled ? 'Вкл' : 'Выкл'}
                  </button>
                </div>
              </div>

              {/* Свой Gemini API Key (опционально — для бесплатного статического хостинга) */}
              <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-slate-200 font-semibold text-[11px] whitespace-nowrap">
                    Свой Gemini API Key (опционально):
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
                      hasSavedCustomKey
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                        : 'bg-white/5 text-slate-400 border border-white/10'
                    }`}
                  >
                    {hasSavedCustomKey
                      ? 'Прямой режим (браузер)'
                      : isStaticHost
                        ? 'Нужен API ключ'
                        : 'Сервер /api'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                  <input
                    type="password"
                    value={customGeminiKeyInput}
                    onChange={(e) => setCustomGeminiKeyInput(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder="AIza... (оставьте пустым для /api)"
                    autoComplete="off"
                    className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-[#121218] border border-white/15 focus:border-amber-400/60 focus:outline-none text-[11px] text-slate-100 placeholder:text-slate-500"
                  />
                  <button
                    onClick={() => {
                      const trimmed = customGeminiKeyInput.trim();
                      setCustomGeminiApiKey(trimmed);
                      setHasSavedCustomKey(Boolean(trimmed));
                      setQueueTick((t) => t + 1);
                    }}
                    className="h-7 px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#09090D] font-bold text-[11px] shrink-0 cursor-pointer"
                  >
                    Сохранить
                  </button>
                  {hasSavedCustomKey && (
                    <button
                      onClick={() => {
                        setCustomGeminiKeyInput('');
                        setCustomGeminiApiKey('');
                        setHasSavedCustomKey(false);
                        setQueueTick((t) => t + 1);
                      }}
                      className="h-7 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-slate-300 font-semibold text-[11px] shrink-0 cursor-pointer"
                      title="Сбросить ключ и вернуться на сервер /api"
                    >
                      Сброс
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. ULTRA-SLIM AUTO-HIDING FLOATING BOTTOM HUD */}
      <footer
        className={`fixed bottom-0 left-0 right-0 z-40 pb-safe px-2.5 sm:px-4 py-1 bg-[#0B0B10]/94 border-t border-white/10 transition-transform transition-opacity duration-200 ${
          hudVisible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-4xl mx-auto flex items-center gap-2 sm:gap-3 h-8">
          <button
            onClick={handlePrevPanelOrPage}
            disabled={
              currentPageIndex === 0 &&
              (readingMode === 'smart_grid' ||
                activePanelIndex <=
                  (showFullPageFirst && readingMode === 'cinema_zoom' ? -1 : 0))
            }
            className="h-8 w-8 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center text-slate-200 shrink-0 cursor-pointer"
            aria-label="Назад"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span className="text-[11px] sm:text-xs font-mono-num font-semibold text-slate-200 whitespace-nowrap shrink-0">
            {panelProgressLabel}
          </span>

          <input
            type="range"
            min={0}
            max={Math.max(0, pages.length - 1)}
            value={currentPageIndex}
            onChange={(e) => {
              jumpToPage(Number(e.target.value), false);
            }}
            aria-label="Полоса прокрутки страниц"
            className="flex-1 min-w-[60px] accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
          />

          <button
            onClick={handleNextPanelOrPage}
            disabled={
              currentPageIndex >= pages.length - 1 &&
              (readingMode === 'smart_grid' ||
                activePanelIndex >= Math.max(0, totalPanelsOnPage - 1))
            }
            className="h-8 w-8 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-30 text-[#09090D] flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Вперёд"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </footer>
    </div>
  );
}
