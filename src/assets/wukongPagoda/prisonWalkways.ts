import * as THREE from 'three';
import { ensureContactOcclusion } from '@/runtime';
import { buildSculptedTube, mergeClean, normalizeGeo, tagMesh } from './util';
import { chasmFloorHeight } from './chasmCliffs';

export interface LanternAnchor {
  pos: THREE.Vector3;
  isHero: boolean;
}

export interface PrisonWalkwaysResult {
  group: THREE.Group;
  lanternAnchors: LanternAnchor[];
  brazierAnchors: THREE.Vector3[];
}

/**
 * Create the cantilevered dark timber prison walkways, upper-left hero sky scaffold,
 * twisted iron prison cell grates, heavy catenary hanging chains, woven Pagoda Realm
 * prison lanterns, and bronze braziers (grounded directly into chasm cliffs & floor!).
 */
export function createPrisonWalkways(
  ledgeAnchors: ReadonlyArray<{ pos: THREE.Vector3; inwardAngle: number; length: number }>,
  pagodaChainAnchors: THREE.Vector3[],
): PrisonWalkwaysResult {
  const group = new THREE.Group();
  group.name = 'prisonWalkways';
  group.userData.briefId = 'prisonWalkways';
  group.userData.contact = 'rooted';

  const timberParts: THREE.BufferGeometry[] = [];
  const ironParts: THREE.BufferGeometry[] = [];
  const lanternCoreParts: THREE.BufferGeometry[] = [];
  const brazierEmberParts: THREE.BufferGeometry[] = [];
  const lanternAnchors: LanternAnchor[] = [];
  const brazierAnchors: THREE.Vector3[] = [];

  const addBox = (
    target: THREE.BufferGeometry[],
    w: number,
    h: number,
    d: number,
    pos: THREE.Vector3,
    rot?: THREE.Euler,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rot) g.rotateX(rot.x), g.rotateY(rot.y), g.rotateZ(rot.z);
    g.translate(pos.x, pos.y, pos.z);
    target.push(normalizeGeo(g));
  };

  /** Add a hanging woven Pagoda Realm prison lantern with forged iron cage & glowing core. */
  const addHangingLantern = (anchorPos: THREE.Vector3, hangDrop: number, isHero: boolean) => {
    const cx = anchorPos.x;
    const cy = anchorPos.y - hangDrop;
    const cz = anchorPos.z;

    // Suspension rod/chain
    const rod = new THREE.CylinderGeometry(0.03, 0.03, hangDrop, 6);
    rod.translate(cx, anchorPos.y - hangDrop * 0.5, cz);
    ironParts.push(normalizeGeo(rod));

    // Top & bottom iron lantern caps
    const topCap = new THREE.ConeGeometry(0.32, 0.22, 8);
    topCap.translate(cx, cy + 0.36, cz);
    ironParts.push(normalizeGeo(topCap));

    const botCap = new THREE.CylinderGeometry(0.24, 0.16, 0.14, 8);
    botCap.translate(cx, cy - 0.34, cz);
    ironParts.push(normalizeGeo(botCap));

    // 4 curved iron cage ribs
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      const rib = new THREE.BoxGeometry(0.035, 0.62, 0.035);
      rib.translate(cx + Math.cos(a) * 0.27, cy, cz + Math.sin(a) * 0.27);
      ironParts.push(normalizeGeo(rib));
    }

    // Glowing woven oval lantern core (warm amber in Skylight mood, blazing crimson in Curse mood!)
    const core = new THREE.SphereGeometry(0.24, 10, 8);
    core.scale(1.0, 1.32, 1.0);
    core.translate(cx, cy, cz);
    lanternCoreParts.push(normalizeGeo(core));

    lanternAnchors.push({ pos: new THREE.Vector3(cx, cy, cz), isHero });
  };

  // -------------------------------------------------------------------------
  // 1. Multi-Tier Cantilevered Timber Prison Galleries + Iron Cell Grates
  // -------------------------------------------------------------------------
  for (let li = 0; li < ledgeAnchors.length; li++) {
    const ledge = ledgeAnchors[li];
    const dirForward = new THREE.Vector3(Math.cos(ledge.inwardAngle), 0, Math.sin(ledge.inwardAngle));
    const dirAlong = new THREE.Vector3(-dirForward.z, 0, dirForward.x);
    const rotY = -ledge.inwardAngle;

    const halfL = ledge.length * 0.5;
    const deckW = 2.6;

    // Main horizontal deck beams & individual weathered timber walkway planks
    const plankCount = Math.max(8, Math.floor(ledge.length * 2.1));
    for (let p = 0; p < plankCount; p++) {
      const s = -halfL + ((p + 0.5) / plankCount) * ledge.length;
      const pPos = ledge.pos.clone().addScaledVector(dirAlong, s);
      const jitter = ((p * 17 + li * 7) % 5 - 2) * 0.03;
      addBox(
        timberParts,
        deckW + jitter,
        0.14,
        0.38,
        pPos.clone().add(new THREE.Vector3(0, jitter * 0.3, 0)),
        new THREE.Euler(0, rotY, 0),
      );
    }

    // Two longitudinal runner stringers underneath deck
    for (const offset of [-0.85, 0.85]) {
      const sPos = ledge.pos.clone().addScaledVector(dirForward, offset).add(new THREE.Vector3(0, -0.22, 0));
      addBox(timberParts, 0.24, 0.28, ledge.length + 0.4, sPos, new THREE.Euler(0, rotY, 0));
    }

    // Heavy cantilevered corbel brackets rooted deeply (-2.2 m) into the canyon rock wall!
    const strutCount = 4;
    for (let b = 0; b < strutCount; b++) {
      const s = -halfL * 0.82 + (b / (strutCount - 1)) * ledge.length * 0.82;
      const rootPt = ledge.pos.clone().addScaledVector(dirAlong, s).addScaledVector(dirForward, -2.4).add(new THREE.Vector3(0, -2.5, 0));
      const tipPt = ledge.pos.clone().addScaledVector(dirAlong, s).addScaledVector(dirForward, 1.15).add(new THREE.Vector3(0, -0.2, 0));
      timberParts.push(
        buildSculptedTube([rootPt, tipPt], {
          tubularSegments: 6,
          radialSegments: 6,
          radiusFn: () => 0.18,
          bevelFactor: 0.35,
          aspect: [1, 1],
        }),
      );

      // Horizontal anchor joist pinning walkway into rock cliff
      const joistPt = ledge.pos.clone().addScaledVector(dirAlong, s).addScaledVector(dirForward, -0.6).add(new THREE.Vector3(0, -0.25, 0));
      addBox(timberParts, 3.8, 0.26, 0.26, joistPt, new THREE.Euler(0, rotY, 0));

      // Vertical guardrail posts + overhanging lantern gibbet arm on every other post
      const postPos = ledge.pos.clone().addScaledVector(dirAlong, s).addScaledVector(dirForward, 1.12).add(new THREE.Vector3(0, 1.35, 0));
      addBox(timberParts, 0.18, 2.9, 0.18, postPos, new THREE.Euler(0, rotY, 0));

      if (b === 1 || b === 2) {
        const gibbetTip = postPos.clone().add(new THREE.Vector3(0, 1.25, 0)).addScaledVector(dirForward, 1.25);
        timberParts.push(
          buildSculptedTube(
            [postPos.clone().add(new THREE.Vector3(0, 1.1, 0)), gibbetTip],
            { tubularSegments: 5, radialSegments: 6, radiusFn: () => 0.08, bevelFactor: 0.3, aspect: [1, 1] },
          ),
        );
        addHangingLantern(gibbetTip, 0.72, li <= 1);
      }
    }

    // Timber handrail + knee rail along abyss edge
    for (const ry of [0.65, 1.22]) {
      const rPos = ledge.pos.clone().addScaledVector(dirForward, 1.12).add(new THREE.Vector3(0, ry, 0));
      addBox(timberParts, 0.12, 0.12, ledge.length, rPos, new THREE.Euler(0, rotY, 0));
    }

    // Twisted forged-iron prison cell bars recessed against the cliff wall (inspired by upper_pagoda.jpg!)
    const cellCenter = ledge.pos.clone().addScaledVector(dirForward, -1.25).add(new THREE.Vector3(0, 1.65, 0));
    for (let k = -4; k <= 4; k++) {
      const barBase = cellCenter.clone().addScaledVector(dirAlong, k * 0.42);
      const twist = Math.sin(k * 1.4 + li) * 0.08;
      ironParts.push(
        buildSculptedTube(
          [
            barBase.clone().add(new THREE.Vector3(0, -1.6, 0)),
            barBase.clone().addScaledVector(dirForward, twist),
            barBase.clone().add(new THREE.Vector3(0, 1.65, 0)),
          ],
          { tubularSegments: 8, radialSegments: 6, radiusFn: () => 0.065, bevelFactor: 0.15, aspect: [1, 1] },
        ),
      );
    }
    // Iron cell lintel & threshold crossbars
    for (const cy of [-1.52, 1.55]) {
      addBox(ironParts, 0.18, 0.18, 3.9, cellCenter.clone().add(new THREE.Vector3(0, cy, 0)), new THREE.Euler(0, rotY, 0));
    }
  }

  // -------------------------------------------------------------------------
  // 2. SIGNATURE UPPER-LEFT CROSSED TIMBER SKY SCAFFOLD (Matches `scene_pagoda_realm.jpg` top-left!)
  // -------------------------------------------------------------------------
  {
    // Two dramatic cantilevered weathered timber bridge beams projecting right across the bright upper-left sky opening!
    const beamA1 = new THREE.Vector3(-15.5, 29.8, 3.8);
    const beamA2 = new THREE.Vector3(-5.8, 33.4, 5.4);
    const beamB1 = new THREE.Vector3(-15.2, 28.4, 2.2);
    const beamB2 = new THREE.Vector3(-5.6, 32.0, 4.2);

    timberParts.push(
      buildSculptedTube([beamA1, beamA2], { tubularSegments: 8, radialSegments: 6, radiusFn: () => 0.28, bevelFactor: 0.35, aspect: [1, 1] }),
      buildSculptedTube([beamB1, beamB2], { tubularSegments: 8, radialSegments: 6, radiusFn: () => 0.26, bevelFactor: 0.35, aspect: [1, 1] }),
    );

    // Cross-bracing struts & lashed sleeper rungs silhouetting crisply against the blinding winter sky!
    for (let i = 0; i < 6; i++) {
      const t = 0.22 + (i / 5) * 0.72;
      const pA = new THREE.Vector3().lerpVectors(beamA1, beamA2, t);
      const pB = new THREE.Vector3().lerpVectors(beamB1, beamB2, t);
      const extA = pA.clone().addScaledVector(pA.clone().sub(pB).normalize(), 0.65);
      const extB = pB.clone().addScaledVector(pB.clone().sub(pA).normalize(), 0.65);
      timberParts.push(
        buildSculptedTube([extA, extB], { tubularSegments: 5, radialSegments: 6, radiusFn: () => 0.14, bevelFactor: 0.3, aspect: [1, 1] }),
      );
    }

    // Diagonal brace strut underneath the high sky scaffold
    timberParts.push(
      buildSculptedTube(
        [new THREE.Vector3(-14.6, 24.5, 3.2), new THREE.Vector3(-8.8, 31.6, 4.6)],
        { tubularSegments: 6, radialSegments: 6, radiusFn: () => 0.22, bevelFactor: 0.3, aspect: [1, 1] },
      ),
    );
  }

  // -------------------------------------------------------------------------
  // 3. Heavy Catenary Hanging Iron Chains Spanning Chasm Cliffs to Pagoda
  // -------------------------------------------------------------------------
  {
    const chainSpanDefs: [THREE.Vector3, THREE.Vector3, number][] = [
      [new THREE.Vector3(-14.8, 25.2, 4.2), pagodaChainAnchors[0], 2.2],
      [new THREE.Vector3(-14.2, 29.5, -2.5), pagodaChainAnchors[1], 2.8],
      [new THREE.Vector3(13.8, 24.5, 5.2), pagodaChainAnchors[2], 2.4],
      [new THREE.Vector3(14.5, 29.8, -4.0), pagodaChainAnchors[3], 2.6],
      [new THREE.Vector3(-7.5, 30.2, -14.2), pagodaChainAnchors[4], 2.9],
      [new THREE.Vector3(7.2, 23.8, -14.8), pagodaChainAnchors[5], 2.3],
    ];

    // Instanced heavy forged iron chain links along every catenary curve!
    const linkGeo = normalizeGeo(new THREE.TorusGeometry(0.18, 0.055, 6, 10));
    linkGeo.scale(1.45, 0.82, 1.0);
    ensureContactOcclusion(linkGeo);

    const linkMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);

    for (const [start, end, sag] of chainSpanDefs) {
      const dist = start.distanceTo(end);
      const count = Math.max(18, Math.floor(dist * 2.4));
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const p = new THREE.Vector3().lerpVectors(start, end, t);
        p.y -= Math.sin(t * Math.PI) * sag;

        const tNext = Math.min(1, t + 0.02);
        const pNext = new THREE.Vector3().lerpVectors(start, end, tNext);
        pNext.y -= Math.sin(tNext * Math.PI) * sag;
        const tangent = pNext.sub(p).normalize();

        dummy.position.copy(p);
        dummy.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), tangent);
        // Alternate 90° link twist for authentic interlocking forged chain links!
        if (i % 2 === 1) dummy.rotateOnAxis(new THREE.Vector3(1, 0, 0), Math.PI * 0.5);
        dummy.scale.setScalar(1.0);
        dummy.updateMatrix();
        linkMatrices.push(dummy.matrix.clone());
      }
      void up;
    }

    const linkMat = new THREE.MeshStandardMaterial({ color: 0x2b2827, roughness: 0.65, metalness: 0.8 });
    const chainsMesh = new THREE.InstancedMesh(linkGeo, linkMat, linkMatrices.length);
    chainsMesh.name = 'chasm_hanging_chains';
    chainsMesh.castShadow = true;
    chainsMesh.receiveShadow = true;
    chainsMesh.userData.role = 'prisonIron';
    for (let i = 0; i < linkMatrices.length; i++) chainsMesh.setMatrixAt(i, linkMatrices[i]);
    chainsMesh.instanceMatrix.needsUpdate = true;
    group.add(chainsMesh);
  }

  // -------------------------------------------------------------------------
  // 4. Lower Chasm Floor Bronze Fire Braziers (Grounded Flush on Floor Apron!)
  // -------------------------------------------------------------------------
  {
    const brazierCoords: [number, number][] = [
      [-8.8, 7.6],
      [7.8, 8.2],
      [-9.4, -4.5],
      [8.6, -5.8],
    ];
    for (const [bx, bz] of brazierCoords) {
      const fy = chasmFloorHeight(bx, bz);
      // Heavy tripod bronze brazier bowl rooted cleanly on chasm floor
      const foot = new THREE.CylinderGeometry(0.45, 0.68, 0.72, 8);
      foot.translate(bx, fy + 0.34, bz);
      ironParts.push(normalizeGeo(foot));

      const bowl = new THREE.CylinderGeometry(0.86, 0.42, 0.52, 12);
      bowl.translate(bx, fy + 0.92, bz);
      ironParts.push(normalizeGeo(bowl));

      const ember = new THREE.SphereGeometry(0.56, 10, 6);
      ember.scale(1.0, 0.42, 1.0);
      ember.translate(bx, fy + 1.12, bz);
      brazierEmberParts.push(normalizeGeo(ember));

      brazierAnchors.push(new THREE.Vector3(bx, fy + 1.35, bz));
    }
  }

  group.add(tagMesh(mergeClean(timberParts), 'prisonTimber', 'prison_timber_walkways'));
  group.add(tagMesh(mergeClean(ironParts), 'prisonIron', 'prison_iron_bars_and_braziers'));
  group.add(
    tagMesh(mergeClean(lanternCoreParts), 'lanternEmissive', 'prison_lantern_cores', {
      castShadow: false,
      receiveShadow: false,
      emissiveCore: true,
    }),
  );
  group.add(
    tagMesh(mergeClean(brazierEmberParts), 'curseRuneEmissive', 'brazier_ember_beds', {
      castShadow: false,
      receiveShadow: false,
      emissiveCore: true,
    }),
  );

  return { group, lanternAnchors, brazierAnchors };
}
