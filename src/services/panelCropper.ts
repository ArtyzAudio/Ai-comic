import type {Box2D} from '../types/comic';

export interface CroppedPanelResult {
  url: string;
  width: number;
  height: number;
  aspect: number;
}

const MAX_CACHE_ENTRIES = 120;
const MAX_CANVAS_SIDE_PX = 2048;
const cropCache = new Map<string, CroppedPanelResult>();
const imageCache = new Map<string, Promise<HTMLImageElement>>();

function getImageKey(dataUrl: string): string {
  // Fast deterministic fingerprint from length + prefix/suffix
  return `${dataUrl.length}_${dataUrl.slice(24, 56)}_${dataUrl.slice(-24)}`;
}

async function decodeImageSafely(img: HTMLImageElement): Promise<void> {
  if (typeof img.decode === 'function') {
    try {
      await img.decode();
    } catch {
      // Ignore decode rejections on browsers where image is already ready
    }
  }
}

function loadHighResImage(dataUrl: string): Promise<HTMLImageElement> {
  const key = getImageKey(dataUrl);
  const existing = imageCache.get(key);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      decodeImageSafely(img).finally(() => resolve(img));
    };
    img.onerror = () => reject(new Error('Failed to load comic page image'));
    img.src = dataUrl;
  });

  // Cap decoded image cache to 20 pages to protect tablet GPU memory
  if (imageCache.size >= 20) {
    const firstKey = imageCache.keys().next().value;
    if (firstKey) imageCache.delete(firstKey);
  }
  imageCache.set(key, promise);
  return promise;
}

/**
 * Pre-decodes a generated Blob URL before handing it to React <img>
 * so Android Chrome / iOS Safari NEVER flashes a blank white frame.
 */
function preloadDecodedUrl(url: string): Promise<void> {
  return new Promise((resolve) => {
    const preImg = new Image();
    preImg.decoding = 'async';
    preImg.onload = () => {
      decodeImageSafely(preImg).finally(() => resolve());
    };
    preImg.onerror = () => resolve();
    preImg.src = url;
  });
}

/**
 * Crops a panel's exact `safe_box` from the FULL high-resolution original comic page
 * using an offscreen <canvas> with DPR-aware sizing (capped safely at DPR <= 2 and 2048px per side
 * to prevent Android GPU OOM / white-screen errors) and dark #101015 backdrop.
 */
export async function cropPanelFromHighResPage(
  pageDataUrl: string,
  safeBox: Box2D
): Promise<CroppedPanelResult> {
  const dpr =
    typeof window !== 'undefined'
      ? Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      : 1;
  const cacheKey = `${getImageKey(pageDataUrl)}_${safeBox.join('_')}_d${dpr.toFixed(1)}`;
  const cached = cropCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    cropCache.delete(cacheKey);
    cropCache.set(cacheKey, cached);
    return cached;
  }

  const img = await loadHighResImage(pageDataUrl);
  const natW = img.naturalWidth || img.width || 900;
  const natH = img.naturalHeight || img.height || 1350;

  const [ymin, xmin, ymax, xmax] = safeBox;

  // If full page splash, return original directly without re-encoding
  if (ymin <= 2 && xmin <= 2 && ymax >= 998 && xmax >= 998) {
    const fullResult: CroppedPanelResult = {
      url: pageDataUrl,
      width: natW,
      height: natH,
      aspect: natW / Math.max(1, natH),
    };
    cropCache.set(cacheKey, fullResult);
    return fullResult;
  }

  const sx = Math.max(0, Math.floor((xmin / 1000) * natW));
  const sy = Math.max(0, Math.floor((ymin / 1000) * natH));
  const ex = Math.min(natW, Math.ceil((xmax / 1000) * natW));
  const ey = Math.min(natH, Math.ceil((ymax / 1000) * natH));

  const sw = Math.max(16, ex - sx);
  const sh = Math.max(16, ey - sy);

  // Respect DPR (capped at 2) while keeping native resolution intact and staying safely under 2048px GPU limit
  const maxSide = Math.max(sw, sh);
  let targetScale = 1;
  if (maxSide > MAX_CANVAS_SIDE_PX) {
    targetScale = MAX_CANVAS_SIDE_PX / maxSide;
  } else if (maxSide < 720 && dpr > 1) {
    targetScale = Math.min(dpr, 1280 / maxSide);
  }

  const outW = Math.max(16, Math.round(sw * targetScale));
  const outH = Math.max(16, Math.round(sh * targetScale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', {alpha: false});

  if (!ctx) {
    return {
      url: pageDataUrl,
      width: natW,
      height: natH,
      aspect: natW / Math.max(1, natH),
    };
  }

  // Dark canvas backdrop so no white border or blank flash ever appears
  ctx.fillStyle = '#101015';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  // Use Blob ObjectURL for fast, low-memory rendering on Android tablets & iOS
  const url = await new Promise<string>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(URL.createObjectURL(blob));
        } else {
          resolve(canvas.toDataURL('image/jpeg', 0.94));
        }
      },
      'image/jpeg',
      0.94
    );
  });

  // Pre-decode before returning so the rendered <img> never flashes white
  await preloadDecodedUrl(url);

  const result: CroppedPanelResult = {
    url,
    width: sw,
    height: sh,
    aspect: sw / Math.max(1, sh),
  };

  if (cropCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cropCache.keys().next().value;
    if (oldestKey) {
      const oldVal = cropCache.get(oldestKey);
      if (oldVal && oldVal.url.startsWith('blob:')) {
        URL.revokeObjectURL(oldVal.url);
      }
      cropCache.delete(oldestKey);
    }
  }

  cropCache.set(cacheKey, result);
  return result;
}

export async function getPageNaturalDimensions(
  pageDataUrl: string
): Promise<{width: number; height: number; aspect: number}> {
  const img = await loadHighResImage(pageDataUrl);
  const width = img.naturalWidth || img.width || 900;
  const height = img.naturalHeight || img.height || 1350;
  return {width, height, aspect: width / Math.max(1, height)};
}
