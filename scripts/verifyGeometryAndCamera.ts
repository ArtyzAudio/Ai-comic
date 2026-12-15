import type {Box2D, ComicPanel, PageAnalysis, TextBox} from '../src/types/comic';
import {
  buildGeminiBatchGenerateContentRequest,
  buildGeminiGenerateContentRequest,
  classifyGemini429Error,
  CURRENT_ANALYSIS_VERSION,
  extractGeminiCandidateText,
  FREE_TIER_MIN_INTERVAL_MS,
  GEMINI_BALANCED_MODELS,
  GEMINI_MAX_MODELS,
  GeminiHttpError,
  MAX_GEMINI_BATCH_SIZE,
  PUTER_FALLBACK_MODELS,
  resolveGeminiModelChain,
  runGeminiChainWith429Resilience,
} from '../src/services/aiAnalyzer';
import {
  computeBoxesUnionArea,
  resolveTextSafePanels,
  snapPanelBoxesToPixelGrid,
  type PageLuminanceGrid,
} from '../src/services/panelGeometry';
import {
  computePanelFocusStops,
  computeWholePanelCamera,
} from '../src/services/cameraEngine';
import {
  buildComixAnalysisExport,
  COMIX_ANALYSIS_FORMAT,
  parseAndValidateComixJson,
} from '../src/services/storage';
import {detectPanelsFromGrayscaleGrid} from '../src/services/localPanelDetector';

let passedTests = 0;

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function runTest(name: string, fn: () => void): void {
  fn();
  passedTests++;
  console.log(`  PASS [${passedTests}] ${name}`);
}

function boxIntersectionArea(a: Box2D, b: Box2D): number {
  const y1 = Math.max(a[0], b[0]);
  const x1 = Math.max(a[1], b[1]);
  const y2 = Math.min(a[2], b[2]);
  const x2 = Math.min(a[3], b[3]);
  if (y2 <= y1 || x2 <= x1) return 0;
  return (y2 - y1) * (x2 - x1);
}

function boxArea(b: Box2D): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

console.log('=== ComiX AI v10 Architecture Verification Suite ===\n');

// ---------------------------------------------------------------------------
// 1. Constant Physical Reading Scale: Single Page vs Double-Page Spread
// ---------------------------------------------------------------------------
runTest(
  'Single page vs double-page spread produces IDENTICAL idealScale letter height',
  () => {
    const samplePanel = {
      id: 'p1',
      index: 0,
      raw_box: [50, 50, 420, 460] as Box2D,
      safe_box: [50, 50, 420, 460] as Box2D,
      text_boxes: [],
      is_splash: false,
    };

    const singleCam = computeWholePanelCamera({
      panel: samplePanel,
      totalPanelsOnPage: 4,
      stageW: 1920,
      stageH: 1200,
      viewportW: 1920,
      viewportH: 1200,
      pageNaturalW: 1988,
      pageNaturalH: 3056,
      readingScale: 138,
    });

    const spreadPanel = {
      ...samplePanel,
      raw_box: [50, 50, 420, 255] as Box2D,
      safe_box: [50, 50, 420, 255] as Box2D,
    };

    const spreadCam = computeWholePanelCamera({
      panel: spreadPanel,
      totalPanelsOnPage: 8,
      stageW: 1920,
      stageH: 1200,
      viewportW: 1920,
      viewportH: 1200,
      pageNaturalW: 3976,
      pageNaturalH: 3056,
      readingScale: 138,
    });

    assert(
      Math.abs(singleCam.idealScale - spreadCam.idealScale) < 1e-9,
      `Expected identical idealScale, got single=${singleCam.idealScale} vs spread=${spreadCam.idealScale}`
    );
    assert(
      Math.abs(singleCam.scale - spreadCam.scale) < 1e-9,
      `Expected identical final scale on unconstrained panels, got single=${singleCam.scale} vs spread=${spreadCam.scale}`
    );
    assert(
      Math.abs(singleCam.renderedPageH - spreadCam.renderedPageH) < 1e-6,
      `Expected identical renderedPageH, got ${singleCam.renderedPageH} vs ${spreadCam.renderedPageH}`
    );
  }
);

// ---------------------------------------------------------------------------
// 2. Phantom Bubbles-Only Panel Merger (Page 8 "THE SCION. THE OTHER. THE BRIDE.")
// ---------------------------------------------------------------------------
runTest(
  'Phantom bubbles-only panel (>= 55% text union area adjacent <= 40 units to real panel) merges & disappears',
  () => {
    // Also verify computeBoxesUnionArea does not double-count overlapping bubbles
    const overlapUnion = computeBoxesUnionArea([
      [100, 100, 200, 300],
      [100, 200, 200, 400],
    ]);
    assert(
      overlapUnion === 100 * 300,
      `Expected exact union area 30000 without double-counting, got ${overlapUnion}`
    );

    const page8Analysis: PageAnalysis = {
      is_splash: false,
      layout_type: 'single_standard',
      text_boxes: [
        {id: 't_p1', box_2d: [50, 60, 130, 340], kind: 'bubble'},
        // Two speech bubbles inside phantom panel p_phantom covering ~62% of its area
        {id: 't_scion_1', box_2d: [425, 545, 495, 760], kind: 'bubble'},
        {id: 't_scion_2', box_2d: [498, 565, 560, 815], kind: 'bubble'},
        {id: 't_char_reply', box_2d: [820, 560, 910, 860], kind: 'bubble'},
      ],
      panels: [
        {
          id: 'p1',
          box_2d: [30, 40, 390, 960],
          text_ids: ['t_p1'],
          story_beat: 'Spider-Man leaps over incoming energy blast',
        },
        {
          id: 'p2_left',
          box_2d: [420, 40, 960, 495],
          text_ids: [],
          story_beat: 'Silent reaction shot of Kaine turning',
        },
        {
          // Phantom bubbles-only box (area = 145 * 290 = 42,050 < 120,000; text union = 29,265 -> 69.6% >= 55%)
          // Positioned 34 units above p3_speaker (tests >25 and <=40 distance range!)
          id: 'p_phantom',
          box_2d: [420, 535, 565, 825],
          text_ids: ['t_scion_1', 't_scion_2'],
          story_beat: 'Floating bubbles: THE SCION. THE OTHER. THE BRIDE.',
        },
        {
          id: 'p3_speaker',
          box_2d: [599, 520, 960, 960],
          text_ids: ['t_char_reply'],
          story_beat: 'Inheritor names the totems below',
        },
      ],
      reading_order: ['p1', 'p2_left', 'p_phantom', 'p3_speaker'],
      analyzedDirection: 'ltr',
      analysisVersion: CURRENT_ANALYSIS_VERSION,
      analyzedAt: Date.now(),
    };

    const resolved = resolveTextSafePanels(page8Analysis, 'normal', 'ltr', {
      width: 1988,
      height: 3056,
    });

    assert(
      resolved.length === 3,
      `Expected 3 resolved panels after phantom merge, got ${resolved.length} (${resolved.map((p) => p.id).join(', ')})`
    );
    assert(
      !resolved.some((p) => p.id === 'p_phantom'),
      'Phantom panel p_phantom should disappear completely from resolved panels'
    );
    assert(
      resolved.map((p) => p.id).join(',') === 'p1,p2_left,p3_speaker',
      `Expected reading order p1,p2_left,p3_speaker, got ${resolved.map((p) => p.id).join(',')}`
    );

    const mergedSpeaker = resolved.find((p) => p.id === 'p3_speaker')!;
    const ownedIds = new Set(mergedSpeaker.text_boxes.map((t) => t.id));
    assert(
      ownedIds.has('t_scion_1') &&
        ownedIds.has('t_scion_2') &&
        ownedIds.has('t_char_reply'),
      `Expected p3_speaker to own merged phantom bubbles, got ${Array.from(ownedIds).join(',')}`
    );
    assert(
      mergedSpeaker.safe_box[0] <= 425 - 18,
      `Expected p3_speaker safe_box top (${mergedSpeaker.safe_box[0]}) to enclose merged top bubble (425) + 18 margin`
    );
  }
);

