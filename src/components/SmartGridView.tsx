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
  getPageNaturalDimensions,
  type CroppedPanelResult,
} from '../services/panelCropper';
import {BubbleOverlay} from './BubbleOverlay';
import {RefreshCw} from 'lucide-react';

interface SmartGridViewProps {
  pages: ComicPage[];
  /** Explicit jump anchor triggered by page slider or Prev/Next buttons */
  anchorPageIndex: number;
  jumpNonce: number;
  maxPanelFill: number;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  betaTranslationEnabled: boolean;
  fontScaleMultiplier: number;
  onVisiblePageChange: (pageIndex: number) => void;
  onToggleHud: () => void;
}

interface GridPanelItemProps {
  page: ComicPage;
  panel: ResolvedPanel;
  isNarrowSingle?: boolean;
  isSingleRow?: boolean;
  maxPanelFill: number;
  betaTranslationEnabled: boolean;
  fontScaleMultiplier: number;
}

const GridPanelCard: React.FC<GridPanelItemProps> = ({
  page,
  panel,
  isNarrowSingle = false,
  isSingleRow = false,
  maxPanelFill,
  betaTranslationEnabled,
  fontScaleMultiplier,
}) => {
  const [cropped, setCropped] = useState<CroppedPanelResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    cropPanelFromHighResPage(page.dataUrl, panel.safe_box)
      .then((res) => {
        if (!cancelled) setCropped(res);
      })
      .catch(() => {
        if (!cancelled) {
          setCropped({
            url: page.dataUrl,
            width: 900,
            height: 1350,
            aspect: 2 / 3,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [page.dataUrl, panel.safe_box]);

  const [pYmin, pXmin, pYmax, pXmax] = panel.safe_box;
  const panelW = Math.max(20, pXmax - pXmin);
  const panelH = Math.max(20, pYmax - pYmin);

  const translatedBubbles: ComicBubble[] = useMemo(() => {
    if (!betaTranslationEnabled) return [];
    return panel.text_boxes
      .filter((tb) => Boolean(tb.russian_text))
      .map((tb, i) => ({
        id: tb.id,
        panel_id: panel.id,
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
  }, [betaTranslationEnabled, panel]);

  const maxCardHeightVh = Math.round(
    Math.max(40, Math.min(88, maxPanelFill))
  );
  const narrowCapPx = Math.round(520 * (maxPanelFill / 58));
  const singleRowStyle: React.CSSProperties | undefined = isSingleRow
    ? {
        maxWidth: isNarrowSingle
          ? `${narrowCapPx}px`
          : `${Math.min(96, Math.round(maxPanelFill * 1.38))}%`,
      }
    : undefined;

  return (
    <div
      style={singleRowStyle}
      className={`w-full flex items-center justify-center rounded-xl border border-white/[0.08] bg-[#101015] p-1 shadow-xl overflow-hidden transition-all duration-150 ${
        isSingleRow ? 'mx-auto' : ''
      }`}
    >
      {cropped ? (
        <div
          style={{
            aspectRatio: `${cropped.width} / ${cropped.height}`,
            maxHeight: `${maxCardHeightVh}dvh`,
          }}
          className="relative max-w-full flex items-center justify-center rounded-lg overflow-hidden bg-[#101015]"
        >
          <img
            src={cropped.url}
            alt={`${page.name} — Кадр ${panel.index + 1}`}
            decoding="async"
            referrerPolicy="no-referrer"
            style={{maxHeight: `${maxCardHeightVh}dvh`}}
            className="max-w-full w-auto h-auto block object-contain bg-[#101015] select-none pointer-events-none"
          />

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
        <div className="w-full h-52 animate-pulse bg-[#14141C] rounded-lg" />
      )}
    </div>
  );
};

interface SmartGridPageSectionProps {
  page: ComicPage;
  maxPanelFill: number;
  paddingMode: PaddingMode;
  readingDirection: ReadingDirection;
  betaTranslationEnabled: boolean;
  fontScaleMultiplier: number;
  registerPageRef: (pageIndex: number, el: HTMLElement | null) => void;
}

const SmartGridPageSection: React.FC<SmartGridPageSectionProps> = ({
  page,
  maxPanelFill,
  paddingMode,
  readingDirection,
  betaTranslationEnabled,
  fontScaleMultiplier,
  registerPageRef,
}) => {
  const [pageAspect, setPageAspect] = useState<number>(2 / 3);

  useEffect(() => {
    let cancelled = false;
    getPageNaturalDimensions(page.dataUrl)
      .then((dims) => {
        if (!cancelled) setPageAspect(dims.aspect);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [page.dataUrl]);

  const resolvedPanels = useMemo(
    () => resolveTextSafePanels(page.analysis, paddingMode, readingDirection),
    [page.analysis, paddingMode, readingDirection]
  );

  /**
   * Balanced Dark Tablet Grid Row Builder:
   * - Narrow panels (panelWidth < 55% of pageWidth, or aspect < 1.15) NEVER stretch to 100% full width.
   * - Consecutive narrow panels automatically pair 2 side-by-side.
   * - Standalone narrow single panels render centered with max-w-[560px].
   * - Every panel card height is capped cleanly at max-h-[75dvh].
   */
  const rows = useMemo(() => {
    const result: Array<{
      type: 'single' | 'pair';
      panels: ResolvedPanel[];
      isNarrowSingle?: boolean;
    }> = [];
    let i = 0;

    const getPanelWidthNorm = (p: ResolvedPanel) =>
      Math.max(10, p.safe_box[3] - p.safe_box[1]);

    const getPanelAspect = (p: ResolvedPanel) => {
      const wNorm = getPanelWidthNorm(p);
      const hNorm = Math.max(10, p.safe_box[2] - p.safe_box[0]);
      return (wNorm / hNorm) * pageAspect;
    };

    const isNarrowPanel = (p: ResolvedPanel) => {
      if (p.is_splash || resolvedPanels.length <= 1) return false;
      const wNorm = getPanelWidthNorm(p);
      return wNorm < 550 || getPanelAspect(p) < 1.12;
    };

    while (i < resolvedPanels.length) {
      const current = resolvedPanels[i];
      const currentNarrow = isNarrowPanel(current);

      if (currentNarrow && i + 1 < resolvedPanels.length) {
        const next = resolvedPanels[i + 1];
        if (isNarrowPanel(next)) {
          const pair =
            readingDirection === 'rtl' ? [next, current] : [current, next];
          result.push({type: 'pair', panels: pair});
          i += 2;
          continue;
        }
      }

      const isNarrowSingle =
        !current.is_splash &&
        resolvedPanels.length > 1 &&
        getPanelWidthNorm(current) < 550;

      result.push({
        type: 'single',
        panels: [current],
        isNarrowSingle,
      });
      i += 1;
    }

    return result;
  }, [resolvedPanels, pageAspect, readingDirection]);

  const isAnalyzed = Boolean(page.analysis);

  return (
    <section
      ref={(el) => registerPageRef(page.index, el)}
      data-page-index={page.index}
      className="space-y-2.5"
    >
      {/* Subtle minimal page divider pill */}
      <div className="flex items-center justify-center py-1">
        <span className="px-2.5 py-0.5 rounded-full bg-white/5 border border-white/[0.08] text-[11px] font-mono-num font-semibold text-slate-400">
          Стр. {page.index + 1}
        </span>
      </div>

      {!isAnalyzed ? (
        <div className="relative w-full flex items-center justify-center rounded-xl border border-white/[0.08] bg-[#101015] p-1 shadow-xl">
          <img
            src={page.dataUrl}
            alt={page.name}
            decoding="async"
            referrerPolicy="no-referrer"
            className="max-h-[75dvh] max-w-full w-auto h-auto block object-contain rounded-lg bg-[#101015] select-none pointer-events-none"
          />
          <div className="absolute top-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#09090D]/90 backdrop-blur-md border border-amber-400/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 shadow-lg whitespace-nowrap">
            <RefreshCw className="w-3 h-3 animate-spin" />
            <span>Разбираем кадры стр. {page.index + 1}...</span>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row, rowIdx) =>
            row.type === 'pair' ? (
              <div
                key={`${page.index}_row_${rowIdx}`}
                className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-stretch"
              >
                {row.panels.map((panel) => (
                  <GridPanelCard
                    key={`${page.index}_${panel.id}`}
                    page={page}
                    panel={panel}
                    isSingleRow={false}
                    maxPanelFill={maxPanelFill}
                    betaTranslationEnabled={betaTranslationEnabled}
                    fontScaleMultiplier={fontScaleMultiplier}
                  />
                ))}
              </div>
            ) : (
              <div key={`${page.index}_row_${rowIdx}`} className="w-full">
                <GridPanelCard
                  page={page}
                  panel={row.panels[0]}
                  isNarrowSingle={row.isNarrowSingle}
                  isSingleRow={true}
                  maxPanelFill={maxPanelFill}
                  betaTranslationEnabled={betaTranslationEnabled}
                  fontScaleMultiplier={fontScaleMultiplier}
                />
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
};

export const SmartGridView: React.FC<SmartGridViewProps> = ({
  pages,
  anchorPageIndex,
  jumpNonce,
  maxPanelFill,
  paddingMode,
  readingDirection,
  betaTranslationEnabled,
  fontScaleMultiplier,
  onVisiblePageChange,
  onToggleHud,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLElement>>(new Map());

  const [windowRange, setWindowRange] = useState<{start: number; end: number}>({
    start: anchorPageIndex,
    end: Math.min(pages.length - 1, anchorPageIndex + 1),
  });

  useEffect(() => {
    setWindowRange({
      start: anchorPageIndex,
      end: Math.min(pages.length - 1, anchorPageIndex + 1),
    });
    if (scrollRef.current) {
      scrollRef.current.scrollTo({top: 0, behavior: 'auto'});
    }
  }, [anchorPageIndex, jumpNonce, pages.length]);

  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setWindowRange((prev) => {
            if (prev.end >= pages.length - 1) return prev;
            return {
              start: prev.start,
              end: Math.min(pages.length - 1, prev.end + 1),
            };
          });
        }
      },
      {root, rootMargin: '600px 0px'}
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [pages.length]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number(
              (entry.target as HTMLElement).dataset.pageIndex ?? -1
            );
            if (idx >= 0) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx >= 0) {
          onVisiblePageChange(bestIdx);
        }
      },
      {root, threshold: [0.15, 0.35, 0.6]}
    );

    pageRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [windowRange, onVisiblePageChange]);

  const registerPageRef = (idx: number, el: HTMLElement | null) => {
    if (el) {
      pageRefs.current.set(idx, el);
    } else {
      pageRefs.current.delete(idx);
    }
  };

  const renderedPages = useMemo(() => {
    const list: ComicPage[] = [];
    for (
      let i = windowRange.start;
      i <= Math.min(pages.length - 1, windowRange.end);
      i++
    ) {
      if (pages[i]) list.push(pages[i]);
    }
    return list;
  }, [pages, windowRange]);

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    if (relX >= 0.2 && relX <= 0.8) {
      onToggleHud();
    }
  };

  return (
    <div
      ref={scrollRef}
      onClick={handleContainerClick}
      className="fixed inset-0 w-full h-full overflow-y-auto overflow-x-hidden bg-[#09090D] px-2.5 sm:px-5 pt-12 pb-20 cursor-pointer"
    >
      <div className="max-w-4xl mx-auto space-y-5">
        {windowRange.start > 0 && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setWindowRange((prev) => ({
                  start: Math.max(0, prev.start - 1),
                  end: prev.end,
                }));
              }}
              className="px-4 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/[0.08] text-xs font-semibold text-slate-300 cursor-pointer"
            >
              ↑ Показать предыдущую страницу ({windowRange.start})
            </button>
          </div>
        )}

        {renderedPages.map((p) => (
          <SmartGridPageSection
            key={p.index}
            page={p}
            maxPanelFill={maxPanelFill}
            paddingMode={paddingMode}
            readingDirection={readingDirection}
            betaTranslationEnabled={betaTranslationEnabled}
            fontScaleMultiplier={fontScaleMultiplier}
            registerPageRef={registerPageRef}
          />
        ))}

        {/* Seamless Scroll Sentinel */}
        <div ref={sentinelRef} className="h-10 flex items-center justify-center">
          {windowRange.end >= pages.length - 1 && (
            <span className="text-xs text-slate-500 font-medium">
              Конец выпуска
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
