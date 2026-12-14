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

export interface GpuPageAsset {
  url: string;
  width: number;
  height: number;
}

export const MAX_GPU_PAGE_SINGLE_WIDTH = 2000;
export const MAX_GPU_PAGE_SPREAD_WIDTH = 3200;
export const MAX_GPU_PAGE_MAX_HEIGHT = 2800;
const MAX_GPU_PAGE_WIDTH = MAX_GPU_PAGE_SINGLE_WIDTH;
const MAX_GPU_PAGE_CACHE = 14;
const gpuPageCache = new Map<string, GpuPageAsset>();
const gpuPageInFlight = new Map<string, Promise<GpuPageAsset>>();

/**
 * Synchronous lookup for an already pre-decoded GPU-friendly page texture.
 * Allows instant first-frame rendering when flipping to a pre-decoded next page.
 */
export function getCachedGpuPageAsset(
  pageDataUrl: string,
  maxWidth = MAX_GPU_PAGE_WIDTH
): GpuPageAsset | undefined {
  const key = `${getImageKey(pageDataUrl)}_w${maxWidth}`;
  const cached = gpuPageCache.get(key);
  if (cached) {
    gpuPageCache.delete(key);
    gpuPageCache.set(key, cached);
  }
  return cached;
}

/**
 * Caps oversized comic scans (>1800px wide) to a GPU-friendly resolution (default 1800px wide)
 * via cached Blob ObjectURL and pre-decodes it (`img.decode()`).
 * Pages <= 1800px wide are kept untouched at native resolution and pre-decoded in place.
 */
export async function getGpuOptimizedPageAsset(
  pageDataUrl: string,
  maxWidth = MAX_GPU_PAGE_WIDTH
): Promise<GpuPageAsset> {
  const key = `${getImageKey(pageDataUrl)}_w${maxWidth}`;
  const cached = gpuPageCache.get(key);
  if (cached) {
    gpuPageCache.delete(key);
    gpuPageCache.set(key, cached);
    return cached;
  }

  const existingPromise = gpuPageInFlight.get(key);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<GpuPageAsset> => {
    const img = await loadHighResImage(pageDataUrl);
    const natW = img.naturalWidth || img.width || 900;
    const natH = img.naturalHeight || img.height || 1350;

    const isSpread = natW > natH * 1.05;
    const maxAllowedW =
      maxWidth === MAX_GPU_PAGE_WIDTH
        ? isSpread
          ? MAX_GPU_PAGE_SPREAD_WIDTH
          : MAX_GPU_PAGE_SINGLE_WIDTH
        : maxWidth;
    const maxAllowedH = MAX_GPU_PAGE_MAX_HEIGHT;
    const scale = Math.min(1, maxAllowedW / natW, maxAllowedH / natH);

    let asset: GpuPageAsset;
    if (scale >= 1) {
      asset = {url: pageDataUrl, width: natW, height: natH};
    } else {
      const outW = Math.max(16, Math.round(natW * scale));
      const outH = Math.max(16, Math.round(natH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d', {alpha: false});

      if (!ctx) {
        asset = {url: pageDataUrl, width: natW, height: natH};
      } else {
        ctx.fillStyle = '#09090D';
        ctx.fillRect(0, 0, outW, outH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, outW, outH);

        const url = await new Promise<string>((resolve) => {
          canvas.toBlob(
            (blob) => {
              if (blob) {
                resolve(URL.createObjectURL(blob));
              } else {
                resolve(pageDataUrl);
              }
            },
            'image/jpeg',
            0.94
          );
        });

        await preloadDecodedUrl(url);
        asset = {url, width: outW, height: outH};
      }
    }

    if (gpuPageCache.size >= MAX_GPU_PAGE_CACHE) {
      const oldestKey = gpuPageCache.keys().next().value;
      if (oldestKey) {
        const oldVal = gpuPageCache.get(oldestKey);
        if (oldVal && oldVal.url.startsWith('blob:')) {
          URL.revokeObjectURL(oldVal.url);
        }
        gpuPageCache.delete(oldestKey);
      }
    }
    gpuPageCache.set(key, asset);
    return asset;
  })().finally(() => {
    gpuPageInFlight.delete(key);
  });

  gpuPageInFlight.set(key, task);
  return task;
}

/**
 * Warms & pre-decodes the next comic page image in the background so page flips have zero stutter.
 */
export function predecodePageImage(
  pageDataUrl: string | undefined,
  maxWidth = MAX_GPU_PAGE_WIDTH
): void {
  if (!pageDataUrl) return;
  void getGpuOptimizedPageAsset(pageDataUrl, maxWidth).catch(() => {
    // Ignore background pre-decode errors
  });
}

export async function getPageNaturalDimensions(
  pageDataUrl: string
): Promise<{width: number; height: number; aspect: number}> {
  const img = await loadHighResImage(pageDataUrl);
  const width = img.naturalWidth || img.width || 900;
  const height = img.naturalHeight || img.height || 1350;
  return {width, height, aspect: width / Math.max(1, height)};
}
