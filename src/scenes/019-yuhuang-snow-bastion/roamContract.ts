export type Vec3Tuple = readonly [number, number, number];

export interface RoamBounds3 {
  readonly min: Vec3Tuple;
  readonly max: Vec3Tuple;
}

export interface RoamCapsuleParams {
  readonly radius: number;
  readonly height: number;
  readonly maxStepHeight: number;
  readonly maxSlopeDeg: number;
  readonly minHeadroom: number;
  readonly maxUnsafeDrop: number;
  readonly minParapetHeight: number;
  readonly substepM: number;
}

export interface RoamZoneSpec {
  readonly id: string;
  readonly zoneNumber: 1 | 2 | 3 | 4 | 5;
  readonly name: string;
  readonly chineseName: string;
  readonly nominalFloorY: number;
  readonly floorYRange: readonly [number, number];
  readonly bounds: RoamBounds3;
  readonly subBounds?: Readonly<Record<string, RoamBounds3>>;
  readonly description: string;
}

export interface RoamSocketSpec {
  readonly id: string;
  readonly asset: string;
  readonly position: Vec3Tuple;
  readonly rotationYDeg: number;
  readonly footprintM?: readonly [number, number];
  readonly role: 'hero-building' | 'secondary-building' | 'gate' | 'tower' | 'rampart-bay' | 'bridge' | 'prop';
  readonly notes: string;
}

export interface RoamWaypointSpec {
  readonly id: string;
  readonly zoneId: string;
  readonly pos: Vec3Tuple;
  readonly label: string;
}

export interface RoamEdgeSpec {
  readonly from: string;
  readonly to: string;
  readonly bidirectional: boolean;
  readonly surface: 'courtyard' | 'ramp' | 'doorway' | 'stairs' | 'tunnel' | 'veranda' | 'balcony' | 'rampart';
}

export interface ParapetProbeSpec {
  readonly id: string;
  readonly zoneId: string;
  readonly origin: Vec3Tuple;
  readonly dir: Vec3Tuple;
  readonly marchDistM: number;
  readonly minParapetHeightM: number;
  readonly label: string;
}

export interface CameraPresetSpec {
  readonly id: string;
  readonly hotkey: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly label: string;
  readonly pos: Vec3Tuple;
  readonly target: Vec3Tuple;
  readonly fov: number;
  readonly zoneId: string;
}

export interface SceneRoamContract {
  readonly sceneId: string;
  readonly capsule: RoamCapsuleParams;
  readonly spawn: {
    readonly position: Vec3Tuple;
    readonly lookAt: Vec3Tuple;
    readonly floorY: number;
    readonly zoneId: string;
  };
  readonly outerMoat: {
    readonly bounds: RoamBounds3;
    readonly groundY: number;
    readonly iceY: number;
    readonly wallDropM: number;
  };
  readonly zones: readonly RoamZoneSpec[];
  readonly sockets: readonly RoamSocketSpec[];
  readonly waypoints: readonly RoamWaypointSpec[];
  readonly edges: readonly RoamEdgeSpec[];
  readonly parapetProbes: readonly ParapetProbeSpec[];
  readonly cameraPresets: readonly CameraPresetSpec[];
}

export const YUHUANG_CAPSULE_SPEC: RoamCapsuleParams = {
  radius: 0.32,
  height: 1.72,
  maxStepHeight: 0.34,
  maxSlopeDeg: 46,
  minHeadroom: 1.85,
  maxUnsafeDrop: 1.5,
  minParapetHeight: 0.75,
  substepM: 0.2,
};

export const YUHUANG_PLAYER_SPAWN = {
  position: [0.0, 0.2, 48.0] as Vec3Tuple,
  lookAt: [0.0, 4.0, 10.0] as Vec3Tuple,
  floorY: 0.0,
  zoneId: 'zone_1_forecourt',
};

export const YUHUANG_OUTER_MOAT_BOUNDS = {
  bounds: {
    min: [-70.0, -5.6, -60.0] as Vec3Tuple,
    max: [70.0, 5.4, -26.0] as Vec3Tuple,
  },
  groundY: -5.2,
  iceY: -5.6,
  wallDropM: 10.6,
};

