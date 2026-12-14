import type {
  Box2D,
  ComicPanel,
  PaddingMode,
  PageAnalysis,
  ReadingDirection,
  ResolvedPanel,
  TextBox,
} from '../types/comic';

function clamp(v: number, min = 0, max = 1000): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function boxArea(b: Box2D): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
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
 * Deterministic Recursive XY-Cut Reading Order for a single page or one half of a 2-page spread:
 * 1. Try a clean horizontal Y-cut (vertical overlap < 18% of shorter panel height) -> Top then Bottom.
 * 2. Else try a clean vertical X-cut (horizontal overlap < 18% of narrower panel width) -> Left then Right (or Right then Left for RTL).
 * 3. Fallback for overlapping/inset layouts: cluster into visual rows (verticalOverlap >= 35%), sort rows top-to-bottom, and panels inside each row by direction.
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
 * Orders panels on a 2-page double spread (`pageNaturalWidth > pageNaturalHeight * 1.05`):
 * - Identifies full-spread banners (`xmin < 400 && xmax > 600`).
 * - Splits the spread into vertical bands separated by any full-spread banners.
 * - Inside each band, reads ALL Left Page panels (`centerX < 500`) completely via Recursive XY-Cut
 *   BEFORE reading ANY Right Page panel (`centerX >= 500`) (reversed for Manga RTL).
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

  // Partition half-page panels into vertical bands around full-spread banners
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
 * 1. Handles splash pages without slicing.
 * 2. Explicitly linked `text_ids` are attached first; any remaining unlinked `text_box` is assigned
 *    ONLY to the SINGLE panel with the LARGEST overlap area (if overlap >= 15% of the text_box area).
 * 3. Orphan Caption Recovery for floating gutter captions.
 * 4. Runs deterministic Double-Page Spread spine partitioning + Recursive XY-Cut reading order
 *    on BOTH newly analyzed AND already-cached pages!
 * 5. Smart Safety Padding (live recalculable without re-calling Gemini).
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
    attachedTextIds: Set<string>;
    is_orphan_caption?: boolean;
  }

  const workingPanels: WorkingPanel[] = analysis.panels.map((p: ComicPanel) => ({
    id: p.id,
    raw_box: [...p.box_2d] as Box2D,
    safe_box: [...p.box_2d] as Box2D,
    attachedTextIds: new Set<string>([
      ...(p.text_ids || []),
      ...(legacyPanelLinks.get(p.id) || []),
    ]),
  }));

  const assignedTextIds = new Set<string>();

  // Step 1a: Union explicitly linked text_ids first
  for (const wp of workingPanels) {
    for (const tid of wp.attachedTextIds) {
      const tb = textById.get(tid);
      if (tb) {
        wp.safe_box = unionBox(wp.safe_box, tb.box_2d);
        assignedTextIds.add(tb.id);
      }
    }
  }

  // Step 1b: For any text_box not explicitly linked, assign it ONLY to the SINGLE panel
  // with the LARGEST overlap area (as long as overlap >= 15% of the text_box area).
  // Protruding edge bubbles stay attached to their panel, while inset panels never steal neighbors' bubbles!
  for (const tb of allTextBoxes) {
    if (assignedTextIds.has(tb.id)) continue;
    const tbArea = Math.max(1, boxArea(tb.box_2d));
    let bestPanel: WorkingPanel | null = null;
    let bestOverlapArea = 0;

    for (const wp of workingPanels) {
      const ovArea = intersectionArea(wp.raw_box, tb.box_2d);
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
      (wp) => wp !== bestPanel && intersectionArea(wp.raw_box, tb.box_2d) > 0
    );

    if (
      bestPanel &&
      (bestOverlapArea / tbArea >= 0.15 ||
        (!hasAnyOtherOverlap && bestOverlapArea / tbArea >= 0.04))
    ) {
      bestPanel.attachedTextIds.add(tb.id);
      bestPanel.safe_box = unionBox(bestPanel.safe_box, tb.box_2d);
      assignedTextIds.add(tb.id);
    }
  }

  // Step 1c: Merge Phantom «Bubbles-Only» Panels (where >= 65% of panel area is purely text_boxes
  // and it overlaps or sits adjacent <= 25 units to a larger real panel) into that real panel.
  if (workingPanels.length > 1) {
    const isPhantom = new Array<boolean>(workingPanels.length).fill(false);
    for (let i = 0; i < workingPanels.length; i++) {
      const wp = workingPanels[i];
      const wpArea = Math.max(1, boxArea(wp.raw_box));
      let coveredArea = 0;
      for (const tb of allTextBoxes) {
        coveredArea += intersectionArea(wp.raw_box, tb.box_2d);
      }
      if (coveredArea / wpArea >= 0.65) {
        isPhantom[i] = true;
      }
    }

    const survivingPanels: WorkingPanel[] = [];
    for (let i = 0; i < workingPanels.length; i++) {
      const wp = workingPanels[i];
      if (!isPhantom[i]) {
        survivingPanels.push(wp);
        continue;
      }

      // Find nearest/overlapping larger real panel within 25 units
      const wpArea = boxArea(wp.raw_box);
      let mergeTarget: WorkingPanel | null = null;
      let bestDist = Infinity;
      for (let j = 0; j < workingPanels.length; j++) {
        if (i === j || isPhantom[j]) continue;
        const cand = workingPanels[j];
        if (boxArea(cand.raw_box) <= wpArea) continue;
        const dist = edgeDistance(cand.safe_box, wp.safe_box);
        if (dist <= 25 && dist < bestDist) {
          bestDist = dist;
          mergeTarget = cand;
        }
      }

      if (mergeTarget) {
        mergeTarget.safe_box = unionBox(mergeTarget.safe_box, wp.safe_box);
        for (const tid of wp.attachedTextIds) {
          mergeTarget.attachedTextIds.add(tid);
        }
      } else {
        survivingPanels.push(wp);
      }
    }

    if (survivingPanels.length > 0 && survivingPanels.length < workingPanels.length) {
      workingPanels.splice(0, workingPanels.length, ...survivingPanels);
    }
  }

  // Step 2: Orphan Caption Recovery (handles narration boxes floating in black/white gutter margins!)
  const orphanBoxes = allTextBoxes.filter((tb) => !assignedTextIds.has(tb.id));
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
    if (bestPanel) {
      const origH = Math.max(1, bestPanel.safe_box[2] - bestPanel.safe_box[0]);
      const candidateBox = unionBox(bestPanel.safe_box, orphan.box_2d);
      const newH = candidateBox[2] - candidateBox[0];
      const addedHeightRatio = (newH - origH) / origH;

      let collidesWithOtherPanel = false;
      for (const other of workingPanels) {
        if (other === bestPanel) continue;
        const otherArea = Math.max(1, boxArea(other.raw_box));
        const collisionRatio =
          intersectionArea(candidateBox, other.raw_box) / otherArea;
        if (collisionRatio > 0.15) {
          collidesWithOtherPanel = true;
          break;
        }
      }

      if (addedHeightRatio <= 0.38 && !collidesWithOtherPanel) {
        bestPanel.safe_box = candidateBox;
        bestPanel.attachedTextIds.add(orphan.id);
        assignedTextIds.add(orphan.id);
        mergedIntoNearest = true;
      }
    }

    if (!mergedIntoNearest) {
      standaloneOrphanPanels.push({
        id: `orphan_${orphan.id}`,
        raw_box: [...orphan.box_2d] as Box2D,
        safe_box: [...orphan.box_2d] as Box2D,
        attachedTextIds: new Set([orphan.id]),
        is_orphan_caption: true,
      });
      assignedTextIds.add(orphan.id);
    }
  }

  // Step 3: Story-Aware Reading Order — TRUST Gemini's `reading_order` when present!
  // Only fall back to rigid Spread + XY-Cut sorting if `reading_order` is missing/empty
  // OR if the user manually flipped readingDirection away from `analysis.analyzedDirection`.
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
    for (const id of analysis.reading_order) {
      const found = byId.get(id);
      if (found && !usedIds.has(id)) {
        aiOrdered.push(found);
        usedIds.add(id);
      }
    }

    // Append any omitted panels sorted geometrically as fallback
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

  // Step 4: Smart Safety Padding + Deterministic «Never Slice Through a Speech Bubble» Edge Guard
  const artPad = paddingMode === 'extra' ? 16 : 8;
  const textPad = paddingMode === 'extra' ? 38 : 22;
  const textEdgeProximity = 24;
  const straddleMargin = 16; // +1.6% margin around owned/border-straddling bubbles

  return orderedPanels.map((wp, idx): ResolvedPanel => {
    const enclosedTextBoxes: TextBox[] = [];
    for (const tid of wp.attachedTextIds) {
      const tb = textById.get(tid);
      if (tb) enclosedTextBoxes.push(tb);
    }

    const coreBox: Box2D = [...wp.safe_box] as Box2D;
    const [ymin, xmin, ymax, xmax] = coreBox;

    let nearTop = wp.is_orphan_caption ?? false;
    let nearLeft = wp.is_orphan_caption ?? false;
    let nearBottom = wp.is_orphan_caption ?? false;
    let nearRight = wp.is_orphan_caption ?? false;

    for (const tb of enclosedTextBoxes) {
      if (tb.box_2d[0] - ymin <= textEdgeProximity) nearTop = true;
      if (tb.box_2d[1] - xmin <= textEdgeProximity) nearLeft = true;
      if (ymax - tb.box_2d[2] <= textEdgeProximity) nearBottom = true;
      if (xmax - tb.box_2d[3] <= textEdgeProximity) nearRight = true;
    }

    const paddedBox: Box2D = [
      clamp(ymin - (nearTop ? textPad : artPad)),
      clamp(xmin - (nearLeft ? textPad : artPad)),
      clamp(ymax + (nearBottom ? textPad : artPad)),
      clamp(xmax + (nearRight ? textPad : artPad)),
    ];

    // «Never Slice Through a Speech Bubble» Edge Guard:
    const coreW = Math.max(20, coreBox[3] - coreBox[1]);
    const coreH = Math.max(20, coreBox[2] - coreBox[0]);

    for (const tb of allTextBoxes) {
      const tbBox = tb.box_2d;
      const tbArea = Math.max(1, boxArea(tbBox));
      const coreOverlapRatio = intersectionArea(coreBox, tbBox) / tbArea;
      const paddedOverlapArea = intersectionArea(paddedBox, tbBox);
      const isOwnedByThisPanel = wp.attachedTextIds.has(tb.id);

      if (isOwnedByThisPanel) {
        // Owned bubble (linked in text_ids or protruding into empty gutter):
        // ALWAYS enclose 100% + 1.6% margin and NEVER trim it back down!
        paddedBox[0] = Math.min(paddedBox[0], clamp(tbBox[0] - straddleMargin));
        paddedBox[1] = Math.min(paddedBox[1], clamp(tbBox[1] - straddleMargin));
        paddedBox[2] = Math.max(paddedBox[2], clamp(tbBox[2] + straddleMargin));
        paddedBox[3] = Math.max(paddedBox[3], clamp(tbBox[3] + straddleMargin));
      } else if (coreOverlapRatio >= 0.2 && coreOverlapRatio < 0.95) {
        // Prevent duplicate speech bubbles across adjacent panels:
        // If ANOTHER panel already owns >= 75% of this bubble inside its core box
        // (and this panel isn't the primary higher-overlap owner), do NOT expand to steal it!
        const ownedByAnotherPanel = orderedPanels.some((other) => {
          if (other === wp) return false;
          const otherRatio = intersectionArea(other.safe_box, tbBox) / tbArea;
          if (otherRatio < 0.75) return false;
          const isCurrentPrimary =
            wp.attachedTextIds.has(tb.id) && coreOverlapRatio > otherRatio;
          return !isCurrentPrimary;
        });

        if (ownedByAnotherPanel) {
          // Clamp safety margin on the touching edge so we never nibble into the neighbor's bubble
          const gutterGap = 2;
          if (tbBox[1] >= coreBox[3] - 4 && paddedBox[3] > tbBox[1]) {
            paddedBox[3] = Math.max(coreBox[3], clamp(tbBox[1] - gutterGap));
          }
          if (tbBox[3] <= coreBox[1] + 4 && paddedBox[1] < tbBox[3]) {
            paddedBox[1] = Math.min(coreBox[1], clamp(tbBox[3] + gutterGap));
          }
          if (tbBox[0] >= coreBox[2] - 4 && paddedBox[2] > tbBox[0]) {
            paddedBox[2] = Math.max(coreBox[2], clamp(tbBox[0] - gutterGap));
          }
          if (tbBox[2] <= coreBox[0] + 4 && paddedBox[0] < tbBox[2]) {
            paddedBox[0] = Math.min(coreBox[0], clamp(tbBox[2] + gutterGap));
          }
        } else {
          // Case A: True Border-Straddling Bubble -> expand touching edge(s) to enclose 100% + 1.2% margin
          // (capped at +38% dimension growth so we never swallow a whole neighbor panel)
          const candTop = Math.min(paddedBox[0], clamp(tbBox[0] - straddleMargin));
          const candLeft = Math.min(paddedBox[1], clamp(tbBox[1] - straddleMargin));
          const candBottom = Math.max(paddedBox[2], clamp(tbBox[2] + straddleMargin));
          const candRight = Math.max(paddedBox[3], clamp(tbBox[3] + straddleMargin));

          const newW = candRight - candLeft;
          const newH = candBottom - candTop;
          if ((newW - coreW) / coreW <= 0.38 && (newH - coreH) / coreH <= 0.38) {
            paddedBox[0] = candTop;
            paddedBox[1] = candLeft;
            paddedBox[2] = candBottom;
            paddedBox[3] = candRight;
          }
        }
      } else if (coreOverlapRatio < 0.12 && paddedOverlapArea > 0) {
        // Case B: Padding Nibble -> pull back ONLY the safety margin that poked into a neighbor's bubble!
        const gutterGap = 2;
        // Right margin nibbled into a bubble to the right of coreBox
        if (tbBox[1] >= coreBox[3] - 4 && paddedBox[3] > tbBox[1]) {
          paddedBox[3] = Math.max(coreBox[3], clamp(tbBox[1] - gutterGap));
        }
        // Left margin nibbled into a bubble to the left of coreBox
        if (tbBox[3] <= coreBox[1] + 4 && paddedBox[1] < tbBox[3]) {
          paddedBox[1] = Math.min(coreBox[1], clamp(tbBox[3] + gutterGap));
        }
        // Bottom margin nibbled into a bubble below coreBox
        if (tbBox[0] >= coreBox[2] - 4 && paddedBox[2] > tbBox[0]) {
          paddedBox[2] = Math.max(coreBox[2], clamp(tbBox[0] - gutterGap));
        }
        // Top margin nibbled into a bubble above coreBox
        if (tbBox[2] <= coreBox[0] + 4 && paddedBox[0] < tbBox[2]) {
          paddedBox[0] = Math.min(coreBox[0], clamp(tbBox[2] + gutterGap));
        }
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
