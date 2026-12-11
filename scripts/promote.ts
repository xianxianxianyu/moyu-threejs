import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MATERIALS_MANIFEST_REL = 'src/materials/manifest.json';
const ASSETS_MANIFEST_REL = 'src/assets/manifest.json';
const VEHICLES_MANIFEST_REL = 'src/assets/vehicles/manifest.json';
const MATERIALS_MANIFEST_PATH = path.resolve(ROOT, MATERIALS_MANIFEST_REL);
const ASSETS_MANIFEST_PATH = path.resolve(ROOT, ASSETS_MANIFEST_REL);
const VEHICLES_MANIFEST_PATH = path.resolve(ROOT, VEHICLES_MANIFEST_REL);
const ALLOWED_VEHICLE_LICENSES = new Set(['MIT', 'CC0', 'CC-BY-4.0']);

interface LookdevBlock {
  status?: string;
  gate?: string;
  lookdevRound?: string;
  lookdevEvidence?: string;
  sheet?: string;
  integrationRound?: string;
  integrationEvidence?: string;
  evidence?: string;
  [key: string]: unknown;
}

interface MaterialEntry {
  type?: string;
  file?: string;
  source?: string;
  variants?: Record<string, unknown>;
  lookdev?: LookdevBlock;
  [key: string]: unknown;
}

interface PromotionBlock {
  round?: string;
  gatesPassed?: number;
  evidence?: string;
  [key: string]: unknown;
}

interface AssetEntry {
  status?: string;
  promotedIn?: string;
  file?: string;
  source?: string;
  materials?: unknown;
  recipes?: unknown;
  promotion?: PromotionBlock;
  [key: string]: unknown;
}

interface CliOptions {
  help: boolean;
  check: boolean;
  dryRun: boolean;
  materials: string[];
  assets: string[];
  packs: string[];
  round?: string;
  evidence?: string;
  sheet?: string;
}

interface AuditResult {
  errors: string[];
  materialsTotal: number;
  materialsVerified: number;
  assetsTotal: number;
  assetsPromoted: number;
  vehiclesTotal: number;
  vehiclesFamilies: number;
  checkedFiles: number;
  checkedRefs: number;
}

type ChangeKind = 'PROMOTED' | 'UPDATED' | 'UNCHANGED';

interface PlannedChange {
  manifest: 'materials' | 'assets';
  id: string;
  kind: ChangeKind;
  detail: string;
}

function printHelp(): void {
  console.log(`Usage: npx tsx scripts/promote.ts [options]
       npm run promote -- [options]

L2 R7 Promotion & Manifest Integrity CLI for moyu-threejs.
Audits and promotes entries in ${MATERIALS_MANIFEST_REL} and ${ASSETS_MANIFEST_REL}.

Modes:
  --check                   Read-only integrity audit of both manifests (JSON, duplicate
                            keys, file/evidence paths on disk, material/variant cross-refs)
  --material <id>           Promote a material entry to lookdev.status = "verified" (repeatable)
  --asset <id>              Promote an asset entry to status = "promoted" (repeatable)
  --pack <prefix>           Promote all materials & assets matching "<prefix>/*" (repeatable)

Optional Metadata (merged without clobbering existing fields):
  --round <r4|r7|...>       Attach round tag (e.g., r7 -> integrationRound / promotion.round)
  --evidence <path>         Attach evidence path (verified to exist on disk before writing)
  --sheet <path>            Attach lookdev sheet path on materials (verified to exist on disk)

Modifiers:
  --dry-run                 Validate and print planned changes without modifying files
  --help, -h                Show this help text

Examples:
  npm run promote -- --check
  npm run promote -- --pack wukong7r --dry-run
  npm run promote -- --pack myscene --round r7 --evidence src/scenes/006-myscene/r7/renders/metrics.json
  npm run promote -- --material myscene/granite --sheet src/scenes/006-myscene/r4/renders/lookdev-sheet.png --asset myscene/archway
`);
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    help: false,
    check: false,
    dryRun: false,
    materials: [],
    assets: [],
    packs: [],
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
      case '--check':
        opts.check = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--material': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.materials.push(val);
        i = nextI;
        break;
      }
      case '--asset': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.assets.push(val);
        i = nextI;
        break;
      }
      case '--pack': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.packs.push(val.replace(/\/+$/, ''));
        i = nextI;
        break;
      }
      case '--round': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.round = val;
        i = nextI;
        break;
      }
      case '--evidence': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.evidence = val;
        i = nextI;
        break;
      }
      case '--sheet': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.sheet = val;
        i = nextI;
        break;
      }
      default:
        throw new Error(`Unknown argument: ${raw}`);
    }
  }

  return opts;
}

