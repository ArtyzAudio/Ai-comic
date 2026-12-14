import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {
  Box2D,
  ComicPage,
  PaddingMode,
  PanelFocusMode,
  ReadingDirection,
  ResolvedPanel,
} from '../types/comic';
import {resolveTextSafePanels} from '../services/panelGeometry';
import {ZoomNextIndicator} from './ZoomNextIndicator';
import {
  computePanelFocusStops,
  type PanelSizeSettings,
} from '../services/cameraEngine';
import {
  cropPanelFromHighResPage,
  getGpuOptimizedPageAsset,
} from '../services/panelCropper';
import {ZoomOut} from 'lucide-react';

interface SoftStageViewProps {
  page: ComicPage;
  activePanelIndex: number;
  activeFocusIndex: number;
  peekFullPage: boolean;
  panelFocusMode: PanelFocusMode;
  showOversizedPanelOverview: boolean;
  panelSizeSettings: PanelSizeSettings;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  resetZoomLabel: string;
  onNextPanel: () => void;
  onPrevPanel: () => void;
  onToggleHud: () => void;
}

interface SlideVisual {
  slideKey: string;
  url: string;
  renderW: number;
  renderH: number;
}

const SOFT_STAGE_DISSOLVE_MS = 360;

/**
 * Soft Stage Mode:
 * Displays ONLY the active cropped panel cleanly centered on a dark stage
 * (using Height-Anchored Constant-Letter-Size `readingScale`) with two persistent
 * stacked <img> layers (`backSlide` at opacity 1, `frontSlide` fading 0 -> 1 over 360ms
 * ONLY after img.decode() completes) + background next-panel pre-cropping.
 * Strictly ZERO black frames between panels or pages!
 */
