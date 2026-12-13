import type {
  CinemaTransitionStyle,
  ReadingMode,
  ResolvedPanel,
  TransitionSpeed,
} from '../types/comic';

export type PanelSizePresetId = 'book' | 'comfort' | 'large';

export interface PanelSizeSettings {
  /** Max % of screen HEIGHT any panel can take (40..88, default 58) */
  maxPanelHeight: number;
  /** Max % of screen WIDTH for zoomed narrow/medium panels (55..96, default 82) */
  maxPanelWidth: number;
  /** Safety zoom ceiling for small/narrow panels relative to basePageScale (1.30..2.40, default 1.85) */
  maxZoomFactor: number;
  /** Opacity percentage (0..95, default 78) of the dark cinema mask around the active panel */
  spotlightDimOpacity: number;
}

export interface ReaderRegimeSettings {
  readingMode: ReadingMode;
  transitionStyle: CinemaTransitionStyle;
  transitionSpeed: TransitionSpeed;
  fullPageSpread: boolean;
}

export const PANEL_SIZE_SETTINGS_STORAGE_KEY =
  'comix_ai_panel_size_settings_v3';
export const READER_REGIME_STORAGE_KEY = 'comix_ai_reader_regime_v1';

export const DEFAULT_PANEL_SIZE_SETTINGS: PanelSizeSettings = {
  maxPanelHeight: 58,
  maxPanelWidth: 82,
  maxZoomFactor: 1.85,
  spotlightDimOpacity: 78,
};

export const TRANSITION_SPEED_MS: Record<TransitionSpeed, number> = {
  calm: 640,
  smooth: 460,
  fast: 240,
};

export const PANEL_SIZE_PRESETS: Record<
  PanelSizePresetId,
  {
    maxPanelHeight: number;
    maxPanelWidth: number;
    maxZoomFactor: number;
  }
> = {
  book: {
    maxPanelHeight: 50,
    maxPanelWidth: 76,
    maxZoomFactor: 1.6,
  },
  comfort: {
    maxPanelHeight: 58,
    maxPanelWidth: 82,
    maxZoomFactor: 1.85,
  },
  large: {
    maxPanelHeight: 74,
    maxPanelWidth: 90,
    maxZoomFactor: 2.15,
  },
};

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function sanitizePanelSizeSettings(
  raw: Partial<PanelSizeSettings>
): PanelSizeSettings {
  return {
    maxPanelHeight: Math.round(
      clampNum(
        raw.maxPanelHeight ?? DEFAULT_PANEL_SIZE_SETTINGS.maxPanelHeight,
        40,
        88
      )
    ),
    maxPanelWidth: Math.round(
      clampNum(
        raw.maxPanelWidth ?? DEFAULT_PANEL_SIZE_SETTINGS.maxPanelWidth,
        55,
        96
      )
    ),
    maxZoomFactor:
      Math.round(
        clampNum(
          raw.maxZoomFactor ?? DEFAULT_PANEL_SIZE_SETTINGS.maxZoomFactor,
          1.3,
          2.4
        ) * 100
      ) / 100,
    spotlightDimOpacity: Math.round(
      clampNum(
        raw.spotlightDimOpacity ??
          DEFAULT_PANEL_SIZE_SETTINGS.spotlightDimOpacity,
        0,
        95
      )
    ),
  };
}

export function loadSavedPanelSizeSettings(): PanelSizeSettings {
  if (typeof window === 'undefined') return DEFAULT_PANEL_SIZE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(PANEL_SIZE_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_PANEL_SIZE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PanelSizeSettings>;
    return sanitizePanelSizeSettings(parsed);
  } catch {
    return DEFAULT_PANEL_SIZE_SETTINGS;
  }
}

export function savePanelSizeSettings(settings: PanelSizeSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PANEL_SIZE_SETTINGS_STORAGE_KEY,
      JSON.stringify(sanitizePanelSizeSettings(settings))
    );
  } catch {
    // Ignore storage errors
  }
}

