import JSZip from 'jszip';
import type {ComicMeta, ComicPage, PageAnalysis} from '../types/comic';
import {buildComicId} from './storage';

interface DemoBubbleSpec {
  id: string;
  panel_id: string;
  order: number;
  type: 'speech' | 'thought' | 'narration' | 'sfx' | 'title';
  box_2d: [number, number, number, number];
  speaker?: string;
  original_text: string;
  russian_text: string;
  style: 'normal' | 'shout' | 'whisper' | 'caption';
}

interface DemoPanelSpec {
  id: string;
  box_2d: [number, number, number, number];
  bgGradient: [string, string];
  sceneType: 'city' | 'detective' | 'android' | 'core' | 'action' | 'portal';
}

interface DemoPageSpec {
  pageNumber: number;
  summary: string;
  tone: string;
  panels: DemoPanelSpec[];
  bubbles: DemoBubbleSpec[];
}

const DEMO_PAGES: DemoPageSpec[] = [
  {
    pageNumber: 1,
    summary: 'Детектив Кира Вэнс прибывает в Сектор-9 Нео-Касабланки во время кислотного дождя, расследуя кражу Хроно-Ядра.',
    tone: 'Киберпанк-нуар, напряжённый детектив',
    panels: [
      {
        id: 'p1',
        box_2d: [25, 30, 345, 970],
        bgGradient: ['#0F172A', '#1E1B4B'],
        sceneType: 'city',
      },
      {
        id: 'p2',
        box_2d: [365, 30, 665, 485],
        bgGradient: ['#18181B', '#27272A'],
        sceneType: 'detective',
      },
      {
        id: 'p3',
        box_2d: [365, 510, 665, 970],
        bgGradient: ['#1E1B4B', '#31102F'],
        sceneType: 'android',
      },
      {
        id: 'p4',
        box_2d: [685, 30, 975, 970],
        bgGradient: ['#090D16', '#1F2937'],
        sceneType: 'core',
      },
    ],
    bubbles: [
      {
        id: 'b1',
        panel_id: 'p1',
        order: 1,
        type: 'narration',
        box_2d: [45, 55, 130, 560],
        original_text: 'NEO-CASABLANCA. SECTOR 9. 02:14 AM AFTER THE TIME FRACTURE.',
        russian_text: 'НЕО-КАСАБЛАНКА. СЕКТОР 9. 02:14 НОЧИ ПОСЛЕ РАЗЛОМА ВРЕМЕНИ.',
        style: 'caption',
      },
      {
        id: 'b2',
        panel_id: 'p1',
        order: 2,
        type: 'title',
        box_2d: [220, 480, 320, 945],
        original_text: 'CHRONO-NOIR: ECLIPSE PROTOCOL',
        russian_text: 'ХРОНО-НУАР: ПРОТОКОЛ ЗАТМЕНИЯ',
        style: 'shout',
      },
      {
        id: 'b3',
        panel_id: 'p2',
        order: 3,
        type: 'thought',
        box_2d: [385, 50, 495, 455],
        speaker: 'Кира Вэнс',
        original_text: 'Three Chrono-Cores stolen in one night... The Syndicate never moves this fast.',
        russian_text: 'Три Хроно-Ядра украдены за одну ночь... Синдикат никогда не действует так быстро.',
        style: 'whisper',
      },
      {
        id: 'b4',
        panel_id: 'p3',
        order: 4,
        type: 'speech',
        box_2d: [385, 535, 500, 945],
        speaker: 'Агент Вектор',
        original_text: 'DETECTIVE VANCE! STEP BACK FROM THE VAULT—THE TEMPORAL SEAL IS STILL UNSTABLE!',
        russian_text: 'ДЕТЕКТИВ ВЭНС! ОТОЙДИТЕ ОТ ХРАНИЛИЩА — ВРЕМЕННАЯ ПЕЧАТЬ ЕЩЁ НЕСТАБИЛЬНА!',
        style: 'shout',
      },
      {
        id: 'b5',
        panel_id: 'p4',
        order: 5,
        type: 'speech',
        box_2d: [710, 60, 825, 520],
        speaker: 'Кира Вэнс',
        original_text: 'Relax, Vector. Whoever cracked this vault didn’t use explosives. They reversed its clock by ten years.',
        russian_text: 'Расслабься, Вектор. Тот, кто вскрыл сейф, не использовал взрывчатку. Он отмотал его время на десять лет назад.',
        style: 'normal',
      },
      {
        id: 'b6',
        panel_id: 'p4',
        order: 6,
        type: 'sfx',
        box_2d: [840, 630, 945, 930],
        original_text: 'VZZZZT-KRAK!',
        russian_text: 'ВЗЗЗТ-ХРЯСЬ!',
        style: 'shout',
      },
    ],
  },
  {
    pageNumber: 2,
    summary: 'Сканер Киры обнаруживает фантомный след архитектора Архимеда, который оставил зашифрованное послание внутри временной петли.',
    tone: 'Динамичный сай-фай триллер',
    panels: [
      {
        id: 'p1',
        box_2d: [25, 30, 480, 970],
        bgGradient: ['#1E1B4B', '#0F172A'],
        sceneType: 'portal',
      },
      {
        id: 'p2',
        box_2d: [505, 30, 975, 490],
        bgGradient: ['#111827', '#1F2937'],
        sceneType: 'detective',
      },
      {
        id: 'p3',
        box_2d: [505, 515, 975, 970],
        bgGradient: ['#2E1065', '#1E1B4B'],
        sceneType: 'action',
      },
    ],
    bubbles: [
      {
        id: 'b1',
        panel_id: 'p1',
        order: 1,
        type: 'narration',
        box_2d: [45, 55, 125, 550],
        original_text: 'INSIDE THE VAULT, RESIDUAL CHRONONS FORM A HOLOGRAPHIC ECHO.',
        russian_text: 'ВНУТРИ ХРАНИЛИЩА ОСТАТОЧНЫЕ ХРОНОНЫ СЛОЖИЛИСЬ В ГОЛОГРАФИЧЕСКОЕ ЭХО.',
        style: 'caption',
      },
      {
        id: 'b2',
        panel_id: 'p1',
        order: 2,
        type: 'speech',
        box_2d: [155, 510, 290, 945],
        speaker: 'Архимед',
        original_text: 'If you are reading this, Kira, tomorrow has already been erased. Meet me at Clocktower Zero.',
        russian_text: 'Если ты читаешь это, Кира, завтрашний день уже стёрт. Жду тебя у Часовой Башни Ноль.',
        style: 'normal',
      },
      {
        id: 'b3',
        panel_id: 'p2',
        order: 3,
        type: 'speech',
        box_2d: [530, 55, 675, 465],
        speaker: 'Кира Вэнс',
        original_text: 'Archimedes?! That’s impossible... he vanished during the orbital collapse five years ago.',
        russian_text: 'Архимед?! Это невозможно... он исчез во время орбитального коллапса пять лет назад.',
        style: 'normal',
      },
      {
        id: 'b4',
        panel_id: 'p3',
        order: 4,
        type: 'speech',
        box_2d: [530, 540, 680, 945],
        speaker: 'Агент Вектор',
        original_text: 'WE HAVE INCOMING DRONES ON THE ROOF! THEY ARE LOCKING DOWN THE WHOLE SECTOR!',
        russian_text: 'НА КРЫШЕ БОЕВЫЕ ДРОНЫ! ОНИ БЛОКИРУЮТ ВЕСЬ СЕКТОР!',
        style: 'shout',
      },
      {
        id: 'b5',
        panel_id: 'p3',
        order: 5,
        type: 'speech',
        box_2d: [795, 545, 940, 945],
        speaker: 'Кира Вэнс',
        original_text: 'Fire up the skimmer, Vector. We’re going to Clocktower Zero before midnight strikes twice!',
        russian_text: 'Заводи скиммер, Вектор. Летим к Часовой Башне Ноль, пока полночь не пробила дважды!',
        style: 'shout',
      },
    ],
  },
  {
    pageNumber: 3,
    summary: 'Погоня над неоновыми магистралями: Кира и Вектор прорываются сквозь кордон дронов Синдиката к Часовой Башне Ноль.',
    tone: 'Высокооктановый экшен',
    panels: [
      {
        id: 'p1',
        box_2d: [25, 30, 330, 970],
        bgGradient: ['#1E1B4B', '#3B0764'],
        sceneType: 'action',
      },
      {
        id: 'p2',
        box_2d: [350, 30, 650, 610],
        bgGradient: ['#0F172A', '#1E293B'],
        sceneType: 'android',
      },
      {
        id: 'p3',
        box_2d: [350, 630, 650, 970],
        bgGradient: ['#31102F', '#1E1B4B'],
        sceneType: 'detective',
      },
      {
        id: 'p4',
        box_2d: [670, 30, 975, 970],
        bgGradient: ['#090D16', '#1E1B4B'],
        sceneType: 'city',
      },
    ],
    bubbles: [
      {
        id: 'b1',
        panel_id: 'p1',
        order: 1,
        type: 'sfx',
        box_2d: [50, 60, 145, 420],
        original_text: 'WHOOOOSH-JET!',
        russian_text: 'ВЖЖЖУХ-ФОРСАЖ!',
        style: 'shout',
      },
      {
        id: 'b2',
        panel_id: 'p1',
        order: 2,
        type: 'speech',
        box_2d: [60, 480, 210, 945],
        speaker: 'Агент Вектор',
        original_text: 'SHIELDS AT 34%! TWO INTERCEPTORS right ON OUR TAIL!',
        russian_text: 'ЩИТЫ НА 34%! ДВА ПЕРЕХВАТЧИКА ПРЯМО У НАС НА ХВОСТЕ!',
        style: 'shout',
      },
      {
        id: 'b3',
        panel_id: 'p2',
        order: 3,
        type: 'speech',
        box_2d: [375, 55, 510, 580],
        speaker: 'Кира Вэнс',
        original_text: 'Cut the main thrusters on my mark. Let them overshoot into the temporal wake!',
        russian_text: 'Вырубай главные двигатели по моей команде. Пусть проскочат прямо во временной след!',
        style: 'normal',
      },
      {
        id: 'b4',
        panel_id: 'p3',
        order: 4,
        type: 'thought',
        box_2d: [375, 650, 535, 950],
        speaker: 'Кира Вэнс',
        original_text: 'Hang on, Archimedes. After five years, you owe me answers.',
        russian_text: 'Держись, Архимед. Спустя пять лет ты задолжал мне ответы.',
        style: 'whisper',
      },
      {
        id: 'b5',
        panel_id: 'p4',
        order: 5,
        type: 'narration',
        box_2d: [695, 55, 790, 620],
        original_text: 'AHEAD OF THEM, CLOCKTOWER ZERO PIERCES THE STORM—ITS HANDS FROZEN AT 11:59.',
        russian_text: 'ВПЕРЕДИ СКВОЗЬ ШТОРМ ПРОСТУПАЕТ ЧАСОВАЯ БАШНЯ НОЛЬ — ЕЁ СТРЕЛКИ ЗАСТЫЛИ НА 11:59.',
        style: 'caption',
      },
      {
        id: 'b6',
        panel_id: 'p4',
        order: 6,
        type: 'speech',
        box_2d: [825, 485, 950, 945],
        speaker: 'Кира Вэнс',
        original_text: 'We made it. Now let’s see who really controls the clock of Neo-Casablanca.',
        russian_text: 'Мы прорвались. А теперь посмотрим, кто на самом деле управляет часами Нео-Касабланки.',
        style: 'normal',
      },
    ],
  },
];

function wrapTextCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
) {
  const words = text.split(' ');
  const lines: string[] = [];
  let currentLine = words[0] || '';

  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    const width = ctx.measureText(currentLine + ' ' + word).width;
    if (width < maxWidth) {
      currentLine += ' ' + word;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }
  lines.push(currentLine);

  const totalHeight = lines.length * lineHeight;
  let startY = y - totalHeight / 2 + lineHeight / 2;

  for (const line of lines) {
    ctx.fillText(line, x, startY);
    startY += lineHeight;
  }
}

function drawPanelArtwork(
  ctx: CanvasRenderingContext2D,
  panel: DemoPanelSpec,
  W: number,
  H: number
) {
  const [ymin, xmin, ymax, xmax] = panel.box_2d;
  const px = (xmin / 1000) * W;
  const py = (ymin / 1000) * H;
  const pw = ((xmax - xmin) / 1000) * W;
  const ph = ((ymax - ymin) / 1000) * H;

  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, pw, ph);
  ctx.clip();

  // Panel background gradient
  const grad = ctx.createLinearGradient(px, py, px + pw, py + ph);
  grad.addColorStop(0, panel.bgGradient[0]);
  grad.addColorStop(1, panel.bgGradient[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(px, py, pw, ph);

  // Subtle comic halftone / grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  for (let gx = px; gx < px + pw; gx += 28) {
    ctx.beginPath();
    ctx.moveTo(gx, py);
    ctx.lineTo(gx - 20, py + ph);
    ctx.stroke();
  }

  // Scene specific comic illustration
  if (panel.sceneType === 'city') {
    // Cyberpunk skyscrapers & glowing clocktower
    ctx.fillStyle = '#070A12';
    const bCount = 12;
    for (let i = 0; i < bCount; i++) {
      const bw = pw / bCount + 12;
      const bh = ph * (0.35 + ((i * 37) % 50) / 100);
      const bx = px + i * (pw / bCount);
      const by = py + ph - bh;
      ctx.fillRect(bx, by, bw, bh);

      // Windows
      ctx.fillStyle = i % 2 === 0 ? 'rgba(56, 189, 248, 0.45)' : 'rgba(245, 158, 11, 0.4)';
      for (let wy = by + 15; wy < py + ph - 15; wy += 22) {
        ctx.fillRect(bx + 8, wy, bw - 20, 6);
      }
      ctx.fillStyle = '#070A12';
    }

    // Glowing Clocktower Moon
    ctx.beginPath();
    ctx.arc(px + pw * 0.78, py + ph * 0.36, Math.min(pw, ph) * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#F59E0B';
    ctx.stroke();
  } else if (panel.sceneType === 'detective') {
    // Noir Detective Kira Vance silhouette with glowing visor/collar
    const cx = px + pw * 0.52;
    const cy = py + ph * 0.72;
    const r = Math.min(pw, ph) * 0.36;

    // Dramatic rim light
    const rim = ctx.createRadialGradient(cx, cy - r * 0.3, 10, cx, cy, r * 1.4);
    rim.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
    rim.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rim;
    ctx.fillRect(px, py, pw, ph);

    // Trenchcoat collar & shoulders
    ctx.fillStyle = '#090D16';
    ctx.beginPath();
    ctx.moveTo(cx - r * 1.1, py + ph);
    ctx.lineTo(cx - r * 0.55, cy - r * 0.25);
    ctx.lineTo(cx + r * 0.55, cy - r * 0.25);
    ctx.lineTo(cx + r * 1.1, py + ph);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#38BDF8';
    ctx.stroke();

    // Head & cyber visor
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.5, r * 0.38, 0, Math.PI * 2);
    ctx.fillStyle = '#1E293B';
    ctx.fill();
    ctx.stroke();

    // Glowing cyan visor
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(cx - r * 0.26, cy - r * 0.56, r * 0.52, r * 0.12);
  } else if (panel.sceneType === 'android') {
    // Agent Vector tactical synth frame
    const cx = px + pw * 0.48;
    const cy = py + ph * 0.74;
    const r = Math.min(pw, ph) * 0.34;

    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.45, r * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#F43F5E';
    ctx.stroke();

    // Tactical HUD eye
    ctx.beginPath();
    ctx.arc(cx + r * 0.1, cy - r * 0.48, r * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = '#F43F5E';
    ctx.fill();

    // Armor shoulders
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(cx - r * 0.85, cy - r * 0.05, r * 1.7, ph);
    ctx.strokeRect(cx - r * 0.85, cy - r * 0.05, r * 1.7, ph);
  } else if (panel.sceneType === 'core' || panel.sceneType === 'portal') {
    // Temporal Vault & Chrono-Core rings
    const cx = px + pw * 0.5;
    const cy = py + ph * 0.55;
    const maxR = Math.min(pw, ph) * 0.38;

    for (let ring = 3; ring >= 1; ring--) {
      ctx.beginPath();
      ctx.arc(cx, cy, (maxR * ring) / 3, 0, Math.PI * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = ring % 2 === 0 ? '#38BDF8' : '#F59E0B';
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
  } else if (panel.sceneType === 'action') {
    // High-speed skimmer chase with speed lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) {
      const ly = py + (i * ph) / 14;
      ctx.beginPath();
      ctx.moveTo(px, ly);
      ctx.lineTo(px + pw, ly - 35);
      ctx.stroke();
    }

    // Skimmer silhouette
    const sx = px + pw * 0.25;
    const sy = py + ph * 0.62;
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + pw * 0.35, sy - 28);
    ctx.lineTo(sx + pw * 0.22, sy + 24);
    ctx.closePath();
    ctx.fill();
  }

  // Crisp comic panel border
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#F8FAFC';
  ctx.strokeRect(px, py, pw, ph);
  ctx.restore();
}

function drawEnglishBubble(
  ctx: CanvasRenderingContext2D,
  b: DemoBubbleSpec,
  W: number,
  H: number
) {
  const [ymin, xmin, ymax, xmax] = b.box_2d;
  const bx = (xmin / 1000) * W;
  const by = (ymin / 1000) * H;
  const bw = ((xmax - xmin) / 1000) * W;
  const bh = ((ymax - ymin) / 1000) * H;

  ctx.save();
  if (b.type === 'narration') {
    ctx.fillStyle = '#FEF3C7';
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 3;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.fillStyle = '#0F172A';
  } else if (b.type === 'sfx' || b.type === 'title') {
    ctx.fillStyle = '#F59E0B';
    ctx.strokeStyle = '#090D16';
    ctx.lineWidth = 4;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.fillStyle = '#090D16';
  } else {
    // Rounded speech or thought bubble
    const radius = Math.min(26, bh * 0.35);
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, radius);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0F172A';
  }

  ctx.font = 'bold 17px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  wrapTextCanvas(ctx, b.original_text, bx + bw / 2, by + bh / 2, bw - 24, 21);
  ctx.restore();
}

