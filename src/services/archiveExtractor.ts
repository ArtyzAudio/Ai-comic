import JSZip from 'jszip';
import {createExtractorFromData} from 'node-unrar-js';
import unrarWasmAssetUrl from 'node-unrar-js/esm/js/unrar.wasm?url';
import type {ComicPage} from '../types/comic';

const SUPPORTED_ARCHIVE_EXTS = new Set(['.cbz', '.cbr', '.zip', '.rar']);
const SUPPORTED_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
]);

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

let cachedWasmBinaryPromise: Promise<ArrayBuffer> | null = null;

function isValidWasmBinary(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 8) return false;
  const view = new Uint8Array(buf, 0, 4);
  // WASM magic header: 0x00 0x61 0x73 0x6D ("\0asm")
  return (
    view[0] === 0x00 &&
    view[1] === 0x61 &&
    view[2] === 0x73 &&
    view[3] === 0x6d
  );
}

/**
 * Loads unrar.wasm binary reliably in both Vite dev/preview and GitHub Pages/static builds.
 * Tries the bundled Vite ?url asset first, then falls back to `${import.meta.env.BASE_URL}unrar.wasm`.
 */
async function loadUnrarWasmBinary(): Promise<ArrayBuffer> {
  if (!cachedWasmBinaryPromise) {
    cachedWasmBinaryPromise = (async () => {
      const baseUrl = import.meta.env.BASE_URL || './';
      const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
      const publicUnrarUrl = `${normalizedBase}unrar.wasm`;
      const candidateUrls = [unrarWasmAssetUrl, publicUnrarUrl];
      for (const url of candidateUrls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          if (isValidWasmBinary(buf)) {
            return buf;
          }
        } catch {
          // Try next candidate URL
        }
      }
      cachedWasmBinaryPromise = null;
      throw new Error(
        'Не удалось загрузить модуль распаковки RAR (unrar.wasm). Проверьте подключение и обновите страницу.'
      );
    })();
  }
  return cachedWasmBinaryPromise;
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export function isSupportedFile(filename: string): boolean {
  const ext = getExtension(filename);
  return SUPPORTED_ARCHIVE_EXTS.has(ext) || SUPPORTED_IMAGE_EXTS.has(ext);
}

function isJunkEntry(entryPath: string): boolean {
  const normalized = entryPath.replace(/\\/g, '/');
  if (normalized.includes('__MACOSX/')) return true;
  const parts = normalized.split('/');
  const baseName = parts[parts.length - 1] || '';
  if (
    !baseName ||
    baseName.startsWith('.') ||
    baseName === 'Thumbs.db' ||
    baseName === '.DS_Store'
  ) {
    return true;
  }
  const ext = getExtension(baseName);
  return !SUPPORTED_IMAGE_EXTS.has(ext);
}

function getMimeType(filename: string): string {
  const ext = getExtension(filename);
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.avif':
      return 'image/avif';
    case '.bmp':
      return 'image/bmp';
    default:
      return 'image/jpeg';
  }
}

function readBlobAsDataUrl(blob: Blob, label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(new Error(`Ошибка чтения изображения ${label}`));
    reader.readAsDataURL(blob);
  });
}

/**
 * Inspects the first 8 magic bytes of an ArrayBuffer:
 * - PK (0x50 0x4B 0x03 0x04) -> 'zip'
 * - Rar! (0x52 0x61 0x72 0x21) -> 'rar' (covers both RAR4 and RAR5)
 */
function detectArchiveMagic(buffer: ArrayBuffer): 'zip' | 'rar' | 'unknown' {
  if (buffer.byteLength < 4) return 'unknown';
  const bytes = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  // PK\x03\x04 (or PK header)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return 'zip';
  }
  // Rar! (0x52 0x61 0x72 0x21)
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x21
  ) {
    return 'rar';
  }
  return 'unknown';
}

/**
 * 100% Client-Side ZIP / CBZ extraction using JSZip.
 */
