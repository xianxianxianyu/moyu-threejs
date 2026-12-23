import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseDatumSpec, parseLensProfile } from '../eval/static/types';

const ROOT = process.cwd();
const SKILLS_DIR = path.join(ROOT, '.agents', 'skills');
const REQUIRED_SKILLS = ['moyu-scene-studio'] as const;

const REQUIRED_SKILL_REFERENCES = [
  '01-datum-greybox.md',
  '02-clay-hierarchy.md',
  '03-8view-assets.md',
  '04-surface-spom.md',
  '05-coupling-dynamics.md',
  '06-perf-html-ship.md',
] as const;

const REMOVED_LEGACY_SKILLS = [
  'scene-evolution-7r',
  'moyu-runtime-perf',
  'moyu-library-curator',
  'moyu-scene-director',
  'moyu-showcase-ship',
] as const;

const REQUIRED_STYLE_OPS = [
  'photoreal-ornate',
  'photoreal-cinematic',
  'anime-painterly',
  'photoreal-gritty',
] as const;

const REQUIRED_PHOTOREAL_ORNATE_OPS = [
  'microMineralGrit.ts',
  'crevicePatinaPolish.ts',
  'worldMossAccumulation.ts',
  'organicGrainStretch.ts',
  'reliefCavityGoldPolish.ts',
  'filigreeOpenworkRelief.ts',
  'iridescentMembrane.ts',
  'porcelainGlazeGilt.ts',
  'snowAccumulation.ts',
  'windErodedSandstone.ts',
  'autumnSubsurfaceFoliage.ts',
  'carvedScriptRelief.ts',
  'humanSkinSSS.ts',
  'eyeCorneaOptics.ts',
  'hairFurAnisotropic.ts',
  'clothSilkSheen.ts',
] as const;

const REQUIRED_PHOTOREAL_GRITTY_OPS = [
  'grittyMicroTextures.ts',
  'spalledConcreteRebar.ts',
  'rubbleDustAccumulation.ts',
  'battlefieldSmokeFireSky.ts',
] as const;

const REQUIRED_PHOTOREAL_CINEMATIC_OPS = [
  'stuccoWaterStreak.ts',
  'bentTubeNeonGlow.ts',
  'metallicClearcoatPaint.ts',
  'wetAsphaltReflect.ts',
  'automotiveMetallicFlake.ts',
  'automotiveGlassOptics.ts',
  'headlightOptics.ts',
  'carbonFiberWeave.ts',
  'anisotropicBrakeRotor.ts',
  'rubberTreadWear.ts',
] as const;

const errors: string[] = [];
let checkedRepoPaths = 0;
let checkedLinks = 0;

/** v3 docs that must exist and pass repo-path + relative-link validation. */
const V3_VALIDATED_DOCS = [
  'README.md',
  'docs/STATIC-VERIFICATION.md',
] as const;

/**
 * Byte-exact v1 archive (frozen 2026-12-12 from commit 15d2b78). Hashes are also listed in
 * ARCHIVE-NOTE.md. Archived files are not link-validated: their relative links resolve against
 * the repo root / historical state, not the archive directory.
 */
const V1_ARCHIVE_SHA256 = {
  'docs/archive/v1-static-2x2/ARCHITECTURE.v1.md': '99f3373efa716b21d2ff234b99a9e446f55596160b7e27c1ef3b38157ce0c645',
  'docs/archive/v1-static-2x2/README.v1.md': 'a9e1576c0979487b080cb1e0f3b97545784bf3cb1a42eb6f38123acd5dd9fccc',
  'docs/archive/v1-static-2x2/AGENTS.v1.md': 'f0144ca947dfdac9a3e0e77136e5ef4b7b734eac219cd253295eaf19d86e2579',
} as const;

/** Root docs must link the v3 static verification spec and the v1 archive so agents can find both. */
const REQUIRED_DOC_LINKS: ReadonlyArray<{ doc: string; mustContain: readonly string[] }> = [
  {
    doc: 'ARCHITECTURE.md',
    mustContain: ['docs/STATIC-VERIFICATION.md', 'docs/archive/v1-static-2x2/ARCHITECTURE.v1.md'],
  },
  { doc: 'AGENTS.md', mustContain: ['docs/STATIC-VERIFICATION.md', 'docs/archive/v1-static-2x2/'] },
  { doc: 'README.md', mustContain: ['docs/STATIC-VERIFICATION.md', 'docs/archive/v1-static-2x2/'] },
];

