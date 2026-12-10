export {
  type Role,
  type Rng,
  rng,
  clamp,
  smoothstep,
  noise3,
  fbm3,
  normalizeGeometry,
  mergeGeos,
  sculptDisplace,
  buildLoftedTube,
  buildWeatheredBlock,
  xform,
  makeRoleMesh,
  tagAsset,
} from './util';

export {
  createColossalBuddhaComplex,
  type ColossalBuddhaBuild,
} from './colossalBuddha';

export {
  createWaterlineFigurines,
  createGuardianTigerStatue,
  createCliffBodhisattva,
} from './votiveStatues';

export {
  createGnarledDesertTree,
  type GnarledTreeSpec,
} from './gnarledDesertTree';

export {
  groundSurface,
  createSandstoneCanyonAndPool,
  type CanyonBuild,
} from './sandstoneCanyon';

export {
  createTempleBraziers,
  createTempleWineJars,
  buildDryGrassTuftGeometry,
  type BraziersBuild,
} from './templeProps';