// ---------------------------------------------------------------------------
// 3. Protruding Gutter Bubble Enclosure (Silk "NEED THIS." poking into empty gutter)
// ---------------------------------------------------------------------------
runTest(
  'Protruding gutter bubble is 100% enclosed inside safe_box with >= 18 positive margin and NEVER trimmed',
  () => {
    // Test BOTH explicit link AND unlinked protruding bubble poking 75 units above a short 180-tall strip!
    for (const explicitlyLinked of [true, false]) {
      const silkAnalysis: PageAnalysis = {
        is_splash: false,
        layout_type: 'single_standard',
        text_boxes: [
          {id: 't_top_panel', box_2d: [50, 70, 125, 360], kind: 'bubble'},
          // Silk's bubble pokes 72 units upward into the empty white horizontal gutter (y=368..455)
          // above Panel B's top border (y=440..620, height=180 -> addedHeightRatio = 40% > old 38% cap!)
          {id: 't_silk_need_this', box_2d: [368, 520, 455, 860], kind: 'bubble'},
        ],
        panels: [
          {
            id: 'p_top',
            box_2d: [30, 40, 310, 960],
            text_ids: ['t_top_panel'],
            story_beat: 'Peter swings past tower',
          },
          {
            id: 'p_silk_strip',
            box_2d: [440, 40, 620, 960],
            text_ids: explicitlyLinked ? ['t_silk_need_this'] : [],
            story_beat: 'Silk leaps forward thinking NEED THIS',
          },
        ],
        reading_order: ['p_top', 'p_silk_strip'],
        analyzedDirection: 'ltr',
        analysisVersion: CURRENT_ANALYSIS_VERSION,
        analyzedAt: Date.now(),
      };

      const resolved = resolveTextSafePanels(silkAnalysis, 'normal', 'ltr');
      assert(
        resolved.length === 2,
        `Expected 2 panels (explicit=${explicitlyLinked}), got ${resolved.length}`
      );
      const silkPanel = resolved.find((p) => p.id === 'p_silk_strip')!;
      assert(
        silkPanel.text_boxes.some((t) => t.id === 't_silk_need_this'),
        `Silk panel must own t_silk_need_this (explicit=${explicitlyLinked})`
      );
      assert(
        silkPanel.safe_box[0] <= 368 - 18,
        `Expected top safe_box <= ${368 - 18}, got ${silkPanel.safe_box[0]} (explicit=${explicitlyLinked})`
      );
      assert(
        silkPanel.safe_box[1] <= 520 - 18 &&
          silkPanel.safe_box[2] >= 455 + 18 &&
          silkPanel.safe_box[3] >= 860 + 18,
        `Expected 100% enclosure + 18 margin around t_silk_need_this, got ${silkPanel.safe_box.join(',')}`
      );
    }
  }
);

// ---------------------------------------------------------------------------
// 4. Neighbor-Owned Bubble (>= 75% inside Panel B) NEVER Duplicated into Panel A
// ---------------------------------------------------------------------------
runTest(
  'Neighbor-owned bubble (>= 75% inside Panel B) is NEVER duplicated into Panel A and Panel A trims padding cleanly',
  () => {
    const neighborAnalysis: PageAnalysis = {
      is_splash: false,
      layout_type: 'single_standard',
      text_boxes: [
        {id: 't_a', box_2d: [80, 70, 160, 320], kind: 'bubble'},
        // Bubble sits 88% inside Panel B (x=504..780), poking slightly to x=492 near Panel A's right edge (x=485)
        {id: 't_b_neighbor', box_2d: [120, 492, 220, 780], kind: 'bubble'},
      ],
      panels: [
        {
          id: 'panel_a',
          box_2d: [40, 40, 480, 485],
          text_ids: ['t_a'],
          story_beat: 'Hero looks right',
        },
        {
          id: 'panel_b',
          box_2d: [40, 504, 480, 960],
          text_ids: ['t_b_neighbor'],
          story_beat: 'Villain answers from right panel',
        },
      ],
      reading_order: ['panel_a', 'panel_b'],
      analyzedDirection: 'ltr',
      analysisVersion: CURRENT_ANALYSIS_VERSION,
      analyzedAt: Date.now(),
    };

    const resolved = resolveTextSafePanels(neighborAnalysis, 'extra', 'ltr');
    const panelA = resolved.find((p) => p.id === 'panel_a')!;
    const panelB = resolved.find((p) => p.id === 'panel_b')!;

    assert(
      !panelA.text_boxes.some((t) => t.id === 't_b_neighbor'),
      'Panel A must NEVER duplicate neighbor Panel B bubble'
    );
    assert(
      panelB.text_boxes.some((t) => t.id === 't_b_neighbor'),
      'Panel B must own its bubble'
    );
    assert(
      panelA.safe_box[3] <= 492,
      `Panel A right padding (${panelA.safe_box[3]}) must trim back before Panel B bubble (492)`
    );
    assert(
      panelB.safe_box[1] <= 492 - 18,
      `Panel B left safe_box (${panelB.safe_box[1]}) must enclose 100% of its bubble + margin`
    );
  }
);

