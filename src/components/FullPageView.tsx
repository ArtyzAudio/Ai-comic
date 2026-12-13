import React, {useEffect, useRef, useState} from 'react';
import type {ComicPage, ReadingDirection} from '../types/comic';
import {
  getCachedGpuPageAsset,
  getGpuOptimizedPageAsset,
} from '../services/panelCropper';
import {ZoomOut} from 'lucide-react';

interface FullPageViewProps {
  pages: ComicPage[];
  currentPageIndex: number;
  spreadEnabled: boolean;
  readingDirection: ReadingDirection;
  resetZoomLabel: string;
  onNextPage: () => void;
  onPrevPage: () => void;
  onToggleHud: () => void;
}

interface PageVisual {
  index: number;
  src: string;
  name: string;
}

const PAGE_CROSSFADE_MS = 340;

/**
 * Full Page Mode:
 * Classic clean full-page view with optional 2-page spread on wide landscape screens,
 * dual-layer zero-flash crossfade, and pinch/double-tap 1.8x zoom.
 */
export const FullPageView: React.FC<FullPageViewProps> = ({
  pages,
  currentPageIndex,
  spreadEnabled,
  readingDirection,
  resetZoomLabel,
  onNextPage,
  onPrevPage,
  onToggleHud,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<{time: number; x: number; y: number} | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const touchRef = useRef<{
    startX: number;
    startY: number;
    time: number;
    pinchDist: number | null;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const fadeTimerRef = useRef<number | null>(null);

  const [vp, setVp] = useState<{w: number; h: number}>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const isWideLandscape = vp.w >= 900 && vp.w > vp.h * 1.1;
  const showSpread =
    spreadEnabled &&
    isWideLandscape &&
    currentPageIndex > 0 &&
    currentPageIndex + 1 < pages.length;

  const targetIndices = showSpread
    ? [currentPageIndex, currentPageIndex + 1]
    : [currentPageIndex];
  const targetKey = targetIndices.join('_');

  const resolveInitial = (indices: number[]): PageVisual[] =>
    indices
      .map((idx) => {
        const p = pages[idx];
        if (!p) return null;
        const cached = getCachedGpuPageAsset(p.dataUrl);
        return {index: idx, src: cached?.url || p.dataUrl, name: p.name};
      })
      .filter((x): x is PageVisual => Boolean(x));

  const [activeVisuals, setActiveVisuals] = useState<PageVisual[]>(() =>
    resolveInitial(targetIndices)
  );
  const [outgoingVisuals, setOutgoingVisuals] = useState<PageVisual[] | null>(
    null
  );
  const [incomingOpacity, setIncomingOpacity] = useState<number>(1);
  const latestVisualsRef = useRef<PageVisual[]>(activeVisuals);
  const lastKeyRef = useRef<string>(targetKey);

  const [zoomed, setZoomed] = useState(false);
  const [pan, setPan] = useState<{x: number; y: number}>({x: 0, y: 0});

  useEffect(() => {
    setZoomed(false);
    setPan({x: 0, y: 0});
  }, [currentPageIndex, showSpread]);

  useEffect(() => {
    const onResize = () => {
      setVp({w: window.innerWidth, h: window.innerHeight});
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
    };
  }, []);

  // Zero-flash dual-layer page decode & crossfade
  useEffect(() => {
    let cancelled = false;
    const indices = targetKey.split('_').map(Number);

    Promise.all(
      indices.map(async (idx) => {
        const p = pages[idx];
        if (!p) return null;
        const cached = getCachedGpuPageAsset(p.dataUrl);
        if (cached) {
          return {index: idx, src: cached.url, name: p.name};
        }
        try {
          const asset = await getGpuOptimizedPageAsset(p.dataUrl);
          return {index: idx, src: asset.url, name: p.name};
        } catch {
          return {index: idx, src: p.dataUrl, name: p.name};
        }
      })
    ).then((resolved) => {
      if (cancelled) return;
      const valid = resolved.filter((x): x is PageVisual => Boolean(x));
      if (valid.length === 0) return;

      if (targetKey !== lastKeyRef.current) {
        if (fadeTimerRef.current !== null) {
          window.clearTimeout(fadeTimerRef.current);
        }
        setOutgoingVisuals(latestVisualsRef.current);
        setIncomingOpacity(0);
        setActiveVisuals(valid);
        latestVisualsRef.current = valid;
        lastKeyRef.current = targetKey;

        requestAnimationFrame(() => {
          if (cancelled) return;
          requestAnimationFrame(() => {
            if (cancelled) return;
            setIncomingOpacity(1);
          });
        });

        fadeTimerRef.current = window.setTimeout(() => {
          if (!cancelled) setOutgoingVisuals(null);
        }, PAGE_CROSSFADE_MS + 40);
      } else {
        setActiveVisuals(valid);
        latestVisualsRef.current = valid;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [targetKey, pages]);

  const ordered = (list: PageVisual[]) =>
    readingDirection === 'rtl' && list.length === 2
      ? [list[1], list[0]]
      : list;

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchRef.current = {
        startX: 0,
        startY: 0,
        time: Date.now(),
        pinchDist: Math.hypot(dx, dy),
        startPanX: pan.x,
        startPanY: pan.y,
      };
      return;
    }
    if (e.touches.length === 1) {
      touchRef.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        time: Date.now(),
        pinchDist: null,
        startPanX: pan.x,
        startPanY: pan.y,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = touchRef.current;
    if (!st) return;
    if (e.touches.length === 2 && st.pinchDist) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (dist > st.pinchDist * 1.15 && !zoomed) {
        setZoomed(true);
      } else if (dist < st.pinchDist * 0.85 && zoomed) {
        setZoomed(false);
        setPan({x: 0, y: 0});
      }
      return;
    }
    if (e.touches.length === 1 && zoomed) {
      const dx = e.touches[0].clientX - st.startX;
      const dy = e.touches[0].clientY - st.startY;
      setPan({
        x: Math.max(-420, Math.min(420, st.startPanX + dx)),
        y: Math.max(-420, Math.min(420, st.startPanY + dy)),
      });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const st = touchRef.current;
    touchRef.current = null;
    if (!st || e.changedTouches.length === 0 || st.pinchDist !== null || zoomed)
      return;
    const dx = e.changedTouches[0].clientX - st.startX;
    const dy = e.changedTouches[0].clientY - st.startY;
    const dt = Date.now() - st.time;
    if (dt < 450 && Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (dx < 0) onNextPage();
      else onPrevPage();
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
      setZoomed((z) => {
        if (z) setPan({x: 0, y: 0});
        return !z;
      });
      return;
    }

    lastTapRef.current = {time: now, x: clickX, y: clickY};
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if (zoomed) {
        if (relX > 0.82) onNextPage();
        else if (relX < 0.18) onPrevPage();
        return;
      }
      if (relX < 0.34) onPrevPage();
      else if (relX > 0.66) onNextPage();
      else onToggleHud();
    }, 215);
  };

  const renderSpread = (list: PageVisual[]) => (
    <div className="flex items-center justify-center gap-1.5 max-w-[98vw] max-h-[96dvh] px-2">
      {ordered(list).map((v) => (
        <img
          key={v.index}
          src={v.src}
          alt={v.name}
          decoding="async"
          referrerPolicy="no-referrer"
          className={`${
            list.length === 2 ? 'max-w-[48vw]' : 'max-w-[96vw]'
          } max-h-[95dvh] w-auto h-auto object-contain rounded-lg shadow-2xl pointer-events-none select-none`}
        />
      ))}
    </div>
  );

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 w-full h-[100dvh] bg-[#09090D] flex items-center justify-center overflow-hidden touch-none select-none cursor-pointer"
    >
      {/* Outgoing page layer */}
      {outgoingVisuals && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0">
          {renderSpread(outgoingVisuals)}
        </div>
      )}

      {/* Active page layer */}
      <div
        style={{
          opacity: incomingOpacity,
          transform: zoomed
            ? `translate3d(${pan.x}px, ${pan.y}px, 0px) scale(1.8)`
            : 'translate3d(0px, 0px, 0px) scale(1)',
          transition: outgoingVisuals
            ? `opacity ${PAGE_CROSSFADE_MS}ms cubic-bezier(0.25, 0.85, 0.35, 1), transform 240ms cubic-bezier(0.25, 0.85, 0.35, 1)`
            : 'transform 240ms cubic-bezier(0.25, 0.85, 0.35, 1)',
          willChange: 'transform, opacity',
        }}
        className="absolute inset-0 flex items-center justify-center z-10"
      >
        {renderSpread(activeVisuals)}
      </div>

      {zoomed && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setZoomed(false);
            setPan({x: 0, y: 0});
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
