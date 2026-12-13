import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {
  Box2D,
  CinemaTransitionStyle,
  ComicPage,
  PaddingMode,
  ReadingDirection,
  ResolvedPanel,
  TransitionSpeed,
} from '../types/comic';
import {resolveTextSafePanels} from '../services/panelGeometry';
import {
  computeWholePanelCamera,
  TRANSITION_SPEED_MS,
  type PanelSizeSettings,
} from '../services/cameraEngine';
import {
  getCachedGpuPageAsset,
  getGpuOptimizedPageAsset,
} from '../services/panelCropper';
import {ZoomOut} from 'lucide-react';

interface CinemaZoomViewProps {
  page: ComicPage;
  /** -1 = Step 0 clean full page overview, 0..N-1 = resolved panel index */
  activePanelIndex: number;
  /** True when user taps the subtle thumb-reachable Peek Full Page button */
  peekFullPage: boolean;
  panelSizeSettings: PanelSizeSettings;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  transitionStyle: CinemaTransitionStyle;
  transitionSpeed: TransitionSpeed;
  resetZoomLabel: string;
  onNextPanel: () => void;
  onPrevPanel: () => void;
  onToggleHud: () => void;
}

interface SpotlightLayerState {
  id: number;
  box: Box2D;
}

interface FrozenSnapshot {
  key: string;
  src: string;
  w: number;
  h: number;
  transformStr: string;
  spotlightBox: Box2D | null;
  dimOpacity: number;
  borderColor: string;
  fadeMs: number;
}

const MANUAL_ZOOM_FACTOR = 1.8;
const PAGE_CROSSFADE_MS = 280;
const FAST_SNAP_MS = 180;
const CURTAIN_BLEED_PX = 3000;

const SpotlightCurtains: React.FC<{
  box: Box2D;
  natW: number;
  natH: number;
  dimOpacity: number;
  borderColor: string;
  opacity: number;
  transitionMs: number;
}> = ({box, natW, natH, dimOpacity, borderColor, opacity, transitionMs}) => {
  const pTop = (box[0] / 1000) * natH;
  const pLeft = (box[1] / 1000) * natW;
  const pBottom = (box[2] / 1000) * natH;
  const pRight = (box[3] / 1000) * natW;
  const pH = Math.max(1, pBottom - pTop);
  const pW = Math.max(1, pRight - pLeft);
  const dimBg = `rgba(9, 9, 13, ${dimOpacity.toFixed(2)})`;

  return (
    <div
      style={{
        opacity,
        transition:
          transitionMs > 0
            ? `opacity ${transitionMs}ms cubic-bezier(0.25, 0.85, 0.35, 1)`
            : 'none',
        willChange: transitionMs > 0 ? 'opacity' : 'auto',
      }}
      className="absolute inset-0 z-10 pointer-events-none"
    >
      <div
        style={{
          position: 'absolute',
          left: `${-CURTAIN_BLEED_PX}px`,
          right: `${-CURTAIN_BLEED_PX}px`,
          top: `${-CURTAIN_BLEED_PX}px`,
          height: `${(CURTAIN_BLEED_PX + pTop).toFixed(1)}px`,
          backgroundColor: dimBg,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: `${-CURTAIN_BLEED_PX}px`,
          right: `${-CURTAIN_BLEED_PX}px`,
          top: `${pBottom.toFixed(1)}px`,
          bottom: `${-CURTAIN_BLEED_PX}px`,
          backgroundColor: dimBg,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: `${-CURTAIN_BLEED_PX}px`,
          width: `${(CURTAIN_BLEED_PX + pLeft).toFixed(1)}px`,
          top: `${pTop.toFixed(1)}px`,
          height: `${pH.toFixed(1)}px`,
          backgroundColor: dimBg,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: `${pRight.toFixed(1)}px`,
          right: `${-CURTAIN_BLEED_PX}px`,
          top: `${pTop.toFixed(1)}px`,
          height: `${pH.toFixed(1)}px`,
          backgroundColor: dimBg,
        }}
      />
      <div
        style={{
          position: 'absolute',
          top: `${pTop.toFixed(1)}px`,
          left: `${pLeft.toFixed(1)}px`,
          width: `${pW.toFixed(1)}px`,
          height: `${pH.toFixed(1)}px`,
          border: `2px solid ${borderColor}`,
          borderRadius: '4px',
        }}
      />
    </div>
  );
};

