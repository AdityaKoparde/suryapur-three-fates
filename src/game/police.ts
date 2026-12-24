import * as THREE from 'three';
import { Vehicle } from '../entities/vehicle';
import {
  type AABB,
  type RoadNode,
  ROAD_LINES,
  clampToWorld,
  dist2,
  findRoadPath,
  laneTarget,
  nearestNode,
  nodePos,
  resolveCircle,
  segmentClear,
  shortAngle,
} from '../world/trafficDeps';

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Cop {
  v: Vehicle;
  path: RoadNode[];
  pathIdx: number;
  repath: number;
  shoot: number;
  mode: 'road' | 'direct';
  stuck: number;
  lastX: number;
  lastZ: number;
}

export interface PoliceCtx {
  playerX: number;
  playerZ: number;
  playerOnFoot: boolean;
  playerSpeed: number;
  onShot: (hit: boolean, damage: number) => void;
}

/**
 * Wanted level 0..3 (stars). Crimes raise it, hiding from police lowers it.
 * Cruisers navigate the road graph and switch to direct pursuit when they can see the player.
 */
export class PoliceSystem {
  wanted = 0;
  private decay = 0;
  private cops: Cop[] = [];
  private spawnTimer = 0;
  private rng = mulberry32(5150);
  onCopDisabled?: () => void;
  private copPool: Array<{ x: number; z: number }> = [];
  private copView: Array<{ x: number; z: number }> = [];

  constructor(
    private scene: THREE.Scene,
    private vehicles: Vehicle[],
    private nextId: () => number,
    private colliders: AABB[]
  ) {}

  get active(): boolean {
    return this.wanted > 0;
  }

  reportCrime(points = 1, minDecay = 0): void {
    if (this.wanted >= 3) {
      this.wanted = 3;
    } else {
      this.wanted = Math.min(3, this.wanted + points);
    }
    this.decay = Math.max(this.decay, minDecay || 11 + this.wanted * 1.6);
    this.spawnTimer = Math.min(this.spawnTimer, 0.5);
  }

  setWanted(stars: number): void {
    const n = Math.max(0, Math.min(3, Math.round(stars)));
    if (n === 0) {
      this.clear();
      return;
    }
    this.wanted = n;
    this.decay = 12 + n * 2;
    this.spawnTimer = 0.3;
  }

  clear(): void {
    this.wanted = 0;
    this.decay = 0;
    this.removeAllCops();
  }

  private removeAllCops(): void {
    for (const c of this.cops) {
      this.scene.remove(c.v.mesh);
      const i = this.vehicles.indexOf(c.v);
      if (i >= 0) this.vehicles.splice(i, 1);
    }
    this.cops = [];
  }

  private removeCop(cop: Cop): void {
    this.scene.remove(cop.v.mesh);
    const i = this.vehicles.indexOf(cop.v);
    if (i >= 0) this.vehicles.splice(i, 1);
    const ci = this.cops.indexOf(cop);
    if (ci >= 0) this.cops.splice(ci, 1);
  }

  /** The player takes a cruiser: stop driving it, but leave the car in the world. */
  releaseCop(v: Vehicle): void {
    const i = this.cops.findIndex((c) => c.v === v);
    if (i >= 0) this.cops.splice(i, 1);
  }

  private pickSpawnNode(px: number, pz: number): RoadNode {
    const candidates: Array<{ n: RoadNode; d: number }> = [];
    for (let ix = 0; ix < ROAD_LINES.length; ix++) {
      for (let iz = 0; iz < ROAD_LINES.length; iz++) {
        const d = Math.hypot(ROAD_LINES[ix] - px, ROAD_LINES[iz] - pz);
        if (d > 48 && d < 125) candidates.push({ n: { ix, iz }, d });
      }
    }
    if (candidates.length === 0) {
      // fall back to the farthest node
      let best: RoadNode = { ix: 0, iz: 0 };
      let bd = -1;
      for (let ix = 0; ix < ROAD_LINES.length; ix++) {
        for (let iz = 0; iz < ROAD_LINES.length; iz++) {
          const d = Math.hypot(ROAD_LINES[ix] - px, ROAD_LINES[iz] - pz);
          if (d > bd) {
            bd = d;
            best = { ix, iz };
          }
        }
      }
      return best;
    }
    return candidates[Math.floor(this.rng() * candidates.length)].n;
  }

