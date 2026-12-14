import type {
  Box2D,
  CinemaTransitionStyle,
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
  /** Auto-focus dialogue clusters inside oversized/tall panels (ON by default) */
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

export function loadSavedReaderRegime(): ReaderRegimeSettings {
  const fallback: ReaderRegimeSettings = {
    readingMode: 'cinema_zoom',
    transitionStyle: 'cinema_glide',
    transitionSpeed: 'smooth',
    fullPageSpread: false,
    showFullPageFirst: true,
    thumbButtonSide: 'right',
    reduceMotion: false,
    focusTallPanelText: true,
    showOversizedPanelOverview: true,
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
      focusTallPanelText:
        parsed.focusTallPanelText !== undefined
          ? Boolean(parsed.focusTallPanelText)
          : fallback.focusTallPanelText,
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
  focusTallPanelText: boolean;
  showOversizedPanelOverview?: boolean;
}

function normBoxArea(b: Box2D): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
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

/**
 * Smart Dialogue-Cluster Focus for Oversized/Tall Panels:
 * - Strictly keeps 1 single whole-panel stop whenever `fitViewportScale >= idealScale * 0.78`,
 *   OR the panel has no own text_boxes, OR `focusTallPanelText` is disabled.
 * - Excludes any text_box whose center falls inside a smaller overlapping inset panel.
 * - Greedily groups nearby dialogue bubbles into 1–3 comfortable focus stops with generous
 *   character + artwork framing clamped strictly inside `panel.safe_box`.
 */
export function computePanelFocusStops(
  params: ComputePanelFocusStopsParams
): PanelFocusStop[] {
  const {
    panel,
    allPanelsOnPage,
    totalPanelsOnPage,
    stageW,
    stageH,
    viewportW,
    viewportH,
    pageNaturalW,
    pageNaturalH,
    readingScale,
    readingDirection,
    focusTallPanelText,
    showOversizedPanelOverview = true,
  } = params;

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

  if (!focusTallPanelText || !panel || baseCam.isFullPage) {
    return [wholeStop];
  }

  const safeStageW = Math.max(220, stageW);
  const safeStageH = Math.max(220, stageH);
  const vpW = Math.max(220, viewportW || safeStageW);
  const vpH = Math.max(220, viewportH || safeStageH);
  const pageNaturalWidth = Math.max(100, pageNaturalW);
  const pageNaturalHeight = Math.max(100, pageNaturalH);

  const [pYmin, pXmin, pYmax, pXmax] = panel.safe_box;
  const panelNormW = Math.max(20, pXmax - pXmin);
  const panelNormH = Math.max(20, pYmax - pYmin);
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

  // Trigger whenever whole-panel fit is noticeably smaller (< 86%) than idealScale
  if (fitViewportScale >= idealScale * 0.86) {
    return [wholeStop];
  }

  // Collect panel's OWN text_boxes, strictly excluding any text_box whose center falls inside
  // a smaller overlapping inset panel on the same page!
  const panelArea = normBoxArea(panel.raw_box);
  const smallerInsets = allPanelsOnPage.filter(
    (other) =>
      other.id !== panel.id &&
      !other.is_splash &&
      normBoxArea(other.raw_box) < panelArea * 0.85
  );

  const ownTextBoxes = (panel.text_boxes || []).filter((tb) => {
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

  if (ownTextBoxes.length === 0) {
    return [wholeStop];
  }

  // Target focus window strictly at full idealScale in normalized 0..1000 page coordinates
  const winW = Math.min(
    panelNormW,
    ((safeStageW * 0.86) / Math.max(0.05, idealScale) / pageNaturalWidth) * 1000
  );
  const winH = Math.min(
    panelNormH,
    ((safeStageH * 0.84) / Math.max(0.05, idealScale) / pageNaturalHeight) *
      1000
  );

  const maxClusterW = winW * 0.8;
  const maxClusterH = winH * 0.78;

  const sortedBoxes = sortTextBoxesReadingOrder(ownTextBoxes, readingDirection);

  // Greedy clustering of consecutive text_boxes
  const clusters: Box2D[] = [];
  for (const tb of sortedBoxes) {
    const tbBox = tb.box_2d;
    if (clusters.length === 0) {
      clusters.push([...tbBox] as Box2D);
      continue;
    }
    const current = clusters[clusters.length - 1];
    const merged = unionNormBox(current, tbBox);
    const mW = merged[3] - merged[1];
    const mH = merged[2] - merged[0];
    if (mW <= maxClusterW && mH <= maxClusterH) {
      clusters[clusters.length - 1] = merged;
    } else {
      clusters.push([...tbBox] as Box2D);
    }
  }

  // Cap at max 3 clusters by merging the two closest clusters spatially/vertically
  while (clusters.length > 3) {
    let bestI = 0;
    let bestJ = 1;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const ci = clusters[i];
      const cix = (ci[1] + ci[3]) / 2;
      const ciy = (ci[0] + ci[2]) / 2;
      for (let j = i + 1; j < clusters.length; j++) {
        const cj = clusters[j];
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
    clusters[bestI] = unionNormBox(clusters[bestI], clusters[bestJ]);
    clusters.splice(bestJ, 1);
  }

  const panelCy = (pYmin + pYmax) / 2;
  const padMargin = 16;

  const maxFocusW =
    ((safeStageW * 0.9) / Math.max(0.05, idealScale) / pageNaturalWidth) * 1000;
  const maxFocusH =
    ((safeStageH * 0.88) / Math.max(0.05, idealScale) / pageNaturalHeight) *
    1000;

  const clusterStops: PanelFocusStop[] = clusters.map((clusterBox): PanelFocusStop => {
    // Expand cluster generously inside panel.safe_box, capped strictly at maxFocusW x maxFocusH
    // (unless raw clusterBox is larger) so every focus stop renders at crisp idealScale!
    const cYmin = Math.max(pYmin, clusterBox[0] - padMargin);
    const cXmin = Math.max(pXmin, clusterBox[1] - padMargin);
    const cYmax = Math.min(pYmax, clusterBox[2] + padMargin);
    const cXmax = Math.min(pXmax, clusterBox[3] + padMargin);

    const cW = Math.max(20, cXmax - cXmin);
    const cH = Math.max(20, cYmax - cYmin);
    const cCx = (cXmin + cXmax) / 2;
    const cCy = (cYmin + cYmax) / 2;

    const desiredW = Math.min(
      panelNormW,
      Math.max(cW, Math.min(winW, maxFocusW))
    );
    const desiredH = Math.min(
      panelNormH,
      Math.max(cH, Math.min(winH, maxFocusH))
    );

    // Bias vertical center gently toward panel visual center (max 28% of extra vertical slack)
    const extraH = Math.max(0, desiredH - cH);
    const dirToArt = Math.sign(panelCy - cCy);
    const biasedCy = cCy + dirToArt * Math.min(Math.abs(panelCy - cCy) * 0.45, extraH * 0.32);

    let fXmin = cCx - desiredW / 2;
    let fXmax = cCx + desiredW / 2;
    let fYmin = biasedCy - desiredH / 2;
    let fYmax = biasedCy + desiredH / 2;

    // Ensure cluster itself stays 100% enclosed before clamping to panel.safe_box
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

    const focusBox: Box2D = [
      Math.round(fYmin),
      Math.round(fXmin),
      Math.round(fYmax),
      Math.round(fXmax),
    ];

    const focusW = (Math.max(20, focusBox[3] - focusBox[1]) / 1000) * pageNaturalWidth;
    const focusH = (Math.max(20, focusBox[2] - focusBox[0]) / 1000) * pageNaturalHeight;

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
  });

  // Only discard focus stops if ALL resulting stops provide < 1.15x magnification over whole panel
  const hasMeaningfulZoom = clusterStops.some(
    (st) => st.scale >= fitViewportScale * 1.15
  );
  if (!hasMeaningfulZoom) {
    return [wholeStop];
  }

  if (clusterStops.length >= 1 && showOversizedPanelOverview) {
    return [{...wholeStop, isPanelOverview: true}, ...clusterStops];
  }
  return clusterStops;
}