/** Detect duplicate keys at the top level of a JSON object (JSON.parse silently overwrites duplicates). */
function findDuplicateTopLevelJsonKeys(raw: string): string[] {
  const seen = new Set<string>();
  const dups: string[] = [];
  let depth = 0;
  let inString = false;
  let escape = false;
  let strBuf = '';
  let lastString = '';

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escape) {
        escape = false;
        strBuf += ch;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
        lastString = strBuf;
      } else {
        strBuf += ch;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      strBuf = '';
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
    } else if (ch === ':' && depth === 1 && lastString !== '') {
      if (seen.has(lastString)) dups.push(lastString);
      seen.add(lastString);
      lastString = '';
    }
  }
  return dups;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseManifest<T extends Record<string, Record<string, unknown>>>(
  absPath: string,
  relPath: string,
  errors: string[],
): { raw: string; data: T } {
  if (!fs.existsSync(absPath)) {
    errors.push(`${relPath}: file does not exist`);
    return { raw: '', data: {} as T };
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  for (const dup of findDuplicateTopLevelJsonKeys(raw)) {
    errors.push(`${relPath}: duplicate top-level key "${dup}"`);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      errors.push(`${relPath}: root JSON value must be an object`);
      return { raw, data: {} as T };
    }
    return { raw, data: parsed as T };
  } catch (err) {
    errors.push(`${relPath}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    return { raw, data: {} as T };
  }
}

function validateMaterialRef(
  assetId: string,
  listField: 'materials' | 'recipes',
  ref: string,
  materials: Record<string, MaterialEntry>,
  errors: string[],
): void {
  const colonIdx = ref.indexOf(':');
  const recipeId = colonIdx >= 0 ? ref.slice(0, colonIdx) : ref;
  const variant = colonIdx >= 0 ? ref.slice(colonIdx + 1) : '';

  if (!(recipeId in materials)) {
    errors.push(`${ASSETS_MANIFEST_REL}[${assetId}].${listField}: unknown material "${ref}"`);
    return;
  }

  if (variant) {
    const variants = materials[recipeId].variants;
    if (!isPlainObject(variants) || !(variant in variants)) {
      errors.push(
        `${ASSETS_MANIFEST_REL}[${assetId}].${listField}: unknown variant "${variant}" on material "${recipeId}"`,
      );
    }
  }
}

function auditVehiclesCatalog(
  checkFile: (owner: string, relFile: unknown) => void,
  errors: string[],
): { vehiclesTotal: number; vehiclesFamilies: number } {
  if (!fs.existsSync(VEHICLES_MANIFEST_PATH)) {
    errors.push(`${VEHICLES_MANIFEST_REL}: file does not exist`);
    return { vehiclesTotal: 0, vehiclesFamilies: 0 };
  }
  const raw = fs.readFileSync(VEHICLES_MANIFEST_PATH, 'utf8');
  for (const dup of findDuplicateTopLevelJsonKeys(raw)) {
    errors.push(`${VEHICLES_MANIFEST_REL}: duplicate top-level key "${dup}"`);
  }
  let parsed: Record<string, unknown>;
  try {
    const val: unknown = JSON.parse(raw);
    if (!isPlainObject(val)) {
      errors.push(`${VEHICLES_MANIFEST_REL}: root JSON value must be an object`);
      return { vehiclesTotal: 0, vehiclesFamilies: 0 };
    }
    parsed = val;
  } catch (err) {
    errors.push(`${VEHICLES_MANIFEST_REL}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    return { vehiclesTotal: 0, vehiclesFamilies: 0 };
  }

  const vehicles = parsed.vehicles;
  if (!Array.isArray(vehicles) || vehicles.length === 0) {
    errors.push(`${VEHICLES_MANIFEST_REL}: "vehicles" must be a non-empty array`);
    return { vehiclesTotal: 0, vehiclesFamilies: 0 };
  }

  if (typeof parsed.totalVehicles === 'number' && parsed.totalVehicles !== vehicles.length) {
    errors.push(
      `${VEHICLES_MANIFEST_REL}: totalVehicles (${parsed.totalVehicles}) does not match vehicles.length (${vehicles.length})`,
    );
  }

  const seenIds = new Set<string>();
  const familySet = new Set<string>();
  const countedPerFamily: Record<string, number> = {};

  for (let i = 0; i < vehicles.length; i++) {
    const entry = vehicles[i];
    if (!isPlainObject(entry)) {
      errors.push(`${VEHICLES_MANIFEST_REL}.vehicles[${i}]: entry must be an object`);
      continue;
    }
    const id = typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : `#${i}`;
    const owner = `${VEHICLES_MANIFEST_REL}[${id}]`;

    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      errors.push(`${owner}: missing non-empty string "id"`);
    } else if (seenIds.has(entry.id)) {
      errors.push(`${owner}: duplicate vehicle id "${entry.id}"`);
    } else {
      seenIds.add(entry.id);
    }

    if (typeof entry.family !== 'string' || entry.family.length === 0) {
      errors.push(`${owner}: missing non-empty string "family"`);
    } else {
      familySet.add(entry.family);
      countedPerFamily[entry.family] = (countedPerFamily[entry.family] ?? 0) + 1;
    }

    const license = entry.license;
    if (typeof license !== 'string' || !ALLOWED_VEHICLE_LICENSES.has(license)) {
      errors.push(
        `${owner}.license: "${String(license)}" is not in allowed whitelist (${Array.from(ALLOWED_VEHICLE_LICENSES).join(', ')})`,
      );
    }

    for (const reqField of ['specPath', 'modelPath', 'rigPath'] as const) {
      const val = entry[reqField];
      if (typeof val !== 'string' || val.length === 0) {
        errors.push(`${owner}.${reqField}: missing required path`);
      } else {
        checkFile(`${owner}.${reqField}`, val);
      }
    }

    const thumbs = entry.thumbs;
    if (!isPlainObject(thumbs)) {
      errors.push(`${owner}.thumbs: missing required object { hero, rear, wheel }`);
    } else {
      for (const view of ['hero', 'rear', 'wheel'] as const) {
        const val = thumbs[view];
        if (typeof val !== 'string' || val.length === 0) {
          errors.push(`${owner}.thumbs.${view}: missing required thumbnail path`);
        } else {
          checkFile(`${owner}.thumbs.${view}`, val);
        }
      }
    }
  }

  if (isPlainObject(parsed.familyCounts)) {
    for (const [fam, expected] of Object.entries(parsed.familyCounts)) {
      const actual = countedPerFamily[fam] ?? 0;
      if (expected !== actual) {
        errors.push(`${VEHICLES_MANIFEST_REL}.familyCounts[${fam}]: expected ${String(expected)}, found ${actual}`);
      }
    }
  }

  return { vehiclesTotal: vehicles.length, vehiclesFamilies: familySet.size };
}

