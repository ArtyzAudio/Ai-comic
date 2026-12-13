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
  // Backward compatibility with legacy IndexedDB cached analyses that used `bubbles`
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

/**
 * Deterministic Client-Side Text-Safe Post-Processor:
 * 1. Handles splash pages without slicing.
 * 2. Computes each panel's `safe_box` = union(panel.box_2d + linked text_ids + any text_box overlapping >= 12% of its area).
 * 3. Orphan Caption Recovery: Any remaining unlinked floating gutter caption either merges into the nearest panel
 *    (if vertical expansion adds <= 38% height and doesn't collide with another panel's art) OR becomes a standalone
 *    cropped block inserted in exact reading order.
 * 4. Smart Safety Padding: Expands art edges by 1.4% (14u) and text-adjacent edges by 2.8% (28u) in normal mode,
 *    or 2.4% / 4.6% in 'extra' mode — recalculating live without re-calling Gemini!
 */
export function resolveTextSafePanels(
  analysis: PageAnalysis | undefined,
  paddingMode: PaddingMode = 'normal',
  readingDirection: ReadingDirection = 'ltr'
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

  const hasMultiplePanels = Boolean(analysis.panels && analysis.panels.length >= 2);
  // Splash page ONLY when is_splash is true AND there are fewer than 2 panels
  if ((analysis.is_splash && !hasMultiplePanels) || !analysis.panels || analysis.panels.length === 0) {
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

  // Also check legacy bubble panel_id associations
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

  // Step 1: Union each panel with explicitly linked text_ids AND any text_box overlapping >= 35% of its own area
  // (35% threshold prevents small inset panels like "SNAP" from swallowing neighboring panels' speech bubbles)
  for (const wp of workingPanels) {
    for (const tb of allTextBoxes) {
      const tbArea = Math.max(1, boxArea(tb.box_2d));
      const overlapRatio = intersectionArea(wp.raw_box, tb.box_2d) / tbArea;
      const isLinked = wp.attachedTextIds.has(tb.id);

      if (isLinked || overlapRatio >= 0.35) {
        wp.attachedTextIds.add(tb.id);
        wp.safe_box = unionBox(wp.safe_box, tb.box_2d);
        assignedTextIds.add(tb.id);
      }
    }
  }

  // Step 2: Orphan Caption Recovery (handles narration boxes floating in black/white gutter margins!)
  const orphanBoxes = allTextBoxes.filter((tb) => !assignedTextIds.has(tb.id));
  const standaloneOrphanPanels: WorkingPanel[] = [];

  for (const orphan of orphanBoxes) {
    // Find nearest existing panel by edge distance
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

      // Verify merging does not collide significantly with another panel's drawn art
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
      // Insert a standalone cropped block for this orphan caption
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

  // Merge standalone orphan blocks into exact reading order with existing panels
  const combinedPanels: WorkingPanel[] = [...workingPanels];
  for (const orphanPanel of standaloneOrphanPanels) {
    const oCy = (orphanPanel.safe_box[0] + orphanPanel.safe_box[2]) / 2;
    const oCx = (orphanPanel.safe_box[1] + orphanPanel.safe_box[3]) / 2;

    let insertAt = combinedPanels.length;
    for (let i = 0; i < combinedPanels.length; i++) {
      const p = combinedPanels[i];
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
    combinedPanels.splice(insertAt, 0, orphanPanel);
  }

  // Step 3: Tighter Smart Safety Padding (0.8% on non-text edges, 2.2% ONLY on edges touching a text_box; extra mode: 1.6% / 3.8%)
  const artPad = paddingMode === 'extra' ? 16 : 8;
  const textPad = paddingMode === 'extra' ? 38 : 22;
  const textEdgeProximity = 24;

  return combinedPanels.map((wp, idx): ResolvedPanel => {
    const enclosedTextBoxes: TextBox[] = [];
    for (const tid of wp.attachedTextIds) {
      const tb = textById.get(tid);
      if (tb) enclosedTextBoxes.push(tb);
    }

    let [ymin, xmin, ymax, xmax] = wp.safe_box;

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

    // Ensure valid non-zero dimensions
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
