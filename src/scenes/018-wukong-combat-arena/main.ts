/**
 * 018 · Black Myth: Wukong Combat Arena — showcase entry.
 *
 * Presentation loop: inputs become per-tick command records → `SimulationKernel.advance()` runs fixed 120 Hz ticks
 * (① → ② → ③ → ④) → α-interpolated snapshot drives the scene graph, VFX and the live STL margin strip.
 */
import * as THREE from 'three';
import { nextQualityPreset, QUALITY_PRESET_LABELS, type QualityPreset } from '@/runtime';
import { KernelAction, KernelEventType, SimulationKernel, createTickInput, type KernelTickInput } from '@/runtime/SimulationKernel';
import { CAMERA_PRESET_ORDER, CAMERA_PRESETS, type CameraPresetId } from './brief';
import { runeGlowForState } from './bossGuardian';
import { COMBAT_CONTRACT, SCENARIO_TICKS, bindScriptPolicy, createCombatKernel, scriptPolicy } from './combatSim';
import { createCombatScene } from './scene';

type Mode = 'auto' | 'manual' | 'replay';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface CombatShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  post: boolean;
  preset: CameraPresetId;
  presets: CameraPresetId[];
  mode: Mode;
  simTick: number;
  simHz: number;
  fsm: { wukong: string; boss: string };
  stl: Record<string, number>;
  sessionMinRho: Record<string, number>;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
  setMode(m: Mode): void;
  resetDuel(): void;
  rigFidelity(): { gripMm: number; ankleMm: number; soleMinYmm: number };
  stateHash(): string;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden', 'hud-url-hidden');
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '') ? q.get('quality') : 'native') as QualityPreset;
  let mode: Mode = q.get('replay') === '1' ? 'replay' : q.get('mode') === 'manual' ? 'manual' : 'auto';
  const seekT = q.get('t') !== null ? Math.max(0, Math.min(9.99, Number(q.get('t')) || 0)) : -1;
  const frozen = q.get('freeze') === '1';
  const qPreset = q.get('preset') as CameraPresetId | null;
  let preset: CameraPresetId = qPreset && qPreset in CAMERA_PRESETS ? qPreset : 'gameplay';
  if (q.get('verify') === '0') $('verify').classList.add('hidden');

  const sceneH = await createCombatScene(COMBAT_CONTRACT, { forceWebGL: q.get('backend') === 'webgl', quality: initQuality });
  const { renderer, post } = sceneH;
  const kernel: SimulationKernel = createCombatKernel(mode === 'replay' ? 'replay' : 'auto');
  if (mode === 'manual') kernel.setDirector(0, false);
  bindScriptPolicy(kernel);
  const frame = new Float64Array(kernel.layout.size);
  const scratch = createTickInput();
  const L = COMBAT_CONTRACT.limits;
  const CAM = COMBAT_CONTRACT.camera;

  // ------------------------------------------------------------------ input → command records
  const keys = new Set<string>();
  let pendingAction = 0;
  let camYaw = 0;
  let camPitch = 0;
  let toggleLock = 0;
  let orbitObserver = 0;

  const switchToManual = () => {
    if (mode === 'manual') return;
    mode = 'manual';
    kernel.setDirector(0, false);
    kernel.setDirector(1, true);
    syncModeUi();
  };

  const sessionMin: Record<string, number> = { pen: Infinity, skate: Infinity, grip: Infinity, clear: Infinity, los: Infinity, jerk: Infinity };
  const trackRho = () => {
    const s = kernel.signals;
    sessionMin.pen = Math.min(sessionMin.pen, L.maxPenetrationM - s.maxPenetrationM);
    sessionMin.skate = Math.min(sessionMin.skate, L.maxFootSkateSpeedMS - s.worstFootSkateMS);
    if (s.gripActive) sessionMin.grip = Math.min(sessionMin.grip, L.maxGripErrorM - s.gripErrM);
    sessionMin.clear = Math.min(sessionMin.clear, s.camClearanceM - CAM.minClearanceM);
    sessionMin.los = Math.min(sessionMin.los, CAM.maxOcclusionRecoveryS - s.occlusionS);
    sessionMin.jerk = Math.min(sessionMin.jerk, CAM.maxAngularJerkRadS3 - s.camJerk);
  };

  const provide = (_tick: number, out: KernelTickInput) => {
    trackRho();
    if (mode === 'replay') {
      scriptPolicy(kernel, kernel.tick, out);
    } else if (mode === 'manual') {
      let fx = 0, fz = 0;
      if (keys.has('w')) fz += 1;
      if (keys.has('s')) fz -= 1;
      if (keys.has('a')) fx -= 1;
      if (keys.has('d')) fx += 1;
      const yaw = kernel.cameraYaw;
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      // forward = (sin, cos); right = (-cos, sin)
      let mx = sy * fz - cy * fx;
      let mz = cy * fz + sy * fx;
      const ml = Math.hypot(mx, mz);
      if (ml > 1) {
        mx /= ml;
        mz /= ml;
      }
      out.cmd[0].moveX = mx;
      out.cmd[0].moveZ = mz;
      out.cmd[0].action = pendingAction;
      pendingAction = 0;
    }
    out.camYawDelta = camYaw;
    out.camPitchDelta = camPitch;
    out.toggleLockOn = toggleLock;
    camYaw = 0;
    camPitch = 0;
    toggleLock = 0;
  };

  const actionKey = (k: string): number => {
    if (k === 'j') return KernelAction.LIGHT;
    if (k === 'k') return KernelAction.HEAVY;
    if (k === ' ') return KernelAction.DODGE;
    if (k === 'l' || k === 'shift') return KernelAction.PARRY;
    return 0;
  };

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (k === ' ') e.preventDefault();
    if (k === 'h') {
      document.body.classList.toggle('hud-hidden');
      return;
    }
    if (k === 'v') {
      $('verify').classList.toggle('hidden');
      $('verifyBtn').classList.toggle('active', !$('verify').classList.contains('hidden'));
      return;
    }
    if (k === 'r') {
      resetDuel();
      return;
    }
    if (k === 'q') {
      switchToManual();
      toggleLock = 1;
      return;
    }
    if ('wasd'.includes(k) && k.length === 1) {
      switchToManual();
      keys.add(k);
      return;
    }
    const a = actionKey(k);
    if (a) {
      switchToManual();
      if (!e.repeat) pendingAction = a;
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());

  const canvas = renderer.domElement;
  let dragging = false;
  let dragDist = 0;
  let lastX = 0, lastY = 0;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    dragDist = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    dragDist += Math.abs(dx) + Math.abs(dy);
    camYaw -= dx * 0.0055;
    camPitch -= dy * 0.003;
    orbitObserver -= dx * 0.0055;
    if (preset !== 'gameplay') sceneH.setPreset(preset, frame, kernel, orbitObserver);
  });
  canvas.addEventListener('pointerup', (e) => {
    dragging = false;
    if (dragDist < 6) {
      if (e.button === 0) {
        switchToManual();
        pendingAction = KernelAction.LIGHT;
      } else if (e.button === 2) {
        switchToManual();
        pendingAction = KernelAction.HEAVY;
      }
    }
  });

  // ------------------------------------------------------------------ HUD wiring
  const presetBar = $('presetBar');
  const presetBtns = new Map<CameraPresetId, HTMLButtonElement>();
  for (const id of CAMERA_PRESET_ORDER) {
    const b = document.createElement('button');
    b.dataset.preset = id;
    b.title = CAMERA_PRESETS[id].label;
    b.textContent = id === 'gameplay' ? 'Combat Cam' : id === 'arena-wide' ? 'Crane' : id === 'low-hero' ? 'Low Hero' : 'Grip Macro';
    b.addEventListener('click', () => jumpPreset(id));
    presetBar.appendChild(b);
    presetBtns.set(id, b);
  }
  let activeQuality = initQuality;

  const syncModeUi = () => {
    $('mode').textContent = mode === 'auto' ? 'Auto-Fight' : mode === 'replay' ? 'Replay 10 s' : 'Manual';
    $('mode').classList.toggle('active', mode !== 'manual');
    $('badgeMode').textContent = mode === 'auto' ? 'AUTO-FIGHT' : mode === 'replay' ? 'SCRIPTED REPLAY' : 'MANUAL';
    api.mode = mode;
  };
  const setMode = (m: Mode) => {
    if (m === 'manual') {
      switchToManual();
      return;
    }
    if (m === 'auto') {
      mode = 'auto';
      kernel.setDirector(0, true);
      kernel.setDirector(1, true);
    }
    syncModeUi();
  };
  const resetDuel = () => {
    kernel.reset();
    for (const k of Object.keys(sessionMin)) sessionMin[k] = Infinity;
    sceneH.trails[0].clear();
    sceneH.trails[1].clear();
    lastEvent = kernel.eventCount;
    koTimer = 0;
  };
  const jumpPreset = (id: string) => {
    if (!(id in CAMERA_PRESETS)) return;
    preset = id as CameraPresetId;
    orbitObserver = 0;
    for (const [k, b] of presetBtns) b.classList.toggle('active', k === preset);
    sceneH.setPreset(preset, frame, kernel, orbitObserver);
    api.preset = preset;
  };
  const setPost = (on: boolean) => {
    post.setEnabled(on);
    $('post').classList.toggle('active', on);
    $('post').textContent = `AgX Post: ${on ? 'On' : 'Off'}`;
    api.post = on;
  };
  const setQuality = (qq: QualityPreset) => {
    activeQuality = qq;
    sceneH.setQuality(qq);
    api.quality = qq;
    api.dpr = renderer.getPixelRatio();
    api.canvasWidth = renderer.domElement.width;
    api.canvasHeight = renderer.domElement.height;
    $('quality').textContent = QUALITY_PRESET_LABELS[qq].replace('Native Retina ', 'Native ');
    $('badgeDpr').textContent = `${renderer.getPixelRatio().toFixed(1)}× DPR`;
  };
  $('mode').addEventListener('click', () => setMode(mode === 'manual' ? 'auto' : 'manual'));
  $('lock').addEventListener('click', () => {
    toggleLock = 1;
  });
  $('reset').addEventListener('click', () => resetDuel());
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(activeQuality)));
  $('post').addEventListener('click', () => setPost(!post.enabled));
  $('hide').addEventListener('click', () => document.body.classList.toggle('hud-hidden'));
  $('verifyBtn').addEventListener('click', () => {
    $('verify').classList.toggle('hidden');
    $('verifyBtn').classList.toggle('active', !$('verify').classList.contains('hidden'));
  });
  window.addEventListener('resize', () => {
    sceneH.resize();
    setQuality(activeQuality);
  });

  const api: CombatShowcaseApi = {
    ready: false,
    backend: sceneH.backend,
    quality: activeQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: sceneH.triangles,
    post: true,
    preset,
    presets: [...CAMERA_PRESET_ORDER],
    mode,
    simTick: 0,
    simHz: Math.round(1 / kernel.dt),
    fsm: { wukong: '', boss: '' },
    stl: {},
    sessionMinRho: sessionMin,
    setPost,
    setQuality,
    jumpPreset,
    setMode,
    resetDuel,
    rigFidelity: () => sceneH.rigFidelity(kernel),
    stateHash: () => kernel.stateHash().toString(16).padStart(8, '0'),
  };
  (window as unknown as { __SHOWCASE__: CombatShowcaseApi }).__SHOWCASE__ = api;

  // ------------------------------------------------------------------ VFX event consumption
  let lastEvent = 0;
  let bannerTimer = 0;
  const banner = (text: string) => {
    $('banner').textContent = text;
    $('banner').classList.add('show');
    bannerTimer = 1.0;
  };
  const consumeEvents = () => {
    const S = SimulationKernel.EVENT_STRIDE;
    const cap = SimulationKernel.EVENT_CAP;
    if (kernel.eventCount - lastEvent > cap) lastEvent = kernel.eventCount - cap;
    for (; lastEvent < kernel.eventCount; lastEvent++) {
      const o = (lastEvent % cap) * S;
      const r = kernel.eventRing;
      const type = r[o + 1], x = r[o + 3], y = r[o + 4], z = r[o + 5], mag = r[o + 6];
      switch (type) {
        case KernelEventType.HIT:
          sceneH.sparks.burst(x, y, z, 26, 4.5);
          break;
        case KernelEventType.HEAVY_HIT:
          sceneH.sparks.burst(x, Math.max(0.6, y), z, 40, 6.0);
          break;
        case KernelEventType.PARRY:
          sceneH.sparks.burst(x, y, z, 64, 7.5);
          banner('格挡 · PERFECT PARRY');
          break;
        case KernelEventType.SHOCKWAVE:
          sceneH.shockwaves.spawn(x, z, mag);
          sceneH.sparks.burst(x, 0.08, z, 34, 5.0);
          break;
        case KernelEventType.PERFECT_DODGE:
          sceneH.afterimage.trigger();
          banner('识破 · PERFECT DODGE');
          break;
        case KernelEventType.PROP_IMPACT:
          sceneH.sparks.burst(x, 1.1, z, 22, 3.5);
          break;
        case KernelEventType.STAGGER:
          banner('破防 · STAGGERED');
          break;
        default:
          break;
      }
    }
  };

  const _c = new THREE.Vector3();
  const _qq = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const trailRanges: [number, number][] = [
    [0.25, COMBAT_CONTRACT.fighters[0].weapon.strikeRangeY[1]],
    [COMBAT_CONTRACT.fighters[1].weapon.strikeRangeY[0], COMBAT_CONTRACT.fighters[1].weapon.strikeRangeY[1]],
  ];
  const pushTrails = (src: Float64Array) => {
    for (const f of [0, 1] as const) {
      if (!kernel.weaponHitActive(f)) continue;
      const l = kernel.layout.fighters[f];
      _c.set(src[l.weaponCenter], src[l.weaponCenter + 1], src[l.weaponCenter + 2]);
      _qq.set(src[l.weaponQuat], src[l.weaponQuat + 1], src[l.weaponQuat + 2], src[l.weaponQuat + 3]);
      const [ya, yb] = trailRanges[f];
      _p.set(0, ya, 0).applyQuaternion(_qq).add(_c);
      const ax = _p.x, ay = _p.y, az = _p.z;
      _p.set(0, yb, 0).applyQuaternion(_qq).add(_c);
      sceneH.trails[f].push(ax, ay, az, _p.x, _p.y, _p.z);
    }
  };
  const updateVfx = (dt: number, t: number) => {
    sceneH.trails[0].update(dt);
    sceneH.trails[1].update(dt);
    sceneH.sparks.update(dt);
    sceneH.shockwaves.update(dt);
    sceneH.afterimage.update(dt);
    sceneH.embers.update(t);
  };

  // ------------------------------------------------------------------ deterministic seek (replay renders)
  let simTime = 0;
  if (seekT >= 0) {
    if (mode !== 'replay') {
      mode = 'replay';
      kernel.setDirector(0, false);
      kernel.setDirector(1, false);
    }
    const target = Math.round(seekT / kernel.dt);
    const tail = Math.round(0.6 / kernel.dt);
    lastEvent = 0;
    for (let n = 0; n < target; n++) {
      provide(n, scratch);
      kernel.step(scratch);
      for (const c of scratch.cmd) {
        c.moveX = 0;
        c.moveZ = 0;
        c.action = 0;
      }
      if (n >= target - tail) {
        kernel.sampleInterpolated(1, frame);
        if (n >= target - tail) sceneH.applyFrame(frame, kernel);
        consumeEvents();
        pushTrails(frame);
        updateVfx(kernel.dt, n * kernel.dt);
      } else {
        lastEvent = kernel.eventCount;
      }
    }
    simTime = target * kernel.dt;
  }

  // ------------------------------------------------------------------ first frame & ready
  kernel.sampleInterpolated(1, frame);
  sceneH.applyFrame(frame, kernel);
  jumpPreset(preset);
  setQuality(activeQuality);
  syncModeUi();
  $('badgeBackend').textContent = sceneH.backend;
  post.render();
  api.loadMs = Math.round(performance.now() - t0);
  api.ready = true;
  if (frozen) $('loading').style.transition = 'none';
  $('loading').classList.add('done');

  // ------------------------------------------------------------------ main loop
  let prev = performance.now();
  let fpsAcc = 0, fpsFrames = 0, uiAcc = 0, hashAcc = 0;
  let koTimer = 0;
  const setBar = (id: string, f: number) => {
    ($(id) as HTMLElement).style.width = `${Math.max(0, Math.min(1, f)) * 100}%`;
  };
  const setRow = (key: string, value: string, margin: number) => {
    const d = $(`d${key}`);
    d.classList.toggle('warn', margin > 0 && margin < 0.25);
    d.classList.toggle('bad', margin <= 0);
    setBar(`m${key}`, margin);
    ($(`m${key}`) as HTMLElement).style.background = margin <= 0 ? 'var(--bad)' : margin < 0.25 ? 'var(--warn)' : 'var(--ok)';
    $(`v${key}`).textContent = value;
  };

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, Math.max(0, (now - prev) * 0.001));
    prev = now;
    let alpha = 1;
    if (!frozen) {
      alpha = kernel.advance(dt, provide, scratch);
      simTime += dt;
      if (mode === 'replay' && kernel.tick >= SCENARIO_TICKS) resetDuel();
      if (mode !== 'replay' && (kernel.hp(0) <= 0 || kernel.hp(1) <= 0)) {
        koTimer += dt;
        if (koTimer > 2.4) resetDuel();
      }
    }
    kernel.sampleInterpolated(alpha, frame);
    sceneH.applyFrame(frame, kernel);
    if (!frozen) {
      consumeEvents();
      pushTrails(frame);
      updateVfx(dt, simTime);
    }
    const bossState = kernel.stateId(1);
    sceneH.boss.runeGlow.value = runeGlowForState(bossState, kernel.stateProgress(1), simTime);
    sceneH.arena.update(simTime, frozen ? 0 : dt);
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) $('banner').classList.remove('show');
    }

    const prevCalls = renderer.info.render.calls;
    renderer.info.reset();
    post.render();
    const calls = renderer.info.render.calls >= prevCalls ? renderer.info.render.calls - prevCalls : renderer.info.render.calls;
    api.drawCalls = calls > 0 ? calls : renderer.info.render.calls;

    fpsAcc += dt;
    fpsFrames++;
    if (fpsAcc >= 0.4) {
      api.fps = Math.round(fpsFrames / fpsAcc);
      fpsAcc = 0;
      fpsFrames = 0;
    }
    uiAcc += dt;
    hashAcc += dt;
    if (uiAcc >= 0.1) {
      uiAcc = 0;
      const W = COMBAT_CONTRACT.fighters[0], B = COMBAT_CONTRACT.fighters[1];
      setBar('heroHp', kernel.hp(0) / W.maxHp);
      setBar('heroStamina', kernel.stamina(0) / W.maxStamina);
      setBar('bossHp', kernel.hp(1) / B.maxHp);
      setBar('bossStagger', kernel.staggerGauge(1) / B.staggerThreshold);
      $('heroState').textContent = kernel.stateId(0);
      $('bossState').textContent = bossState;
      $('lockPill').textContent = kernel.isLockOn() ? 'LOCK-ON · TORIC' : 'FREE CAM';
      $('lock').classList.toggle('active', kernel.isLockOn());
      $('badgeFps').textContent = `${api.fps || '--'} FPS`;
      const s = kernel.signals;
      setRow('Pen', `${(s.maxPenetrationM * 1000).toFixed(2)} mm`, (L.maxPenetrationM - s.maxPenetrationM) / L.maxPenetrationM);
      setRow('Skate', `${s.worstFootSkateMS.toFixed(3)} m/s`, (L.maxFootSkateSpeedMS - s.worstFootSkateMS) / L.maxFootSkateSpeedMS);
      setRow('Grip', `${(s.gripErrM * 1000).toFixed(3)} mm`, (L.maxGripErrorM - s.gripErrM) / L.maxGripErrorM);
      setRow('Clear', `${s.camClearanceM.toFixed(2)} m`, Math.min(1, (s.camClearanceM - CAM.minClearanceM) / CAM.minClearanceM));
      setRow('Los', s.losClearanceM >= 0 ? `+${s.losClearanceM.toFixed(2)} m` : `occl ${s.occlusionS.toFixed(2)} s`, s.losClearanceM >= 0 ? Math.min(1, 0.4 + s.losClearanceM) : (CAM.maxOcclusionRecoveryS - s.occlusionS) / CAM.maxOcclusionRecoveryS);
      setRow('Jerk', `${s.camJerk.toFixed(0)} r/s³`, (CAM.maxAngularJerkRadS3 - s.camJerk) / CAM.maxAngularJerkRadS3);
      const norm: [string, number][] = [
        ['pen', sessionMin.pen / L.maxPenetrationM],
        ['skate', sessionMin.skate / L.maxFootSkateSpeedMS],
        ['grip', sessionMin.grip / L.maxGripErrorM],
        ['clear', sessionMin.clear / CAM.minClearanceM],
        ['los', sessionMin.los / CAM.maxOcclusionRecoveryS],
        ['jerk', sessionMin.jerk / CAM.maxAngularJerkRadS3],
      ];
      let worst = norm[0];
      for (const n of norm) if (n[1] < worst[1]) worst = n;
      $('rhoMin').textContent = Number.isFinite(worst[1]) ? `session min ρ̂: ${worst[0]} ${worst[1] >= 0 ? '+' : ''}${worst[1].toFixed(2)} ${worst[1] > 0 ? '✓' : '✗'}` : 'session min ρ̂: --';
      $('simInfo').textContent = `${api.simHz} Hz · tick ${kernel.tick}`;
      api.simTick = kernel.tick;
      api.fsm.wukong = kernel.stateId(0);
      api.fsm.boss = bossState;
      api.stl = { penetrationM: s.maxPenetrationM, footSkateMS: s.worstFootSkateMS, gripErrM: s.gripErrM, camClearanceM: s.camClearanceM, losClearanceM: s.losClearanceM, occlusionS: s.occlusionS, camJerk: s.camJerk };
    }
    if (hashAcc >= 0.5) {
      hashAcc = 0;
      $('hash').textContent = `#${kernel.stateHash().toString(16).padStart(8, '0')}`;
    }
  };
  requestAnimationFrame(animate);
}

main().catch((err) => {
  console.error('Wukong Combat Arena init failed:', err);
  const w = window as unknown as { __SHOWCASE__?: { error?: string } };
  w.__SHOWCASE__ = { ...(w.__SHOWCASE__ ?? {}), error: String(err) };
  const el = document.getElementById('loading');
  if (el) el.innerHTML = `<div style="color:#ff8080;font-size:13px;padding:16px;">Init error: ${String(err)}</div>`;
});
