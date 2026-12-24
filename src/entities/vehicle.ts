import * as THREE from 'three';
import { groundHeightAt } from '../world/city';
import type { RoadNode } from '../world/nav';
import { blobShadow, enableShadows, MeshBatch } from './meshUtils';

export type VehicleKind = 'auto' | 'taxi' | 'hatch' | 'sedan' | 'suv' | 'van' | 'police';

export interface VehicleSpec {
  name: string;
  length: number;
  width: number;
  height: number;
  accel: number;
  brake: number;
  maxSpeed: number;
  maxReverse: number;
  turnRate: number;
}

export const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  auto: { name: 'Auto Rickshaw', length: 2.6, width: 1.4, height: 1.85, accel: 7.5, brake: 13, maxSpeed: 14.5, maxReverse: 5, turnRate: 2.35 },
  taxi: { name: 'Kaali-Peeli Taxi', length: 4.2, width: 1.72, height: 1.52, accel: 8.6, brake: 16, maxSpeed: 23, maxReverse: 7, turnRate: 1.95 },
  hatch: { name: 'Hatchback', length: 3.7, width: 1.66, height: 1.52, accel: 9, brake: 16, maxSpeed: 24, maxReverse: 7, turnRate: 2.1 },
  sedan: { name: 'Sedan', length: 4.5, width: 1.8, height: 1.5, accel: 9.5, brake: 17, maxSpeed: 26, maxReverse: 7.5, turnRate: 1.85 },
  suv: { name: 'SUV', length: 4.8, width: 1.95, height: 1.88, accel: 8.8, brake: 16, maxSpeed: 24, maxReverse: 7, turnRate: 1.72 },
  van: { name: 'Getaway Van', length: 5.2, width: 2.0, height: 2.3, accel: 8.2, brake: 14, maxSpeed: 21, maxReverse: 6.5, turnRate: 1.55 },
  police: { name: 'Police Cruiser', length: 4.6, width: 1.86, height: 1.56, accel: 12.5, brake: 22, maxSpeed: 27.5, maxReverse: 8, turnRate: 2.05 },
};

export const CIVILIAN_KINDS: VehicleKind[] = ['auto', 'taxi', 'hatch', 'sedan', 'suv', 'hatch', 'taxi', 'sedan', 'auto'];

export interface PoliceLights {
  red: THREE.Mesh;
  blue: THREE.Mesh;
  redMat: THREE.MeshBasicMaterial;
  blueMat: THREE.MeshBasicMaterial;
}

const GLASS = '#22323d';
const TIRE = '#15171a';
const HUB = '#9aa0a6';

/**
 * Builds each vehicle as 2-4 draw calls: one vertex-coloured shaded body
 * (including wheels and bumpers), one glow batch for lamps, the police light
 * bar when needed, and one shared-material blob shadow.
 */