export const SoftStageView: React.FC<SoftStageViewProps> = ({
  page,
  activePanelIndex,
  activeFocusIndex,
  peekFullPage,
  panelFocusMode,
  showOversizedPanelOverview,
  panelSizeSettings,
  paddingMode,
  readingDirection,
  resetZoomLabel,
  onNextPanel,
  onPrevPanel,
  onToggleHud,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<{time: number; x: number; y: number} | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{x: number; y: number; time: number} | null>(
    null
  );
  const promoteTimerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const slideSeqRef = useRef<number>(1);

  const [viewportMetrics, setViewportMetrics] = useState<{w: number; h: number}>(
    () => ({
      w: typeof window !== 'undefined' ? window.innerWidth : 1280,
      h: typeof window !== 'undefined' ? window.innerHeight : 800,
    })
  );

  const [pageNaturalSize, setPageNaturalSize] = useState<{w: number; h: number}>(
    () => ({
      w: page.width || 1200,
      h: page.height || 1800,
    })
  );

  const [backSlide, setBackSlide] = useState<SlideVisual | null>(null);
  const [frontSlide, setFrontSlide] = useState<SlideVisual | null>(null);
  const [frontVisible, setFrontVisible] = useState<boolean>(false);
  const [isZoomed, setIsZoomed] = useState(false);

  const backSlideRef = useRef<SlideVisual | null>(null);
  backSlideRef.current = backSlide;

  useEffect(() => {
    setIsZoomed(false);
  }, [page.index, activePanelIndex, activeFocusIndex, peekFullPage]);

  useEffect(() => {
    const updateSize = () => {
      const iw = window.innerWidth;
      const ih = window.innerHeight;
      setViewportMetrics({
        w: containerRef.current?.clientWidth || iw,
        h: containerRef.current?.clientHeight || ih,
      });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', updateSize);
    return () => {
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', updateSize);
    };
  }, []);

  const clearTimers = () => {
    if (promoteTimerRef.current !== null) {
      window.clearTimeout(promoteTimerRef.current);
      promoteTimerRef.current = null;
    }
    if (raf1Ref.current !== null) {
      cancelAnimationFrame(raf1Ref.current);
      raf1Ref.current = null;
    }
    if (raf2Ref.current !== null) {
      cancelAnimationFrame(raf2Ref.current);
      raf2Ref.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      clearTimers();
    };
  }, []);

  const resolvedPanels: ResolvedPanel[] = useMemo(
    () =>
      resolveTextSafePanels(page.analysis, paddingMode, readingDirection, {
        width: pageNaturalSize.w,
        height: pageNaturalSize.h,
      }),
    [
      page.analysis,
      paddingMode,
      readingDirection,
      pageNaturalSize.w,
      pageNaturalSize.h,
    ]
  );

  const safePanelIndex = Math.max(
    0,
    Math.min(activePanelIndex, Math.max(0, resolvedPanels.length - 1))
  );
  const activePanel: ResolvedPanel | undefined =
    peekFullPage || activePanelIndex < 0 || !page.analysis
      ? undefined
      : resolvedPanels[safePanelIndex];

  const focusStops = useMemo(
    () =>
      computePanelFocusStops({
        panel: activePanel,
        allPanelsOnPage: resolvedPanels,
        totalPanelsOnPage: resolvedPanels.length,
        stageW: viewportMetrics.w,
        stageH: viewportMetrics.h,
        viewportW: viewportMetrics.w,
        viewportH: viewportMetrics.h,
        pageNaturalW: pageNaturalSize.w,
        pageNaturalH: pageNaturalSize.h,
        readingScale: panelSizeSettings.readingScale,
        readingDirection,
        panelFocusMode,
        showOversizedPanelOverview,
      }),
    [
      activePanel,
      resolvedPanels,
      viewportMetrics.w,
      viewportMetrics.h,
      pageNaturalSize.w,
      pageNaturalSize.h,
      panelSizeSettings.readingScale,
      readingDirection,
      panelFocusMode,
      showOversizedPanelOverview,
    ]
  );

  const safeFocusIndex = Math.min(
    Math.max(0, activeFocusIndex),
    Math.max(0, focusStops.length - 1)
  );
  const activeStop = focusStops[safeFocusIndex] || focusStops[0];
  const activeBox: Box2D = activeStop ? activeStop.focusBox : [0, 0, 1000, 1000];
  const activeBoxKey = activeBox.join('_');

  const computeRenderSize = (natW: number, natH: number) => {
    const stops = computePanelFocusStops({
      panel: activePanel,
      allPanelsOnPage: resolvedPanels,
      totalPanelsOnPage: resolvedPanels.length,
      stageW: viewportMetrics.w,
      stageH: viewportMetrics.h,
      viewportW: viewportMetrics.w,
      viewportH: viewportMetrics.h,
      pageNaturalW: natW,
      pageNaturalH: natH,
      readingScale: panelSizeSettings.readingScale,
      readingDirection,
      panelFocusMode,
      showOversizedPanelOverview,
    });
    const st =
      stops[Math.min(Math.max(0, activeFocusIndex), stops.length - 1)] ||
      stops[0];
    return {
      renderW: Math.max(80, st.renderedPanelW),
      renderH: Math.max(80, st.renderedPanelH),
    };
  };

  // Pre-crop & decode active panel, then smoothly cross-dissolve frontSlide over persistent backSlide
  useEffect(() => {
    let cancelled = false;

    const loadTargetSlide = async () => {
      let natW = page.width || pageNaturalSize.w;
      let natH = page.height || pageNaturalSize.h;

      let url: string;
      const isFull =
        activeBox[0] <= 2 &&
        activeBox[1] <= 2 &&
        activeBox[2] >= 998 &&
        activeBox[3] >= 998;

      if (isFull) {
        const asset = await getGpuOptimizedPageAsset(page.dataUrl);
        url = asset.url;
        natW = asset.width;
        natH = asset.height;
      } else {
        const cropped = await cropPanelFromHighResPage(page.dataUrl, activeBox);
        url = cropped.url;
        const normW = Math.max(0.02, (activeBox[3] - activeBox[1]) / 1000);
        const normH = Math.max(0.02, (activeBox[2] - activeBox[0]) / 1000);
        if (cropped.width > 30 && cropped.height > 30) {
          natW = Math.round(cropped.width / normW);
          natH = Math.round(cropped.height / normH);
        }
      }

      if (cancelled) return;

      setPageNaturalSize((prev) =>
        Math.abs(prev.w - natW) > 6 || Math.abs(prev.h - natH) > 6
          ? {w: natW, h: natH}
          : prev
      );

      const {renderW, renderH} = computeRenderSize(natW, natH);
      const nextSlide: SlideVisual = {
        slideKey: `s_${page.index}_${activeBoxKey}_${++slideSeqRef.current}`,
        url,
        renderW,
        renderH,
      };

      // If this is the very first slide ever shown, mount directly into backSlide
      if (!backSlideRef.current) {
        setBackSlide(nextSlide);
        setFrontSlide(null);
        setFrontVisible(false);
        return;
      }

      // If same URL (e.g. user dragged Reading Scale slider live), resize backSlide immediately with zero flicker
      if (backSlideRef.current.url === url && !frontSlide) {
        setBackSlide((prev) =>
          prev ? {...prev, renderW, renderH} : nextSlide
        );
        return;
      }

      clearTimers();
      setFrontVisible(false);
      setFrontSlide(nextSlide);

      raf1Ref.current = requestAnimationFrame(() => {
        if (cancelled) return;
        raf2Ref.current = requestAnimationFrame(() => {
          if (cancelled) return;
          setFrontVisible(true);
        });
      });

      promoteTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        setBackSlide(nextSlide);
        setFrontSlide(null);
        setFrontVisible(false);
      }, SOFT_STAGE_DISSOLVE_MS + 30);
    };

    void loadTargetSlide();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    page.index,
    page.dataUrl,
    activeBoxKey,
    peekFullPage,
    panelSizeSettings.readingScale,
    viewportMetrics.w,
    viewportMetrics.h,
  ]);

  // Background pre-crop next focus stop (or next panel) into LRU cache so next tap is 0ms instant!
  useEffect(() => {
    const nextStopBox = focusStops[safeFocusIndex + 1]?.focusBox;
    const nextPanelBox = resolvedPanels[safePanelIndex + 1]?.safe_box;
    const boxToWarm = nextStopBox || nextPanelBox;
    if (!boxToWarm) return;
    const timer = window.setTimeout(() => {
      void cropPanelFromHighResPage(page.dataUrl, boxToWarm).catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [page.dataUrl, focusStops, safeFocusIndex, resolvedPanels, safePanelIndex]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
      };
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const st = touchStartRef.current;
    touchStartRef.current = null;
    if (!st || e.changedTouches.length === 0 || isZoomed) return;
    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;
    const dt = Date.now() - st.time;
    if (dt < 450 && Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (dx < 0) onNextPanel();
      else onPrevPanel();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const now = Date.now();
    const clickX = e.clientX;
    const clickY = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (clickX - rect.left) / rect.width;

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
      setIsZoomed((z) => !z);
      return;
    }

    lastTapRef.current = {time: now, x: clickX, y: clickY};
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if (relX < 0.34) onPrevPanel();
      else if (relX > 0.66) onNextPanel();
      else onToggleHud();
    }, 215);
  };

  const renderSlideCard = (slide: SlideVisual, zoomed: boolean) => (
    <div
      style={{
        width: `${slide.renderW.toFixed(1)}px`,
        height: `${slide.renderH.toFixed(1)}px`,
        transform: zoomed
          ? 'translate3d(0, 0, 0) scale(1.65)'
          : 'translate3d(0, 0, 0) scale(1)',
        transition: 'transform 260ms cubic-bezier(0.25, 0.85, 0.35, 1)',
        willChange: 'transform',
        contain: 'layout style paint',
      }}
      className="relative overflow-hidden rounded-xl bg-[#101015] border border-white/[0.08] shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
    >
      <img
        src={slide.url}
        alt=""
        decoding="async"
        referrerPolicy="no-referrer"
        className="w-full h-full block object-contain bg-[#101015] pointer-events-none select-none"
      />
    </div>
  );

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 w-full h-[100dvh] bg-[#09090D] flex items-center justify-center overflow-hidden touch-none select-none cursor-pointer"
    >
      {/* Persistent Back Slide (stays at opacity 1 while Front Slide decodes & fades in -> ZERO black frames!) */}
      {backSlide && (
        <div
          key={backSlide.slideKey}
          style={{
            opacity: frontSlide && frontVisible ? 0 : 1,
            transition: frontSlide
              ? `opacity ${SOFT_STAGE_DISSOLVE_MS}ms ease-out`
              : 'none',
            willChange: frontSlide ? 'opacity' : 'auto',
          }}
          className="absolute inset-0 flex items-center justify-center pointer-events-none z-0"
        >
          {renderSlideCard(backSlide, !frontSlide && isZoomed)}
        </div>
      )}

      {/* Front Slide (mounts pre-decoded at opacity 0 -> smoothly dissolves to opacity 1 over 360ms) */}
      {frontSlide && (
        <div
          key={frontSlide.slideKey}
          style={{
            opacity: frontVisible ? 1 : 0,
            transition: `opacity ${SOFT_STAGE_DISSOLVE_MS}ms ease-out`,
            willChange: 'opacity',
          }}
          className="absolute inset-0 flex items-center justify-center z-10"
        >
          {renderSlideCard(frontSlide, isZoomed)}
        </div>
      )}

      {/* Centered minimal icon-only zoom indicator at bottom edge of active panel */}
      {!peekFullPage && !isZoomed && (frontSlide || backSlide) && (
        <ZoomNextIndicator
          totalStops={focusStops.length}
          activeStopIndex={safeFocusIndex}
          className="fixed left-1/2 -translate-x-1/2 z-20"
          style={{
            top: `${Math.min(
              viewportMetrics.h / 2 +
                ((frontSlide || backSlide)?.renderH ?? 0) / 2 +
                8,
              Math.max(24, viewportMetrics.h - 36)
            ).toFixed(1)}px`,
          }}
        />
      )}

      {isZoomed && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsZoomed(false);
          }}
          className="fixed bottom-14 right-3 z-30 h-9 px-3 rounded-xl bg-[#0B0B10]/92 hover:bg-[#161622] border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 shadow-xl cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
          <span>{resetZoomLabel}</span>
        </button>
      )}
    </div>
  );
};