async function extractZipClientSide(
  arrayBuffer: ArrayBuffer,
  extLabel: string,
  onProgress?: (msg: string) => void
): Promise<ComicPage[]> {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const validPaths = Object.keys(zip.files)
    .filter((p) => {
      const entry = zip.files[p];
      return entry && !entry.dir && !isJunkEntry(p);
    })
    .sort((a, b) => naturalCollator.compare(a, b));

  const total = validPaths.length;
  const pages: ComicPage[] = [];

  for (let i = 0; i < total; i++) {
    const pathKey = validPaths[i];
    const entry = zip.files[pathKey];
    onProgress?.(
      `Распаковка ${extLabel} локально: ${i + 1} / ${total} стр...`
    );
    if (i % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }

    const uint8 = await entry.async('uint8array');
    const mimeType = getMimeType(pathKey);
    const pageName =
      pathKey.replace(/\\/g, '/').split('/').pop() || `page_${i + 1}.jpg`;
    const blob = new Blob([new Uint8Array(uint8)], {type: mimeType});
    const dataUrl = await readBlobAsDataUrl(blob, pageName);

    pages.push({
      index: i,
      name: pageName,
      mimeType,
      dataUrl,
      status: 'pending',
    });
  }
  return pages;
}

/**
 * 100% Client-Side RAR4 / RAR5 (.CBR / .RAR) extraction using node-unrar-js (WASM).
 * ZERO network upload of the archive to the backend!
 */
async function extractRarClientSide(
  arrayBuffer: ArrayBuffer,
  onProgress?: (msg: string) => void
): Promise<ComicPage[]> {
  onProgress?.('Инициализация WASM-модуля для распаковки .CBR...');
  const wasmBinary = await loadUnrarWasmBinary();

  // Pass a fresh copy of the ArrayBuffer in case node-unrar-js detaches or mutates it
  const dataCopy = arrayBuffer.slice(0);
  const extractor = await createExtractorFromData({
    wasmBinary,
    data: dataCopy,
  });

  // First pass: count valid image files for accurate progress reporting
  const fileList = extractor.getFileList();
  const validHeaderNames: string[] = [];
  for (const header of fileList.fileHeaders) {
    if (!header.flags.directory && !isJunkEntry(header.name)) {
      validHeaderNames.push(header.name);
    }
  }

  const totalValid = validHeaderNames.length;
  if (totalValid === 0) {
    return [];
  }

  onProgress?.(`Распаковка .CBR локально: 1 / ${totalValid} стр...`);
  await new Promise((r) => setTimeout(r, 0));

  const extracted = extractor.extract({
    files: (header) => !header.flags.directory && !isJunkEntry(header.name),
  });

  const rawExtractedItems: Array<{
    fullPath: string;
    mimeType: string;
    dataUrl: string;
  }> = [];

  let unpackedCount = 0;
  for (const item of extracted.files) {
    if (!item.fileHeader.flags.directory && item.extraction) {
      unpackedCount += 1;
      onProgress?.(
        `Распаковка .CBR локально: ${unpackedCount} / ${totalValid} стр...`
      );
      if (unpackedCount % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }

      const fullPath = item.fileHeader.name;
      const mimeType = getMimeType(fullPath);
      const copyBytes = new Uint8Array(item.extraction);
      const blob = new Blob([copyBytes], {type: mimeType});
      const dataUrl = await readBlobAsDataUrl(blob, fullPath);

      rawExtractedItems.push({
        fullPath,
        mimeType,
        dataUrl,
      });
    }
  }

  // Apply natural alphanumeric sorting (page_2 before page_10)
  rawExtractedItems.sort((a, b) =>
    naturalCollator.compare(a.fullPath, b.fullPath)
  );

  return rawExtractedItems.map((item, idx) => ({
    index: idx,
    name:
      item.fullPath.replace(/\\/g, '/').split('/').pop() ||
      `page_${idx + 1}.jpg`,
    mimeType: item.mimeType,
    dataUrl: item.dataUrl,
    status: 'pending',
  }));
}

