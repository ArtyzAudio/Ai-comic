export type AppLanguage = 'en' | 'ru';

export const APP_LANGUAGE_STORAGE_KEY = 'comix_ai_lang_v1';

export function loadSavedLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem(APP_LANGUAGE_STORAGE_KEY);
    if (saved === 'ru' || saved === 'en') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'en';
}

export function saveLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APP_LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors
  }
}

export interface Translations {
  // Common
  appTitle: string;
  close: string;
  save: string;
  reset: string;
  retry: string;
  on: string;
  off: string;
  backToLibrary: string;
  library: string;

  // Library Screen
  navLibrary: string;
  navModes: string;
  navFeatures: string;
  uploadArchive: string;
  apiKeySavedTooltip: string;
  apiKeyMissingTooltip: string;
  apiKeyButtonSaved: string;
  apiKeyButtonMissing: string;
  heroBadge: string;
  heroTitle: string;
  heroDescription: string;
  downloadDemoCbz: string;
  installPwa: string;
  addToHomeIos: string;
  featureCinemaTitle: string;
  featureCinemaDesc: string;
  featureSoftStageTitle: string;
  featureSoftStageDesc: string;
  featureTabletProTitle: string;
  featureTabletProDesc: string;
  recentComics: string;
  recentComicsSubtitle: string;
  openDemoIssue: string;
  emptyLibraryTitle: string;
  emptyLibraryDesc: string;
  chooseFile: string;
  launchDemo: string;
  deleteFromLibrary: string;
  directionWestern: string;
  directionManga: string;
  aiProgressLabel: (done: number, total: number) => string;
  pageOfTotal: (current: number, total: number) => string;
  kbUnit: string;
  mbUnit: string;
  arch1Title: string;
  arch1Desc: string;
  arch2Title: string;
  arch2Desc: string;
  arch3Title: string;
  arch3Desc: string;
  iosModalTitle: string;
  iosModalStep1: string;
  iosModalStep2: string;
  iosModalStep3: string;
  gotIt: string;

  // API Key Modal
  apiModalTitle: string;
  apiModalSubtitle: string;
  apiModalLabel: string;
  apiModalPlaceholder: string;
  apiModalShowKey: string;
  apiModalHideKey: string;
  apiModalGetFreeKey: string;
  apiModalSecurityNote: string;
  apiModalSaveAndStart: string;
  apiModalSkipForNow: string;
  apiModalErrorEmpty: string;
  apiModalErrorShort: string;
  providerGeminiLabel: string;
  providerOpenAiLabel: string;
  providerPuterLabel: string;
  providerOpenRouterLabel: string;
  puterBadgeEasyFree: string;
  puterSignInBtn: string;
  puterSignedInAs: (username: string) => string;
  puterSignOutBtn: string;
  puterDescription: string;
  openRouterConnectBtn: string;
  openRouterConnectedBadge: string;
  openRouterDescription: string;
  openRouterKeyLabel: string;
  openRouterKeyPlaceholder: string;
  openRouterOAuthSuccessToast: string;
  openAiModalLabel: string;
  openAiModalPlaceholder: string;
  openAiModalGetKey: string;
  openAiModalNote: string;
  aiProviderLabel: string;
  aiAccuracyLabel: string;
  aiAccuracyBalanced: string;
  aiAccuracyMax: string;
  ratePlanLabel: string;
  ratePlanFree: string;
  ratePlanPaid: string;
  errOpenAiQuota: string;

  // Reading Modes
  modeCinemaZoom: string;
  modeCinemaZoomShort: string;
  modeTabletPro: string;
  modeTabletProShort: string;
  modeSmartGrid: string;
  modeSmartGridShort: string;
  modeSoftStage: string;
  modeSoftStageShort: string;
  modeFullPage: string;
  modeFullPageShort: string;

  // Transition Styles (Cinema Zoom)
  transitionSectionTitle: string;
  transitionCinemaGlide: string;
  transitionPageContext: string;
  transitionSoftDissolve: string;
  transitionFastSnap: string;

  // Transition Speeds
  speedSectionTitle: string;
  speedCalm: string;
  speedSmooth: string;
  speedFast: string;

  // Full Page options
  twoPageSpread: string;
  twoPageSpreadHint: string;
  reduceMotionLabel: string;
  reduceMotionHint: string;
  focusTallPanelTextLabel: string;
  focusTallPanelTextHint: string;
  panelFocusModeTitle: string;
  panelFocusSmart: string;
  panelFocusSmartHint: string;
  panelFocusSimple: string;
  panelFocusSimpleHint: string;
  panelFocusClose: string;
  panelFocusCloseHint: string;
  showOversizedPanelOverviewLabel: string;
  showOversizedPanelOverviewHint: string;

