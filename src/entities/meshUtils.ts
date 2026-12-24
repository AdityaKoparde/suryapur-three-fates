import * as THREE from 'three';

let shadowTex: THREE.CanvasTexture | null = null;
let shadowMat: THREE.MeshBasicMaterial | null = null;
const unitPlane = new THREE.PlaneGeometry(1, 1);

function getShadowMaterial(): THREE.MeshBasicMaterial {
  if (shadowMat) return shadowMat;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.32)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  shadowTex = new THREE.CanvasTexture(c);
  shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.85,
  });
  return shadowMat;
}

/**
 * Soft blob shadow so entities sit on the ground without shadow-map cost.
 * All shadows share one material and one unit plane, so each shadow is a single
 * draw call with zero extra texture or geometry memory.
 */
export function blobShadow(w: number, l: number): THREE.Mesh {
  const mesh = new THREE.Mesh(unitPlane, getShadowMaterial());
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.033;
  mesh.scale.set(w, l, 1);
  mesh.renderOrder = 1;
  return mesh;
}

// ---------------------------------------------------------------------------
// Batched vertex-coloured geometry
// ---------------------------------------------------------------------------

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);

const lambertVC = new THREE.MeshLambertMaterial({ vertexColors: true });
const basicVC = new THREE.MeshBasicMaterial({ vertexColors: true });

const _pos = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _nmat = new THREE.Matrix3();
const _col = new THREE.Color();

export type PartColor = string | number;

export interface PartOpts {
  rotX?: number;
  rotY?: number;
  rotZ?: number;
}

/**
 * Collects simple shaded parts and bakes them into ONE mesh with vertex colours
 * and a shared material. A pedestrian drops from ~14 draw calls to 6, a vehicle
 * from ~19 to 3-4. Use one MeshBatch per rigid, animated sub-part (a limb, a
 * body), because the baked mesh can only move as a whole.
 */
export class MeshBatch {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private vOffset = 0;

  constructor(private readonly basic = false) {}

  get count(): number {
    return this.vOffset;
  }

  addBox(w: number, h: number, d: number, x: number, y: number, z: number, color: PartColor, opts?: PartOpts): this {
    return this.append(UNIT_BOX, w, h, d, x, y, z, color, opts);
  }

  addCylinder(radius: number, height: number, x: number, y: number, z: number, color: PartColor, opts?: PartOpts): this {
    return this.append(UNIT_CYL, radius * 2, height, radius * 2, x, y, z, color, opts);
  }

  private append(
    geo: THREE.BufferGeometry,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: PartColor,
    opts?: PartOpts
  ): this {
    _e.set(opts?.rotX ?? 0, opts?.rotY ?? 0, opts?.rotZ ?? 0);
    _q.setFromEuler(_e);
    _p.set(x, y, z);
    _s.set(w, h, d);
    _mat.compose(_p, _q, _s);
    _nmat.getNormalMatrix(_mat);
    _col.set(color);

    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      _pos.fromBufferAttribute(pos, i).applyMatrix4(_mat);
      _nrm.fromBufferAttribute(nrm, i).applyMatrix3(_nmat).normalize();
      this.positions.push(_pos.x, _pos.y, _pos.z);
      this.normals.push(_nrm.x, _nrm.y, _nrm.z);
      this.colors.push(_col.r, _col.g, _col.b);
    }
    const idx = geo.getIndex()!;
    for (let i = 0; i < idx.count; i++) this.indices.push(idx.getX(i) + this.vOffset);
    this.vOffset += pos.count;
    return this;
  }

  build(): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, this.basic ? basicVC : lambertVC);
  }
}

/** Lets shaded meshes in a group cast and receive sun shadows (High preset only). */
export function enableShadows(group: THREE.Object3D): void {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (!mat || Array.isArray(mat) || mat.transparent || (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) return;
    m.castShadow = true;
    m.receiveShadow = true;
  });
}