// ---------------------------------------------------------------------------
// 5. Establishing Background Panel + 2 Corner Insets (Page 10 Ruined City)
// ---------------------------------------------------------------------------
runTest(
  'Large establishing background panel with 2 corner insets preserves all 3 panels and separates bubble ownership',
  () => {
    const page10Analysis: PageAnalysis = {
      is_splash: false,
      layout_type: 'complex_custom',
      text_boxes: [
        {id: 't_sky_caption', box_2d: [70, 420, 150, 690], kind: 'caption'},
        {id: 't_city_dialogue', box_2d: [430, 380, 530, 640], kind: 'bubble'},
        // Top-left inset bubble (intentionally omitted from text_ids & poking 6 units above inset top to test inset-priority rule!)
        {id: 't_inset_tl_bub', box_2d: [44, 70, 125, 295], kind: 'bubble'},
        // Bottom-right inset bubble (even if AI accidentally listed it on BOTH establishing and inset!)
        {id: 't_inset_br_bub', box_2d: [725, 705, 815, 930], kind: 'bubble'},
      ],
      panels: [
        {
          id: 'p_inset_tl',
          box_2d: [50, 50, 290, 320],
          text_ids: [],
          story_beat: 'Close-up radio call in top-left corner inset',
        },
        {
          id: 'p_establishing_city',
          box_2d: [20, 20, 980, 980],
          text_ids: ['t_sky_caption', 't_city_dialogue', 't_inset_br_bub'],
          story_beat: 'Wide ruined city skyline after explosion',
        },
        {
          id: 'p_inset_br',
          box_2d: [700, 680, 955, 955],
          text_ids: ['t_inset_br_bub'],
          story_beat: 'Survivor emerging from rubble in bottom-right inset',
        },
      ],
      reading_order: ['p_inset_tl', 'p_establishing_city', 'p_inset_br'],
      analyzedDirection: 'ltr',
      analysisVersion: CURRENT_ANALYSIS_VERSION,
      analyzedAt: Date.now(),
    };

    const resolved = resolveTextSafePanels(page10Analysis, 'normal', 'ltr', {
      width: 3976,
      height: 3056,
    });

    assert(
      resolved.length === 3,
      `Expected all 3 panels preserved on establishing+insets page, got ${resolved.length}`
    );
    assert(
      resolved.map((p) => p.id).join(',') ===
        'p_inset_tl,p_establishing_city,p_inset_br',
      `Expected exact AI reading_order preserved, got ${resolved.map((p) => p.id).join(',')}`
    );

    const insetTL = resolved.find((p) => p.id === 'p_inset_tl')!;
    const cityBg = resolved.find((p) => p.id === 'p_establishing_city')!;
    const insetBR = resolved.find((p) => p.id === 'p_inset_br')!;

    assert(
      insetTL.text_boxes.map((t) => t.id).join(',') === 't_inset_tl_bub',
      `Top-left inset must own ONLY t_inset_tl_bub, got ${insetTL.text_boxes.map((t) => t.id).join(',')}`
    );
    assert(
      insetBR.text_boxes.map((t) => t.id).join(',') === 't_inset_br_bub',
      `Bottom-right inset must own ONLY t_inset_br_bub, got ${insetBR.text_boxes.map((t) => t.id).join(',')}`
    );
    const cityTextIds = cityBg.text_boxes.map((t) => t.id).sort().join(',');
    assert(
      cityTextIds === 't_city_dialogue,t_sky_caption',
      `Establishing panel must own ONLY sky/city bubbles, got ${cityTextIds}`
    );
    assert(
      cityBg.safe_box[0] <= 20 &&
        cityBg.safe_box[1] <= 20 &&
        cityBg.safe_box[2] >= 980 &&
        cityBg.safe_box[3] >= 980,
      `Establishing panel must preserve its FULL outer border, got ${cityBg.safe_box.join(',')}`
    );
  }
);

// ---------------------------------------------------------------------------
// 6. Pixel Gutter/Border Snapper (< 15ms performance & accuracy + text protection)
// ---------------------------------------------------------------------------
runTest(
  'Pixel gutter/border snapper snaps drifted AI edges to true ink borders in < 15ms and never crosses owned bubbles',
  () => {
    const W = 400;
    const H = 600;
    const luma = new Uint8Array(W * H).fill(250); // Crisp white comic page gutters

    // Draw panel at exact normalized [200, 50, 480, 950] -> rows [120..288], cols [20..380]
    const rTop = Math.round(0.2 * (H - 1));
    const rBot = Math.round(0.48 * (H - 1));
    const cLeft = Math.round(0.05 * (W - 1));
    const cRight = Math.round(0.95 * (W - 1));

    for (let r = rTop; r <= rBot; r++) {
      for (let c = cLeft; c <= cRight; c++) {
        const isInkBorder =
          r <= rTop + 2 || r >= rBot - 2 || c <= cLeft + 2 || c >= cRight - 2;
        luma[r * W + c] = isInkBorder ? 10 : 135;
      }
    }

    const grid: PageLuminanceGrid = {width: W, height: H, luma};
    const driftedPanels: ComicPanel[] = [
      {
        id: 'p_drifted',
        box_2d: [215, 64, 466, 936], // Drifted inward ~1.4-1.5% on all 4 sides
        text_ids: ['t_protrude'],
      },
    ];
    // Owned bubble sits at xmin = 56 (must never snap left edge inward past 56; true border is 50!)
    const textBoxes: TextBox[] = [
      {id: 't_protrude', box_2d: [220, 56, 290, 280], kind: 'bubble'},
    ];

    const t0 = performance.now();
    const snapped = snapPanelBoxesToPixelGrid(driftedPanels, textBoxes, grid);
    const elapsedMs = performance.now() - t0;

    assert(
      elapsedMs < 15,
      `Expected pixel border snapping < 15ms, took ${elapsedMs.toFixed(2)}ms`
    );
    const [sy1, sx1, sy2, sx2] = snapped[0].box_2d;
    assert(
      Math.abs(sy1 - 200) <= 4 &&
        Math.abs(sx1 - 50) <= 4 &&
        Math.abs(sy2 - 480) <= 4 &&
        Math.abs(sx2 - 950) <= 4,
      `Expected snapped box near [200, 50, 480, 950], got [${sy1}, ${sx1}, ${sy2}, ${sx2}]`
    );
  }
);

