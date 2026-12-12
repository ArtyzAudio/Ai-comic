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
  computeWholePanelCamera,
  type PanelSizeSettings,
} from '../services/cameraEngine';
import {BubbleOverlay} from './BubbleOverlay';
import {InPlaceBubblePopLayer} from './InPlaceBubblePopLayer';
import {
  getCachedGpuPageAsset,
  getGpuOptimizedPageAsset,
} from '../services/panelCropper';
import {ZoomOut} from 'lucide-react';

interface CinemaZoomViewProps {
  page: ComicPage;
  /** -1 = full page overview ("Показать всю страницу вначале"), 0..N-1 = resolved panel index */
  activePanelIndex: number;
  panelSizeSettings: PanelSizeSettings;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  betaTranslationEnabled: boolean;
  fontScaleMultiplier: number;
  onNextPanel: () => void;
  onPrevPanel: () => void;
  onToggleHud: () => void;
}

const MANUAL_ZOOM_FACTOR = 1.8;

export const CinemaZoomView: React.FC<CinemaZoomViewProps> = ({
  page,
  activePanelIndex,
  panelSizeSettings,
  paddingMode,
  readingDirection,
  betaTranslationEnabled,
  fontScaleMultiplier,
  onNextPanel,
  onPrevPanel,
  onToggleHud,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<{time: number; x: number; y: number} | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);

  const touchStateRef = useRef<{
    startX: number;
    startY: number;
    time: number;
    pinchDist: number | null;
    startFocusX: number;
    startFocusY: number;
    moved: boolean;
  } | null>(null);

  const [viewportMetrics, setViewportMetrics] = useState<{
    w: number;
    h: number;
  }>(() => {
    const iw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const ih = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {w: iw, h: ih};
  });

  const [gpuAsset, setGpuAsset] = useState<{
    src: string;
    w: number;
    h: number;
  }>(() => {
    const cached = getCachedGpuPageAsset(page.dataUrl);
    if (cached) {
      return {src: cached.url, w: cached.width, h: cached.height};
    }
    return {
      src: page.dataUrl,
      w: page.width || 1200,
      h: page.height || 1800,
    };
  });
  const pageNaturalSize = useMemo(
    () => ({w: gpuAsset.w, h: gpuAsset.h}),
    [gpuAsset.w, gpuAsset.h]
  );

  // Optional on-demand 1.8x manual zoom (double-tap or pinch) centered on tapped natural coordinate
  const [manualZoom, setManualZoom] = useState<{
    focusNatX: number;
    focusNatY: number;
  } | null>(null);
  const [isDraggingZoom, setIsDraggingZoom] = useState(false);
  // Press-and-hold anywhere on the panel temporarily hides in-place popped bubbles to inspect raw art
  const [isHoldingHideBubbles, setIsHoldingHideBubbles] = useState(false);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  // Resolve GPU-optimized page texture (<= 1800px wide, pre-decoded Blob URL) without blocking transitions
  useEffect(() => {
    let cancelled = false;
    const cached = getCachedGpuPageAsset(page.dataUrl);
    if (cached) {
      setGpuAsset({src: cached.url, w: cached.width, h: cached.height});
      return;
    }

    setGpuAsset({
      src: page.dataUrl,
      w: page.width || 1200,
      h: page.height || 1800,
    });

    getGpuOptimizedPageAsset(page.dataUrl)
      .then((asset) => {
        if (!cancelled) {
          setGpuAsset((prev) =>
            prev.src === asset.url &&
            prev.w === asset.width &&
            prev.h === asset.height
              ? prev
              : {src: asset.url, w: asset.width, h: asset.height}
          );
        }
      })
      .catch(() => {
        // Keep raw page.dataUrl fallback
      });

    return () => {
      cancelled = true;
    };
  }, [page.index, page.dataUrl, page.width, page.height]);

  // Automatically reset manual zoom and hold state when moving to another panel or page
  useEffect(() => {
    setManualZoom(null);
    setIsDraggingZoom(false);
    setIsHoldingHideBubbles(false);
    clearHoldTimer();
  }, [page.index, activePanelIndex]);

  useEffect(() => {
    const updateSize = () => {
      const iw = window.innerWidth;
      const ih = window.innerHeight;
      const cw = containerRef.current?.clientWidth || iw;
      const ch = containerRef.current?.clientHeight || ih;
      setViewportMetrics({w: cw, h: ch});
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', updateSize);
    return () => {
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', updateSize);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      clearHoldTimer();
    };
  }, []);

  const resolvedPanels: ResolvedPanel[] = useMemo(
    () => resolveTextSafePanels(page.analysis, paddingMode, readingDirection),
    [page.analysis, paddingMode, readingDirection]
  );

  const activePanel: ResolvedPanel | undefined = useMemo(() => {
    if (activePanelIndex < 0 || !page.analysis) return undefined;
    const clamped = Math.min(activePanelIndex, resolvedPanels.length - 1);
    return resolvedPanels[clamped];
  }, [activePanelIndex, page.analysis, resolvedPanels]);

  const camera = useMemo(
    () =>
      computeWholePanelCamera({
        panel: activePanel,
        totalPanelsOnPage: resolvedPanels.length,
        stageW: viewportMetrics.w,
        stageH: viewportMetrics.h,
        viewportW: viewportMetrics.w,
        viewportH: viewportMetrics.h,
        pageNaturalW: pageNaturalSize.w,
        pageNaturalH: pageNaturalSize.h,
        maxPanelHeight: panelSizeSettings.maxPanelHeight,
        maxPanelWidth: panelSizeSettings.maxPanelWidth,
        maxZoomFactor: panelSizeSettings.maxZoomFactor,
      }),
    [
      activePanel,
      resolvedPanels.length,
      viewportMetrics,
      pageNaturalSize,
      panelSizeSettings.maxPanelHeight,
      panelSizeSettings.maxPanelWidth,
      panelSizeSettings.maxZoomFactor,
    ]
  );

  const showInPlaceBubbles = Boolean(
    panelSizeSettings.inPlaceBubblePopEnabled &&
      !manualZoom &&
      camera.needsInPlaceBubblePop &&
      activePanel &&
      activePanel.text_boxes.length > 0
  );

  const natW = pageNaturalSize.w;
  const natH = pageNaturalSize.h;
  const baseFocusX = (camera.centerX / 1000) * natW;
  const baseFocusY = (camera.centerY / 1000) * natH;

  const activeScale = manualZoom
    ? camera.scale * MANUAL_ZOOM_FACTOR
    : camera.scale;
  const activeFocusX = manualZoom ? manualZoom.focusNatX : baseFocusX;
  const activeFocusY = manualZoom ? manualZoom.focusNatY : baseFocusY;

  const tx = natW / 2 - activeFocusX;
  const ty = natH / 2 - activeFocusY;
  const transformStr = `scale(${activeScale.toFixed(4)}) translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0px)`;

  const translatedBubbles: ComicBubble[] = useMemo(() => {
    if (!betaTranslationEnabled || !page.analysis?.text_boxes) return [];
    return page.analysis.text_boxes
      .filter((tb) => Boolean(tb.russian_text))
      .map((tb, i) => ({
        id: tb.id,
        panel_id: 'p',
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
  }, [betaTranslationEnabled, page.analysis]);

  const zoomToScreenPoint = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    const cx = rect ? rect.left + rect.width / 2 : viewportMetrics.w / 2;
    const cy = rect ? rect.top + rect.height / 2 : viewportMetrics.h / 2;
    const dxScreen = clientX - cx;
    const dyScreen = clientY - cy;

    const tappedNatX = Math.max(
      0,
      Math.min(natW, baseFocusX + dxScreen / Math.max(0.05, camera.scale))
    );
    const tappedNatY = Math.max(
      0,
      Math.min(natH, baseFocusY + dyScreen / Math.max(0.05, camera.scale))
    );
    setManualZoom({focusNatX: tappedNatX, focusNatY: tappedNatY});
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

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      clearHoldTimer();
      setIsHoldingHideBubbles(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStateRef.current = {
        startX: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        startY: (e.touches[0].clientY + e.touches[1].clientY) / 2,
        time: Date.now(),
        pinchDist: Math.hypot(dx, dy),
        startFocusX: activeFocusX,
        startFocusY: activeFocusY,
        moved: false,
      };
      return;
    }

    if (e.touches.length === 1) {
      startHoldToHideBubbles();
      touchStateRef.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        time: Date.now(),
        pinchDist: null,
        startFocusX: activeFocusX,
        startFocusY: activeFocusY,
        moved: false,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = touchStateRef.current;
    if (!st) return;

    if (e.touches.length === 2 && st.pinchDist) {
      clearHoldTimer();
      setIsHoldingHideBubbles(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (dist > st.pinchDist * 1.15 && !manualZoom) {
        zoomToScreenPoint(st.startX, st.startY);
      } else if (dist < st.pinchDist * 0.85 && manualZoom) {
        setManualZoom(null);
      }
      st.moved = true;
      return;
    }

    if (e.touches.length === 1) {
      const dx = e.touches[0].clientX - st.startX;
      const dy = e.touches[0].clientY - st.startY;
      if (Math.hypot(dx, dy) > 8) {
        clearHoldTimer();
      }
      if (manualZoom && Math.hypot(dx, dy) > 6) {
        st.moved = true;
        setIsDraggingZoom(true);
        const nextX = Math.max(
          0,
          Math.min(natW, st.startFocusX - dx / Math.max(0.05, activeScale))
        );
        const nextY = Math.max(
          0,
          Math.min(natH, st.startFocusY - dy / Math.max(0.05, activeScale))
        );
        setManualZoom({focusNatX: nextX, focusNatY: nextY});
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const wasHolding = isHoldingHideBubbles;
    endHoldToHideBubbles();

    const st = touchStateRef.current;
    touchStateRef.current = null;
    setIsDraggingZoom(false);
    if (!st || e.changedTouches.length === 0) return;

    if (st.pinchDist !== null || manualZoom || wasHolding) return;

    const dx = e.changedTouches[0].clientX - st.startX;
    const dy = e.changedTouches[0].clientY - st.startY;
    const dt = Date.now() - st.time;

    if (dt < 450 && Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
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

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }

    const now = Date.now();
    const clickX = e.clientX;
    const clickY = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (clickX - rect.left) / rect.width;

    // Double-tap anywhere toggles smooth 1.8x zoom right onto the tapped area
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
      if (manualZoom) {
        setManualZoom(null);
      } else {
        zoomToScreenPoint(clickX, clickY);
      }
      return;
    }

    lastTapRef.current = {time: now, x: clickX, y: clickY};

    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if (manualZoom) {
        if (relX > 0.8) {
          onNextPanel();
        } else if (relX < 0.2) {
          onPrevPanel();
        }
        return;
      }

      if (relX < 0.34) {
        onPrevPanel();
      } else if (relX > 0.66) {
        onNextPanel();
      } else {
        onToggleHud();
      }
    }, 215);
  };

  const showSpotlight = Boolean(!camera.isFullPage && activePanel);

  return (
    <div
      ref={containerRef}
      onClick={handleViewportClick}
      onMouseDown={() => startHoldToHideBubbles()}
      onMouseUp={() => endHoldToHideBubbles()}
      onMouseLeave={() => endHoldToHideBubbles()}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={endHoldToHideBubbles}
      className="fixed inset-0 w-full h-dvh bg-[#09090D] flex items-center justify-center overflow-hidden touch-none select-none cursor-pointer"
    >
      {/* Active Panel Native-Resolution Camera Stage */}
      <div
        ref={stageRef}
        className="w-full h-full flex items-center justify-center overflow-hidden relative"
      >
        <div
          style={{
            width: `${natW}px`,
            height: `${natH}px`,
            maxWidth: 'none',
            maxHeight: 'none',
            flexShrink: 0,
            transform: transformStr,
            transformOrigin: '50% 50%',
            transition: isDraggingZoom
              ? 'none'
              : 'transform 230ms cubic-bezier(0.2, 0.9, 0.25, 1)',
            willChange: 'transform',
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            contain: 'layout style paint',
          }}
          className="relative"
        >
          <img
            src={gpuAsset.src}
            alt={page.name}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setGpuAsset((prev) =>
                  prev.w === img.naturalWidth && prev.h === img.naturalHeight
                    ? prev
                    : {...prev, w: img.naturalWidth, h: img.naturalHeight}
                );
              }
            }}
            style={{
              width: `${natW}px`,
              height: `${natH}px`,
              maxWidth: 'none',
              maxHeight: 'none',
            }}
            className="block pointer-events-none select-none"
          />

          {/* Zero-repaint 4-curtain spotlight mask inside the SAME GPU-transformed stage (NO geometry transition, NO 9999px box-shadow!) */}
          {showSpotlight && activePanel && (() => {
            const pTop = (activePanel.safe_box[0] / 1000) * natH;
            const pLeft = (activePanel.safe_box[1] / 1000) * natW;
            const pBottom = (activePanel.safe_box[2] / 1000) * natH;
            const pRight = (activePanel.safe_box[3] / 1000) * natW;
            const pH = Math.max(1, pBottom - pTop);
            const pW = Math.max(1, pRight - pLeft);
            const dimBg = `rgba(9, 9, 13, ${(panelSizeSettings.spotlightDimOpacity / 100).toFixed(2)})`;
            const bleed = 3000;

            return (
              <div
                style={{transition: 'none'}}
                className="absolute inset-0 z-10 pointer-events-none"
              >
                {/* Top curtain */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${-bleed}px`,
                    right: `${-bleed}px`,
                    top: `${-bleed}px`,
                    height: `${(bleed + pTop).toFixed(1)}px`,
                    backgroundColor: dimBg,
                    transition: 'none',
                  }}
                />
                {/* Bottom curtain */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${-bleed}px`,
                    right: `${-bleed}px`,
                    top: `${pBottom.toFixed(1)}px`,
                    bottom: `${-bleed}px`,
                    backgroundColor: dimBg,
                    transition: 'none',
                  }}
                />
                {/* Left curtain */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${-bleed}px`,
                    width: `${(bleed + pLeft).toFixed(1)}px`,
                    top: `${pTop.toFixed(1)}px`,
                    height: `${pH.toFixed(1)}px`,
                    backgroundColor: dimBg,
                    transition: 'none',
                  }}
                />
                {/* Right curtain */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${pRight.toFixed(1)}px`,
                    right: `${-bleed}px`,
                    top: `${pTop.toFixed(1)}px`,
                    height: `${pH.toFixed(1)}px`,
                    backgroundColor: dimBg,
                    transition: 'none',
                  }}
                />
                {/* Crisp 2px active panel frame */}
                <div
                  style={{
                    position: 'absolute',
                    top: `${pTop.toFixed(1)}px`,
                    left: `${pLeft.toFixed(1)}px`,
                    width: `${pW.toFixed(1)}px`,
                    height: `${pH.toFixed(1)}px`,
                    border: '2px solid rgba(251, 191, 36, 0.48)',
                    borderRadius: '4px',
                    transition: 'none',
                  }}
                />
              </div>
            );
          })()}

          {/* Optional Beta Russian translation overlays */}
          {betaTranslationEnabled &&
            translatedBubbles.map((bubble) => {
              const [ymin, xmin, ymax, xmax] = bubble.box_2d;
              return (
                <BubbleOverlay
                  key={bubble.id}
                  bubble={bubble}
                  topPct={ymin / 10}
                  leftPct={xmin / 10}
                  widthPct={(xmax - xmin) / 10}
                  heightPct={(ymax - ymin) / 10}
                  showTranslation={true}
                  fontScaleMultiplier={fontScaleMultiplier}
                />
              );
            })}
        </div>

        {/* In-Place Smart Bubble Magnification («Увеличивать мелкие пузыри на месте») — 0ms pure CSS GPU crop */}
        {showInPlaceBubbles && activePanel && (
          <InPlaceBubblePopLayer
            pageDataUrl={gpuAsset.src}
            pageNaturalW={natW}
            pageNaturalH={natH}
            stageW={viewportMetrics.w}
            stageH={viewportMetrics.h}
            cameraCenterX={camera.centerX}
            cameraCenterY={camera.centerY}
            finalScale={camera.scale}
            basePageScale={camera.basePageScale}
            inPlaceBubbleScale={panelSizeSettings.inPlaceBubbleScale}
            textBoxes={activePanel.text_boxes}
            hiddenByHold={isHoldingHideBubbles}
            popDelayMs={230}
          />
        )}
      </div>

      {/* Subtle reset pill shown ONLY when manual 1.8x zoom is active */}
      {manualZoom && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setManualZoom(null);
          }}
          className="fixed bottom-14 right-3 z-30 h-9 px-3 rounded-xl bg-[#0B0B10]/92 hover:bg-[#161622] border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 shadow-xl cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
          <span>Сброс 1×</span>
        </button>
      )}
    </div>
  );
};
