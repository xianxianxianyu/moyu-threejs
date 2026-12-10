import fs from 'node:fs';
import path from 'node:path';

interface CliOptions {
  help: boolean;
  steamAppId?: string;
  wikiApiBase?: string;
  wikiPages: string[];
  outDir: string;
  minDim: number;
  maxImages: number;
  dryRun: boolean;
}

interface ImageCandidate {
  source: 'steam' | 'wiki';
  label: string;
  url: string;
  suggestedName: string;
  hintWidth?: number;
  hintHeight?: number;
}

interface VerifiedRefRecord {
  file: string;
  relPath: string;
  source: 'steam' | 'wiki';
  label: string;
  url: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
}

interface ImageDimensions {
  format: 'png' | 'jpeg' | 'webp' | 'gif';
  width: number;
  height: number;
}

const USER_AGENT = 'moyu-threejs-fetch-refs/1.0 (+https://github.com/moyu-threejs)';

function printHelp(): void {
  console.log(`Usage: npx tsx scripts/fetch-refs.ts [options]
       npm run fetch:refs -- [options]

Gate 0 · Multi-Angle Reference Pack Fetcher for moyu-threejs (zero-dependency Node/TSX).
Downloads high-resolution official screenshots or wiki renders, verifies actual image
dimensions from file headers, filters by --min-dim, and outputs a verified resolution manifest.

Sources (provide --steam, --wiki + --pages, or both):
  --steam <appId>             Fetch official full-res screenshots from Steam Store appdetails API
  --wiki <apiBase>            MediaWiki api.php endpoint (e.g. https://blackmythwukong.fandom.com/api.php)
  --pages <p1,p2,...>         Comma-separated wiki page titles or File: titles (repeatable)

Output & Filtering:
  --out <dir>                 Output directory for downloaded references (default: ./refs)
  --min-dim <px>              Minimum longest-edge pixel dimension max(w, h) >= px (default: 1080)
  --max <n>                   Maximum images to download per source (default: 16)
  --dry-run                   Discover and filter candidates without writing files
  --help, -h                  Show this help message and exit 0

Examples:
  # Fetch >=1080p official Steam screenshots for Black Myth: Wukong (AppID 2358720)
  npx tsx scripts/fetch-refs.ts --steam 2358720 --out src/scenes/007-myscene/refs --min-dim 1080

  # Fetch high-res hero prop renders from a MediaWiki API
  npx tsx scripts/fetch-refs.ts \\
    --wiki https://blackmythwukong.fandom.com/api.php \\
    --pages "Jingubang,Wind Tamer,Plantain Fan" \\
    --out src/scenes/props/my-prop/refs --min-dim 800

Gate 0 Next Step:
  Inspect every downloaded image visually with read_file to discard UI/HUD/combat-cluttered
  frames, then record the vetted paths in brief.json references[].
`);
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    help: false,
    wikiPages: [],
    outDir: 'refs',
    minDim: 1080,
    maxImages: 16,
    dryRun: false,
  };

  const nextValue = (flag: string, i: number, inline?: string): [string, number] => {
    if (inline !== undefined) {
      if (!inline) throw new Error(`Missing value for ${flag}`);
      return [inline, i];
    }
    const val = argv[i + 1];
    if (!val || val.startsWith('-')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return [val, i + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eqIdx = raw.indexOf('=');
    const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inline = eqIdx >= 0 ? raw.slice(eqIdx + 1) : undefined;

    switch (flag) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--steam': {
        const [val, nextI] = nextValue(flag, i, inline);
        if (!/^\d+$/.test(val)) throw new Error(`--steam expects a numeric AppID, got "${val}"`);
        opts.steamAppId = val;
        i = nextI;
        break;
      }
      case '--wiki': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.wikiApiBase = val;
        i = nextI;
        break;
      }
      case '--pages': {
        const [val, nextI] = nextValue(flag, i, inline);
        const parts = val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        opts.wikiPages.push(...parts);
        i = nextI;
        break;
      }
      case '--out': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.outDir = val;
        i = nextI;
        break;
      }
      case '--min-dim': {
        const [val, nextI] = nextValue(flag, i, inline);
        const parsed = Number.parseInt(val, 10);
        if (!Number.isFinite(parsed) || parsed < 0) {
          throw new Error(`--min-dim expects a non-negative integer, got "${val}"`);
        }
        opts.minDim = parsed;
        i = nextI;
        break;
      }
      case '--max': {
        const [val, nextI] = nextValue(flag, i, inline);
        const parsed = Number.parseInt(val, 10);
        if (!Number.isFinite(parsed) || parsed < 1) {
          throw new Error(`--max expects a positive integer, got "${val}"`);
        }
        opts.maxImages = parsed;
        i = nextI;
        break;
      }
      default:
        throw new Error(`Unknown argument: ${raw}`);
    }
  }

  return opts;
}