// ---------------------------------------------------------------------------
// 7. Camera Focus Engine: Restraint-First Smart Mode, Tall Columns, Horizontal Strips & Simple Mode
// ---------------------------------------------------------------------------
runTest(
  'Camera focus engine in Smart & Simple modes obeys all 4 ironclad focus rules',
  () => {
    // 7a. Normal 4-tier horizontal strip on Page 3 -> MUST produce 0 sub-steps (1 whole-panel stop)
    //     on BOTH landscape (1920x1200) AND portrait (1200x1920) 11" tablets!
    const normalStripPanel = {
      id: 'p_strip',
      index: 0,
      raw_box: [40, 40, 255, 960] as Box2D,
      safe_box: [32, 32, 263, 968] as Box2D,
      text_boxes: [
        {id: 't_left', box_2d: [50, 60, 130, 320] as Box2D, kind: 'bubble' as const},
        {id: 't_right', box_2d: [60, 660, 145, 920] as Box2D, kind: 'bubble' as const},
      ],
      is_splash: false,
    };

    for (const vp of [
      {w: 1920, h: 1200},
      {w: 1200, h: 1920},
    ]) {
      const stripStops = computePanelFocusStops({
        panel: normalStripPanel,
        allPanelsOnPage: [normalStripPanel],
        totalPanelsOnPage: 4,
        stageW: vp.w,
        stageH: vp.h,
        viewportW: vp.w,
        viewportH: vp.h,
        pageNaturalW: 1988,
        pageNaturalH: 3056,
        readingScale: 138,
        readingDirection: 'ltr',
        panelFocusMode: 'smart',
        showOversizedPanelOverview: true,
      });

      assert(
        stripStops.length === 1 && !stripStops[0].isPanelOverview,
        `Expected 1 calm whole-panel stop on normal horizontal strip at ${vp.w}x${vp.h}, got ${stripStops.length} stops`
      );
    }

    // 7b. Giant 100%-tall panel (Solus / Page 33 column) with top & bottom dialogue clusters:
    //     - In Smart mode: Overview -> 2 crisp zoomed stops, NEVER 0 ownTextBoxes!
    //     - In Simple mode: Strictly 1 stop!
    const tallSolusPanel = {
      id: 'p_solus_tall',
      index: 0,
      raw_box: [20, 40, 980, 480] as Box2D,
      safe_box: [12, 32, 988, 488] as Box2D,
      text_boxes: [
        {id: 't_top', box_2d: [40, 60, 145, 360] as Box2D, kind: 'bubble' as const},
        {id: 't_bot', box_2d: [790, 110, 910, 440] as Box2D, kind: 'bubble' as const},
      ],
      is_splash: false,
    };

    const smartTallStops = computePanelFocusStops({
      panel: tallSolusPanel,
      allPanelsOnPage: [tallSolusPanel],
      totalPanelsOnPage: 3,
      stageW: 1920,
      stageH: 1200,
      viewportW: 1920,
      viewportH: 1200,
      pageNaturalW: 1988,
      pageNaturalH: 3056,
      readingScale: 138,
      readingDirection: 'ltr',
      panelFocusMode: 'smart',
      showOversizedPanelOverview: true,
    });

    assert(
      smartTallStops.length === 3 && Boolean(smartTallStops[0].isPanelOverview),
      `Expected Overview + 2 focus stops on 100%-tall Solus column in Smart mode, got ${smartTallStops.length}`
    );

    const zoomStopsOnly = smartTallStops.slice(1);
    for (const st of zoomStopsOnly) {
      const hasOwnedBubble = tallSolusPanel.text_boxes.some(
        (tb) =>
          boxIntersectionArea(st.focusBox, tb.box_2d) /
            Math.max(1, boxArea(tb.box_2d)) >=
          0.85
      );
      assert(
        hasOwnedBubble,
        `Focus stop [${st.focusBox.join(',')}] MUST contain at least 1 ownTextBox!`
      );
      assert(
        st.focusBox[1] === tallSolusPanel.safe_box[1] &&
          st.focusBox[3] === tallSolusPanel.safe_box[3],
        `Tall vertical column focus stop should keep full column width, got [${st.focusBox.join(',')}]`
      );
    }

    // Simple mode -> strictly 1 stop
    const simpleTallStops = computePanelFocusStops({
      panel: tallSolusPanel,
      allPanelsOnPage: [tallSolusPanel],
      totalPanelsOnPage: 3,
      stageW: 1920,
      stageH: 1200,
      viewportW: 1920,
      viewportH: 1200,
      pageNaturalW: 1988,
      pageNaturalH: 3056,
      readingScale: 138,
      readingDirection: 'ltr',
      panelFocusMode: 'simple',
      showOversizedPanelOverview: true,
    });
    assert(
      simpleTallStops.length === 1 && !simpleTallStops[0].isPanelOverview,
      `Expected strictly 1 stop in Simple mode, got ${simpleTallStops.length}`
    );

    // 7c. Giant textless tall panel (e.g. silent robot fist reveal) -> strictly 1 stop (0 sub-stops)
    const silentTallPanel = {...tallSolusPanel, text_boxes: []};
    const silentStops = computePanelFocusStops({
      panel: silentTallPanel,
      allPanelsOnPage: [silentTallPanel],
      totalPanelsOnPage: 3,
      stageW: 1920,
      stageH: 1200,
      viewportW: 1920,
      viewportH: 1200,
      pageNaturalW: 1988,
      pageNaturalH: 3056,
      readingScale: 138,
      readingDirection: 'ltr',
      panelFocusMode: 'smart',
      showOversizedPanelOverview: true,
    });
    assert(
      silentStops.length === 1,
      `Silent oversized panel with 0 text_boxes must NEVER generate focus sub-stops`
    );

    // 7d. Wide double-page spread horizontal strip (or narrow phone) -> NEVER chops top or bottom vertically!
    const spreadStripStops = computePanelFocusStops({
      panel: normalStripPanel,
      allPanelsOnPage: [normalStripPanel],
      totalPanelsOnPage: 6,
      stageW: 1280,
      stageH: 800,
      viewportW: 1280,
      viewportH: 800,
      pageNaturalW: 3976,
      pageNaturalH: 3056,
      readingScale: 138,
      readingDirection: 'ltr',
      panelFocusMode: 'smart',
      showOversizedPanelOverview: true,
    });
    assert(
      spreadStripStops.length === 3 && Boolean(spreadStripStops[0].isPanelOverview),
      `Expected Overview + Left + Right stops on wide double-page spread strip, got ${spreadStripStops.length}`
    );
    for (const st of spreadStripStops.slice(1)) {
      assert(
        st.focusBox[0] === normalStripPanel.safe_box[0] &&
          st.focusBox[2] === normalStripPanel.safe_box[2],
        `Horizontal strip focus stop [${st.focusBox.join(',')}] MUST preserve 100% vertical height [${normalStripPanel.safe_box[0]}..${normalStripPanel.safe_box[2]}]`
      );
    }
  }
);

