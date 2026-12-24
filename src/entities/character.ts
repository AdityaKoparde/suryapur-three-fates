import * as THREE from 'three';
import { LANDMARKS } from '../world/city';
import { blobShadow, enableShadows, MeshBatch } from './meshUtils';

export interface CharacterDef {
  id: 'vicky' | 'meera' | 'dev';
  name: string;
  fullName: string;
  role: string;
  color: string;
  accent: string;
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  heightScale: number;
  startingMoney: number;
  startX: number;
  startZ: number;
  startYaw: number;
  bio: string;
}

export const CHARACTERS: CharacterDef[] = [
  {
    id: 'vicky',
    name: 'VICKY',
    fullName: 'Vikrant "Vicky" Rao',
    role: 'Street Hustler · Dhobi Lane',
    color: '#f2a43a',
    accent: '#ffb84d',
    skin: '#a8704a',
    hair: '#17120e',
    shirt: '#1f9b93',
    pants: '#2a3442',
    heightScale: 0.97,
    startingMoney: 5200,
    startX: LANDMARKS.vickyStart.x,
    startZ: LANDMARKS.vickyStart.z,
    startYaw: Math.PI,
    bio: 'Runs hafta collections for Kaka and drives the streets like he owns them.',
  },
  {
    id: 'meera',
    name: 'MEERA',
    fullName: 'Meera Iyer',
    role: 'Ex-Inspector · Old Market',
    color: '#e05a6b',
    accent: '#ff7b8a',
    skin: '#9a6442',
    hair: '#120e0c',
    shirt: '#3b3f4a',
    pants: '#1d2129',
    heightScale: 0.94,
    startingMoney: 8400,
    startX: LANDMARKS.meeraStart.x,
    startZ: LANDMARKS.meeraStart.z,
    startYaw: Math.PI,
    bio: 'Dismissed for asking the wrong questions. She is still asking them.',
  },
  {
    id: 'dev',
    name: 'DEV',
    fullName: 'Dev Kaul',
    role: 'Security Analyst · Kalpana Park',
    color: '#4f8fd8',
    accent: '#7bb4f2',
    skin: '#b9875f',
    hair: '#1b1512',
    shirt: '#c9c2b4',
    pants: '#2c3a4a',
    heightScale: 1.02,
    startingMoney: 11600,
    startX: LANDMARKS.devStart.x,
    startZ: LANDMARKS.devStart.z,
    startYaw: Math.PI,
    bio: 'Found the shell accounts. Now someone wants his hard drive back.',
  },
];

/**
 * Player / story character rig. Each rigid part (legs, torso with head, arms,
 * gun) is baked into ONE vertex-coloured mesh, so the whole character costs 7
 * draw calls instead of ~20.
 */
export class CharacterRig {
  readonly group = new THREE.Group();
  readonly def: CharacterDef;
  readonly gun: THREE.Mesh;
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private torso = new THREE.Group();
  private phase = 0;
  private idleT = 0;
  private aimBlend = 0;

