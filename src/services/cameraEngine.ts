import type {
  CinemaTransitionStyle,
  ReadingMode,
  ResolvedPanel,
  ThumbButtonSide,
  TransitionSpeed,
} from '../types/comic';

export type PanelSizePresetId = 'compact' | 'balanced' | 'large';

export interface PanelSizeSettings {
  /**
   * Unified Height-Anchored Constant-Letter-Size scale (70..190%, default 125%).
   * Anchored strictly to pageNaturalHeight so single pages AND 2-page double spreads
   * render comic lettering at the exact same physical millimeter height everywhere.
   */
  readingScale: number;
  /** Opacity percentage (0..95, default 78) of the dark cinema mask around the active panel */
  spotlightDimOpacity: number;
}

export interface ReaderRegimeSettings {
  readingMode: ReadingMode;
  transitionStyle: CinemaTransitionStyle;
  transitionSpeed: TransitionSpeed;
  fullPageSpread: boolean;
  showFullPageFirst: boolean;
  thumbButtonSide: ThumbButtonSide;
  /** Forces 100% zero-pan calm cross-dissolve on all panel transitions (Anti-Dizziness) */
  reduceMotion: boolean;
}

export const PANEL_SIZE_SETTINGS_STORAGE_KEY =
  'comix_ai_panel_size_settings_v5';
export const READER_REGIME_STORAGE_KEY = 'comix_ai_reader_regime_v2';

export const DEFAULT_PANEL_SIZE_SETTINGS: PanelSizeSettings = {
  readingScale: 138,
  spotlightDimOpacity: 78,
};

export const TRANSITION_SPEED_MS: Record<TransitionSpeed, number> = {
  calm: 640,
  smooth: 420,
  fast: 240,
};

export const PANEL_SIZE_PRESETS: Record<
  PanelSizePresetId,
  {readingScale: number}
> = {
  compact: {readingScale: 112},
  balanced: {readingScale: 138},
  large: {readingScale: 162},
};

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function sanitizePanelSizeSettings(
  raw: Partial<PanelSizeSettings>
): PanelSizeSettings {
  return {
    readingScale: Math.round(
      clampNum(
        raw.readingScale ?? DEFAULT_PANEL_SIZE_SETTINGS.readingScale,
        70,
        190
      )
    ),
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
const VALID_THUMB_SIDES = new Set<ThumbButtonSide>(['right', 'left', 'off']);

export function loadSavedReaderRegime(): ReaderRegimeSettings {
  const fallback: ReaderRegimeSettings = {
    readingMode: 'cinema_zoom',
    transitionStyle: 'cinema_glide',
    transitionSpeed: 'smooth',
    fullPageSpread: false,
    showFullPageFirst: true,
    thumbButtonSide: 'right',
    reduceMotion: false,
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
      showFullPageFirst:
        parsed.showFullPageFirst !== undefined
          ? Boolean(parsed.showFullPageFirst)
          : fallback.showFullPageFirst,
      thumbButtonSide:
        parsed.thumbButtonSide && VALID_THUMB_SIDES.has(parsed.thumbButtonSide)
          ? parsed.thumbButtonSide
          : fallback.thumbButtonSide,
      reduceMotion: Boolean(parsed.reduceMotion),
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
    [PanelSizePresetId, {readingScale: number}]
  >) {
    if (settings.readingScale === preset.readingScale) {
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
  readingScale: number;
}

/**
 * Physics-Accurate Height-Anchored Constant-Letter-Size Engine:
 * - Anchors scale strictly to `pageNaturalHeight` (which is identical across single pages
 *   AND 2-page double spreads, keeping comic lettering at the exact same physical millimeter height).
 * - `referenceLongSide = Math.max(viewportW, viewportH)`
 * - `targetPageHeightPx = referenceLongSide * (readingScale / 100)`
 * - `idealScale = targetPageHeightPx / pageNaturalHeight`
 * - `fitViewportScale = Math.min((stageW * 0.94) / panelW, (stageH * 0.92) / panelH)`
 * - `finalScale = Math.min(idealScale, fitViewportScale)`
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
    readingScale,
  } = params;

  const safeStageW = Math.max(220, stageW);
  const safeStageH = Math.max(220, stageH);
  const vpW = Math.max(220, viewportW || safeStageW);
  const vpH = Math.max(220, viewportH || safeStageH);
  const pageNaturalWidth = Math.max(100, pageNaturalW);
  const pageNaturalHeight = Math.max(100, pageNaturalH);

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

  const referenceLongSide = Math.max(vpW, vpH);
  const targetPageHeightPx =
    referenceLongSide * (clampNum(readingScale, 70, 190) / 100);
  const idealScale = targetPageHeightPx / pageNaturalHeight;

  const fitViewportScale = Math.min(
    (safeStageW * 0.94) / panelW,
    (safeStageH * 0.92) / panelH
  );

  const finalScale = Math.min(idealScale, fitViewportScale);

  return {
    centerX: (xmin + xmax) / 2,
    centerY: (ymin + ymax) / 2,
    scale: finalScale,
    renderedPageW: pageNaturalWidth * finalScale,
    renderedPageH: pageNaturalHeight * finalScale,
    renderedPanelW: panelW * finalScale,
    renderedPanelH: panelH * finalScale,
    isFullPage: false,
  };
}