// ---------------------------------------------------------------------------
// 8. Gemini 4 Verified Request Payload & Thought-Part Stripping
// ---------------------------------------------------------------------------
runTest(
  'Gemini 4 request builder produces strictly valid Gemini 4 payload with no HTTP 400 hazards',
  () => {
    assert(
      CURRENT_ANALYSIS_VERSION === 11,
      `Expected CURRENT_ANALYSIS_VERSION === 11, got ${CURRENT_ANALYSIS_VERSION}`
    );
    assert(
      GEMINI_BALANCED_MODELS.join(',') ===
        'gemini-4-hydrogen,gemini-3.8-flash,gemini-3.5-flash-lite',
      `Unexpected GEMINI_BALANCED_MODELS: ${GEMINI_BALANCED_MODELS.join(',')}`
    );
    assert(
      GEMINI_MAX_MODELS.join(',') ===
        'gemini-4-neon,gemini-4-hydrogen,gemini-3.8-flash,gemini-3.5-flash-lite',
      `Unexpected GEMINI_MAX_MODELS: ${GEMINI_MAX_MODELS.join(',')}`
    );

    const validLevels = new Set(['low', 'medium', 'high', 'xhigh']);

    const singleReq = buildGeminiGenerateContentRequest({
      model: 'gemini-4-hydrogen',
      cleanBase64: 'AAAA',
      mimeType: 'image/jpeg',
      accuracyMode: 'balanced',
      payload: {
        imageBase64: 'AAAA',
        mimeType: 'image/jpeg',
        pageIndex: 2,
        readingDirection: 'ltr',
        forceSlice: false,
        isSpread: false,
      },
    });

    const genCfgSingle = singleReq.generationConfig as Record<string, unknown>;
    const thinkingSingle = genCfgSingle.thinkingConfig as {
      thinkingLevel?: string;
      thinkingBudget?: unknown;
    };
    assert(
      Boolean(thinkingSingle?.thinkingLevel) &&
        validLevels.has(thinkingSingle.thinkingLevel!) &&
        thinkingSingle.thinkingLevel === 'low',
      `Expected thinkingLevel 'low' for single page Balanced on gemini-4-hydrogen, got ${JSON.stringify(thinkingSingle)}`
    );
    assert(
      thinkingSingle.thinkingBudget === undefined &&
        genCfgSingle.temperature === undefined &&
        genCfgSingle.topP === undefined &&
        genCfgSingle.topK === undefined,
      'Gemini 4 generationConfig must NOT include thinkingBudget, temperature, topP, or topK'
    );

    const spreadReq = buildGeminiGenerateContentRequest({
      model: 'gemini-4-neon',
      cleanBase64: 'AAAA',
      mimeType: 'image/jpeg',
      accuracyMode: 'max',
      payload: {
        imageBase64: 'AAAA',
        mimeType: 'image/jpeg',
        pageIndex: 9,
        readingDirection: 'ltr',
        forceSlice: false,
        isSpread: true,
      },
    });
    assert(
      spreadReq.generationConfig.thinkingConfig?.thinkingLevel === 'medium',
      `Expected thinkingLevel 'medium' on spread / Max Smart, got ${spreadReq.generationConfig.thinkingConfig?.thinkingLevel}`
    );

    const legacyFallbackReq = buildGeminiGenerateContentRequest({
      model: 'gemini-3.8-flash',
      cleanBase64: 'AAAA',
      mimeType: 'image/jpeg',
      accuracyMode: 'balanced',
      payload: {
        imageBase64: 'AAAA',
        mimeType: 'image/jpeg',
        pageIndex: 2,
        readingDirection: 'ltr',
        forceSlice: false,
        isSpread: false,
      },
    });
    assert(
      legacyFallbackReq.generationConfig.thinkingConfig === undefined,
      'Legacy 3.x fallback request should omit Gemini-4 thinkingConfig to avoid 400s'
    );

    // Verify thought parts with stray braces never pollute extracted JSON text
    const extracted = extractGeminiCandidateText({
      candidates: [
        {
          content: {
            parts: [
              {
                thought: true,
                text: 'Let me check panel {p1} and bubble {t1} carefully...',
              },
              {
                text: '{"is_splash":false,"layout_type":"single_standard"}',
              },
            ],
          },
        },
      ],
    });
    assert(
      extracted === '{"is_splash":false,"layout_type":"single_standard"}',
      `Thought parts must be stripped cleanly, got: ${extracted}`
    );
  }
);

