# Archive Note — v1 Static 2 × 2 Orthogonal Architecture (Frozen 2026-12-12)

**Date frozen**: 2026-12-12
**Source commit**: `15d2b78` (`main`, after Scene `017-wukong-great-sage-hero`)
**Superseded by**: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) v2.0 and [`EVAL-AND-VERIFICATION-V2.md`](../../EVAL-AND-VERIFICATION-V2.md)

## What this directory contains

These files are exact, byte-for-byte copies of the root docs as they stood before the v2 upgrade. They freeze the **v1 Static 2 × 2 Orthogonal Architecture** (`Q1`–`Q4` × `L1`–`L4` × `R1`–`R7`) that built Scenes `004`–`017` and the four Wave 1 hero props.

| Archived file | Original path | SHA-256 |
|---|---|---|
| [`ARCHITECTURE.v1.md`](ARCHITECTURE.v1.md) | `ARCHITECTURE.md` | `99f3373efa716b21d2ff234b99a9e446f55596160b7e27c1ef3b38157ce0c645` |
| [`README.v1.md`](README.v1.md) | `README.md` | `a9e1576c0979487b080cb1e0f3b97545784bf3cb1a42eb6f38123acd5dd9fccc` |
| [`AGENTS.v1.md`](AGENTS.v1.md) | `AGENTS.md` | `f0144ca947dfdac9a3e0e77136e5ef4b7b734eac219cd253295eaf19d86e2579` |

`npm run verify:skills` recomputes these hashes. Any edit to an archived file fails the gate. Do not edit these files. Relative links inside them resolve against the repo root, not this directory, so some links are broken here by design.

## What v2 adds

The v2 upgrade keeps every v1 quadrant, layer, round, catalog count, and npm script. It adds three things:

1. **L0 Content Acquisition & Asset Compilation**: Blender acts as a compiler, assembler, and baker in front of `Q1`–`Q4`. Silhouette, anatomy, and sculpt defects now route to L0 or Q2 contracts, never to Q3 shaders.
2. **Isolated Eval-First Scoring Axis** (`eval/`, read-only to builders): `E0`–`E3` evaluation layers × `T1`–`T3` execution tiers. Evaluation thresholds move out of Q4 creative tokens.
3. **Dynamic 4-Domain Simulation & Formal Verification Architecture**: a fixed-timestep Tick DAG (Control FSM → Physics → Motion/IK → Camera) with single-writer domains. It is verified by offline FSM model checking, Signal Temporal Logic (STL) robustness monitors, and bit-exact deterministic replay.

## Known v1 defect fixed by v2

In v1, the Step 06 routing table sent "toy-like silhouette" defects to Q3 style shaders. That let shaders mask broken geometry. v2 routes silhouette, anatomy, sculpt, and clipping defects to L0 geometry or Q2 contracts.
