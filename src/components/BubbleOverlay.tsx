import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {ComicBubble} from '../types/comic';

interface BubbleOverlayProps {
  bubble: ComicBubble;
  /** Original normalized box position relative to parent image/panel frame in percentage (0..100) */
  topPct: number;
  leftPct: number;
  widthPct: number;
  heightPct: number;
  isActive?: boolean;
  /** True by default: shows Russian translation overlay; false when peeking EN */
  showTranslation: boolean;
  fontScaleMultiplier: number;
  onSelectBubble?: (bubble: ComicBubble) => void;
}

/**
 * Normalizes Russian text so speech/thought bubbles use clean, readable sentence case
 * instead of cramped ALL-CAPS, while titles/SFX keep bold uppercase.
 */
export function formatComicRussianText(bubble: ComicBubble): string {
  const raw = (bubble.russian_text || bubble.original_text || '').trim();
  if (!raw) return '';

  const shouldBeUppercase =
    bubble.type === 'title' ||
    bubble.type === 'sfx' ||
    bubble.style === 'shout';

  if (shouldBeUppercase) {
    return raw.toUpperCase();
  }

  // If the AI returned an all-caps string for normal speech/thought/narration, convert to natural sentence case
  const letters = raw.replace(/[^а-яА-ЯёЁa-zA-Z]/g, '');
  const upperLetters = raw.replace(/[^А-ЯЁA-Z]/g, '');
  if (letters.length > 4 && upperLetters.length / letters.length > 0.8) {
    const lower = raw.toLowerCase();
    return lower.replace(/(^\s*[а-яёa-z]|[.!?…]\s+[а-яёa-z])/g, (match) =>
      match.toUpperCase()
    );
  }

  return raw;
}

export const BubbleOverlay: React.FC<BubbleOverlayProps> = ({
  bubble,
  topPct,
  leftPct,
  widthPct,
  heightPct,
  isActive = false,
  showTranslation,
  fontScaleMultiplier,
  onSelectBubble,
}) => {
  const [isHoldingPeek, setIsHoldingPeek] = useState(false);
  const holdTimerRef = useRef<number | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [fontSizePx, setFontSizePx] = useState<number>(12);

  const formattedText = formatComicRussianText(bubble);

  // Allow the bubble box to expand gently (up to 1.36x width / 1.38x height, clamped inside page edges 1%..99%)
  // so Russian text fits comfortably without clipping a single letter.
  const charLen = formattedText.length;
  const expandFactorW = charLen > 45 ? 1.35 : charLen > 22 ? 1.22 : 1.1;
  const expandFactorH = charLen > 45 ? 1.35 : charLen > 22 ? 1.2 : 1.08;

  const expandedW = Math.min(96, Math.max(widthPct, widthPct * expandFactorW));
  const expandedH = Math.min(96, Math.max(heightPct, heightPct * expandFactorH));

  const centerX = leftPct + widthPct / 2;
  const centerY = topPct + heightPct / 2;

  const finalLeft = Math.max(1, Math.min(99 - expandedW, centerX - expandedW / 2));
  const finalTop = Math.max(1, Math.min(99 - expandedH, centerY - expandedH / 2));

  // Dynamically calculate auto-fit font size so 100% of the text always fits inside the bubble without cutting off
  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;

    const fitText = () => {
      const parent = el.parentElement;
      if (!parent) return;
      const parentRect = parent.getBoundingClientRect();
      if (parentRect.width <= 10 || parentRect.height <= 10) return;

      const availW = Math.max(28, (expandedW / 100) * parentRect.width - 10);
      const availH = Math.max(18, (expandedH / 100) * parentRect.height - 6);

      const area = availW * availH;
      const count = Math.max(1, formattedText.length);
      let candidate = Math.sqrt((area * 0.56) / count) * fontScaleMultiplier;

      const maxAllowed = Math.min(22, availH * 0.65);
      const minAllowed = 6.5;
      candidate = Math.max(minAllowed, Math.min(maxAllowed, candidate));

      // Apply candidate and step down if content height exceeds availH
      el.style.fontSize = `${candidate}px`;
      let safety = 0;
      while (
        (el.scrollHeight > availH + 4 || el.scrollWidth > availW + 6) &&
        candidate > minAllowed &&
        safety < 14
      ) {
        candidate = Math.max(minAllowed, candidate * 0.9);
        el.style.fontSize = `${candidate}px`;
        safety++;
      }

      setFontSizePx(candidate);
    };

    fitText();
    const observer = new ResizeObserver(fitText);
    if (el.parentElement) {
      observer.observe(el.parentElement);
    }
    return () => observer.disconnect();
  }, [formattedText, expandedW, expandedH, fontScaleMultiplier]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setIsHoldingPeek(false);
  };

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
    };
  }, []);

  if (!formattedText) return null;

  const isVisible = showTranslation && !isHoldingPeek;

  const isWarmYellowBox =
    bubble.type === 'narration' ||
    bubble.type === 'title' ||
    bubble.style === 'caption';
  const isSfx = bubble.type === 'sfx';
  const isUppercaseStyle =
    bubble.type === 'title' ||
    bubble.type === 'sfx' ||
    bubble.style === 'shout';

  return (
    <div
      ref={bubbleRef}
      style={{
        top: `${finalTop}%`,
        left: `${finalLeft}%`,
        minWidth: `${widthPct}%`,
        minHeight: `${heightPct}%`,
        maxWidth: `${expandedW}%`,
        width: `${expandedW}%`,
        fontSize: `${fontSizePx}px`,
        lineHeight: 1.14,
        backgroundColor: isWarmYellowBox || isSfx ? '#FFE46B' : '#FFFFFF',
        color: '#111111',
        border: isActive ? '2.5px solid #F59E0B' : '2px solid #111111',
        borderRadius: isWarmYellowBox ? '6px' : '14px',
        padding: '3px 6px',
        boxShadow: isActive
          ? '0 0 0 3px rgba(245, 158, 11, 0.45), 0 6px 16px rgba(0,0,0,0.45)'
          : '0 2px 6px rgba(0,0,0,0.28)',
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        holdTimerRef.current = window.setTimeout(() => {
          setIsHoldingPeek(true);
        }, 180);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        clearHoldTimer();
      }}
      onPointerLeave={clearHoldTimer}
      onPointerCancel={clearHoldTimer}
      onClick={(e) => {
        e.stopPropagation();
        onSelectBubble?.(bubble);
      }}
      title="Нажмите для чтения в карточке · Удерживайте для просмотра оригинала (EN)"
      className={`absolute flex items-center justify-center text-center select-none cursor-pointer transition-opacity duration-150 ${
        isActive ? 'z-30' : 'z-20'
      } ${isVisible ? 'opacity-100' : 'opacity-0'}`}
    >
      <span
        lang="ru"
        className={`font-comic font-bold w-full break-words ${
          isUppercaseStyle ? 'uppercase tracking-wide font-extrabold' : ''
        } ${bubble.type === 'thought' ? 'italic' : ''}`}
      >
        {formattedText}
      </span>
    </div>
  );
};
