import type {
  Box2D,
  ComicPanel,
  PaddingMode,
  PageAnalysis,
  ReadingDirection,
  ResolvedPanel,
  TextBox,
} from '../types/comic';

export interface PageLuminanceGrid {
  width: number;
  height: number;
  /** Row-major grayscale luminance 0..255 (length = width * height) */
  luma: Uint8Array;
}

function clamp(v: number, min = 0, max = 1000): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function boxArea(b: Box2D): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

function intersectionBox(a: Box2D, b: Box2D): Box2D | null {
  const y1 = Math.max(a[0], b[0]);
  const x1 = Math.max(a[1], b[1]);
  const y2 = Math.min(a[2], b[2]);
  const x2 = Math.min(a[3], b[3]);
  if (y2 <= y1 || x2 <= x1) return null;
  return [y1, x1, y2, x2];
}

function intersectionArea(a: Box2D, b: Box2D): number {
  const y1 = Math.max(a[0], b[0]);
  const x1 = Math.max(a[1], b[1]);
  const y2 = Math.min(a[2], b[2]);
  const x2 = Math.min(a[3], b[3]);
  if (y2 <= y1 || x2 <= x1) return 0;
  return (y2 - y1) * (x2 - x1);
}

function unionBox(a: Box2D, b: Box2D): Box2D {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

function edgeDistance(a: Box2D, b: Box2D): number {
  const dy = a[2] < b[0] ? b[0] - a[2] : b[2] < a[0] ? a[0] - b[2] : 0;
  const dx = a[3] < b[1] ? b[1] - a[3] : b[3] < a[1] ? a[1] - b[3] : 0;
  return Math.hypot(dx, dy);
}

function horizontalOverlapRatio(a: Box2D, b: Box2D): number {
  const ov = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const minW = Math.max(1, Math.min(a[3] - a[1], b[3] - b[1]));
  return ov / minW;
}

function verticalOverlapRatio(a: Box2D, b: Box2D): number {
  const ov = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const minH = Math.max(1, Math.min(a[2] - a[0], b[2] - b[0]));
  return ov / minH;
}

/**
 * Exact 2D union area of axis-aligned bounding boxes via coordinate compression.
 * Prevents naive sum double-counting when speech bubbles overlap or touch.
 */
export function computeBoxesUnionArea(boxes: Box2D[]): number {
  const valid = boxes.filter((b) => b[2] > b[0] && b[3] > b[1]);
  if (valid.length === 0) return 0;
  if (valid.length === 1) return boxArea(valid[0]);

  const ys = Array.from(
    new Set(valid.flatMap((b) => [b[0], b[2]]))
  ).sort((a, b) => a - b);
  const xs = Array.from(
    new Set(valid.flatMap((b) => [b[1], b[3]]))
  ).sort((a, b) => a - b);

  let totalArea = 0;
  for (let yi = 0; yi < ys.length - 1; yi++) {
    const y1 = ys[yi];
    const y2 = ys[yi + 1];
    const dy = y2 - y1;
    if (dy <= 0) continue;

    for (let xi = 0; xi < xs.length - 1; xi++) {
      const x1 = xs[xi];
      const x2 = xs[xi + 1];
      const dx = x2 - x1;
      if (dx <= 0) continue;

      for (let k = 0; k < valid.length; k++) {
        const b = valid[k];
        if (b[0] <= y1 && b[2] >= y2 && b[1] <= x1 && b[3] >= x2) {
          totalArea += dx * dy;
          break;
        }
      }
    }
  }
  return totalArea;
}

interface LineProfileStats {
  mean: number;
  mad: number;
  darkFrac: number;
  lightFrac: number;
}

function sampleHorizontalLineStats(
  grid: PageLuminanceGrid,
  row: number,
  xStartNorm: number,
  xEndNorm: number
): LineProfileStats {
  const {width, height, luma} = grid;
  const r = Math.max(0, Math.min(height - 1, row));
  const c1 = Math.max(0, Math.min(width - 1, Math.round((xStartNorm / 1000) * (width - 1))));
  const c2 = Math.max(c1, Math.min(width - 1, Math.round((xEndNorm / 1000) * (width - 1))));
  const span = Math.max(1, c2 - c1 + 1);
  const samples = Math.min(64, span);

  const vals = new Uint8Array(samples);
  let sum = 0;
  let darkCount = 0;
  let lightCount = 0;
  const rowOffset = r * width;

  for (let i = 0; i < samples; i++) {
    const c = samples === 1 ? c1 : c1 + Math.round((i * (c2 - c1)) / (samples - 1));
    const v = luma[rowOffset + c];
    vals[i] = v;
    sum += v;
    if (v <= 60) darkCount++;
    if (v >= 224) lightCount++;
  }

  const mean = sum / samples;
  let devSum = 0;
  for (let i = 0; i < samples; i++) {
    devSum += Math.abs(vals[i] - mean);
  }

  return {
    mean,
    mad: devSum / samples,
    darkFrac: darkCount / samples,
    lightFrac: lightCount / samples,
  };
}

function sampleVerticalLineStats(
  grid: PageLuminanceGrid,
  col: number,
  yStartNorm: number,
  yEndNorm: number
): LineProfileStats {
  const {width, height, luma} = grid;
  const c = Math.max(0, Math.min(width - 1, col));
  const r1 = Math.max(0, Math.min(height - 1, Math.round((yStartNorm / 1000) * (height - 1))));
  const r2 = Math.max(r1, Math.min(height - 1, Math.round((yEndNorm / 1000) * (height - 1))));
  const span = Math.max(1, r2 - r1 + 1);
  const samples = Math.min(64, span);

  const vals = new Uint8Array(samples);
  let sum = 0;
  let darkCount = 0;
  let lightCount = 0;

  for (let i = 0; i < samples; i++) {
    const r = samples === 1 ? r1 : r1 + Math.round((i * (r2 - r1)) / (samples - 1));
    const v = luma[r * width + c];
    vals[i] = v;
    sum += v;
    if (v <= 60) darkCount++;
    if (v >= 224) lightCount++;
  }

  const mean = sum / samples;
  let devSum = 0;
  for (let i = 0; i < samples; i++) {
    devSum += Math.abs(vals[i] - mean);
  }

  return {
    mean,
    mad: devSum / samples,
    darkFrac: darkCount / samples,
    lightFrac: lightCount / samples,
  };
}

function scoreBorderTransition(
  outside: LineProfileStats,
  atBorder: LineProfileStats,
  inside: LineProfileStats,
  distPx: number
): number {
  let score = 0;

  // Structure A: Uniform white/light gutter outside -> dark ink border or non-white art inside
  if (outside.lightFrac >= 0.72 && outside.mad <= 18) {
    const inkStrength = atBorder.darkFrac >= 0.52 ? 55 + atBorder.darkFrac * 45 : 0;
    const stepDrop = Math.max(0, outside.mean - Math.min(atBorder.mean, inside.mean));
    if (inkStrength > 0 || (stepDrop >= 38 && atBorder.lightFrac <= 0.45)) {
      score = Math.max(score, inkStrength + stepDrop * 0.55 - outside.mad * 0.8);
    }
  }

  // Structure B: Uniform dark/black gutter outside -> lighter frame/art inside
  if (outside.darkFrac >= 0.76 && outside.mad <= 16) {
    const stepRise = Math.max(0, Math.max(atBorder.mean, inside.mean) - outside.mean);
    if (stepRise >= 34 && inside.darkFrac <= 0.65) {
      score = Math.max(score, 35 + stepRise * 0.7 - outside.mad * 0.8);
    }
  }

  if (score <= 0) return 0;
  return score - distPx * 0.45;
}

/**
 * Lightweight (< 3ms) Pixel Gutter/Border Snapper:
 * Inspects actual pixel luminance/uniformity gradients within ±2.2% (±22 normalized units)
 * of each panel's 4 edges so straight black ink borders and solid white/black gutters snap
 * cleanly to the TRUE pixel border without drifting into neighbors or clipping owned text_boxes.
 */
export function snapPanelBoxesToPixelGrid(
  panels: ComicPanel[],
  textBoxes: TextBox[],
  grid: PageLuminanceGrid | undefined
): ComicPanel[] {
  if (!grid || grid.width < 40 || grid.height < 40 || panels.length === 0) {
    return panels;
  }

  const textById = new Map(textBoxes.map((t) => [t.id, t]));
  const MAX_SNAP_NORM = 22; // ±2.2% of page dimensions
  const MIN_CONFIDENT_SCORE = 54;

  const radiusY = Math.max(2, Math.round((MAX_SNAP_NORM / 1000) * grid.height));
  const radiusX = Math.max(2, Math.round((MAX_SNAP_NORM / 1000) * grid.width));

  return panels.map((panel) => {
    const [ymin0, xmin0, ymax0, xmax0] = panel.box_2d;
    const wNorm = xmax0 - xmin0;
    const hNorm = ymax0 - ymin0;

    // Skip full-page splash boxes or degenerate micro-boxes
    if (
      (ymin0 <= 5 && xmin0 <= 5 && ymax0 >= 995 && xmax0 >= 995) ||
      wNorm < 60 ||
      hNorm < 60
    ) {
      return panel;
    }

    // Never snap inward across ANY owned or straddling text_box!
    const ownedTextBoxes: Box2D[] = [];
    for (const tid of panel.text_ids || []) {
      const tb = textById.get(tid);
      if (tb) ownedTextBoxes.push(tb.box_2d);
    }
    for (const tb of textBoxes) {
      const tbArea = Math.max(1, boxArea(tb.box_2d));
      if (intersectionArea(panel.box_2d, tb.box_2d) / tbArea >= 0.1) {
        ownedTextBoxes.push(tb.box_2d);
      }
    }

    const crossesAnyTextBoxInward = (
      edge: 'top' | 'bottom' | 'left' | 'right',
      candNorm: number
    ): boolean => {
      for (const tb of textBoxes) {
        const [ty1, tx1, ty2, tx2] = tb.box_2d;
        if (edge === 'top' && candNorm > ymin0) {
          if (tx2 > xmin0 && tx1 < xmax0 && ty2 > ymin0 && ty1 < candNorm) {
            return true;
          }
        } else if (edge === 'bottom' && candNorm < ymax0) {
          if (tx2 > xmin0 && tx1 < xmax0 && ty1 < ymax0 && ty2 > candNorm) {
            return true;
          }
        } else if (edge === 'left' && candNorm > xmin0) {
          if (ty2 > ymin0 && ty1 < ymax0 && tx2 > xmin0 && tx1 < candNorm) {
            return true;
          }
        } else if (edge === 'right' && candNorm < xmax0) {
          if (ty2 > ymin0 && ty1 < ymax0 && tx1 < xmax0 && tx2 > candNorm) {
            return true;
          }
        }
      }
      return false;
    };

    let maxAllowedTop = ymax0 - 50;
    let maxAllowedLeft = xmax0 - 50;
    let minAllowedBottom = ymin0 + 50;
    let minAllowedRight = xmin0 + 50;

    for (const tb of ownedTextBoxes) {
      maxAllowedTop = Math.min(maxAllowedTop, tb[0]);
      maxAllowedLeft = Math.min(maxAllowedLeft, tb[1]);
      minAllowedBottom = Math.max(minAllowedBottom, tb[2]);
      minAllowedRight = Math.max(minAllowedRight, tb[3]);
    }

    const trimX1 = xmin0 + Math.round(wNorm * 0.08);
    const trimX2 = xmax0 - Math.round(wNorm * 0.08);
    const trimY1 = ymin0 + Math.round(hNorm * 0.08);
    const trimY2 = ymax0 - Math.round(hNorm * 0.08);

    // 1. Top edge (ymin)
    let snappedTop = ymin0;
    {
      const r0 = Math.round((ymin0 / 1000) * (grid.height - 1));
      let bestScore = MIN_CONFIDENT_SCORE;
      let bestR = r0;
      const rMin = Math.max(1, r0 - radiusY);
      const rMax = Math.min(grid.height - 3, r0 + radiusY);
      for (let r = rMin; r <= rMax; r++) {
        const candNorm = Math.round((r / (grid.height - 1)) * 1000);
        if (
          candNorm > maxAllowedTop ||
          Math.abs(candNorm - ymin0) > MAX_SNAP_NORM ||
          crossesAnyTextBoxInward('top', candNorm)
        ) {
          continue;
        }
        const outside = sampleHorizontalLineStats(grid, r - 1, trimX1, trimX2);
        const atBorder = sampleHorizontalLineStats(grid, r, trimX1, trimX2);
        const inside = sampleHorizontalLineStats(grid, r + 2, trimX1, trimX2);
        const sc = scoreBorderTransition(outside, atBorder, inside, Math.abs(r - r0));
        if (sc > bestScore) {
          bestScore = sc;
          bestR = r;
        }
      }
      if (bestR !== r0) {
        snappedTop = clamp((bestR / (grid.height - 1)) * 1000);
      }
    }

    // 2. Bottom edge (ymax)
    let snappedBottom = ymax0;
    {
      const r0 = Math.round((ymax0 / 1000) * (grid.height - 1));
      let bestScore = MIN_CONFIDENT_SCORE;
      let bestR = r0;
      const rMin = Math.max(2, r0 - radiusY);
      const rMax = Math.min(grid.height - 2, r0 + radiusY);
      for (let r = rMin; r <= rMax; r++) {
        const candNorm = Math.round((r / (grid.height - 1)) * 1000);
        if (
          candNorm < minAllowedBottom ||
          Math.abs(candNorm - ymax0) > MAX_SNAP_NORM ||
          crossesAnyTextBoxInward('bottom', candNorm)
        ) {
          continue;
        }
        const outside = sampleHorizontalLineStats(grid, r + 1, trimX1, trimX2);
        const atBorder = sampleHorizontalLineStats(grid, r, trimX1, trimX2);
        const inside = sampleHorizontalLineStats(grid, r - 2, trimX1, trimX2);
        const sc = scoreBorderTransition(outside, atBorder, inside, Math.abs(r - r0));
        if (sc > bestScore) {
          bestScore = sc;
          bestR = r;
        }
      }
      if (bestR !== r0) {
        snappedBottom = clamp((bestR / (grid.height - 1)) * 1000);
      }
    }

    // 3. Left edge (xmin)
    let snappedLeft = xmin0;
    {
      const c0 = Math.round((xmin0 / 1000) * (grid.width - 1));
      let bestScore = MIN_CONFIDENT_SCORE;
      let bestC = c0;
      const cMin = Math.max(1, c0 - radiusX);
      const cMax = Math.min(grid.width - 3, c0 + radiusX);
      for (let c = cMin; c <= cMax; c++) {
        const candNorm = Math.round((c / (grid.width - 1)) * 1000);
        if (
          candNorm > maxAllowedLeft ||
          Math.abs(candNorm - xmin0) > MAX_SNAP_NORM ||
          crossesAnyTextBoxInward('left', candNorm)
        ) {
          continue;
        }
        const outside = sampleVerticalLineStats(grid, c - 1, trimY1, trimY2);
        const atBorder = sampleVerticalLineStats(grid, c, trimY1, trimY2);
        const inside = sampleVerticalLineStats(grid, c + 2, trimY1, trimY2);
        const sc = scoreBorderTransition(outside, atBorder, inside, Math.abs(c - c0));
        if (sc > bestScore) {
          bestScore = sc;
          bestC = c;
        }
      }
      if (bestC !== c0) {
        snappedLeft = clamp((bestC / (grid.width - 1)) * 1000);
      }
    }

    // 4. Right edge (xmax)
    let snappedRight = xmax0;
    {
      const c0 = Math.round((xmax0 / 1000) * (grid.width - 1));
      let bestScore = MIN_CONFIDENT_SCORE;
      let bestC = c0;
      const cMin = Math.max(2, c0 - radiusX);
      const cMax = Math.min(grid.width - 2, c0 + radiusX);
      for (let c = cMin; c <= cMax; c++) {
        const candNorm = Math.round((c / (grid.width - 1)) * 1000);
        if (
          candNorm < minAllowedRight ||
          Math.abs(candNorm - xmax0) > MAX_SNAP_NORM ||
          crossesAnyTextBoxInward('right', candNorm)
        ) {
          continue;
        }
        const outside = sampleVerticalLineStats(grid, c + 1, trimY1, trimY2);
        const atBorder = sampleVerticalLineStats(grid, c, trimY1, trimY2);
        const inside = sampleVerticalLineStats(grid, c - 2, trimY1, trimY2);
        const sc = scoreBorderTransition(outside, atBorder, inside, Math.abs(c - c0));
        if (sc > bestScore) {
          bestScore = sc;
          bestC = c;
        }
      }
      if (bestC !== c0) {
        snappedRight = clamp((bestC / (grid.width - 1)) * 1000);
      }
    }

    if (snappedBottom - snappedTop < 40 || snappedRight - snappedLeft < 40) {
      return panel;
    }

    return {
      ...panel,
      box_2d: [snappedTop, snappedLeft, snappedBottom, snappedRight],
    };
  });
}

function normalizeTextBoxes(analysis: PageAnalysis): TextBox[] {
  if (analysis.text_boxes && analysis.text_boxes.length > 0) {
    return analysis.text_boxes;
  }
  if (analysis.bubbles && analysis.bubbles.length > 0) {
    return analysis.bubbles.map((b) => ({
      id: b.id,
      box_2d: b.box_2d,
      kind:
        b.type === 'narration'
          ? 'caption'
          : b.type === 'title' || b.type === 'sfx'
            ? 'title'
            : 'bubble',
      original_text: b.original_text,
      russian_text: b.russian_text,
      speaker: b.speaker,
    }));
  }
  return [];
}

interface SortablePanelBox {
  raw_box: Box2D;
  safe_box: Box2D;
}

/**
 * Deterministic Recursive XY-Cut Reading Order for a single page or one half of a 2-page spread.
 */
export function sortPanelsReadingOrder<T extends SortablePanelBox>(
  panels: T[],
  direction: ReadingDirection
): T[] {
  if (panels.length <= 1) return [...panels];

  const getBox = (p: T): Box2D => p.raw_box;

  // 1. Try clean horizontal Y-cut
  const byTop = [...panels].sort((a, b) => getBox(a)[0] - getBox(b)[0]);
  for (let split = 1; split < byTop.length; split++) {
    const upper = byTop.slice(0, split);
    const lower = byTop.slice(split);

    let cleanYCut = true;
    for (const u of upper) {
      const ub = getBox(u);
      const uH = Math.max(1, ub[2] - ub[0]);
      for (const l of lower) {
        const lb = getBox(l);
        const lH = Math.max(1, lb[2] - lb[0]);
        const vOverlap = Math.max(0, Math.min(ub[2], lb[2]) - Math.max(ub[0], lb[0]));
        const minH = Math.min(uH, lH);
        if (vOverlap / minH >= 0.18) {
          cleanYCut = false;
          break;
        }
      }
      if (!cleanYCut) break;
    }

    if (cleanYCut) {
      return [
        ...sortPanelsReadingOrder(upper, direction),
        ...sortPanelsReadingOrder(lower, direction),
      ];
    }
  }

  // 2. Try clean vertical X-cut
  const byLeft = [...panels].sort((a, b) => getBox(a)[1] - getBox(b)[1]);
  for (let split = 1; split < byLeft.length; split++) {
    const leftGroup = byLeft.slice(0, split);
    const rightGroup = byLeft.slice(split);

    let cleanXCut = true;
    for (const lg of leftGroup) {
      const lb = getBox(lg);
      const lW = Math.max(1, lb[3] - lb[1]);
      for (const rg of rightGroup) {
        const rb = getBox(rg);
        const rW = Math.max(1, rb[3] - rb[1]);
        const hOverlap = Math.max(0, Math.min(lb[3], rb[3]) - Math.max(lb[1], rb[1]));
        const minW = Math.min(lW, rW);
        if (hOverlap / minW >= 0.18) {
          cleanXCut = false;
          break;
        }
      }
      if (!cleanXCut) break;
    }

    if (cleanXCut) {
      const sortedLeft = sortPanelsReadingOrder(leftGroup, direction);
      const sortedRight = sortPanelsReadingOrder(rightGroup, direction);
      return direction === 'rtl'
        ? [...sortedRight, ...sortedLeft]
        : [...sortedLeft, ...sortedRight];
    }
  }

  // 3. Fallback: visual row clustering (verticalOverlap >= 35%)
  const rows: T[][] = [];
  for (const p of byTop) {
    const pb = getBox(p);
    const pH = Math.max(1, pb[2] - pb[0]);
    let placed = false;

    for (const row of rows) {
      const rowTop = Math.min(...row.map((r) => getBox(r)[0]));
      const rowBottom = Math.max(...row.map((r) => getBox(r)[2]));
      const rowH = Math.max(1, rowBottom - rowTop);
      const vOverlap = Math.max(0, Math.min(pb[2], rowBottom) - Math.max(pb[0], rowTop));
      if (vOverlap / Math.min(pH, rowH) >= 0.35) {
        row.push(p);
        placed = true;
        break;
      }
    }

    if (!placed) {
      rows.push([p]);
    }
  }

  rows.sort((ra, rb) => {
    const aY = Math.min(...ra.map((r) => getBox(r)[0]));
    const bY = Math.min(...rb.map((r) => getBox(r)[0]));
    return aY - bY;
  });

  const out: T[] = [];
  for (const row of rows) {
    row.sort((a, b) => {
      const ax = (getBox(a)[1] + getBox(a)[3]) / 2;
      const bx = (getBox(b)[1] + getBox(b)[3]) / 2;
      return direction === 'rtl' ? bx - ax : ax - bx;
    });
    out.push(...row);
  }
  return out;
}

/**
 * Fallback geometric spread ordering when Gemini reading_order is absent.
 */
function sortDoubleSpreadPanels<T extends SortablePanelBox>(
  panels: T[],
  direction: ReadingDirection
): T[] {
  if (panels.length <= 1) return [...panels];

  const isBanner = (p: T) => p.raw_box[1] < 400 && p.raw_box[3] > 600;
  const banners = panels
    .filter(isBanner)
    .sort((a, b) => a.raw_box[0] - b.raw_box[0]);
  const halfPanels = panels.filter((p) => !isBanner(p));

  const sortHalfBand = (bandPanels: T[]): T[] => {
    const leftPanels = bandPanels.filter(
      (p) => (p.raw_box[1] + p.raw_box[3]) / 2 < 500
    );
    const rightPanels = bandPanels.filter(
      (p) => (p.raw_box[1] + p.raw_box[3]) / 2 >= 500
    );
    const sortedLeft = sortPanelsReadingOrder(leftPanels, direction);
    const sortedRight = sortPanelsReadingOrder(rightPanels, direction);
    return direction === 'rtl'
      ? [...sortedRight, ...sortedLeft]
      : [...sortedLeft, ...sortedRight];
  };

  if (banners.length === 0) {
    return sortHalfBand(halfPanels);
  }

  const ordered: T[] = [];
  const remaining = new Set<T>(halfPanels);

  for (const banner of banners) {
    const bannerCenterY = (banner.raw_box[0] + banner.raw_box[2]) / 2;
    const aboveBand: T[] = [];
    for (const hp of remaining) {
      const hpCenterY = (hp.raw_box[0] + hp.raw_box[2]) / 2;
      if (hpCenterY < bannerCenterY) {
        aboveBand.push(hp);
      }
    }
    for (const hp of aboveBand) remaining.delete(hp);

    if (aboveBand.length > 0) {
      ordered.push(...sortHalfBand(aboveBand));
    }
    ordered.push(banner);
  }

  if (remaining.size > 0) {
    ordered.push(...sortHalfBand(Array.from(remaining)));
  }

  return ordered;
}

/**
 * Deterministic Client-Side Text-Safe Post-Processor + Reading-Order Engine:
 * 1. Inset-aware single-owner `text_box` assignment (corner insets own their bubbles exclusively;
 *    establishing panels own background/sky bubbles exclusively; protruding gutter bubbles attach cleanly).
 * 2. Exact 2D-union Phantom «Bubbles-Only» Panel Merger (`area < 12%` of page, `textUnionArea / panelArea >= 0.55`,
 *    within `40` normalized units of a real adjacent panel -> merged cleanly and deleted from `panels`).
 * 3. Orphan Caption Recovery for floating gutter narration captions.
 * 4. Strictly preserves Gemini 4's valid `reading_order` (updating merged phantom references cleanly).
 * 5. Bulletproof Owned-Bubble Enclosure (`100%` of every owned `text_box` + `18` units / `1.8%` margin)
 *    with safe anti-nibble trimming that ONLY pulls back padding invading a DIFFERENT panel's owned bubble
 *    and NEVER trims a panel's own bubbles or clips a bubble protruding into an empty gutter.
 */
export function resolveTextSafePanels(
  analysis: PageAnalysis | undefined,
  paddingMode: PaddingMode = 'normal',
  readingDirection: ReadingDirection = 'ltr',
  pageDimensions?: {width?: number; height?: number}
): ResolvedPanel[] {
  if (!analysis) {
    return [
      {
        id: 'full_page',
        index: 0,
        raw_box: [0, 0, 1000, 1000],
        safe_box: [0, 0, 1000, 1000],
        text_boxes: [],
        is_splash: true,
      },
    ];
  }

  const allTextBoxes = normalizeTextBoxes(analysis);

  const hasMultiplePanels = Boolean(
    analysis.panels && analysis.panels.length >= 2
  );
  if (
    (analysis.is_splash && !hasMultiplePanels) ||
    !analysis.panels ||
    analysis.panels.length === 0
  ) {
    return [
      {
        id: 'splash_p1',
        index: 0,
        raw_box: [0, 0, 1000, 1000],
        safe_box: [0, 0, 1000, 1000],
        text_boxes: allTextBoxes,
        is_splash: true,
      },
    ];
  }

  const textById = new Map<string, TextBox>();
  for (const tb of allTextBoxes) {
    textById.set(tb.id, tb);
  }

  const legacyPanelLinks = new Map<string, Set<string>>();
  if (analysis.bubbles) {
    for (const b of analysis.bubbles) {
      if (!legacyPanelLinks.has(b.panel_id)) {
        legacyPanelLinks.set(b.panel_id, new Set());
      }
      legacyPanelLinks.get(b.panel_id)!.add(b.id);
    }
  }

  interface WorkingPanel {
    id: string;
    raw_box: Box2D;
    safe_box: Box2D;
    explicitTextIds: Set<string>;
    attachedTextIds: Set<string>;
    is_orphan_caption?: boolean;
  }

  const workingPanels: WorkingPanel[] = analysis.panels.map((p: ComicPanel) => ({
    id: p.id,
    raw_box: [...p.box_2d] as Box2D,
    safe_box: [...p.box_2d] as Box2D,
    explicitTextIds: new Set<string>([
      ...(p.text_ids || []),
      ...(legacyPanelLinks.get(p.id) || []),
    ]),
    attachedTextIds: new Set<string>(),
  }));

  // Helper: check if `inner` is a framed corner/interior inset sitting inside a larger `outer` panel
  const isInsetInside = (inner: WorkingPanel, outer: WorkingPanel): boolean => {
    if (inner === outer) return false;
    const innerArea = Math.max(1, boxArea(inner.raw_box));
    const outerArea = Math.max(1, boxArea(outer.raw_box));
    if (innerArea >= outerArea * 0.65) return false;
    return intersectionArea(inner.raw_box, outer.raw_box) / innerArea >= 0.75;
  };

  // Step 1: Bulletproof Phantom «Bubbles-Only» Panel Merger
  // Compute exact 2D union area of text_boxes inside each small panel (< 12% of 1000x1000 page = 120,000).
  // If textUnionArea / panelArea >= 0.55 and within 40 normalized units of a real adjacent panel, merge & delete!
  const phantomMergedInto = new Map<string, string>();

  if (workingPanels.length > 1) {
    const isPhantom = new Array<boolean>(workingPanels.length).fill(false);

    for (let i = 0; i < workingPanels.length; i++) {
      const wp = workingPanels[i];
      const wpArea = Math.max(1, boxArea(wp.raw_box));
      if (wpArea >= 120_000) continue; // Only panels < 12% of page area can be phantom bubble boxes

      const clippedPieces: Box2D[] = [];
      for (const tb of allTextBoxes) {
        const piece = intersectionBox(wp.raw_box, tb.box_2d);
        if (piece) clippedPieces.push(piece);
      }
      const textUnionArea = computeBoxesUnionArea(clippedPieces);
      if (textUnionArea / wpArea >= 0.55) {
        isPhantom[i] = true;
      }
    }

    if (isPhantom.some(Boolean)) {
      const survivingPanels: WorkingPanel[] = [];

      for (let i = 0; i < workingPanels.length; i++) {
        const wp = workingPanels[i];
        if (!isPhantom[i]) {
          survivingPanels.push(wp);
          continue;
        }

        const wpArea = boxArea(wp.raw_box);
        let bestLocalTarget: WorkingPanel | null = null;
        let bestLocalScore = Infinity;
        let bestBgTarget: WorkingPanel | null = null;
        let bestBgScore = Infinity;

        for (let j = 0; j < workingPanels.length; j++) {
          if (i === j || isPhantom[j]) continue;
          const cand = workingPanels[j];
          const candArea = boxArea(cand.raw_box);
          if (candArea <= wpArea) continue;

          const dist = edgeDistance(cand.raw_box, wp.raw_box);
          if (dist > 40) continue;

          // Jaccard 1D overlap rewards matching column width (same sub-column) over a full-page-width row banner
          const ovX = Math.max(
            0,
            Math.min(cand.raw_box[3], wp.raw_box[3]) -
              Math.max(cand.raw_box[1], wp.raw_box[1])
          );
          const unionX = Math.max(
            1,
            Math.max(cand.raw_box[3], wp.raw_box[3]) -
              Math.min(cand.raw_box[1], wp.raw_box[1])
          );
          const xJaccard = ovX / unionX;

          const ovY = Math.max(
            0,
            Math.min(cand.raw_box[2], wp.raw_box[2]) -
              Math.max(cand.raw_box[0], wp.raw_box[0])
          );
          const unionY = Math.max(
            1,
            Math.max(cand.raw_box[2], wp.raw_box[2]) -
              Math.min(cand.raw_box[0], wp.raw_box[0])
          );
          const yJaccard = ovY / unionY;

          // Speech bubbles naturally float at the TOP of their speaker's panel (phantom above speaker)
          const isSpeakerBelowBubbles =
            cand.raw_box[0] >= wp.raw_box[0] &&
            horizontalOverlapRatio(cand.raw_box, wp.raw_box) >= 0.6;
          const gravityBonus = isSpeakerBelowBubbles ? 14 : 0;

          const alignBonus = Math.max(xJaccard * 28, yJaccard * 16) + gravityBonus;
          const score = dist - alignBonus;

          // Prefer local adjacent character panel over a full-page establishing background (>= 70% page)
          if (candArea < 700_000) {
            if (score < bestLocalScore) {
              bestLocalScore = score;
              bestLocalTarget = cand;
            }
          } else if (score < bestBgScore) {
            bestBgScore = score;
            bestBgTarget = cand;
          }
        }

        const mergeTarget = bestLocalTarget ?? bestBgTarget;
        if (mergeTarget) {
          mergeTarget.safe_box = unionBox(mergeTarget.safe_box, wp.raw_box);
          for (const tid of wp.explicitTextIds) {
            mergeTarget.explicitTextIds.add(tid);
          }
          // Also transfer any text_box sitting predominantly inside the phantom box
          for (const tb of allTextBoxes) {
            const tbArea = Math.max(1, boxArea(tb.box_2d));
            if (intersectionArea(wp.raw_box, tb.box_2d) / tbArea >= 0.45) {
              mergeTarget.explicitTextIds.add(tb.id);
              mergeTarget.safe_box = unionBox(mergeTarget.safe_box, tb.box_2d);
            }
          }
          phantomMergedInto.set(wp.id, mergeTarget.id);
        } else {
          survivingPanels.push(wp);
        }
      }

      if (survivingPanels.length > 0 && survivingPanels.length < workingPanels.length) {
        workingPanels.splice(0, workingPanels.length, ...survivingPanels);
      }
    }
  }

  // Recompute inset map on surviving panels
  const insetPanelSet = new Set<WorkingPanel>();
  for (const inner of workingPanels) {
    for (const outer of workingPanels) {
      if (isInsetInside(inner, outer)) {
        insetPanelSet.add(inner);
        break;
      }
    }
  }

  // Step 2: Strict Single-Owner Assignment for Every TextBox
  const ownerOfText = new Map<string, WorkingPanel>();

  for (const tb of allTextBoxes) {
    const tbBox = tb.box_2d;
    const tbArea = Math.max(1, boxArea(tbBox));
    const cx = (tbBox[1] + tbBox[3]) / 2;
    const cy = (tbBox[0] + tbBox[2]) / 2;

    // 2a. Smaller inset panel wins immediately if text_box center lies inside the inset
    //     (or >= 55% of the text_box overlaps the inset)
    let winningInset: WorkingPanel | null = null;
    let winningInsetArea = Infinity;
    for (const inset of insetPanelSet) {
      const [iy1, ix1, iy2, ix2] = inset.raw_box;
      const centerInside = cx >= ix1 && cx <= ix2 && cy >= iy1 && cy <= iy2;
      const ovRatio = intersectionArea(inset.raw_box, tbBox) / tbArea;
      if (centerInside || ovRatio >= 0.55) {
        const iArea = boxArea(inset.raw_box);
        if (iArea < winningInsetArea) {
          winningInsetArea = iArea;
          winningInset = inset;
        }
      }
    }

    if (winningInset) {
      ownerOfText.set(tb.id, winningInset);
      continue;
    }

    // 2b. Explicit AI text_ids link (validated so a background or neighbor doesn't steal a >=70%-enclosed bubble,
    //     and a [0,0,1000,1000] background panel NEVER steals an inset panel's explicit text_ids)
    const rawExplicitCandidates = workingPanels.filter((wp) =>
      wp.explicitTextIds.has(tb.id)
    );
    const isBgPanel = (wp: WorkingPanel) =>
      workingPanels.length > 1 &&
      (boxArea(wp.raw_box) >= 850_000 ||
        Array.from(insetPanelSet).some((ins) => isInsetInside(ins, wp)));
    const nonBgExplicit = rawExplicitCandidates.filter((wp) => !isBgPanel(wp));
    const explicitCandidates =
      nonBgExplicit.length > 0 ? nonBgExplicit : rawExplicitCandidates;

    if (explicitCandidates.length > 0) {
      // Check if some non-explicit non-background panel actually encloses >= 70% of this bubble
      // while the explicit candidate overlaps < 25% of its core box
      let dominantGeometricOwner: WorkingPanel | null = null;
      let dominantRatio = 0.7;
      for (const wp of workingPanels) {
        if (explicitCandidates.includes(wp)) continue;
        if (isBgPanel(wp)) continue;
        const ratio = intersectionArea(wp.raw_box, tbBox) / tbArea;
        if (ratio >= dominantRatio) {
          dominantRatio = ratio;
          dominantGeometricOwner = wp;
        }
      }

      const bestExplicit = explicitCandidates.reduce((best, curr) => {
        const bestOv = intersectionArea(best.raw_box, tbBox);
        const currOv = intersectionArea(curr.raw_box, tbBox);
        if (currOv > bestOv) return curr;
        if (currOv === bestOv && boxArea(curr.raw_box) < boxArea(best.raw_box)) {
          return curr;
        }
        return best;
      });

      const bestExplicitRatio =
        intersectionArea(bestExplicit.raw_box, tbBox) / tbArea;
      // Never override an inset panel's explicit text_id unless another non-bg panel encloses >= 70%
      if (dominantGeometricOwner && bestExplicitRatio < 0.25) {
        ownerOfText.set(tb.id, dominantGeometricOwner);
      } else {
        ownerOfText.set(tb.id, bestExplicit);
      }
      continue;
    }

    // 2c. Unlinked text_box: assign to single best overlap (>= 15%, or >= 3% if exclusive)
    let bestPanel: WorkingPanel | null = null;
    let bestOverlapArea = 0;

    for (const wp of workingPanels) {
      const ovArea = intersectionArea(wp.safe_box, tbBox);
      if (
        ovArea > bestOverlapArea ||
        (ovArea === bestOverlapArea &&
          ovArea > 0 &&
          bestPanel &&
          boxArea(wp.raw_box) < boxArea(bestPanel.raw_box))
      ) {
        bestOverlapArea = ovArea;
        bestPanel = wp;
      }
    }

    const hasAnyOtherOverlap = workingPanels.some(
      (wp) => wp !== bestPanel && intersectionArea(wp.safe_box, tbBox) > 0
    );

    if (
      bestPanel &&
      (bestOverlapArea / tbArea >= 0.15 ||
        (!hasAnyOtherOverlap && bestOverlapArea / tbArea >= 0.03))
    ) {
      ownerOfText.set(tb.id, bestPanel);
      continue;
    }

    // 2d. Protruding gutter speech bubble sitting right on/outside a panel's border (0..14% overlap)
    if (tb.kind === 'bubble') {
      let bestGutterOwner: WorkingPanel | null = null;
      let bestGutterDist = 24;
      for (const wp of workingPanels) {
        const dist = edgeDistance(wp.raw_box, tbBox);
        if (dist > bestGutterDist) continue;
        const hOv = horizontalOverlapRatio(wp.raw_box, tbBox);
        const vOv = verticalOverlapRatio(wp.raw_box, tbBox);
        if (hOv >= 0.45 || vOv >= 0.45) {
          bestGutterDist = dist;
          bestGutterOwner = wp;
        }
      }
      if (bestGutterOwner) {
        ownerOfText.set(tb.id, bestGutterOwner);
      }
    }
  }

  // 2e. Chained / Stacked Speech Bubble Propagation (up to 3 passes)
  // Assigns stacked bubbles (e.g. "HOLY--" touching top of "LOOK AT HIM!") to the same owning panel
  for (let pass = 0; pass < 3; pass++) {
    let addedInPass = false;
    for (const tb of allTextBoxes) {
      if (ownerOfText.has(tb.id)) continue;
      const tbArea = Math.max(1, boxArea(tb.box_2d));

      let bestChainOwner: WorkingPanel | null = null;
      let bestChainDist = 22.001;

      for (const ownedTb of allTextBoxes) {
        const candidateOwner = ownerOfText.get(ownedTb.id);
        if (!candidateOwner) continue;
        const dist = edgeDistance(tb.box_2d, ownedTb.box_2d);
        if (dist <= 22 && dist < bestChainDist) {
          // Ensure tb does NOT lie >= 50% inside a different non-background panel's core box
          let liesInOtherPanel = false;
          for (const other of workingPanels) {
            if (other === candidateOwner) continue;
            const isEstablishingBg = Array.from(insetPanelSet).some((ins) =>
              isInsetInside(ins, other)
            );
            if (isEstablishingBg) continue;
            if (intersectionArea(other.raw_box, tb.box_2d) / tbArea >= 0.5) {
              liesInOtherPanel = true;
              break;
            }
          }
          if (!liesInOtherPanel) {
            bestChainDist = dist;
            bestChainOwner = candidateOwner;
          }
        }
      }

      if (bestChainOwner) {
        ownerOfText.set(tb.id, bestChainOwner);
        addedInPass = true;
      }
    }
    if (!addedInPass) break;
  }

  // Apply single-owner text attachments and expand each panel's core safe_box around its owned text_boxes
  for (const [tid, owner] of ownerOfText.entries()) {
    const tb = textById.get(tid);
    if (!tb) continue;
    owner.attachedTextIds.add(tid);
    owner.safe_box = unionBox(owner.safe_box, tb.box_2d);
  }

  // Step 3: Orphan Caption Recovery (handles floating gutter narration captions)
  const orphanBoxes = allTextBoxes.filter((tb) => !ownerOfText.has(tb.id));
  const standaloneOrphanPanels: WorkingPanel[] = [];

  for (const orphan of orphanBoxes) {
    let bestPanel: WorkingPanel | null = null;
    let bestDist = Infinity;

    for (const wp of workingPanels) {
      const dist = edgeDistance(wp.safe_box, orphan.box_2d);
      if (dist < bestDist) {
        bestDist = dist;
        bestPanel = wp;
      }
    }

    let mergedIntoNearest = false;
    if (bestPanel && bestDist <= 42) {
      const origH = Math.max(1, bestPanel.safe_box[2] - bestPanel.safe_box[0]);
      const candidateBox = unionBox(bestPanel.safe_box, orphan.box_2d);
      const addedH = candidateBox[2] - candidateBox[0] - origH;
      const addedHeightRatio = addedH / origH;

      let collidesWithOtherPanel = false;
      for (const other of workingPanels) {
        if (other === bestPanel || isInsetInside(bestPanel, other)) continue;
        const otherArea = Math.max(1, boxArea(other.raw_box));
        const collisionRatio =
          intersectionArea(candidateBox, other.raw_box) / otherArea;
        if (collisionRatio > 0.15) {
          collidesWithOtherPanel = true;
          break;
        }
      }

      if ((addedHeightRatio <= 0.48 || addedH <= 105) && !collidesWithOtherPanel) {
        bestPanel.safe_box = candidateBox;
        bestPanel.attachedTextIds.add(orphan.id);
        ownerOfText.set(orphan.id, bestPanel);
        mergedIntoNearest = true;
      }
    }

    if (!mergedIntoNearest) {
      const orphanPanel: WorkingPanel = {
        id: `orphan_${orphan.id}`,
        raw_box: [...orphan.box_2d] as Box2D,
        safe_box: [...orphan.box_2d] as Box2D,
        explicitTextIds: new Set([orphan.id]),
        attachedTextIds: new Set([orphan.id]),
        is_orphan_caption: true,
      };
      standaloneOrphanPanels.push(orphanPanel);
      ownerOfText.set(orphan.id, orphanPanel);
    }
  }

  // Step 4: Strictly Respect Gemini 4's Valid `reading_order`
  const isDoubleSpread = Boolean(
    pageDimensions?.width &&
      pageDimensions?.height &&
      pageDimensions.width > pageDimensions.height * 1.05
  );

  const hasValidAiOrder =
    Array.isArray(analysis.reading_order) &&
    analysis.reading_order.length > 0 &&
    (!analysis.analyzedDirection ||
      analysis.analyzedDirection === readingDirection);

  let orderedPanels: WorkingPanel[];

  if (hasValidAiOrder && analysis.reading_order) {
    const byId = new Map<string, WorkingPanel>();
    for (const wp of workingPanels) {
      byId.set(wp.id, wp);
    }

    const usedIds = new Set<string>();
    const aiOrdered: WorkingPanel[] = [];
    for (const rawId of analysis.reading_order) {
      const resolvedId = phantomMergedInto.get(rawId) ?? rawId;
      const found = byId.get(resolvedId);
      if (found && !usedIds.has(resolvedId)) {
        aiOrdered.push(found);
        usedIds.add(resolvedId);
      }
    }

    // Append any omitted surviving panels sorted geometrically as fallback
    const omitted = workingPanels.filter((wp) => !usedIds.has(wp.id));
    if (omitted.length > 0) {
      const sortedOmitted = isDoubleSpread
        ? sortDoubleSpreadPanels(omitted, readingDirection)
        : sortPanelsReadingOrder(omitted, readingDirection);
      aiOrdered.push(...sortedOmitted);
    }

    // Insert any standalone orphan gutter captions in exact reading position
    for (const orphanPanel of standaloneOrphanPanels) {
      const oCy = (orphanPanel.safe_box[0] + orphanPanel.safe_box[2]) / 2;
      const oCx = (orphanPanel.safe_box[1] + orphanPanel.safe_box[3]) / 2;
      let insertAt = aiOrdered.length;
      for (let i = 0; i < aiOrdered.length; i++) {
        const p = aiOrdered[i];
        const pCy = (p.safe_box[0] + p.safe_box[2]) / 2;
        const pCx = (p.safe_box[1] + p.safe_box[3]) / 2;
        const verticallyAbove = oCy < p.safe_box[0] + 45;
        const sameRow = Math.abs(oCy - pCy) < 110;
        const horizontallyBefore =
          readingDirection === 'rtl' ? oCx > pCx : oCx < pCx;
        if (verticallyAbove || (sameRow && horizontallyBefore)) {
          insertAt = i;
          break;
        }
      }
      aiOrdered.splice(insertAt, 0, orphanPanel);
    }

    orderedPanels = aiOrdered;
  } else {
    const allCombined: WorkingPanel[] = [
      ...workingPanels,
      ...standaloneOrphanPanels,
    ];
    orderedPanels = isDoubleSpread
      ? sortDoubleSpreadPanels(allCombined, readingDirection)
      : sortPanelsReadingOrder(allCombined, readingDirection);
  }

  // Step 5: Bulletproof Owned-Bubble Enclosure (+2.0% = 20 units margin) + Safe Anti-Nibble Guard
  const artPad = paddingMode === 'extra' ? 16 : 8;
  const ownedBubbleMargin = paddingMode === 'extra' ? 28 : 20; // +2.0% generous margin around every owned text_box

  return orderedPanels.map((wp, idx): ResolvedPanel => {
    const enclosedTextBoxes: TextBox[] = [];
    for (const tid of wp.attachedTextIds) {
      const tb = textById.get(tid);
      if (tb) enclosedTextBoxes.push(tb);
    }

    const coreBox: Box2D = [...wp.safe_box] as Box2D;

    // Minimum protected box that anti-nibble trimming is NEVER allowed to violate:
    // encloses wp.raw_box AND 100% of every owned text_box!
    let protectedOwnBox: Box2D = [...wp.raw_box] as Box2D;
    const paddedBox: Box2D = [
      clamp(coreBox[0] - artPad),
      clamp(coreBox[1] - artPad),
      clamp(coreBox[2] + artPad),
      clamp(coreBox[3] + artPad),
    ];

    for (const tb of enclosedTextBoxes) {
      const tbBox = tb.box_2d;
      protectedOwnBox = unionBox(protectedOwnBox, tbBox);
      paddedBox[0] = Math.min(paddedBox[0], clamp(tbBox[0] - ownedBubbleMargin));
      paddedBox[1] = Math.min(paddedBox[1], clamp(tbBox[1] - ownedBubbleMargin));
      paddedBox[2] = Math.max(paddedBox[2], clamp(tbBox[2] + ownedBubbleMargin));
      paddedBox[3] = Math.max(paddedBox[3], clamp(tbBox[3] + ownedBubbleMargin));
    }

    // Anti-Nibble Trim (Case B): ONLY trim back margin that invades a DIFFERENT panel's owned text_box!
    // NEVER trim away any part of THIS panel's own text_boxes or clip a bubble protruding into an empty gutter!
    const gutterGap = 2;
    for (const tb of allTextBoxes) {
      if (wp.attachedTextIds.has(tb.id)) continue;

      const foreignOwner = ownerOfText.get(tb.id);
      if (!foreignOwner || foreignOwner === wp) continue;

      // If foreignOwner is a small inset panel sitting INSIDE wp (establishing background),
      // keep wp's full outer establishing border intact!
      if (isInsetInside(foreignOwner, wp)) continue;

      const tbBox = tb.box_2d;
      const tbArea = Math.max(1, boxArea(tbBox));
      const rawOverlapRatio = intersectionArea(wp.raw_box, tbBox) / tbArea;
      const paddedOverlapArea = intersectionArea(paddedBox, tbBox);

      if (rawOverlapRatio < 0.25 && paddedOverlapArea > 0) {
        // Right margin poked into neighbor's owned bubble to the right of protectedOwnBox
        if (tbBox[1] >= protectedOwnBox[3] - 2 && paddedBox[3] > tbBox[1]) {
          paddedBox[3] = Math.max(
            protectedOwnBox[3],
            clamp(tbBox[1] - gutterGap)
          );
        }
        // Left margin poked into neighbor's owned bubble to the left of protectedOwnBox
        if (tbBox[3] <= protectedOwnBox[1] + 2 && paddedBox[1] < tbBox[3]) {
          paddedBox[1] = Math.min(
            protectedOwnBox[1],
            clamp(tbBox[3] + gutterGap)
          );
        }
        // Bottom margin poked into neighbor's owned bubble below protectedOwnBox
        if (tbBox[0] >= protectedOwnBox[2] - 2 && paddedBox[2] > tbBox[0]) {
          paddedBox[2] = Math.max(
            protectedOwnBox[2],
            clamp(tbBox[0] - gutterGap)
          );
        }
        // Top margin poked into neighbor's owned bubble above protectedOwnBox
        if (tbBox[2] <= protectedOwnBox[0] + 2 && paddedBox[0] < tbBox[2]) {
          paddedBox[0] = Math.min(
            protectedOwnBox[0],
            clamp(tbBox[2] + gutterGap)
          );
        }
      }
    }

    // Re-verify positive margin around every owned text_box whenever no foreign bubble blocks that side
    for (const tb of enclosedTextBoxes) {
      const tbBox = tb.box_2d;
      // Top side of owned bubble
      if (tbBox[0] > 0 && paddedBox[0] > tbBox[0] - 4) {
        paddedBox[0] = Math.min(paddedBox[0], clamp(tbBox[0] - 4));
      }
      // Left side of owned bubble
      if (tbBox[1] > 0 && paddedBox[1] > tbBox[1] - 4) {
        paddedBox[1] = Math.min(paddedBox[1], clamp(tbBox[1] - 4));
      }
      // Bottom side of owned bubble
      if (tbBox[2] < 1000 && paddedBox[2] < tbBox[2] + 4) {
        paddedBox[2] = Math.max(paddedBox[2], clamp(tbBox[2] + 4));
      }
      // Right side of owned bubble
      if (tbBox[3] < 1000 && paddedBox[3] < tbBox[3] + 4) {
        paddedBox[3] = Math.max(paddedBox[3], clamp(tbBox[3] + 4));
      }
    }

    // Adjacent-panel Edge Guard clamp: never expand a panel edge deeper than 18% into
    // an adjacent non-overlapping panel's core artwork (unless protectedOwnBox itself already extends there).
    for (const other of workingPanels) {
      if (other === wp || isInsetInside(wp, other) || isInsetInside(other, wp)) {
        continue;
      }
      const otherArea = Math.max(1, boxArea(other.raw_box));
      const origOvRatio = intersectionArea(wp.raw_box, other.raw_box) / otherArea;
      if (origOvRatio >= 0.18) continue;

      const [oy1, ox1, oy2, ox2] = other.raw_box;
      const otherW = Math.max(1, ox2 - ox1);
      const otherH = Math.max(1, oy2 - oy1);

      const hOv =
        Math.min(paddedBox[3], ox2) - Math.max(paddedBox[1], ox1) > 8;
      const vOv =
        Math.min(paddedBox[2], oy2) - Math.max(paddedBox[0], oy1) > 8;

      if (hOv && wp.raw_box[2] <= oy1 + 10 && paddedBox[2] > oy1) {
        const maxBottom = Math.max(
          protectedOwnBox[2],
          clamp(oy1 + otherH * 0.18)
        );
        paddedBox[2] = Math.min(paddedBox[2], maxBottom);
      }
      if (hOv && wp.raw_box[0] >= oy2 - 10 && paddedBox[0] < oy2) {
        const minTop = Math.min(
          protectedOwnBox[0],
          clamp(oy2 - otherH * 0.18)
        );
        paddedBox[0] = Math.max(paddedBox[0], minTop);
      }
      if (vOv && wp.raw_box[3] <= ox1 + 10 && paddedBox[3] > ox1) {
        const maxRight = Math.max(
          protectedOwnBox[3],
          clamp(ox1 + otherW * 0.18)
        );
        paddedBox[3] = Math.min(paddedBox[3], maxRight);
      }
      if (vOv && wp.raw_box[1] >= ox2 - 10 && paddedBox[1] < ox2) {
        const minLeft = Math.min(
          protectedOwnBox[1],
          clamp(ox2 - otherW * 0.18)
        );
        paddedBox[1] = Math.max(paddedBox[1], minLeft);
      }
    }

    if (paddedBox[2] - paddedBox[0] < 20) {
      paddedBox[2] = clamp(paddedBox[0] + 40);
    }
    if (paddedBox[3] - paddedBox[1] < 20) {
      paddedBox[3] = clamp(paddedBox[1] + 40);
    }

    return {
      id: wp.id,
      index: idx,
      raw_box: wp.raw_box,
      safe_box: paddedBox,
      text_boxes: enclosedTextBoxes,
      is_orphan_caption: wp.is_orphan_caption,
      is_splash: false,
    };
  });
}