function auditManifests(
  materials: Record<string, MaterialEntry>,
  assets: Record<string, AssetEntry>,
  initialErrors: string[],
): AuditResult {
  const errors = [...initialErrors];
  let materialsVerified = 0;
  let assetsPromoted = 0;
  let checkedFiles = 0;
  let checkedRefs = 0;

  const checkFile = (owner: string, relFile: unknown): void => {
    if (typeof relFile !== 'string' || relFile.length === 0) return;
    checkedFiles++;
    const resolved = path.resolve(ROOT, relFile);
    if (!fs.existsSync(resolved)) {
      errors.push(`${owner}: referenced file does not exist -> ${relFile}`);
    }
  };

  for (const [id, entry] of Object.entries(materials)) {
    if (!isPlainObject(entry)) {
      errors.push(`${MATERIALS_MANIFEST_REL}[${id}]: entry must be an object`);
      continue;
    }
    checkFile(`${MATERIALS_MANIFEST_REL}[${id}].file`, entry.file);
    checkFile(`${MATERIALS_MANIFEST_REL}[${id}].source`, entry.source);

    const ld = isPlainObject(entry.lookdev) ? (entry.lookdev as LookdevBlock) : undefined;
    if (ld?.status === 'verified') {
      materialsVerified++;
    }
    if (ld) {
      for (const field of ['lookdevEvidence', 'sheet', 'integrationEvidence', 'evidence'] as const) {
        checkFile(`${MATERIALS_MANIFEST_REL}[${id}].lookdev.${field}`, ld[field]);
      }
    }
  }

  for (const [id, entry] of Object.entries(assets)) {
    if (!isPlainObject(entry)) {
      errors.push(`${ASSETS_MANIFEST_REL}[${id}]: entry must be an object`);
      continue;
    }
    if (entry.status === 'promoted') {
      assetsPromoted++;
    }
    checkFile(`${ASSETS_MANIFEST_REL}[${id}].file`, entry.file);
    checkFile(`${ASSETS_MANIFEST_REL}[${id}].source`, entry.source);

    if (isPlainObject(entry.promotion)) {
      checkFile(`${ASSETS_MANIFEST_REL}[${id}].promotion.evidence`, entry.promotion.evidence);
    }

    const hasRecipes = Array.isArray(entry.recipes);
    if (hasRecipes) {
      for (const ref of entry.recipes as unknown[]) {
        if (typeof ref !== 'string') {
          errors.push(`${ASSETS_MANIFEST_REL}[${id}].recipes: non-string material reference`);
          continue;
        }
        checkedRefs++;
        validateMaterialRef(id, 'recipes', ref, materials, errors);
      }
    }

    if (Array.isArray(entry.materials)) {
      for (const ref of entry.materials as unknown[]) {
        if (typeof ref !== 'string') {
          errors.push(`${ASSETS_MANIFEST_REL}[${id}].materials: non-string material reference`);
          continue;
        }
        // In vice7r schema, `materials` holds scene slot names while `recipes` holds manifest IDs.
        // Always validate slashed IDs (e.g. `wukong7r/mossy-granite:carved`), and validate all
        // entries when no separate `recipes` list exists.
        if (ref.includes('/') || !hasRecipes) {
          checkedRefs++;
          validateMaterialRef(id, 'materials', ref, materials, errors);
        }
      }
    }
  }

  const vehicleStats = auditVehiclesCatalog(checkFile, errors);

  return {
    errors,
    materialsTotal: Object.keys(materials).length,
    materialsVerified,
    assetsTotal: Object.keys(assets).length,
    assetsPromoted,
    vehiclesTotal: vehicleStats.vehiclesTotal,
    vehiclesFamilies: vehicleStats.vehiclesFamilies,
    checkedFiles,
    checkedRefs,
  };
}