function fail(msg: string): void {
  errors.push(msg);
}

/** Parse simple YAML frontmatter (`name` and `description` keys) from a SKILL.md file. */
function parseFrontmatter(content: string): Record<string, string> | null {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!match) return null;
  const out: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    let val = trimmed.slice(colon + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/** Strip fenced code blocks so we validate prose/table backticks and markdown links accurately. */
function stripFencedCodeBlocks(md: string): string {
  return md.replace(/^```[\s\S]*?^```/gm, '');
}

const LOCAL_PATH_PREFIXES = [
  'src/',
  'eval/',
  'dist-showcase/',
  'dist-site/',
  'scripts/',
  '.agents/',
  'vite.',
  'docs/',
  'tools/',
];

const EXACT_ROOT_FILES = new Set([
  'package.json',
  'README.md',
  'AGENTS.md',
  'ARCHITECTURE.md',
  'tsconfig.json',
]);

function isCandidateRepoPath(token: string): boolean {
  if (EXACT_ROOT_FILES.has(token)) return true;
  if (!LOCAL_PATH_PREFIXES.some((p) => token.startsWith(p))) return false;
  // Ignore template placeholders, globs, or query strings
  if (/[<>*?\s]/.test(token)) return false;
  return true;
}

function validateMarkdownDoc(absPath: string): void {
  const rel = path.relative(ROOT, absPath);
  const content = fs.readFileSync(absPath, 'utf8');
  const body = stripFencedCodeBlocks(content);

  // 1. Validate backtick-referenced local repo paths
  const backtickRe = /`([^`\r\n]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = backtickRe.exec(body)) !== null) {
    const raw = m[1].trim();
    // Handle `path/to/file.ts: symbol` patterns by stripping trailing `: ...`
    const token = raw.includes(':') ? raw.split(':')[0].trim() : raw;
    if (!isCandidateRepoPath(token)) continue;
    checkedRepoPaths++;
    const target = path.resolve(ROOT, token);
    if (!fs.existsSync(target)) {
      fail(`${rel}: referenced path does not exist on disk -> \`${token}\``);
    }
  }

  // 2. Validate relative Markdown links `[text](target)`
  const linkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  while ((m = linkRe.exec(body)) !== null) {
    const href = m[1];
    if (
      href.startsWith('http://') ||
      href.startsWith('https://') ||
      href.startsWith('#') ||
      href.startsWith('mailto:') ||
      href.startsWith('file://')
    ) {
      continue;
    }
    const cleanHref = href.split('#')[0].split('?')[0];
    if (!cleanHref) continue;
    checkedLinks++;
    const resolved = path.resolve(path.dirname(absPath), cleanHref);
    if (!fs.existsSync(resolved)) {
      fail(`${rel}: broken relative link -> (${href}) resolved to ${path.relative(ROOT, resolved)}`);
    }
  }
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

