export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

/** Road centre lines on both axes. The city centre is (0, 0) = Surya Chowk. */
export const ROAD_LINES = [-120, -60, 0, 60, 120];
export const ROAD_HALF = 6;
export const BLOCK_CENTERS = [-90, -30, 30, 90];
export const BLOCK_HALF = 24;
export const INNER_HALF = 19.5;
export const SIDEWALK_Y = 0.18;
export const ROAD_Y = 0.02;
export const LANE_OFFSET = 3;
export const WORLD_BOUNDS = { minX: -132, maxX: 142, minZ: -142, maxZ: 142 };

export function clampToWorld(x: number, z: number): { x: number; z: number } {
  return {
    x: Math.min(WORLD_BOUNDS.maxX, Math.max(WORLD_BOUNDS.minX, x)),
    z: Math.min(WORLD_BOUNDS.maxZ, Math.max(WORLD_BOUNDS.minZ, z)),
  };
}

/** Push a circle out of every overlapping AABB. Returns true if it was moved. */
export function resolveCircle(pos: { x: number; z: number }, radius: number, boxes: AABB[]): boolean {
  let hit = false;
  for (const b of boxes) {
    const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
    let dx = pos.x - cx;
    let dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      const push = radius - d;
      pos.x += (dx / d) * push;
      pos.z += (dz / d) * push;
    } else {
      // Centre is inside the box: exit through the nearest face.
      const left = pos.x - b.minX;
      const right = b.maxX - pos.x;
      const top = pos.z - b.minZ;
      const bottom = b.maxZ - pos.z;
      const m = Math.min(left, right, top, bottom);
      if (m === left) pos.x = b.minX - radius;
      else if (m === right) pos.x = b.maxX + radius;
      else if (m === top) pos.z = b.minZ - radius;
      else pos.z = b.maxZ + radius;
    }
    hit = true;
  }
  return hit;
}

/** 2D ray (XZ plane) against AABBs. Returns the nearest hit distance or Infinity. */
export function raycast2D(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  maxDist: number,
  boxes: AABB[]
): number {
  let best = maxDist;
  for (const b of boxes) {
    let tmin = 0;
    let tmax = best;
    if (Math.abs(dx) < 1e-8) {
      if (ox < b.minX || ox > b.maxX) continue;
    } else {
      let t1 = (b.minX - ox) / dx;
      let t2 = (b.maxX - ox) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(dz) < 1e-8) {
      if (oz < b.minZ || oz > b.maxZ) continue;
    } else {
      let t1 = (b.minZ - oz) / dz;
      let t2 = (b.maxZ - oz) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin < best) best = tmin;
  }
  return best;
}

/** True when the straight segment between two XZ points is not blocked. */
export function segmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  boxes: AABB[],
  pad = 0.25
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return true;
  const d = raycast2D(ax, az, dx / len, dz / len, len, boxes);
  return d >= len - 0.05 + pad * 0;
}

/** Right-hand side is kept as a utility for camera work. */
export function dist2(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

// ---------------------------------------------------------------------------
// Road network navigation (left-hand traffic, as in India)
// ---------------------------------------------------------------------------

export interface RoadNode {
  ix: number;
  iz: number;
}

const DIRS: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function nodePos(node: RoadNode): { x: number; z: number } {
  return { x: ROAD_LINES[node.ix], z: ROAD_LINES[node.iz] };
}

export function nearestNode(x: number, z: number): RoadNode {
  let bi = 0;
  let bz = 0;
  let bd = Infinity;
  for (let i = 0; i < ROAD_LINES.length; i++) {
    for (let j = 0; j < ROAD_LINES.length; j++) {
      const dx = ROAD_LINES[i] - x;
      const dz = ROAD_LINES[j] - z;
      const d = dx * dx + dz * dz;
      if (d < bd) {
        bd = d;
        bi = i;
        bz = j;
      }
    }
  }
  return { ix: bi, iz: bz };
}

/** Left-hand lane point just after leaving `node` while travelling toward `next`. */
export function laneEntry(from: RoadNode, to: RoadNode): { x: number; z: number; dx: number; dz: number } {
  const a = nodePos(from);
  const b = nodePos(to);
  let dx = b.x - a.x;
  let dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  // Left of travel direction (x east, z south): left = (dz, -dx)
  return { x: a.x + dx * 2 + dz * LANE_OFFSET, z: a.z + dz * 2 - dx * LANE_OFFSET, dx, dz };
}

/** Lane target at the far node for the current edge. */
export function laneTarget(from: RoadNode, to: RoadNode): { x: number; z: number } {
  const e = laneEntry(from, to);
  const b = nodePos(to);
  return { x: b.x + e.dz * LANE_OFFSET, z: b.z - e.dx * LANE_OFFSET };
}

export function nodeNeighbors(n: RoadNode): RoadNode[] {
  const out: RoadNode[] = [];
  for (const [dx, dz] of DIRS) {
    const ix = n.ix + dx;
    const iz = n.iz + dz;
    if (ix >= 0 && ix < ROAD_LINES.length && iz >= 0 && iz < ROAD_LINES.length) out.push({ ix, iz });
  }
  return out;
}

/** Breadth-first road path from one node to another. Returns nodes after `from`. */
export function findRoadPath(from: RoadNode, to: RoadNode): RoadNode[] {
  if (from.ix === to.ix && from.iz === to.iz) return [];
  const key = (n: RoadNode) => n.ix * 10 + n.iz;
  const prev = new Map<number, number>();
  const queue: RoadNode[] = [from];
  prev.set(key(from), -1);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.ix === to.ix && cur.iz === to.iz) {
      const path: RoadNode[] = [];
      let k = key(cur);
      while (k !== key(from)) {
        path.push({ ix: Math.floor(k / 10), iz: k % 10 });
        k = prev.get(k)!;
      }
      path.reverse();
      return path;
    }
    for (const nb of nodeNeighbors(cur)) {
      const k = key(nb);
      if (prev.has(k)) continue;
      prev.set(k, key(cur));
      queue.push(nb);
    }
  }
  return [];
}

export function shortestAngle(a: number, b: number): number {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