  // HUD & Badges
  pageOnlyBadge: (page: number, total: number) => string;
  pageFullBadge: (page: number, total: number) => string;
  pagePanelBadge: (page: number, total: number, panel: number, totalPanels: number) => string;
  compactPagePanelBadge: (page: number, panel: number, totalPanels: number) => string;
  showHudTooltip: string;
  settingsSizePill: string;
  settingsSizeTooltip: string;
  fullscreenEnterTooltip: string;
  fullscreenExitTooltip: string;
  overviewTag: string;
  zoomStepTag: (idx: number, total: number) => string;
  nextZoomTextHint: (totalZooms: number) => string;
  nextMoreTextHint: (nextIdx: number, totalZooms: number) => string;
  nextPanelOneHint: string;
  fullscreenEnterAria: string;
  fullscreenExitAria: string;
  iosFullscreenToastPrefix: string;
  iosFullscreenToastAction: string;
  dismissToast: string;
  aiSlicingPage: (page: number) => string;
  aiSlicingBatch: (startPage: number, endPage: number) => string;
  forceSliceButton: string;
  forceSliceTooltip: string;
  resetZoom1x: string;
  prevAria: string;
  nextAria: string;
  pageScrubberAria: string;
  zoomToggleTitle: string;
  pageMapHeader: (page: number, count: number) => string;
  tapPanelHint: string;

  // Settings Sheet
  settingsTitle: string;
  tabSize: string;
  tabRegime: string;
  tabMore: string;
  closeSettings: string;
  presetCompact: string;
  presetBalanced: string;
  presetLarge: string;
  sliderReadingScale: string;
  sliderSpotlightDim: string;
  thumbButtonLabel: string;
  thumbRight: string;
  thumbLeft: string;
  thumbOff: string;
  peekFullPageTooltip: string;
  peekReturnTooltip: string;
  paddingLabel: string;
  paddingNormal: string;
  paddingExtra: string;
  directionLabel: string;
  fullPageFirstLabel: string;
  aiQueueProgress: string;
  pause: string;
  resume: string;
  finishMissing: string;
  finishEntireComic: string;
  finishEntireComicTooltip: string;
  freeWindowReadyHint: (ahead: number) => string;
  rescanPage: (page: number) => string;
  reanalyzeEntireComic: string;
  reanalyzeEntireComicTooltip: string;
  analyzedByBadge: (model: string) => string;
  aiFallbackToast: (warning: string) => string;
  dailyQuotaBanner: string;
  switchToPuterFreeBtn: string;
  errFreeDailyQuotaExhausted: string;
  customApiKeyLabel: string;
  directModeBadge: string;
  needApiKeyBadge: string;
  serverApiBadge: string;
  customApiKeyPlaceholder: string;
  resetKeyTooltip: string;
  languageLabel: string;
  aiStatusTooltip: string;

  // Offline slicer & .comix.json import/export
  providerLocalLabel: string;
  providerLocalBadge: string;
  providerLocalDescription: string;
  localModeReadyBadge: string;
  exportComixJson: string;
  importComixJson: string;
  syncFromPc: string;
  comixJsonExportedToast: (count: number) => string;
  comixJsonImportedToast: (count: number) => string;
  comixJsonSyncNotFoundToast: string;
  comixJsonInvalidToast: (msg: string) => string;
  rescanWithAi: (page: number) => string;

  // Errors & status messages
  errOpenFromStorage: string;
  errArchiveOpen: string;
  errDownloadDemo: string;
  errAiOverloaded: string;
  errAiNoKey: string;
  errAiInvalidKey: string;
  errAiNoPanels: string;
  errServerUnavailable: string;
  errRequestTooLarge: string;
  preparingDemo: string;
}