function buildMesh(kind: VehicleKind): { group: THREE.Group; lights?: PoliceLights } {
  const spec = VEHICLE_SPECS[kind];
  const g = new THREE.Group();
  const L = spec.length;
  const W = spec.width;
  const wheelR = kind === 'auto' ? 0.28 : kind === 'van' ? 0.4 : 0.36;
  const body = new MeshBatch();
  const glow = new MeshBatch(true);

  const addWheel = (x: number, z: number, r = wheelR) => {
    body.addCylinder(r, 0.24, x, r, z, TIRE, { rotZ: Math.PI / 2 });
    body.addCylinder(r * 0.45, 0.26, x, r, z, HUB, { rotZ: Math.PI / 2 });
  };

  const lights = (bodyColorY: number, width = W * 0.62) => {
    glow.addBox(0.3, 0.16, 0.08, -width / 2, bodyColorY, L / 2 + 0.01, '#fff1c2');
    glow.addBox(0.3, 0.16, 0.08, width / 2, bodyColorY, L / 2 + 0.01, '#fff1c2');
    glow.addBox(0.28, 0.14, 0.08, -width / 2, bodyColorY, -L / 2 - 0.01, '#ff3d2e');
    glow.addBox(0.28, 0.14, 0.08, width / 2, bodyColorY, -L / 2 - 0.01, '#ff3d2e');
  };

  if (kind === 'auto') {
    const yellow = '#f0c419';
    const green = '#1f8a4c';
    // lower tub
    body.addBox(1.28, 0.62, 2.2, 0, 0.32 + 0.31, -0.1, yellow);
    body.addBox(1.2, 0.24, 1.7, 0, 0.34, -0.3, '#2a2c30'); // floor/seat base
    // seat back and cushion
    body.addBox(1.05, 0.5, 0.16, 0, 0.98, -0.85, '#8c2f2a');
    body.addBox(1.05, 0.14, 0.55, 0, 0.74, -0.55, '#8c2f2a');
    // canopy roof
    body.addBox(1.46, 0.14, 2.35, 0, 1.78, -0.12, green);
    // pillars
    body.addBox(0.08, 1.0, 0.08, -0.68, 1.3, 0.82, green);
    body.addBox(0.08, 1.0, 0.08, 0.68, 1.3, 0.82, green);
    body.addBox(0.08, 1.0, 0.08, -0.68, 1.3, -1.05, green);
    body.addBox(0.08, 1.0, 0.08, 0.68, 1.3, -1.05, green);
    // rear covering
    body.addBox(1.3, 0.72, 0.08, 0, 1.3, -1.12, '#20252a');
    // windshield
    body.addBox(1.2, 0.62, 0.06, 0, 1.32, 0.92, GLASS);
    // handlebar column
    body.addBox(0.1, 0.7, 0.1, 0, 1.05, 0.98, '#2a2c30');
    body.addBox(0.62, 0.08, 0.08, 0, 1.38, 0.98, '#2a2c30');
    addWheel(0, 0.92, 0.27);
    addWheel(-0.62, -0.78, 0.27);
    addWheel(0.62, -0.78, 0.27);
    // headlight / indicator / number plate hint
    glow.addBox(0.26, 0.2, 0.08, 0, 0.95, 1.03, '#fff1c2');
    glow.addBox(0.16, 0.14, 0.08, 0, 1.02, 1.05, '#ff3d2e');
    body.addBox(0.5, 0.14, 0.05, 0, 0.45, 1.12, '#f5f1e6');
  } else {
    const palette: Record<string, string> = {
      taxi: '#191b1f',
      hatch: '#3a8f8f',
      sedan: '#d8d3c6',
      suv: '#ebe7dc',
      van: '#d9c9a5',
      police: '#eeeade',
    };
    const paint = palette[kind];
    const bodyH = kind === 'van' ? 1.25 : kind === 'suv' ? 0.82 : 0.62;
    const cabinH = kind === 'van' ? 0.95 : kind === 'suv' ? 0.86 : 0.6;
    const baseY = wheelR;
    body.addBox(W, bodyH, L, 0, baseY + bodyH / 2, 0, paint);
    if (kind === 'van') {
      // tall van: big box body with cargo section
      body.addBox(W * 0.94, cabinH, L * 0.74, 0, baseY + bodyH + cabinH / 2, -0.35, paint);
      body.addBox(W * 0.86, 0.42, L * 0.68, 0, baseY + bodyH + 0.3, -0.35, GLASS);
      body.addBox(W * 0.86, 0.56, 0.07, 0, baseY + bodyH + 0.42, L * 0.34 - 0.05, GLASS);
    } else {
      const cabLen = L * 0.5;
      const cabZ = kind === 'taxi' || kind === 'sedan' ? -0.12 * L : -0.04 * L;
      body.addBox(W * 0.86, cabinH, cabLen * 0.92, 0, baseY + bodyH + cabinH / 2 - 0.02, cabZ, GLASS);
      body.addBox(W * 0.88, 0.08, cabLen * 0.86, 0, baseY + bodyH + cabinH - 0.02, cabZ, kind === 'taxi' ? '#f0c419' : paint);
    }
    if (kind === 'taxi') {
      // kaali-peeli: yellow roof band + yellow hood
      body.addBox(W * 0.9, 0.1, L * 0.34, 0, baseY + bodyH + 0.01, L * 0.3, '#f0c419');
      body.addBox(0.5, 0.16, 0.24, 0, baseY + bodyH + cabinH + 0.06, -0.1, '#f0c419');
    }
    if (kind === 'police') {
      body.addBox(W + 0.02, 0.26, L * 0.62, 0, baseY + bodyH * 0.55, 0, '#1c4f8a');
    }
    if (kind === 'suv') {
      // roof rails
      body.addBox(0.08, 0.08, L * 0.34, -W * 0.36, baseY + bodyH + cabinH + 0.04, -0.05 * L, '#2b2f33');
      body.addBox(0.08, 0.08, L * 0.34, W * 0.36, baseY + bodyH + cabinH + 0.04, -0.05 * L, '#2b2f33');
    }
    // bumpers
    body.addBox(W * 0.96, 0.16, 0.14, 0, baseY + 0.18, L / 2 + 0.02, '#2a2c30');
    body.addBox(W * 0.96, 0.16, 0.14, 0, baseY + 0.18, -L / 2 - 0.02, '#2a2c30');
    lights(baseY + bodyH * 0.72);
    // wheels
    const wx = W / 2 - 0.04;
    const wz = L * 0.31;
    addWheel(-wx, wz);
    addWheel(wx, wz);
    addWheel(-wx, -wz);
    addWheel(wx, -wz);

    if (kind === 'police') {
      const redMat = new THREE.MeshBasicMaterial({ color: '#ff2a2a' });
      const blueMat = new THREE.MeshBasicMaterial({ color: '#2a5bff' });
      const barY = baseY + bodyH + cabinH + 0.09;
      const lightGeo = new THREE.BoxGeometry(0.5, 0.14, 0.24);
      const red = new THREE.Mesh(lightGeo, redMat);
      red.position.set(-0.3, barY, -0.1);
      const blue = new THREE.Mesh(lightGeo, blueMat);
      blue.position.set(0.3, barY, -0.1);
      g.add(body.build(), glow.build(), red, blue);
      g.add(blobShadow(W * 1.6, L * 1.3));
      return { group: g, lights: { red, blue, redMat, blueMat } };
    }
  }

  g.add(body.build(), glow.build());
  g.add(blobShadow(W * 1.6, L * 1.3));
  return { group: g };
}

