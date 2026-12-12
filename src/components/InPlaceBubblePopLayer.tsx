import React, {useEffect, useMemo, useState} from 'react';
import type {TextBox} from '../types/comic';

interface InPlaceBubblePopLayerProps {
  pageDataUrl: string;
  pageNaturalW: number;
  pageNaturalH: number;
  stageW: number;
  stageH: number;
  /** Normalized 0..1000 X center of the active panel camera */
  cameraCenterX: number;
  /** Normalized 0..1000 Y center of the active panel camera */
  cameraCenterY: number;
  /** Active panel finalScale */
  finalScale: number;
  /** Base portrait-fit page scale */
  basePageScale: number;
  /** User slider multiplier (1.15 .. 1.65, default 1.38) */
  inPlaceBubbleScale: number;
  /** Detected speech bubbles & captions inside the active panel */
  textBoxes: TextBox[];
  /** Temporarily true while the user presses and holds on the panel to inspect raw art */
  hiddenByHold: boolean;
  /** Optional delay (ms) before fading bubbles in so they appear cleanly right after camera glide */
  popDelayMs?: number;
}

interface PositionedPoppedBubble {
  id: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  cXmin: number;
  cYmin: number;
  normW: number;
  normH: number;
}

const EDGE_MARGIN_PX = 10;
const MIN_BUBBLE_GAP_PX = 4;
/** 1.2% of page dimension in 0..1000 normalized units */
const BUBBLE_PAD_NORM = 12;

/**
 * Pure zero-CPU CSS In-Place Bubble Magnification:
 * Renders each enlarged bubble using a clipped `overflow: hidden` wrapper containing
 * a positioned `<img>` sharing the already-decoded GPU page texture — ZERO <canvas>,
 * ZERO toBlob/toDataURL, ZERO main-thread freeze on panel tap!
 */
