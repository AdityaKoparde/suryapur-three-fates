import * as THREE from 'three';
import { Ped, randomLook } from '../entities/ped';
import type { Vehicle } from '../entities/vehicle';
import { groundHeightAt, type BlockInfo } from '../world/city';
import { type AABB, clampToWorld, dist2, resolveCircle } from '../world/trafficDeps';

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LOOP = 23.15;

function cornerPos(cx: number, cz: number, idx: number): { x: number; z: number } {
  switch (idx & 3) {
    case 0:
      return { x: cx - LOOP, z: cz - LOOP };
    case 1:
      return { x: cx + LOOP, z: cz - LOOP };
    case 2:
      return { x: cx + LOOP, z: cz + LOOP };
    default:
      return { x: cx - LOOP, z: cz + LOOP };
  }
}

export interface PedCtx {
  playerX: number;
  playerZ: number;
  playerVehicle: Vehicle | null;
  onPedHit: (speed: number, ped: Ped, vehicle: Vehicle) => void;
}

export class PedSystem {
  readonly peds: Ped[] = [];
  /** Peds past this index stay hidden and are not simulated. */
  activeLimit = 26;
  /** Peds farther than this from the player are hidden and frozen (0 = off). */
  cullDist = 0;
  private rng = mulberry32(9917);
  private pos = { x: 0, z: 0 };

  constructor(
    private scene: THREE.Scene,
    private colliders: AABB[],
    private blocks: BlockInfo[]
  ) {}

  init(count = 26): void {
    this.activeLimit = count;
    for (let i = 0; i < count; i++) this.spawnRandom();
  }

  /** Raise or lower how many pedestrians are alive (quality changes). */
  setActiveLimit(n: number): void {
    this.activeLimit = Math.max(1, Math.round(n));
    while (this.peds.length < this.activeLimit) this.spawnRandom();
  }

  spawnRandom(): void {
    const block = this.blocks[Math.floor(this.rng() * this.blocks.length)];
    const ped = new Ped(randomLook(this.rng));
    ped.loopBlock = { cx: block.cx, cz: block.cz };
    ped.clockwise = this.rng() < 0.5;
    const idx = Math.floor(this.rng() * 4);
    const p = cornerPos(block.cx, block.cz, idx);
    ped.x = p.x;
    ped.z = p.z;
    ped.corner = (idx + (ped.clockwise ? 1 : 3)) % 4;
    const t = cornerPos(block.cx, block.cz, ped.corner);
    ped.yaw = Math.atan2(t.x - ped.x, t.z - ped.z);
    ped.cruise = 1.2 + this.rng() * 0.55;
    ped.speed = ped.cruise;
    ped.state = 'walk';
    ped.group.position.set(ped.x, groundHeightAt(ped.x, ped.z), ped.z);
    this.peds.push(ped);
    this.scene.add(ped.group);
  }

  /** Frighten every pedestrian near (x, z). */
  scare(x: number, z: number, radius: number): void {
    const r2 = radius * radius;
    for (const p of this.peds) {
      if (p.state === 'down' || p.state === 'flee') continue;
      if (dist2(p.x, p.z, x, z) < r2) {
        p.state = 'flee';
        p.timer = 4.2 + this.rng() * 2.2;
        p.threatX = x;
        p.threatZ = z;
      }
    }
  }

  knockDown(ped: Ped, threatX: number, threatZ: number, time = 2.8): void {
    if (ped.state === 'down') return;
    ped.state = 'down';
    ped.downTimer = time;
    ped.speed = 0;
    ped.threatX = threatX;
    ped.threatZ = threatZ;
  }

  /** Called when a bullet hits a pedestrian. */
  shoot(ped: Ped): void {
    if (ped.state === 'down') return;
    this.knockDown(ped, ped.x, ped.z, 2.8);
    this.scare(ped.x, ped.z, 20);
  }

  private nextCornerIdx(ped: Ped): number {
    return (ped.corner + (ped.clockwise ? 1 : 3)) % 4;
  }