  private spawnCop(px: number, pz: number): void {
    const node = this.pickSpawnNode(px, pz);
    const v = new Vehicle(this.nextId(), 'police');
    const p = nodePos(node);
    // Spawn slightly off the junction centre, on the left lane toward the player's node.
    const target = nearestNode(px, pz);
    const path = findRoadPath(node, target);
    v.x = p.x;
    v.z = p.z;
    v.yaw = Math.atan2(px - p.x, pz - p.z);
    v.driver = 'police';
    v.hp = 85;
    v.speed = 8;
    v.ai = null;
    v.syncMesh();
    this.vehicles.push(v);
    this.scene.add(v.mesh);
    this.cops.push({
      v,
      path,
      pathIdx: 0,
      repath: 0.2,
      shoot: 1.2 + this.rng(),
      mode: 'road',
      stuck: 0,
      lastX: v.x,
      lastZ: v.z,
    });
  }

  nearestCopDistance(x: number, z: number): number {
    let best = Infinity;
    for (const c of this.cops) {
      if (c.v.wrecked) continue;
      const d = Math.hypot(c.v.x - x, c.v.z - z);
      if (d < best) best = d;
    }
    return best;
  }

  /** Reuses pooled {x,z} objects so the per-frame minimap read allocates nothing. */
  copPositions(): Array<{ x: number; z: number }> {
    let n = 0;
    for (const c of this.cops) {
      if (c.v.wrecked) continue;
      let o = this.copPool[n];
      if (!o) {
        o = { x: 0, z: 0 };
        this.copPool[n] = o;
      }
      o.x = c.v.x;
      o.z = c.v.z;
      this.copView[n] = o;
      n += 1;
    }
    this.copView.length = n;
    return this.copView;
  }

  damageCop(v: Vehicle, dmg: number): void {
    const cop = this.cops.find((c) => c.v === v);
    if (!cop || v.wrecked) return;
    v.hp -= dmg;
    if (v.hp <= 0) {
      v.wrecked = true;
      v.wreckTimer = 0;
      v.speed = 0;
      v.driver = 'none';
      v.ai = null;
      v.animateLights(0, false);
      this.onCopDisabled?.();
    }
  }