function printSummaryTable(audit: AuditResult): void {
  const rows: [string, string][] = [
    ['materials', String(audit.materialsTotal)],
    ['verified', String(audit.materialsVerified)],
    ['assets', String(audit.assetsTotal)],
    ['promoted', String(audit.assetsPromoted)],
    ['vehicles', `${audit.vehiclesTotal} (${audit.vehiclesFamilies} families)`],
    ['checked files', String(audit.checkedFiles)],
    ['checked refs', String(audit.checkedRefs)],
  ];
  const labelW = Math.max(...rows.map(([k]) => k.length));
  const valW = Math.max(...rows.map(([, v]) => v.length));
  const border = `+-${'-'.repeat(labelW)}-+-${'-'.repeat(valW)}-+`;

  console.log(border);
  for (const [k, v] of rows) {
    console.log(`| ${k.padEnd(labelW)} | ${v.padStart(valW)} |`);
  }
  console.log(border);
}

function promoteMaterialEntry(
  id: string,
  entry: MaterialEntry,
  opts: CliOptions,
): PlannedChange {
  const prevStatus = isPlainObject(entry.lookdev) ? entry.lookdev.status : undefined;
  const lookdev: LookdevBlock = isPlainObject(entry.lookdev) ? { ...entry.lookdev } : {};
  const updates: string[] = [];

  if (lookdev.status !== 'verified') {
    lookdev.status = 'verified';
    updates.push(`lookdev.status: ${String(prevStatus ?? 'unset')} -> verified`);
  }

  if (opts.round !== undefined) {
    const isR4 = opts.round.toLowerCase() === 'r4';
    const roundKey = isR4 ? 'lookdevRound' : 'integrationRound';
    if (lookdev[roundKey] !== opts.round) {
      lookdev[roundKey] = opts.round;
      updates.push(`lookdev.${roundKey} = "${opts.round}"`);
    }
  }

  if (opts.evidence !== undefined) {
    const isR4 = opts.round?.toLowerCase() === 'r4';
    const evKey = isR4 ? 'lookdevEvidence' : 'integrationEvidence';
    if (lookdev[evKey] !== opts.evidence) {
      lookdev[evKey] = opts.evidence;
      updates.push(`lookdev.${evKey} = "${opts.evidence}"`);
    }
  }

  if (opts.sheet !== undefined) {
    if (lookdev.sheet !== opts.sheet) {
      lookdev.sheet = opts.sheet;
      updates.push(`lookdev.sheet = "${opts.sheet}"`);
    }
  }

  if (updates.length > 0) {
    entry.lookdev = lookdev;
  }

  const kind: ChangeKind =
    updates.length === 0 ? 'UNCHANGED' : prevStatus !== 'verified' ? 'PROMOTED' : 'UPDATED';
  return {
    manifest: 'materials',
    id,
    kind,
    detail: updates.length > 0 ? updates.join(', ') : 'already lookdev.status = "verified"',
  };
}

