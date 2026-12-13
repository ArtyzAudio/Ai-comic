import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {
  Box2D,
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
import {
  getCachedGpuPageAsset,
  getGpuOptimizedPageAsset,
} from '../services/panelCropper';
import {ZoomOut} from 'lucide-react';

interface SoftStageViewProps {
  page: ComicPage;
  activePanelIndex: number;
  panelSizeSettings: PanelSizeSettings;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  resetZoomLabel: string;
  onNextPanel: () => void;
  onPrevPanel: () => void;
  onToggleHud: () => void;
}

interface PanelStageLayer {
  key: string;
  src: string;
  box: Box2D;
  renderW: number;
  renderH: number;
}

const SOFT_STAGE_DISSOLVE_MS = 360;

const CroppedPanelCard: React.FC<{
  layer: PanelStageLayer;
  zoomed: boolean;
}> = ({layer, zoomed}) => {
  const [ymin, xmin, ymax, xmax] = layer.box;
  const normW = Math.max(0.02, (xmax - xmin) / 1000);
  const normH = Math.max(0.02, (ymax - ymin) / 1000);
  const imgW = layer.renderW / normW;
  const imgH = layer.renderH / normH;
  const offsetX = (xmin / 1000) * imgW;
  const offsetY = (ymin / 1000) * imgH;

  return (
    <div
      style={{
        width: `${layer.renderW.toFixed(1)}px`,
        height: `${layer.renderH.toFixed(1)}px`,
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
        src={layer.src}
        alt=""
        decoding="async"
        referrerPolicy="no-referrer"
        style={{
          width: `${imgW.toFixed(1)}px`,
          height: `${imgH.toFixed(1)}px`,
          maxWidth: 'none',
          maxHeight: 'none',
          transform: `translate3d(${(-offsetX).toFixed(1)}px, ${(-offsetY).toFixed(1)}px, 0px)`,
        }}
        className="block pointer-events-none select-none"
      />
    </div>
  );
};

/**
 * Soft Stage Mode:
 * Displays ONLY the active cropped panel cleanly centered on a dark stage
 * (respecting maxPanelHeight & maxZoomFactor) with a buttery 360ms opacity
 * cross-dissolve between panels — zero camera whip-panning, zero black flash!
 */
export const SoftStageView: React.FC<SoftStageViewProps> = ({
  page,
  activePanelIndex,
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
  const touchStartRef = useRef<{x: number; y: number; time: number} | null>(null);
  const dissolveCleanupRef = useRef<number | null>(null);

  const [viewportMetrics, setViewportMetrics] = useState<{w: number; h: number}>(
    () => ({
      w: typeof window !== 'undefined' ? window.innerWidth : 1280,
      h: typeof window !== 'undefined' ? window.innerHeight : 800,
    })
  );

  const [resolvedPage, setResolvedPage] = useState<{
    page: ComicPage;
    src: string;
    w: number;
    h: number;
    panelIndex: number;
  }>(() => {
    const cached = getCachedGpuPageAsset(page.dataUrl);
    return {
      page,
      src: cached?.url || page.dataUrl,
      w: cached?.width || page.width || 1200,
      h: cached?.height || page.height || 1800,
      panelIndex: activePanelIndex,
    };
  });

  const [outgoingLayer, setOutgoingLayer] = useState<PanelStageLayer | null>(
    null
  );
  const [incomingOpacity, setIncomingOpacity] = useState<number>(1);
  const [isZoomed, setIsZoomed] = useState(false);

  const latestLayerRef = useRef<PanelStageLayer | null>(null);
  const lastKeyRef = useRef<string>(`${page.index}:${activePanelIndex}`);

  useEffect(() => {
    setIsZoomed(false);
  }, [page.index, activePanelIndex]);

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

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (dissolveCleanupRef.current !== null) {
        window.clearTimeout(dissolveCleanupRef.current);
      }
    };
  }, []);

  // Wait for incoming page decode before cross-dissolving -> zero black flash
  useEffect(() => {
    let cancelled = false;
    const nextKey = `${page.index}:${activePanelIndex}`;
    const isTransition = nextKey !== lastKeyRef.current;

    const commit = (src: string, w: number, h: number) => {
      if (isTransition) {
        if (dissolveCleanupRef.current !== null) {
          window.clearTimeout(dissolveCleanupRef.current);
        }
        if (latestLayerRef.current) {
          setOutgoingLayer({...latestLayerRef.current});
        }
        setIncomingOpacity(0);
        setResolvedPage({page, src, w, h, panelIndex: activePanelIndex});
        lastKeyRef.current = nextKey;

        requestAnimationFrame(() => {
          if (cancelled) return;
          requestAnimationFrame(() => {
            if (cancelled) return;
            setIncomingOpacity(1);
          });
        });

        dissolveCleanupRef.current = window.setTimeout(() => {
          if (!cancelled) setOutgoingLayer(null);
        }, SOFT_STAGE_DISSOLVE_MS + 40);
      } else {
        setResolvedPage({page, src, w, h, panelIndex: activePanelIndex});
      }
    };

    const cached = getCachedGpuPageAsset(page.dataUrl);
    if (cached) {
      commit(cached.url, cached.width, cached.height);
    } else {
      getGpuOptimizedPageAsset(page.dataUrl)
        .then((asset) => {
          if (!cancelled) commit(asset.url, asset.width, asset.height);
        })
        .catch(() => {
          if (!cancelled) {
            commit(
              page.dataUrl,
              page.width || 1200,
              page.height || 1800
            );
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [page, activePanelIndex]);

  const resolvedPanels: ResolvedPanel[] = useMemo(
    () =>
      resolveTextSafePanels(
        resolvedPage.page.analysis,
        paddingMode,
        readingDirection
      ),
    [resolvedPage.page.analysis, paddingMode, readingDirection]
  );

  const activePanel: ResolvedPanel | undefined = useMemo(() => {
    if (resolvedPage.panelIndex < 0 || !resolvedPage.page.analysis) {
      return undefined;
    }
    const clamped = Math.min(
      resolvedPage.panelIndex,
      resolvedPanels.length - 1
    );
    return resolvedPanels[clamped];
  }, [resolvedPage.panelIndex, resolvedPage.page.analysis, resolvedPanels]);

  const camera = useMemo(
    () =>
      computeWholePanelCamera({
        panel: activePanel,
        totalPanelsOnPage: resolvedPanels.length,
        stageW: viewportMetrics.w,
        stageH: viewportMetrics.h,
        viewportW: viewportMetrics.w,
        viewportH: viewportMetrics.h,
        pageNaturalW: resolvedPage.w,
        pageNaturalH: resolvedPage.h,
        maxPanelHeight: panelSizeSettings.maxPanelHeight,
        maxPanelWidth: panelSizeSettings.maxPanelWidth,
        maxZoomFactor: panelSizeSettings.maxZoomFactor,
      }),
    [
      activePanel,
      resolvedPanels.length,
      viewportMetrics,
      resolvedPage.w,
      resolvedPage.h,
      panelSizeSettings.maxPanelHeight,
      panelSizeSettings.maxPanelWidth,
      panelSizeSettings.maxZoomFactor,
    ]
  );

  const activeBox: Box2D =
    activePanel && !camera.isFullPage ? activePanel.safe_box : [0, 0, 1000, 1000];

  const activeLayer: PanelStageLayer = {
    key: `${resolvedPage.page.index}_${resolvedPage.panelIndex}_${activeBox.join('_')}`,
    src: resolvedPage.src,
    box: activeBox,
    renderW: Math.max(80, camera.renderedPanelW),
    renderH: Math.max(80, camera.renderedPanelH),
  };

  latestLayerRef.current = activeLayer;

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

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 w-full h-[100dvh] bg-[#09090D] flex items-center justify-center overflow-hidden touch-none select-none cursor-pointer"
    >
      {/* Outgoing panel layer */}
      {outgoingLayer && (
        <div
          style={{
            opacity: incomingOpacity === 1 ? 0 : 1,
            transition: `opacity ${SOFT_STAGE_DISSOLVE_MS}ms cubic-bezier(0.25, 0.85, 0.35, 1)`,
            willChange: 'opacity',
          }}
          className="absolute inset-0 flex items-center justify-center pointer-events-none z-0"
        >
          <CroppedPanelCard layer={outgoingLayer} zoomed={false} />
        </div>
      )}

      {/* Active panel layer */}
      <div
        style={{
          opacity: incomingOpacity,
          transition: outgoingLayer
            ? `opacity ${SOFT_STAGE_DISSOLVE_MS}ms cubic-bezier(0.25, 0.85, 0.35, 1)`
            : 'none',
          willChange: outgoingLayer ? 'opacity' : 'auto',
        }}
        className="absolute inset-0 flex items-center justify-center z-10"
      >
        <CroppedPanelCard layer={activeLayer} zoomed={isZoomed} />
      </div>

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
