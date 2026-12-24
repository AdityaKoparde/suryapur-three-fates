import * as THREE from 'three';
import type { Vehicle } from '../entities/vehicle';
import { type AABB, groundHeightAtSafe, raycast2D, shortestAngle } from './cameraDeps';

export type CamMode = 'title' | 'onfoot' | 'vehicle';

export interface CameraState {
  mode: CamMode;
  x: number; // on-foot absolute feet position
  y: number;
  z: number;
  yaw: number; // on-foot character heading
  vehicle: Vehicle | null;
  sprinting: boolean;
  aiming: boolean;
}

/**
 * Third-person camera rig. Follow uses frame-rate independent exponential
 * smoothing; orbit pitch is clamped; a 2D ray pulls the camera in before walls.
 * Screen shake is added last so it never fights follow.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  colliders: AABB[] = [];
  mode: CamMode = 'title';
  yaw = 0;
  pitch = 0.34;
  trauma = 0;
  shakeScale = 1;
  private pivot = new THREE.Vector3();
  private vehicleYaw = 0;
  private fov = 62;
  private t = 0;
  private titleT = 0;
  private needSnap = true;
  private lookPoint = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 800);
    this.camera.position.set(0, 10, 55);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + Math.max(0, amount));
  }

  applyLook(dx: number, dy: number, sensitivity: number, invertY: boolean): void {
    if (this.mode !== 'onfoot') return;
    this.yaw -= dx * 0.0022 * sensitivity;
    const d = dy * 0.0019 * sensitivity * (invertY ? -1 : 1);
    this.pitch = Math.min(0.92, Math.max(0.04, this.pitch + d));
  }

  snapOnFoot(x: number, y: number, z: number): void {
    this.pivot.set(x, y + 1.55, z);
    this.mode = 'onfoot';
    this.needSnap = true;
  }

  snapVehicle(v: Vehicle): void {
    const gy = groundHeightAtSafe(v.x, v.z);
    this.pivot.set(v.x, gy + 1.6, v.z);
    this.vehicleYaw = v.yaw + Math.PI;
    this.yaw = this.vehicleYaw;
    this.mode = 'vehicle';
    this.needSnap = true;
  }

  private shakeTmp = { x: 0, y: 0, z: 0, roll: 0 };

  private computeShake(dt: number): { x: number; y: number; z: number; roll: number } {
    const out = this.shakeTmp;
    if (this.trauma <= 0) {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      out.roll = 0;
      return out;
    }
    this.trauma = Math.max(0, this.trauma - 1.35 * dt);
    const s = this.trauma * this.trauma * this.shakeScale;
    this.t += dt * 34;
    out.x = Math.sin(this.t * 1.31) * 0.36 * s;
    out.y = Math.sin(this.t * 1.73 + 1.3) * 0.28 * s;
    out.z = Math.sin(this.t * 1.13 + 0.5) * 0.2 * s;
    out.roll = Math.sin(this.t * 1.07) * 0.032 * s;
    return out;
  }

  update(dt: number, state: CameraState): void {
    this.t += dt;
    const camera = this.camera;
    let targetFov = 62;

    if (state.mode === 'title' || !state.vehicle && state.mode === 'vehicle') {
      this.titleT += dt;
      this.mode = 'title';
      const a = this.titleT * 0.09;
      camera.position.set(Math.sin(a) * 13, 9.0 + Math.sin(this.titleT * 0.17) * 1.2, 46 + Math.cos(a) * 7);
      this.lookPoint.set(Math.sin(this.titleT * 0.05) * 6, 5.2, 6);
      camera.lookAt(this.lookPoint);
      this.setFov(58, dt);
      return;
    }

    if (state.mode === 'onfoot') {
      this.mode = 'onfoot';
      const targetPivot = this.pivotTmp.set(state.x, state.y + 1.55, state.z);
      if (this.needSnap) {
        this.pivot.copy(targetPivot);
        this.needSnap = false;
      } else {
        const k = 1 - Math.exp(-16 * dt);
        this.pivot.x += (targetPivot.x - this.pivot.x) * k;
        this.pivot.y += (targetPivot.y - this.pivot.y) * k;
        this.pivot.z += (targetPivot.z - this.pivot.z) * k;
      }
      const cp = Math.cos(this.pitch);
      const sp = Math.sin(this.pitch);
      const ox = Math.sin(this.yaw) * cp;
      const oy = sp;
      const oz = Math.cos(this.yaw) * cp;
      const dist = 5.9;
      // Shoulder offset so the character does not block the aim line.
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      const sx = this.pivot.x + rx * 0.6;
      const sz = this.pivot.z + rz * 0.6;
      const sy = this.pivot.y + 0.15;
      const horiz = Math.hypot(ox, oz) * dist;
      let factor = 1;
      if (horiz > 0.01) {
        const hit = raycast2D(sx, sz, ox / Math.hypot(ox, oz), oz / Math.hypot(ox, oz), horiz + 0.4, this.colliders);
        if (hit < horiz + 0.4) factor = Math.max(0.12, (hit - 0.45) / horiz);
      }
      const shake = this.computeShake(dt);
      camera.position.set(sx + ox * dist * factor + shake.x, sy + oy * dist * factor + shake.y, sz + oz * dist * factor + shake.z);
      camera.lookAt(sx, sy + 0.05, sz);
      camera.rotateZ(shake.roll);
      targetFov = state.sprinting ? 67 : state.aiming ? 59 : 62;
      this.setFov(targetFov, dt);
      return;
    }

    // vehicle chase camera
    const v = state.vehicle!;
    this.mode = 'vehicle';
    const gy = groundHeightAtSafe(v.x, v.z);
    const pivot = this.pivotTmp.set(v.x, gy + 1.65, v.z);
    this.pivot.copy(pivot);
    const desired = v.yaw + Math.PI;
    if (this.needSnap) {
      this.vehicleYaw = desired;
      this.needSnap = false;
    } else {
      this.vehicleYaw += shortestAngle(this.vehicleYaw, desired) * (1 - Math.exp(-4.2 * dt));
    }
    this.yaw = this.vehicleYaw;
    const ratio = Math.min(1, Math.abs(v.speed) / v.spec.maxSpeed);
    const dist = 9.4 + ratio * 2.2;
    const pitch = 0.24;
    const cp = Math.cos(pitch);
    const ox = Math.sin(this.vehicleYaw) * cp;
    const oy = Math.sin(pitch);
    const oz = Math.cos(this.vehicleYaw) * cp;
    const horiz = Math.hypot(ox, oz) * dist;
    let factor = 1;
    const hit = raycast2D(v.x, v.z, ox / Math.hypot(ox, oz), oz / Math.hypot(ox, oz), horiz + 0.4, this.colliders);
    if (hit < horiz + 0.4) factor = Math.max(0.25, (hit - 0.6) / horiz);
    const shake = this.computeShake(dt);
    camera.position.set(v.x + ox * dist * factor + shake.x, pivot.y + oy * dist * factor + shake.y, v.z + oz * dist * factor + shake.z);
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    this.lookPoint.set(v.x + fx * 2.6, gy + 1.5, v.z + fz * 2.6);
    camera.lookAt(this.lookPoint);
    camera.rotateZ(shake.roll);
    this.setFov(62 + ratio * 9, dt);
  }

  private pivotTmp = new THREE.Vector3();

  private setFov(target: number, dt: number): void {
    if (Math.abs(this.fov - target) < 0.01) return;
    this.fov += (target - this.fov) * (1 - Math.exp(-5 * dt));
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
  }
}