function validateManifests(): { materials: number; verified: number; assets: number; promoted: number } {
  const matPath = path.join(ROOT, 'src', 'materials', 'manifest.json');
  const assetPath = path.join(ROOT, 'src', 'assets', 'manifest.json');

  const matRaw = fs.readFileSync(matPath, 'utf8');
  const assetRaw = fs.readFileSync(assetPath, 'utf8');

  for (const dup of findDuplicateTopLevelJsonKeys(matRaw)) {
    fail(`src/materials/manifest.json: duplicate top-level key "${dup}"`);
  }
  for (const dup of findDuplicateTopLevelJsonKeys(assetRaw)) {
    fail(`src/assets/manifest.json: duplicate top-level key "${dup}"`);
  }

  let materials: Record<string, Record<string, unknown>> = {};
  let assets: Record<string, Record<string, unknown>> = {};

  try {
    materials = JSON.parse(matRaw) as Record<string, Record<string, unknown>>;
  } catch (e) {
    fail(`src/materials/manifest.json: invalid JSON (${String(e)})`);
  }
  try {
    assets = JSON.parse(assetRaw) as Record<string, Record<string, unknown>>;
  } catch (e) {
    fail(`src/assets/manifest.json: invalid JSON (${String(e)})`);
  }

  let verified = 0;
  for (const [id, entry] of Object.entries(materials)) {
    const ld = entry.lookdev as Record<string, unknown> | undefined;
    if (ld?.status === 'verified') verified++;
    for (const field of ['lookdevEvidence', 'sheet', 'integrationEvidence']) {
      const p = ld?.[field];
      if (typeof p === 'string' && !fs.existsSync(path.resolve(ROOT, p))) {
        fail(`src/materials/manifest.json[${id}].lookdev.${field}: file does not exist -> ${p}`);
      }
    }
  }

  let promoted = 0;
  for (const [id, entry] of Object.entries(assets)) {
    if (entry.status === 'promoted') promoted++;
    for (const field of ['file', 'source']) {
      const p = entry[field];
      if (typeof p === 'string' && !fs.existsSync(path.resolve(ROOT, p))) {
        fail(`src/assets/manifest.json[${id}].${field}: file does not exist -> ${p}`);
      }
    }
    const promo = entry.promotion as Record<string, unknown> | undefined;
    if (typeof promo?.evidence === 'string' && !fs.existsSync(path.resolve(ROOT, promo.evidence))) {
      fail(`src/assets/manifest.json[${id}].promotion.evidence: file does not exist -> ${promo.evidence}`);
    }
    for (const listField of ['materials', 'recipes']) {
      const list = entry[listField];
      if (!Array.isArray(list)) continue;
      for (const ref of list) {
        if (typeof ref !== 'string' || !ref.includes('/')) continue;
        const [recipeId, variant] = ref.split(':');
        if (!(recipeId in materials)) {
          fail(`src/assets/manifest.json[${id}].${listField}: unknown material recipe "${ref}"`);
          continue;
        }
        if (variant) {
          const variants = materials[recipeId].variants as Record<string, unknown> | undefined;
          if (!variants || !(variant in variants)) {
            fail(`src/assets/manifest.json[${id}].${listField}: unknown variant "${variant}" on recipe "${recipeId}"`);
          }
        }
      }
    }
  }

  return {
    materials: Object.keys(materials).length,
    verified,
    assets: Object.keys(assets).length,
    promoted,
  };
}

function walkFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFilesRecursive(abs));
    } else if (entry.isFile()) {
      out.push(abs);
    }
  }
  return out;
}

function checkNoLegacySkillReferences(): void {
  const selfPath = path.resolve(ROOT, 'scripts', 'verify-skills.ts');
  const archivePrefix = path.resolve(ROOT, 'docs', 'archive') + path.sep;
  const targets = [
    path.join(ROOT, 'AGENTS.md'),
    path.join(ROOT, 'ARCHITECTURE.md'),
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'docs', 'STATIC-VERIFICATION.md'),
    ...walkFilesRecursive(SKILLS_DIR),
    ...walkFilesRecursive(path.join(ROOT, 'eval')),
    ...walkFilesRecursive(path.join(ROOT, 'scripts')),
  ];

  const scannedExtensions = new Set(['.md', '.ts', '.tsx', '.js', '.mjs', '.json', '.html']);
  for (const abs of targets) {
    if (path.resolve(abs) === selfPath) continue;
    if (path.resolve(abs).startsWith(archivePrefix)) continue;
    if (!fs.existsSync(abs)) continue;
    if (!scannedExtensions.has(path.extname(abs).toLowerCase())) continue;
    const text = fs.readFileSync(abs, 'utf8');
    const rel = path.relative(ROOT, abs);
    for (const legacy of REMOVED_LEGACY_SKILLS) {
      if (text.includes(legacy)) {
        fail(`${rel}: stale reference to removed legacy skill "${legacy}" (use .agents/skills/moyu-scene-studio/)`);
      }
    }
  }
}

