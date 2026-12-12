import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {
  ComicBubble,
  ComicPage,
  PaddingMode,
  ReadingDirection,
  ResolvedPanel,
} from '../types/comic';
import {resolveTextSafePanels} from '../services/panelGeometry';
import {
  cropPanelFromHighResPage,
  type CroppedPanelResult,
} from '../services/panelCropper';
import {
  computeWholePanelCamera,
  type PanelSizeSettings,
} from '../services/cameraEngine';
import {BubbleOverlay} from './BubbleOverlay';
import {InPlaceBubblePopLayer} from './InPlaceBubblePopLayer';
import {ZoomIn, ZoomOut} from 'lucide-react';

interface TabletProViewProps {
  page: ComicPage;
  activePanelIndex: number;
  panelSizeSettings: PanelSizeSettings;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  betaTranslationEnabled: boolean;
  fontScaleMultiplier: number;
  onSelectPanelIndex: (index: number) => void;
  onNextPanel: () => void;
  onPrevPanel: () => void;
  onToggleHud: () => void;
}

const MANUAL_ZOOM_FACTOR = 1.8;

export const TabletProView: React.FC<TabletProViewProps> = ({
  page,
  activePanelIndex,
  panelSizeSettings,
  paddingMode,
  readingDirection,
  betaTranslationEnabled,
  fontScaleMultiplier,
  onSelectPanelIndex,
  onNextPanel,
  onPrevPanel,
  onToggleHud,
}) => {
  const rightStageRef = useRef<HTMLDivElement>(null);
  const [pageNaturalSize, setPageNaturalSize] = useState<{w: number; h: number}>(
    () => ({
      w: page.width || 1200,
      h: page.height || 1800,
    })
  );
  const [stageMetrics, setStageMetrics] = useState<{
    w: number;
    h: number;
    vpW: number;
    vpH: number;
  }>(() => {
    const iw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const ih = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      w: iw >= 768 ? Math.round(iw * 0.58) : iw,
      h: ih,
      vpW: iw,
      vpH: ih,
    };
  });
  const [cropped, setCropped] = useState<CroppedPanelResult | null>(null);
  const [isZoomedIn, setIsZoomedIn] = useState(false);
  const [isDraggingZoom, setIsDraggingZoom] = useState(false);
  const [panOffset, setPanOffset] = useState<{x: number; y: number}>({
    x: 0,
    y: 0,
  });
  const [isHoldingHideBubbles, setIsHoldingHideBubbles] = useState(false);

  const touchStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    pinchDist: number | null;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const lastTapRef = useRef<{time: number; x: number; y: number} | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => {
    setPageNaturalSize({
      w: page.width || 1200,
      h: page.height || 1800,
    });
  }, [page.index, page.width, page.height]);

  useEffect(() => {
    const updateStageSize = () => {
      const iw = window.innerWidth;
      const ih = window.innerHeight;
      const el = rightStageRef.current;
      const sw = el?.clientWidth || (iw >= 768 ? Math.round(iw * 0.58) : iw);
      const sh = el?.clientHeight || ih;
      setStageMetrics({
        w: sw,
        h: sh,
        vpW: iw,
        vpH: ih,
      });
    };

    updateStageSize();
    window.addEventListener('resize', updateStageSize);
    window.addEventListener('orientationchange', updateStageSize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && rightStageRef.current) {
      ro = new ResizeObserver(updateStageSize);
      ro.observe(rightStageRef.current);
    }

    return () => {
      window.removeEventListener('resize', updateStageSize);
      window.removeEventListener('orientationchange', updateStageSize);
      ro?.disconnect();
    };
  }, []);

  const resolvedPanels: ResolvedPanel[] = useMemo(
    () => resolveTextSafePanels(page.analysis, paddingMode, readingDirection),
    [page.analysis, paddingMode, readingDirection]
  );

  const safeActiveIdx = Math.max(
    0,
    Math.min(activePanelIndex, Math.max(0, resolvedPanels.length - 1))
  );
  const activePanel = resolvedPanels[safeActiveIdx] || resolvedPanels[0];

  // Automatically reset manual 1.8x zoom and hold state smoothly when switching panels or pages
  useEffect(() => {
    setIsZoomedIn(false);
    setIsDraggingZoom(false);
    setPanOffset({x: 0, y: 0});
    setIsHoldingHideBubbles(false);
    clearHoldTimer();
  }, [page.index, safeActiveIdx]);

  // Pre-decoded, DPR-safe high-res canvas crop of the active whole panel
  useEffect(() => {
    if (!activePanel) return;
    let cancelled = false;
    cropPanelFromHighResPage(page.dataUrl, activePanel.safe_box)
      .then((res) => {
        if (!cancelled) {
          setCropped(res);
          const [ymin, xmin, ymax, xmax] = activePanel.safe_box;
          const normW = (xmax - xmin) / 1000;
          const normH = (ymax - ymin) / 1000;
          if (normW > 0.05 && normH > 0.05 && res.width > 40 && res.height > 40) {
            const estW = Math.round(res.width / normW);
            const estH = Math.round(res.height / normH);
            setPageNaturalSize((prev) =>
              Math.abs(prev.w - estW) > 12 || Math.abs(prev.h - estH) > 12
                ? {w: estW, h: estH}
                : prev
            );
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCropped({
            url: page.dataUrl,
            width: pageNaturalSize.w,
            height: pageNaturalSize.h,
            aspect: pageNaturalSize.w / Math.max(1, pageNaturalSize.h),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [page.dataUrl, page.index, activePanel]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      clearHoldTimer();
    };
  }, []);

  // Whole-panel fit with Smart Visual-Balance Sizing (1 click = 1 whole panel)
  const camera = useMemo(
    () =>
      computeWholePanelCamera({
        panel: activePanel,
        totalPanelsOnPage: resolvedPanels.length,
        stageW: stageMetrics.w,
        stageH: stageMetrics.h,
        viewportW: stageMetrics.vpW,
        viewportH: stageMetrics.vpH,
        pageNaturalW: pageNaturalSize.w,
        pageNaturalH: pageNaturalSize.h,
        maxPanelHeight: panelSizeSettings.maxPanelHeight,
        maxPanelWidth: panelSizeSettings.maxPanelWidth,
        maxZoomFactor: panelSizeSettings.maxZoomFactor,
      }),
    [
      activePanel,
      resolvedPanels.length,
      stageMetrics,
      pageNaturalSize,
      panelSizeSettings.maxPanelHeight,
      panelSizeSettings.maxPanelWidth,
      panelSizeSettings.maxZoomFactor,
    ]
  );

  const showInPlaceBubbles = Boolean(
    panelSizeSettings.inPlaceBubblePopEnabled &&
      !isZoomedIn &&
      camera.needsInPlaceBubblePop &&
      activePanel &&
      activePanel.text_boxes.length > 0
  );

  // Optional Beta Russian translation overlays mapped relative to activePanel.safe_box
  const translatedBubbles: ComicBubble[] = useMemo(() => {
    if (!betaTranslationEnabled || !activePanel) return [];
    return activePanel.text_boxes
      .filter((tb) => Boolean(tb.russian_text))
      .map((tb, i) => ({
        id: tb.id,
        panel_id: activePanel.id,
        order: i + 1,
        type:
          tb.kind === 'caption'
            ? 'narration'
            : tb.kind === 'title'
              ? 'title'
              : 'speech',
        box_2d: tb.box_2d,
        speaker: tb.speaker,
        original_text: tb.original_text || '',
        russian_text: tb.russian_text || '',
        style: tb.kind === 'caption' ? 'caption' : 'normal',
      }));
  }, [betaTranslationEnabled, activePanel]);

  const clampPan = (px: number, py: number) => {
    const maxPanX = Math.max(
      140,
      Math.round((camera.renderedPanelW * MANUAL_ZOOM_FACTOR) / 2.2)
    );
    const maxPanY = Math.max(
      140,
      Math.round((camera.renderedPanelH * MANUAL_ZOOM_FACTOR) / 2.2)
    );
    return {
      x: Math.max(-maxPanX, Math.min(maxPanX, px)),
      y: Math.max(-maxPanY, Math.min(maxPanY, py)),
    };
  };

  const zoomOntoPoint = (clientX: number, clientY: number) => {
    const rect = rightStageRef.current?.getBoundingClientRect();
    if (!rect) {
      setIsZoomedIn(true);
      setPanOffset({x: 0, y: 0});
      return;
    }
    const dxFromCenter = clientX - (rect.left + rect.width / 2);
    const dyFromCenter = clientY - (rect.top + rect.height / 2);
    const targetPan = clampPan(
      -dxFromCenter * (MANUAL_ZOOM_FACTOR - 1),
      -dyFromCenter * (MANUAL_ZOOM_FACTOR - 1)
    );
    setPanOffset(targetPan);
    setIsZoomedIn(true);
  };

  const startHoldToHideBubbles = () => {
    clearHoldTimer();
    if (!showInPlaceBubbles) return;
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      setIsHoldingHideBubbles(true);
      suppressNextClickRef.current = true;
    }, 210);
  };

  const endHoldToHideBubbles = () => {
    clearHoldTimer();
    if (isHoldingHideBubbles) {
      setIsHoldingHideBubbles(false);
    }
  };

  const handleRightStageTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      clearHoldTimer();
      setIsHoldingHideBubbles(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStartRef.current = {
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
        time: Date.now(),
        pinchDist: Math.hypot(dx, dy),
        startPanX: panOffset.x,
        startPanY: panOffset.y,
      };
      return;
    }
    if (e.touches.length === 1) {
      startHoldToHideBubbles();
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
        pinchDist: null,
        startPanX: panOffset.x,
        startPanY: panOffset.y,
      };
    }
  };

  const handleRightStageTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    if (e.touches.length === 2 && touchStartRef.current.pinchDist) {
      clearHoldTimer();
      setIsHoldingHideBubbles(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (dist > touchStartRef.current.pinchDist * 1.15 && !isZoomedIn) {
        zoomOntoPoint(touchStartRef.current.x, touchStartRef.current.y);
      } else if (dist < touchStartRef.current.pinchDist * 0.85 && isZoomedIn) {
        setIsZoomedIn(false);
        setPanOffset({x: 0, y: 0});
      }
      return;
    }

    if (e.touches.length === 1) {
      const dx = e.touches[0].clientX - touchStartRef.current.x;
      const dy = e.touches[0].clientY - touchStartRef.current.y;
      if (Math.hypot(dx, dy) > 8) {
        clearHoldTimer();
      }
      if (isZoomedIn && Math.hypot(dx, dy) > 5) {
        setIsDraggingZoom(true);
        setPanOffset(
          clampPan(
            touchStartRef.current.startPanX + dx,
            touchStartRef.current.startPanY + dy
          )
        );
      }
    }
  };

  const handleRightStageTouchEnd = (e: React.TouchEvent) => {
    const wasHolding = isHoldingHideBubbles;
    endHoldToHideBubbles();

    setIsDraggingZoom(false);
    if (!touchStartRef.current || e.changedTouches.length === 0) return;
    const start = touchStartRef.current;
    touchStartRef.current = null;

    if (start.pinchDist !== null || isZoomedIn || wasHolding) return;

    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const dt = Date.now() - start.time;

    if (dt < 450 && Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (dx < 0) {
        onNextPanel();
      } else {
        onPrevPanel();
      }
    }
  };

  const handleRightStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }

    const now = Date.now();
    const clickX = e.clientX;
    const clickY = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (clickX - rect.left) / rect.width;

    // Double-tap toggles smooth 1.8x zoom right onto the tapped area
    const prevTap = lastTapRef.current;
    if (
      prevTap &&
      now - prevTap.time < 260 &&
      Math.hypot(clickX - prevTap.x, clickY - prevTap.y) < 48
    ) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = null;
      if (isZoomedIn) {
        setIsZoomedIn(false);
        setPanOffset({x: 0, y: 0});
      } else {
        zoomOntoPoint(clickX, clickY);
      }
      return;
    }

    lastTapRef.current = {time: now, x: clickX, y: clickY};

    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if (isZoomedIn) {
        if (relX > 0.8) {
          onNextPanel();
        } else if (relX < 0.2) {
          onPrevPanel();
        }
        return;
      }

      if (relX >= 0.34 && relX <= 0.66) {
        onToggleHud();
      } else if (relX < 0.34) {
        onPrevPanel();
      } else {
        onNextPanel();
      }
    }, 215);
  };

  const [pYmin, pXmin, pYmax, pXmax] = activePanel
    ? activePanel.safe_box
    : ([0, 0, 1000, 1000] as [number, number, number, number]);
  const panelW = Math.max(20, pXmax - pXmin);
  const panelH = Math.max(20, pYmax - pYmin);
  const pageAspect = pageNaturalSize.w / Math.max(1, pageNaturalSize.h);

  return (
    <div className="fixed inset-0 w-full h-full bg-[#09090D] flex flex-col md:flex-row items-stretch overflow-hidden p-1.5 sm:p-2 gap-2 select-none">
      {/* LEFT COLUMN (~40% width on 16:10 Redmi Pad SE landscape): Full comic page overview with clickable panel map */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onToggleHud();
        }}
        className="hidden md:flex md:w-[40%] h-full items-center justify-center relative rounded-xl bg-[#101015] border border-white/[0.08] p-2 overflow-hidden"
      >
        <div
          style={{aspectRatio: `${pageAspect}`}}
          className="relative max-h-full max-w-full flex items-center justify-center shadow-2xl rounded-md overflow-hidden bg-[#101015]"
        >
          <img
            src={page.dataUrl}
            alt={page.name}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setPageNaturalSize({
                  w: img.naturalWidth,
                  h: img.naturalHeight,
                });
              }
            }}
            className="w-full h-full block object-contain brightness-75 transition-opacity duration-200 select-none pointer-events-none"
          />

          {/* Interactive clickable hit-boxes + subtle numbered indicators on all detected panels */}
          {resolvedPanels.map((panel, idx) => {
            const [ymin, xmin, ymax, xmax] = panel.safe_box;
            const isActive = idx === safeActiveIdx;
            return (
              <button
                key={`${panel.id}_${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPanelIndex(idx);
                }}
                style={{
                  top: `${ymin / 10}%`,
                  left: `${xmin / 10}%`,
                  height: `${(ymax - ymin) / 10}%`,
                  width: `${(xmax - xmin) / 10}%`,
                }}
                title={`Кадр ${idx + 1}`}
                className={`absolute transition-all duration-200 rounded-md cursor-pointer ${
                  isActive
                    ? 'z-20 ring-2 ring-amber-400 bg-amber-400/12 shadow-[0_0_24px_rgba(245,158,11,0.45)]'
                    : 'z-10 border border-white/15 hover:border-amber-300/70 hover:bg-white/5'
                }`}
              >
                <span
                  className={`absolute top-1 left-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-mono-num font-bold flex items-center justify-center shadow-md ${
                    isActive
                      ? 'bg-amber-400 text-[#09090D]'
                      : 'bg-[#09090D]/80 text-slate-300 border border-white/20'
                  }`}
                >
                  {idx + 1}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* RIGHT COLUMN (~60% width on landscape, 100% on narrow portrait): Whole-panel razor-sharp fitted stage + In-Place Bubble Pop */}
      <div
        ref={rightStageRef}
        onClick={handleRightStageClick}
        onMouseDown={() => startHoldToHideBubbles()}
        onMouseUp={() => endHoldToHideBubbles()}
        onMouseLeave={() => endHoldToHideBubbles()}
        onTouchStart={handleRightStageTouchStart}
        onTouchMove={handleRightStageTouchMove}
        onTouchEnd={handleRightStageTouchEnd}
        onTouchCancel={endHoldToHideBubbles}
        className="flex-1 md:w-[60%] h-full relative flex items-center justify-center rounded-xl bg-[#101015]/80 border border-white/[0.06] overflow-hidden touch-none cursor-pointer"
      >
        <div className="w-full h-full flex items-center justify-center overflow-hidden relative">
          {cropped ? (
            <div
              style={{
                width: `${camera.renderedPanelW.toFixed(1)}px`,
                height: `${camera.renderedPanelH.toFixed(1)}px`,
                transform: isZoomedIn
                  ? `translate3d(${panOffset.x.toFixed(1)}px, ${panOffset.y.toFixed(1)}px, 0) scale(${MANUAL_ZOOM_FACTOR})`
                  : 'translate3d(0px, 0px, 0px) scale(1)',
                transition: isDraggingZoom
                  ? 'none'
                  : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), width 200ms ease-out, height 200ms ease-out',
              }}
              className="relative shrink-0 rounded-lg overflow-hidden bg-[#101015] shadow-[0_14px_50px_rgba(0,0,0,0.75)] ring-1 ring-white/[0.08]"
            >
              <img
                src={cropped.url}
                alt={`${page.name} — Кадр ${safeActiveIdx + 1}`}
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full block object-contain bg-[#101015] pointer-events-none select-none"
              />

              {/* Optional Beta Russian Translation overlays mapped into the cropped safe_box */}
              {betaTranslationEnabled &&
                translatedBubbles.map((bubble) => {
                  const [bYmin, bXmin, bYmax, bXmax] = bubble.box_2d;
                  const localTop = Math.max(
                    0,
                    Math.min(94, ((bYmin - pYmin) / panelH) * 100)
                  );
                  const localLeft = Math.max(
                    0,
                    Math.min(94, ((bXmin - pXmin) / panelW) * 100)
                  );
                  const localWidth = Math.max(
                    10,
                    Math.min(98 - localLeft, ((bXmax - bXmin) / panelW) * 100)
                  );
                  const localHeight = Math.max(
                    8,
                    Math.min(98 - localTop, ((bYmax - bYmin) / panelH) * 100)
                  );
                  return (
                    <BubbleOverlay
                      key={bubble.id}
                      bubble={bubble}
                      topPct={localTop}
                      leftPct={localLeft}
                      widthPct={localWidth}
                      heightPct={localHeight}
                      showTranslation={true}
                      fontScaleMultiplier={fontScaleMultiplier}
                    />
                  );
                })}
            </div>
          ) : (
            <div className="w-64 h-64 rounded-xl bg-[#101015] border border-white/[0.06] animate-pulse" />
          )}

          {/* In-Place Smart Bubble Magnification («Увеличивать мелкие пузыри на месте») */}
          {showInPlaceBubbles && activePanel && (
            <InPlaceBubblePopLayer
              pageDataUrl={page.dataUrl}
              pageNaturalW={pageNaturalSize.w}
              pageNaturalH={pageNaturalSize.h}
              stageW={stageMetrics.w}
              stageH={stageMetrics.h}
              cameraCenterX={camera.centerX}
              cameraCenterY={camera.centerY}
              finalScale={camera.scale}
              basePageScale={camera.basePageScale}
              inPlaceBubbleScale={panelSizeSettings.inPlaceBubbleScale}
              textBoxes={activePanel.text_boxes}
              hiddenByHold={isHoldingHideBubbles}
            />
          )}
        </div>

        {/* Subtle 1.8x manual zoom toggle in bottom-right corner */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsZoomedIn((prev) => {
              if (prev) setPanOffset({x: 0, y: 0});
              return !prev;
            });
          }}
          className="absolute bottom-14 right-3 z-30 h-9 px-2.5 rounded-xl bg-[#09090D]/80 hover:bg-[#161622] backdrop-blur-md border border-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 shadow-lg cursor-pointer"
          title="Увеличить 1.8× (или двойной тап по кадру)"
        >
          {isZoomedIn ? (
            <>
              <ZoomOut className="w-3.5 h-3.5 text-amber-400" />
              <span>1×</span>
            </>
          ) : (
            <>
              <ZoomIn className="w-3.5 h-3.5 text-amber-400" />
              <span>1.8×</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