const VALID_MODES = new Set<ReadingMode>([
  'cinema_zoom',
  'tablet_pro',
  'smart_grid',
  'soft_stage',
  'full_page',
]);
const VALID_TRANSITIONS = new Set<CinemaTransitionStyle>([
  'cinema_glide',
  'page_context',
  'soft_dissolve',
  'fast_snap',
]);
const VALID_SPEEDS = new Set<TransitionSpeed>(['calm', 'smooth', 'fast']);

export function getDefaultReadingModeForViewport(): ReadingMode {
  if (typeof window === 'undefined') return 'cinema_zoom';
  return 'cinema_zoom';
}

export function loadSavedReaderRegime(): ReaderRegimeSettings {
  const fallback: ReaderRegimeSettings = {
    readingMode: getDefaultReadingModeForViewport(),
    transitionStyle: 'cinema_glide',
    transitionSpeed: 'smooth',
    fullPageSpread: false,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(READER_REGIME_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ReaderRegimeSettings>;
    return {
      readingMode:
        parsed.readingMode && VALID_MODES.has(parsed.readingMode)
          ? parsed.readingMode
          : fallback.readingMode,
      transitionStyle:
        parsed.transitionStyle && VALID_TRANSITIONS.has(parsed.transitionStyle)
          ? parsed.transitionStyle
          : fallback.transitionStyle,
      transitionSpeed:
        parsed.transitionSpeed && VALID_SPEEDS.has(parsed.transitionSpeed)
          ? parsed.transitionSpeed
          : fallback.transitionSpeed,
      fullPageSpread: Boolean(parsed.fullPageSpread),
    };
  } catch {
    return fallback;
  }
}

export function saveReaderRegime(regime: ReaderRegimeSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      READER_REGIME_STORAGE_KEY,
      JSON.stringify(regime)
    );
  } catch {
    // Ignore storage errors
  }
}

export function getActivePresetId(
  settings: PanelSizeSettings
): PanelSizePresetId | null {
  for (const [id, preset] of Object.entries(PANEL_SIZE_PRESETS) as Array<
    [
      PanelSizePresetId,
      {maxPanelHeight: number; maxPanelWidth: number; maxZoomFactor: number},
    ]
  >) {
    if (
      settings.maxPanelHeight === preset.maxPanelHeight &&
      Math.abs(settings.maxZoomFactor - preset.maxZoomFactor) < 0.02
    ) {
      return id;
    }
  }
  return null;
}

export interface WholePanelCameraResult {
  /** Normalized 0..1000 page X coordinate centered in the stage */
  centerX: number;
  /** Normalized 0..1000 page Y coordinate centered in the stage */
  centerY: number;
  /** Final scale applied directly to natural-resolution comic page */
  scale: number;
  /** Base portrait-fit page scale: Math.min(viewportW, viewportH) / pageNaturalWidth */
  basePageScale: number;
  /** Effective rendered CSS width of the full comic page */
  renderedPageW: number;
  /** Effective rendered CSS height of the full comic page */
  renderedPageH: number;
  /** Effective rendered CSS width of the active panel safe_box */
  renderedPanelW: number;
  /** Effective rendered CSS height of the active panel safe_box */
  renderedPanelH: number;
  /** True if showing full-page overview or single-panel splash cover */
  isFullPage: boolean;
}

export interface ComputeWholePanelCameraParams {
  panel: ResolvedPanel | undefined;
  totalPanelsOnPage: number;
  stageW: number;
  stageH: number;
  viewportW: number;
  viewportH: number;
  pageNaturalW: number;
  pageNaturalH: number;
  maxPanelHeight: number;
  maxPanelWidth: number;
  maxZoomFactor: number;
}

/**
 * Smart Visual-Balance Panel Sizing Engine:
 * - Large tall panels are cleanly stopped by maxPanelHeight (default 58% portrait / scaled in landscape) -> calm book size, never giant full-screen.
 * - Narrow/small panels are allowed up to maxZoomFactor (1.85x) until reaching maxPanelHeight -> crisp and comfortable, never tiny postage stamps.
 * - Wide full-width panels (>= 72% page width) cleanly fill up to 96% width.
 * - Textless action panels stay slightly calmer automatically (0.90x balanced fit / 1.45x basePageScale cap).
 */