function main(): void {
  if (!fs.existsSync(SKILLS_DIR)) {
    fail('Missing .agents/skills/ directory');
  } else {
    for (const legacy of REMOVED_LEGACY_SKILLS) {
      const legacyDir = path.join(SKILLS_DIR, legacy);
      if (fs.existsSync(legacyDir)) {
        fail(`Removed legacy skill directory still exists: .agents/skills/${legacy}`);
      }
    }

    for (const skill of REQUIRED_SKILLS) {
      const skillFile = path.join(SKILLS_DIR, skill, 'SKILL.md');
      if (!fs.existsSync(skillFile)) {
        fail(`Missing required skill file: .agents/skills/${skill}/SKILL.md`);
      }
    }

    for (const refFile of REQUIRED_SKILL_REFERENCES) {
      const refAbs = path.join(SKILLS_DIR, 'moyu-scene-studio', 'references', refFile);
      if (!fs.existsSync(refAbs)) {
        fail(`Missing required skill reference doc: .agents/skills/moyu-scene-studio/references/${refFile}`);
      }
    }

    const dirs = fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const dir of dirs) {
      const skillFile = path.join(SKILLS_DIR, dir.name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) {
        fail(`Skill directory .agents/skills/${dir.name}/ is missing SKILL.md`);
        continue;
      }
      const content = fs.readFileSync(skillFile, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm) {
        fail(`.agents/skills/${dir.name}/SKILL.md: missing or invalid YAML frontmatter`);
      } else {
        if (fm.name !== dir.name) {
          fail(`.agents/skills/${dir.name}/SKILL.md: frontmatter name "${fm.name ?? ''}" must match directory "${dir.name}"`);
        }
        if (!fm.description || fm.description.length < 20) {
          fail(`.agents/skills/${dir.name}/SKILL.md: frontmatter description is missing or too short`);
        }
      }
      validateMarkdownDoc(skillFile);

      const refsDir = path.join(SKILLS_DIR, dir.name, 'references');
      if (fs.existsSync(refsDir)) {
        for (const absRef of walkFilesRecursive(refsDir)) {
          if (absRef.endsWith('.md')) validateMarkdownDoc(absRef);
        }
      }
    }
  }

  checkNoLegacySkillReferences();

  const agentsMd = path.join(ROOT, 'AGENTS.md');
  if (!fs.existsSync(agentsMd)) {
    fail('Missing root AGENTS.md skill discovery index');
  } else {
    validateMarkdownDoc(agentsMd);
  }

  const archMd = path.join(ROOT, 'ARCHITECTURE.md');
  if (!fs.existsSync(archMd)) {
    fail('Missing root ARCHITECTURE.md core constitution');
  } else {
    validateMarkdownDoc(archMd);
  }

  for (const rel of V3_VALIDATED_DOCS) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      fail(`Missing v3 architecture doc: ${rel}`);
    } else {
      validateMarkdownDoc(abs);
    }
  }

  const archiveNote = path.join(ROOT, 'docs', 'archive', 'v1-static-2x2', 'ARCHIVE-NOTE.md');
  if (!fs.existsSync(archiveNote)) {
    fail('Missing frozen v1 archive note: docs/archive/v1-static-2x2/ARCHIVE-NOTE.md');
  }

  for (const [rel, expected] of Object.entries(V1_ARCHIVE_SHA256)) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      fail(`Missing frozen v1 archive file: ${rel}`);
      continue;
    }
    const actual = createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    if (actual !== expected) {
      fail(`${rel}: v1 archive must stay byte-exact (sha256 ${actual} !== ${expected}); restore it with git instead of editing`);
    }
  }

  for (const { doc, mustContain } of REQUIRED_DOC_LINKS) {
    const abs = path.join(ROOT, doc);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    for (const needle of mustContain) {
      if (!content.includes(needle)) {
        fail(`${doc}: must reference ${needle} (v3 architecture index)`);
      }
    }
  }

  // Validate v3 Datum · Law · Lens static verification core, lenses, and Koenji blueprints
  for (const reqFile of ['eval/static/types.ts', 'scripts/verify-law.ts', 'scripts/verify-lens.ts']) {
    if (!fs.existsSync(path.join(ROOT, reqFile))) {
      fail(`Missing v3 static verification file: ${reqFile}`);
    }
  }
  for (const lensId of ['photoreal', 'anime'] as const) {
    const lensRel = `eval/lenses/${lensId}.json`;
    const lensAbs = path.join(ROOT, lensRel);
    if (!fs.existsSync(lensAbs)) {
      fail(`Missing Lens profile: ${lensRel}`);
    } else {
      const rawText = fs.readFileSync(lensAbs, 'utf8');
      for (const dup of findDuplicateTopLevelJsonKeys(rawText)) {
        fail(`${lensRel}: duplicate top-level key "${dup}"`);
      }
      try {
        const parsed = parseLensProfile(JSON.parse(rawText), lensRel);
        if (parsed.lensId !== lensId) {
          fail(`${lensRel}: lensId "${parsed.lensId}" must match "${lensId}"`);
        }
      } catch (e) {
        fail(`${lensRel}: invalid LensProfile (${String(e)})`);
      }
    }
  }

  for (const koenjiDir of ['src/scenes/017-koenji-ruins-anime', 'src/scenes/018-koenji-golden-photoreal'] as const) {
    const datumRel = `${koenjiDir}/datum.json`;
    const datumAbs = path.join(ROOT, datumRel);
    if (!fs.existsSync(datumAbs)) {
      fail(`Missing Koenji Station Datum blueprint: ${datumRel}`);
    } else {
      const rawText = fs.readFileSync(datumAbs, 'utf8');
      for (const dup of findDuplicateTopLevelJsonKeys(rawText)) {
        fail(`${datumRel}: duplicate top-level key "${dup}"`);
      }
      try {
        const datum = parseDatumSpec(JSON.parse(rawText), datumRel);
        const allRefs = [datum.heroReference, ...datum.references];
        if (datum.references.length < 3) {
          fail(`${datumRel}: expected >= 3 reference keyframes, found ${datum.references.length}`);
        }
        for (const refRel of allRefs) {
          const refAbs = path.resolve(path.dirname(datumAbs), refRel);
          if (!fs.existsSync(refAbs)) {
            fail(`${datumRel}: missing reference PNG -> ${refRel}`);
          } else {
            const hdr = fs.readFileSync(refAbs).subarray(0, 24);
            if (hdr.length < 24 || hdr[0] !== 137 || hdr.readUInt32BE(16) < 1920 || hdr.readUInt32BE(20) < 1080) {
              fail(`${datumRel}: reference ${refRel} is not a >=1920x1080 PNG`);
            }
          }
        }
      } catch (e) {
        fail(`${datumRel}: invalid DatumSpec (${String(e)})`);
      }
    }
  }

  const stylesBarrel = path.join(ROOT, 'src', 'styles', 'index.ts');
  if (!fs.existsSync(stylesBarrel)) {
    fail('Missing Q3 style operators barrel: src/styles/index.ts');
  }
  let validatedStyleOps = 0;
  for (const styleId of REQUIRED_STYLE_OPS) {
    const opsEntry = path.join(ROOT, 'src', 'styles', styleId, 'ops', 'index.ts');
    if (!fs.existsSync(opsEntry)) {
      fail(`Missing Q3 style operator barrel: src/styles/${styleId}/ops/index.ts`);
    } else {
      validatedStyleOps++;
    }
  }

  const ornateBarrelPath = path.join(ROOT, 'src', 'styles', 'photoreal-ornate', 'ops', 'index.ts');
  const ornateBarrel = fs.existsSync(ornateBarrelPath) ? fs.readFileSync(ornateBarrelPath, 'utf8') : '';
  for (const opFile of REQUIRED_PHOTOREAL_ORNATE_OPS) {
    const absOp = path.join(ROOT, 'src', 'styles', 'photoreal-ornate', 'ops', opFile);
    if (!fs.existsSync(absOp)) {
      fail(`Missing Q3 photoreal-ornate operator: src/styles/photoreal-ornate/ops/${opFile}`);
    } else {
      const modName = opFile.replace(/\.ts$/, '');
      if (!ornateBarrel.includes(`./${modName}`)) {
        fail(`src/styles/photoreal-ornate/ops/index.ts must re-export ./${modName}`);
      }
    }
  }

  const grittyBarrelPath = path.join(ROOT, 'src', 'styles', 'photoreal-gritty', 'ops', 'index.ts');
  const grittyBarrel = fs.existsSync(grittyBarrelPath) ? fs.readFileSync(grittyBarrelPath, 'utf8') : '';
  for (const opFile of REQUIRED_PHOTOREAL_GRITTY_OPS) {
    const absOp = path.join(ROOT, 'src', 'styles', 'photoreal-gritty', 'ops', opFile);
    if (!fs.existsSync(absOp)) {
      fail(`Missing Q3 photoreal-gritty operator: src/styles/photoreal-gritty/ops/${opFile}`);
    } else {
      const modName = opFile.replace(/\.ts$/, '');
      if (!grittyBarrel.includes(`./${modName}`)) {
        fail(`src/styles/photoreal-gritty/ops/index.ts must re-export ./${modName}`);
      }
    }
  }

  const cinematicBarrelPath = path.join(ROOT, 'src', 'styles', 'photoreal-cinematic', 'ops', 'index.ts');
  const cinematicBarrel = fs.existsSync(cinematicBarrelPath) ? fs.readFileSync(cinematicBarrelPath, 'utf8') : '';
  for (const opFile of REQUIRED_PHOTOREAL_CINEMATIC_OPS) {
    const absOp = path.join(ROOT, 'src', 'styles', 'photoreal-cinematic', 'ops', opFile);
    if (!fs.existsSync(absOp)) {
      fail(`Missing Q3 photoreal-cinematic operator: src/styles/photoreal-cinematic/ops/${opFile}`);
    } else {
      const modName = opFile.replace(/\.ts$/, '');
      if (!cinematicBarrel.includes(`./${modName}`)) {
        fail(`src/styles/photoreal-cinematic/ops/index.ts must re-export ./${modName}`);
      }
    }
  }

  const fetchRefsScript = path.join(ROOT, 'scripts', 'fetch-refs.ts');
  if (!fs.existsSync(fetchRefsScript)) {
    fail('Missing Gate 0 reference fetcher CLI: scripts/fetch-refs.ts');
  }
  const ingestCarScript = path.join(ROOT, 'scripts', 'ingest-car-glb.mjs');
  if (!fs.existsSync(ingestCarScript)) {
    fail('Missing generalized car GLB ingestion CLI: scripts/ingest-car-glb.mjs');
  }
  const vehiclePhysicsMod = path.join(ROOT, 'src', 'runtime', 'VehiclePhysics6DOF.ts');
  if (!fs.existsSync(vehiclePhysicsMod)) {
    fail('Missing Q1 6-DOF vehicle physics module: src/runtime/VehiclePhysics6DOF.ts');
  }
  const vehicleTelemetryMod = path.join(ROOT, 'src', 'runtime', 'VehicleTelemetry.ts');
  if (!fs.existsSync(vehicleTelemetryMod)) {
    fail('Missing Q1 zero-GC vehicle telemetry module: src/runtime/VehicleTelemetry.ts');
  }
  const articulatedSolverMod = path.join(ROOT, 'src', 'runtime', 'ArticulatedRigSolver.ts');
  if (!fs.existsSync(articulatedSolverMod)) {
    fail('Missing Q1 articulated rig kinematics solver: src/runtime/ArticulatedRigSolver.ts');
  }
  const studioIblMod = path.join(ROOT, 'src', 'runtime', 'AutomotiveStudioIBL.ts');
  if (!fs.existsSync(studioIblMod)) {
    fail('Missing Q1 HDRI IBL runtime module: src/runtime/AutomotiveStudioIBL.ts');
  }
  const contactShadowMod = path.join(ROOT, 'src', 'runtime', 'BakedContactShadow.ts');
  if (!fs.existsSync(contactShadowMod)) {
    fail('Missing Q1 baked contact shadow module: src/runtime/BakedContactShadow.ts');
  }
  const charRigSolverMod = path.join(ROOT, 'src', 'runtime', 'CharacterRigSolver.ts');
  if (!fs.existsSync(charRigSolverMod)) {
    fail('Missing Q1 character rig solver module: src/runtime/CharacterRigSolver.ts');
  }
  const charRigContractMod = path.join(ROOT, 'src', 'assets', 'characters', 'contract', 'characterRig.ts');
  if (!fs.existsSync(charRigContractMod)) {
    fail('Missing Q2 character rig contract: src/assets/characters/contract/characterRig.ts');
  }
  const charOpticsBustGlb = path.join(ROOT, 'src', 'assets', 'characters', 'reference-head', 'optics-bust.glb');
  if (!fs.existsSync(charOpticsBustGlb)) {
    fail('Missing surgical character optics bust GLB: src/assets/characters/reference-head/optics-bust.glb');
  }
  const charHeadLicense = path.join(ROOT, 'src', 'assets', 'characters', 'reference-head', 'LICENSE-LEE-PERRY-SMITH.md');
  if (!fs.existsSync(charHeadLicense)) {
    fail('Missing CC-BY 3.0 Lee Perry-Smith license attribution: src/assets/characters/reference-head/LICENSE-LEE-PERRY-SMITH.md');
  }
  const blenderCharPrep = path.join(ROOT, 'tools', 'blender-char-gen', 'prep_optics_bust.py');
  if (!fs.existsSync(blenderCharPrep)) {
    fail('Missing Blender surgical character bust prep script: tools/blender-char-gen/prep_optics_bust.py');
  }
  const hdriLicense = path.join(ROOT, 'src', 'assets', 'hdri', 'LICENSE-CC0-POLYHAVEN.md');
  if (!fs.existsSync(hdriLicense)) {
    fail('Missing CC0 Poly Haven HDRI license attribution: src/assets/hdri/LICENSE-CC0-POLYHAVEN.md');
  }
  const blenderCarGen = path.join(ROOT, 'tools', 'blender-car-gen', 'generate_supercar.py');
  if (!fs.existsSync(blenderCarGen)) {
    fail('Missing Blender SubD supercar generator: tools/blender-car-gen/generate_supercar.py');
  }
  const blenderArticulateGen = path.join(ROOT, 'tools', 'blender-car-gen', 'articulate_ferrari.py');
  if (!fs.existsSync(blenderArticulateGen)) {
    fail('Missing Blender Level 2 surgical articulation generator: tools/blender-car-gen/articulate_ferrari.py');
  }
  const industrialContractPath = path.join(ROOT, 'src', 'assets', 'vehicles', 'contract', 'industrialAssembly.ts');
  if (!fs.existsSync(industrialContractPath)) {
    fail('Missing Q2 Level 2 industrial assembly contract: src/assets/vehicles/contract/industrialAssembly.ts');
  }
  const ferrariArticulatedGlb = path.join(ROOT, 'src', 'assets', 'hypercar12r', 'models', 'ferrari-articulated.glb');
  if (!fs.existsSync(ferrariArticulatedGlb)) {
    fail('Missing Level 2 articulated Ferrari GLB: src/assets/hypercar12r/models/ferrari-articulated.glb');
  }
  const ferrariArticulatedJoints = path.join(ROOT, 'src', 'assets', 'hypercar12r', 'models', 'ferrari-articulated.joints.json');
  if (!fs.existsSync(ferrariArticulatedJoints)) {
    fail('Missing Level 2 Ferrari joints manifest: src/assets/hypercar12r/models/ferrari-articulated.joints.json');
  } else {
    try {
      const jm = JSON.parse(fs.readFileSync(ferrariArticulatedJoints, 'utf8')) as {
        rigLevel?: number;
        rigidClusters?: string[];
        joints?: Array<{ id?: string; nodeName?: string }>;
      };
      if (jm.rigLevel !== 2) {
        fail('ferrari-articulated.joints.json: expected rigLevel === 2');
      }
      if (!Array.isArray(jm.rigidClusters) || jm.rigidClusters.length === 0 || jm.rigidClusters.length > 16) {
        fail(`ferrari-articulated.joints.json: expected 1..16 rigidClusters, found ${jm.rigidClusters?.length ?? 0}`);
      }
      if (!Array.isArray(jm.joints) || jm.joints.length < 5) {
        fail(`ferrari-articulated.joints.json: expected >= 5 articulated joints, found ${jm.joints?.length ?? 0}`);
      }
    } catch (e) {
      fail(`ferrari-articulated.joints.json: invalid JSON (${String(e)})`);
    }
  }

  // Validate L2 Vehicle Fleet Domain Catalog (6 families × 18 vehicles) & Dual-Track L4 Showroom
  const vehicleSchemaPath = path.join(ROOT, 'src', 'assets', 'vehicles', 'contract', 'vehicleSchema.ts');
  if (!fs.existsSync(vehicleSchemaPath)) {
    fail('Missing L2 vehicle catalog schema: src/assets/vehicles/contract/vehicleSchema.ts');
  }
  const vehicleManifestPath = path.join(ROOT, 'src', 'assets', 'vehicles', 'manifest.json');
  let vehicleCount = 0;
  let vehicleFamilies = 0;
  if (!fs.existsSync(vehicleManifestPath)) {
    fail('Missing L2 vehicle fleet manifest: src/assets/vehicles/manifest.json');
  } else {
    try {
      const vm = JSON.parse(fs.readFileSync(vehicleManifestPath, 'utf8')) as {
        vehicles?: Array<{
          id?: string;
          family?: string;
          license?: string;
          specPath?: string;
          modelPath?: string;
          rigPath?: string;
          thumbs?: { hero?: string; rear?: string; wheel?: string };
        }>;
      };
      const list = Array.isArray(vm.vehicles) ? vm.vehicles : [];
      vehicleCount = list.length;
      const fams = new Set<string>();
      const allowedLic = new Set(['MIT', 'CC0', 'CC-BY-4.0']);
      for (const v of list) {
        if (v.family) fams.add(v.family);
        if (!v.license || !allowedLic.has(v.license)) {
          fail(`src/assets/vehicles/manifest.json[${v.id ?? '?'}]: invalid license "${v.license ?? ''}"`);
        }
        for (const p of [v.specPath, v.modelPath, v.rigPath, v.thumbs?.hero, v.thumbs?.rear, v.thumbs?.wheel]) {
          if (typeof p !== 'string' || !fs.existsSync(path.resolve(ROOT, p))) {
            fail(`src/assets/vehicles/manifest.json[${v.id ?? '?'}]: missing file -> ${String(p)}`);
          }
        }
      }
      vehicleFamilies = fams.size;
      if (vehicleCount < 18 || vehicleFamilies < 6) {
        fail(`src/assets/vehicles/manifest.json: expected >= 18 vehicles across 6 families, found ${vehicleCount} across ${vehicleFamilies}`);
      }
    } catch (e) {
      fail(`src/assets/vehicles/manifest.json: invalid JSON (${String(e)})`);
    }
  }
  const fleetSiteConfig = path.join(ROOT, 'vite.horizon-fleet-site.config.ts');
  if (!fs.existsSync(fleetSiteConfig)) {
    fail('Missing L4 dual-track Horizon Fleet site Vite config: vite.horizon-fleet-site.config.ts');
  }
  const fleetShowroomEntry = path.join(ROOT, 'src', 'scenes', '013-horizon-fleet-showroom', 'main.ts');
  if (!fs.existsSync(fleetShowroomEntry)) {
    fail('Missing 18-car Horizon Fleet Showroom scene entry: src/scenes/013-horizon-fleet-showroom/main.ts');
  }
  const fleetVerifyScript = path.join(ROOT, 'scripts', 'verify-horizon-fleet.ts');
  if (!fs.existsSync(fleetVerifyScript)) {
    fail('Missing Horizon Fleet dual-backend Playwright verifier: scripts/verify-horizon-fleet.ts');
  }

  const stats = validateManifests();

  if (errors.length > 0) {
    console.error(`FAIL: verify:skills found ${errors.length} error(s):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log(
    `PASS: ${REQUIRED_SKILLS.length} unified skill (+${REQUIRED_SKILL_REFERENCES.length} references) + AGENTS.md + ARCHITECTURE.md + ${V3_VALIDATED_DOCS.length} v3 docs + ` +
      `2 Lens profiles + 2 Koenji Datum blueprints + ` +
      `${Object.keys(V1_ARCHIVE_SHA256).length} byte-exact v1 archive files + ${validatedStyleOps} style op barrels ` +
      `(${REQUIRED_PHOTOREAL_ORNATE_OPS.length} photoreal-ornate ops, ${REQUIRED_PHOTOREAL_CINEMATIC_OPS.length} photoreal-cinematic ops, ${REQUIRED_PHOTOREAL_GRITTY_OPS.length} photoreal-gritty ops) + scripts/fetch-refs.ts validated ` +
      `(${checkedRepoPaths} repo paths, ${checkedLinks} relative links, ` +
      `${stats.materials} materials [${stats.verified} verified], ` +
      `${stats.assets} assets [${stats.promoted} promoted], ` +
      `${vehicleCount} vehicles [${vehicleFamilies} families]).`,
  );
}

main();