function sanitizeFilename(input: string): string {
  return input
    .toLowerCase()
    .replace(/^file:/i, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'ref';
}

function extFromUrlOrFormat(url: string, format?: string): string {
  if (format === 'png') return '.png';
  if (format === 'jpeg') return '.jpg';
  if (format === 'webp') return '.webp';
  if (format === 'gif') return '.gif';
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif']) {
      if (pathname.endsWith(ext)) return ext === '.jpeg' ? '.jpg' : ext;
    }
  } catch {
    // ignore malformed URL fallback
  }
  return '.jpg';
}

/** Zero-dependency header parser for PNG, JPEG, WebP, and GIF dimensions. */
function probeImageDimensions(buf: Buffer): ImageDimensions | null {
  if (buf.length < 16) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at bytes 16..24
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) return { format: 'png', width, height };
  }

  // GIF signature: GIF87a / GIF89a
  if (
    buf.length >= 10 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38
  ) {
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width > 0 && height > 0) return { format: 'gif', width, height };
  }

  // WebP signature: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { format: 'webp', width, height };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { format: 'webp', width, height };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { format: 'webp', width, height };
    }
  }

  // JPEG signature: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset++];
      // Standalone markers without length
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { format: 'jpeg', width, height };
      }
      offset += segLen;
    }
  }

  return null;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} fetching ${url}`);
  }
  return (await res.json()) as T;
}

interface SteamAppDetailsResponse {
  [appId: string]: {
    success: boolean;
    data?: {
      name?: string;
      screenshots?: Array<{ id: number; path_thumbnail?: string; path_full?: string }>;
    };
  };
}

async function discoverSteamCandidates(appId: string, maxImages: number): Promise<ImageCandidate[]> {
  const apiUrl = `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(appId)}`;
  const payload = await fetchJson<SteamAppDetailsResponse>(apiUrl);
  const entry = payload[appId];
  if (!entry?.success || !entry.data) {
    throw new Error(`Steam appdetails returned success=false for AppID ${appId}`);
  }
  const shots = entry.data.screenshots ?? [];
  const candidates: ImageCandidate[] = [];
  for (let i = 0; i < Math.min(shots.length, maxImages); i++) {
    const shot = shots[i];
    if (!shot.path_full) continue;
    const idx = String(i + 1).padStart(2, '0');
    candidates.push({
      source: 'steam',
      label: `steam-${appId}-shot-${idx}`,
      url: shot.path_full,
      suggestedName: `steam_${appId}_${idx}`,
    });
  }
  return candidates;
}

interface MediaWikiImageInfo {
  url?: string;
  width?: number;
  height?: number;
  mime?: string;
}

interface MediaWikiQueryResponse {
  query?: {
    pages?: Record<
      string,
      {
        title?: string;
        imageinfo?: MediaWikiImageInfo[];
      }
    >;
  };
}

function normalizeWikiImageUrl(rawUrl: string): string {
  // Strip Fandom scale-to-width-down thumbnails so we always retrieve full resolution
  return rawUrl.replace(/\/revision\/latest\/scale-to-width-down\/\d+/i, '/revision/latest');
}

async function discoverWikiCandidates(
  apiBase: string,
  pages: string[],
  minDim: number,
  maxImages: number,
): Promise<ImageCandidate[]> {
  const candidates: ImageCandidate[] = [];
  const seenUrls = new Set<string>();
  const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);

  for (const page of pages) {
    const isDirectFile = /^file:/i.test(page);
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      redirects: '1',
      titles: page,
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
    });
    if (!isDirectFile) {
      params.set('generator', 'images');
      params.set('gimlimit', '50');
    }

    const sep = apiBase.includes('?') ? '&' : '?';
    const url = `${apiBase}${sep}${params.toString()}`;
    const payload = await fetchJson<MediaWikiQueryResponse>(url);
    const pageMap = payload.query?.pages ?? {};

    const ranked = Object.values(pageMap)
      .map((p) => ({
        title: p.title ?? page,
        info: p.imageinfo?.[0],
      }))
      .filter((item): item is { title: string; info: MediaWikiImageInfo } => Boolean(item.info?.url))
      .sort((a, b) => {
        const areaA = (a.info.width ?? 0) * (a.info.height ?? 0);
        const areaB = (b.info.width ?? 0) * (b.info.height ?? 0);
        return areaB - areaA;
      });

    for (const item of ranked) {
      if (candidates.length >= maxImages) break;
      const mime = item.info.mime?.toLowerCase() ?? '';
      if (mime && !allowedMimes.has(mime)) continue;
      const hintMax = Math.max(item.info.width ?? 0, item.info.height ?? 0);
      if (hintMax > 0 && hintMax < minDim) continue;

      const fullUrl = normalizeWikiImageUrl(item.info.url!);
      if (seenUrls.has(fullUrl)) continue;
      seenUrls.add(fullUrl);

      const baseSlug = sanitizeFilename(item.title.replace(/\.[^.]+$/, ''));
      candidates.push({
        source: 'wiki',
        label: item.title,
        url: fullUrl,
        suggestedName: `wiki_${baseSlug}`,
        hintWidth: item.info.width,
        hintHeight: item.info.height,
      });
    }
  }

  return candidates;
}

function printManifestTable(records: VerifiedRefRecord[]): void {
  if (records.length === 0) {
    console.log('No reference images passed the resolution filter.');
    return;
  }

  const rows: [string, string, string, string][] = [
    ['File', 'Source', 'Resolution', 'Size'],
    ...records.map((r): [string, string, string, string] => [
      r.file,
      r.source,
      `${r.width}x${r.height} (${r.format})`,
      `${(r.bytes / 1024).toFixed(1)} KB`,
    ]),
  ];

  const widths = [0, 1, 2, 3].map((col) => Math.max(...rows.map((r) => r[col].length)));
  const border = `+-${widths.map((w) => '-'.repeat(w)).join('-+-')}-+`;

  console.log(border);
  rows.forEach((row, idx) => {
    console.log(`| ${row.map((cell, c) => cell.padEnd(widths[c])).join(' | ')} |`);
    if (idx === 0) console.log(border);
  });
  console.log(border);
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    console.error('Run with --help for usage.');
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (!opts.steamAppId && !opts.wikiApiBase) {
    console.error('ERROR: Specify --steam <appId> and/or --wiki <apiBase> --pages <p1,p2,...>.');
    console.error('Run with --help for usage.');
    process.exit(1);
  }
  if (opts.wikiApiBase && opts.wikiPages.length === 0) {
    console.error('ERROR: --wiki requires at least one page via --pages <p1,p2,...>.');
    process.exit(1);
  }

  const candidates: ImageCandidate[] = [];
  if (opts.steamAppId) {
    const steam = await discoverSteamCandidates(opts.steamAppId, opts.maxImages);
    candidates.push(...steam);
  }
  if (opts.wikiApiBase) {
    const wiki = await discoverWikiCandidates(opts.wikiApiBase, opts.wikiPages, opts.minDim, opts.maxImages);
    candidates.push(...wiki);
  }

  if (opts.dryRun) {
    console.log(`DRY-RUN: discovered ${candidates.length} candidate(s) (min-dim=${opts.minDim}px, out=${opts.outDir}):`);
    for (const c of candidates) {
      const hint = c.hintWidth && c.hintHeight ? ` [${c.hintWidth}x${c.hintHeight}]` : '';
      console.log(`  - [${c.source}] ${c.suggestedName}${hint} -> ${c.url}`);
    }
    process.exit(0);
  }

  const outAbs = path.resolve(process.cwd(), opts.outDir);
  fs.mkdirSync(outAbs, { recursive: true });

  const verified: VerifiedRefRecord[] = [];
  let skippedLowRes = 0;
  let skippedInvalid = 0;

  for (const cand of candidates) {
    try {
      const res = await fetch(cand.url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        skippedInvalid++;
        console.warn(`SKIP (HTTP ${res.status}): ${cand.url}`);
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const dims = probeImageDimensions(buf);
      if (!dims) {
        skippedInvalid++;
        console.warn(`SKIP (unrecognized image header): ${cand.url}`);
        continue;
      }
      if (Math.max(dims.width, dims.height) < opts.minDim) {
        skippedLowRes++;
        continue;
      }

      const ext = extFromUrlOrFormat(cand.url, dims.format);
      let fileName = `${sanitizeFilename(cand.suggestedName)}${ext}`;
      let suffix = 2;
      while (verified.some((v) => v.file === fileName)) {
        fileName = `${sanitizeFilename(cand.suggestedName)}-${suffix++}${ext}`;
      }

      const absFile = path.join(outAbs, fileName);
      fs.writeFileSync(absFile, buf);
      verified.push({
        file: fileName,
        relPath: path.relative(process.cwd(), absFile).split(path.sep).join('/'),
        source: cand.source,
        label: cand.label,
        url: cand.url,
        format: dims.format,
        width: dims.width,
        height: dims.height,
        bytes: buf.length,
      });
    } catch (err) {
      skippedInvalid++;
      console.warn(`SKIP (${err instanceof Error ? err.message : String(err)}): ${cand.url}`);
    }
  }

  const manifestPath = path.join(outAbs, 'refs-manifest.json');
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        minDim: opts.minDim,
        count: verified.length,
        skippedLowRes,
        skippedInvalid,
        references: verified,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  printManifestTable(verified);
  console.log(
    `DONE: saved ${verified.length} verified ref(s) to ${path.relative(process.cwd(), outAbs) || '.'} ` +
      `(skipped ${skippedLowRes} below ${opts.minDim}px, ${skippedInvalid} invalid). ` +
      `Manifest: ${path.relative(process.cwd(), manifestPath)}`,
  );
  console.log(
    'GATE 0 REMINDER: Visually screen every downloaded image with read_file to discard UI/combat-cluttered shots, ' +
      'then record vetted paths in brief.json references[].',
  );
}

main().catch((err) => {
  console.error(`FATAL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