  private calmToNearestLoop(ped: Ped): void {
    let best: BlockInfo = this.blocks[0];
    let bestD = Infinity;
    for (const b of this.blocks) {
      const d = dist2(ped.x, ped.z, b.cx, b.cz);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    let ci = 0;
    let cd = Infinity;
    for (let i = 0; i < 4; i++) {
      const c = cornerPos(best.cx, best.cz, i);
      const d = dist2(ped.x, ped.z, c.x, c.z);
      if (d < cd) {
        cd = d;
        ci = i;
      }
    }
    ped.loopBlock = { cx: best.cx, cz: best.cz };
    ped.corner = ci;
    ped.state = 'walk';
    ped.cruise = 1.2 + this.rng() * 0.55;
  }

  update(dt: number, ctx: PedCtx): void {
    const peds = this.peds;
    const limit = Math.min(peds.length, this.activeLimit);
    const cull2 = this.cullDist > 0 ? this.cullDist * this.cullDist : 0;
    const pv = ctx.playerVehicle;
    const pos = this.pos;

    for (let i = 0; i < peds.length; i++) {
      const ped = peds[i];
      if (i >= limit || (cull2 > 0 && dist2(ped.x, ped.z, ctx.playerX, ctx.playerZ) > cull2)) {
        if (ped.group.visible) ped.group.visible = false;
        continue;
      }
      if (!ped.group.visible) ped.group.visible = true;

      if (ped.state === 'down') {
        ped.downTimer -= dt;
        if (ped.downTimer <= 0) {
          ped.state = 'flee';
          ped.timer = 4.5;
          ped.threatX = ctx.playerX;
          ped.threatZ = ctx.playerZ;
        }
        ped.animate(dt);
        ped.group.position.set(ped.x, groundHeightAt(ped.x, ped.z), ped.z);
        continue;
      }

      // Vehicle impact
      let hit = false;
      if (pv && !pv.wrecked && Math.abs(pv.speed) >= 2.4) {
        const rr = pv.spec.width * 0.62 + 0.4;
        if (dist2(ped.x, ped.z, pv.x, pv.z) < rr * rr) {
          this.knockDown(ped, pv.x, pv.z);
          ctx.onPedHit(Math.abs(pv.speed), ped, pv);
          this.scare(ped.x, ped.z, 20);
          hit = true;
        }
      }
      if (hit) {
        ped.animate(dt);
        ped.group.position.set(ped.x, groundHeightAt(ped.x, ped.z), ped.z);
        continue;
      }

      if (ped.state === 'flee') {
        ped.timer -= dt;
        let dx = ped.x - ped.threatX;
        let dz = ped.z - ped.threatZ;
        const len = Math.hypot(dx, dz);
        if (len < 0.01) {
          dx = 1;
          dz = 0;
        } else {
          dx /= len;
          dz /= len;
        }
        ped.speed += (4.8 - ped.speed) * (1 - Math.exp(-6 * dt));
        ped.x += dx * ped.speed * dt;
        ped.z += dz * ped.speed * dt;
        pos.x = ped.x;
        pos.z = ped.z;
        resolveCircle(pos, 0.3, this.colliders);
        const cl = clampToWorld(pos.x, pos.z);
        ped.x = cl.x;
        ped.z = cl.z;
        const targetYaw = Math.atan2(dx, dz);
        ped.yaw += Math.max(-9 * dt, Math.min(9 * dt, Math.atan2(Math.sin(targetYaw - ped.yaw), Math.cos(targetYaw - ped.yaw))));
        if (ped.timer <= 0) this.calmToNearestLoop(ped);
      } else if (ped.state === 'idle') {
        ped.timer -= dt;
        ped.speed = 0;
        if (ped.timer <= 0) {
          ped.state = 'walk';
          ped.corner = this.nextCornerIdx(ped);
        }
      } else {
        // Walk to current target corner
        const target = cornerPos(ped.loopBlock.cx, ped.loopBlock.cz, ped.corner);
        let dx = target.x - ped.x;
        let dz = target.z - ped.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.6) {
          if (this.rng() < 0.2) {
            ped.state = 'idle';
            ped.timer = 1 + this.rng() * 2.4;
            ped.speed = 0;
          } else {
            ped.corner = this.nextCornerIdx(ped);
          }
        } else {
          dx /= d;
          dz /= d;
          ped.speed += (ped.cruise - ped.speed) * (1 - Math.exp(-5 * dt));
          ped.x += dx * ped.speed * dt;
          ped.z += dz * ped.speed * dt;
          pos.x = ped.x;
          pos.z = ped.z;
          resolveCircle(pos, 0.28, this.colliders);
          const cl = clampToWorld(pos.x, pos.z);
          ped.x = cl.x;
          ped.z = cl.z;
          const targetYaw = Math.atan2(dx, dz);
          ped.yaw += Math.max(-7 * dt, Math.min(7 * dt, Math.atan2(Math.sin(targetYaw - ped.yaw), Math.cos(targetYaw - ped.yaw))));
        }
      }

      ped.animate(dt);
      ped.group.position.set(ped.x, groundHeightAt(ped.x, ped.z), ped.z);
    }
  }
}
