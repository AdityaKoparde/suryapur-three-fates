import * as THREE from 'three';
import { blobShadow, enableShadows, MeshBatch } from './meshUtils';

export type PedState = 'walk' | 'idle' | 'flee' | 'down';

export interface PedLook {
  shirt: string;
  pants: string;
  skin: string;
  hair: string;
  sari?: boolean;
}

const SHIRTS = ['#c94a3d', '#2f8a80', '#e0a13c', '#3e6fa8', '#d96f93', '#6f8f4a', '#eadfca', '#7a4f8a', '#d47b3a', '#38827a'];
const PANTS = ['#2b3442', '#3d3a36', '#4c4438', '#1f2a33', '#e6ddc9', '#5a3f33'];
const SKINS = ['#9a6442', '#a8704a', '#b9875f', '#8a5738', '#c6956d'];
const HAIRS = ['#17120e', '#221913', '#0f0d0c', '#3a2a1e'];

export function randomLook(rnd: () => number): PedLook {
  const idx = (arr: string[]) => arr[Math.floor(rnd() * arr.length) % arr.length];
  return {
    shirt: idx(SHIRTS),
    pants: idx(PANTS),
    skin: idx(SKINS),
    hair: idx(HAIRS),
    sari: rnd() < 0.3,
  };
}

/**
 * Low-poly pedestrian. Two legs, a torso (with head/hair baked in) and two arms
 * are each one vertex-coloured mesh: 6 draw calls per person including shadow.
 */
export class Ped {
  x = 0;
  z = 0;
  yaw = 0;
  speed = 0;
  state: PedState = 'walk';
  timer = 0;
  downTimer = 0;
  threatX = 0;
  threatZ = 0;
  loopBlock = { cx: 0, cz: 0 };
  corner = 0;
  clockwise = true;
  cruise = 1.25;
  readonly group = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private torso = new THREE.Group();
  private phase = 0;

  constructor(look: PedLook) {
    const skin = look.skin;
    const shirt = look.shirt;
    const pants = look.pants;
    const hair = look.hair;
    const shoe = '#1a1714';
    const g = this.group;

    const buildLeg = (grp: THREE.Group, x: number) => {
      grp.position.set(x, 0.8, 0);
      const b = new MeshBatch();
      b.addBox(0.17, 0.8, 0.2, 0, -0.4, 0, look.sari ? shirt : pants);
      b.addBox(0.18, 0.1, 0.26, 0, -0.83, 0.04, shoe);
      grp.add(b.build());
      g.add(grp);
    };
    buildLeg(this.legL, -0.105);
    buildLeg(this.legR, 0.105);

    this.torso = new THREE.Group();
    this.torso.position.set(0, 0.8, 0);
    g.add(this.torso);
    const tb = new MeshBatch();
    tb.addBox(0.4, 0.56, 0.23, 0, 0.31, 0, shirt);
    if (look.sari) {
      // pallu drape across the torso
      tb.addBox(0.2, 0.62, 0.25, -0.08, 0.3, 0, '#e6c15a', { rotZ: 0.22 });
    }
    // neck, head and hair
    tb.addBox(0.12, 0.09, 0.12, 0, 0.62, 0, skin);
    tb.addBox(0.24, 0.26, 0.24, 0, 0.8, 0, skin);
    tb.addBox(0.26, 0.12, 0.26, 0, 0.95, -0.01, hair);
    tb.addBox(0.26, 0.18, 0.07, 0, 0.84, -0.11, hair);
    this.torso.add(tb.build());

    const buildArm = (grp: THREE.Group, x: number) => {
      grp.position.set(x, 0.52, 0);
      const b = new MeshBatch();
      b.addBox(0.12, 0.5, 0.15, 0, -0.24, 0, shirt);
      b.addBox(0.1, 0.12, 0.13, 0, -0.55, 0, skin);
      grp.add(b.build());
      this.torso.add(grp);
    };
    buildArm(this.armL, -0.26);
    buildArm(this.armR, 0.26);

    g.add(blobShadow(0.85, 0.8));
    enableShadows(g);
    this.group.scale.setScalar(0.92 + (look.sari ? -0.03 : 0.02));
  }

  animate(dt: number): void {
    const moving = this.state === 'walk' || this.state === 'flee';
    const mag = Math.min(1.25, this.speed / 1.6);
    if (moving) this.phase += dt * (4 + this.speed * 2.2);
    const swing = moving ? Math.sin(this.phase) * 0.6 * mag : 0;
    const k = 1 - Math.exp(-16 * dt);
    this.legL.rotation.x += (swing - this.legL.rotation.x) * k;
    this.legR.rotation.x += (-swing - this.legR.rotation.x) * k;
    this.armL.rotation.x += (-swing * 0.8 - this.armL.rotation.x) * k;
    this.armR.rotation.x += (swing * 0.8 - this.armR.rotation.x) * k;
    this.torso.position.y = 0.8 + (moving ? Math.abs(Math.sin(this.phase * 2)) * 0.025 * mag : Math.sin(this.timer * 1.5) * 0.01);

    if (this.state === 'down') {
      // tip over sideways, stay on the ground
      this.group.rotation.x += (-Math.PI / 2 - this.group.rotation.x) * (1 - Math.exp(-10 * dt));
    } else {
      this.group.rotation.x += (0 - this.group.rotation.x) * (1 - Math.exp(-10 * dt));
    }
    this.group.rotation.y = this.yaw;
  }
}
