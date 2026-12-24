import * as THREE from 'three';
import type { Ped } from '../entities/ped';
import { CIVILIAN_KINDS, Vehicle, type VehicleKind } from '../entities/vehicle';
import {
  type AABB,
  type RoadNode,
  ROAD_LINES,
  clampToWorld,
  dist2,
  laneEntry,
  laneTarget,
  nodeNeighbors,
  resolveCircle,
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

export interface TrafficCtx {
  playerX: number;
  playerZ: number;
  playerOnFoot: boolean;
}

/** Civilian traffic on the road grid. Cars keep left (as in India) and brake for obstacles. */
export class TrafficSystem {
  desired = 12;
  /** Cars farther than this from the player are hidden and frozen (0 = off). */
  cullDist = 0;
  private rng = mulberry32(4242);
  private spawnTimer = 1.5;
  private pos = { x: 0, z: 0 };

  constructor(
    private scene: THREE.Scene,
    private vehicles: Vehicle[],
    private nextId: () => number,
    private colliders: AABB[],
    private getPeds: () => Ped[]
  ) {}

  init(): void {
    for (let i = 0; i < this.desired; i++) this.spawnRandom(null);
  }

  /** Change how many AI cars should be on the road (quality changes). */
  setDesired(n: number): void {
    const want = Math.max(0, Math.round(n));
    if (want < this.desired) {
      // Remove the newest AI cars so a quality drop takes effect at once.
      let ai = 0;
      for (const v of this.vehicles) if (v.driver === 'ai') ai += 1;
      for (let i = this.vehicles.length - 1; i >= 0 && ai > want; i--) {
        const v = this.vehicles[i];
        if (v.driver !== 'ai') continue;
        this.scene.remove(v.mesh);
        this.vehicles.splice(i, 1);
        ai -= 1;
      }
    }
    this.desired = want;
    if (this.spawnTimer > 1) this.spawnTimer = 1;
  }

  private randomEdge(): { from: RoadNode; to: RoadNode } {
    for (let tries = 0; tries < 20; tries++) {
      const horizontal = this.rng() < 0.5;
      const ix = Math.floor(this.rng() * ROAD_LINES.length);
      const iz = Math.floor(this.rng() * ROAD_LINES.length);
      const from: RoadNode = { ix, iz };
      const nbs = nodeNeighbors(from);
      const to = nbs[Math.floor(this.rng() * nbs.length)];
      if (to && (horizontal ? to.iz === from.iz : to.ix === from.ix)) return { from, to };
    }
    return { from: { ix: 1, iz: 1 }, to: { ix: 2, iz: 1 } };
  }

  private cruiseFor(kind: VehicleKind): number {
    if (kind === 'auto') return 7.6 + this.rng() * 1.8;
    if (kind === 'suv' || kind === 'van') return 9.5 + this.rng() * 2;
    return 10.5 + this.rng() * 2.6;
  }

  private placeOnEdge(v: Vehicle, from: RoadNode, to: RoadNode, t: number): void {
    const entry = laneEntry(from, to);
    const target = laneTarget(from, to);
    v.x = entry.x + (target.x - entry.x) * t;
    v.z = entry.z + (target.z - entry.z) * t;
    v.yaw = Math.atan2(entry.dx, entry.dz);
    v.speed = 6;
    v.ai = {
      from,
      to,
      targetX: target.x,
      targetZ: target.z,
      viaX: entry.x + entry.dx * 4,
      viaZ: entry.z + entry.dz * 4,
      viaReached: true,
      cruise: this.cruiseFor(v.kind),
    };
    v.driver = 'ai';
    v.syncMesh();
  }

  spawnRandom(avoid: { x: number; z: number; minDist: number } | null): Vehicle | null {
    for (let attempts = 0; attempts < 16; attempts++) {
      const { from, to } = this.randomEdge();
      const entry = laneEntry(from, to);
      const target = laneTarget(from, to);
      const t = 0.2 + this.rng() * 0.6;
      const x = entry.x + (target.x - entry.x) * t;
      const z = entry.z + (target.z - entry.z) * t;
      if (avoid && dist2(x, z, avoid.x, avoid.z) < avoid.minDist * avoid.minDist) continue;
      const kind = CIVILIAN_KINDS[Math.floor(this.rng() * CIVILIAN_KINDS.length)];
      const v = new Vehicle(this.nextId(), kind);
      this.placeOnEdge(v, from, to, t);
      this.vehicles.push(v);
      this.scene.add(v.mesh);
      return v;
    }
    return null;
  }

  /** Spawn a specific civilian vehicle at a road position (used by missions). */
  spawnParked(kind: VehicleKind, x: number, z: number, yaw: number): Vehicle {
    const v = new Vehicle(this.nextId(), kind);
    v.x = x;
    v.z = z;
    v.yaw = yaw;
    v.driver = 'none';
    v.syncMesh();
    this.vehicles.push(v);
    this.scene.add(v.mesh);
    return v;
  }

  private blockedAhead(px: number, pz: number, self: Vehicle, r: number): boolean {
    for (const other of this.vehicles) {
      if (other === self || other.wrecked) continue;
      if (other.driver === 'ai') continue;
      const rr = other.radius + 0.7;
      if (dist2(px, pz, other.x, other.z) < rr * rr) return true;
    }
    const rr = r * r;
    for (const ped of this.getPeds()) {
      if (ped.state === 'down') continue;
      if (dist2(px, pz, ped.x, ped.z) < rr) return true;
    }
    return false;
  }

  update(dt: number, ctx: TrafficCtx): void {
    let aiCount = 0;
    const cull2 = this.cullDist > 0 ? this.cullDist * this.cullDist : 0;
    const pos = this.pos;
    for (const car of this.vehicles) {
      if (car.driver !== 'ai' || car.wrecked || !car.ai) continue;
      aiCount += 1;
      if (cull2 > 0 && dist2(car.x, car.z, ctx.playerX, ctx.playerZ) > cull2) {
        if (car.mesh.visible) car.mesh.visible = false;
        continue;
      }
      if (!car.mesh.visible) car.mesh.visible = true;
      const ai = car.ai;
      const usingVia = !ai.viaReached;
      const tx = usingVia ? ai.viaX : ai.targetX;
      const tz = usingVia ? ai.viaZ : ai.targetZ;
      const dx = tx - car.x;
      const dz = tz - car.z;
      const dist = Math.hypot(dx, dz);

      if (usingVia) {
        if (dist < 2.6) ai.viaReached = true;
      } else if (dist < Math.max(2.2, car.speed * dt * 1.9)) {
        const prev = ai.from;
        ai.from = ai.to;
        const nbs = nodeNeighbors(ai.from).filter((n) => !(n.ix === prev.ix && n.iz === prev.iz));
        const straight = nbs.find(
          (n) => n.ix - ai.from.ix === ai.from.ix - prev.ix && n.iz - ai.from.iz === ai.from.iz - prev.iz
        );
        const next = straight && this.rng() < 0.58 ? straight : nbs[Math.floor(this.rng() * nbs.length)] ?? ai.from;
        const entry = laneEntry(ai.from, next);
        const target = laneTarget(ai.from, next);
        ai.to = next;
        ai.targetX = target.x;
        ai.targetZ = target.z;
        ai.viaX = entry.x + entry.dx * 4.5;
        ai.viaZ = entry.z + entry.dz * 4.5;
        ai.viaReached = false;
        continue;
      }

      const desiredYaw = Math.atan2(tx - car.x, tz - car.z);
      const diff = shortAngle(car.yaw, desiredYaw);
      const turnRate = 2.5;
      car.yaw += Math.max(-turnRate * dt, Math.min(turnRate * dt, diff));

      let targetSpeed = ai.cruise;
      const distToEnd = usingVia ? dist + 9 : dist;
      if (distToEnd < 15) targetSpeed = Math.min(targetSpeed, 6.2);
      if (Math.abs(diff) > 1.25) targetSpeed = Math.min(targetSpeed, 3.6);

      const fx = Math.sin(car.yaw);
      const fz = Math.cos(car.yaw);
      const probeDist = 3.4 + car.speed * 0.65;
      const px = car.x + fx * probeDist;
      const pz = car.z + fz * probeDist;
      if (this.blockedAhead(px, pz, car, 1.45)) targetSpeed = 0;
      if (ctx.playerOnFoot && dist2(px, pz, ctx.playerX, ctx.playerZ) < 2.0 * 2.0) targetSpeed = 0;

      if (targetSpeed > car.speed) car.speed = Math.min(targetSpeed, car.speed + 4.4 * dt);
      else car.speed = Math.max(targetSpeed, car.speed - 11 * dt);

      car.x += fx * car.speed * dt;
      car.z += fz * car.speed * dt;
      pos.x = car.x;
      pos.z = car.z;
      if (resolveCircle(pos, car.spec.width * 0.52, this.colliders)) car.speed *= 0.5;
      const cl = clampToWorld(pos.x, pos.z);
      car.x = cl.x;
      car.z = cl.z;
      car.syncMesh();
    }

    // Replace carjacked or removed AI cars away from the player.
    if (aiCount < this.desired) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnRandom({ x: ctx.playerX, z: ctx.playerZ, minDist: 70 });
        this.spawnTimer = 4;
      }
    }
  }
}
