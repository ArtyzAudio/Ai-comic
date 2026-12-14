import type {
  Box2D,
  CinemaTransitionStyle,
  PanelFocusMode,
  ReadingDirection,
  ReadingMode,
  ResolvedPanel,
  TextBox,
  ThumbButtonSide,
  TransitionSpeed,
} from '../types/comic';

export type PanelSizePresetId = 'compact' | 'balanced' | 'large';

export interface PanelSizeSettings {
  /**
   * Unified Height-Anchored Constant-Letter-Size scale (70..190%, default 138%).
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
  /**
   * 3-mode restraint-first focus engine:
   * - 'smart' (Default): 1 click = 1 whole panel for normal panels; zooms text only on truly oversized/dense panels (< 0.74x idealScale)
   * - 'simple': Strictly 1 tap = 1 whole panel everywhere (zero sub-focus stops)
   * - 'close': Closer text magnification (< 0.85x idealScale) for narrow phones / small screens
   */
  panelFocusMode: PanelFocusMode;
  /** Legacy boolean kept synchronized for backward compatibility */
  focusTallPanelText: boolean;
  /** Always show the whole oversized/tall panel fitted to viewport before zooming into text clusters (ON by default) */
  showOversizedPanelOverview: boolean;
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
const VALID_FOCUS_MODES = new Set<PanelFocusMode>(['smart', 'simple', 'close']);

export function loadSavedReaderRegime(): ReaderRegimeSettings {
  const fallback: ReaderRegimeSettings = {
    readingMode: 'cinema_zoom',
    transitionStyle: 'cinema_glide',
    transitionSpeed: 'smooth',
    fullPageSpread: false,
    showFullPageFirst: true,
    thumbButtonSide: 'right',
    reduceMotion: false,
    panelFocusMode: 'smart',
    focusTallPanelText: true,
    showOversizedPanelOverview: true,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(READER_REGIME_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ReaderRegimeSettings>;

    let resolvedFocusMode: PanelFocusMode = 'smart';
    if (parsed.panelFocusMode && VALID_FOCUS_MODES.has(parsed.panelFocusMode)) {
      resolvedFocusMode = parsed.panelFocusMode;
    } else if (parsed.focusTallPanelText === false) {
      resolvedFocusMode = 'simple';
    }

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
      panelFocusMode: resolvedFocusMode,
      focusTallPanelText: resolvedFocusMode !== 'simple',
      showOversizedPanelOverview:
        parsed.showOversizedPanelOverview !== undefined
          ? Boolean(parsed.showOversizedPanelOverview)
          : fallback.showOversizedPanelOverview,
    };
  } catch {
    return fallback;
  }
}

export function saveReaderRegime(regime: ReaderRegimeSettings): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized: ReaderRegimeSettings = {
      ...regime,
      focusTallPanelText: regime.panelFocusMode !== 'simple',
    };
    window.localStorage.setItem(
      READER_REGIME_STORAGE_KEY,
      JSON.stringify(normalized)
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
  /** Ideal height-anchored reading scale (identical across single pages and double-page spreads) */
  idealScale: number;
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

  const referenceLongSide = Math.max(vpW, vpH);
  const targetPageHeightPx =
    referenceLongSide * (clampNum(readingScale, 70, 190) / 100);
  const idealScale = targetPageHeightPx / pageNaturalHeight;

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
      idealScale,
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

  const fitViewportScale = Math.min(
    (safeStageW * 0.94) / panelW,
    (safeStageH * 0.92) / panelH
  );

  const finalScale = Math.min(idealScale, fitViewportScale);

  return {
    centerX: (xmin + xmax) / 2,
    centerY: (ymin + ymax) / 2,
    idealScale,
    scale: finalScale,
    renderedPageW: pageNaturalWidth * finalScale,
    renderedPageH: pageNaturalHeight * finalScale,
    renderedPanelW: panelW * finalScale,
    renderedPanelH: panelH * finalScale,
    isFullPage: false,
  };
}

export interface PanelFocusStop {
  /** Normalized 0..1000 framing box inside panel.safe_box */
  focusBox: Box2D;
  centerX: number;
  centerY: number;
  scale: number;
  renderedPageW: number;
  renderedPageH: number;
  renderedPanelW: number;
  renderedPanelH: number;
  isFullPage: boolean;
  /** True when this stop is the prepended full-panel overview before zoomed text clusters */
  isPanelOverview?: boolean;
}

export interface ComputePanelFocusStopsParams extends ComputeWholePanelCameraParams {
  allPanelsOnPage: ResolvedPanel[];
  readingDirection: ReadingDirection;
  panelFocusMode?: PanelFocusMode;
  /** Optional legacy boolean fallback (prefer panelFocusMode) */
  focusTallPanelText?: boolean;
  showOversizedPanelOverview?: boolean;
}

function normBoxArea(b: Box2D): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

function intersectionNormArea(a: Box2D, b: Box2D): number {
  const y1 = Math.max(a[0], b[0]);
  const x1 = Math.max(a[1], b[1]);
  const y2 = Math.min(a[2], b[2]);
  const x2 = Math.min(a[3], b[3]);
  if (y2 <= y1 || x2 <= x1) return 0;
  return (y2 - y1) * (x2 - x1);
}

function unionNormBox(a: Box2D, b: Box2D): Box2D {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

function sortTextBoxesReadingOrder(
  boxes: TextBox[],
  direction: ReadingDirection
): TextBox[] {
  if (boxes.length <= 1) return [...boxes];
  const byTop = [...boxes].sort((a, b) => a.box_2d[0] - b.box_2d[0]);
  const rows: TextBox[][] = [];

  for (const tb of byTop) {
    const [ymin, , ymax] = tb.box_2d;
    const h = Math.max(1, ymax - ymin);
    let placed = false;
    for (const row of rows) {
      const rTop = Math.min(...row.map((r) => r.box_2d[0]));
      const rBot = Math.max(...row.map((r) => r.box_2d[2]));
      const rH = Math.max(1, rBot - rTop);
      const vOv = Math.max(0, Math.min(ymax, rBot) - Math.max(ymin, rTop));
      if (vOv / Math.min(h, rH) >= 0.35) {
        row.push(tb);
        placed = true;
        break;
      }
    }
    if (!placed) rows.push([tb]);
  }

  rows.sort(
    (ra, rb) =>
      Math.min(...ra.map((r) => r.box_2d[0])) -
      Math.min(...rb.map((r) => r.box_2d[0]))
  );

  const out: TextBox[] = [];
  for (const row of rows) {
    row.sort((a, b) => {
      const ax = (a.box_2d[1] + a.box_2d[3]) / 2;
      const bx = (b.box_2d[1] + b.box_2d[3]) / 2;
      return direction === 'rtl' ? bx - ax : ax - bx;
    });
    out.push(...row);
  }
  return out;
}

function buildFocusStopFromBox(
  focusBox: Box2D,
  pageNaturalWidth: number,
  pageNaturalHeight: number,
  safeStageW: number,
  safeStageH: number,
  idealScale: number
): PanelFocusStop {
  const focusW =
    (Math.max(20, focusBox[3] - focusBox[1]) / 1000) * pageNaturalWidth;
  const focusH =
    (Math.max(20, focusBox[2] - focusBox[0]) / 1000) * pageNaturalHeight;

  const stopScale = Math.min(
    idealScale,
    (safeStageW * 0.94) / focusW,
    (safeStageH * 0.92) / focusH
  );

  return {
    focusBox,
    centerX: (focusBox[1] + focusBox[3]) / 2,
    centerY: (focusBox[0] + focusBox[2]) / 2,
    scale: stopScale,
    renderedPageW: pageNaturalWidth * stopScale,
    renderedPageH: pageNaturalHeight * stopScale,
    renderedPanelW: focusW * stopScale,
    renderedPanelH: focusH * stopScale,
    isFullPage: false,
  };
}

function stopContainsAtLeastOneTextBox(
  focusBox: Box2D,
  ownTextBoxes: TextBox[]
): boolean {
  for (const tb of ownTextBoxes) {
    const tbArea = Math.max(1, normBoxArea(tb.box_2d));
    if (intersectionNormArea(focusBox, tb.box_2d) / tbArea >= 0.8) {
      return true;
    }
  }
  return false;
}

/**
 * Restraint-First Smart Focus Engine (`'smart' | 'simple' | 'close'`):
 * - `'simple'`: Strictly 1 tap = 1 whole panel everywhere (0 sub-focus stops).
 * - `'smart'` (Default): 1 tap = 1 whole panel for all normal readable panels;
 *   triggers Overview -> Focus stops ONLY when `fitViewportScale < idealScale * 0.74`
 *   AND `ownTextBoxes.length > 0` AND zooming yields `>= 1.25x` magnification.
 * - `'close'`: Sensitive trigger (`fitViewportScale < idealScale * 0.85`, min gain `1.18x`)
 *   for narrow phones or users wanting closer text magnification on horizontal strips.
 *
 * IRONCLAD QUALITY INVARIANTS:
 * 1. NEVER emits a focus stop with 0 `ownTextBoxes`.
 * 2. NEVER crops vertically off the top/bottom of a wide horizontal strip (`panelAspect >= 1.5`);
 *    pans horizontally (max 2 stops: Left -> Right) ONLY when bubbles span both halves far apart.
 * 3. Generous downward/inward face & speaker context; max 2 stops on horizontal strips, max 3 on giant tall panels.
 * 4. Prepends whole-panel overview when `showOversizedPanelOverview` is true and real zoom stops follow.
 */
export function computePanelFocusStops(
  params: ComputePanelFocusStopsParams
): PanelFocusStop[] {
  const {
    panel,
    allPanelsOnPage,
    stageW,
    stageH,
    viewportW,
    viewportH,
    pageNaturalW,
    pageNaturalH,
    readingScale,
    readingDirection,
    panelFocusMode,
    focusTallPanelText,
    showOversizedPanelOverview = true,
  } = params;

  const effectiveMode: PanelFocusMode =
    panelFocusMode ??
    (focusTallPanelText === false ? 'simple' : 'smart');

  const baseCam = computeWholePanelCamera(params);
  const wholeStop: PanelFocusStop = {
    focusBox: panel && !baseCam.isFullPage ? panel.safe_box : [0, 0, 1000, 1000],
    centerX: baseCam.centerX,
    centerY: baseCam.centerY,
    scale: baseCam.scale,
    renderedPageW: baseCam.renderedPageW,
    renderedPageH: baseCam.renderedPageH,
    renderedPanelW: baseCam.renderedPanelW,
    renderedPanelH: baseCam.renderedPanelH,
    isFullPage: baseCam.isFullPage,
  };

  if (effectiveMode === 'simple' || !panel || baseCam.isFullPage) {
    return [wholeStop];
  }

  const safeStageW = Math.max(220, stageW);
  const safeStageH = Math.max(220, stageH);
  const vpW = Math.max(220, viewportW || safeStageW);
  const vpH = Math.max(220, viewportH || safeStageH);
  const pageNaturalWidth = Math.max(100, pageNaturalW);
  const pageNaturalHeight = Math.max(100, pageNaturalH);
  const isSpread = pageNaturalWidth > pageNaturalHeight * 1.05;

  const [pYmin, pXmin, pYmax, pXmax] = panel.safe_box;
  const panelNormW = Math.max(20, pXmax - pXmin);
  const panelNormH = Math.max(20, pYmax - pYmin);
  const panelW = (panelNormW / 1000) * pageNaturalWidth;
  const panelH = (panelNormH / 1000) * pageNaturalHeight;
  const panelAspect = panelW / Math.max(1, panelH);

  const referenceLongSide = Math.max(vpW, vpH);
  const targetPageHeightPx =
    referenceLongSide * (clampNum(readingScale, 70, 190) / 100);
  const idealScale = targetPageHeightPx / pageNaturalHeight;
  const fitViewportScale = Math.min(
    (safeStageW * 0.94) / panelW,
    (safeStageH * 0.92) / panelH
  );

  const triggerRatio = effectiveMode === 'close' ? 0.85 : 0.74;
  const minZoomGain = effectiveMode === 'close' ? 1.18 : 1.25;

  if (fitViewportScale >= idealScale * triggerRatio) {
    return [wholeStop];
  }

  // Collect panel's OWN text_boxes, strictly excluding any text_box whose center falls inside
  // a smaller overlapping inset panel on the same page!
  const panelRawArea = Math.max(1, normBoxArea(panel.raw_box));
  const smallerInsets = allPanelsOnPage.filter((other) => {
    if (other.id === panel.id || other.is_splash) return false;
    const otherArea = Math.max(1, normBoxArea(other.raw_box));
    if (otherArea >= panelRawArea * 0.75) return false;
    return intersectionNormArea(other.raw_box, panel.raw_box) / otherArea >= 0.65;
  });

  const ownTextBoxes = (panel.text_boxes || []).filter((tb) => {
    if (intersectionNormArea(tb.box_2d, panel.safe_box) <= 0) return false;
    const cx = (tb.box_2d[1] + tb.box_2d[3]) / 2;
    const cy = (tb.box_2d[0] + tb.box_2d[2]) / 2;
    for (const inset of smallerInsets) {
      const [iy1, ix1, iy2, ix2] = inset.raw_box;
      if (cx >= ix1 && cx <= ix2 && cy >= iy1 && cy <= iy2) {
        return false;
      }
    }
    return true;
  });

  // IRONCLAD RULE 1: Never generate sub-focus stops if the panel owns zero text_boxes!
  if (ownTextBoxes.length === 0) {
    return [wholeStop];
  }

  // Target focus window dimensions at full idealScale in normalized 0..1000 page coordinates
  const winW = Math.min(
    panelNormW,
    ((safeStageW * 0.9) / Math.max(0.05, idealScale) / pageNaturalWidth) * 1000
  );
  const winH = Math.min(
    panelNormH,
    ((safeStageH * 0.88) / Math.max(0.05, idealScale) / pageNaturalHeight) * 1000
  );

  // =========================================================================
  // IRONCLAD RULE 2: WIDE HORIZONTAL STRIPS (`panelAspect >= 1.5`)
  // - NEVER crop vertically off top or bottom (`fYmin = pYmin, fYmax = pYmax`)!
  // - Max 2 stops (Left half -> Right half), ONLY if bubbles genuinely span both
  //   halves far apart AND zooming yields >= minZoomGain!
  // =========================================================================
  if (panelAspect >= 1.5) {
    // In 'smart' mode on large tablet/desktop stages (>= 720px wide), keep normal single-page
    // horizontal strips as 1 calm whole-panel tap when lettering is already large (>= 1450px page height)
    if (
      effectiveMode === 'smart' &&
      !isSpread &&
      panelNormH < 400 &&
      safeStageW >= 720 &&
      fitViewportScale * pageNaturalHeight >= 1450
    ) {
      return [wholeStop];
    }

    const midX = (pXmin + pXmax) / 2;
    const leftBoxes = ownTextBoxes.filter(
      (tb) => (tb.box_2d[1] + tb.box_2d[3]) / 2 < midX
    );
    const rightBoxes = ownTextBoxes.filter(
      (tb) => (tb.box_2d[1] + tb.box_2d[3]) / 2 >= midX
    );

    const cxs = ownTextBoxes.map((tb) => (tb.box_2d[1] + tb.box_2d[3]) / 2);
    const minBubbleCx = Math.min(...cxs);
    const maxBubbleCx = Math.max(...cxs);

    // Require bubbles in BOTH halves spanning far apart horizontally
    if (
      leftBoxes.length === 0 ||
      rightBoxes.length === 0 ||
      maxBubbleCx - minBubbleCx < panelNormW * 0.38
    ) {
      return [wholeStop];
    }

    const orderedGroups =
      readingDirection === 'rtl'
        ? [rightBoxes, leftBoxes]
        : [leftBoxes, rightBoxes];

    const padX = 20;
    const stripStops: PanelFocusStop[] = [];

    for (const group of orderedGroups) {
      let gBox = [...group[0].box_2d] as Box2D;
      for (let i = 1; i < group.length; i++) {
        gBox = unionNormBox(gBox, group[i].box_2d);
      }

      const gXmin = Math.max(pXmin, gBox[1] - padX);
      const gXmax = Math.min(pXmax, gBox[3] + padX);
      const gW = Math.max(40, gXmax - gXmin);
      const gCx = (gXmin + gXmax) / 2;

      const desiredW = Math.min(
        panelNormW,
        Math.max(gW, Math.min(winW, panelNormW * 0.58))
      );

      let fXmin = gCx - desiredW / 2;
      let fXmax = gCx + desiredW / 2;

      // Keep group 100% enclosed horizontally
      if (fXmin > gXmin) {
        fXmax -= fXmin - gXmin;
        fXmin = gXmin;
      }
      if (fXmax < gXmax) {
        fXmin += gXmax - fXmax;
        fXmax = gXmax;
      }

      // Clamp horizontally inside [pXmin, pXmax]
      if (fXmin < pXmin) {
        fXmax = Math.min(pXmax, fXmax + (pXmin - fXmin));
        fXmin = pXmin;
      }
      if (fXmax > pXmax) {
        fXmin = Math.max(pXmin, fXmin - (fXmax - pXmax));
        fXmax = pXmax;
      }

      // Strictly preserve 100% full panel height [pYmin, pYmax]!
      const focusBox: Box2D = [
        Math.round(pYmin),
        Math.round(fXmin),
        Math.round(pYmax),
        Math.round(fXmax),
      ];

      if (stopContainsAtLeastOneTextBox(focusBox, group)) {
        stripStops.push(
          buildFocusStopFromBox(
            focusBox,
            pageNaturalWidth,
            pageNaturalHeight,
            safeStageW,
            safeStageH,
            idealScale
          )
        );
      }
    }

    if (
      stripStops.length !== 2 ||
      !stripStops.every((st) => st.scale >= fitViewportScale * minZoomGain)
    ) {
      return [wholeStop];
    }

    return showOversizedPanelOverview
      ? [{...wholeStop, isPanelOverview: true}, ...stripStops]
      : stripStops;
  }

  // =========================================================================
  // IRONCLAD RULE 3: TALL / GIANT OVERSIZED PANELS (`panelAspect < 1.5`)
  // - Max 3 stops, generous downward/inward speaker & face framing,
  //   full column width preserved whenever column fits horizontally at idealScale.
  // =========================================================================
  const keepFullColumnWidth =
    panelW * idealScale <= safeStageW * 0.96 || winW >= panelNormW * 0.86;

  const maxClusterW = keepFullColumnWidth
    ? panelNormW
    : Math.max(140, winW * 0.78);
  const maxClusterH = Math.max(150, winH * 0.72);

  const sortedBoxes = sortTextBoxesReadingOrder(ownTextBoxes, readingDirection);

  // Greedy clustering of consecutive text_boxes in reading order
  const clusters: Array<{box: Box2D; members: TextBox[]}> = [];
  for (const tb of sortedBoxes) {
    const tbBox = tb.box_2d;
    if (clusters.length === 0) {
      clusters.push({box: [...tbBox] as Box2D, members: [tb]});
      continue;
    }
    const current = clusters[clusters.length - 1];
    const merged = unionNormBox(current.box, tbBox);
    const mW = merged[3] - merged[1];
    const mH = merged[2] - merged[0];
    if (mW <= maxClusterW && mH <= maxClusterH) {
      current.box = merged;
      current.members.push(tb);
    } else {
      clusters.push({box: [...tbBox] as Box2D, members: [tb]});
    }
  }

  // Cap strictly at max 3 focus stops on giant tall panels
  while (clusters.length > 3) {
    let bestI = 0;
    let bestJ = 1;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const ci = clusters[i].box;
      const cix = (ci[1] + ci[3]) / 2;
      const ciy = (ci[0] + ci[2]) / 2;
      for (let j = i + 1; j < clusters.length; j++) {
        const cj = clusters[j].box;
        const cjx = (cj[1] + cj[3]) / 2;
        const cjy = (cj[0] + cj[2]) / 2;
        const dist = Math.hypot((cjx - cix) * 0.7, cjy - ciy);
        if (dist < bestDist) {
          bestDist = dist;
          bestI = i;
          bestJ = j;
        }
      }
    }
    clusters[bestI] = {
      box: unionNormBox(clusters[bestI].box, clusters[bestJ].box),
      members: [...clusters[bestI].members, ...clusters[bestJ].members],
    };
    clusters.splice(bestJ, 1);
  }

  const panelCx = (pXmin + pXmax) / 2;
  const panelCy = (pYmin + pYmax) / 2;
  const padMargin = 20;

  const rawFocusBoxes: Array<{focusBox: Box2D; members: TextBox[]}> = clusters.map(
    ({box: clusterBox, members}) => {
      const cYmin = Math.max(pYmin, clusterBox[0] - padMargin);
      const cXmin = Math.max(pXmin, clusterBox[1] - padMargin);
      const cYmax = Math.min(pYmax, clusterBox[2] + padMargin);
      const cXmax = Math.min(pXmax, clusterBox[3] + padMargin);

      const cW = Math.max(30, cXmax - cXmin);
      const cH = Math.max(30, cYmax - cYmin);
      const cCx = (cXmin + cXmax) / 2;
      const cCy = (cYmin + cYmax) / 2;

      const desiredW = keepFullColumnWidth
        ? panelNormW
        : Math.min(panelNormW, Math.max(cW, Math.max(winW, panelNormW * 0.56)));
      const desiredH = Math.min(
        panelNormH,
        Math.max(cH, Math.min(winH, Math.max(winH * 0.92, panelNormH * 0.42)))
      );

      // Generous Speaker / Face Context:
      // Speech bubbles in the upper 58% of a panel sit above the speaker's face -> bias window downward!
      const extraH = Math.max(0, desiredH - cH);
      let biasedCy: number;
      if (cCy < pYmin + panelNormH * 0.58) {
        biasedCy = cCy + Math.min(extraH * 0.46, Math.max(0, panelCy + panelNormH * 0.12 - cCy));
      } else {
        const dirToCenterY = Math.sign(panelCy - cCy);
        biasedCy =
          cCy +
          dirToCenterY * Math.min(Math.abs(panelCy - cCy) * 0.45, extraH * 0.34);
      }

      const extraW = Math.max(0, desiredW - cW);
      const dirToCenterX = Math.sign(panelCx - cCx);
      const biasedCx = keepFullColumnWidth
        ? panelCx
        : cCx +
          dirToCenterX * Math.min(Math.abs(panelCx - cCx) * 0.4, extraW * 0.32);

      let fXmin = biasedCx - desiredW / 2;
      let fXmax = biasedCx + desiredW / 2;
      let fYmin = biasedCy - desiredH / 2;
      let fYmax = biasedCy + desiredH / 2;

      // Ensure cluster + padMargin stays 100% enclosed
      if (fXmin > cXmin) {
        fXmax -= fXmin - cXmin;
        fXmin = cXmin;
      }
      if (fXmax < cXmax) {
        fXmin += cXmax - fXmax;
        fXmax = cXmax;
      }
      if (fYmin > cYmin) {
        fYmax -= fYmin - cYmin;
        fYmin = cYmin;
      }
      if (fYmax < cYmax) {
        fYmin += cYmax - fYmax;
        fYmax = cYmax;
      }

      // Clamp strictly inside panel.safe_box
      if (fXmin < pXmin) {
        fXmax = Math.min(pXmax, fXmax + (pXmin - fXmin));
        fXmin = pXmin;
      }
      if (fXmax > pXmax) {
        fXmin = Math.max(pXmin, fXmin - (fXmax - pXmax));
        fXmax = pXmax;
      }
      if (fYmin < pYmin) {
        fYmax = Math.min(pYmax, fYmax + (pYmin - fYmin));
        fYmin = pYmin;
      }
      if (fYmax > pYmax) {
        fYmin = Math.max(pYmin, fYmin - (fYmax - pYmax));
        fYmax = pYmax;
      }

      return {
        focusBox: [
          Math.round(fYmin),
          Math.round(fXmin),
          Math.round(fYmax),
          Math.round(fXmax),
        ] as Box2D,
        members,
      };
    }
  );

  // Deduplicate / merge consecutive focus windows if they overlap heavily (>= 74% of smaller window)
  const mergedFocusBoxes: Array<{focusBox: Box2D; members: TextBox[]}> = [];
  for (const item of rawFocusBoxes) {
    if (mergedFocusBoxes.length === 0) {
      mergedFocusBoxes.push(item);
      continue;
    }
    const prev = mergedFocusBoxes[mergedFocusBoxes.length - 1];
    const minArea = Math.max(
      1,
      Math.min(normBoxArea(prev.focusBox), normBoxArea(item.focusBox))
    );
    if (intersectionNormArea(prev.focusBox, item.focusBox) / minArea >= 0.74) {
      const unioned = unionNormBox(prev.focusBox, item.focusBox);
      const uStop = buildFocusStopFromBox(
        unioned,
        pageNaturalWidth,
        pageNaturalHeight,
        safeStageW,
        safeStageH,
        idealScale
      );
      if (uStop.scale >= fitViewportScale * minZoomGain) {
        prev.focusBox = unioned;
        prev.members = [...prev.members, ...item.members];
        continue;
      }
    }
    mergedFocusBoxes.push(item);
  }

  // Enforce Ironclad Rule 1: keep ONLY focus stops containing >= 1 ownTextBox!
  const verifiedStops: PanelFocusStop[] = mergedFocusBoxes
    .filter(({focusBox}) => stopContainsAtLeastOneTextBox(focusBox, ownTextBoxes))
    .map(({focusBox}) =>
      buildFocusStopFromBox(
        focusBox,
        pageNaturalWidth,
        pageNaturalHeight,
        safeStageW,
        safeStageH,
        idealScale
      )
    );

  // Discard focus stops unless they provide genuine readable zoom gain (>= 1.25x in Smart, >= 1.18x in Close)
  const hasMeaningfulZoom =
    verifiedStops.length >= 1 &&
    verifiedStops.some((st) => st.scale >= fitViewportScale * minZoomGain);

  if (!hasMeaningfulZoom) {
    return [wholeStop];
  }

  if (showOversizedPanelOverview) {
    return [{...wholeStop, isPanelOverview: true}, ...verifiedStops];
  }
  return verifiedStops;
}