const EN: Translations = {
  appTitle: 'ComiX AI',
  close: 'Close',
  save: 'Save',
  reset: 'Reset',
  retry: 'Retry',
  on: 'On',
  off: 'Off',
  backToLibrary: 'Back to Library',
  library: 'Library',

  navLibrary: 'Library',
  navModes: 'Reading Modes',
  navFeatures: 'Smart Slicing',
  uploadArchive: 'Open .CBZ / .CBR',
  apiKeySavedTooltip: 'Gemini API key saved (click to change)',
  apiKeyMissingTooltip: 'Set Gemini API key',
  apiKeyButtonSaved: 'API Key',
  apiKeyButtonMissing: 'Add API Key',
  heroBadge: 'Smart AI Comic Reader · 11" Tablets, iPhone & Desktop PWA',
  heroTitle: 'Silky panel-by-panel .CBZ & .CBR reading without clipped bubbles',
  heroDescription:
    'Load any .CBZ, .CBR, or .ZIP comic archive 100% locally in your browser. AI detects every panel and speech bubble, expands frames for text-safe cropping, and caches everything in IndexedDB for instant offline reading.',
  downloadDemoCbz: 'Download Demo .CBZ',
  installPwa: 'Install App (PWA)',
  addToHomeIos: 'Add to Home Screen (iOS)',
  featureCinemaTitle: 'Cinema Zoom & Soft Stage',
  featureCinemaDesc:
    'Smooth GPU camera glides with dual-layer spotlight crossfades, or calm panel cross-dissolves on a clean dark stage.',
  featureSoftStageTitle: 'Tablet PRO & Smart Grid',
  featureSoftStageDesc:
    '40/60 split-stage with clickable page minimap on landscape tablets, or adaptive 2-up vertical scroll in portrait.',
  featureTabletProTitle: 'Full Page & 2-Page Spread',
  featureTabletProDesc:
    'Classic unobstructed full-page reading with optional 2-page spread on wide screens and pinch/double-tap zoom.',
  recentComics: 'Recent Comics',
  recentComicsSubtitle:
    'All pages and AI panel layouts are cached locally in IndexedDB with zero repeat requests',
  openDemoIssue: 'Open Demo Issue',
  emptyLibraryTitle: 'Your library is empty',
  emptyLibraryDesc:
    'Upload a .CBZ / .CBR archive from your tablet, phone, or computer, or try the built-in demo issue.',
  chooseFile: 'Choose .CBZ / .CBR File',
  launchDemo: 'Launch Demo Issue',
  deleteFromLibrary: 'Remove from library',
  directionWestern: 'Western (→)',
  directionManga: 'Manga (←)',
  aiProgressLabel: (done, total) => `AI: ${done} / ${total} pp.`,
  pageOfTotal: (current, total) => `Page ${current} of ${total}`,
  kbUnit: 'KB',
  mbUnit: 'MB',
  arch1Title: '01. 100% Local Archive Extraction',
  arch1Desc:
    'CBZ (JSZip) and CBR (WASM unrar) unpack directly on your device — zero server uploads, even for large 200 MB issues.',
  arch2Title: '02. Text-Safe Panel Geometry',
  arch2Desc:
    'AI detects every panel and protruding speech bubble or gutter caption so frames never slice through dialogue.',
  arch3Title: '03. Instant IndexedDB Cache',
  arch3Desc:
    'Unpacked pages and panel coordinates stay cached on your device for instant offline reopening.',
  iosModalTitle: 'Install ComiX AI on iPhone / iPad',
  iosModalStep1: 'Tap the Share button in the Safari toolbar.',
  iosModalStep2: 'Scroll down and choose Add to Home Screen.',
  iosModalStep3: 'Launch ComiX AI fullscreen without Safari browser bars.',
  gotIt: 'Got it',

  apiModalTitle: 'Enter your free Gemini API key (once for this device)',
  apiModalSubtitle:
    'Used for smart AI panel and speech-bubble detection directly in your browser with no backend server.',
  apiModalLabel: 'Gemini API key',
  apiModalPlaceholder: 'AIzaSy...',
  apiModalShowKey: 'Show key',
  apiModalHideKey: 'Hide key',
  apiModalGetFreeKey: 'Get a free key in Google AI Studio',
  apiModalSecurityNote:
    'Your key is stored only in this device’s localStorage and sent directly to Google Gemini API. You can change it anytime in Settings.',
  apiModalSaveAndStart: 'Save & Start',
  apiModalSkipForNow: 'Skip for now (go to library)',
  apiModalErrorEmpty: 'Please paste your API key.',
  apiModalErrorShort: 'That key looks too short. Make sure you copied the full key.',
  providerGeminiLabel: 'Google Gemini',
  providerOpenAiLabel: 'ChatGPT (OpenAI)',
  providerPuterLabel: 'Puter (Free)',
  providerOpenRouterLabel: 'OpenRouter',
  puterBadgeEasyFree: 'Easiest · Free · No API Key',
  puterSignInBtn: 'Sign in with Puter (Free, No API Key)',
  puterSignedInAs: (username) => `Signed in as ${username}`,
  puterSignOutBtn: 'Sign out',
  puterDescription:
    'No API key needed! Sign in with a free Puter account and start reading immediately.',
  openRouterConnectBtn: 'Connect OpenRouter (1-Click Login)',
  openRouterConnectedBadge: 'Connected via OpenRouter',
  openRouterDescription:
    '1-click browser OAuth login (no manual key copy-pasting) or paste an sk-or-... key below.',
  openRouterKeyLabel: 'OpenRouter API key (optional manual fallback)',
  openRouterKeyPlaceholder: 'sk-or-v1-...',
  openRouterOAuthSuccessToast: 'OpenRouter connected! Ready to slice comics.',
  openAiModalLabel: 'OpenAI API key',
  openAiModalPlaceholder: 'sk-...',
  openAiModalGetKey: 'Open OpenAI Keys (ChatGPT Account)',
  openAiModalNote:
    'Uses your OpenAI API key directly from your browser. (Note: OpenAI does not allow web apps to spend ChatGPT Plus consumer subscriptions directly without an API key.)',
  aiProviderLabel: 'AI Provider:',
  aiAccuracyLabel: 'AI Model Accuracy:',
  aiAccuracyBalanced: 'Balanced (Gemini 4 Hydrogen)',
  aiAccuracyMax: 'Max Smart (Gemini 4 Neon · Paid)',
  ratePlanLabel: 'API Rate Plan:',
  ratePlanFree: 'Free Tier (Safe 5 RPM + Batch)',
  ratePlanPaid: 'Paid Tier (Fast)',
  errOpenAiQuota:
    'OpenAI API credits exhausted or billing not enabled. Check platform.openai.com or switch to Google Gemini.',

  modeCinemaZoom: 'Cinema Zoom',
  modeCinemaZoomShort: 'Cinema',
  modeTabletPro: 'Tablet PRO',
  modeTabletProShort: 'PRO',
  modeSmartGrid: 'Smart Grid',
  modeSmartGridShort: 'Grid',
  modeSoftStage: 'Soft Stage',
  modeSoftStageShort: 'Stage',
  modeFullPage: 'Full Page',
  modeFullPageShort: 'Page',

  transitionSectionTitle: 'Cinema Zoom Transition',
  transitionCinemaGlide: 'Cinema Glide',
  transitionPageContext: 'Page Context',
  transitionSoftDissolve: 'Soft Dissolve',
  transitionFastSnap: 'Fast Snap',

  speedSectionTitle: 'Transition Speed',
  speedCalm: 'Calm',
  speedSmooth: 'Smooth',
  speedFast: 'Fast',

  twoPageSpread: '2-Page Spread (Landscape)',
  twoPageSpreadHint: 'Show two pages side by side on wide landscape screens',
  reduceMotionLabel: 'Reduce Motion (Anti-Dizziness)',
  reduceMotionHint: 'Use calm zero-pan cross-dissolve on every transition',
  focusTallPanelTextLabel: 'Auto-Focus Small Text',
  focusTallPanelTextHint: 'Smartly frame dialogue clusters inside wide or tall panels',
  panelFocusModeTitle: 'Panel Focus Mode',
  panelFocusSmart: 'Smart',
  panelFocusSmartHint: '1 tap per normal panel · zooms text only on truly oversized/dense panels',
  panelFocusSimple: 'Simple (1 Tap = 1 Panel)',
  panelFocusSimpleHint: 'Strictly 1 tap per whole panel everywhere — zero sub-zooms',
  panelFocusClose: 'Close Text (Small Screens)',
  panelFocusCloseHint: 'Sensitive text magnification for narrow phone screens & wide strips',
  showOversizedPanelOverviewLabel: 'Show Full Tall Panel First',
  showOversizedPanelOverviewHint: 'Show the entire tall/oversized panel before zooming into text clusters',

  pageOnlyBadge: (page, total) => `Page ${page}/${total}`,
  pageFullBadge: (page, total) => `Page ${page}/${total} • Full Page`,
  pagePanelBadge: (page, total, panel, totalPanels) =>
    `Page ${page}/${total} • Panel ${panel}/${totalPanels}`,
  compactPagePanelBadge: (page, panel, totalPanels) =>
    `Page ${page} • Panel ${panel}/${totalPanels}`,
  showHudTooltip: 'Show controls (H)',
  settingsSizePill: 'Settings',
  settingsSizeTooltip: 'Open reading & size settings',
  fullscreenEnterTooltip: 'Fullscreen (F)',
  overviewTag: 'Overview',
  zoomStepTag: (idx, total) => `Zoom ${idx}/${total}`,
  nextZoomTextHint: (totalZooms) =>
    totalZooms > 1 ? `Next: Zoom text (1/${totalZooms})` : 'Next: Zoom text',
  nextMoreTextHint: (nextIdx, totalZooms) =>
    `Next: More text (${nextIdx}/${totalZooms})`,
  nextPanelOneHint: 'Next: Panel 1',
  fullscreenExitTooltip: 'Exit Fullscreen (F)',
  fullscreenEnterAria: 'Enter fullscreen',
  fullscreenExitAria: 'Exit fullscreen',
  iosFullscreenToastPrefix: 'For true fullscreen on iPhone without Safari bars:',
  iosFullscreenToastAction: 'Share → Add to Home Screen',
  dismissToast: 'Dismiss hint',
  aiSlicingPage: (page) => `AI slicing page ${page}...`,
  aiSlicingBatch: (startPage, endPage) =>
    startPage === endPage
      ? `AI slicing page ${startPage}...`
      : `AI slicing pages ${startPage}–${endPage}...`,
  forceSliceButton: 'Force slice',
  forceSliceTooltip: 'Force split this page into individual panels',
  resetZoom1x: 'Reset 1×',
  prevAria: 'Previous',
  nextAria: 'Next',
  pageScrubberAria: 'Page scrubber',
  zoomToggleTitle: 'Toggle 1.8× zoom (or double-tap)',
  pageMapHeader: (page, count) => `Page ${page} • ${count} panels`,
  tapPanelHint: 'Tap any panel',

  settingsTitle: 'Reader Settings',
  tabSize: 'Size',
  tabRegime: 'Mode',
  tabMore: 'More',
  closeSettings: 'Close settings',
  presetCompact: 'Compact',
  presetBalanced: 'Balanced',
  presetLarge: 'Large',
  sliderReadingScale: 'Reading Scale (Text Size)',
  sliderSpotlightDim: 'Background dim',
  thumbButtonLabel: 'Thumb Peek:',
  thumbRight: 'Right',
  thumbLeft: 'Left',
  thumbOff: 'Off',
  peekFullPageTooltip: 'Peek full page',
  peekReturnTooltip: 'Return to panel',
  paddingLabel: 'Frame margin:',
  paddingNormal: 'Normal',
  paddingExtra: '+Extra',
  directionLabel: 'Reading order:',
  fullPageFirstLabel: 'Full page first:',
  aiQueueProgress: 'AI progress:',
  pause: 'Pause',
  resume: 'Resume',
  finishMissing: 'Finish missing',
  finishEntireComic: 'Finish entire comic',
  finishEntireComicTooltip:
    'Pre-analyze all remaining pages of this issue in 4-page batches',
  freeWindowReadyHint: (ahead) => `Window ready (${ahead} pp. ahead)`,
  rescanPage: (page) => `Rescan p. ${page}`,
  reanalyzeEntireComic: 'Re-analyze Entire Comic',
  reanalyzeEntireComicTooltip: 'Clear cached AI analyses for this comic and re-analyze all pages fresh',
  analyzedByBadge: (model) => `Analyzed by: ${model}`,
  aiFallbackToast: (warning) => `AI Model Fallback: ${warning}`,
  dailyQuotaBanner:
    'Google Free Tier daily smart-model quota (20 req/day) reached — fell back to Lite. Switch to Puter (Free) or link AI Studio billing for unlimited Gemini 4.',
  switchToPuterFreeBtn: 'Switch to Puter (Free)',
  errFreeDailyQuotaExhausted:
    'Google Free Tier daily quota reached (20 req/day). Switch to Puter (Free) in Settings → More or link AI Studio billing.',
  customApiKeyLabel: 'Gemini API Key:',
  directModeBadge: 'Direct (browser)',
  needApiKeyBadge: 'Key needed',
  serverApiBadge: 'Server /api',
  customApiKeyPlaceholder: 'AIza... (leave empty for /api)',
  resetKeyTooltip: 'Clear saved key',
  languageLabel: 'Language:',
  aiStatusTooltip: 'Background AI queue status',

  providerLocalLabel: 'Offline (Free · No AI)',
  providerLocalBadge: 'Instant · Zero Limits',
  providerLocalDescription:
    'Instant client-side gutter & border slicer (< 50ms/page). Works 100% offline with zero API keys and zero rate limits. Supports both white & black gutters.',
  localModeReadyBadge: 'Offline · Zero Limits',
  exportComixJson: 'Export AI .json',
  importComixJson: 'Import AI .json',
  syncFromPc: 'Sync from PC',
  comixJsonExportedToast: (count) =>
    `Exported AI analysis for ${count} pages (.comix.json)`,
  comixJsonImportedToast: (count) =>
    `Imported AI analysis for ${count} pages!`,
  comixJsonSyncNotFoundToast:
    'No matching .comix.json found in local-analyses/ on PC.',
  comixJsonInvalidToast: (msg) => `Import failed: ${msg}`,
  rescanWithAi: (page) => `AI Rescan p. ${page}`,

  errOpenFromStorage: 'Could not open comic from local storage.',
  errArchiveOpen: 'Could not open archive.',
  errDownloadDemo: 'Could not download demo .CBZ.',
  errAiOverloaded: 'AI service is temporarily busy. Tap Retry.',
  errAiNoKey: 'Gemini API key is missing. Add your free key in Settings → More.',
  errAiInvalidKey: 'Invalid Gemini API key. Check it in Settings → More.',
  errAiNoPanels: 'Could not detect panels on this page. Tap Retry.',
  errServerUnavailable:
    'Backend /api is unavailable on static hosting. Add your free Gemini API key in Settings → More.',
  errRequestTooLarge: 'Request payload exceeded server limit.',
  preparingDemo: 'Generating demo comic...',
};