  update(dt: number, ctx: PoliceCtx): void {
    const px = ctx.playerX;
    const pz = ctx.playerZ;

    if (this.wanted === 0) {
      if (this.cops.length > 0) this.removeAllCops();
      return;
    }

    let activeCops = 0;
    for (const c of this.cops) if (!c.v.wrecked) activeCops += 1;
    if (activeCops < this.wanted) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnCop(px, pz);
        this.spawnTimer = 1.6;
      }
    }

    let seen = false;
    for (let ci = this.cops.length - 1; ci >= 0; ci--) {
      const cop = this.cops[ci];
      const v = cop.v;
      if (v.wrecked) {
        v.wreckTimer += dt;
        v.speed = 0;
        v.syncMesh();
        if (v.wreckTimer > 2.4) this.removeCop(cop);
        continue;
      }
      v.animateLights(dt, true);

      const dxp = px - v.x;
      const dzp = pz - v.z;
      const dist = Math.hypot(dxp, dzp);
      const los = dist < 48 && segmentClear(v.x, v.z, px, pz, this.colliders);
      if (los && dist < 35) seen = true;

      cop.repath -= dt;
      if (los && dist < 40) {
        cop.mode = 'direct';
      } else if (cop.mode === 'direct' && (!los || dist > 56)) {
        cop.mode = 'road';
        cop.repath = 0;
      }

      let tx = px;
      let tz = pz;
      let targetSpeed = 22;

      if (cop.mode === 'road') {
        if (cop.repath <= 0 || cop.path.length === 0) {
          const from = nearestNode(v.x, v.z);
          const to = nearestNode(px, pz);
          cop.path = findRoadPath(from, to);
          cop.pathIdx = 0;
          cop.repath = 1.5;
          if (cop.path.length === 0) cop.mode = 'direct';
        }
        if (cop.mode === 'road') {
          if (cop.pathIdx < cop.path.length) {
            const prev: RoadNode = cop.pathIdx === 0 ? nearestNode(v.x, v.z) : cop.path[cop.pathIdx - 1];
            const node = cop.path[cop.pathIdx];
            const lp = laneTarget(prev, node);
            tx = lp.x;
            tz = lp.z;
            const dWp = Math.hypot(tx - v.x, tz - v.z);
            if (dWp < 6.5) {
              cop.pathIdx += 1;
            } else {
              targetSpeed = dWp < 20 ? 11.5 : 22.5;
            }
            if (cop.pathIdx >= cop.path.length) {
              tx = px;
              tz = pz;
              targetSpeed = dist < 30 ? 10 : 18;
            }
          } else {
            tx = px;
            tz = pz;
            targetSpeed = 19;
          }
        }
      }
      if (cop.mode === 'direct') {
        tx = px;
        tz = pz;
        targetSpeed = ctx.playerOnFoot ? (dist > 11 ? 20 : 0) : dist > 8 ? 23 : 8;
      }

      const desiredYaw = Math.atan2(tx - v.x, tz - v.z);
      const diff = shortAngle(v.yaw, desiredYaw);
      const turnRate = cop.mode === 'direct' ? 3.0 : 2.5;
      v.yaw += Math.max(-turnRate * dt, Math.min(turnRate * dt, diff));
      if (Math.abs(diff) > 1.3) targetSpeed = Math.min(targetSpeed, 4);

      if (targetSpeed > v.speed) v.speed = Math.min(targetSpeed, v.speed + 11 * dt);
      else v.speed = Math.max(targetSpeed, v.speed - 19 * dt);

      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      v.x += fx * v.speed * dt;
      v.z += fz * v.speed * dt;
      const pos = { x: v.x, z: v.z };
      if (resolveCircle(pos, v.spec.width * 0.56, this.colliders)) v.speed *= 0.72;
      const cl = clampToWorld(pos.x, pos.z);
      v.x = cl.x;
      v.z = cl.z;
      v.syncMesh();

      // Stuck guard: if a direct chase keeps bumping walls, go back to the road graph.
      const moved = dist2(v.x, v.z, cop.lastX, cop.lastZ);
      cop.lastX = v.x;
      cop.lastZ = v.z;
      if (cop.mode === 'direct') {
        if (v.speed < 1.2 && Math.abs(diff) > 0.6) cop.stuck += dt;
        else cop.stuck = Math.max(0, cop.stuck - dt * 0.5);
        if (cop.stuck > 1.7) {
          cop.mode = 'road';
          cop.repath = 0;
          cop.stuck = 0;
        }
      } else {
        cop.stuck = 0;
        if (moved > 0.01) cop.lastX = v.x;
      }

      // Shooting
      if (los && dist < 27) {
        cop.shoot -= dt;
        if (cop.shoot <= 0) {
          cop.shoot = (this.wanted >= 2 ? 0.95 : 1.35) + this.rng() * 0.5;
          let chance = dist < 12 ? 0.72 : 0.46;
          if (ctx.playerOnFoot && ctx.playerSpeed > 5.5) chance -= 0.22;
          if (ctx.playerOnFoot && ctx.playerSpeed > 2) chance -= 0.1;
          const dmg = 6 + this.wanted * 2;
          ctx.onShot(this.rng() < Math.max(0.15, chance), dmg);
        }
      }
    }

    // Wanted decay. Being seen by any cruiser resets the grace timer.
    if (seen) this.decay = Math.max(this.decay, 3.0);
    this.decay -= dt;
    if (this.decay <= 0) {
      this.wanted -= 1;
      if (this.wanted <= 0) {
        this.clear();
      } else {
        this.decay = 9;
        this.spawnTimer = 0.8;
      }
    }
  }
}