// ---------------------------------------------------------------------------
// 9. Multi-Page 4-Page Batch Request Builder & Free-Tier Model Chain Protection
// ---------------------------------------------------------------------------
runTest(
  'Gemini 4 multi-page batch builder packs 4 labeled pages into 1 valid request & skips paid Neon on Free Tier',
  () => {
    assert(
      MAX_GEMINI_BATCH_SIZE === 2 && FREE_TIER_MIN_INTERVAL_MS === 13_000,
      `Expected batchSize=2 and freeInterval=13000ms, got ${MAX_GEMINI_BATCH_SIZE} / ${FREE_TIER_MIN_INTERVAL_MS}`
    );
    assert(
      resolveGeminiModelChain('max', 'free').join(',') ===
        'gemini-4-hydrogen,gemini-3.8-flash,gemini-3.5-flash-lite',
      'Free Tier must never call paid-only gemini-4-neon even if accuracyMode was max'
    );
    assert(
      resolveGeminiModelChain('max', 'paid')[0] === 'gemini-4-neon',
      'Paid Tier with max accuracy should prioritize gemini-4-neon'
    );
    assert(
      PUTER_FALLBACK_MODELS[0] === 'google/gemini-4-hydrogen' &&
        PUTER_FALLBACK_MODELS.includes('google/gemini-3.8-flash'),
      `Expected Puter fallback chain to include gemini-4-hydrogen & gemini-3.8-flash, got ${PUTER_FALLBACK_MODELS.join(',')}`
    );

    const fourSinglePages = [0, 1, 2, 3].map((idx) => ({
      pageIndex: idx,
      cleanBase64: `IMG_${idx}`,
      mimeType: 'image/jpeg',
      isSpread: false,
      forceSlice: false,
    }));

    const batchReqLow = buildGeminiBatchGenerateContentRequest({
      model: 'gemini-4-hydrogen',
      pages: fourSinglePages,
      readingDirection: 'ltr',
      previousPageContext: 'Peter enters Horizon Labs',
      accuracyMode: 'balanced',
    });

    const parts = batchReqLow.contents[0].parts;
    // 4 pages * (1 PAGE_INDEX header + 1 inlineData image) + 1 final instruction prompt = 9 parts
    assert(
      parts.length === 9,
      `Expected 9 parts (4 headers + 4 images + 1 batch prompt), got ${parts.length}`
    );
    for (let i = 0; i < 4; i++) {
      const headerPart = parts[i * 2] as {text?: string};
      const imgPart = parts[i * 2 + 1] as {
        inlineData?: {mimeType: string; data: string};
      };
      assert(
        Boolean(headerPart.text?.includes(`PAGE_INDEX: ${i}`)),
        `Expected part ${i * 2} to label PAGE_INDEX: ${i}, got ${JSON.stringify(headerPart)}`
      );
      assert(
        imgPart.inlineData?.data === `IMG_${i}`,
        `Expected part ${i * 2 + 1} to carry IMG_${i}`
      );
    }

    const genCfgBatch = batchReqLow.generationConfig as Record<string, unknown>;
    assert(
      batchReqLow.generationConfig.thinkingConfig?.thinkingLevel === 'low' &&
        genCfgBatch.temperature === undefined &&
        genCfgBatch.topP === undefined,
      '4-page single-page batch on Balanced should use thinkingLevel "low" with zero sampling hazards'
    );

    // If any page in the 4-page batch is a double-page spread, elevate thinkingLevel to 'medium'
    const batchWithSpread = buildGeminiBatchGenerateContentRequest({
      model: 'gemini-4-hydrogen',
      pages: fourSinglePages.map((p, i) => (i === 2 ? {...p, isSpread: true} : p)),
      readingDirection: 'ltr',
      accuracyMode: 'balanced',
    });
    assert(
      batchWithSpread.generationConfig.thinkingConfig?.thinkingLevel === 'medium',
      '4-page batch containing a double-page spread should elevate thinkingLevel to "medium"'
    );
  }
);

