import React from 'react';
import {ChevronRight, ZoomIn} from 'lucide-react';

interface ZoomNextIndicatorProps {
  /** Total focus stops on the active panel (including overview if prepended) */
  totalStops: number;
  /** Current 0-based focus stop index inside the active panel */
  activeStopIndex: number;
  /** True when currently on Step 0 (Full Page Overview before Panel 1) */
  isPageOverview?: boolean;
  /** Inline positioning style (e.g. left/top for CinemaZoomView or bottom/left for stage frames) */
  style?: React.CSSProperties;
  className?: string;
}

/**
 * Minimal, semi-transparent, icon-only zoom indicator centered at the bottom edge of the active panel.
 * Renders ZERO text words — only ZoomIn icon, optional step dots, and ChevronRight.
 * Automatically hidden on the final zoomed step or normal 1-step panels.
 */
export const ZoomNextIndicator: React.FC<ZoomNextIndicatorProps> = ({
  totalStops,
  activeStopIndex,
  isPageOverview = false,
  style,
  className = '',
}) => {
  const showForPageOverview = isPageOverview;
  const showForPanelStops = totalStops > 1 && activeStopIndex < totalStops - 1;

  if (!showForPageOverview && !showForPanelStops) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      style={style}
      className={`px-2.5 py-1 rounded-full bg-black/45 border border-white/15 opacity-55 flex items-center gap-1.5 pointer-events-none select-none transition-opacity duration-200 ${className}`}
    >
      <ZoomIn className="w-[13px] h-[13px] text-amber-300/90 shrink-0" />
      {showForPanelStops && (
        <span className="flex items-center gap-1">
          {Array.from({length: totalStops}, (_, idx) => (
            <span
              key={idx}
              className={`w-1.5 h-1.5 rounded-full ${
                idx === activeStopIndex ? 'bg-amber-300/90' : 'bg-white/30'
              }`}
            />
          ))}
        </span>
      )}
      <ChevronRight className="w-[11px] h-[11px] text-white/60 shrink-0" />
    </div>
  );
};
