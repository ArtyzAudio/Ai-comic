export type BubbleType = 'speech' | 'thought' | 'narration' | 'sfx' | 'title';
export type BubbleStyle = 'normal' | 'shout' | 'whisper' | 'caption';
export type TextBoxKind = 'bubble' | 'caption' | 'title';
export type ReadingMode =
  | 'cinema_zoom'
  | 'tablet_pro'
  | 'smart_grid'
  | 'soft_stage'
  | 'full_page';
export type CinemaTransitionStyle =
  | 'cinema_glide'
  | 'page_context'
  | 'soft_dissolve'
  | 'fast_snap';
export type TransitionSpeed = 'calm' | 'smooth' | 'fast';
export type ThumbButtonSide = 'right' | 'left' | 'off';
export type ReadingDirection = 'ltr' | 'rtl';
export type PaddingMode = 'normal' | 'extra';
export type PanelFocusMode = 'smart' | 'simple' | 'close';

export type Box2D = [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized 0..1000

export interface TextBox {
  id: string;
  box_2d: Box2D;
  kind: TextBoxKind;
  original_text?: string;
  russian_text?: string;
  speaker?: string;
}

export type LayoutType =
  | 'single_standard'
  | 'spread_left_then_right'
  | 'spread_across_gutter'
  | 'complex_custom';

export interface ComicPanel {
  id: string;
  /** Normalized [ymin, xmin, ymax, xmax] in range 0..1000 */
  box_2d: Box2D;
  /** IDs of text_boxes belonging to this panel */
  text_ids?: string[];
  /** Concise 6–12 word summary of the panel's dialogue/action beat */
  story_beat?: string;
  /** True if synthesized during client-side orphan caption recovery */
  is_orphan_caption?: boolean;
}

export interface ComicBubble {
  id: string;
  panel_id: string;
  order: number;
  type: BubbleType;
  box_2d: Box2D;
  speaker?: string;
  original_text: string;
  russian_text: string;
  style: BubbleStyle;
}

export interface ResolvedPanel {
  id: string;
  index: number;
  /** Original AI panel frame */
  raw_box: Box2D;
  /** Text-safe expanded & padded box guaranteed not to clip bubbles or gutter captions */
  safe_box: Box2D;
  /** All text boxes enclosed in this panel */
  text_boxes: TextBox[];
  is_orphan_caption?: boolean;
  is_splash?: boolean;
}

export interface PageAnalysis {
  is_splash?: boolean;
  layout_type?: LayoutType;
  text_boxes?: TextBox[];
  panels: ComicPanel[];
  /** Story-aware ordered panel IDs returned by Gemini */
  reading_order?: string[];
  /** 1-sentence rationale for the story reading order */
  order_rationale?: string;
  /** Reading direction used when Gemini generated reading_order */
  analyzedDirection?: ReadingDirection;
  /** Legacy or beta Russian translation bubbles */
  bubbles?: ComicBubble[];
  page_summary?: string;
  detected_tone?: string;
  new_characters?: Array<{original: string; russian: string}>;
  has_translation?: boolean;
  /** Schema version (10 = verified Gemini 4 API + pixel-snapped geometry + restraint-first Smart Focus) */
  analysisVersion?: number;
  /** Exact model ID that produced this page's analysis (e.g. "gemini-4-hydrogen") */
  analyzedByModel?: string;
  /** Non-empty diagnostic warning if primary model failed (e.g. 400/403/404) and fell back to a weaker model */
  fallbackWarning?: string;
  /** True when both smart Gemini models exhausted their daily Free Tier RPD quota and downgraded to Lite */
  dailyQuotaExhausted?: boolean;
  /** True when a 1-panel page > 1 has been explicitly verified as a true splash or checked via forceSlice */
  verifiedSplash?: boolean;
  analyzedAt: number;
}

export interface ComicPage {
  index: number;
  name: string;
  mimeType: string;
  dataUrl: string;
  width?: number;
  height?: number;
  analysis?: PageAnalysis;
  status?: 'pending' | 'analyzing' | 'done' | 'error';
  errorMessage?: string;
}

export interface RollingStoryContext {
  previousSummary: string;
  characterGlossary: Record<string, string>;
  tone: string;
}

export interface ComicMeta {
  /** Unique key: `${fileName}_${fileSize}` */
  id: string;
  title: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  analyzedCount: number;
  lastPageIndex: number;
  lastBubbleIndex: number;
  coverDataUrl: string;
  readingDirection: ReadingDirection;
  rollingContext: RollingStoryContext;
  addedAt: number;
  updatedAt: number;
  isDemo?: boolean;
}
