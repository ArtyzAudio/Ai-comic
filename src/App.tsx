import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {
  CinemaTransitionStyle,
  ComicMeta,
  ComicPage,
  PaddingMode,
  PanelFocusMode,
  ReadingDirection,
  ReadingMode,
  TransitionSpeed,
} from './types/comic';
import {
  buildComicId,
  buildComixAnalysisExport,
  clearComicAnalyses,
  deleteComic,
  getAllComics,
  getComicMeta,
  getComicPages,
  parseAndValidateComixJson,
  saveBatchPageAnalyses,
  saveNewComic,
  savePageAnalysis,
  updateComicDirection,
  updateReadingProgress,
} from './services/storage';
import {extractFilesToPages} from './services/archiveExtractor';
import {
  analyzeComicPageWithGemini,
  analyzePageBatch,
  type AiAccuracyMode,
  type AiProvider,
  type BatchPageInput,
  CURRENT_ANALYSIS_VERSION,
  FREE_TIER_MIN_INTERVAL_MS,
  FREE_TIER_ROLLING_WINDOW_PAGES,
  type GeminiRatePlan,
  getAiAccuracyMode,
  getAiProvider,
  getCustomGeminiApiKey,
  getCustomOpenAiApiKey,
  getFirstConfiguredRemoteAiProvider,
  getGeminiFreeTierCooldownRemainingMs,
  getGeminiRatePlan,
  getLastPanelStoryBeat,
  hasAnyConfiguredAiKey,
  isStaticHostingEnvironment,
  isUnverifiedSinglePanelPage,
  MAX_GEMINI_BATCH_SIZE,
  setAiAccuracyMode,
  setAiProvider,
  setCustomGeminiApiKey,
  setCustomOpenAiApiKey,
  setGeminiRatePlan,
} from './services/aiAnalyzer';
import {
  isPuterSignedIn,
  signInWithPuter,
  signOutPuter,
} from './services/puterAuth';
import {
  completeOpenRouterOAuthIfPresent,
  getCustomOpenRouterApiKey,
  setCustomOpenRouterApiKey,
  startOpenRouterOAuth,
} from './services/openRouterAuth';
import {resolveTextSafePanels} from './services/panelGeometry';
import {
  getPageNaturalDimensions,
  predecodePageImage,
} from './services/panelCropper';
import {
  computePanelFocusStops,
  getActivePresetId,
  loadSavedPanelSizeSettings,
  loadSavedReaderRegime,
  PANEL_SIZE_PRESETS,
  savePanelSizeSettings,
  saveReaderRegime,
  type PanelSizePresetId,
  type PanelSizeSettings,
  type ReaderRegimeSettings,
} from './services/cameraEngine';
import {exportComicAsCbzBlob, generateDemoComicData} from './services/demoComic';
import {LibraryScreen} from './components/LibraryScreen';
import {ApiKeyModal} from './components/ApiKeyModal';
import {TabletProView} from './components/TabletProView';
import {SmartGridView} from './components/SmartGridView';
import {CinemaZoomView} from './components/CinemaZoomView';
import {SoftStageView} from './components/SoftStageView';
import {FullPageView} from './components/FullPageView';
import {
  getTranslations,
  loadSavedLanguage,
  saveLanguage,
  type AppLanguage,
} from './i18n';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileDown,
  FileUp,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Settings,
  Wifi,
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
  const [lang, setLang] = useState<AppLanguage>(loadSavedLanguage);
  const tr = useMemo(() => getTranslations(lang), [lang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const handleChangeLanguage = useCallback((nextLang: AppLanguage) => {
    setLang(nextLang);
    saveLanguage(nextLang);
  }, []);

  const [comics, setComics] = useState<ComicMeta[]>([]);
  const [activeComic, setActiveComic] = useState<ComicMeta | null>(null);
  const [pages, setPages] = useState<ComicPage[]>([]);

  // Extraction & Library error states
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionMessage, setExtractionMessage] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Persisted Reader Mode, Transition Regime, Speed, and Full-Page Spread settings
  const [readerRegime, setReaderRegime] = useState<ReaderRegimeSettings>(
    loadSavedReaderRegime
  );
  const readingMode = readerRegime.readingMode;

  const updateReaderRegime = useCallback(
    (patch: Partial<ReaderRegimeSettings>) => {
      setReaderRegime((prev) => {
        const next = {...prev, ...patch};
        saveReaderRegime(next);
        return next;
      });
    },
    []
  );

  const setReadingMode = useCallback(
    (mode: ReadingMode) => {
      updateReaderRegime({readingMode: mode});
    },
    [updateReaderRegime]
  );

  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [activePanelIndex, setActivePanelIndex] = useState(0); // -1 = full page overview in Cinema Zoom
  const [activeFocusIndex, setActiveFocusIndex] = useState(0); // 0..M-1 = dialogue-cluster focus stop inside tall panel
  const [viewportDims, setViewportDims] = useState<{w: number; h: number}>(
    () => ({
      w: typeof window !== 'undefined' ? window.innerWidth : 1280,
      h: typeof window !== 'undefined' ? window.innerHeight : 800,
    })
  );
  const [currentPageDims, setCurrentPageDims] = useState<{
    w: number;
    h: number;
  }>({w: 1200, h: 1800});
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
  const fullscreenRemeasureTimersRef = useRef<
    Array<ReturnType<typeof setTimeout>>
  >([]);
  const [showSettingsPopover, setShowSettingsPopover] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'regime' | 'size' | 'more'>(
    'regime'
  );
  const [paddingMode, setPaddingMode] = useState<PaddingMode>('normal');
  const [peekFullPage, setPeekFullPage] = useState(false);
  const showFullPageFirst = readerRegime.showFullPageFirst;
  /** Live-Preview Height-Anchored Constant-Letter-Size Settings */
  const [panelSizeSettings, setPanelSizeSettings] = useState<PanelSizeSettings>(
    loadSavedPanelSizeSettings
  );
  /** Optional browser-side AI Provider & API keys (for 100% free static hosting without Node.js backend) */
  const isStaticHost = useMemo(() => isStaticHostingEnvironment(), []);
  const [aiProvider, setAiProviderState] = useState<AiProvider>(getAiProvider);
  const [aiAccuracyMode, setAiAccuracyModeState] =
    useState<AiAccuracyMode>(getAiAccuracyMode);
  const [geminiRatePlan, setGeminiRatePlanState] =
    useState<GeminiRatePlan>(getGeminiRatePlan);
  const [fullComicUnlocked, setFullComicUnlocked] = useState<boolean>(false);
  const [showDailyQuotaBanner, setShowDailyQuotaBanner] =
    useState<boolean>(false);
  const [customGeminiKeyInput, setCustomGeminiKeyInput] = useState<string>(
    getCustomGeminiApiKey
  );
  const [hasSavedCustomKey, setHasSavedCustomKey] = useState<boolean>(() =>
    Boolean(getCustomGeminiApiKey())
  );
  const [customOpenAiKeyInput, setCustomOpenAiKeyInput] = useState<string>(
    getCustomOpenAiApiKey
  );
  const [hasSavedOpenAiKey, setHasSavedOpenAiKey] = useState<boolean>(() =>
    Boolean(getCustomOpenAiApiKey())
  );
  const [customOpenRouterKeyInput, setCustomOpenRouterKeyInput] =
    useState<string>(getCustomOpenRouterApiKey);
  const [hasSavedOpenRouterKey, setHasSavedOpenRouterKey] = useState<boolean>(
    () => Boolean(getCustomOpenRouterApiKey())
  );
  const [puterSignedIn, setPuterSignedIn] = useState<boolean>(() =>
    isPuterSignedIn()
  );
  const [oauthToast, setOauthToast] = useState<string | null>(null);
  const comixJsonInputRef = useRef<HTMLInputElement | null>(null);
  const comixToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showComixToast = useCallback((message: string) => {
    setOauthToast(message);
    if (comixToastTimerRef.current) {
      clearTimeout(comixToastTimerRef.current);
    }
    comixToastTimerRef.current = setTimeout(() => {
      setOauthToast(null);
    }, 5000);
  }, []);
  const [fallbackWarningToast, setFallbackWarningToast] = useState<
    string | null
  >(null);
  const fallbackToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const analysisResetEpochRef = useRef<number>(0);
  const [showApiKeyModal, setShowApiKeyModal] = useState<boolean>(
    () => isStaticHostingEnvironment() && !hasAnyConfiguredAiKey()
  );

  // Check on mount for OpenRouter PKCE OAuth callback (`?code=...`)
  useEffect(() => {
    let active = true;
    completeOpenRouterOAuthIfPresent().then((res) => {
      if (!active) return;
      if (res.connected) {
        const savedKey = getCustomOpenRouterApiKey();
        setCustomOpenRouterKeyInput(savedKey);
        setHasSavedOpenRouterKey(Boolean(savedKey));
        setAiProvider('openrouter');
        setAiProviderState('openrouter');
        setShowApiKeyModal(false);
        setQueueTick((t) => t + 1);
        setOauthToast(tr.openRouterOAuthSuccessToast);
        window.setTimeout(() => setOauthToast(null), 5000);
      } else if (res.error) {
        setErrorBanner(res.error);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-check Puter sign-in status once async Puter SDK finishes loading
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const signed = isPuterSignedIn();
      setPuterSignedIn(signed);
      if (signed) {
        setShowApiKeyModal((prev) =>
          prev && hasAnyConfiguredAiKey() ? false : prev
        );
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, []);

  const hasActiveProviderKey =
    aiProvider === 'local'
      ? true
      : aiProvider === 'puter'
        ? puterSignedIn
        : aiProvider === 'openrouter'
          ? hasSavedOpenRouterKey
          : aiProvider === 'openai'
            ? hasSavedOpenAiKey
            : hasSavedCustomKey;

  const handleSaveApiKeyFromModal = useCallback(
    (payload: {
      provider: AiProvider;
      geminiKey: string;
      openAiKey: string;
      openRouterKey: string;
    }) => {
      setAiProvider(payload.provider);
      setAiProviderState(payload.provider);
      setCustomGeminiApiKey(payload.geminiKey);
      setCustomGeminiKeyInput(payload.geminiKey);
      setHasSavedCustomKey(Boolean(payload.geminiKey));
      setCustomOpenAiApiKey(payload.openAiKey);
      setCustomOpenAiKeyInput(payload.openAiKey);
      setHasSavedOpenAiKey(Boolean(payload.openAiKey));
      setCustomOpenRouterApiKey(payload.openRouterKey);
      setCustomOpenRouterKeyInput(payload.openRouterKey);
      setHasSavedOpenRouterKey(Boolean(payload.openRouterKey));
      setPuterSignedIn(isPuterSignedIn());
      setShowApiKeyModal(false);
      setQueueTick((t) => t + 1);
    },
    []
  );

  const handleSwitchAiProvider = useCallback(
    (nextProvider: AiProvider) => {
      setAiProvider(nextProvider);
      setAiProviderState(nextProvider);
      if (nextProvider === 'local') {
        setQueueTick((t) => t + 1);
      } else if (nextProvider === 'puter' && !isPuterSignedIn()) {
        setShowApiKeyModal(true);
      } else if (nextProvider === 'openrouter' && !hasSavedOpenRouterKey) {
        setShowApiKeyModal(true);
      } else if (nextProvider === 'openai' && !hasSavedOpenAiKey) {
        setShowApiKeyModal(true);
      } else if (nextProvider === 'gemini' && isStaticHost && !hasSavedCustomKey) {
        setShowApiKeyModal(true);
      } else {
        setQueueTick((t) => t + 1);
      }
    },
    [hasSavedOpenRouterKey, hasSavedOpenAiKey, hasSavedCustomKey, isStaticHost]
  );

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

  const updatePanelSizeSettings = useCallback(
    (patch: Partial<PanelSizeSettings>) => {
      setPanelSizeSettings((prev) => {
        const next: PanelSizeSettings = {
          readingScale:
            patch.readingScale !== undefined
              ? Math.max(70, Math.min(190, Math.round(patch.readingScale)))
              : prev.readingScale,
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
        readingScale: preset.readingScale,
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
      if (fallbackToastTimerRef.current) {
        clearTimeout(fallbackToastTimerRef.current);
      }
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

  const applyImportedComixJson = useCallback(
    async (
      comicId: string,
      rawText: string,
      readingDirection: ReadingDirection
    ): Promise<number> => {
      const parsed = parseAndValidateComixJson(rawText, readingDirection);
      const updatedCount = await saveBatchPageAnalyses(comicId, parsed.pages);
      const effectiveCount = updatedCount > 0 ? updatedCount : parsed.importedCount;

      if (activeComicRef.current?.id === comicId) {
        setPages((prev) => {
          const next = prev.map((p) => {
            const imported = parsed.pages[p.index];
            if (!imported) return p;
            return {
              ...p,
              analysis: imported,
              status: 'done' as const,
              errorMessage: undefined,
            };
          });
          const doneCount = next.filter((p) => Boolean(p.analysis)).length;
          setActiveComic((c) => (c ? {...c, analyzedCount: doneCount} : null));
          return next;
        });
      }

      await refreshLibraryList();
      showComixToast(
        getTranslations(loadSavedLanguage()).comixJsonImportedToast(
          effectiveCount
        )
      );
      return effectiveCount;
    },
    [refreshLibraryList, showComixToast]
  );

  const syncFromPcForMeta = useCallback(
    async (meta: ComicMeta, silent: boolean) => {
      if (isStaticHost) return;
      const lookupName = meta.fileName || meta.title;
      try {
        const res = await fetch(
          `/api/local-analysis?name=${encodeURIComponent(lookupName)}`
        );
        if (!res.ok) {
          if (!silent) {
            showComixToast(
              getTranslations(loadSavedLanguage()).comixJsonSyncNotFoundToast
            );
          }
          return;
        }
        const rawText = await res.text();
        await applyImportedComixJson(meta.id, rawText, meta.readingDirection);
      } catch (err: unknown) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : 'Sync failed';
          showComixToast(
            getTranslations(loadSavedLanguage()).comixJsonInvalidToast(msg)
          );
        }
      }
    },
    [applyImportedComixJson, isStaticHost, showComixToast]
  );

  const handleImportComixJsonFile = useCallback(
    async (comicId: string, file: File) => {
      try {
        const rawText = await file.text();
        const targetMeta =
          activeComicRef.current?.id === comicId
            ? activeComicRef.current
            : comics.find((c) => c.id === comicId);
        const dir: ReadingDirection = targetMeta?.readingDirection || 'ltr';
        await applyImportedComixJson(comicId, rawText, dir);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Invalid JSON';
        showComixToast(
          getTranslations(loadSavedLanguage()).comixJsonInvalidToast(msg)
        );
      }
    },
    [applyImportedComixJson, comics, showComixToast]
  );

  const handleExportComixJson = useCallback(() => {
    const meta = activeComicRef.current;
    const currentPages = pagesRef.current;
    if (!meta || currentPages.length === 0) return;

    const exportPayload = buildComixAnalysisExport({
      comicName: meta.title || meta.fileName,
      pageCount: currentPages.length,
      pages: currentPages,
    });
    const exportedCount = Object.keys(exportPayload.pages).length;
    const jsonBlob = new Blob([JSON.stringify(exportPayload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const safeName = (meta.title || meta.fileName || 'comic')
      .replace(/\.(cbz|cbr|zip|rar)$/i, '')
      .replace(/[\\/:*?"<>|]+/g, '_');
    const url = URL.createObjectURL(jsonBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}.comix.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showComixToast(
      getTranslations(loadSavedLanguage()).comixJsonExportedToast(exportedCount)
    );
  }, [showComixToast]);

  const openComicById = useCallback(
    async (comicId: string) => {
      const meta = await getComicMeta(comicId);
      const loadedPages = await getComicPages(comicId);
      if (!meta || loadedPages.length === 0) {
        setErrorBanner(getTranslations(loadSavedLanguage()).errOpenFromStorage);
        return;
      }

      const startPage = Math.min(
        Math.max(0, meta.lastPageIndex || 0),
        loadedPages.length - 1
      );
      const startPagePanels = resolveTextSafePanels(
        loadedPages[startPage]?.analysis,
        paddingMode,
        meta.readingDirection
      );
      const savedPanel = Math.max(0, meta.lastBubbleIndex || 0);
      const initialPanelIdx =
        readingMode === 'cinema_zoom' &&
        showFullPageFirst &&
        savedPanel === 0 &&
        startPagePanels.length > 1
          ? -1
          : savedPanel;

      clearBackgroundTracking();
      setPeekFullPage(false);
      setFullComicUnlocked(false);
      setShowDailyQuotaBanner(false);
      setActiveComic(meta);
      setPages(loadedPages);
      setCurrentPageIndex(startPage);
      setGridAnchorPage(startPage);
      setGridJumpNonce((n) => n + 1);
      setActivePanelIndex(initialPanelIdx);
      setActiveFocusIndex(0);
      setHudVisible(true);
      setShowSettingsPopover(false);
      setIsQueuePaused(false);
      setQueueTick((t) => t + 1);
      if (!isStaticHost) {
        void syncFromPcForMeta(meta, true);
      }
    },
    [clearBackgroundTracking, isStaticHost, paddingMode, readingMode, showFullPageFirst, syncFromPcForMeta]
  );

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
        forceSlice?: boolean;
        overrideProvider?: AiProvider;
      }
    ) => {
      const forceReanalyze = Boolean(options?.forceReanalyze);
      const forceSlice = Boolean(options?.forceSlice);
      const currentMeta = activeComicRef.current;
      const currentPages = pagesRef.current;
      if (!currentMeta) return;

      const targetPage = currentPages[targetPageIndex];
      if (!targetPage) return;

      const needsAutoHeal1of1 = isUnverifiedSinglePanelPage(
        targetPageIndex,
        targetPage.analysis,
        {width: targetPage.width, height: targetPage.height}
      );
      const isLegacySpreadUpgrade = Boolean(
        targetPage.analysis &&
          (targetPage.analysis.analysisVersion ?? 0) <
            CURRENT_ANALYSIS_VERSION &&
          ((targetPage.width &&
            targetPage.height &&
            targetPage.width > targetPage.height * 1.05) ||
            (targetPage.analysis.panels?.length ?? 0) >= 2)
      );
      const effectiveForceSlice =
        forceSlice || (needsAutoHeal1of1 && !isLegacySpreadUpgrade);

      if (
        targetPage.analysis &&
        !forceReanalyze &&
        !effectiveForceSlice &&
        !isLegacySpreadUpgrade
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
      const launchEpoch = analysisResetEpochRef.current;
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
        const prevPageSummary =
          targetPageIndex > 0
            ? getLastPanelStoryBeat(currentPages[targetPageIndex - 1]?.analysis)
            : undefined;

        const {analysis, updatedContext} = await analyzeComicPageWithGemini({
          imageBase64: targetPage.dataUrl,
          mimeType: targetPage.mimeType,
          pageIndex: targetPageIndex,
          readingDirection: currentMeta.readingDirection,
          forceSlice: effectiveForceSlice,
          previousPageContext: prevPageSummary,
          rollingContext: currentMeta.rollingContext,
          overrideProvider: options?.overrideProvider,
        });

        // Discard stale in-flight completion if user triggered "Re-analyze Entire Comic"
        if (analysisResetEpochRef.current !== launchEpoch) {
          return;
        }

        // Strict guard: NEVER cache an empty/invalid analysis
        if (
          !analysis ||
          !Array.isArray(analysis.panels) ||
          analysis.panels.length === 0
        ) {
          throw new Error(getTranslations(loadSavedLanguage()).errAiNoPanels);
        }

        if (analysis.dailyQuotaExhausted) {
          setShowDailyQuotaBanner(true);
        } else if (analysis.fallbackWarning) {
          const warnMsg = getTranslations(loadSavedLanguage()).aiFallbackToast(
            analysis.fallbackWarning
          );
          setFallbackWarningToast(warnMsg);
          if (fallbackToastTimerRef.current) {
            clearTimeout(fallbackToastTimerRef.current);
          }
          fallbackToastTimerRef.current = setTimeout(() => {
            setFallbackWarningToast(null);
          }, 8000);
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
                !isUnverifiedSinglePanelPage(p.index, p.analysis, {
                  width: p.width,
                  height: p.height,
                })
            ).length;
            setActiveComic((c) =>
              c ? {...c, analyzedCount: doneCount} : null
            );
            return next;
          });

          if (currentPageIndexRef.current === targetPageIndex) {
            const multiPanel = analysis.panels.length > 1;
            setActivePanelIndex((prev) => {
              if (effectiveForceSlice || forceReanalyze) {
                return showFullPageFirst &&
                  readingMode === 'cinema_zoom' &&
                  multiPanel
                  ? -1
                  : 0;
              }
              if (
                showFullPageFirst &&
                readingMode === 'cinema_zoom' &&
                multiPanel &&
                prev <= 0
              ) {
                return -1;
              }
              return Math.max(0, prev);
            });
          }
        }
        await refreshLibraryList();
      } catch (err: unknown) {
        // NEVER call savePageAnalysis on error — keep failed pages retryable!
        if (
          analysisResetEpochRef.current !== launchEpoch ||
          activeComicRef.current?.id !== currentMeta.id
        ) {
          return;
        }

        const msg =
          err instanceof Error
            ? err.message
            : 'Сервер ИИ временно перегружен. Нажмите «Повторить».';

        if (
          msg ===
          getTranslations(loadSavedLanguage()).errFreeDailyQuotaExhausted
        ) {
          setShowDailyQuotaBanner(true);
        }

        const prevRetries = retryCountsRef.current.get(targetPageIndex) || 0;
        const shouldAutoRetry =
          !forceReanalyze &&
          !forceSlice &&
          prevRetries < MAX_BG_AUTO_RETRIES &&
          msg !==
            getTranslations(loadSavedLanguage()).errFreeDailyQuotaExhausted;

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
          const isFreeGemini =
            getAiProvider() === 'gemini' && getGeminiRatePlan() === 'free';
          const backoffMs = isFreeGemini
            ? FREE_TIER_MIN_INTERVAL_MS
            : 1200 * nextAttempt;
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
   * Multi-Page Batch Runner (sends up to 4 pages in 1 Gemini request -> 4x-5x Free Tier quota multiplier!).
   * Delegates cleanly to single-page `runPageAnalysis` when only 1 page is queued.
   */
  const runPageBatchAnalysis = useCallback(
    async (targetIndices: number[]) => {
      const currentMeta = activeComicRef.current;
      const currentPages = pagesRef.current;
      if (!currentMeta || targetIndices.length === 0) return;

      const availableIndices = targetIndices
        .filter((idx) => idx >= 0 && idx < currentPages.length)
        .filter((idx) => !inFlightPagesRef.current.has(idx))
        .slice(0, MAX_GEMINI_BATCH_SIZE);

      if (availableIndices.length === 0) return;
      if (availableIndices.length === 1) {
        await runPageAnalysis(availableIndices[0]);
        return;
      }

      if (inFlightPagesRef.current.size >= MAX_AI_CONCURRENCY) return;

      const batchInputs: BatchPageInput[] = [];
      const activeIndices: number[] = [];

      for (const idx of availableIndices) {
        const p = currentPages[idx];
        if (!p) continue;
        const needsAutoHeal1of1 = isUnverifiedSinglePanelPage(idx, p.analysis, {
          width: p.width,
          height: p.height,
        });
        const isLegacySpreadUpgrade = Boolean(
          p.analysis &&
            (p.analysis.analysisVersion ?? 0) < CURRENT_ANALYSIS_VERSION &&
            ((p.width && p.height && p.width > p.height * 1.05) ||
              (p.analysis.panels?.length ?? 0) >= 2)
        );
        const effectiveForceSlice = needsAutoHeal1of1 && !isLegacySpreadUpgrade;
        if (p.analysis && !effectiveForceSlice && !isLegacySpreadUpgrade) {
          continue;
        }

        const existingTimer = retryTimersRef.current.get(idx);
        if (existingTimer) {
          clearTimeout(existingTimer);
          retryTimersRef.current.delete(idx);
        }

        activeIndices.push(idx);
        batchInputs.push({
          pageIndex: idx,
          imageBase64: p.dataUrl,
          mimeType: p.mimeType,
          forceSlice: effectiveForceSlice,
        });
      }

      if (batchInputs.length === 0) return;
      if (batchInputs.length === 1) {
        await runPageAnalysis(batchInputs[0].pageIndex, {
          forceSlice: batchInputs[0].forceSlice,
        });
        return;
      }

      const activeSet = new Set(activeIndices);
      for (const idx of activeIndices) {
        inFlightPagesRef.current.add(idx);
      }
      const launchEpoch = analysisResetEpochRef.current;
      lastLaunchAtRef.current = Date.now();
      setAnalyzingPages(Array.from(inFlightPagesRef.current));

      setPages((prev) =>
        prev.map((p) =>
          activeSet.has(p.index)
            ? {...p, status: 'analyzing' as const, errorMessage: undefined}
            : p
        )
      );

      try {
        const firstIdx = Math.min(...activeIndices);
        const prevPageSummary =
          firstIdx > 0
            ? getLastPanelStoryBeat(currentPages[firstIdx - 1]?.analysis)
            : undefined;

        const {analyses, updatedContext} = await analyzePageBatch({
          pages: batchInputs,
          readingDirection: currentMeta.readingDirection,
          previousPageContext: prevPageSummary,
          rollingContext: currentMeta.rollingContext,
        });

        if (analysisResetEpochRef.current !== launchEpoch) {
          return;
        }

        if (analyses.size === 0) {
          throw new Error(getTranslations(loadSavedLanguage()).errAiNoPanels);
        }

        let sawDailyQuotaExhausted = false;
        let latestFallbackWarning: string | undefined;

        for (const [pageIdx, analysis] of analyses.entries()) {
          if (
            !analysis ||
            !Array.isArray(analysis.panels) ||
            analysis.panels.length === 0
          ) {
            continue;
          }
          if (analysis.dailyQuotaExhausted) {
            sawDailyQuotaExhausted = true;
          } else if (analysis.fallbackWarning) {
            latestFallbackWarning = analysis.fallbackWarning;
          }

          await savePageAnalysis(
            currentMeta.id,
            pageIdx,
            analysis,
            updatedContext
          );
          retryCountsRef.current.delete(pageIdx);
        }

        if (sawDailyQuotaExhausted) {
          setShowDailyQuotaBanner(true);
        } else if (latestFallbackWarning) {
          const warnMsg = getTranslations(loadSavedLanguage()).aiFallbackToast(
            latestFallbackWarning
          );
          setFallbackWarningToast(warnMsg);
          if (fallbackToastTimerRef.current) {
            clearTimeout(fallbackToastTimerRef.current);
          }
          fallbackToastTimerRef.current = setTimeout(() => {
            setFallbackWarningToast(null);
          }, 8000);
        }

        if (activeComicRef.current?.id === currentMeta.id) {
          setPages((prev) => {
            const next = prev.map((p) => {
              const resolvedAnalysis = analyses.get(p.index);
              if (resolvedAnalysis && resolvedAnalysis.panels.length > 0) {
                return {
                  ...p,
                  analysis: resolvedAnalysis,
                  status: 'done' as const,
                  errorMessage: undefined,
                };
              }
              if (activeSet.has(p.index)) {
                return {
                  ...p,
                  status: p.analysis ? ('done' as const) : ('pending' as const),
                  errorMessage: undefined,
                };
              }
              return p;
            });

            const doneCount = next.filter(
              (p) =>
                Boolean(p.analysis) &&
                !isUnverifiedSinglePanelPage(p.index, p.analysis, {
                  width: p.width,
                  height: p.height,
                })
            ).length;
            setActiveComic((c) =>
              c ? {...c, analyzedCount: doneCount} : null
            );
            return next;
          });

          const activeAnalysis = analyses.get(currentPageIndexRef.current);
          if (activeAnalysis && activeAnalysis.panels.length > 0) {
            const multiPanel = activeAnalysis.panels.length > 1;
            setActivePanelIndex((prev) => {
              if (
                showFullPageFirst &&
                readingMode === 'cinema_zoom' &&
                multiPanel &&
                prev <= 0
              ) {
                return -1;
              }
              return Math.max(0, prev);
            });
          }
        }

        await refreshLibraryList();
      } catch (err: unknown) {
        if (
          analysisResetEpochRef.current !== launchEpoch ||
          activeComicRef.current?.id !== currentMeta.id
        ) {
          return;
        }

        const msg =
          err instanceof Error
            ? err.message
            : 'Сервер ИИ временно перегружен. Нажмите «Повторить».';
        const isDailyQuotaErr =
          msg ===
          getTranslations(loadSavedLanguage()).errFreeDailyQuotaExhausted;
        if (isDailyQuotaErr) {
          setShowDailyQuotaBanner(true);
        }

        const leadIdx = activeIndices[0];
        const prevRetries = retryCountsRef.current.get(leadIdx) || 0;
        const shouldAutoRetry =
          prevRetries < MAX_BG_AUTO_RETRIES && !isDailyQuotaErr;

        if (shouldAutoRetry) {
          const nextAttempt = prevRetries + 1;
          for (const idx of activeIndices) {
            retryCountsRef.current.set(idx, nextAttempt);
          }
          setPages((prev) =>
            prev.map((p) =>
              activeSet.has(p.index)
                ? {
                    ...p,
                    status: p.analysis ? ('done' as const) : ('pending' as const),
                    errorMessage: undefined,
                  }
                : p
            )
          );
          const isFreeGemini =
            getAiProvider() === 'gemini' && getGeminiRatePlan() === 'free';
          const backoffMs = isFreeGemini
            ? FREE_TIER_MIN_INTERVAL_MS
            : 1500 * nextAttempt;
          const retryTimer = setTimeout(() => {
            retryTimersRef.current.delete(leadIdx);
            setQueueTick((t) => t + 1);
          }, backoffMs);
          retryTimersRef.current.set(leadIdx, retryTimer);
        } else {
          setPages((prev) =>
            prev.map((p) =>
              activeSet.has(p.index)
                ? {...p, status: 'error' as const, errorMessage: msg}
                : p
            )
          );
        }
      } finally {
        for (const idx of activeIndices) {
          inFlightPagesRef.current.delete(idx);
        }
        setAnalyzingPages(Array.from(inFlightPagesRef.current));
        setQueueTick((t) => t + 1);
      }
    },
    [refreshLibraryList, runPageAnalysis, showFullPageFirst, readingMode]
  );

  /**
   * Smart Rate-Aware & Multi-Page Batch Background Queue:
   * - Free Tier Gemini (default):
   *   * Sends 4 pages per single `generateContent` request (`currentPage` + next 3 pages first!).
   *   * Enforces strict 13-second spacing (`<= 4.6 RPM`) so Google's 5 RPM cap is NEVER tripped.
   *   * Protects daily 20 RPD quota with an automatic 8-page rolling window (current batch + next 1 batch)
   *     unless the user clicks «Finish entire comic».
   * - Paid Tier Gemini: 4-page batching across the entire comic with fast 650ms pacing.
   * - Puter / OpenRouter / OpenAI: smooth sequential processing across the comic with 650ms pacing.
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
      if (
        isUnverifiedSinglePanelPage(idx, p.analysis, {
          width: p.width,
          height: p.height,
        })
      ) {
        return true;
      }
      return false;
    };

    if (inFlightPagesRef.current.size >= MAX_AI_CONCURRENCY) return;

    const isGeminiFreeTier =
      aiProvider === 'gemini' && geminiRatePlan === 'free';
    const useGeminiBatching =
      aiProvider === 'gemini' &&
      (Boolean(getCustomGeminiApiKey()) || isStaticHost);

    const currentNeedsWork = needsAnalysis(
      currentPages[currentPageIndex],
      currentPageIndex
    );

    if (isQueuePaused && !currentNeedsWork) return;

    // Build candidate page list in reading priority order
    const candidateIndices: number[] = [];
    if (isQueuePaused && currentNeedsWork) {
      // Even when queue is paused, analyze the current page (or its 4-page Free-Tier batch!)
      const pausedWindow = useGeminiBatching ? MAX_GEMINI_BATCH_SIZE : 1;
      for (
        let idx = currentPageIndex;
        idx < Math.min(currentPages.length, currentPageIndex + pausedWindow);
        idx++
      ) {
        candidateIndices.push(idx);
      }
    } else if (isGeminiFreeTier && !fullComicUnlocked) {
      // Smart 8-page rolling window (current 4-page batch + next 4-page batch = 8 pages ahead!)
      const windowEnd = Math.min(
        currentPages.length,
        currentPageIndex + FREE_TIER_ROLLING_WINDOW_PAGES
      );
      for (let idx = currentPageIndex; idx < windowEnd; idx++) {
        candidateIndices.push(idx);
      }
    } else {
      // Full issue: current..N-1, then wrap 0..current-1
      for (let idx = currentPageIndex; idx < currentPages.length; idx++) {
        candidateIndices.push(idx);
      }
      for (let idx = 0; idx < currentPageIndex; idx++) {
        candidateIndices.push(idx);
      }
    }

    const pendingIndices = candidateIndices.filter((idx) =>
      needsAnalysis(currentPages[idx], idx)
    );
    if (pendingIndices.length === 0) return;

    const nextBatch = useGeminiBatching
      ? pendingIndices.slice(0, MAX_GEMINI_BATCH_SIZE)
      : [pendingIndices[0]];

    const includesCurrentPage = nextBatch.includes(currentPageIndex);
    const rateCooldownMs = isGeminiFreeTier
      ? getGeminiFreeTierCooldownRemainingMs()
      : 0;
    const elapsedSinceLaunch = Date.now() - lastLaunchAtRef.current;
    const targetSpacingMs = isGeminiFreeTier
      ? FREE_TIER_MIN_INTERVAL_MS
      : aiProvider === 'local'
        ? 10
        : BG_LAUNCH_PACING_MS;
    const pacingDelay = includesCurrentPage
      ? rateCooldownMs
      : Math.max(rateCooldownMs, targetSpacingMs - elapsedSinceLaunch);
    const navYieldDelay = includesCurrentPage
      ? 0
      : Math.max(0, USER_NAV_IDLE_YIELD_MS - (Date.now() - lastUserNavAtRef.current));
    const delayMs = Math.max(0, Math.max(pacingDelay, navYieldDelay));

    const timer = setTimeout(() => {
      if (inFlightPagesRef.current.size >= MAX_AI_CONCURRENCY) return;
      if (
        !includesCurrentPage &&
        Date.now() - lastUserNavAtRef.current < USER_NAV_IDLE_YIELD_MS
      ) {
        setQueueTick((t) => t + 1);
        return;
      }
      if (nextBatch.length > 1) {
        void runPageBatchAnalysis(nextBatch);
      } else {
        void runPageAnalysis(nextBatch[0]);
      }
      setQueueTick((t) => t + 1);
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    activeComic,
    aiProvider,
    geminiRatePlan,
    fullComicUnlocked,
    isStaticHost,
    currentPageIndex,
    isQueuePaused,
    queueTick,
    runPageAnalysis,
    runPageBatchAnalysis,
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

  const handleFinishEntireComic = useCallback(() => {
    setFullComicUnlocked(true);
    handleFinishMissingPages();
  }, [handleFinishMissingPages]);

  const handleReanalyzeEntireComic = useCallback(async () => {
    const currentMeta = activeComicRef.current;
    if (!currentMeta) return;

    analysisResetEpochRef.current += 1;
    clearBackgroundTracking();
    setFullComicUnlocked(false);
    setShowDailyQuotaBanner(false);
    await clearComicAnalyses(currentMeta.id);

    setPages((prev) =>
      prev.map((p) => ({
        ...p,
        analysis: undefined,
        status: 'pending' as const,
        errorMessage: undefined,
      }))
    );
    setActiveComic((prev) =>
      prev
        ? {
            ...prev,
            analyzedCount: 0,
            rollingContext: {
              previousSummary: '',
              characterGlossary: {},
              tone: prev.rollingContext?.tone || '',
            },
          }
        : null
    );
    setActivePanelIndex(
      readingMode === 'cinema_zoom' && showFullPageFirst ? -1 : 0
    );
    setActiveFocusIndex(0);
    setIsQueuePaused(false);
    setQueueTick((t) => t + 1);
    await refreshLibraryList();
  }, [
    clearBackgroundTracking,
    readingMode,
    showFullPageFirst,
    refreshLibraryList,
  ]);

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

  // Track live viewport dimensions for exact focus-stop synchronization with reader views
  useEffect(() => {
    const onResize = () => {
      setViewportDims({w: window.innerWidth, h: window.innerHeight});
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const currentPage: ComicPage | undefined = pages[currentPageIndex];
  const currentReadingDir: ReadingDirection =
    activeComic?.readingDirection || 'ltr';

  // Measure current page natural dimensions so tall-panel focus stops match views 1:1
  useEffect(() => {
    if (!currentPage?.dataUrl) return;
    if (currentPage.width && currentPage.height) {
      setCurrentPageDims({w: currentPage.width, h: currentPage.height});
      return;
    }
    let cancelled = false;
    getPageNaturalDimensions(currentPage.dataUrl)
      .then((dims) => {
        if (!cancelled) setCurrentPageDims({w: dims.width, h: dims.height});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentPage?.dataUrl, currentPage?.width, currentPage?.height]);

  const currentResolvedPanels = useMemo(
    () =>
      resolveTextSafePanels(
        currentPage?.analysis,
        paddingMode,
        currentReadingDir,
        {width: currentPageDims.w, height: currentPageDims.h}
      ),
    [
      currentPage?.analysis,
      currentPageDims.w,
      currentPageDims.h,
      paddingMode,
      currentReadingDir,
    ]
  );

  const totalPanelsOnPage = currentResolvedPanels.length;

  const getFocusStopsForPanel = useCallback(
    (
      panelIdx: number,
      panelsList: typeof currentResolvedPanels,
      natW: number,
      natH: number
    ) => {
      if (panelIdx < 0 || panelsList.length <= 1) return [];
      const targetPanel = panelsList[Math.min(panelIdx, panelsList.length - 1)];
      if (!targetPanel) return [];
      const stageW =
        readingMode === 'tablet_pro' && viewportDims.w >= 768
          ? Math.round(viewportDims.w * 0.58)
          : viewportDims.w;
      return computePanelFocusStops({
        panel: targetPanel,
        allPanelsOnPage: panelsList,
        totalPanelsOnPage: panelsList.length,
        stageW,
        stageH: viewportDims.h,
        viewportW: viewportDims.w,
        viewportH: viewportDims.h,
        pageNaturalW: natW,
        pageNaturalH: natH,
        readingScale: panelSizeSettings.readingScale,
        readingDirection: currentReadingDir,
        panelFocusMode: readerRegime.panelFocusMode,
        showOversizedPanelOverview: readerRegime.showOversizedPanelOverview,
      });
    },
    [
      readingMode,
      viewportDims.w,
      viewportDims.h,
      panelSizeSettings.readingScale,
      currentReadingDir,
      readerRegime.panelFocusMode,
      readerRegime.showOversizedPanelOverview,
    ]
  );

  const getFocusStopCountForPanel = useCallback(
    (
      panelIdx: number,
      panelsList: typeof currentResolvedPanels,
      natW: number,
      natH: number
    ): number => {
      const stops = getFocusStopsForPanel(panelIdx, panelsList, natW, natH);
      return Math.max(1, stops.length);
    },
    [getFocusStopsForPanel]
  );

  const currentPanelFocusStops = useMemo(
    () =>
      getFocusStopsForPanel(
        activePanelIndex,
        currentResolvedPanels,
        currentPageDims.w,
        currentPageDims.h
      ),
    [
      getFocusStopsForPanel,
      activePanelIndex,
      currentResolvedPanels,
      currentPageDims.w,
      currentPageDims.h,
    ]
  );

  const currentPanelFocusCount = Math.max(1, currentPanelFocusStops.length);

  // Clamp activeFocusIndex if viewport/settings reduce stop count
  useEffect(() => {
    if (activeFocusIndex >= currentPanelFocusCount) {
      setActiveFocusIndex(Math.max(0, currentPanelFocusCount - 1));
    }
  }, [activeFocusIndex, currentPanelFocusCount]);

  const jumpToPage = useCallback(
    (targetIdx: number, startAtLastPanel = false) => {
      markUserNavigated();
      setPeekFullPage(false);
      const clamped = Math.max(0, Math.min(pages.length - 1, targetIdx));
      const targetPage = pages[clamped];
      const targetW = targetPage?.width || 1200;
      const targetH = targetPage?.height || 1800;
      const targetPanels = resolveTextSafePanels(
        targetPage?.analysis,
        paddingMode,
        currentReadingDir,
        {width: targetW, height: targetH}
      );

      setCurrentPageIndex(clamped);
      setGridAnchorPage(clamped);
      setGridJumpNonce((n) => n + 1);

      if (startAtLastPanel) {
        const lastPanelIdx = Math.max(0, targetPanels.length - 1);
        const lastStops = getFocusStopCountForPanel(
          lastPanelIdx,
          targetPanels,
          targetW,
          targetH
        );
        setActivePanelIndex(lastPanelIdx);
        setActiveFocusIndex(Math.max(0, lastStops - 1));
      } else if (
        readingMode === 'cinema_zoom' &&
        showFullPageFirst &&
        targetPanels.length > 1
      ) {
        setActivePanelIndex(-1);
        setActiveFocusIndex(0);
      } else {
        setActivePanelIndex(0);
        setActiveFocusIndex(0);
      }
      setQueueTick((t) => t + 1);
    },
    [
      markUserNavigated,
      pages,
      paddingMode,
      currentReadingDir,
      readingMode,
      showFullPageFirst,
      getFocusStopCountForPanel,
    ]
  );

  // STRICT 1-Click Navigation (steps cleanly through tall-panel focus stops when >1, otherwise 1 whole panel)
  const handleNextPanelOrPage = useCallback(() => {
    markUserNavigated();
    setPeekFullPage(false);
    if (readingMode === 'smart_grid' || readingMode === 'full_page') {
      const isSpreadStep =
        readingMode === 'full_page' &&
        readerRegime.fullPageSpread &&
        typeof window !== 'undefined' &&
        window.innerWidth >= 900 &&
        window.innerWidth > window.innerHeight * 1.1 &&
        currentPageIndex > 0;
      const step = isSpreadStep ? 2 : 1;
      if (currentPageIndex < pages.length - 1) {
        jumpToPage(Math.min(pages.length - 1, currentPageIndex + step), false);
      }
      return;
    }

    setHudVisible(false);
    setShowSettingsPopover(false);

    // Step through dialogue-cluster focus stops inside an oversized/tall panel
    if (
      currentPage?.analysis &&
      activePanelIndex >= 0 &&
      activeFocusIndex < currentPanelFocusCount - 1
    ) {
      setActiveFocusIndex((prev) => prev + 1);
      return;
    }

    // On 1-panel splash/cover pages, advance directly to next page (no duplicate tap)
    if (currentPage?.analysis && totalPanelsOnPage > 1) {
      if (activePanelIndex < totalPanelsOnPage - 1) {
        setActivePanelIndex((prev) => prev + 1);
        setActiveFocusIndex(0);
        return;
      }
    }

    if (currentPageIndex < pages.length - 1) {
      jumpToPage(currentPageIndex + 1, false);
    }
  }, [
    markUserNavigated,
    readingMode,
    readerRegime.fullPageSpread,
    currentPage?.analysis,
    totalPanelsOnPage,
    activePanelIndex,
    activeFocusIndex,
    currentPanelFocusCount,
    currentPageIndex,
    pages.length,
    jumpToPage,
  ]);

  // STRICT 1-Click Previous Navigation (steps backward cleanly through focus stops and panels)
  const handlePrevPanelOrPage = useCallback(() => {
    markUserNavigated();
    setPeekFullPage(false);
    if (readingMode === 'smart_grid' || readingMode === 'full_page') {
      const isSpreadStep =
        readingMode === 'full_page' &&
        readerRegime.fullPageSpread &&
        typeof window !== 'undefined' &&
        window.innerWidth >= 900 &&
        window.innerWidth > window.innerHeight * 1.1 &&
        currentPageIndex > 1;
      const step = isSpreadStep ? 2 : 1;
      if (currentPageIndex > 0) {
        jumpToPage(Math.max(0, currentPageIndex - step), false);
      }
      return;
    }

    setHudVisible(false);
    setShowSettingsPopover(false);

    // Step backward inside a multi-stop tall panel first
    if (currentPage?.analysis && activePanelIndex >= 0 && activeFocusIndex > 0) {
      setActiveFocusIndex((prev) => prev - 1);
      return;
    }

    const minIndex =
      readingMode === 'cinema_zoom' &&
      showFullPageFirst &&
      totalPanelsOnPage > 1
        ? -1
        : 0;

    if (
      currentPage?.analysis &&
      totalPanelsOnPage > 1 &&
      activePanelIndex > minIndex
    ) {
      const prevPanelIdx = activePanelIndex - 1;
      const prevStops =
        prevPanelIdx >= 0
          ? getFocusStopCountForPanel(
              prevPanelIdx,
              currentResolvedPanels,
              currentPageDims.w,
              currentPageDims.h
            )
          : 1;
      setActivePanelIndex(prevPanelIdx);
      setActiveFocusIndex(Math.max(0, prevStops - 1));
      return;
    }

    if (currentPageIndex > 0) {
      jumpToPage(currentPageIndex - 1, true);
    }
  }, [
    markUserNavigated,
    readingMode,
    readerRegime.fullPageSpread,
    showFullPageFirst,
    currentPage?.analysis,
    totalPanelsOnPage,
    activePanelIndex,
    activeFocusIndex,
    currentPageIndex,
    currentResolvedPanels,
    currentPageDims.w,
    currentPageDims.h,
    getFocusStopCountForPanel,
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
          lang={lang}
          onChangeLanguage={handleChangeLanguage}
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
          hasApiKey={hasActiveProviderKey}
          aiProvider={aiProvider}
          isStaticHost={isStaticHost}
          onOpenApiKeyModal={() => setShowApiKeyModal(true)}
          onSwitchAiProvider={handleSwitchAiProvider}
          onImportComixJson={handleImportComixJsonFile}
        />
        {showApiKeyModal && (
          <ApiKeyModal
            lang={lang}
            initialProvider={
              hasAnyConfiguredAiKey() ? aiProvider : 'puter'
            }
            initialGeminiKey={customGeminiKeyInput}
            initialOpenAiKey={customOpenAiKeyInput}
            initialOpenRouterKey={customOpenRouterKeyInput}
            onSave={handleSaveApiKeyFromModal}
            onPuterStatusChange={() => setPuterSignedIn(isPuterSignedIn())}
            onDismiss={() => setShowApiKeyModal(false)}
          />
        )}
        {oauthToast && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl bg-emerald-950/95 border border-emerald-400/45 text-emerald-100 text-xs sm:text-sm font-semibold shadow-2xl">
            {oauthToast}
          </div>
        )}
      </>
    );
  }

  const analyzedCount = pages.filter(
    (p) =>
      Boolean(p.analysis) &&
      !isUnverifiedSinglePanelPage(p.index, p.analysis, {
        width: p.width,
        height: p.height,
      })
  ).length;
  const failedCount = pages.filter((p) => p.status === 'error').length;
  const isAllAnalyzed = analyzedCount >= pages.length;
  const isAnyAnalyzing = analyzingPages.length > 0;
  const isCurrentPageAnalyzing = analyzingPages.includes(currentPageIndex);

  const isCurrentPageUnanalyzed = Boolean(
    currentPage &&
      (!currentPage.analysis ||
        isUnverifiedSinglePanelPage(currentPageIndex, currentPage.analysis, {
          width: currentPage.width || currentPageDims.w,
          height: currentPage.height || currentPageDims.h,
        }))
  );
  const currentPageError =
    currentPage?.status === 'error' ? currentPage.errorMessage : undefined;
  const showForceSliceButton =
    readingMode !== 'full_page' &&
    currentPageIndex > 0 &&
    Boolean(currentPage?.analysis) &&
    totalPanelsOnPage === 1 &&
    !isCurrentPageAnalyzing;

  const isPageOnlyMode =
    readingMode === 'smart_grid' || readingMode === 'full_page';

  const hasOverviewStop = Boolean(currentPanelFocusStops[0]?.isPanelOverview);

  const focusSuffix = (() => {
    if (isPageOnlyMode || peekFullPage || activePanelIndex < 0) return '';
    if (hasOverviewStop) {
      if (activeFocusIndex <= 0) return '';
      const subTotal = Math.max(1, currentPanelFocusCount - 1);
      return ` · ${Math.min(activeFocusIndex, subTotal)}/${subTotal}`;
    }
    return currentPanelFocusCount > 1
      ? ` · ${Math.min(activeFocusIndex + 1, currentPanelFocusCount)}/${currentPanelFocusCount}`
      : '';
  })();

  const panelProgressLabel = (() => {
    if (isPageOnlyMode || !currentPage?.analysis) {
      return tr.pageOnlyBadge(currentPageIndex + 1, pages.length);
    }
    if (activePanelIndex < 0) {
      return tr.pageFullBadge(currentPageIndex + 1, pages.length);
    }
    const clampedNum = Math.min(activePanelIndex + 1, totalPanelsOnPage);
    return `${tr.pagePanelBadge(
      currentPageIndex + 1,
      pages.length,
      clampedNum,
      totalPanelsOnPage
    )}${focusSuffix}`;
  })();

  const compactCornerLabel = (() => {
    if (!isPageOnlyMode && currentPage?.analysis && activePanelIndex >= 0) {
      const clampedNum = Math.min(activePanelIndex + 1, totalPanelsOnPage);
      return `${tr.compactPagePanelBadge(
        currentPageIndex + 1,
        clampedNum,
        totalPanelsOnPage
      )}${focusSuffix}`;
    }
    return tr.pageOnlyBadge(currentPageIndex + 1, pages.length);
  })();

  const activePresetId = getActivePresetId(panelSizeSettings);
  const isFullscreenActive = isNativeFullscreen || isImmersive;

  const modeOptions: Array<{
    id: ReadingMode;
    label: string;
    shortLabel: string;
  }> = [
    {
      id: 'cinema_zoom',
      label: tr.modeCinemaZoom,
      shortLabel: tr.modeCinemaZoomShort,
    },
    {
      id: 'soft_stage',
      label: tr.modeSoftStage,
      shortLabel: tr.modeSoftStageShort,
    },
    {
      id: 'tablet_pro',
      label: tr.modeTabletPro,
      shortLabel: tr.modeTabletProShort,
    },
    {
      id: 'smart_grid',
      label: tr.modeSmartGrid,
      shortLabel: tr.modeSmartGridShort,
    },
    {
      id: 'full_page',
      label: tr.modeFullPage,
      shortLabel: tr.modeFullPageShort,
    },
  ];

  const handleSwitchMode = (mode: ReadingMode) => {
    setReadingMode(mode);
    if (mode === 'smart_grid') {
      setGridAnchorPage(currentPageIndex);
      setGridJumpNonce((n) => n + 1);
    } else if (mode === 'cinema_zoom') {
      setActivePanelIndex(showFullPageFirst ? -1 : Math.max(0, activePanelIndex));
    } else if (mode === 'tablet_pro' || mode === 'soft_stage') {
      setActivePanelIndex((p) => Math.max(0, p));
    }
  };

  const transitionOptions: Array<{id: CinemaTransitionStyle; label: string}> = [
    {id: 'cinema_glide', label: tr.transitionCinemaGlide},
    {id: 'page_context', label: tr.transitionPageContext},
    {id: 'soft_dissolve', label: tr.transitionSoftDissolve},
    {id: 'fast_snap', label: tr.transitionFastSnap},
  ];

  const speedOptions: Array<{id: TransitionSpeed; label: string; ms: string}> = [
    {id: 'calm', label: tr.speedCalm, ms: '640ms'},
    {id: 'smooth', label: tr.speedSmooth, ms: '420ms'},
    {id: 'fast', label: tr.speedFast, ms: '240ms'},
  ];

  const presetLabels: Record<PanelSizePresetId, string> = {
    compact: tr.presetCompact,
    balanced: tr.presetBalanced,
    large: tr.presetLarge,
  };

  const smartGridMaxFill = Math.round(
    Math.max(45, Math.min(88, panelSizeSettings.readingScale * 0.52))
  );
  const showThumbPeekButton =
    readerRegime.thumbButtonSide !== 'off' &&
    (readingMode === 'cinema_zoom' ||
      readingMode === 'soft_stage' ||
      readingMode === 'tablet_pro');

  return (
    <div className="fixed inset-0 w-full h-[100dvh] bg-[#09090D] text-[#F4F4F6] overflow-hidden select-none">
      {/* 1. FULL-VIEWPORT READING STAGE (5 Reading Modes) */}
      {readingMode === 'cinema_zoom' && currentPage && (
        <CinemaZoomView
          page={currentPage}
          activePanelIndex={activePanelIndex}
          activeFocusIndex={activeFocusIndex}
          peekFullPage={peekFullPage}
          reduceMotion={readerRegime.reduceMotion}
          panelFocusMode={readerRegime.panelFocusMode}
          showOversizedPanelOverview={readerRegime.showOversizedPanelOverview}
          panelSizeSettings={panelSizeSettings}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          transitionStyle={readerRegime.transitionStyle}
          transitionSpeed={readerRegime.transitionSpeed}
          resetZoomLabel={tr.resetZoom1x}
          onNextPanel={handleNextPanelOrPage}
          onPrevPanel={handlePrevPanelOrPage}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {readingMode === 'soft_stage' && currentPage && (
        <SoftStageView
          page={currentPage}
          activePanelIndex={Math.max(0, activePanelIndex)}
          activeFocusIndex={activeFocusIndex}
          peekFullPage={peekFullPage}
          panelFocusMode={readerRegime.panelFocusMode}
          showOversizedPanelOverview={readerRegime.showOversizedPanelOverview}
          panelSizeSettings={panelSizeSettings}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          resetZoomLabel={tr.resetZoom1x}
          onNextPanel={handleNextPanelOrPage}
          onPrevPanel={handlePrevPanelOrPage}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {readingMode === 'tablet_pro' && currentPage && (
        <TabletProView
          page={currentPage}
          activePanelIndex={Math.max(0, activePanelIndex)}
          activeFocusIndex={activeFocusIndex}
          panelFocusMode={readerRegime.panelFocusMode}
          showOversizedPanelOverview={readerRegime.showOversizedPanelOverview}
          panelSizeSettings={panelSizeSettings}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          lang={lang}
          onSelectPanelIndex={(idx) => {
            markUserNavigated();
            setPeekFullPage(false);
            setActivePanelIndex(idx);
            setActiveFocusIndex(0);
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
          maxPanelFill={smartGridMaxFill}
          paddingMode={paddingMode}
          readingDirection={currentReadingDir}
          lang={lang}
          onVisiblePageChange={(idx) => {
            setCurrentPageIndex((prev) => (prev === idx ? prev : idx));
          }}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {readingMode === 'full_page' && (
        <FullPageView
          pages={pages}
          currentPageIndex={currentPageIndex}
          spreadEnabled={readerRegime.fullPageSpread}
          readingDirection={currentReadingDir}
          resetZoomLabel={tr.resetZoom1x}
          onNextPage={handleNextPanelOrPage}
          onPrevPage={handlePrevPanelOrPage}
          onToggleHud={toggleFullScreenHud}
        />
      )}

      {/* 1b. SUBTLE THUMB-REACHABLE «PEEK FULL PAGE» BUTTON (Always accessible even in fullscreen/immersive!) */}
      {showThumbPeekButton && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setPeekFullPage((v) => !v);
          }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          style={{
            top: '56%',
            ...(readerRegime.thumbButtonSide === 'left'
              ? {left: '12px'}
              : {right: '12px'}),
          }}
          title={peekFullPage ? tr.peekReturnTooltip : tr.peekFullPageTooltip}
          aria-label={
            peekFullPage ? tr.peekReturnTooltip : tr.peekFullPageTooltip
          }
          className={`fixed -translate-y-1/2 z-40 w-[38px] h-[38px] rounded-full flex items-center justify-center border shadow-lg transition-opacity duration-150 cursor-pointer ${
            peekFullPage
              ? 'opacity-85 bg-white/15 border-white/40 text-white'
              : 'opacity-25 hover:opacity-75 active:opacity-85 bg-[#0B0B10]/85 border-white/20 text-slate-200'
          }`}
        >
          <Eye className="w-4 h-4" />
        </button>
      )}

      {/* 2. NON-OVERLAPPING TOP-LEFT AI GEOMETRY STATUS / ERROR PILL */}
      {(isCurrentPageUnanalyzed ||
        isCurrentPageAnalyzing ||
        Boolean(currentPageError)) &&
        readingMode !== 'smart_grid' &&
        readingMode !== 'full_page' && (
          <div
            style={
              !hudVisible
                ? {
                    top: 'max(18px, calc(env(safe-area-inset-top, 0px) + 10px))',
                  }
                : undefined
            }
            className={`fixed left-3 z-30 transition-all duration-200 ${
              hudVisible ? 'top-12 mt-safe max-w-[92vw]' : 'max-w-[44vw]'
            }`}
          >
            {currentPageError && !isCurrentPageAnalyzing ? (
              <div className="px-3 py-1.5 rounded-xl bg-rose-950/95 border border-rose-500/50 text-rose-100 text-xs flex items-center gap-2 shadow-2xl">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate min-w-0">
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
                  {tr.retry}
                </button>
              </div>
            ) : (
              <div className="px-3 py-1 rounded-full bg-[#0B0B10]/92 border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 shadow-xl max-w-full">
                <RefreshCw className="w-3 h-3 animate-spin text-amber-400 shrink-0" />
                <span className="truncate">
                  {analyzingPages.length > 1 && isCurrentPageAnalyzing
                    ? tr.aiSlicingBatch(
                        Math.min(...analyzingPages) + 1,
                        Math.max(...analyzingPages) + 1
                      )
                    : tr.aiSlicingPage(currentPageIndex + 1)}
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
          title={tr.forceSliceTooltip}
        >
          <Scissors className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{tr.forceSliceButton}</span>
        </button>
      )}

      {/* 2c. ONE-TIME iOS SAFARI FULLSCREEN HINT TOAST */}
      {showIosFullscreenToast && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 mb-safe max-w-[92vw] sm:max-w-md px-3.5 py-2.5 rounded-2xl bg-[#14141F]/96 border border-amber-400/35 text-xs text-slate-100 shadow-2xl flex items-center gap-2.5"
        >
          <span className="leading-snug">
            {tr.iosFullscreenToastPrefix}{' '}
            <strong className="text-amber-300">
              {tr.iosFullscreenToastAction}
            </strong>
          </span>
          <button
            onClick={() => setShowIosFullscreenToast(false)}
            aria-label={tr.dismissToast}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2d. AI MODEL FALLBACK DIAGNOSTIC TOAST (Never let 400/403/404 downgrades go silent!) */}
      {fallbackWarningToast && !showDailyQuotaBanner && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed top-12 left-1/2 -translate-x-1/2 z-50 mt-safe max-w-[92vw] sm:max-w-lg px-3.5 py-2 rounded-2xl bg-amber-950/95 border border-amber-400/50 text-xs text-amber-100 shadow-2xl flex items-center gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
          <span className="leading-snug truncate">{fallbackWarningToast}</span>
          <button
            onClick={() => setFallbackWarningToast(null)}
            aria-label={tr.dismissToast}
            className="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-amber-200 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2e. FREE TIER DAILY QUOTA EXHAUSTED BANNER (with 1-click Switch to Puter Free) */}
      {showDailyQuotaBanner && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed top-12 left-1/2 -translate-x-1/2 z-50 mt-safe w-[94vw] max-w-xl px-3.5 py-2.5 rounded-2xl bg-[#1A1308]/96 border border-amber-400/55 text-xs text-amber-100 shadow-2xl flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span className="leading-snug">{tr.dailyQuotaBanner}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => {
                setShowDailyQuotaBanner(false);
                handleSwitchAiProvider('puter');
              }}
              className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-[#09090D] font-bold text-[11px] whitespace-nowrap cursor-pointer"
            >
              {tr.switchToPuterFreeBtn}
            </button>
            <button
              type="button"
              onClick={() => setShowDailyQuotaBanner(false)}
              aria-label={tr.dismissToast}
              className="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-amber-200 hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 3. TINY CORNER PILLS WHEN HUD IS HIDDEN (Hidden in Pure Immersion Mode) */}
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
            title={tr.showHudTooltip}
          >
            {compactCornerLabel}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setHudVisible(true);
              setSettingsTab('regime');
              setShowSettingsPopover(true);
            }}
            className="px-2.5 py-1 rounded-full bg-[#0B0B10]/92 hover:bg-[#14141F] border border-amber-400/40 text-[11px] font-bold text-amber-300 flex items-center gap-1 shadow-lg cursor-pointer"
            title={tr.settingsSizeTooltip}
          >
            <Settings className="w-3 h-3 text-amber-400" />
            <span>{tr.settingsSizePill}</span>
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
                ? tr.fullscreenExitTooltip
                : tr.fullscreenEnterTooltip
            }
            aria-label={
              isFullscreenActive
                ? tr.fullscreenExitAria
                : tr.fullscreenEnterAria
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
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-1.5 h-9">
          {/* Left: Back to Library */}
          <button
            onClick={handleCloseToLibrary}
            className="h-8 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1.5 text-xs font-semibold text-slate-200 transition-colors cursor-pointer shrink-0"
            title={tr.backToLibrary}
          >
            <ArrowLeft className="w-4 h-4 text-amber-400" />
            <span className="hidden lg:inline">{tr.library}</span>
          </button>

          {/* Center: Quick 5-Mode Switcher */}
          <div className="flex items-center bg-[#14141F] p-0.5 rounded-lg border border-white/10 overflow-x-auto max-w-[58vw] sm:max-w-none">
            {modeOptions.map((m) => (
              <button
                key={m.id}
                onClick={() => handleSwitchMode(m.id)}
                className={`h-7 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  readingMode === m.id
                    ? 'bg-amber-400 text-[#09090D]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <span className="md:hidden">{m.shortLabel}</span>
                <span className="hidden md:inline">{m.label}</span>
              </button>
            ))}
          </div>

          {/* Right: [AI: X/N] + [Fullscreen] + [Settings] */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                setSettingsTab('more');
                setShowSettingsPopover((v) => !v);
              }}
              className={`hidden xl:flex h-7 px-2 rounded-lg border text-[11px] font-mono-num font-semibold items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                failedCount > 0 && !isAnyAnalyzing
                  ? 'bg-rose-500/15 border-rose-400/40 text-rose-200 hover:bg-rose-500/25'
                  : isAllAnalyzed
                    ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/20'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
              title={tr.aiStatusTooltip}
            >
              {isAnyAnalyzing ? (
                <RefreshCw className="w-3 h-3 animate-spin text-amber-400 shrink-0" />
              ) : isAllAnalyzed ? (
                <Check className="w-3 h-3 text-emerald-400 shrink-0" />
              ) : failedCount > 0 ? (
                <AlertCircle className="w-3 h-3 text-rose-400 shrink-0" />
              ) : null}
              <span>
                {lang === 'ru' ? 'ИИ:' : 'AI:'}{' '}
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
                  ? tr.fullscreenExitTooltip
                  : tr.fullscreenEnterTooltip
              }
              aria-label={
                isFullscreenActive
                  ? tr.fullscreenExitAria
                  : tr.fullscreenEnterAria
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
                setShowSettingsPopover((v) => !v);
              }}
              className={`h-8 px-2.5 flex items-center justify-center gap-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                showSettingsPopover
                  ? 'bg-amber-400 text-[#09090D] border-amber-300'
                  : 'bg-white/10 hover:bg-white/15 text-amber-300 border-amber-400/35'
              }`}
              title={tr.settingsSizeTooltip}
              aria-label={tr.settingsTitle}
            >
              <Settings className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{tr.settingsSizePill}</span>
            </button>
          </div>
        </div>
      </header>

      {/* 5. BOTTOM LIVE-PREVIEW SETTINGS SHEET (Mode / Size / More) */}
      {hudVisible && showSettingsPopover && (
        <div
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          className="fixed bottom-11 left-1/2 -translate-x-1/2 z-50 mb-safe w-[96vw] max-w-2xl max-h-[42dvh] overflow-y-auto rounded-2xl bg-[#121218]/96 border border-white/15 px-3.5 py-2.5 shadow-[0_-10px_40px_rgba(0,0,0,0.85)] space-y-2.5 text-xs"
        >
          {/* Compact Header Row: Title + [Mode | Size | More] Tabs + Close */}
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-white text-xs sm:text-sm whitespace-nowrap">
                {tr.settingsTitle}
              </span>
              <div className="flex items-center bg-[#09090D]/90 p-0.5 rounded-lg border border-white/10">
                <button
                  onClick={() => setSettingsTab('regime')}
                  className={`px-2.5 py-1 rounded-md font-bold text-[11px] transition-colors cursor-pointer ${
                    settingsTab === 'regime'
                      ? 'bg-amber-400 text-[#09090D]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tr.tabRegime}
                </button>
                <button
                  onClick={() => setSettingsTab('size')}
                  className={`px-2.5 py-1 rounded-md font-bold text-[11px] transition-colors cursor-pointer ${
                    settingsTab === 'size'
                      ? 'bg-amber-400 text-[#09090D]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tr.tabSize}
                </button>
                <button
                  onClick={() => setSettingsTab('more')}
                  className={`px-2.5 py-1 rounded-md font-bold text-[11px] transition-colors cursor-pointer flex items-center gap-1 ${
                    settingsTab === 'more'
                      ? 'bg-amber-400 text-[#09090D]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <span>{tr.tabMore}</span>
                  <span className="font-mono-num opacity-80">
                    ({analyzedCount}/{pages.length})
                  </span>
                </button>
              </div>
            </div>

            <button
              onClick={() => setShowSettingsPopover(false)}
              className="w-6 h-6 rounded-md bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
              title={tr.closeSettings}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {settingsTab === 'regime' ? (
            <div className="space-y-2.5">
              {/* 5 Reading Modes */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 bg-[#09090D]/80 p-1 rounded-xl border border-white/10">
                {modeOptions.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => handleSwitchMode(m.id)}
                    className={`py-1.5 px-2 rounded-lg font-bold text-[11px] transition-all cursor-pointer whitespace-nowrap ${
                      readingMode === m.id
                        ? 'bg-amber-400 text-[#09090D] shadow-md'
                        : 'text-slate-300 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Cinema Zoom Transition Regimes + Speed */}
              {readingMode === 'cinema_zoom' && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div className="sm:col-span-7 bg-[#09090D]/60 rounded-xl px-2.5 py-2 border border-white/[0.08] space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-300">
                      {tr.transitionSectionTitle}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {transitionOptions.map((opt) => (
                        <button
                          key={opt.id}
                          onClick={() =>
                            updateReaderRegime({transitionStyle: opt.id})
                          }
                          className={`py-1.5 px-2 rounded-lg font-bold text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                            readerRegime.transitionStyle === opt.id
                              ? 'bg-amber-400 text-[#09090D]'
                              : 'bg-white/5 hover:bg-white/10 text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sm:col-span-5 bg-[#09090D]/60 rounded-xl px-2.5 py-2 border border-white/[0.08] space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-300">
                      {tr.speedSectionTitle}
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {speedOptions.map((sp) => (
                        <button
                          key={sp.id}
                          onClick={() =>
                            updateReaderRegime({transitionSpeed: sp.id})
                          }
                          className={`py-1.5 px-1.5 rounded-lg font-bold text-[11px] transition-colors cursor-pointer flex flex-col items-center leading-tight ${
                            readerRegime.transitionSpeed === sp.id
                              ? 'bg-amber-400 text-[#09090D]'
                              : 'bg-white/5 hover:bg-white/10 text-slate-300'
                          }`}
                        >
                          <span>{sp.label}</span>
                          <span className="text-[9px] font-mono-num opacity-75">
                            {sp.ms}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Restraint-First 3-Mode Panel Focus Selector (Smart | Simple | Close Text) */}
              {readingMode !== 'smart_grid' && readingMode !== 'full_page' && (
                <div className="bg-[#09090D]/60 rounded-xl px-3 py-2 border border-white/[0.08] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-slate-200 font-semibold text-xs">
                      {tr.panelFocusModeTitle}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {readerRegime.panelFocusMode === 'simple'
                        ? tr.panelFocusSimpleHint
                        : readerRegime.panelFocusMode === 'close'
                          ? tr.panelFocusCloseHint
                          : tr.panelFocusSmartHint}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    {(
                      [
                        {id: 'smart', label: tr.panelFocusSmart},
                        {id: 'simple', label: tr.panelFocusSimple},
                        {id: 'close', label: tr.panelFocusClose},
                      ] as Array<{id: PanelFocusMode; label: string}>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          updateReaderRegime({
                            panelFocusMode: opt.id,
                            focusTallPanelText: opt.id !== 'simple',
                          })
                        }
                        className={`py-1.5 px-2.5 rounded-lg font-bold text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                          readerRegime.panelFocusMode === opt.id
                            ? 'bg-amber-400 text-[#09090D]'
                            : 'bg-white/5 hover:bg-white/10 text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Show Full Tall Panel First + Reduce Motion toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {readerRegime.panelFocusMode !== 'simple' &&
                  readingMode !== 'smart_grid' &&
                  readingMode !== 'full_page' && (
                    <div className="bg-[#09090D]/60 rounded-xl px-3 py-2 border border-white/[0.08] flex items-center justify-between gap-2">
                      <div>
                        <div className="text-slate-200 font-semibold text-xs">
                          {tr.showOversizedPanelOverviewLabel}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {tr.showOversizedPanelOverviewHint}
                        </div>
                      </div>
                      <button
                        onClick={() =>
                          updateReaderRegime({
                            showOversizedPanelOverview:
                              !readerRegime.showOversizedPanelOverview,
                          })
                        }
                        className={`px-3 py-1 rounded-lg font-bold text-xs shrink-0 cursor-pointer ${
                          readerRegime.showOversizedPanelOverview
                            ? 'bg-amber-400 text-[#09090D]'
                            : 'bg-white/10 text-slate-300'
                        }`}
                      >
                        {readerRegime.showOversizedPanelOverview
                          ? tr.on
                          : tr.off}
                      </button>
                    </div>
                  )}

                <div className="bg-[#09090D]/60 rounded-xl px-3 py-2 border border-white/[0.08] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-slate-200 font-semibold text-xs">
                      {tr.reduceMotionLabel}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {tr.reduceMotionHint}
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      updateReaderRegime({
                        reduceMotion: !readerRegime.reduceMotion,
                      })
                    }
                    className={`px-3 py-1 rounded-lg font-bold text-xs shrink-0 cursor-pointer ${
                      readerRegime.reduceMotion
                        ? 'bg-amber-400 text-[#09090D]'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {readerRegime.reduceMotion ? tr.on : tr.off}
                  </button>
                </div>
              </div>

              {/* Full Page 2-Page Spread option */}
              {readingMode === 'full_page' && (
                <div className="bg-[#09090D]/60 rounded-xl px-3 py-2 border border-white/[0.08] flex items-center justify-between gap-3">
                  <div>
                    <div className="text-slate-200 font-semibold text-xs">
                      {tr.twoPageSpread}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {tr.twoPageSpreadHint}
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      updateReaderRegime({
                        fullPageSpread: !readerRegime.fullPageSpread,
                      })
                    }
                    className={`px-3 py-1 rounded-lg font-bold text-xs shrink-0 cursor-pointer ${
                      readerRegime.fullPageSpread
                        ? 'bg-amber-400 text-[#09090D]'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {readerRegime.fullPageSpread ? tr.on : tr.off}
                  </button>
                </div>
              )}
            </div>
          ) : settingsTab === 'size' ? (
            <div className="space-y-2.5">
              {/* 3 Constant-Letter-Size Presets: Compact 105% | Balanced 125% | Large 155% */}
              <div className="grid grid-cols-3 gap-1.5 bg-[#09090D]/80 p-1 rounded-xl border border-white/10">
                {(['compact', 'balanced', 'large'] as const).map(
                  (presetId) => {
                    const preset = PANEL_SIZE_PRESETS[presetId];
                    const isActive = activePresetId === presetId;
                    return (
                      <button
                        key={presetId}
                        onClick={() => applyPreset(presetId)}
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] sm:text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          isActive
                            ? 'bg-amber-400 text-[#09090D] shadow-md'
                            : 'text-slate-300 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <span>{presetLabels[presetId]}</span>
                        <span
                          className={`text-[10px] font-mono-num ${
                            isActive ? 'text-[#09090D]/80' : 'text-slate-400'
                          }`}
                        >
                          {preset.readingScale}%
                        </span>
                      </button>
                    );
                  }
                )}
              </div>

              {/* Primary Live Slider: Reading Scale (Text Size) 70%–190% + Background Dim 0%–95% */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="bg-[#09090D]/60 rounded-xl px-3 py-2 border border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold text-[11px]">
                      {tr.sliderReadingScale}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono-num font-bold text-[11px]">
                      {panelSizeSettings.readingScale}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={70}
                    max={190}
                    step={5}
                    value={panelSizeSettings.readingScale}
                    onChange={(e) =>
                      updatePanelSizeSettings({
                        readingScale: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
                  />
                </div>

                <div className="bg-[#09090D]/60 rounded-xl px-3 py-2 border border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold text-[11px]">
                      {tr.sliderSpotlightDim}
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
            /* Third tab: More (Language, Padding, Direction, Full Page First, AI Queue, API Key) */
            <div className="space-y-2.5 pt-0.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {/* Language Switcher EN | RU */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    {tr.languageLabel}
                  </span>
                  <div className="flex items-center bg-[#09090D] p-0.5 rounded-lg border border-white/10">
                    <button
                      onClick={() => handleChangeLanguage('en')}
                      className={`px-2 py-0.5 rounded font-bold text-[11px] cursor-pointer ${
                        lang === 'en'
                          ? 'bg-amber-400 text-[#09090D]'
                          : 'text-slate-300'
                      }`}
                    >
                      EN
                    </button>
                    <button
                      onClick={() => handleChangeLanguage('ru')}
                      className={`px-2 py-0.5 rounded font-bold text-[11px] cursor-pointer ${
                        lang === 'ru'
                          ? 'bg-amber-400 text-[#09090D]'
                          : 'text-slate-300'
                      }`}
                    >
                      RU
                    </button>
                  </div>
                </div>

                {/* Frame margin */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    {tr.paddingLabel}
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
                      {tr.paddingNormal}
                    </button>
                    <button
                      onClick={() => setPaddingMode('extra')}
                      className={`px-2 py-0.5 rounded font-bold text-[11px] cursor-pointer ${
                        paddingMode === 'extra'
                          ? 'bg-amber-400 text-[#09090D]'
                          : 'text-slate-300'
                      }`}
                    >
                      {tr.paddingExtra}
                    </button>
                  </div>
                </div>

                {/* Reading direction */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    {tr.directionLabel}
                  </span>
                  <button
                    onClick={handleToggleReadingDirection}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                  >
                    {currentReadingDir === 'rtl'
                      ? tr.directionManga
                      : tr.directionWestern}
                  </button>
                </div>

                {/* Full page first */}
                <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="text-slate-300 text-[11px] font-medium">
                    {tr.fullPageFirstLabel}
                  </span>
                  <button
                    onClick={() =>
                      updateReaderRegime({
                        showFullPageFirst: !readerRegime.showFullPageFirst,
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg font-bold text-[11px] shrink-0 cursor-pointer ${
                      showFullPageFirst
                        ? 'bg-amber-400 text-[#09090D]'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {showFullPageFirst ? tr.on : tr.off}
                  </button>
                </div>
              </div>

              {/* Thumb Peek Button Side (Right | Left | Off) */}
              <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex items-center justify-between gap-2">
                <span className="text-slate-300 text-[11px] font-medium">
                  {tr.thumbButtonLabel}
                </span>
                <div className="flex items-center bg-[#09090D] p-0.5 rounded-lg border border-white/10">
                  {(
                    [
                      {id: 'right', label: tr.thumbRight},
                      {id: 'left', label: tr.thumbLeft},
                      {id: 'off', label: tr.thumbOff},
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() =>
                        updateReaderRegime({thumbButtonSide: opt.id})
                      }
                      className={`px-2.5 py-0.5 rounded font-bold text-[11px] cursor-pointer ${
                        readerRegime.thumbButtonSide === opt.id
                          ? 'bg-amber-400 text-[#09090D]'
                          : 'text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* AI Queue Progress, Model Attribution Pill & Re-analyze Actions */}
              <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-1.5 border border-white/[0.08] flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5 text-slate-300 font-mono-num text-[11px]">
                  {isAnyAnalyzing && (
                    <RefreshCw className="w-3 h-3 animate-spin text-amber-400 shrink-0" />
                  )}
                  <span>
                    {tr.aiQueueProgress}{' '}
                    <strong
                      className={
                        isAllAnalyzed ? 'text-emerald-400' : 'text-amber-400'
                      }
                    >
                      {analyzedCount}
                    </strong>
                    /{pages.length}
                  </span>
                  {currentPage?.analysis?.analyzedByModel && (
                    <span
                      title={currentPage.analysis.fallbackWarning || undefined}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                        currentPage.analysis.fallbackWarning
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                          : 'bg-emerald-500/10 border-emerald-400/25 text-emerald-300'
                      }`}
                    >
                      {tr.analyzedByBadge(currentPage.analysis.analyzedByModel)}
                    </span>
                  )}
                  {aiProvider === 'gemini' &&
                    geminiRatePlan === 'free' &&
                    !isAllAnalyzed &&
                    !isAnyAnalyzing &&
                    !fullComicUnlocked && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-white/5 border border-white/10 text-slate-300">
                        {tr.freeWindowReadyHint(FREE_TIER_ROLLING_WINDOW_PAGES)}
                      </span>
                    )}
                </div>

                <div className="flex items-center gap-1 flex-wrap">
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
                          <span>{tr.resume}</span>
                        </>
                      ) : (
                        <>
                          <Pause className="w-3 h-3 text-amber-400" />
                          <span>{tr.pause}</span>
                        </>
                      )}
                    </button>
                  )}

                  {!isAllAnalyzed &&
                    aiProvider === 'gemini' &&
                    geminiRatePlan === 'free' &&
                    !fullComicUnlocked && (
                      <button
                        onClick={handleFinishEntireComic}
                        title={tr.finishEntireComicTooltip}
                        className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 font-semibold text-[11px] cursor-pointer"
                      >
                        {tr.finishEntireComic}
                      </button>
                    )}

                  {failedCount > 0 && (
                    <button
                      onClick={handleFinishMissingPages}
                      className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 font-semibold text-[11px] cursor-pointer"
                    >
                      {tr.finishMissing}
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
                    <span>{tr.rescanPage(currentPageIndex + 1)}</span>
                  </button>

                  {aiProvider === 'local' &&
                    getFirstConfiguredRemoteAiProvider() && (
                      <button
                        onClick={() => {
                          const remote = getFirstConfiguredRemoteAiProvider();
                          if (!remote) return;
                          setIsQueuePaused(false);
                          runPageAnalysis(currentPageIndex, {
                            forceReanalyze: true,
                            overrideProvider: remote,
                          });
                        }}
                        disabled={isCurrentPageAnalyzing}
                        className="px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 border border-sky-400/40 text-sky-300 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${
                            isCurrentPageAnalyzing ? 'animate-spin' : ''
                          }`}
                        />
                        <span>{tr.rescanWithAi(currentPageIndex + 1)}</span>
                      </button>
                    )}

                  <button
                    onClick={() => {
                      void handleReanalyzeEntireComic();
                    }}
                    title={tr.reanalyzeEntireComicTooltip}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-amber-400/30 text-amber-200 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3 text-amber-400" />
                    <span>{tr.reanalyzeEntireComic}</span>
                  </button>
                </div>
              </div>

              {/* Portable .comix.json Export / Import & Live Local Wi-Fi Sync */}
              <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-2 border border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-200 font-semibold text-[11px] whitespace-nowrap">
                  .comix.json
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleExportComixJson}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <FileDown className="w-3 h-3 text-amber-400" />
                    <span>{tr.exportComixJson}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => comixJsonInputRef.current?.click()}
                    className="px-2 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/40 text-teal-200 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <FileUp className="w-3 h-3 text-teal-300" />
                    <span>{tr.importComixJson}</span>
                  </button>
                  {!isStaticHost && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeComic) {
                          void syncFromPcForMeta(activeComic, false);
                        }
                      }}
                      className="px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Wifi className="w-3 h-3 text-sky-300" />
                      <span>{tr.syncFromPc}</span>
                    </button>
                  )}
                  <input
                    ref={comixJsonInputRef}
                    type="file"
                    accept=".json,application/json,*/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file && activeComic) {
                        void handleImportComixJsonFile(activeComic.id, file);
                      }
                    }}
                  />
                </div>
              </div>

              {/* AI Provider + API Key (Offline / Puter / OpenRouter / Gemini / ChatGPT) */}
              <div className="bg-[#09090D]/60 rounded-xl px-2.5 py-2 border border-white/[0.08] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-slate-200 font-semibold text-[11px] whitespace-nowrap">
                      {tr.aiProviderLabel}
                    </span>
                    <div className="flex flex-wrap items-center p-0.5 rounded-lg bg-[#121218] border border-white/10 gap-0.5">
                      {(
                        [
                          {id: 'local', label: tr.providerLocalLabel, activeClass: 'bg-teal-400 text-[#09090D]'},
                          {id: 'puter', label: tr.providerPuterLabel, activeClass: 'bg-sky-400 text-[#09090D]'},
                          {id: 'openrouter', label: tr.providerOpenRouterLabel, activeClass: 'bg-violet-400 text-[#09090D]'},
                          {id: 'gemini', label: tr.providerGeminiLabel, activeClass: 'bg-amber-400 text-[#09090D]'},
                          {id: 'openai', label: tr.providerOpenAiLabel, activeClass: 'bg-emerald-400 text-[#09090D]'},
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setAiProvider(opt.id);
                            setAiProviderState(opt.id);
                            setQueueTick((t) => t + 1);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                            aiProvider === opt.id
                              ? opt.activeClass
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
                      hasActiveProviderKey
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                        : 'bg-white/5 text-slate-400 border border-white/10'
                    }`}
                  >
                    {aiProvider === 'local'
                      ? tr.localModeReadyBadge
                      : hasActiveProviderKey
                        ? tr.directModeBadge
                        : isStaticHost || aiProvider !== 'gemini'
                          ? tr.needApiKeyBadge
                          : tr.serverApiBadge}
                  </span>
                </div>

                {/* Gemini API Rate Plan (Free Tier Safe 5 RPM + 4-Page Batch vs Paid Tier Fast) & Accuracy Mode */}
                {aiProvider === 'gemini' && (
                  <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-300 font-semibold text-[11px] whitespace-nowrap">
                        {tr.ratePlanLabel}
                      </span>
                      <div className="flex flex-wrap items-center p-0.5 rounded-lg bg-[#121218] border border-white/10 gap-0.5">
                        {(
                          [
                            {id: 'free', label: tr.ratePlanFree},
                            {id: 'paid', label: tr.ratePlanPaid},
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setGeminiRatePlan(opt.id);
                              setGeminiRatePlanState(opt.id);
                              if (opt.id === 'free' && aiAccuracyMode === 'max') {
                                setAiAccuracyMode('balanced');
                                setAiAccuracyModeState('balanced');
                              }
                              setShowDailyQuotaBanner(false);
                              setQueueTick((t) => t + 1);
                            }}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                              geminiRatePlan === opt.id
                                ? 'bg-amber-400 text-[#09090D]'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-300 font-semibold text-[11px] whitespace-nowrap">
                        {tr.aiAccuracyLabel}
                      </span>
                      <div className="flex flex-wrap items-center p-0.5 rounded-lg bg-[#121218] border border-white/10 gap-0.5">
                        {(
                          [
                            {id: 'balanced', label: tr.aiAccuracyBalanced},
                            {id: 'max', label: tr.aiAccuracyMax},
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setAiAccuracyMode(opt.id);
                              setAiAccuracyModeState(opt.id);
                              if (opt.id === 'max' && geminiRatePlan === 'free') {
                                setGeminiRatePlan('paid');
                                setGeminiRatePlanState('paid');
                              }
                            }}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                              aiAccuracyMode === opt.id
                                ? 'bg-amber-400 text-[#09090D]'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {aiProvider === 'local' ? (
                  <p className="text-[11px] text-teal-200/90 leading-snug">
                    {tr.providerLocalDescription}
                  </p>
                ) : aiProvider === 'puter' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-300">
                      {tr.puterDescription}
                    </span>
                    {puterSignedIn ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await signOutPuter();
                          setPuterSignedIn(false);
                        }}
                        className="h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 font-semibold text-[11px] shrink-0 cursor-pointer"
                      >
                        {tr.puterSignOutBtn}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await signInWithPuter();
                            setPuterSignedIn(isPuterSignedIn());
                            setQueueTick((t) => t + 1);
                          } catch (err: unknown) {
                            setErrorBanner(
                              err instanceof Error
                                ? err.message
                                : 'Puter sign-in failed'
                            );
                          }
                        }}
                        className="h-7 px-2.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-[#09090D] font-bold text-[11px] shrink-0 cursor-pointer"
                      >
                        {tr.puterSignInBtn}
                      </button>
                    )}
                  </div>
                ) : aiProvider === 'openrouter' ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void startOpenRouterOAuth()}
                        className="h-7 px-2.5 rounded-lg bg-violet-400 hover:bg-violet-300 text-[#09090D] font-bold text-[11px] shrink-0 cursor-pointer"
                      >
                        {tr.openRouterConnectBtn}
                      </button>
                      <input
                        type="password"
                        value={customOpenRouterKeyInput}
                        onChange={(e) =>
                          setCustomOpenRouterKeyInput(e.target.value)
                        }
                        onKeyDown={(e) => e.stopPropagation()}
                        placeholder={tr.openRouterKeyPlaceholder}
                        autoComplete="off"
                        className="flex-1 min-w-[140px] h-7 px-2 rounded-lg bg-[#121218] border border-white/15 focus:border-violet-400/60 focus:outline-none text-[11px] text-slate-100 placeholder:text-slate-500"
                      />
                      <button
                        onClick={() => {
                          const trimmed = customOpenRouterKeyInput.trim();
                          setCustomOpenRouterApiKey(trimmed);
                          setHasSavedOpenRouterKey(Boolean(trimmed));
                          setQueueTick((t) => t + 1);
                        }}
                        className="h-7 px-2.5 rounded-lg bg-violet-400 hover:bg-violet-300 text-[#09090D] font-bold text-[11px] shrink-0 cursor-pointer"
                      >
                        {tr.save}
                      </button>
                      {hasSavedOpenRouterKey && (
                        <button
                          onClick={() => {
                            setCustomOpenRouterKeyInput('');
                            setCustomOpenRouterApiKey('');
                            setHasSavedOpenRouterKey(false);
                            setQueueTick((t) => t + 1);
                          }}
                          className="h-7 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-slate-300 font-semibold text-[11px] shrink-0 cursor-pointer"
                          title={tr.resetKeyTooltip}
                        >
                          {tr.reset}
                        </button>
                      )}
                    </div>
                  </div>
                ) : aiProvider === 'gemini' ? (
                  <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                    <input
                      type="password"
                      value={customGeminiKeyInput}
                      onChange={(e) => setCustomGeminiKeyInput(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      placeholder={tr.customApiKeyPlaceholder}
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
                      {tr.save}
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
                        title={tr.resetKeyTooltip}
                      >
                        {tr.reset}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                      <input
                        type="password"
                        value={customOpenAiKeyInput}
                        onChange={(e) => setCustomOpenAiKeyInput(e.target.value)}
                        onKeyDown={(e) => e.stopPropagation()}
                        placeholder={tr.openAiModalPlaceholder}
                        autoComplete="off"
                        className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-[#121218] border border-white/15 focus:border-emerald-400/60 focus:outline-none text-[11px] text-slate-100 placeholder:text-slate-500"
                      />
                      <button
                        onClick={() => {
                          const trimmed = customOpenAiKeyInput.trim();
                          setCustomOpenAiApiKey(trimmed);
                          setHasSavedOpenAiKey(Boolean(trimmed));
                          setQueueTick((t) => t + 1);
                        }}
                        className="h-7 px-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#09090D] font-bold text-[11px] shrink-0 cursor-pointer"
                      >
                        {tr.save}
                      </button>
                      {hasSavedOpenAiKey && (
                        <button
                          onClick={() => {
                            setCustomOpenAiKeyInput('');
                            setCustomOpenAiApiKey('');
                            setHasSavedOpenAiKey(false);
                            setQueueTick((t) => t + 1);
                          }}
                          className="h-7 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-slate-300 font-semibold text-[11px] shrink-0 cursor-pointer"
                          title={tr.resetKeyTooltip}
                        >
                          {tr.reset}
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 leading-snug">
                      {tr.openAiModalNote}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. ULTRA-SLIM AUTO-HIDING FLOATING BOTTOM HUD */}
      {oauthToast && (
        <div className="fixed bottom-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-2xl bg-emerald-950/95 border border-emerald-400/45 text-emerald-100 text-xs sm:text-sm font-semibold shadow-2xl pointer-events-none">
          {oauthToast}
        </div>
      )}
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
              (isPageOnlyMode ||
                activePanelIndex <=
                  (showFullPageFirst && readingMode === 'cinema_zoom' ? -1 : 0))
            }
            className="h-8 w-8 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center text-slate-200 shrink-0 cursor-pointer"
            aria-label={tr.prevAria}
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
            aria-label={tr.pageScrubberAria}
            className="flex-1 min-w-[60px] accent-amber-400 cursor-pointer h-1.5 bg-white/15 rounded-lg"
          />

          <button
            onClick={handleNextPanelOrPage}
            disabled={
              currentPageIndex >= pages.length - 1 &&
              (isPageOnlyMode ||
                activePanelIndex >= Math.max(0, totalPanelsOnPage - 1))
            }
            className="h-8 w-8 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-30 text-[#09090D] flex items-center justify-center shrink-0 cursor-pointer"
            aria-label={tr.nextAria}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </footer>
    </div>
  );
}