export function computeWholePanelCamera(
  params: ComputeWholePanelCameraParams
): WholePanelCameraResult {
  const {
    panel,
    totalPanelsOnPage,
    stageW,
    stageH,
    viewportW,
    viewportH,
    pageNaturalW,
    pageNaturalH,
    maxPanelHeight,
    maxPanelWidth,
    maxZoomFactor,
  } = params;

  const safeStageW = Math.max(220, stageW);
  const safeStageH = Math.max(220, stageH);
  const vpW = Math.max(220, viewportW || safeStageW);
  const vpH = Math.max(220, viewportH || safeStageH);
  const pageNaturalWidth = Math.max(100, pageNaturalW);
  const pageNaturalHeight = Math.max(100, pageNaturalH);

  const shortSide = Math.min(vpW, vpH);
  const basePageScale = shortSide / pageNaturalWidth;

  const naturalPageFit = Math.min(
    (safeStageW * 0.96) / pageNaturalWidth,
    (safeStageH * 0.94) / pageNaturalHeight
  );

  const isFullPage =
    !panel || totalPanelsOnPage <= 1 || Boolean(panel.is_splash);

  if (isFullPage) {
    return {
      centerX: 500,
      centerY: 500,
      scale: naturalPageFit,
      basePageScale,
      renderedPageW: pageNaturalWidth * naturalPageFit,
      renderedPageH: pageNaturalHeight * naturalPageFit,
      renderedPanelW: pageNaturalWidth * naturalPageFit,
      renderedPanelH: pageNaturalHeight * naturalPageFit,
      isFullPage: true,
    };
  }

  const [ymin, xmin, ymax, xmax] = panel.safe_box;
  const panelNormW = Math.max(20, xmax - xmin);
  const panelNormH = Math.max(20, ymax - ymin);
  const panelW = (panelNormW / 1000) * pageNaturalWidth;
  const panelH = (panelNormH / 1000) * pageNaturalHeight;

  const fitFullViewport = Math.min(
    (safeStageW * 0.96) / panelW,
    (safeStageH * 0.94) / panelH
  );

  const clampedMaxW = clampNum(maxPanelWidth, 55, 96);
  const clampedMaxH = clampNum(maxPanelHeight, 40, 88);
  const isLandscapeStage = safeStageW > safeStageH * 1.08;
  const effectiveMaxHeightPct = isLandscapeStage
    ? clampNum(Math.round(clampedMaxH * (80 / 58)), 52, 92)
    : clampedMaxH;

  const isWidePanel = panelW / pageNaturalWidth >= 0.72;
  const targetMaxW = isWidePanel
    ? safeStageW * 0.96
    : safeStageW * (clampedMaxW / 100);
  const targetMaxH = safeStageH * (effectiveMaxHeightPct / 100);

  const fitBalanced = Math.min(targetMaxW / panelW, targetMaxH / panelH);
  const capMicroZoom = basePageScale * clampNum(maxZoomFactor, 1.3, 2.4);

  const isTextless = !panel.text_boxes || panel.text_boxes.length === 0;
  const balancedScale = isTextless
    ? Math.min(fitBalanced * 0.9, basePageScale * 1.45)
    : Math.min(fitBalanced, capMicroZoom);

  const finalScale = Math.min(
    fitFullViewport,
    Math.max(naturalPageFit, balancedScale)
  );

  return {
    centerX: (xmin + xmax) / 2,
    centerY: (ymin + ymax) / 2,
    scale: finalScale,
    basePageScale,
    renderedPageW: pageNaturalWidth * finalScale,
    renderedPageH: pageNaturalHeight * finalScale,
    renderedPanelW: panelW * finalScale,
    renderedPanelH: panelH * finalScale,
    isFullPage: false,
  };
}