const RU: Translations = {
  appTitle: 'ComiX AI',
  close: 'Закрыть',
  save: 'Сохранить',
  reset: 'Сброс',
  retry: 'Повторить',
  on: 'Вкл',
  off: 'Выкл',
  backToLibrary: 'Назад в библиотеку',
  library: 'Библиотека',

  navLibrary: 'Библиотека',
  navModes: 'Режимы чтения',
  navFeatures: 'Точная нарезка',
  uploadArchive: 'Загрузить .CBZ / .CBR',
  apiKeySavedTooltip: 'Gemini API ключ сохранён (нажмите, чтобы изменить)',
  apiKeyMissingTooltip: 'Указать Gemini API ключ',
  apiKeyButtonSaved: 'API ключ',
  apiKeyButtonMissing: 'Ввести ключ',
  heroBadge: 'Умный ИИ-ридер · Планшеты 11", iPhone и ПК (PWA)',
  heroTitle: 'Плавная покадровая нарезка .CBZ и .CBR без обрезанных пузырей',
  heroDescription:
    'Загрузите любой архив .CBZ, .CBR или .ZIP полностью локально в браузере. ИИ определяет геометрию каждого кадра и выступающих пузырей, расширяет рамки с защитой текста и кэширует всё в IndexedDB для мгновенного офлайн-чтения.',
  downloadDemoCbz: 'Скачать демо .CBZ',
  installPwa: 'Установить (PWA)',
  addToHomeIos: 'На экран «Домой» (iOS)',
  featureCinemaTitle: 'Кино-зум и Мягкая сцена',
  featureCinemaDesc:
    'Спокойный GPU-полёт камеры с двойным кроссфейдом маски или мягкое растворение кадров на тёмной сцене.',
  featureSoftStageTitle: 'Планшет PRO и Умная сетка',
  featureSoftStageDesc:
    'Сплит 40/60 с кликабельной картой страницы на планшете или адаптивная 2-колоночная лента в портрете.',
  featureTabletProTitle: 'Вся страница и разворот',
  featureTabletProDesc:
    'Классическое чтение целых страниц с режимом разворота 2 страниц на широких экранах и зумом.',
  recentComics: 'Недавние комиксы',
  recentComicsSubtitle:
    'Все страницы и разметка кадров сохраняются локально в IndexedDB без повторных запросов',
  openDemoIssue: 'Открыть демо-выпуск',
  emptyLibraryTitle: 'Ваша библиотека пока пуста',
  emptyLibraryDesc:
    'Загрузите файл .CBZ / .CBR с планшета, телефона или ПК, либо откройте встроенный демо-комикс.',
  chooseFile: 'Выбрать файл .CBZ / .CBR',
  launchDemo: 'Запустить демо-выпуск',
  deleteFromLibrary: 'Удалить из библиотеки',
  directionWestern: 'Западный (→)',
  directionManga: 'Манга (←)',
  aiProgressLabel: (done, total) => `ИИ: ${done} / ${total} стр.`,
  pageOfTotal: (current, total) => `стр. ${current} из ${total}`,
  kbUnit: 'КБ',
  mbUnit: 'МБ',
  arch1Title: '01. 100% локальная распаковка',
  arch1Desc:
    'Архивы .CBZ (JSZip) и .CBR (WASM unrar) распаковываются прямо на устройстве без отправки файлов на сервер.',
  arch2Title: '02. Защита пузырей и выносных титров',
  arch2Desc:
    'ИИ находит все кадры и речевые пузыри, расширяя рамку так, чтобы диалоги никогда не обрезались.',
  arch3Title: '03. Мгновенный кэш в IndexedDB',
  arch3Desc:
    'Распакованные страницы и координаты кадров хранятся локально — повторное открытие работает мгновенно и офлайн.',
  iosModalTitle: 'Установка ComiX AI на iPhone / iPad',
  iosModalStep1: 'Нажмите кнопку «Поделиться» в нижней панели Safari.',
  iosModalStep2: 'Прокрутите меню вниз и выберите «На экран „Домой“».',
  iosModalStep3: 'Запустите ComiX AI во весь экран без рамок браузера.',
  gotIt: 'Понятно',

  apiModalTitle: 'Введите ваш бесплатный Gemini API ключ (1 раз для этого устройства)',
  apiModalSubtitle:
    'Нужен для умной ИИ-нарезки кадров и пузырей прямо в браузере без сервера.',
  apiModalLabel: 'Gemini API ключ',
  apiModalPlaceholder: 'AIzaSy...',
  apiModalShowKey: 'Показать ключ',
  apiModalHideKey: 'Скрыть ключ',
  apiModalGetFreeKey: 'Где взять бесплатный ключ? Google AI Studio',
  apiModalSecurityNote:
    'Ключ сохраняется только в localStorage этого устройства и отправляется напрямую в Google Gemini API. Поменять его можно в любой момент в Настройках.',
  apiModalSaveAndStart: 'Сохранить и начать',
  apiModalSkipForNow: 'Ввести позже (продолжить в библиотеку)',
  apiModalErrorEmpty: 'Пожалуйста, вставьте ваш API ключ.',
  apiModalErrorShort: 'Ключ выглядит слишком коротким. Проверьте, что скопировали его целиком.',
  providerGeminiLabel: 'Google Gemini',
  providerOpenAiLabel: 'ChatGPT (OpenAI)',
  providerPuterLabel: 'Puter (Бесплатно)',
  providerOpenRouterLabel: 'OpenRouter',
  puterBadgeEasyFree: 'Проще всего · Бесплатно · Без ключа',
  puterSignInBtn: 'Войти через Puter (Бесплатно, без API-ключа)',
  puterSignedInAs: (username) => `Вы вошли как ${username}`,
  puterSignOutBtn: 'Выйти',
  puterDescription:
    'API-ключ не нужен! Войдите через бесплатный аккаунт Puter и сразу начните читать.',
  openRouterConnectBtn: 'Подключить OpenRouter (Вход в 1 клик)',
  openRouterConnectedBadge: 'Подключено через OpenRouter',
  openRouterDescription:
    'Вход в 1 клик через браузер (без копирования ключей) или вставьте ключ sk-or-... ниже.',
  openRouterKeyLabel: 'OpenRouter API ключ (опционально вручную)',
  openRouterKeyPlaceholder: 'sk-or-v1-...',
  openRouterOAuthSuccessToast: 'OpenRouter подключён! Можно читать комиксы.',
  openAiModalLabel: 'OpenAI API ключ',
  openAiModalPlaceholder: 'sk-...',
  openAiModalGetKey: 'Открыть ключи OpenAI (Аккаунт ChatGPT)',
  openAiModalNote:
    'Работает напрямую из браузера через ваш OpenAI API ключ. (OpenAI не позволяет веб-сайтам тратить лимиты обычной подписки ChatGPT Plus напрямую без API-ключа.)',
  aiProviderLabel: 'ИИ-провайдер:',
  aiAccuracyLabel: 'Точность ИИ:',
  aiAccuracyBalanced: 'Баланс (Gemini 4 Hydrogen)',
  aiAccuracyMax: 'Макс. умный (Gemini 4 Neon · Платный)',
  ratePlanLabel: 'Тариф Gemini API:',
  ratePlanFree: 'Бесплатный (5 RPM + пачки 4 стр.)',
  ratePlanPaid: 'Платный (Быстро)',
  errOpenAiQuota:
    'Закончились лимиты/кредиты OpenAI API или не привязана оплата. Проверьте platform.openai.com или переключитесь на Google Gemini.',

  modeCinemaZoom: 'Кино-зум',
  modeCinemaZoomShort: 'Кино',
  modeTabletPro: 'Планшет PRO',
  modeTabletProShort: 'PRO',
  modeSmartGrid: 'Умная сетка',
  modeSmartGridShort: 'Сетка',
  modeSoftStage: 'Мягкая сцена',
  modeSoftStageShort: 'Сцена',
  modeFullPage: 'Вся страница',
  modeFullPageShort: 'Стр.',

  transitionSectionTitle: 'Переход в Кино-зуме',
  transitionCinemaGlide: 'Кино-полёт',
  transitionPageContext: 'Контекст страницы',
  transitionSoftDissolve: 'Мягкий кроссфейд',
  transitionFastSnap: 'Быстрый переход',

  speedSectionTitle: 'Скорость перехода',
  speedCalm: 'Спокойно',
  speedSmooth: 'Плавно',
  speedFast: 'Быстро',

  twoPageSpread: 'Разворот 2 стр. (Альбом)',
  twoPageSpreadHint: 'Показывать две страницы рядом на широких экранах',
  reduceMotionLabel: 'Уменьшение движения (Анти-головокружение)',
  reduceMotionHint: 'Спокойный кроссфейд без скольжения камеры на всех переходах',
  focusTallPanelTextLabel: 'Приближать мелкий текст',
  focusTallPanelTextHint: 'Умный фокус на кластеры диалогов в широких и высоких кадрах',
  panelFocusModeTitle: 'Фокус на кадрах',
  panelFocusSmart: 'Умный',
  panelFocusSmartHint: '1 клик на обычный кадр · зум текста только на гигантских/плотных кадрах',
  panelFocusSimple: 'Простой (1 клик = 1 кадр)',
  panelFocusSimpleHint: 'Строго 1 клик на весь кадр везде — без под-зумов',
  panelFocusClose: 'Крупный текст (Телефоны)',
  panelFocusCloseHint: 'Чувствительное приближение текста для узких экранов и полос',
  showOversizedPanelOverviewLabel: 'Сначала весь высокий кадр',
  showOversizedPanelOverviewHint: 'Показывать весь высокий кадр целиком перед приближением к диалогам',

  pageOnlyBadge: (page, total) => `Стр. ${page}/${total}`,
  pageFullBadge: (page, total) => `Стр. ${page}/${total} • Вся стр.`,
  pagePanelBadge: (page, total, panel, totalPanels) =>
    `Стр. ${page}/${total} • Кадр ${panel}/${totalPanels}`,
  compactPagePanelBadge: (page, panel, totalPanels) =>
    `Стр. ${page} • Кадр ${panel}/${totalPanels}`,
  showHudTooltip: 'Показать панель управления (H)',
  settingsSizePill: 'Настройки',
  settingsSizeTooltip: 'Открыть настройки чтения и размера',
  fullscreenEnterTooltip: 'На весь экран (F)',
  overviewTag: 'Обзор',
  zoomStepTag: (idx, total) => `Зум ${idx}/${total}`,
  nextZoomTextHint: (totalZooms) =>
    totalZooms > 1 ? `Далее: крупнее текст (1/${totalZooms})` : 'Далее: крупнее текст',
  nextMoreTextHint: (nextIdx, totalZooms) =>
    `Далее: ещё текст (${nextIdx}/${totalZooms})`,
  nextPanelOneHint: 'Далее: Кадр 1',
  fullscreenExitTooltip: 'Выйти из полного экрана (F)',
  fullscreenEnterAria: 'На весь экран',
  fullscreenExitAria: 'Выйти из полного экрана',
  iosFullscreenToastPrefix: 'На iPhone для полного экрана без панели Safari:',
  iosFullscreenToastAction: 'Поделиться → На экран «Домой»',
  dismissToast: 'Закрыть подсказку',
  aiSlicingPage: (page) => `ИИ нарезает кадры стр. ${page}...`,
  aiSlicingBatch: (startPage, endPage) =>
    startPage === endPage
      ? `ИИ нарезает кадры стр. ${startPage}...`
      : `ИИ нарезает стр. ${startPage}–${endPage}...`,
  forceSliceButton: 'Нарезать принудительно',
  forceSliceTooltip: 'Принудительно разбить страницу на отдельные кадры',
  resetZoom1x: 'Сброс 1×',
  prevAria: 'Назад',
  nextAria: 'Вперёд',
  pageScrubberAria: 'Полоса прокрутки страниц',
  zoomToggleTitle: 'Увеличить 1.8× (или двойной тап)',
  pageMapHeader: (page, count) => `Стр. ${page} • ${count} кадр.`,
  tapPanelHint: 'Нажмите на кадр',

  settingsTitle: 'Настройки чтения',
  tabSize: 'Размер',
  tabRegime: 'Режим',
  tabMore: 'Ещё',
  closeSettings: 'Закрыть настройки',
  presetCompact: 'Компакт',
  presetBalanced: 'Баланс',
  presetLarge: 'Крупно',
  sliderReadingScale: 'Масштаб чтения (размер текста)',
  sliderSpotlightDim: 'Затемнение фона',
  thumbButtonLabel: 'Кнопка «Вся стр.»:',
  thumbRight: 'Справа',
  thumbLeft: 'Слева',
  thumbOff: 'Выкл',
  peekFullPageTooltip: 'Показать всю страницу',
  peekReturnTooltip: 'Вернуться к кадру',
  paddingLabel: 'Запас рамки:',
  paddingNormal: 'Обычный',
  paddingExtra: '+Запас',
  directionLabel: 'Направление:',
  fullPageFirstLabel: 'Вся страница сначала:',
  aiQueueProgress: 'ИИ прогресс:',
  pause: 'Пауза',
  resume: 'Продолжить',
  finishMissing: 'Доделать пропущенные',
  finishEntireComic: 'Обработать весь комикс',
  finishEntireComicTooltip:
    'Заранее обработать все оставшиеся страницы выпуска пачками по 4 стр.',
  freeWindowReadyHint: (ahead) => `Окно готово (+${ahead} стр.)`,
  rescanPage: (page) => `Пересканировать стр. ${page}`,
  reanalyzeEntireComic: 'Пересканировать весь комикс',
  reanalyzeEntireComicTooltip: 'Очистить кэш ИИ-нарезки этого выпуска и заново проанализировать все страницы',
  analyzedByBadge: (model) => `Модель: ${model}`,
  aiFallbackToast: (warning) => `Запасная модель ИИ: ${warning}`,
  dailyQuotaBanner:
    'Дневной лимит бесплатного тарифа Google (20 запр./день) исчерпан — включена Lite-модель. Переключитесь на Puter (Бесплатно) или подключите биллинг в Google AI Studio.',
  switchToPuterFreeBtn: 'Включить Puter (Бесплатно)',
  errFreeDailyQuotaExhausted:
    'Исчерпан дневной лимит бесплатного тарифа Google (20 запр./день). Включите Puter (Бесплатно) в «Настройки → Ещё» или подключите биллинг AI Studio.',
  customApiKeyLabel: 'Gemini API Key:',
  directModeBadge: 'Прямой режим (браузер)',
  needApiKeyBadge: 'Нужен ключ',
  serverApiBadge: 'Сервер /api',
  customApiKeyPlaceholder: 'AIza... (оставьте пустым для /api)',
  resetKeyTooltip: 'Сбросить ключ',
  languageLabel: 'Язык:',
  aiStatusTooltip: 'Статус фонового анализа всего выпуска',

  providerLocalLabel: 'Офлайн (Без ИИ)',
  providerLocalBadge: 'Мгновенно · Без лимитов',
  providerLocalDescription:
    'Мгновенная локальная нарезка кадров по полям (< 50 мс/стр.). Работает 100% офлайн без API-ключей и лимитов. Поддерживает белые и чёрные поля.',
  localModeReadyBadge: 'Офлайн · Без лимитов',
  exportComixJson: 'Экспорт AI .json',
  importComixJson: 'Импорт AI .json',
  syncFromPc: 'Синхр. с ПК',
  comixJsonExportedToast: (count) =>
    `Экспортирован ИИ-разбор для ${count} стр. (.comix.json)`,
  comixJsonImportedToast: (count) =>
    `Импортирован ИИ-разбор для ${count} стр.!`,
  comixJsonSyncNotFoundToast:
    'В папке local-analyses/ на ПК не найден .comix.json для этого комикса.',
  comixJsonInvalidToast: (msg) => `Ошибка импорта: ${msg}`,
  rescanWithAi: (page) => `ИИ-перескан стр. ${page}`,

  errOpenFromStorage: 'Не удалось открыть комикс из локального хранилища.',
  errArchiveOpen: 'Не удалось открыть архив.',
  errDownloadDemo: 'Не удалось скачать демо-архив.',
  errAiOverloaded: 'Сервер ИИ временно перегружен. Нажмите «Повторить».',
  errAiNoKey: 'Не указан Gemini API ключ. Введите бесплатный ключ в «Настройки → Ещё».',
  errAiInvalidKey: 'Неверный Gemini API ключ. Проверьте ключ в «Настройки → Ещё».',
  errAiNoPanels: 'Не удалось распознать кадры страницы. Нажмите «Повторить».',
  errServerUnavailable:
    'Сервер /api недоступен (статический хостинг). Добавьте свой бесплатный Gemini API ключ в «Настройки → Ещё».',
  errRequestTooLarge: 'Размер запроса превысил лимит сервера.',
  preparingDemo: 'Создание демо-комикса...',
};

export const TRANSLATIONS: Record<AppLanguage, Translations> = {
  en: EN,
  ru: RU,
};

export function getTranslations(lang: AppLanguage): Translations {
  return TRANSLATIONS[lang] || EN;
}
