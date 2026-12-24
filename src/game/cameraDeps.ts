import type { AABB } from '../world/nav';
import { segmentClear } from '../world/nav';
import { groundHeightAt } from '../world/city';

export type { AABB };
export { raycast2D, shortestAngle } from '../world/nav';

/** Ground height that is safe to call even for out-of-bounds coordinates. */
export function groundHeightAtSafe(x: number, z: number): number {
  return groundHeightAt(x, z);
}

export function lineClear(ax: number, az: number, bx: number, bz: number, colliders: AABB[]): boolean {
  return segmentClear(ax, az, bx, bz, colliders);
}
