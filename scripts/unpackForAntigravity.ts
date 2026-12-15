import fs from 'fs';
import path from 'path';
import {execFileSync} from 'child_process';
import {fileURLToPath} from 'url';
import JSZip from 'jszip';
import {createExtractorFromData} from 'node-unrar-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IMAGE_EXTENSIONS = new Set([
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

function isJunkEntry(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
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
  return !IMAGE_EXTENSIONS.has(path.extname(baseName).toLowerCase());
}

function maybeResizeWithSips(filePath: string, outJpgPath: string): void {
  if (process.platform !== 'darwin') {
    if (filePath !== outJpgPath) {
      fs.copyFileSync(filePath, outJpgPath);
    }
    return;
  }

  try {
    const info = execFileSync(
      'sips',
      ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath],
      {encoding: 'utf-8'}
    );
    const wMatch = info.match(/pixelWidth:\s*(\d+)/);
    const hMatch = info.match(/pixelHeight:\s*(\d+)/);
    const w = wMatch ? Number(wMatch[1]) : 0;
    const h = hMatch ? Number(hMatch[1]) : 0;
    const isSpread = w > h * 1.05;
    const targetMax = isSpread ? 2200 : 1500;
    const longest = Math.max(w, h);

    if (longest > targetMax || filePath !== outJpgPath) {
      const args = [
        ...(longest > targetMax ? ['-Z', String(targetMax)] : []),
        '-s',
        'format',
        'jpeg',
        '-s',
        'formatOptions',
        '82',
        filePath,
        '--out',
        outJpgPath,
      ];
      execFileSync('sips', args, {stdio: 'ignore'});
    }
  } catch {
    if (filePath !== outJpgPath && !fs.existsSync(outJpgPath)) {
      fs.copyFileSync(filePath, outJpgPath);
    }
  }
}

async function main() {
  const archiveArg = process.argv[2];
  if (!archiveArg) {
    console.error(
      'Usage: npx tsx scripts/unpackForAntigravity.ts "/path/to/comic.cbz"'
    );
    process.exit(1);
  }

  const archivePath = path.resolve(archiveArg);
  if (!fs.existsSync(archivePath)) {
    console.error(`Archive not found: ${archivePath}`);
    process.exit(1);
  }

  const baseName = path.basename(archivePath);
  const comicName = baseName.replace(/\.(cbz|cbr|zip|rar)$/i, '');
  const repoRoot = path.resolve(__dirname, '..');
  const outDir = path.join(repoRoot, 'local-analyses', 'tmp-pages', comicName);
  fs.mkdirSync(outDir, {recursive: true});

  const buffer = fs.readFileSync(archivePath);
  const isRarMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x61 &&
    buffer[2] === 0x72 &&
    buffer[3] === 0x21;
  const isZipMagic =
    buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;

  const entries: Array<{name: string; data: Uint8Array}> = [];

  if (isRarMagic || (path.extname(baseName).toLowerCase() === '.cbr' && !isZipMagic)) {
    const ab = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength
    );
    const extractor = await createExtractorFromData({data: ab});
    const extracted = extractor.extract();
    const files = [...extracted.files]
      .filter((f) => !f.fileHeader.flags.directory && !isJunkEntry(f.fileHeader.name))
      .sort((a, b) => naturalCollator.compare(a.fileHeader.name, b.fileHeader.name));

    for (const item of files) {
      if (item.extraction) {
        entries.push({name: item.fileHeader.name, data: item.extraction});
      }
    }
  } else {
    const zip = await JSZip.loadAsync(buffer);
    const files = Object.values(zip.files)
      .filter((f) => !f.dir && !isJunkEntry(f.name))
      .sort((a, b) => naturalCollator.compare(a.name, b.name));

    for (const item of files) {
      const data = await item.async('uint8array');
      entries.push({name: item.name, data});
    }
  }

  if (entries.length === 0) {
    console.error('No valid comic page images found in archive.');
    process.exit(1);
  }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const padNum = String(i + 1).padStart(3, '0');
    const origExt = path.extname(entry.name).toLowerCase() || '.jpg';
    const rawTmpPath = path.join(outDir, `_raw_${padNum}${origExt}`);
    const finalJpgPath = path.join(outDir, `page_${padNum}.jpg`);

    fs.writeFileSync(rawTmpPath, entry.data);
    maybeResizeWithSips(rawTmpPath, finalJpgPath);
    if (fs.existsSync(rawTmpPath) && rawTmpPath !== finalJpgPath) {
      fs.unlinkSync(rawTmpPath);
    }
  }

  const targetJsonPath = path.join(
    repoRoot,
    'local-analyses',
    `${comicName}.comix.json`
  );

  console.log(`Unpacked ${entries.length} pages for "${comicName}"`);
  console.log(`  Pages folder : ${outDir}`);
  console.log(`  Target JSON  : ${targetJsonPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