export const YUHUANG_ZONES: readonly RoamZoneSpec[] = [
  {
    id: 'zone_1_forecourt',
    zoneNumber: 1,
    name: 'South Forecourt & Approach Ramp',
    chineseName: '南前坪引坡',
    nominalFloorY: 0.0,
    floorYRange: [0.0, 2.2],
    bounds: { min: [-28.0, 0.0, 36.0], max: [28.0, 2.2, 54.0] },
    subBounds: {
      spawnPlaza: { min: [-28.0, 0.0, 44.0], max: [28.0, 0.0, 54.0] },
      stoneRamp: { min: [-4.5, 0.0, 36.0], max: [4.5, 2.2, 44.0] },
    },
    description: 'Player spawn at (0, 0.2, +48.0) looking -Z; stone snow ramp climbs 0.0m -> +2.2m over Z=+44m -> +36m.',
  },
  {
    id: 'zone_2_lower_courtyard',
    zoneNumber: 2,
    name: 'Lower Courtyard',
    chineseName: '前院',
    nominalFloorY: 2.2,
    floorYRange: [2.2, 2.2],
    bounds: { min: [-18.0, 2.2, 10.0], max: [18.0, 2.2, 36.0] },
    description: 'Flanked by Tianwang Hall (south pass-through arch), East Botang & West Zhaitang side halls, and central incense censer.',
  },
  {
    id: 'zone_3_stair_gate',
    zoneNumber: 3,
    name: '18-Step Stone Stairway & Mountain Gate',
    chineseName: '十八级石阶与过山门',
    nominalFloorY: 3.8,
    floorYRange: [2.2, 5.4],
    bounds: { min: [-2.4, 2.2, 0.5], max: [2.4, 5.4, 10.0] },
    subBounds: {
      stair18Steps: { min: [-1.7, 2.2, 3.52], max: [1.7, 5.4, 10.0] },
      gateTunnel: { min: [-1.7, 5.4, 0.5], max: [1.7, 8.6, 3.52] },
    },
    description: '18 bluestone steps (rise=0.1778m, tread=0.36m, clear width=3.4m) climbing -Z through the brick-arched tunnel (headroom >= 3.1m).',
  },
  {
    id: 'zone_4_upper_bastion',
    zoneNumber: 4,
    name: 'Upper City-Wall Bastion & Yuhuang Pavilion',
    chineseName: '后院城台与玉皇阁',
    nominalFloorY: 5.4,
    floorYRange: [5.4, 9.8],
    bounds: { min: [-22.0, 5.4, -26.0], max: [22.0, 9.8, 0.5] },
    subBounds: {
      bastionPlaza: { min: [-22.0, 5.4, -26.0], max: [22.0, 5.4, 0.5] },
      pavilionVeranda1F: { min: [-9.8, 6.3, -22.6], max: [9.8, 6.3, -8.4] },
      pavilionBalcony2F: { min: [-9.6, 9.8, -21.6], max: [9.6, 9.8, -9.4] },
    },
    description: 'Bell & Drum towers, East/West hanging-flower gates, triple-eave Yuhuang Pavilion with 360° 1F veranda (Y=6.30m) and East timber stair to 2F balcony (Y=9.80m).',
  },
  {
    id: 'zone_5_citywall_ramparts',
    zoneNumber: 5,
    name: '140m Ming North City Wall Ramparts',
    chineseName: '东西城墙马道',
    nominalFloorY: 5.4,
    floorYRange: [5.4, 5.4],
    bounds: { min: [-70.0, 5.4, -19.0], max: [70.0, 5.4, -9.0] },
    subBounds: {
      westRampart: { min: [-70.0, 5.4, -18.5], max: [-22.0, 5.4, -9.5] },
      eastRampart: { min: [22.0, 5.4, -18.5], max: [70.0, 5.4, -9.5] },
    },
    description: '9.0m walkable brick deck guarded by 1.35m North crenulated battlements (Z=-19m) and 0.95m South inner parapet (Z=-9m).',
  },
];