function promoteAssetEntry(
  id: string,
  entry: AssetEntry,
  materials: Record<string, MaterialEntry>,
  opts: CliOptions,
  errors: string[],
): PlannedChange {
  const prevStatus = entry.status;
  const updates: string[] = [];

  // Validate referenced source file and material IDs BEFORE mutating/writing
  const sourcePath = typeof entry.file === 'string' ? entry.file : typeof entry.source === 'string' ? entry.source : undefined;
  if (sourcePath) {
    if (!fs.existsSync(path.resolve(ROOT, sourcePath))) {
      errors.push(`Cannot promote asset "${id}": referenced source file does not exist -> ${sourcePath}`);
    }
  } else if (prevStatus !== 'promoted') {
    errors.push(`Cannot promote asset "${id}": missing "file" or "source" path in ${ASSETS_MANIFEST_REL}`);
  }

  const hasRecipes = Array.isArray(entry.recipes);
  if (hasRecipes) {
    for (const ref of entry.recipes as unknown[]) {
      if (typeof ref === 'string') {
        validateMaterialRef(id, 'recipes', ref, materials, errors);
      }
    }
  }
  if (Array.isArray(entry.materials)) {
    for (const ref of entry.materials as unknown[]) {
      if (typeof ref === 'string' && (ref.includes('/') || !hasRecipes)) {
        validateMaterialRef(id, 'materials', ref, materials, errors);
      }
    }
  }

  if (entry.status !== 'promoted') {
    entry.status = 'promoted';
    updates.push(`status: ${String(prevStatus ?? 'unset')} -> promoted`);
  }

  if (opts.round !== undefined) {
    if (isPlainObject(entry.promotion) || opts.evidence !== undefined) {
      const promo: PromotionBlock = isPlainObject(entry.promotion) ? { ...entry.promotion } : {};
      if (promo.round !== opts.round) {
        promo.round = opts.round;
        entry.promotion = promo;
        updates.push(`promotion.round = "${opts.round}"`);
      }
    } else if ('promotedIn' in entry) {
      if (entry.promotedIn !== opts.round) {
        entry.promotedIn = opts.round;
        updates.push(`promotedIn = "${opts.round}"`);
      }
    } else {
      entry.promotion = { round: opts.round };
      updates.push(`promotion.round = "${opts.round}"`);
    }
  }

  if (opts.evidence !== undefined) {
    const promo: PromotionBlock = isPlainObject(entry.promotion) ? { ...entry.promotion } : {};
    if (promo.evidence !== opts.evidence) {
      promo.evidence = opts.evidence;
      entry.promotion = promo;
      updates.push(`promotion.evidence = "${opts.evidence}"`);
    }
  }

  const kind: ChangeKind =
    updates.length === 0 ? 'UNCHANGED' : prevStatus !== 'promoted' ? 'PROMOTED' : 'UPDATED';
  return {
    manifest: 'assets',
    id,
    kind,
    detail: updates.length > 0 ? updates.join(', ') : 'already status = "promoted"',
  };
}