export interface VehicleAI {
  from: RoadNode;
  to: RoadNode;
  targetX: number;
  targetZ: number;
  viaX: number;
  viaZ: number;
  viaReached: boolean;
  cruise: number;
}

export class Vehicle {
  readonly id: number;
  readonly kind: VehicleKind;
  readonly spec: VehicleSpec;
  readonly mesh: THREE.Group;
  readonly lights?: PoliceLights;
  x = 0;
  z = 0;
  yaw = 0;
  speed = 0;
  steer = 0;
  driver: 'none' | 'ai' | 'player' | 'police' = 'none';
  hp = 100;
  wrecked = false;
  wreckTimer = 0;
  policePaused = false;
  ai: VehicleAI | null = null;
  private lightPhase = 0;

  constructor(id: number, kind: VehicleKind) {
    this.id = id;
    this.kind = kind;
    this.spec = VEHICLE_SPECS[kind];
    const built = buildMesh(kind);
    this.mesh = built.group;
    this.lights = built.lights;
    // Cruisers start dark (parked cop cars) until the police system lights them.
    if (this.lights) this.animateLights(0, false);
    enableShadows(this.mesh);
  }

  get radius(): number {
    return Math.max(this.spec.width, 2.2) * 0.5 + 0.25;
  }

  forwardX(): number {
    return Math.sin(this.yaw);
  }
  forwardZ(): number {
    return Math.cos(this.yaw);
  }

  syncMesh(): void {
    this.mesh.position.set(this.x, groundHeightAt(this.x, this.z), this.z);
    this.mesh.rotation.y = this.yaw;
    this.mesh.rotation.z = this.driver === 'player' ? -this.steer * 0.025 : 0;
  }

  animateLights(dt: number, active: boolean): void {
    if (!this.lights) return;
    if (!active || this.wrecked) {
      this.lights.redMat.color.set('#5a1414');
      this.lights.blueMat.color.set('#141f5a');
      return;
    }
    this.lightPhase += dt * 9;
    const on = Math.sin(this.lightPhase) > 0;
    this.lights.redMat.color.set(on ? '#ff2a2a' : '#4a0d0d');
    this.lights.blueMat.color.set(on ? '#16235a' : '#2a5bff');
  }
}