export async function extractFilesToPages(
  fileList: File[],
  onProgress?: (msg: string) => void
): Promise<{
  title: string;
  fileName: string;
  fileSize: number;
  pages: ComicPage[];
}> {
  if (fileList.length === 0) {
    throw new Error('Файлы не выбраны.');
  }

  // Validate extensions in code (since iOS Safari <input type="file"> must not restrict accept)
  const validFiles = fileList.filter((f) => isSupportedFile(f.name));
  if (validFiles.length === 0) {
    const attemptedNames = fileList.map((f) => f.name).join(', ');
    throw new Error(
      `Формат не поддерживается (${attemptedNames}). Выберите архив .CBZ, .CBR, .ZIP или изображения (.JPG, .PNG, .WEBP).`
    );
  }

  // Case 1: Single Archive (.cbz, .cbr, .zip, .rar) — 100% Client-Side Extraction!
  const firstFile = validFiles[0];
  const firstExt = getExtension(firstFile.name);

  if (SUPPORTED_ARCHIVE_EXTS.has(firstExt)) {
    onProgress?.(`Чтение архива «${firstFile.name}»...`);
    const fileArrayBuffer = await firstFile.arrayBuffer();
    const magic = detectArchiveMagic(fileArrayBuffer);

    let pages: ComicPage[] = [];
    const extUpper =
      firstExt === '.cbr' || firstExt === '.rar' ? '.CBR' : '.CBZ';

    if (magic === 'zip') {
      // File starts with PK (0x50 0x4B 0x03 0x04) — even if named .cbr, extract directly with JSZip!
      pages = await extractZipClientSide(
        fileArrayBuffer,
        extUpper,
        onProgress
      );
    } else if (magic === 'rar') {
      // File starts with Rar! (0x52 0x61 0x72 0x21) — extract 100% client-side with node-unrar-js WASM!
      pages = await extractRarClientSide(fileArrayBuffer, onProgress);
    } else if (firstExt === '.cbr' || firstExt === '.rar') {
      try {
        pages = await extractRarClientSide(fileArrayBuffer, onProgress);
      } catch {
        pages = await extractZipClientSide(
          fileArrayBuffer,
          extUpper,
          onProgress
        );
      }
    } else {
      try {
        pages = await extractZipClientSide(
          fileArrayBuffer,
          extUpper,
          onProgress
        );
      } catch {
        pages = await extractRarClientSide(fileArrayBuffer, onProgress);
      }
    }

    if (pages.length === 0) {
      throw new Error(
        'В архиве не найдено поддерживаемых изображений (.JPG, .PNG, .WEBP, .GIF).'
      );
    }

    const cleanTitle = firstFile.name
      .replace(/\.(cbz|cbr|zip|rar)$/i, '')
      .replace(/[_-]+/g, ' ');

    return {
      title: cleanTitle,
      fileName: firstFile.name,
      fileSize: firstFile.size,
      pages,
    };
  }

  // Case 2: Multiple (or single) image files selected directly
  const imageFiles = validFiles
    .filter(
      (f) =>
        SUPPORTED_IMAGE_EXTS.has(getExtension(f.name)) && !isJunkEntry(f.name)
    )
    .sort((a, b) => naturalCollator.compare(a.name, b.name));

  if (imageFiles.length === 0) {
    throw new Error('Не найдено подходящих изображений.');
  }

  const pages: ComicPage[] = [];
  let totalSize = 0;

  for (let i = 0; i < imageFiles.length; i++) {
    const imgFile = imageFiles[i];
    totalSize += imgFile.size;
    onProgress?.(
      `Загрузка изображений: ${i + 1} / ${imageFiles.length} стр...`
    );
    const dataUrl = await readBlobAsDataUrl(imgFile, imgFile.name);
    pages.push({
      index: i,
      name: imgFile.name,
      mimeType: getMimeType(imgFile.name),
      dataUrl,
      status: 'pending',
    });
  }

  const baseTitle =
    imageFiles.length === 1
      ? imageFiles[0].name.replace(/\.[^.]+$/, '')
      : `Выпуск (${imageFiles.length} стр.)`;

  return {
    title: baseTitle,
    fileName:
      imageFiles.length === 1
        ? imageFiles[0].name
        : `images_bundle_${imageFiles.length}.cbz`,
    fileSize: totalSize,
    pages,
  };
}