function main(): void {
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

  const hasPromotionTargets =
    opts.materials.length > 0 || opts.assets.length > 0 || opts.packs.length > 0;

  if (!opts.check && !hasPromotionTargets) {
    console.error('ERROR: Specify --check or at least one of --material, --asset, --pack.');
    console.error('Run with --help for usage.');
    process.exit(1);
  }

  const parseErrors: string[] = [];
  const matParsed = parseManifest<Record<string, MaterialEntry>>(
    MATERIALS_MANIFEST_PATH,
    MATERIALS_MANIFEST_REL,
    parseErrors,
  );
  const assetParsed = parseManifest<Record<string, AssetEntry>>(
    ASSETS_MANIFEST_PATH,
    ASSETS_MANIFEST_REL,
    parseErrors,
  );

  if (parseErrors.length > 0) {
    console.error(`FAIL: promote found ${parseErrors.length} manifest parse error(s):`);
    for (const err of parseErrors) console.error(`  - ${err}`);
    process.exit(1);
  }

  // Validate optional CLI evidence/sheet paths exist on disk before making any changes
  const promoErrors: string[] = [];
  if (opts.evidence !== undefined && !fs.existsSync(path.resolve(ROOT, opts.evidence))) {
    promoErrors.push(`--evidence path does not exist on disk -> ${opts.evidence}`);
  }
  if (opts.sheet !== undefined && !fs.existsSync(path.resolve(ROOT, opts.sheet))) {
    promoErrors.push(`--sheet path does not exist on disk -> ${opts.sheet}`);
  }

  const changes: PlannedChange[] = [];

  if (hasPromotionTargets) {
    const targetMaterials = new Set<string>();
    const targetAssets = new Set<string>();

    for (const matId of opts.materials) {
      if (!(matId in matParsed.data)) {
        promoErrors.push(`Material "${matId}" not found in ${MATERIALS_MANIFEST_REL}`);
      } else {
        targetMaterials.add(matId);
      }
    }

    for (const assetId of opts.assets) {
      if (!(assetId in assetParsed.data)) {
        promoErrors.push(`Asset "${assetId}" not found in ${ASSETS_MANIFEST_REL}`);
      } else {
        targetAssets.add(assetId);
      }
    }

    for (const pack of opts.packs) {
      const prefix = `${pack}/`;
      let matched = 0;
      for (const id of Object.keys(matParsed.data)) {
        if (id.startsWith(prefix)) {
          targetMaterials.add(id);
          matched++;
        }
      }
      for (const id of Object.keys(assetParsed.data)) {
        if (id.startsWith(prefix)) {
          targetAssets.add(id);
          matched++;
        }
      }
      if (matched === 0) {
        promoErrors.push(`Pack "${pack}" matched 0 materials and 0 assets across both manifests`);
      }
    }

    for (const matId of targetMaterials) {
      changes.push(promoteMaterialEntry(matId, matParsed.data[matId], opts));
    }
    for (const assetId of targetAssets) {
      changes.push(promoteAssetEntry(assetId, assetParsed.data[assetId], matParsed.data, opts, promoErrors));
    }
  }

  const audit = auditManifests(matParsed.data, assetParsed.data, promoErrors);
  const uniqueErrors = Array.from(new Set(audit.errors));

  if (changes.length > 0) {
    console.log(opts.dryRun ? 'Planned promotion changes (--dry-run):' : 'Promotion changes:');
    for (const ch of changes) {
      console.log(`  [${ch.kind.padEnd(9)}] (${ch.manifest}) ${ch.id} — ${ch.detail}`);
    }
    console.log('');
  }

  if (uniqueErrors.length > 0) {
    console.error(`FAIL: promote validation found ${uniqueErrors.length} error(s):`);
    for (const err of uniqueErrors) console.error(`  - ${err}`);
    console.log('');
    printSummaryTable(audit);
    process.exit(1);
  }

  const nextMatRaw = `${JSON.stringify(matParsed.data, null, 2)}\n`;
  const nextAssetRaw = `${JSON.stringify(assetParsed.data, null, 2)}\n`;
  const matChanged = nextMatRaw !== matParsed.raw;
  const assetChanged = nextAssetRaw !== assetParsed.raw;

  if (hasPromotionTargets) {
    if (opts.dryRun) {
      const wouldWrite = [
        ...(matChanged ? [MATERIALS_MANIFEST_REL] : []),
        ...(assetChanged ? [ASSETS_MANIFEST_REL] : []),
      ];
      console.log(
        wouldWrite.length > 0
          ? `DRY-RUN: would update ${wouldWrite.join(', ')} (0 files written).`
          : 'DRY-RUN: manifests already up to date (0 changes, idempotent).',
      );
    } else {
      const written: string[] = [];
      if (matChanged) {
        fs.writeFileSync(MATERIALS_MANIFEST_PATH, nextMatRaw, 'utf8');
        written.push(MATERIALS_MANIFEST_REL);
      }
      if (assetChanged) {
        fs.writeFileSync(ASSETS_MANIFEST_PATH, nextAssetRaw, 'utf8');
        written.push(ASSETS_MANIFEST_REL);
      }
      console.log(
        written.length > 0
          ? `WROTE: ${written.join(', ')}`
          : 'NO-OP: manifests already up to date (0 changes, idempotent).',
      );
    }
    console.log('');
  }

  printSummaryTable(audit);
  console.log(
    `PASS: L2 manifests verified (${audit.materialsTotal} materials [${audit.materialsVerified} verified], ` +
      `${audit.assetsTotal} assets [${audit.assetsPromoted} promoted], ` +
      `${audit.vehiclesTotal} vehicles [${audit.vehiclesFamilies} families, license whitelist OK], ${audit.checkedFiles} files checked).`,
  );
}

main();
