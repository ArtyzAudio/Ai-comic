import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {
  Box2D,
  CinemaTransitionStyle,
  ComicPage,
  PaddingMode,
  PanelFocusMode,
  ReadingDirection,
  ResolvedPanel,
  TransitionSpeed,
} from '../types/comic';
import {resolveTextSafePanels} from '../services/panelGeometry';
import {ZoomNextIndicator} from './ZoomNextIndicator';
import {
  computePanelFocusStops,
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
  /** 0..M-1 = active dialogue-cluster focus stop inside an oversized panel */
  activeFocusIndex: number;
  /** True when user taps the subtle thumb-reachable Peek Full Page button */
  peekFullPage: boolean;
  /** Forces 100% zero-pan calm cross-dissolve on all transitions (Anti-Dizziness) */
  reduceMotion: boolean;
  /** 3-mode restraint-first focus engine ('smart' | 'simple' | 'close') */
  panelFocusMode: PanelFocusMode;
  showOversizedPanelOverview: boolean;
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

interface HighlightLayerState {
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
const SMART_DISSOLVE_MS = 320;
const FAST_SNAP_MS = 180;
const VEIL_BLEED_PX = 3000;

/**
 * Un-dimmed Active Panel Highlight rendered ON TOP of the Static Dark Veil using
 * pure GPU `clip-path: inset(...)` on a clone of the already-decoded page <img>.
 * ZERO geometry animation — ONLY pure GPU opacity fades!
 */
const ActivePanelHighlight: React.FC<{
  src: string;
  box: Box2D;
  natW: number;
  natH: number;
  borderColor: string;
  opacity: number;
  transitionMs: number;
  transitionDelayMs?: number;
  zIndex?: number;
}> = ({
  src,
  box,
  natW,
  natH,
  borderColor,
  opacity,
  transitionMs,
  transitionDelayMs = 0,
  zIndex = 20,
}) => {
  const topPct = box[0] / 10;
  const leftPct = box[1] / 10;
  const bottomPct = Math.max(0, 100 - box[2] / 10);
  const rightPct = Math.max(0, 100 - box[3] / 10);

  const pTop = (box[0] / 1000) * natH;
  const pLeft = (box[1] / 1000) * natW;
  const pW = Math.max(1, ((box[3] - box[1]) / 1000) * natW);
  const pH = Math.max(1, ((box[2] - box[0]) / 1000) * natH);

  return (
    <div
      style={{
        opacity,
        zIndex,
        transition:
          transitionMs > 0
            ? `opacity ${transitionMs}ms cubic-bezier(0.25, 0.85, 0.35, 1) ${transitionDelayMs}ms`
            : 'none',
        willChange: transitionMs > 0 ? 'opacity' : 'auto',
      }}
      className="absolute inset-0 pointer-events-none"
    >
      <img
        src={src}
        alt=""
        decoding="async"
        referrerPolicy="no-referrer"
        style={{
          width: `${natW}px`,
          height: `${natH}px`,
          maxWidth: 'none',
          maxHeight: 'none',
          clipPath: `inset(${topPct.toFixed(2)}% ${rightPct.toFixed(2)}% ${bottomPct.toFixed(2)}% ${leftPct.toFixed(2)}% round 4px)`,
          WebkitClipPath: `inset(${topPct.toFixed(2)}% ${rightPct.toFixed(2)}% ${bottomPct.toFixed(2)}% ${leftPct.toFixed(2)}% round 4px)`,
        }}
        className="block pointer-events-none select-none"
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
  activeFocusIndex,
  peekFullPage,
  reduceMotion,
  panelFocusMode,
  showOversizedPanelOverview,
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
    focusIndex: number;
  }>(() => {
    const cached = getCachedGpuPageAsset(page.dataUrl);
    return {
      layerKey: `p${page.index}_1`,
      page,
      src: cached?.url || page.dataUrl,
      w: cached?.width || page.width || 1200,
      h: cached?.height || page.height || 1800,
      panelIndex: activePanelIndex,
      focusIndex: activeFocusIndex,
    };
  });

  // Immutable outgoing snapshot for zero-glitch page crossfade AND anti-dizziness / Soft Dissolve crossfades
  const [outgoingLayer, setOutgoingLayer] = useState<FrozenSnapshot | null>(
    null
  );
  const [crossfadeActive, setCrossfadeActive] = useState<boolean>(true);
  const crossfadeCleanupTimerRef = useRef<number | null>(null);
  const crossfadeRaf1Ref = useRef<number | null>(null);
  const crossfadeRaf2Ref = useRef<number | null>(null);

  const latestSnapshotRef = useRef<FrozenSnapshot | null>(null);
  const lastCameraRef = useRef<{
    centerX: number;
    centerY: number;
    scale: number;
    isFullPage: boolean;
  } | null>(null);
  const lastDisplayedPageIndexRef = useRef<number>(page.index);
  const lastDisplayedPanelKeyRef = useRef<string>(
    `${page.index}:${activePanelIndex}:${activeFocusIndex}:${peekFullPage ? 1 : 0}`
  );

  // Dual pure-GPU highlight layers ON TOP of the Static Dark Veil (zero brightness strobe!)
  const highlightSeqRef = useRef<number>(1);
  const [incomingHighlight, setIncomingHighlight] =
    useState<HighlightLayerState | null>(null);
  const [outgoingHighlight, setOutgoingHighlight] =
    useState<HighlightLayerState | null>(null);
  const [highlightFadeActive, setHighlightFadeActive] = useState<boolean>(true);
  const highlightCleanupTimerRef = useRef<number | null>(null);
  const highlightRaf1Ref = useRef<number | null>(null);
  const highlightRaf2Ref = useRef<number | null>(null);

  // Optional on-demand 1.8x manual zoom
  const [manualZoom, setManualZoom] = useState<{
    focusNatX: number;
    focusNatY: number;
  } | null>(null);
  const [isDraggingZoom, setIsDraggingZoom] = useState(false);

  const effectiveDurationMs =
    transitionStyle === 'fast_snap'
      ? FAST_SNAP_MS
      : TRANSITION_SPEED_MS[transitionSpeed] || 420;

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

  const cancelAllHighlightTimers = () => {
    if (highlightCleanupTimerRef.current !== null) {
      window.clearTimeout(highlightCleanupTimerRef.current);
      highlightCleanupTimerRef.current = null;
    }
    if (highlightRaf1Ref.current !== null) {
      cancelAnimationFrame(highlightRaf1Ref.current);
      highlightRaf1Ref.current = null;
    }
    if (highlightRaf2Ref.current !== null) {
      cancelAnimationFrame(highlightRaf2Ref.current);
      highlightRaf2Ref.current = null;
    }
  };

  useEffect(() => {
    setManualZoom(null);
    setIsDraggingZoom(false);
  }, [page.index, activePanelIndex, activeFocusIndex, peekFullPage]);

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
      cancelAllHighlightTimers();
    };
  }, []);

  // Dual-layer zero-flash page buffer + Anti-Dizziness Smart Distance-Aware Crossfade
  useEffect(() => {
    let cancelled = false;
    const isPageChange = page.index !== lastDisplayedPageIndexRef.current;
    const panelKey = `${page.index}:${activePanelIndex}:${activeFocusIndex}:${peekFullPage ? 1 : 0}`;
    const isPanelChange = panelKey !== lastDisplayedPanelKeyRef.current;

    const launchDualCrossfade = (
      nextSrc: string,
      nextW: number,
      nextH: number,
      fadeMs: number
    ) => {
      cancelAllCrossfadeTimers();
      cancelAllHighlightTimers();
      setOutgoingHighlight(null);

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
        focusIndex: activeFocusIndex,
      });
      lastDisplayedPageIndexRef.current = page.index;
      lastDisplayedPanelKeyRef.current = panelKey;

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
    } else if (isPanelChange) {
      // Decide between calm GPU camera glide vs anti-dizziness pure-opacity cross-dissolve!
      let shouldDissolve =
        reduceMotion || (transitionStyle === 'soft_dissolve' && !peekFullPage);

      if (
        !shouldDissolve &&
        !peekFullPage &&
        (transitionStyle === 'cinema_glide' ||
          transitionStyle === 'page_context') &&
        lastCameraRef.current
      ) {
        // Compute target focus stop camera to measure screen-space jump distance & zoom delta
        const nextPanels = resolveTextSafePanels(
          page.analysis,
          paddingMode,
          readingDirection,
          {width: displayedPage.w, height: displayedPage.h}
        );
        const nextPanel =
          activePanelIndex >= 0 && page.analysis
            ? nextPanels[Math.min(activePanelIndex, nextPanels.length - 1)]
            : undefined;
        const nextStops = computePanelFocusStops({
          panel: nextPanel,
          allPanelsOnPage: nextPanels,
          totalPanelsOnPage: nextPanels.length,
          stageW: viewportMetrics.w,
          stageH: viewportMetrics.h,
          viewportW: viewportMetrics.w,
          viewportH: viewportMetrics.h,
          pageNaturalW: displayedPage.w,
          pageNaturalH: displayedPage.h,
          readingScale: panelSizeSettings.readingScale,
          readingDirection,
          panelFocusMode,
          showOversizedPanelOverview,
        });
        const nextCam =
          nextStops[Math.min(Math.max(0, activeFocusIndex), nextStops.length - 1)] ||
          nextStops[0];

        const prevCam = lastCameraRef.current;
        const avgScale = (prevCam.scale + nextCam.scale) / 2;
        const dxScreen =
          ((nextCam.centerX - prevCam.centerX) / 1000) *
          displayedPage.w *
          avgScale;
        const dyScreen =
          ((nextCam.centerY - prevCam.centerY) / 1000) *
          displayedPage.h *
          avgScale;
        const longSide = Math.max(220, Math.max(viewportMetrics.w, viewportMetrics.h));
        const deltaDist = Math.hypot(dxScreen, dyScreen) / longSide;
        const scaleRatio = nextCam.scale / Math.max(0.01, prevCam.scale);

        if (deltaDist >= 1.15 || scaleRatio < 0.62 || scaleRatio > 1.62) {
          shouldDissolve = true;
        }
      }

      if (shouldDissolve) {
        const dissolveMs =
          transitionStyle === 'soft_dissolve'
            ? Math.max(340, effectiveDurationMs)
            : SMART_DISSOLVE_MS;
        launchDualCrossfade(
          displayedPage.src,
          displayedPage.w,
          displayedPage.h,
          dissolveMs
        );
      } else {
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
          focusIndex: activeFocusIndex,
        }));
      }
    } else {
      setDisplayedPage((prev) => ({
        ...prev,
        page,
        panelIndex: activePanelIndex,
        focusIndex: activeFocusIndex,
      }));
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    page,
    activePanelIndex,
    activeFocusIndex,
    peekFullPage,
    transitionStyle,
    reduceMotion,
    panelFocusMode,
    showOversizedPanelOverview,
  ]);

  const resolvedPanels: ResolvedPanel[] = useMemo(
    () =>
      resolveTextSafePanels(
        displayedPage.page.analysis,
        paddingMode,
        readingDirection,
        {width: displayedPage.w, height: displayedPage.h}
      ),
    [
      displayedPage.page.analysis,
      paddingMode,
      readingDirection,
      displayedPage.w,
      displayedPage.h,
    ]
  );

  // Step 0 (panelIndex < 0) OR Peek Full Page -> activePanel is undefined -> clean full page with ZERO veil!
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
        pageNaturalW: displayedPage.w,
        pageNaturalH: displayedPage.h,
        readingScale: panelSizeSettings.readingScale,
        readingDirection,
        panelFocusMode,
        showOversizedPanelOverview,
      }),
    [
      activePanel,
      resolvedPanels,
      viewportMetrics,
      displayedPage.w,
      displayedPage.h,
      panelSizeSettings.readingScale,
      readingDirection,
      panelFocusMode,
      showOversizedPanelOverview,
    ]
  );

  const activeFocusStopIndex = Math.min(
    Math.max(0, displayedPage.focusIndex),
    Math.max(0, focusStops.length - 1)
  );
  const camera = focusStops[activeFocusStopIndex] || focusStops[0];

  const natW = displayedPage.w;
  const natH = displayedPage.h;
  const baseFocusX = (camera.centerX / 1000) * natW;
  const baseFocusY = (camera.centerY / 1000) * natH;

  const activeScale = manualZoom
    ? camera.scale * MANUAL_ZOOM_FACTOR
    : camera.scale;
  const activeFocusX = manualZoom ? manualZoom.focusNatX : baseFocusX;
  const activeFocusY = manualZoom ? manualZoom.focusNatY : baseFocusY;

  const indicatorBox: Box2D =
    activePanel && !camera.isFullPage ? activePanel.safe_box : [0, 0, 1000, 1000];
  const indNatCx = (((indicatorBox[1] + indicatorBox[3]) / 2) / 1000) * natW;
  const indNatBottomY = (indicatorBox[2] / 1000) * natH;
  const indScreenCx =
    viewportMetrics.w / 2 + activeScale * (indNatCx - activeFocusX);
  const indScreenBottomY =
    viewportMetrics.h / 2 + activeScale * (indNatBottomY - activeFocusY);
  const indPillLeft = Math.min(
    Math.max(48, indScreenCx),
    Math.max(48, viewportMetrics.w - 48)
  );
  const indPillTop = Math.min(
    Math.max(24, indScreenBottomY + 8),
    Math.max(24, viewportMetrics.h - 36)
  );

  const tx = natW / 2 - activeFocusX;
  const ty = natH / 2 - activeFocusY;
  const transformStr = `scale(${activeScale.toFixed(4)}) translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0px)`;

  const showSpotlight = Boolean(
    !camera.isFullPage && activePanel && !peekFullPage
  );
  const currentSafeBox =
    showSpotlight && activePanel ? activePanel.safe_box : null;
  const currentSafeBoxKey = currentSafeBox ? currentSafeBox.join(',') : 'none';

  // Record latest camera & frozen visual snapshot for anti-dizziness distance check and crossfades
  lastCameraRef.current = {
    centerX: camera.centerX,
    centerY: camera.centerY,
    scale: camera.scale,
    isFullPage: camera.isFullPage,
  };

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

  // Pure-GPU Active Panel Highlight transitions ON TOP of the Static Dark Veil (ZERO brightness flash!)
  useEffect(() => {
    cancelAllHighlightTimers();

    if (!currentSafeBox) {
      setOutgoingHighlight(null);
      setIncomingHighlight(null);
      setHighlightFadeActive(true);
      return;
    }

    const useSmoothHighlightFade =
      (transitionStyle === 'cinema_glide' ||
        transitionStyle === 'page_context') &&
      !outgoingLayer;

    if (!useSmoothHighlightFade || !incomingHighlight) {
      setOutgoingHighlight(null);
      setIncomingHighlight({
        id: ++highlightSeqRef.current,
        box: currentSafeBox,
      });
      setHighlightFadeActive(true);
      return;
    }

    setOutgoingHighlight(incomingHighlight);
    setIncomingHighlight({
      id: ++highlightSeqRef.current,
      box: currentSafeBox,
    });
    setHighlightFadeActive(false);

    highlightRaf1Ref.current = requestAnimationFrame(() => {
      highlightRaf2Ref.current = requestAnimationFrame(() => {
        setHighlightFadeActive(true);
      });
    });

    const fadeDuration = Math.min(320, effectiveDurationMs);
    highlightCleanupTimerRef.current = window.setTimeout(() => {
      setOutgoingHighlight(null);
    }, fadeDuration * 2 + 30);

    return () => {
      cancelAllHighlightTimers();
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
    reduceMotion ||
    (transitionStyle === 'soft_dissolve' && !peekFullPage)
      ? 'none'
      : transitionStyle === 'fast_snap'
        ? `transform ${FAST_SNAP_MS}ms cubic-bezier(0.2, 0.9, 0.25, 1)`
        : `transform ${effectiveDurationMs}ms cubic-bezier(0.25, 0.85, 0.35, 1)`;

  const activeFadeMs = outgoingLayer?.fadeMs ?? PAGE_CROSSFADE_MS;
  const highlightFadeDurationMs = Math.min(320, effectiveDurationMs);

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
        {/* FROZEN OUTGOING SNAPSHOT LAYER: stays SOLID opacity:1 underneath so total opacity is always 1.000 (ZERO dim flash!) */}
        {outgoingLayer && (
          <div
            key={outgoingLayer.key}
            style={{
              opacity: 1,
              transition: 'none',
              zIndex: 1,
            }}
            className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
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
                <>
                  <div
                    style={{
                      position: 'absolute',
                      inset: `${-VEIL_BLEED_PX}px`,
                      backgroundColor: `rgba(9, 9, 13, ${outgoingLayer.dimOpacity.toFixed(2)})`,
                    }}
                    className="z-10 pointer-events-none"
                  />
                  <ActivePanelHighlight
                    src={outgoingLayer.src}
                    box={outgoingLayer.spotlightBox}
                    natW={outgoingLayer.w}
                    natH={outgoingLayer.h}
                    borderColor={outgoingLayer.borderColor}
                    opacity={1}
                    transitionMs={0}
                  />
                </>
              )}
            </div>
          </div>
        )}

        {/* ACTIVE INCOMING LAYER: Base Page + STATIC Dark Veil + Un-Dimmed Active Panel Highlights */}
        <div
          key={displayedPage.layerKey}
          style={{
            opacity: outgoingLayer ? (crossfadeActive ? 1 : 0) : 1,
            zIndex: 2,
            transition: outgoingLayer
              ? `opacity ${activeFadeMs}ms cubic-bezier(0.25, 0.85, 0.35, 1)`
              : 'none',
            willChange: outgoingLayer ? 'opacity' : 'auto',
          }}
          className="absolute inset-0 flex items-center justify-center overflow-hidden"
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
            {/* 1. Base Full Comic Page */}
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

            {/* 2. STATIC DARK VEIL: Stays 100% solid during panel transitions -> ZERO brightness flash! */}
            <div
              style={{
                position: 'absolute',
                inset: `${-VEIL_BLEED_PX}px`,
                backgroundColor: `rgba(9, 9, 13, ${effectiveDimOpacity.toFixed(2)})`,
                opacity: showSpotlight ? 1 : 0,
                transition: 'opacity 220ms ease-out',
              }}
              className="z-10 pointer-events-none"
            />

            {/* 3. Un-dimmed Active Panel Highlights ON TOP of Static Dark Veil (incoming fades 0->1 first, outgoing stays 1 then fades 1->0 -> ZERO dim dip!) */}
            {outgoingHighlight && (
              <ActivePanelHighlight
                key={`out-${outgoingHighlight.id}`}
                src={displayedPage.src}
                box={outgoingHighlight.box}
                natW={natW}
                natH={natH}
                borderColor={effectiveBorderColor}
                opacity={highlightFadeActive ? 0 : 1}
                transitionMs={highlightFadeDurationMs}
                transitionDelayMs={highlightFadeDurationMs}
                zIndex={20}
              />
            )}

            {incomingHighlight && (
              <ActivePanelHighlight
                key={`in-${incomingHighlight.id}`}
                src={displayedPage.src}
                box={incomingHighlight.box}
                natW={natW}
                natH={natH}
                borderColor={effectiveBorderColor}
                opacity={
                  outgoingHighlight ? (highlightFadeActive ? 1 : 0) : 1
                }
                transitionMs={outgoingHighlight ? highlightFadeDurationMs : 0}
                transitionDelayMs={0}
                zIndex={21}
              />
            )}
          </div>
        </div>
      </div>

      {/* Centered minimal icon-only zoom indicator at bottom edge of active panel */}
      {!peekFullPage && !manualZoom && (
        <ZoomNextIndicator
          totalStops={focusStops.length}
          activeStopIndex={activeFocusStopIndex}
          isPageOverview={
            displayedPage.panelIndex < 0 && resolvedPanels.length > 1
          }
          className="fixed z-20"
          style={{
            left: `${indPillLeft.toFixed(1)}px`,
            top: `${indPillTop.toFixed(1)}px`,
            transform: 'translateX(-50%)',
          }}
        />
      )}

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