export const YUHUANG_SOCKETS: readonly RoamSocketSpec[] = [
  {
    id: 'yh_moat_bridge',
    asset: 'yh-stone-moat-bridge.glb',
    position: [0.0, -5.6, -38.0],
    rotationYDeg: 0,
    footprintM: [8.0, 22.0],
    role: 'bridge',
    notes: 'Multi-arch bluestone bridge spanning frozen outer North moat at Y=-5.6m.',
  },
  {
    id: 'yh_tianwang_hall',
    asset: 'yh-tianwang-hall.glb',
    position: [0.0, 2.2, 33.0],
    rotationYDeg: 0,
    footprintM: [13.2, 8.2],
    role: 'gate',
    notes: 'Open pass-through central doors X in [-1.8m, +1.8m], clear headroom >= 3.0m.',
  },
  {
    id: 'yh_east_side_hall',
    asset: 'yh-side-hall.glb',
    position: [13.5, 2.2, 22.0],
    rotationYDeg: -90,
    footprintM: [6.8, 11.6],
    role: 'secondary-building',
    notes: 'East Botang (钵堂) flanking lower courtyard.',
  },
  {
    id: 'yh_west_side_hall',
    asset: 'yh-side-hall.glb',
    position: [-13.5, 2.2, 22.0],
    rotationYDeg: 90,
    footprintM: [6.8, 11.6],
    role: 'secondary-building',
    notes: 'West Zhaitang (斋堂) flanking lower courtyard.',
  },
  {
    id: 'yh_incense_censer',
    asset: 'yh-incense-censer.glb',
    position: [0.0, 2.2, 22.0],
    rotationYDeg: 0,
    footprintM: [2.2, 2.2],
    role: 'prop',
    notes: 'Cast-iron tripod incense censer centered in Zone 2 lower courtyard.',
  },
  {
    id: 'yh_bastion_stair_gate',
    asset: 'yh-bastion-stair-gate.glb',
    position: [0.0, 2.2, 5.25],
    rotationYDeg: 0,
    footprintM: [6.0, 9.5],
    role: 'gate',
    notes: '18-step stair (Z=+10.0..+3.52, rise=0.1778m, tread=0.36m, width=3.4m) + through-wall tunnel (Z=+3.52..+0.5, headroom >= 3.1m).',
  },
  {
    id: 'yh_east_bell_tower',
    asset: 'yh-bell-drum-tower.glb',
    position: [11.5, 5.4, -3.5],
    rotationYDeg: 0,
    footprintM: [5.4, 5.4],
    role: 'tower',
    notes: 'East double-eave Bell Tower (3.82m pillar grid).',
  },
  {
    id: 'yh_west_drum_tower',
    asset: 'yh-bell-drum-tower.glb',
    position: [-11.5, 5.4, -3.5],
    rotationYDeg: 0,
    footprintM: [5.4, 5.4],
    role: 'tower',
    notes: 'West double-eave Drum Tower (23.0m X center spacing from Bell Tower).',
  },
  {
    id: 'yh_east_hanging_gate',
    asset: 'yh-hanging-flower-gate.glb',
    position: [21.5, 5.4, -13.5],
    rotationYDeg: 90,
    footprintM: [2.4, 4.4],
    role: 'gate',
    notes: 'East hanging-flower rampart gate (clear doorway width 2.4m, headroom >= 2.8m).',
  },
  {
    id: 'yh_west_hanging_gate',
    asset: 'yh-hanging-flower-gate.glb',
    position: [-21.5, 5.4, -13.5],
    rotationYDeg: -90,
    footprintM: [2.4, 4.4],
    role: 'gate',
    notes: 'West hanging-flower rampart gate (clear doorway width 2.4m, headroom >= 2.8m).',
  },
  {
    id: 'yh_main_pavilion',
    asset: 'yh-main-pavilion.glb',
    position: [0.0, 5.4, -15.5],
    rotationYDeg: 0,
    footprintM: [19.6, 14.2],
    role: 'hero-building',
    notes: 'Triple-eave Yuhuang Pavilion / Jingbian Watchtower; 0.90m plinth, 5-step front stair, 360° 1F veranda (Y=6.30m), outer-East timber stair to 2F balcony (Y=9.80m), ridge Y≈23.0m.',
  },
  {
    id: 'yh_citywall_bay_w1',
    asset: 'yh-citywall-bay.glb',
    position: [-32.0, -5.2, -14.0],
    rotationYDeg: 0,
    footprintM: [20.0, 10.0],
    role: 'rampart-bay',
    notes: 'West bay 1 covering X=[-42,-22], local minY=0 at moat foot Y=-5.2m -> deck Y=+5.4m.',
  },
  {
    id: 'yh_citywall_bay_w2',
    asset: 'yh-citywall-bay.glb',
    position: [-52.0, -5.2, -14.0],
    rotationYDeg: 0,
    footprintM: [20.0, 10.0],
    role: 'rampart-bay',
    notes: 'West bay 2 covering X=[-62,-42].',
  },
  {
    id: 'yh_citywall_bay_w3',
    asset: 'yh-citywall-bay.glb',
    position: [-72.0, -5.2, -14.0],
    rotationYDeg: 0,
    footprintM: [20.0, 10.0],
    role: 'rampart-bay',
    notes: 'West bay 3 covering X=[-82,-62] extending past X=-70m core edge.',
  },
  {
    id: 'yh_citywall_bay_e1',
    asset: 'yh-citywall-bay.glb',
    position: [32.0, -5.2, -14.0],
    rotationYDeg: 0,
    footprintM: [20.0, 10.0],
    role: 'rampart-bay',
    notes: 'East bay 1 covering X=[+22,+42].',
  },
  {
    id: 'yh_citywall_bay_e2',
    asset: 'yh-citywall-bay.glb',
    position: [52.0, -5.2, -14.0],
    rotationYDeg: 0,
    footprintM: [20.0, 10.0],
    role: 'rampart-bay',
    notes: 'East bay 2 covering X=[+42,+62].',
  },
  {
    id: 'yh_citywall_bay_e3',
    asset: 'yh-citywall-bay.glb',
    position: [72.0, -5.2, -14.0],
    rotationYDeg: 0,
    footprintM: [20.0, 10.0],
    role: 'rampart-bay',
    notes: 'East bay 3 covering X=[+62,+82] extending past X=+70m core edge.',
  },
  // Secondary grounded atmosphere props: snow braziers & Ming war banners
  { id: 'yh_brazier_tw_w', asset: 'prop:brazier', position: [-3.4, 2.2, 38.2], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier flanking Tianwang south approach (west).' },
  { id: 'yh_brazier_tw_e', asset: 'prop:brazier', position: [3.4, 2.2, 38.2], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier flanking Tianwang south approach (east).' },
  { id: 'yh_brazier_stair_w', asset: 'prop:brazier', position: [-2.8, 2.2, 11.4], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier at 18-step stair foot (west).' },
  { id: 'yh_brazier_stair_e', asset: 'prop:brazier', position: [2.8, 2.2, 11.4], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier at 18-step stair foot (east).' },
  { id: 'yh_brazier_pav_w', asset: 'prop:brazier', position: [-3.2, 5.4, -6.4], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier flanking Yuhuang Pavilion front stair (west).' },
  { id: 'yh_brazier_pav_e', asset: 'prop:brazier', position: [3.2, 5.4, -6.4], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier flanking Yuhuang Pavilion front stair (east).' },
  { id: 'yh_brazier_gate_w', asset: 'prop:brazier', position: [-19.4, 5.4, -11.4], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier beside West hanging-flower gate.' },
  { id: 'yh_brazier_gate_e', asset: 'prop:brazier', position: [19.4, 5.4, -11.4], rotationYDeg: 0, role: 'prop', notes: 'Snow brazier beside East hanging-flower gate.' },
  { id: 'yh_banner_w1', asset: 'prop:war-banner', position: [-30.0, 5.4, -17.6], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on West rampart battlement.' },
  { id: 'yh_banner_w2', asset: 'prop:war-banner', position: [-44.0, 5.4, -17.6], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on West rampart mid-bay.' },
  { id: 'yh_banner_w3', asset: 'prop:war-banner', position: [-58.0, 5.4, -17.6], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on West rampart outer bay.' },
  { id: 'yh_banner_e1', asset: 'prop:war-banner', position: [30.0, 5.4, -17.6], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on East rampart battlement.' },
  { id: 'yh_banner_e2', asset: 'prop:war-banner', position: [44.0, 5.4, -17.6], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on East rampart mid-bay.' },
  { id: 'yh_banner_e3', asset: 'prop:war-banner', position: [58.0, 5.4, -17.6], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on East rampart outer bay.' },
  { id: 'yh_banner_bastion_nw', asset: 'prop:war-banner', position: [-16.0, 5.4, -24.5], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on upper bastion NW corner.' },
  { id: 'yh_banner_bastion_ne', asset: 'prop:war-banner', position: [16.0, 5.4, -24.5], rotationYDeg: 0, role: 'prop', notes: 'Ming war banner on upper bastion NE corner.' },
];

export const YUHUANG_ROAM_WAYPOINTS: readonly RoamWaypointSpec[] = [
  // Zone 1
  { id: 'Z1_spawn', zoneId: 'zone_1_forecourt', pos: [0.0, 0.0, 48.0], label: 'Forecourt Spawn' },
  { id: 'Z1_ramp_foot', zoneId: 'zone_1_forecourt', pos: [0.0, 0.0, 44.0], label: 'Approach Ramp Foot' },
  { id: 'Z1_ramp_top', zoneId: 'zone_1_forecourt', pos: [0.0, 2.2, 36.0], label: 'Approach Ramp Top' },
  // Zone 2
  { id: 'Z2_tianwang_arch', zoneId: 'zone_2_lower_courtyard', pos: [0.0, 2.2, 33.0], label: 'Tianwang Hall Central Doorway' },
  { id: 'Z2_courtyard_south', zoneId: 'zone_2_lower_courtyard', pos: [0.0, 2.2, 27.5], label: 'Lower Courtyard South' },
  { id: 'Z2_courtyard', zoneId: 'zone_2_lower_courtyard', pos: [-3.2, 2.2, 22.0], label: 'Lower Courtyard (West of Censer)' },
  { id: 'Z2_courtyard_east', zoneId: 'zone_2_lower_courtyard', pos: [3.2, 2.2, 22.0], label: 'Lower Courtyard (East of Censer)' },
  { id: 'Z2_courtyard_north', zoneId: 'zone_2_lower_courtyard', pos: [0.0, 2.2, 16.5], label: 'Lower Courtyard North' },
  // Zone 3
  { id: 'Z3_stair_bottom', zoneId: 'zone_3_stair_gate', pos: [0.0, 2.2, 10.2], label: '18-Step Stair Bottom' },
  { id: 'Z3_stair_top', zoneId: 'zone_3_stair_gate', pos: [0.0, 5.4, 3.3], label: '18-Step Stair Top Landing' },
  { id: 'Z3_gate_tunnel', zoneId: 'zone_3_stair_gate', pos: [0.0, 5.4, 2.0], label: 'Mountain Gate Tunnel' },
  // Zone 4 plaza
  { id: 'Z4_upper_plaza', zoneId: 'zone_4_upper_bastion', pos: [0.0, 5.4, -3.5], label: 'Upper Bastion Plaza' },
  { id: 'Z4_pavilion_stair_foot', zoneId: 'zone_4_upper_bastion', pos: [0.0, 5.4, -6.9], label: 'Pavilion Front Stair Foot' },
  // Zone 4 pavilion 1F perimeter veranda (360° loop around core, inner-East lane clears outer-East 2F stair)
  { id: 'Z4_veranda_loop', zoneId: 'zone_4_upper_bastion', pos: [0.0, 6.3, -9.3], label: 'Pavilion 1F Veranda South Entry' },
  { id: 'Z4_veranda_sw', zoneId: 'zone_4_upper_bastion', pos: [-8.85, 6.3, -9.3], label: 'Pavilion 1F Veranda SW' },
  { id: 'Z4_veranda_nw', zoneId: 'zone_4_upper_bastion', pos: [-8.85, 6.3, -21.7], label: 'Pavilion 1F Veranda NW' },
  { id: 'Z4_veranda_ne', zoneId: 'zone_4_upper_bastion', pos: [7.3, 6.3, -21.7], label: 'Pavilion 1F Veranda NE' },
  { id: 'Z4_veranda_se', zoneId: 'zone_4_upper_bastion', pos: [7.3, 6.3, -9.3], label: 'Pavilion 1F Veranda SE' },
  // Zone 4 outer-East veranda timber stair -> 2F exterior balcony loop
  { id: 'Z4_east_stair_landing', zoneId: 'zone_4_upper_bastion', pos: [9.0, 6.3, -9.6], label: 'East Stair Approach Landing' },
  { id: 'Z4_east_stair_foot', zoneId: 'zone_4_upper_bastion', pos: [9.0, 6.3, -11.6], label: 'East Timber Stair Foot' },
  { id: 'Z4_balcony_2f', zoneId: 'zone_4_upper_bastion', pos: [9.0, 9.8, -18.8], label: 'Pavilion 2F Balcony Stair Top' },
  { id: 'Z4_balcony_2f_ne', zoneId: 'zone_4_upper_bastion', pos: [8.4, 9.8, -20.6], label: 'Pavilion 2F Balcony NE' },
  { id: 'Z4_balcony_2f_nw', zoneId: 'zone_4_upper_bastion', pos: [-8.4, 9.8, -20.6], label: 'Pavilion 2F Balcony NW' },
  { id: 'Z4_balcony_2f_sw', zoneId: 'zone_4_upper_bastion', pos: [-8.4, 9.8, -10.4], label: 'Pavilion 2F Balcony SW' },
  { id: 'Z4_balcony_2f_south', zoneId: 'zone_4_upper_bastion', pos: [0.0, 9.8, -10.4], label: 'Pavilion 2F Balcony South Overlook' },
  { id: 'Z4_balcony_2f_se', zoneId: 'zone_4_upper_bastion', pos: [8.4, 9.8, -10.4], label: 'Pavilion 2F Balcony SE' },
  // Zone 4 -> Zone 5 West Rampart (clears Drum Tower X[-14.2,-8.8], Z[-6.2,-0.8] and Pavilion Z[-22.6,-8.4])
  { id: 'Z4_west_turn', zoneId: 'zone_4_upper_bastion', pos: [-5.5, 5.4, -6.9], label: 'Upper Bastion West Turn' },
  { id: 'Z4_west_approach', zoneId: 'zone_4_upper_bastion', pos: [-16.5, 5.4, -7.4], label: 'West Gate Courtyard Approach' },
  { id: 'Z4_west_gate_inside', zoneId: 'zone_4_upper_bastion', pos: [-17.5, 5.4, -13.5], label: 'Inside West Hanging Gate' },
  { id: 'Z5_west_gate', zoneId: 'zone_5_citywall_ramparts', pos: [-21.5, 5.4, -13.5], label: 'West Hanging-Flower Gate Threshold' },
  { id: 'Z5_west_rampart_entry', zoneId: 'zone_5_citywall_ramparts', pos: [-26.0, 5.4, -14.0], label: 'West Rampart Entry' },
  { id: 'Z5_west_rampart', zoneId: 'zone_5_citywall_ramparts', pos: [-45.0, 5.4, -14.0], label: 'West City-Wall Rampart' },
  { id: 'Z5_west_rampart_end', zoneId: 'zone_5_citywall_ramparts', pos: [-66.0, 5.4, -14.0], label: 'West Rampart Overlook' },
  // Zone 4 -> Zone 5 East Rampart (mirror)
  { id: 'Z4_east_turn', zoneId: 'zone_4_upper_bastion', pos: [5.5, 5.4, -6.9], label: 'Upper Bastion East Turn' },
  { id: 'Z4_east_approach', zoneId: 'zone_4_upper_bastion', pos: [16.5, 5.4, -7.4], label: 'East Gate Courtyard Approach' },
  { id: 'Z4_east_gate_inside', zoneId: 'zone_4_upper_bastion', pos: [17.5, 5.4, -13.5], label: 'Inside East Hanging Gate' },
  { id: 'Z5_east_gate', zoneId: 'zone_5_citywall_ramparts', pos: [21.5, 5.4, -13.5], label: 'East Hanging-Flower Gate Threshold' },
  { id: 'Z5_east_rampart_entry', zoneId: 'zone_5_citywall_ramparts', pos: [26.0, 5.4, -14.0], label: 'East Rampart Entry' },
  { id: 'Z5_east_rampart', zoneId: 'zone_5_citywall_ramparts', pos: [45.0, 5.4, -14.0], label: 'East City-Wall Rampart' },
  { id: 'Z5_east_rampart_end', zoneId: 'zone_5_citywall_ramparts', pos: [66.0, 5.4, -14.0], label: 'East Rampart Overlook' },
];

export const YUHUANG_ROAM_EDGES: readonly RoamEdgeSpec[] = [
  // Zone 1 -> Zone 2
  { from: 'Z1_spawn', to: 'Z1_ramp_foot', bidirectional: true, surface: 'courtyard' },
  { from: 'Z1_ramp_foot', to: 'Z1_ramp_top', bidirectional: true, surface: 'ramp' },
  { from: 'Z1_ramp_top', to: 'Z2_tianwang_arch', bidirectional: true, surface: 'doorway' },
  { from: 'Z2_tianwang_arch', to: 'Z2_courtyard_south', bidirectional: true, surface: 'doorway' },
  { from: 'Z2_courtyard_south', to: 'Z2_courtyard', bidirectional: true, surface: 'courtyard' },
  { from: 'Z2_courtyard_south', to: 'Z2_courtyard_east', bidirectional: true, surface: 'courtyard' },
  { from: 'Z2_courtyard', to: 'Z2_courtyard_north', bidirectional: true, surface: 'courtyard' },
  { from: 'Z2_courtyard_east', to: 'Z2_courtyard_north', bidirectional: true, surface: 'courtyard' },
  // Zone 2 -> Zone 3 -> Zone 4
  { from: 'Z2_courtyard_north', to: 'Z3_stair_bottom', bidirectional: true, surface: 'courtyard' },
  { from: 'Z3_stair_bottom', to: 'Z3_stair_top', bidirectional: true, surface: 'stairs' },
  { from: 'Z3_stair_top', to: 'Z3_gate_tunnel', bidirectional: true, surface: 'tunnel' },
  { from: 'Z3_gate_tunnel', to: 'Z4_upper_plaza', bidirectional: true, surface: 'tunnel' },
  // Zone 4 -> Pavilion 1F perimeter veranda loop
  { from: 'Z4_upper_plaza', to: 'Z4_pavilion_stair_foot', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_pavilion_stair_foot', to: 'Z4_veranda_loop', bidirectional: true, surface: 'stairs' },
  { from: 'Z4_veranda_loop', to: 'Z4_veranda_sw', bidirectional: true, surface: 'veranda' },
  { from: 'Z4_veranda_sw', to: 'Z4_veranda_nw', bidirectional: true, surface: 'veranda' },
  { from: 'Z4_veranda_nw', to: 'Z4_veranda_ne', bidirectional: true, surface: 'veranda' },
  { from: 'Z4_veranda_ne', to: 'Z4_veranda_se', bidirectional: true, surface: 'veranda' },
  { from: 'Z4_veranda_se', to: 'Z4_veranda_loop', bidirectional: true, surface: 'veranda' },
  // Outer-East timber stair -> 2F exterior balcony (open loop avoiding East stairwell opening)
  { from: 'Z4_veranda_se', to: 'Z4_east_stair_landing', bidirectional: true, surface: 'veranda' },
  { from: 'Z4_east_stair_landing', to: 'Z4_east_stair_foot', bidirectional: true, surface: 'veranda' },
  { from: 'Z4_east_stair_foot', to: 'Z4_balcony_2f', bidirectional: true, surface: 'stairs' },
  { from: 'Z4_balcony_2f', to: 'Z4_balcony_2f_ne', bidirectional: true, surface: 'balcony' },
  { from: 'Z4_balcony_2f_ne', to: 'Z4_balcony_2f_nw', bidirectional: true, surface: 'balcony' },
  { from: 'Z4_balcony_2f_nw', to: 'Z4_balcony_2f_sw', bidirectional: true, surface: 'balcony' },
  { from: 'Z4_balcony_2f_sw', to: 'Z4_balcony_2f_south', bidirectional: true, surface: 'balcony' },
  { from: 'Z4_balcony_2f_south', to: 'Z4_balcony_2f_se', bidirectional: true, surface: 'balcony' },
  // Zone 4 -> Zone 5 West Rampart
  { from: 'Z4_upper_plaza', to: 'Z4_west_turn', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_west_turn', to: 'Z4_west_approach', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_west_approach', to: 'Z4_west_gate_inside', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_west_gate_inside', to: 'Z5_west_gate', bidirectional: true, surface: 'doorway' },
  { from: 'Z5_west_gate', to: 'Z5_west_rampart_entry', bidirectional: true, surface: 'rampart' },
  { from: 'Z5_west_rampart_entry', to: 'Z5_west_rampart', bidirectional: true, surface: 'rampart' },
  { from: 'Z5_west_rampart', to: 'Z5_west_rampart_end', bidirectional: true, surface: 'rampart' },
  // Zone 4 -> Zone 5 East Rampart
  { from: 'Z4_upper_plaza', to: 'Z4_east_turn', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_east_turn', to: 'Z4_east_approach', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_east_approach', to: 'Z4_east_gate_inside', bidirectional: true, surface: 'courtyard' },
  { from: 'Z4_east_gate_inside', to: 'Z5_east_gate', bidirectional: true, surface: 'doorway' },
  { from: 'Z5_east_gate', to: 'Z5_east_rampart_entry', bidirectional: true, surface: 'rampart' },
  { from: 'Z5_east_rampart_entry', to: 'Z5_east_rampart', bidirectional: true, surface: 'rampart' },
  { from: 'Z5_east_rampart', to: 'Z5_east_rampart_end', bidirectional: true, surface: 'rampart' },
];

export const YUHUANG_PARAPET_PROBES: readonly ParapetProbeSpec[] = [
  // 8 North battlement probes guarding 10.6m drop to outer moat (Y=+5.4m -> -5.2m)
  { id: 'north_rampart_w_outer', zoneId: 'zone_5_citywall_ramparts', origin: [-60.0, 5.4, -16.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'West outer rampart North battlement' },
  { id: 'north_rampart_w_mid', zoneId: 'zone_5_citywall_ramparts', origin: [-44.0, 5.4, -16.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'West mid rampart North battlement' },
  { id: 'north_rampart_w_inner', zoneId: 'zone_5_citywall_ramparts', origin: [-28.0, 5.4, -16.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'West inner rampart North battlement' },
  { id: 'north_bastion_nw', zoneId: 'zone_4_upper_bastion', origin: [-16.0, 5.4, -23.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'Upper bastion NW North battlement' },
  { id: 'north_bastion_ne', zoneId: 'zone_4_upper_bastion', origin: [16.0, 5.4, -23.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'Upper bastion NE North battlement' },
  { id: 'north_rampart_e_inner', zoneId: 'zone_5_citywall_ramparts', origin: [28.0, 5.4, -16.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'East inner rampart North battlement' },
  { id: 'north_rampart_e_mid', zoneId: 'zone_5_citywall_ramparts', origin: [44.0, 5.4, -16.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'East mid rampart North battlement' },
  { id: 'north_rampart_e_outer', zoneId: 'zone_5_citywall_ramparts', origin: [60.0, 5.4, -16.5], dir: [0.0, 0.0, -1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'East outer rampart North battlement' },
  // 4 South inner parapet probes (ramparts + upper bastion flanks clear of Bell/Drum towers)
  { id: 'south_rampart_w_mid', zoneId: 'zone_5_citywall_ramparts', origin: [-44.0, 5.4, -11.5], dir: [0.0, 0.0, 1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'West rampart South parapet' },
  { id: 'south_rampart_e_mid', zoneId: 'zone_5_citywall_ramparts', origin: [44.0, 5.4, -11.5], dir: [0.0, 0.0, 1.0], marchDistM: 4.5, minParapetHeightM: 0.75, label: 'East rampart South parapet' },
  { id: 'south_bastion_flank_w', zoneId: 'zone_4_upper_bastion', origin: [-17.5, 5.4, -1.5], dir: [0.0, 0.0, 1.0], marchDistM: 4.0, minParapetHeightM: 0.75, label: 'Upper bastion South parapet (west flank)' },
  { id: 'south_bastion_flank_e', zoneId: 'zone_4_upper_bastion', origin: [17.5, 5.4, -1.5], dir: [0.0, 0.0, 1.0], marchDistM: 4.0, minParapetHeightM: 0.75, label: 'Upper bastion South parapet (east flank)' },
  // 4 2F Pavilion balcony railing probes (Y=9.80m -> 3.5m drop to 1F veranda / 4.4m to bastion)
  { id: 'balcony_2f_south_railing', zoneId: 'zone_4_upper_bastion', origin: [0.0, 9.8, -10.8], dir: [0.0, 0.0, 1.0], marchDistM: 3.0, minParapetHeightM: 0.75, label: '2F Pavilion balcony South railing' },
  { id: 'balcony_2f_north_railing', zoneId: 'zone_4_upper_bastion', origin: [0.0, 9.8, -20.2], dir: [0.0, 0.0, -1.0], marchDistM: 3.0, minParapetHeightM: 0.75, label: '2F Pavilion balcony North railing' },
  { id: 'balcony_2f_west_railing', zoneId: 'zone_4_upper_bastion', origin: [-8.0, 9.8, -15.5], dir: [-1.0, 0.0, 0.0], marchDistM: 3.0, minParapetHeightM: 0.75, label: '2F Pavilion balcony West railing' },
  { id: 'balcony_2f_east_railing', zoneId: 'zone_4_upper_bastion', origin: [8.0, 9.8, -20.2], dir: [1.0, 0.0, 0.0], marchDistM: 3.0, minParapetHeightM: 0.75, label: '2F Pavilion balcony East railing' },
];

export const YUHUANG_CAMERA_PRESETS: readonly CameraPresetSpec[] = [
  { id: 'hero_lower_courtyard', hotkey: 1, label: 'Lower Courtyard Hero', pos: [-2.2, 4.15, 26.2], target: [0.0, 11.5, -15.5], fov: 48, zoneId: 'zone_2_lower_courtyard' },
  { id: 'south_approach_gate', hotkey: 2, label: 'South Forecourt & Tianwang Hall', pos: [0.0, 1.75, 48.0], target: [0.0, 6.2, 16.0], fov: 50, zoneId: 'zone_1_forecourt' },
  { id: 'stair_mountain_gate', hotkey: 3, label: '18-Step Stair & Mountain Gate', pos: [1.1, 3.85, 13.8], target: [0.0, 7.2, 1.0], fov: 48, zoneId: 'zone_3_stair_gate' },
  { id: 'upper_bell_drum_bastion', hotkey: 4, label: 'Upper Bastion & Bell/Drum Towers', pos: [-6.5, 7.1, -1.2], target: [1.5, 11.0, -15.5], fov: 50, zoneId: 'zone_4_upper_bastion' },
  { id: 'pavilion_2f_balcony', hotkey: 5, label: '2F Balcony Horizon Overlook', pos: [-8.2, 11.45, -20.4], target: [-42.0, 6.0, -32.0], fov: 52, zoneId: 'zone_4_upper_bastion' },
  { id: 'west_rampart_vista', hotkey: 6, label: 'West Rampart & Hanging Gate', pos: [-48.0, 7.15, -14.0], target: [0.0, 13.0, -15.5], fov: 46, zoneId: 'zone_5_citywall_ramparts' },
  { id: 'north_moat_facade', hotkey: 7, label: 'North Moat Bridge & Cliff Wall', pos: [14.0, -2.5, -50.0], target: [0.0, 9.5, -15.5], fov: 46, zoneId: 'zone_5_citywall_ramparts' },
  { id: 'aerial_overview', hotkey: 8, label: 'Aerial Compound Overview', pos: [72.0, 46.0, -58.0], target: [0.0, 4.5, -4.0], fov: 46, zoneId: 'zone_4_upper_bastion' },
];

export const YUHUANG_ROAM_CONTRACT: SceneRoamContract = {
  sceneId: '019-yuhuang-snow-bastion',
  capsule: YUHUANG_CAPSULE_SPEC,
  spawn: YUHUANG_PLAYER_SPAWN,
  outerMoat: YUHUANG_OUTER_MOAT_BOUNDS,
  zones: YUHUANG_ZONES,
  sockets: YUHUANG_SOCKETS,
  waypoints: YUHUANG_ROAM_WAYPOINTS,
  edges: YUHUANG_ROAM_EDGES,
  parapetProbes: YUHUANG_PARAPET_PROBES,
  cameraPresets: YUHUANG_CAMERA_PRESETS,
};

export const ROAM_CONTRACT: SceneRoamContract = YUHUANG_ROAM_CONTRACT;