export function generateDemoComicData(): {
  meta: ComicMeta;
  pages: ComicPage[];
} {
  const W = 900;
  const H = 1350;

  const pages: ComicPage[] = DEMO_PAGES.map((spec, idx) => {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Page dark border background
    ctx.fillStyle = '#07070A';
    ctx.fillRect(0, 0, W, H);

    // Draw panels
    for (const panel of spec.panels) {
      drawPanelArtwork(ctx, panel, W, H);
    }

    // Draw original English speech bubbles onto the artwork so holding "EN / Оригинал" reveals authentic English lettering
    for (const bubble of spec.bubbles) {
      drawEnglishBubble(ctx, bubble, W, H);
    }

    // Page number footer
    ctx.fillStyle = '#94A3B8';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`CHRONO-NOIR #1 — PAGE 0${spec.pageNumber}`, W - 28, H - 10);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);

    const analysis: PageAnalysis = {
      is_splash: false,
      page_summary: spec.summary,
      detected_tone: spec.tone,
      has_translation: true,
      new_characters: [
        {original: 'Kira Vance', russian: 'Кира Вэнс'},
        {original: 'Agent Vector', russian: 'Агент Вектор'},
        {original: 'Archimedes', russian: 'Архимед'},
      ],
      text_boxes: spec.bubbles.map((b) => ({
        id: b.id,
        box_2d: b.box_2d,
        kind:
          b.type === 'narration'
            ? 'caption'
            : b.type === 'title' || b.type === 'sfx'
            ? 'title'
            : 'bubble',
        speaker: b.speaker,
        original_text: b.original_text,
        russian_text: b.russian_text,
      })),
      panels: spec.panels.map((p) => ({
        id: p.id,
        box_2d: p.box_2d,
        text_ids: spec.bubbles
          .filter((b) => b.panel_id === p.id)
          .map((b) => b.id),
      })),
      bubbles: spec.bubbles.map((b) => ({
        id: b.id,
        panel_id: b.panel_id,
        order: b.order,
        type: b.type,
        box_2d: b.box_2d,
        speaker: b.speaker,
        original_text: b.original_text,
        russian_text: b.russian_text,
        style: b.style,
      })),
      analyzedAt: Date.now(),
    };

    return {
      index: idx,
      name: `page_0${spec.pageNumber}.jpg`,
      mimeType: 'image/jpeg',
      dataUrl,
      width: W,
      height: H,
      analysis,
      status: 'done',
    };
  });

  const fileName = 'Chrono_Noir_01_Eclipse.cbz';
  const fileSize = 1482900;
  const id = buildComicId(fileName, fileSize);

  const meta: ComicMeta = {
    id,
    title: 'Chrono-Noir #1: Протокол Затмения',
    fileName,
    fileSize,
    pageCount: pages.length,
    analyzedCount: pages.length,
    lastPageIndex: 0,
    lastBubbleIndex: 0,
    coverDataUrl: pages[0].dataUrl,
    readingDirection: 'ltr',
    rollingContext: {
      previousSummary: DEMO_PAGES[DEMO_PAGES.length - 1].summary,
      characterGlossary: {
        'Kira Vance': 'Кира Вэнс',
        'Agent Vector': 'Агент Вектор',
        'Archimedes': 'Архимед',
        'Clocktower Zero': 'Часовая Башня Ноль',
      },
      tone: 'Киберпанк-нуар, напряжённый детектив',
    },
    addedAt: Date.now(),
    updatedAt: Date.now(),
    isDemo: true,
  };

  return {meta, pages};
}

export async function exportComicAsCbzBlob(pages: ComicPage[]): Promise<Blob> {
  const zip = new JSZip();
  for (const page of pages) {
    const b64 = page.dataUrl.includes('base64,')
      ? page.dataUrl.split('base64,')[1]
      : page.dataUrl;
    const fileName = `page_${String(page.index + 1).padStart(2, '0')}.jpg`;
    zip.file(fileName, b64, {base64: true});
  }
  return await zip.generateAsync({type: 'blob'});
}