export const InPlaceBubblePopLayer: React.FC<InPlaceBubblePopLayerProps> = ({
  pageDataUrl,
  pageNaturalW,
  pageNaturalH,
  stageW,
  stageH,
  cameraCenterX,
  cameraCenterY,
  finalScale,
  basePageScale,
  inPlaceBubbleScale,
  textBoxes,
  hiddenByHold,
  popDelayMs = 0,
}) => {
  const [poppedIn, setPoppedIn] = useState(false);

  const panelTransitionKey = useMemo(() => {
    const ids = textBoxes.map((tb) => tb.id).join(',');
    return `${pageDataUrl.length}_${pageDataUrl.slice(-20)}_${ids}_${Math.round(
      cameraCenterX
    )}_${Math.round(cameraCenterY)}`;
  }, [pageDataUrl, textBoxes, cameraCenterX, cameraCenterY]);

  // Fade popped bubbles in smoothly right after the camera glide lands (230ms in CinemaZoom)
  useEffect(() => {
    if (!textBoxes || textBoxes.length === 0) {
      setPoppedIn(false);
      return;
    }

    setPoppedIn(false);
    let rafId: number | null = null;
    const timer = window.setTimeout(() => {
      rafId = window.requestAnimationFrame(() => {
        setPoppedIn(true);
      });
    }, Math.max(0, popDelayMs));

    return () => {
      window.clearTimeout(timer);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [panelTransitionKey, popDelayMs, textBoxes]);

  // Compute in-place popped positions, clamp inside 10px stage edges, and resolve overlaps
  const positionedBubbles: PositionedPoppedBubble[] = useMemo(() => {
    if (!textBoxes || textBoxes.length === 0 || stageW < 100 || stageH < 100) {
      return [];
    }

    const safeNatW = Math.max(100, pageNaturalW);
    const safeNatH = Math.max(100, pageNaturalH);
    const clampedSlider = Math.max(1.15, Math.min(1.65, inPlaceBubbleScale));

    // Scale up in place so effective lettering size reaches ~1.38x–1.40x basePageScale
    // while responding 1:1 when the user drags the 1.15x..1.65x slider:
    const targetEffectiveScale = basePageScale * clampedSlider;
    const neededRatio = targetEffectiveScale / Math.max(0.05, finalScale);
    const inPlaceFactor = Math.min(
      1.78,
      Math.max(clampedSlider, neededRatio)
    );

    const clampToStage = (cx: number, cy: number, w: number, h: number) => {
      const minX = EDGE_MARGIN_PX + w / 2;
      const maxX = Math.max(minX, stageW - EDGE_MARGIN_PX - w / 2);
      const minY = EDGE_MARGIN_PX + h / 2;
      const maxY = Math.max(minY, stageH - EDGE_MARGIN_PX - h / 2);
      return {
        cx: Math.max(minX, Math.min(maxX, cx)),
        cy: Math.max(minY, Math.min(maxY, cy)),
      };
    };

    const items: PositionedPoppedBubble[] = textBoxes.map((tb) => {
      const [ymin, xmin, ymax, xmax] = tb.box_2d;
      const cYmin = Math.max(0, ymin - BUBBLE_PAD_NORM);
      const cXmin = Math.max(0, xmin - BUBBLE_PAD_NORM);
      const cYmax = Math.min(1000, ymax + BUBBLE_PAD_NORM);
      const cXmax = Math.min(1000, xmax + BUBBLE_PAD_NORM);

      const normW = Math.max(12, cXmax - cXmin) / 1000;
      const normH = Math.max(12, cYmax - cYmin) / 1000;
      const natBubbleW = normW * safeNatW;
      const natBubbleH = normH * safeNatH;

      const origScreenW = natBubbleW * finalScale;
      const origScreenH = natBubbleH * finalScale;

      let popW = origScreenW * inPlaceFactor;
      let popH = origScreenH * inPlaceFactor;

      const maxAllowedW = Math.max(80, stageW - EDGE_MARGIN_PX * 2);
      const maxAllowedH = Math.max(60, stageH - EDGE_MARGIN_PX * 2);
      if (popW > maxAllowedW) {
        const fit = maxAllowedW / popW;
        popW *= fit;
        popH *= fit;
      }
      if (popH > maxAllowedH) {
        const fit = maxAllowedH / popH;
        popW *= fit;
        popH *= fit;
      }

      const origCenterNormX = (xmin + xmax) / 2;
      const origCenterNormY = (ymin + ymax) / 2;

      // Exact screen coordinates of the bubble's original box_2d center on the stage
      const rawStageCx =
        stageW / 2 +
        ((origCenterNormX - cameraCenterX) / 1000) * safeNatW * finalScale;
      const rawStageCy =
        stageH / 2 +
        ((origCenterNormY - cameraCenterY) / 1000) * safeNatH * finalScale;

      const clamped = clampToStage(rawStageCx, rawStageCy, popW, popH);

      return {
        id: tb.id,
        cx: clamped.cx,
        cy: clamped.cy,
        w: popW,
        h: popH,
        cXmin,
        cYmin,
        normW,
        normH,
      };
    });

    // Multi-pass gentle overlap separation so two enlarged bubbles never hide each other's text
    for (let pass = 0; pass < 8; pass++) {
      let anyOverlap = false;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i];
          const b = items[j];
          const dx = b.cx - a.cx;
          const dy = b.cy - a.cy;
          const overlapX = (a.w + b.w) / 2 + MIN_BUBBLE_GAP_PX - Math.abs(dx);
          const overlapY = (a.h + b.h) / 2 + MIN_BUBBLE_GAP_PX - Math.abs(dy);

          if (overlapX > 0 && overlapY > 0) {
            anyOverlap = true;
            if (overlapX < overlapY) {
              const dir = dx === 0 ? (i < j ? 1 : -1) : Math.sign(dx);
              const shift = overlapX / 2 + 0.5;
              a.cx -= dir * shift;
              b.cx += dir * shift;
            } else {
              const dir = dy === 0 ? (i < j ? 1 : -1) : Math.sign(dy);
              const shift = overlapY / 2 + 0.5;
              a.cy -= dir * shift;
              b.cy += dir * shift;
            }

            const ca = clampToStage(a.cx, a.cy, a.w, a.h);
            a.cx = ca.cx;
            a.cy = ca.cy;
            const cb = clampToStage(b.cx, b.cy, b.w, b.h);
            b.cx = cb.cx;
            b.cy = cb.cy;
          }
        }
      }
      if (!anyOverlap) break;
    }

    return items;
  }, [
    textBoxes,
    stageW,
    stageH,
    pageNaturalW,
    pageNaturalH,
    cameraCenterX,
    cameraCenterY,
    finalScale,
    basePageScale,
    inPlaceBubbleScale,
  ]);

  if (positionedBubbles.length === 0) return null;

  return (
    <div
      className={`absolute inset-0 z-20 pointer-events-none overflow-hidden transition-opacity duration-150 ${
        hiddenByHold ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {positionedBubbles.map((b) => {
        const imgW = b.w / b.normW;
        const imgH = b.h / b.normH;
        const offsetX = (b.cXmin / 1000) * imgW;
        const offsetY = (b.cYmin / 1000) * imgH;

        return (
          <div
            key={b.id}
            style={{
              left: `${(b.cx - b.w / 2).toFixed(1)}px`,
              top: `${(b.cy - b.h / 2).toFixed(1)}px`,
              width: `${b.w.toFixed(1)}px`,
              height: `${b.h.toFixed(1)}px`,
              borderRadius: '12px',
              boxShadow: '0 6px 20px rgba(0, 0, 0, 0.45)',
              border: '1px solid rgba(0, 0, 0, 0.25)',
              transform: poppedIn
                ? 'translate3d(0, 0, 0) scale(1)'
                : 'translate3d(0, 0, 0) scale(0.88)',
              opacity: poppedIn ? 1 : 0,
              transition:
                'transform 180ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 160ms ease-out',
              willChange: 'transform, opacity',
              contain: 'layout style paint',
            }}
            className="absolute overflow-hidden bg-white select-none pointer-events-none"
          >
            <img
              src={pageDataUrl}
              alt="Увеличенное облачко"
              decoding="async"
              referrerPolicy="no-referrer"
              style={{
                width: `${imgW.toFixed(1)}px`,
                height: `${imgH.toFixed(1)}px`,
                maxWidth: 'none',
                maxHeight: 'none',
                transform: `translate3d(${(-offsetX).toFixed(1)}px, ${(-offsetY).toFixed(1)}px, 0px)`,
              }}
              className="block select-none pointer-events-none"
            />
          </div>
        );
      })}
    </div>
  );
};
