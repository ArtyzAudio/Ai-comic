import React, {useEffect, useMemo, useState} from 'react';
import type {TextBox} from '../types/comic';
import {cropPanelFromHighResPage} from '../services/panelCropper';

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
}

interface CroppedBubbleAsset {
  id: string;
  url: string;
  paddedBox: [number, number, number, number];
  origCenterNormX: number;
  origCenterNormY: number;
  natW: number;
  natH: number;
}

interface PositionedPoppedBubble {
  id: string;
  url: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

const EDGE_MARGIN_PX = 10;
const MIN_BUBBLE_GAP_PX = 4;
/** 1.2% of page dimension in 0..1000 normalized units */
const BUBBLE_PAD_NORM = 12;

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
}) => {
  const [assets, setAssets] = useState<CroppedBubbleAsset[]>([]);
  const [poppedIn, setPoppedIn] = useState(false);

  // Crop each bubble from high-res page image with 1.2% safety padding around box_2d
  useEffect(() => {
    let cancelled = false;
    setPoppedIn(false);

    if (!textBoxes || textBoxes.length === 0) {
      setAssets([]);
      return;
    }

    const safeNatW = Math.max(100, pageNaturalW);
    const safeNatH = Math.max(100, pageNaturalH);

    Promise.all(
      textBoxes.map(async (tb) => {
        const [ymin, xmin, ymax, xmax] = tb.box_2d;
        const cYmin = Math.max(0, ymin - BUBBLE_PAD_NORM);
        const cXmin = Math.max(0, xmin - BUBBLE_PAD_NORM);
        const cYmax = Math.min(1000, ymax + BUBBLE_PAD_NORM);
        const cXmax = Math.min(1000, xmax + BUBBLE_PAD_NORM);
        const paddedBox: [number, number, number, number] = [
          cYmin,
          cXmin,
          cYmax,
          cXmax,
        ];

        const cropped = await cropPanelFromHighResPage(pageDataUrl, paddedBox);
        const normW = Math.max(12, cXmax - cXmin) / 1000;
        const normH = Math.max(12, cYmax - cYmin) / 1000;

        return {
          id: tb.id,
          url: cropped.url,
          paddedBox,
          origCenterNormX: (xmin + xmax) / 2,
          origCenterNormY: (ymin + ymax) / 2,
          natW: normW * safeNatW,
          natH: normH * safeNatH,
        };
      })
    )
      .then((list) => {
        if (!cancelled) {
          setAssets(list);
          requestAnimationFrame(() => {
            if (!cancelled) setPoppedIn(true);
          });
        }
      })
      .catch(() => {
        if (!cancelled) setAssets([]);
      });

    return () => {
      cancelled = true;
    };
  }, [pageDataUrl, pageNaturalW, pageNaturalH, textBoxes]);

  // Compute in-place popped positions, clamp inside 10px stage edges, and resolve overlaps
  const positionedBubbles: PositionedPoppedBubble[] = useMemo(() => {
    if (assets.length === 0 || stageW < 100 || stageH < 100) return [];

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

    const items: PositionedPoppedBubble[] = assets.map((asset) => {
      const origScreenW = asset.natW * finalScale;
      const origScreenH = asset.natH * finalScale;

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

      // Exact screen coordinates of the bubble's original box_2d center on the stage
      const rawStageCx =
        stageW / 2 +
        ((asset.origCenterNormX - cameraCenterX) / 1000) *
          safeNatW *
          finalScale;
      const rawStageCy =
        stageH / 2 +
        ((asset.origCenterNormY - cameraCenterY) / 1000) *
          safeNatH *
          finalScale;

      const clamped = clampToStage(rawStageCx, rawStageCy, popW, popH);

      return {
        id: asset.id,
        url: asset.url,
        cx: clamped.cx,
        cy: clamped.cy,
        w: popW,
        h: popH,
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
            // Push apart along the axis requiring the minimal pixel displacement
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
    assets,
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
      {positionedBubbles.map((b) => (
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
            transform: poppedIn ? 'scale(1)' : 'scale(0.84)',
            opacity: poppedIn ? 1 : 0,
            transition:
              'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out, left 180ms ease-out, top 180ms ease-out, width 150ms ease-out, height 150ms ease-out',
          }}
          className="absolute overflow-hidden bg-white select-none pointer-events-none"
        >
          <img
            src={b.url}
            alt="Увеличенное облачко"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full block object-contain select-none pointer-events-none"
          />
        </div>
      ))}
    </div>
  );
};