// ---------------------------------------------------------------------------
// 10. HTTP 429 RPM Burst Retry vs Daily RPD Bucket Rollover (Async Verification)
// ---------------------------------------------------------------------------
async function runAsync429Tests(): Promise<void> {
  // 10a. Exact 429 RPM vs RPD classifier checks
  const rpmBurst = classifyGemini429Error(
    429,
    '{"error":{"code":429,"message":"Quota exceeded for metric: GenerateRequestsPerMinutePerProjectPerModel-FreeTier","details":[{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"14s"}]}}'
  );
  assert(
    rpmBurst.kind === 'rpm' && rpmBurst.retryAfterMs >= 14_800,
    `Expected RPM burst classification with >=14.8s retry delay, got ${JSON.stringify(rpmBurst)}`
  );

  const generic429 = classifyGemini429Error(
    429,
    '{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}'
  );
  assert(
    generic429.kind === 'rpm' &&
      generic429.retryAfterMs === FREE_TIER_MIN_INTERVAL_MS,
    `Generic 429 should default to 13s RPM retry first before giving up on smart model, got ${JSON.stringify(generic429)}`
  );

  const rpdExhausted = classifyGemini429Error(
    429,
    '{"error":{"code":429,"message":"Quota exceeded for quota metric GenerateRequestsPerDayPerProjectPerModel-FreeTier (limit: 20 per day)"}}'
  );
  assert(
    rpdExhausted.kind === 'rpd' && rpdExhausted.retryAfterMs === 0,
    `Expected daily RPD classification, got ${JSON.stringify(rpdExhausted)}`
  );

  // 10b. Scenario A: 5-RPM burst on gemini-4-hydrogen waits >=13s and retries gemini-4-hydrogen WITHOUT downgrading!
  {
    const sleepDurations: number[] = [];
    const calledModels: string[] = [];
    const localCache = new Map<string, number>();
    let hydrogenAttempts = 0;

    const res = await runGeminiChainWith429Resilience({
      modelChain: GEMINI_BALANCED_MODELS,
      ratePlan: 'free',
      label: 'test-rpm-burst',
      exhaustionCache: localCache,
      enforceRateSlot: false,
      sleepFn: async (ms) => {
        sleepDurations.push(ms);
      },
      invokeAndParse: async (model) => {
        calledModels.push(model);
        if (model === 'gemini-4-hydrogen' && hydrogenAttempts++ === 0) {
          throw new GeminiHttpError(
            429,
            'RESOURCE_EXHAUSTED: PerMinute limit 5 RPM',
            '{"error":{"message":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}}'
          );
        }
        return {ok: true};
      },
    });

    assert(
      res.succeededModel === 'gemini-4-hydrogen' &&
        !res.dailyQuotaExhausted &&
        !res.fallbackWarning,
      `Expected RPM burst retry to stay on gemini-4-hydrogen cleanly, got ${JSON.stringify(res)}`
    );
    assert(
      calledModels.join(',') === 'gemini-4-hydrogen,gemini-4-hydrogen' &&
        sleepDurations.length === 1 &&
        sleepDurations[0] >= FREE_TIER_MIN_INTERVAL_MS,
      `Expected 13s wait + same-model retry, got models=${calledModels.join(',')} sleeps=${sleepDurations.join(',')}`
    );
  }

  // 10c. Scenario B: Daily 20 RPD exhausted on gemini-4-hydrogen -> rolls cleanly to gemini-3.8-flash (NOT lite!)
  //      andScenario C: Once gemini-3.8-flash ALSO exhausts 20 RPD -> falls back to 3.5-flash-lite with dailyQuotaExhausted=true!
  {
    const localCache = new Map<string, number>();
    const calledBatch1: string[] = [];

    const resBatch1 = await runGeminiChainWith429Resilience({
      modelChain: GEMINI_BALANCED_MODELS,
      ratePlan: 'free',
      label: 'test-rpd-rollover-1',
      exhaustionCache: localCache,
      enforceRateSlot: false,
      sleepFn: async () => {},
      invokeAndParse: async (model) => {
        calledBatch1.push(model);
        if (model === 'gemini-4-hydrogen') {
          throw new GeminiHttpError(
            429,
            'Daily limit 20 RPD exceeded',
            '{"error":{"message":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}}'
          );
        }
        return {ok: true};
      },
    });

    assert(
      resBatch1.succeededModel === 'gemini-3.8-flash' &&
        !resBatch1.dailyQuotaExhausted,
      `Expected rollover from daily-exhausted hydrogen to gemini-3.8-flash (not lite!), got ${JSON.stringify(resBatch1)}`
    );
    assert(
      calledBatch1.join(',') === 'gemini-4-hydrogen,gemini-3.8-flash',
      `Unexpected call sequence on RPD rollover: ${calledBatch1.join(',')}`
    );

    // Next batch in same session remembers hydrogen is exhausted AND when 3.8-flash also hits 20 RPD -> sets dailyQuotaExhausted=true
    const calledBatch2: string[] = [];
    const resBatch2 = await runGeminiChainWith429Resilience({
      modelChain: GEMINI_BALANCED_MODELS,
      ratePlan: 'free',
      label: 'test-rpd-rollover-2',
      exhaustionCache: localCache,
      enforceRateSlot: false,
      sleepFn: async () => {},
      invokeAndParse: async (model) => {
        calledBatch2.push(model);
        if (model === 'gemini-3.8-flash') {
          throw new GeminiHttpError(
            429,
            'Daily limit 20 RPD exceeded',
            '{"error":{"message":"Quota exceeded: requests_per_day"}}'
          );
        }
        return {ok: true};
      },
    });

    assert(
      calledBatch2.join(',') === 'gemini-3.8-flash,gemini-3.5-flash-lite',
      `Session cache should skip already-exhausted hydrogen and try 3.8-flash -> 3.5-flash-lite, got ${calledBatch2.join(',')}`
    );
    assert(
      resBatch2.succeededModel === 'gemini-3.5-flash-lite' &&
        resBatch2.dailyQuotaExhausted === true,
      `Expected dailyQuotaExhausted=true when both smart models hit 20 RPD, got ${JSON.stringify(resBatch2)}`
    );
  }

  passedTests++;
  console.log(
    `  PASS [${passedTests}] HTTP 429 RPM burst 13s retry vs daily 20-RPD rollover to 3.8-flash & daily quota banner flag`
  );
  console.log(
    `\nALL ${passedTests}/${passedTests} VERIFICATION TESTS PASSED 100%!\n`
  );
}

// ---------------------------------------------------------------------------
// v12: .comix.json Export/Import Validation & Offline Local Panel Slicer
// ---------------------------------------------------------------------------
runTest(
  '.comix.json export, import validation, and panelGeometry normalization',
  () => {
    const sampleExport = buildComixAnalysisExport({
      comicName: 'Test Issue #1',
      pageCount: 2,
      pages: [
        {
          index: 0,
          name: 'p001.jpg',
          mimeType: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,AAA',
          analysis: {
            is_splash: true,
            panels: [{id: 'p1', box_2d: [0, 0, 1000, 1000], text_ids: []}],
            text_boxes: [],
            analyzedByModel: 'antigravity-pro',
            analyzedAt: 1765756800000,
          },
        },
        {
          index: 1,
          name: 'p002.jpg',
          mimeType: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,BBB',
          analysis: {
            is_splash: false,
            panels: [
              {id: 'p1', box_2d: [20, 20, 480, 480], text_ids: ['t1']},
              {id: 'p2', box_2d: [20, 520, 480, 980], text_ids: []},
            ],
            text_boxes: [{id: 't1', box_2d: [40, 40, 140, 240], kind: 'bubble'}],
            analyzedByModel: 'antigravity-pro',
            analyzedAt: 1765756800000,
          },
        },
      ],
    });

    assert(
      sampleExport.format === COMIX_ANALYSIS_FORMAT &&
        Object.keys(sampleExport.pages).length === 2,
      'Export payload should contain 2 analyzed pages and no image data'
    );

    const rawJson = JSON.stringify(sampleExport);
    assert(
      !rawJson.includes('data:image'),
      'Exported .comix.json must NOT embed heavy image dataUrls'
    );

    const imported = parseAndValidateComixJson(rawJson, 'ltr');
    assert(
      imported.importedCount === 2 &&
        imported.pages[1]?.panels.length === 2 &&
        imported.pages[1]?.reading_order?.join(',') === 'p1,p2' &&
        imported.pages[0]?.analysisVersion === CURRENT_ANALYSIS_VERSION &&
        imported.pages[1]?.analysisVersion === CURRENT_ANALYSIS_VERSION,
      'Imported .comix.json should validate, preserve reading order, and stamp CURRENT_ANALYSIS_VERSION'
    );

    // Also verify legacy v10 .comix.json gets upgraded to CURRENT_ANALYSIS_VERSION on import
    const legacyV10Json = JSON.stringify({
      ...sampleExport,
      version: 10,
      pages: {
        0: {...sampleExport.pages[0], analysisVersion: 10},
      },
    });
    const importedLegacy = parseAndValidateComixJson(legacyV10Json, 'ltr');
    assert(
      importedLegacy.pages[0]?.analysisVersion === CURRENT_ANALYSIS_VERSION,
      `Expected legacy v10 .comix.json to be stamped with CURRENT_ANALYSIS_VERSION (${CURRENT_ANALYSIS_VERSION}), got ${importedLegacy.pages[0]?.analysisVersion}`
    );

    let rejected = false;
    try {
      parseAndValidateComixJson('{"format":"wrong-format","pages":{}}', 'ltr');
    } catch {
      rejected = true;
    }
    assert(rejected, 'Invalid .comix.json format must be rejected');
  }
);