export const CinemaZoomView: React.FC<CinemaZoomViewProps> = ({
  page,
  activePanelIndex,
  peekFullPage,
  panelSizeSettings,
  paddingMode,
  readingDirection,
  transitionStyle,
  transitionSpeed,
  resetZoomLabel,
  onNextPanel,
  onPrevPanel,
  onToggleHud,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<{time: number; x: number; y: number} | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);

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

  // Active displayed page layer (never mutates until incoming page finishes img.decode())
  const layerSeqRef = useRef<number>(1);
  const [displayedPage, setDisplayedPage] = useState<{
    layerKey: string;
    page: ComicPage;
    src: string;
    w: number;
    h: number;
    panelIndex: number;
  }>(() => {
    const cached = getCachedGpuPageAsset(page.dataUrl);
    return {
      layerKey: `p${page.index}_1`,
      page,
      src: cached?.url || page.dataUrl,
      w: cached?.width || page.width || 1200,
      h: cached?.height || page.height || 1800,
      panelIndex: activePanelIndex,
    };
  });

  // Immutable outgoing snapshot for zero-glitch page crossfade AND Soft Dissolve panel crossfade
  const [outgoingLayer, setOutgoingLayer] = useState<FrozenSnapshot | null>(
    null
  );
  const [crossfadeActive, setCrossfadeActive] = useState<boolean>(true);
  const crossfadeCleanupTimerRef = useRef<number | null>(null);
  const crossfadeRaf1Ref = useRef<number | null>(null);
  const crossfadeRaf2Ref = useRef<number | null>(null);

  const latestSnapshotRef = useRef<FrozenSnapshot | null>(null);
  const lastDisplayedPageIndexRef = useRef<number>(page.index);
  const lastDisplayedPanelKeyRef = useRef<string>(
    `${page.index}:${activePanelIndex}:${peekFullPage ? 1 : 0}`
  );

  // Dual-layer pure-GPU spotlight opacity crossfade (used ONLY in Cinema Glide & Page Context)
  const spotlightSeqRef = useRef<number>(1);
  const [incomingSpotlight, setIncomingSpotlight] =
    useState<SpotlightLayerState | null>(null);
  const [outgoingSpotlight, setOutgoingSpotlight] =
    useState<SpotlightLayerState | null>(null);
  const [spotlightFadeActive, setSpotlightFadeActive] = useState<boolean>(true);
  const spotlightCleanupTimerRef = useRef<number | null>(null);
  const spotlightRaf1Ref = useRef<number | null>(null);
  const spotlightRaf2Ref = useRef<number | null>(null);

  // Optional on-demand 1.8x manual zoom
  const [manualZoom, setManualZoom] = useState<{
    focusNatX: number;
    focusNatY: number;
  } | null>(null);
  const [isDraggingZoom, setIsDraggingZoom] = useState(false);

  const effectiveDurationMs =
    transitionStyle === 'fast_snap'
      ? FAST_SNAP_MS
      : TRANSITION_SPEED_MS[transitionSpeed] || 460;

  const effectiveDimOpacity =
    transitionStyle === 'page_context'
      ? Math.min(
          0.32,
          Math.max(0.16, (panelSizeSettings.spotlightDimOpacity / 100) * 0.42)
        )
      : panelSizeSettings.spotlightDimOpacity / 100;

  const effectiveBorderColor =
    transitionStyle === 'page_context'
      ? 'rgba(251, 191, 36, 0.34)'
      : 'rgba(251, 191, 36, 0.48)';

  const cancelAllCrossfadeTimers = () => {
    if (crossfadeCleanupTimerRef.current !== null) {
      window.clearTimeout(crossfadeCleanupTimerRef.current);
      crossfadeCleanupTimerRef.current = null;
    }
    if (crossfadeRaf1Ref.current !== null) {
      cancelAnimationFrame(crossfadeRaf1Ref.current);
      crossfadeRaf1Ref.current = null;
    }
    if (crossfadeRaf2Ref.current !== null) {
      cancelAnimationFrame(crossfadeRaf2Ref.current);
      crossfadeRaf2Ref.current = null;
    }
  };

  const cancelAllSpotlightTimers = () => {
    if (spotlightCleanupTimerRef.current !== null) {
      window.clearTimeout(spotlightCleanupTimerRef.current);
      spotlightCleanupTimerRef.current = null;
    }
    if (spotlightRaf1Ref.current !== null) {
      cancelAnimationFrame(spotlightRaf1Ref.current);
      spotlightRaf1Ref.current = null;
    }
    if (spotlightRaf2Ref.current !== null) {
      cancelAnimationFrame(spotlightRaf2Ref.current);
      spotlightRaf2Ref.current = null;
    }
  };

  useEffect(() => {
    setManualZoom(null);
    setIsDraggingZoom(false);
  }, [page.index, activePanelIndex, peekFullPage]);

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
      cancelAllCrossfadeTimers();
      cancelAllSpotlightTimers();
    };
  }, []);

  // Dual-layer zero-flash page buffer (frozen outgoing snapshot + decoded incoming) AND Soft Dissolve same-page crossfade
  useEffect(() => {
    let cancelled = false;
    const isPageChange = page.index !== lastDisplayedPageIndexRef.current;
    const panelKey = `${page.index}:${activePanelIndex}:${peekFullPage ? 1 : 0}`;
    const isPanelChange = panelKey !== lastDisplayedPanelKeyRef.current;

    const launchDualCrossfade = (
      nextSrc: string,
      nextW: number,
      nextH: number,
      fadeMs: number
    ) => {
      cancelAllCrossfadeTimers();
      cancelAllSpotlightTimers();
      setOutgoingSpotlight(null);

      // Freeze exact outgoing visual snapshot so old page NEVER receives the new transform!
      if (latestSnapshotRef.current) {
        setOutgoingLayer({
          ...latestSnapshotRef.current,
          fadeMs,
        });
      }

      const nextLayerKey = `p${page.index}_${++layerSeqRef.current}`;
      setCrossfadeActive(false);
      setDisplayedPage({
        layerKey: nextLayerKey,
        page,
        src: nextSrc,
        w: nextW,
        h: nextH,
        panelIndex: activePanelIndex,
      });
      lastDisplayedPageIndexRef.current = page.index;
      lastDisplayedPanelKeyRef.current = panelKey;

      // Double rAF guarantees the incoming DOM node mounts at opacity: 0 before starting the pure-opacity crossfade
      crossfadeRaf1Ref.current = requestAnimationFrame(() => {
        if (cancelled) return;
        crossfadeRaf2Ref.current = requestAnimationFrame(() => {
          if (cancelled) return;
          setCrossfadeActive(true);
        });
      });

      crossfadeCleanupTimerRef.current = window.setTimeout(() => {
        if (!cancelled) {
          setOutgoingLayer(null);
        }
      }, fadeMs + 40);
    };

    if (isPageChange) {
      // Keep outgoing page cleanly visible at opacity 1 while incoming page decodes via img.decode()!
      const cached = getCachedGpuPageAsset(page.dataUrl);
      if (cached) {
        launchDualCrossfade(
          cached.url,
          cached.width,
          cached.height,
          PAGE_CROSSFADE_MS
        );
      } else {
        getGpuOptimizedPageAsset(page.dataUrl)
          .then((asset) => {
            if (cancelled) return;
            launchDualCrossfade(
              asset.url,
              asset.width,
              asset.height,
              PAGE_CROSSFADE_MS
            );
          })
          .catch(() => {
            if (cancelled) return;
            launchDualCrossfade(
              page.dataUrl,
              page.width || 1200,
              page.height || 1800,
              PAGE_CROSSFADE_MS
            );
          });
      }
    } else if (
      isPanelChange &&
      transitionStyle === 'soft_dissolve' &&
      !peekFullPage
    ) {
      // Soft Dissolve: mount two stacked copies of the decoded page image and cross-dissolve simultaneously!
      const dissolveMs = Math.max(360, effectiveDurationMs);
      launchDualCrossfade(
        displayedPage.src,
        displayedPage.w,
        displayedPage.h,
        dissolveMs
      );
    } else {
      // Same page normal glide / fast snap / peek toggle / AI analysis arrived
      if (transitionStyle === 'fast_snap') {
        cancelAllCrossfadeTimers();
        setOutgoingLayer(null);
        setCrossfadeActive(true);
      }
      lastDisplayedPanelKeyRef.current = panelKey;
      setDisplayedPage((prev) => ({
        ...prev,
        page,
        panelIndex: activePanelIndex,
      }));
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, activePanelIndex, peekFullPage, transitionStyle]);

  const resolvedPanels: ResolvedPanel[] = useMemo(
    () =>
      resolveTextSafePanels(
        displayedPage.page.analysis,
        paddingMode,
        readingDirection
      ),
    [displayedPage.page.analysis, paddingMode, readingDirection]
  );

  // Step 0 (panelIndex < 0) OR Peek Full Page -> activePanel is undefined -> clean full page with ZERO mask!
  const activePanel: ResolvedPanel | undefined = useMemo(() => {
    if (
      peekFullPage ||
      displayedPage.panelIndex < 0 ||
      !displayedPage.page.analysis
    ) {
      return undefined;
    }
    const clamped = Math.min(
      displayedPage.panelIndex,
      resolvedPanels.length - 1
    );
    return resolvedPanels[clamped];
  }, [
    peekFullPage,
    displayedPage.panelIndex,
    displayedPage.page.analysis,
    resolvedPanels,
  ]);

  const camera = useMemo(
    () =>
      computeWholePanelCamera({
        panel: activePanel,
        totalPanelsOnPage: resolvedPanels.length,
        stageW: viewportMetrics.w,
        stageH: viewportMetrics.h,
        viewportW: viewportMetrics.w,
        viewportH: viewportMetrics.h,
        pageNaturalW: displayedPage.w,
        pageNaturalH: displayedPage.h,
        readingScale: panelSizeSettings.readingScale,
      }),
    [
      activePanel,
      resolvedPanels.length,
      viewportMetrics,
      displayedPage.w,
      displayedPage.h,
      panelSizeSettings.readingScale,
    ]
  );

  const natW = displayedPage.w;
  const natH = displayedPage.h;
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

  const showSpotlight = Boolean(!camera.isFullPage && activePanel && !peekFullPage);
  const currentSafeBox = showSpotlight && activePanel ? activePanel.safe_box : null;
  const currentSafeBoxKey = currentSafeBox ? currentSafeBox.join(',') : 'none';

  // Keep latest immutable snapshot ready before any page or Soft Dissolve switch
  latestSnapshotRef.current = {
    key: `snap_${displayedPage.layerKey}_${displayedPage.panelIndex}_${currentSafeBoxKey}`,
    src: displayedPage.src,
    w: natW,
    h: natH,
    transformStr,
    spotlightBox: currentSafeBox,
    dimOpacity: effectiveDimOpacity,
    borderColor: effectiveBorderColor,
    fadeMs: PAGE_CROSSFADE_MS,
  };

  // Spotlight mask sync:
  // - Cinema Glide & Page Context: dual-layer pure-GPU opacity crossfade
  // - Fast Snap & Soft Dissolve: single clean spotlight layer with ZERO overlapping timers!
  useEffect(() => {
    cancelAllSpotlightTimers();

    if (!currentSafeBox) {
      setOutgoingSpotlight(null);
      setIncomingSpotlight(null);
      setSpotlightFadeActive(true);
      return;
    }

    const useDualSpotlightFade =
      transitionStyle === 'cinema_glide' || transitionStyle === 'page_context';

    if (!useDualSpotlightFade || !incomingSpotlight) {
      setOutgoingSpotlight(null);
      setIncomingSpotlight({
        id: ++spotlightSeqRef.current,
        box: currentSafeBox,
      });
      setSpotlightFadeActive(true);
      return;
    }

    setOutgoingSpotlight(incomingSpotlight);
    setIncomingSpotlight({
      id: ++spotlightSeqRef.current,
      box: currentSafeBox,
    });
    setSpotlightFadeActive(false);

    spotlightRaf1Ref.current = requestAnimationFrame(() => {
      spotlightRaf2Ref.current = requestAnimationFrame(() => {
        setSpotlightFadeActive(true);
      });
    });

    const fadeDuration = Math.min(340, effectiveDurationMs);
    spotlightCleanupTimerRef.current = window.setTimeout(() => {
      setOutgoingSpotlight(null);
    }, fadeDuration + 30);

    return () => {
      cancelAllSpotlightTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSafeBoxKey, displayedPage.layerKey, transitionStyle]);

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

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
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

    if (e.touches.length === 1 && manualZoom) {
      const dx = e.touches[0].clientX - st.startX;
      const dy = e.touches[0].clientY - st.startY;
      if (Math.hypot(dx, dy) > 6) {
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
    const st = touchStateRef.current;
    touchStateRef.current = null;
    setIsDraggingZoom(false);
    if (!st || e.changedTouches.length === 0) return;
    if (st.pinchDist !== null || manualZoom) return;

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

  const cameraTransitionCss =
    isDraggingZoom ||
    Boolean(outgoingLayer) ||
    (transitionStyle === 'soft_dissolve' && !peekFullPage)
      ? 'none'
      : transitionStyle === 'fast_snap'
        ? `transform ${FAST_SNAP_MS}ms cubic-bezier(0.2, 0.9, 0.25, 1)`
        : `transform ${effectiveDurationMs}ms cubic-bezier(0.25, 0.85, 0.35, 1)`;

  const activeFadeMs = outgoingLayer?.fadeMs ?? PAGE_CROSSFADE_MS;
  const spotlightFadeDurationMs = Math.min(340, effectiveDurationMs);

  return (
    <div
      ref={containerRef}
      onClick={handleViewportClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 w-full h-[100dvh] bg-[#09090D] flex items-center justify-center overflow-hidden touch-none select-none cursor-pointer"
    >
      <div
        ref={stageRef}
        className="w-full h-full flex items-center justify-center overflow-hidden relative"
      >
        {/* FROZEN OUTGOING SNAPSHOT LAYER (never receives new page's transform; fades 1 -> 0 simultaneously) */}
        {outgoingLayer && (
          <div
            key={outgoingLayer.key}
            style={{
              opacity: crossfadeActive ? 0 : 1,
              transition: `opacity ${activeFadeMs}ms cubic-bezier(0.25, 0.85, 0.35, 1)`,
              willChange: 'opacity',
            }}
            className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none z-0"
          >
            <div
              style={{
                width: `${outgoingLayer.w}px`,
                height: `${outgoingLayer.h}px`,
                maxWidth: 'none',
                maxHeight: 'none',
                flexShrink: 0,
                transform: outgoingLayer.transformStr,
                transformOrigin: '50% 50%',
                transition: 'none',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                contain: 'layout style paint',
              }}
              className="relative"
            >
              <img
                src={outgoingLayer.src}
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                style={{
                  width: `${outgoingLayer.w}px`,
                  height: `${outgoingLayer.h}px`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }}
                className="block pointer-events-none select-none"
              />
              {outgoingLayer.spotlightBox && (
                <SpotlightCurtains
                  box={outgoingLayer.spotlightBox}
                  natW={outgoingLayer.w}
                  natH={outgoingLayer.h}
                  dimOpacity={outgoingLayer.dimOpacity}
                  borderColor={outgoingLayer.borderColor}
                  opacity={1}
                  transitionMs={0}
                />
              )}
            </div>
          </div>
        )}

        {/* ACTIVE INCOMING LAYER (fresh key on page change / Soft Dissolve -> mounts already at target transform, fades 0 -> 1!) */}
        <div
          key={displayedPage.layerKey}
          style={{
            opacity: outgoingLayer ? (crossfadeActive ? 1 : 0) : 1,
            transition: outgoingLayer
              ? `opacity ${activeFadeMs}ms cubic-bezier(0.25, 0.85, 0.35, 1)`
              : 'none',
            willChange: outgoingLayer ? 'opacity' : 'auto',
          }}
          className="absolute inset-0 flex items-center justify-center overflow-hidden z-10"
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
              transition: cameraTransitionCss,
              willChange: 'transform',
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              contain: 'layout style paint',
            }}
            className="relative"
          >
            <img
              src={displayedPage.src}
              alt={displayedPage.page.name}
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth && img.naturalHeight) {
                  setDisplayedPage((prev) =>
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

            {/* Spotlight masks: dual opacity crossfade for Cinema Glide / Page Context, single clean layer for Fast Snap / Soft Dissolve */}
            {outgoingSpotlight && (
              <SpotlightCurtains
                key={`out-${outgoingSpotlight.id}`}
                box={outgoingSpotlight.box}
                natW={natW}
                natH={natH}
                dimOpacity={effectiveDimOpacity}
                borderColor={effectiveBorderColor}
                opacity={spotlightFadeActive ? 0 : 1}
                transitionMs={spotlightFadeDurationMs}
              />
            )}

            {incomingSpotlight && (
              <SpotlightCurtains
                key={`in-${incomingSpotlight.id}`}
                box={incomingSpotlight.box}
                natW={natW}
                natH={natH}
                dimOpacity={effectiveDimOpacity}
                borderColor={effectiveBorderColor}
                opacity={
                  outgoingSpotlight ? (spotlightFadeActive ? 1 : 0) : 1
                }
                transitionMs={outgoingSpotlight ? spotlightFadeDurationMs : 0}
              />
            )}
          </div>
        </div>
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
          <span>{resetZoomLabel}</span>
        </button>
      )}
    </div>
  );
};