  constructor(def: CharacterDef) {
    this.def = def;
    const g = this.group;
    const skin = def.skin;
    const hair = def.hair;
    const shirt = def.shirt;
    const pants = def.pants;
    const shoe = '#1a1714';

    const buildLeg = (grp: THREE.Group, x: number) => {
      grp.position.set(x, 0.86, 0);
      const b = new MeshBatch();
      b.addBox(0.19, 0.82, 0.22, 0, -0.41, 0, pants);
      b.addBox(0.2, 0.12, 0.3, 0, -0.86, 0.04, shoe);
      grp.add(b.build());
      g.add(grp);
    };
    buildLeg(this.legL, -0.12);
    buildLeg(this.legR, 0.12);

    this.torso.position.set(0, 0.86, 0);
    g.add(this.torso);
    const tb = new MeshBatch();
    tb.addBox(0.46, 0.62, 0.26, 0, 0.34, 0, shirt);
    // belt / jacket accent
    tb.addBox(0.47, 0.09, 0.27, 0, 0.06, 0, '#1a1c20');
    if (def.id === 'vicky') {
      tb.addBox(0.2, 0.35, 0.02, 0, 0.36, 0.14, '#f0c14b'); // open shirt pattern
    } else if (def.id === 'meera') {
      tb.addBox(0.48, 0.2, 0.28, 0, 0.2, 0, '#6b6f5a'); // jacket
    } else {
      tb.addBox(0.3, 0.12, 0.02, 0, 0.42, 0.14, '#2f6f8f'); // hoodie logo
    }
    // neck, head and hair (baked into the torso; the head never turns on its own)
    tb.addBox(0.14, 0.1, 0.14, 0, 0.69, 0, skin);
    tb.addBox(0.27, 0.29, 0.27, 0, 0.88, 0, skin);
    if (def.id === 'meera') {
      tb.addBox(0.29, 0.16, 0.29, 0, 1.0, -0.01, hair);
      tb.addBox(0.3, 0.22, 0.12, 0, 0.86, -0.13, hair);
      tb.addBox(0.18, 0.18, 0.2, 0, 0.96, -0.17, hair); // bun
    } else {
      tb.addBox(0.29, 0.13, 0.29, 0, 1.02, 0, hair);
      tb.addBox(0.29, 0.18, 0.08, 0, 0.91, -0.12, hair);
    }
    if (def.id === 'dev') {
      // glasses
      tb.addBox(0.22, 0.045, 0.02, 0, 0.9, 0.14, '#1b1e22');
      tb.addBox(0.07, 0.06, 0.02, -0.065, 0.9, 0.145, '#9ed8e8');
      tb.addBox(0.07, 0.06, 0.02, 0.065, 0.9, 0.145, '#9ed8e8');
    }
    this.torso.add(tb.build());

    const buildArm = (grp: THREE.Group, x: number) => {
      grp.position.set(x, 0.6, 0);
      const b = new MeshBatch();
      b.addBox(0.14, 0.56, 0.17, 0, -0.27, 0, shirt);
      b.addBox(0.125, 0.13, 0.15, 0, -0.61, 0, skin);
      grp.add(b.build());
      this.torso.add(grp);
    };
    buildArm(this.armL, -0.3);
    buildArm(this.armR, 0.3);

    // gun in right hand (visible while aiming)
    const gb = new MeshBatch();
    gb.addBox(0.07, 0.2, 0.09, 0, -0.68, 0.08, '#1c1e22');
    gb.addBox(0.06, 0.08, 0.26, 0, -0.79, 0.1, '#2a2d33');
    const gun = gb.build();
    gun.visible = false;
    this.armR.add(gun);
    this.gun = gun;

    this.group.scale.setScalar(def.heightScale);
    const shadow = blobShadow(1.0, 0.9);
    shadow.position.y = 0.012;
    this.group.add(shadow);
    enableShadows(g);
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  setPosition(x: number, y: number, z: number, yaw: number): void {
    this.group.position.set(x, y, z);
    this.group.rotation.y = yaw;
  }

  /**
   * Procedural animation. `speed` is ground speed in m/s; `aiming` raises the
   * arms and gun; `airborne` tucks the legs. Everything eases back to rest.
   */
  animate(dt: number, speed: number, aiming: boolean, airborne: boolean, punch = 0): void {
    const moving = speed > 0.25;
    const mag = Math.min(1, speed / 4.2);
    if (moving) this.phase += dt * (4.2 + speed * 1.45);
    this.idleT += dt;
    const swing = moving && !airborne ? Math.sin(this.phase) * 0.62 * mag : 0;
    const legTargetL = airborne ? 0.35 : swing;
    const legTargetR = airborne ? -0.25 : -swing;
    const k = 1 - Math.exp(-18 * dt);
    this.legL.rotation.x += (legTargetL - this.legL.rotation.x) * k;
    this.legR.rotation.x += (legTargetR - this.legR.rotation.x) * k;

    this.aimBlend += ((aiming ? 1 : 0) - this.aimBlend) * (1 - Math.exp(-16 * dt));
    const armSwing = moving && !airborne ? -swing * 0.8 : 0;
    // Melee: a quick jab with the right arm, no gun shown.
    const punchSwing = punch > 0 ? Math.sin(Math.min(1, punch) * Math.PI) : 0;
    const armLTarget = aiming ? -1.15 * this.aimBlend + armSwing * (1 - this.aimBlend) : armSwing - 0.55 * punchSwing;
    const armRTarget = aiming ? -1.42 * this.aimBlend : -armSwing - 1.95 * punchSwing;
    this.armL.rotation.x += (armLTarget - this.armL.rotation.x) * k;
    this.armR.rotation.x += (armRTarget - this.armR.rotation.x) * k;
    this.armL.rotation.z = 0.08 + 0.25 * this.aimBlend;
    this.armR.rotation.z = -0.08 - 0.12 * this.aimBlend;
    this.gun.visible = this.aimBlend > 0.35;

    // subtle breathing and bounce
    const bob = moving ? Math.abs(Math.sin(this.phase * 2)) * 0.035 * mag : Math.sin(this.idleT * 1.8) * 0.012;
    this.torso.position.y = 0.86 + bob;
    this.torso.rotation.x = moving ? 0.07 * mag : 0.01;
    this.group.rotation.z = 0;
  }
}

/** Mouth/chest world height used for aiming and camera. */
export const CHAR_EYE_HEIGHT = 1.55;