runTest(
  'localPanelDetector detects 2x2 grid on both white gutters and black gutters',
  () => {
    const makeSynthetic2x2 = (gutterLuma: number, artLuma: number) => {
      const width = 200;
      const height = 300;
      const data = new Uint8Array(width * height).fill(gutterLuma);
      const fillRect = (x0: number, y0: number, x1: number, y1: number) => {
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            data[y * width + x] = artLuma;
          }
        }
      };
      // 4 distinct panels separated by 12px gutters & outer margins
      fillRect(12, 14, 94, 142);
      fillRect(106, 14, 188, 142);
      fillRect(12, 156, 94, 286);
      fillRect(106, 156, 188, 286);
      return {width, height, data};
    };

    const whiteRes = detectPanelsFromGrayscaleGrid(
      makeSynthetic2x2(252, 40),
      'ltr'
    );
    assert(
      whiteRes.panels.length === 4 &&
        !whiteRes.is_splash &&
        whiteRes.analyzedByModel === 'local-offline-slicer',
      `Expected 4 panels for white-gutter 2x2 grid, got ${whiteRes.panels.length}`
    );
    assert(
      whiteRes.panels[0].box_2d[1] < whiteRes.panels[1].box_2d[1] &&
        whiteRes.panels[0].box_2d[0] < whiteRes.panels[2].box_2d[0],
      'Expected LTR reading order (top-left, top-right, bottom-left, bottom-right)'
    );

    const blackRes = detectPanelsFromGrayscaleGrid(
      makeSynthetic2x2(8, 210),
      'rtl'
    );
    assert(
      blackRes.panels.length === 4 && !blackRes.is_splash,
      `Expected 4 panels for black-gutter 2x2 grid, got ${blackRes.panels.length}`
    );
    assert(
      blackRes.panels[0].box_2d[1] > blackRes.panels[1].box_2d[1],
      'Expected RTL reading order (top-right before top-left)'
    );
  }
);

// ---------------------------------------------------------------------------
// v12.1: Chained Stacked Protruding Bubbles & Mis-Linked Bubble Reassignment
// ---------------------------------------------------------------------------
runTest(
  'Stacked chained protruding bubbles ("HOLY--" above "LOOK AT HIM!") are 100% enclosed and never clipped by pixel snapper',
  () => {
    // Build a synthetic 200x300 luminance grid with a dark ink top border at y = 180 (norm 600)
    const width = 200;
    const height = 300;
    const data = new Uint8Array(width * height).fill(250);
    for (let x = 20; x < 180; x++) {
      for (let y = 180; y < 183; y++) {
        data[y * width + x] = 10; // dark ink panel frame
      }
      for (let y = 183; y < 270; y++) {
        data[y * width + x] = 180; // panel artwork
      }
    }
    const grid: PageLuminanceGrid = {width, height, luma: data};

    // Panel raw_box starts slightly above the ink line (y = 585), while "LOOK AT HIM!" protrudes
    // across the top edge (540..630) and "HOLY--" is stacked directly above it (485..538, 0% overlap with panel!)
    const rawPanels: ComicPanel[] = [
      {id: 'p1', box_2d: [585, 100, 900, 900], text_ids: ['t_look']},
    ];
    const textBoxes: TextBox[] = [
      {id: 't_holy', box_2d: [485, 250, 538, 430], kind: 'bubble'},
      {id: 't_look', box_2d: [540, 220, 630, 480], kind: 'bubble'},
    ];

    const snapped = snapPanelBoxesToPixelGrid(rawPanels, textBoxes, grid);
    assert(
      snapped[0].box_2d[0] <= 585,
      `Pixel snapper must NOT snap inward across protruding bubble (got top=${snapped[0].box_2d[0]})`
    );

    const resolved = resolveTextSafePanels(
      {
        is_splash: false,
        panels: snapped,
        text_boxes: textBoxes,
        analysisVersion: CURRENT_ANALYSIS_VERSION,
        analyzedAt: Date.now(),
      },
      'normal',
      'ltr'
    );

    const p1 = resolved[0];
    assert(
      p1.text_boxes.some((t) => t.id === 't_holy') &&
        p1.text_boxes.some((t) => t.id === 't_look'),
      'Both stacked bubbles ("HOLY--" and "LOOK AT HIM!") must belong to Panel 1'
    );
    assert(
      p1.safe_box[0] <= 485 - 18,
      `Expected safe_box top <= ${485 - 18} to protect "HOLY--" with generous margin, got ${p1.safe_box[0]}`
    );
  }
);

runTest(
  'Mis-linked bubble sitting >= 70% inside Panel B is reassigned to Panel B instead of stretching Panel A',
  () => {
    const analysis: PageAnalysis = {
      is_splash: false,
      panels: [
        // Panel A (top) erroneously linked t_b in text_ids!
        {id: 'pA', box_2d: [40, 40, 380, 960], text_ids: ['t_a', 't_b']},
        // Panel B (middle) actually contains 100% of t_b
        {id: 'pB', box_2d: [420, 40, 820, 960], text_ids: []},
      ],
      text_boxes: [
        {id: 't_a', box_2d: [60, 80, 150, 320], kind: 'bubble'},
        {id: 't_b', box_2d: [500, 120, 620, 420], kind: 'bubble'},
      ],
      analysisVersion: CURRENT_ANALYSIS_VERSION,
      analyzedAt: Date.now(),
    };

    const resolved = resolveTextSafePanels(analysis, 'normal', 'ltr');
    const pA = resolved.find((p) => p.id === 'pA')!;
    const pB = resolved.find((p) => p.id === 'pB')!;

    assert(
      !pA.text_boxes.some((t) => t.id === 't_b') &&
        pB.text_boxes.some((t) => t.id === 't_b'),
      't_b (>= 70% inside Panel B) must be reassigned to Panel B'
    );
    assert(
      pA.safe_box[2] < 420,
      `Panel A must NOT droop down into Panel B (got safe_box bottom=${pA.safe_box[2]})`
    );
  }
);

await runAsync429Tests();
