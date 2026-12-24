import * as THREE from 'three';
import { MeshBatch } from '../entities/meshUtils';
import { type AABB, BLOCK_CENTERS, BLOCK_HALF, ROAD_LINES, SIDEWALK_Y, ROAD_Y } from './nav';

export interface Landmark {
  x: number;
  z: number;
}

/** Every mission / spawn point is here. Points sit on sidewalks or open plazas. */
export const LANDMARKS = {
  vickyStart: { x: -68.5, z: -25.5 },
  meeraStart: { x: 30, z: -50.5 },
  devStart: { x: 90, z: -66.5 },
  kakaGarage: { x: -68, z: -30 },
  shopChai: { x: -90, z: -68 },
  shopPaan: { x: -30, z: -68 },
  shopAuto: { x: -112.5, z: -30 },
  meeraSafehouse: { x: 30, z: -52 },
  bazarContact: { x: -30, z: 8 },
  cctv: { x: -8, z: -30 },
  burnedSuv: { x: -112.5, z: 90 },
  kalpanaStart: { x: 90, z: -68 },
  kalpanaTerminal: { x: 90, z: -75 },
  docksGate: { x: 68, z: 90 },
  docksVault: { x: 82, z: 105 },
  docksOffice: { x: 98, z: 105 },
  docksStagingA: { x: 68.5, z: 85 },
  docksStagingB: { x: 68.5, z: 91 },
  docksStagingC: { x: 68.5, z: 97 },
  docksVan: { x: 60, z: 88 },
  promenadeEnd: { x: -130.5, z: 30 },
  hospital: { x: 30, z: -68 },
  vickyAuto: { x: -60, z: -34 },
  meeraCar: { x: 30, z: -60 },
} as const;

export type BlockTheme = 'low' | 'mid' | 'market' | 'tech' | 'docks' | 'civic' | 'park';

export interface BlockInfo {
  cx: number;
  cz: number;
  col: number;
  row: number;
  theme: BlockTheme;
}

export interface CityData {
  colliders: AABB[];
  blocks: BlockInfo[];
  sun: THREE.DirectionalLight;
  /** High-preset extras (clouds). Hidden unless quality is High. */
  extras: THREE.Group;
}

const THEMES: BlockTheme[][] = [
  // col 0, 1, 2, 3 for z = -90, -30, 30, 90
  ['low', 'mid', 'civic', 'tech'],
  ['low', 'market', 'mid', 'tech'],
  ['low', 'market', 'mid', 'docks'],
  ['low', 'mid', 'park', 'docks'],
];

export function districtAt(x: number, z: number): string {
  if (x < -126) return 'Marine Promenade';
  if (x < -58) return 'Dhobi Lane';
  if (x < 2) return z < 0 ? 'Old Market' : 'Surya Bazar';
  if (x < 58) return 'Navi Heights';
  return z < 0 ? 'Kalpana Tech Park' : 'Seth Docks';
}

/** Fast path for the 4x4 block grid: centres sit at -90, -30, 30, 90 on both axes. */
export function groundHeightAt(x: number, z: number): number {
  if (x >= -137 && x <= -126 && Math.abs(z) <= 148) return SIDEWALK_Y; // promenade
  if (x < -114 || x > 114 || z < -114 || z > 114) return ROAD_Y;
  const nx = Math.round((x + 90) / 60) * 60 - 90;
  if (Math.abs(x - nx) > BLOCK_HALF) return ROAD_Y;
  const nz = Math.round((z + 90) / 60) * 60 - 90;
  return Math.abs(z - nz) <= BLOCK_HALF ? SIDEWALK_Y : ROAD_Y;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + Math.round(255 * amt)));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + Math.round(255 * amt)));
  const b = Math.max(0, Math.min(255, (n & 255) + Math.round(255 * amt)));
  return `rgb(${r},${g},${b})`;
}

function freeze(mesh: THREE.Mesh): void {
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
}



interface TextOpts {
  bg: string;
  fg: string;
  accent?: string;
  w?: number;
  h?: number;
}

const textCache = new Map<string, THREE.CanvasTexture>();

function textTexture(lines: string[], opts: TextOpts): THREE.CanvasTexture {
  const key = JSON.stringify([lines, opts]);
  const cached = textCache.get(key);
  if (cached) return cached;
  const W = opts.w ?? 512;
  const H = opts.h ?? 192;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = opts.bg;
  g.fillRect(0, 0, W, H);
  if (opts.accent) {
    g.fillStyle = opts.accent;
    g.fillRect(0, H - 14, W, 14);
    g.fillRect(0, 0, 14, H);
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const mainSize = Math.min(68, Math.floor((W - 60) / Math.max(6, lines[0].length) * 1.55));
  lines.forEach((line, i) => {
    const size = i === 0 ? mainSize : Math.floor(mainSize * 0.48);
    g.font = `900 ${size}px Arial, Helvetica, sans-serif`;
    g.fillStyle = opts.fg;
    const y = lines.length === 1 ? H / 2 : H / 2 + (i === 0 ? -size * 0.36 : size * 0.72);
    g.fillText(line, W / 2, y);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textCache.set(key, tex);
  return tex;
}

function facadeBase(base: string, style: 'balcony' | 'windows' | 'glass' | 'warehouse', seed: number, detail = false): THREE.CanvasTexture {
  const rnd = mulberry32(seed);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.scale(2, 2); // drawn in 128-space on a 256px canvas: crisp on every preset
  g.fillStyle = base;
  g.fillRect(0, 0, 128, 128);

  if (style === 'glass') {
    g.fillStyle = shade(base, 0.14);
    g.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 4; col++) {
        const lit = rnd();
        g.fillStyle = lit > 0.82 ? '#ffe0a3' : lit > 0.45 ? '#9fc3d6' : '#6d9ab3';
        g.globalAlpha = 0.85;
        g.fillRect(col * 32 + 3, row * 16 + 3, 26, 11);
        g.globalAlpha = 1;
      }
    }
    g.strokeStyle = shade(base, 0.3);
    g.lineWidth = 2;
    for (let col = 0; col <= 4; col++) {
      g.beginPath();
      g.moveTo(col * 32, 0);
      g.lineTo(col * 32, 128);
      g.stroke();
    }
    for (let row = 0; row <= 8; row++) {
      g.beginPath();
      g.moveTo(0, row * 16);
      g.lineTo(128, row * 16);
      g.stroke();
    }
  } else if (style === 'warehouse') {
    g.fillStyle = shade(base, -0.08);
    for (let x = 0; x < 128; x += 8) g.fillRect(x, 0, 3, 128);
    g.fillStyle = shade(base, -0.25);
    g.fillRect(0, 100, 128, 10);
    g.fillRect(0, 8, 128, 6);
  } else {
    const floors = 4;
    const cols = 4;
    const fh = 128 / floors;
    const cw = 128 / cols;
    for (let f = 0; f < floors; f++) {
      g.fillStyle = shade(base, -0.1);
      g.fillRect(0, f * fh + fh - 5, 128, 5);
      if (style === 'balcony') {
        g.fillStyle = shade(base, -0.2);
        g.fillRect(0, f * fh + fh - 14, 128, 4);
        for (let x = 0; x < 128; x += 8) g.fillRect(x, f * fh + fh - 14, 2, 10);
      }
      for (let col = 0; col < cols; col++) {
        const lit = rnd() > 0.8;
        g.fillStyle = lit ? '#ffd98f' : shade(base, -0.42);
        g.fillRect(col * cw + 8, f * fh + 10, cw - 20, fh - 32);
        g.fillStyle = shade(base, 0.18);
        g.fillRect(col * cw + 6, f * fh + fh - 21, cw - 16, 3);
      }
    }
    if (detail) {
      // High preset: extra facade detail (AC units and ledge shadows under some windows).
      for (let f = 0; f < floors; f++) {
        for (let col = 0; col < cols; col++) {
          if (rnd() > 0.68) {
            g.fillStyle = '#cfc8b8';
            g.fillRect(col * cw + cw - 21, f * fh + fh - 13, 11, 8);
            g.fillStyle = shade(base, -0.32);
            g.fillRect(col * cw + cw - 21, f * fh + fh - 13, 11, 2);
          }
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------------------
// city build
// ---------------------------------------------------------------------------

export function buildCity(scene: THREE.Scene, rich = false): CityData {
  const colliders: AABB[] = [];
  const blocks: BlockInfo[] = [];

  // Every plain coloured static box (roofs, stalls, poles, props, banners) is
  // merged into two vertex-coloured meshes, so all of them cost 2 draw calls
  // instead of one per box.
  const boxGeo = new THREE.BoxGeometry(1, 1, 1); // shared by all textured buildings
  const boxBatch = new MeshBatch();
  const glowBatch = new MeshBatch(true);
  const addBox = (
    _parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: string | number,
    opts: { basic?: boolean; rotY?: number } = {}
  ): null => {
    (opts.basic ? glowBatch : boxBatch).addBox(w, h, d, x, y, z, color, { rotY: opts.rotY ?? 0 });
    return null;
  };

  // --- Sky dome (golden hour) ------------------------------------------------
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(430, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color('#5177ad') },
        horizonColor: { value: new THREE.Color('#ffd3a2') },
        sunColor: { value: new THREE.Color('#fff1d0') },
        sunDir: { value: new THREE.Vector3(-0.62, 0.32, -0.72).normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 sunColor; uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = pow(clamp(d.y, 0.0, 1.0), 0.55);
          vec3 col = mix(horizonColor, topColor, h);
          float s = max(dot(d, sunDir), 0.0);
          col += sunColor * (pow(s, 350.0) * 1.4 + pow(s, 12.0) * 0.28);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  sky.renderOrder = -10;
  scene.add(sky);

  scene.fog = new THREE.Fog('#f2c69c', 90, 330);
  scene.background = new THREE.Color('#f2c69c');

  // --- Lights ---------------------------------------------------------------
  const hemi = new THREE.HemisphereLight('#ffe9cf', '#7c6a56', 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffdcb0', 2.0);
  sun.position.set(-90, 80, -70);
  // Real sun shadows are a High-preset extra; Low/Medium rely on blob shadows only.
  sun.castShadow = rich;
  sun.shadow.mapSize.set(2048, 2048);
  const shadowCam = sun.shadow.camera;
  shadowCam.left = -70;
  shadowCam.right = 70;
  shadowCam.top = 70;
  shadowCam.bottom = -70;
  shadowCam.near = 20;
  shadowCam.far = 320;
  shadowCam.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  scene.add(sun.target);
  const fill = new THREE.DirectionalLight('#9db6d6', 0.35);
  fill.position.set(70, 40, 90);
  scene.add(fill);

  // --- Ground, asphalt, ocean ------------------------------------------------
  const earth = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 900),
    new THREE.MeshLambertMaterial({ color: '#7c8a68' })
  );
  earth.rotation.x = -Math.PI / 2;
  earth.position.y = -0.02;
  earth.receiveShadow = true;
  scene.add(earth);
  freeze(earth);

  const asphalt = new THREE.Mesh(
    new THREE.PlaneGeometry(285, 296),
    new THREE.MeshLambertMaterial({ color: '#3b3f45' })
  );
  asphalt.rotation.x = -Math.PI / 2;
  asphalt.position.set(5.5, ROAD_Y, 0);
  asphalt.receiveShadow = true;
  scene.add(asphalt);
  freeze(asphalt);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(420, 720),
    new THREE.MeshLambertMaterial({ color: '#2f8fa3' })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(-347, 0.035, 0);
  scene.add(water);
  freeze(water);

  const foam = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 296),
    new THREE.MeshBasicMaterial({ color: '#bfe6e6' })
  );
  foam.rotation.x = -Math.PI / 2;
  foam.position.set(-137.7, 0.05, 0);
  scene.add(foam);
  freeze(foam);

  // --- Shared materials --------------------------------------------------------
  const sidewalkMat = new THREE.MeshLambertMaterial({ color: '#c9c0ad' });
  const innerMat = new THREE.MeshLambertMaterial({ color: '#b9ad96' });
  const parkMat = new THREE.MeshLambertMaterial({ color: '#6f9b5a' });
  const poleMat = new THREE.MeshLambertMaterial({ color: '#2d3035' });
  const lampMat = new THREE.MeshBasicMaterial({ color: '#ffe6ae' });
  const trunkMat = new THREE.MeshLambertMaterial({ color: '#6b4a35' });
  const leafMat = new THREE.MeshLambertMaterial({ color: '#4f8a4a' });
  const whiteMat = new THREE.MeshBasicMaterial({ color: '#e9e2cf' });
  const darkMat = new THREE.MeshLambertMaterial({ color: '#2b2f33' });

  // instancing collectors
  const dashMats: THREE.Matrix4[] = [];
  const zebraMats: THREE.Matrix4[] = [];
  const treeMats: Array<{ x: number; y: number; z: number; s: number; color: THREE.Color }> = [];
  const palmTrunkMats: THREE.Matrix4[] = [];
  const palmLeafMats: THREE.Matrix4[] = [];
  const poleMats: THREE.Matrix4[] = [];
  const lampMats: THREE.Matrix4[] = [];
  const railPostMats: THREE.Matrix4[] = [];
  const backdropMats: Array<{ m: THREE.Matrix4; c: THREE.Color }> = [];

  const dummy = new THREE.Object3D();

  // --- High-preset extras: low-poly clouds (hidden unless quality is High) --------------
  const extras = new THREE.Group();
  {
    const cloudMat = new THREE.MeshLambertMaterial({ color: '#ffe3c8', emissive: '#ff9d6b', emissiveIntensity: 0.35, fog: false });
    const cloudGeo = new THREE.IcosahedronGeometry(1, 1);
    const cloudRng = mulberry32(4411);
    const puffs: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
    for (let c = 0; c < 12; c++) {
      const cx = (cloudRng() - 0.5) * 500;
      const cz = (cloudRng() - 0.5) * 500;
      const cy = 95 + cloudRng() * 55;
      for (let k = 0; k < 5; k++) {
        puffs.push({
          x: cx + (cloudRng() - 0.5) * 34,
          y: cy + (cloudRng() - 0.5) * 5,
          z: cz + (cloudRng() - 0.5) * 22,
          sx: 12 + cloudRng() * 14,
          sy: 3.2 + cloudRng() * 2.6,
          sz: 8 + cloudRng() * 8,
        });
      }
    }
    const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, puffs.length);
    puffs.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, i * 0.7, 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      clouds.setMatrixAt(i, dummy.matrix);
    });
    clouds.instanceMatrix.needsUpdate = true;
    clouds.frustumCulled = false;
    extras.add(clouds);
  }
  extras.visible = rich;
  scene.add(extras);

  // --- Sidewalk slabs & block themes --------------------------------------------
  const rng = mulberry32(20261223);
  const billboards: Array<{ x: number; y: number; z: number; lines: string[]; bg: string; fg: string; accent: string }> = [];

  const addCollider = (x: number, z: number, w: number, d: number, h: number) => {
    colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, height: h });
  };

  const facadeCache = new Map<string, THREE.CanvasTexture>();
  const addBuilding = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    baseColor: string,
    style: 'balcony' | 'windows' | 'glass' | 'warehouse',
    seed: number
  ) => {
    const cacheKey = `${baseColor}|${style}`;
    let baseTex = facadeCache.get(cacheKey);
    if (!baseTex) {
      baseTex = facadeBase(baseColor, style, seed + 17, rich);
      facadeCache.set(cacheKey, baseTex);
    }
    const tex = baseTex.clone();
    tex.needsUpdate = true;
    if (style === 'glass') tex.repeat.set(Math.max(1, Math.round(w / 2.6)), Math.max(1, Math.round(h / 3.2)));
    else if (style === 'warehouse') tex.repeat.set(Math.max(1, Math.round(w / 6)), 1);
    else tex.repeat.set(Math.max(1, Math.round(w / 3.6)), Math.max(1, Math.round(h / 3.4)));
    const mat = new THREE.MeshLambertMaterial({ map: tex });
    const mesh = new THREE.Mesh(boxGeo, mat);
    mesh.position.set(x, SIDEWALK_Y + h / 2, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    freeze(mesh);
    addCollider(x, z, w, d, h);
    // Simple parapet roof so rooftops read as solid from low angles.
    addBox(scene, w + 0.3, 0.35, d + 0.3, x, SIDEWALK_Y + h + 0.17, z, shade(baseColor, -0.3));
    return SIDEWALK_Y + h;
  };

  const lowPalette = ['#e6c49a', '#d99a72', '#c97b63', '#e3b08a', '#d8c07a', '#b9d0c4', '#e7a3a0', '#f0d9b5', '#caa36a', '#a8c3b5'];
  const midPalette = ['#d8b892', '#c98f74', '#b9a68a', '#d7c3a0', '#93a9b0', '#c9a88a', '#cfb59a'];
  const techPalette = ['#35617d', '#2f6b74', '#3d5c86'];
  const dockPalette = ['#8a5a4a', '#5f7280', '#7b6f5a'];
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];

  // promenade slab
  const promenade = new THREE.Mesh(new THREE.BoxGeometry(11, SIDEWALK_Y, 296), sidewalkMat);
  promenade.position.set(-131.5, SIDEWALK_Y / 2, 0);
  promenade.receiveShadow = true;
  scene.add(promenade);
  freeze(promenade);

  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      const cx = BLOCK_CENTERS[col];
      const cz = BLOCK_CENTERS[row];
      const theme = THEMES[row][col];
      blocks.push({ cx, cz, col, row, theme });

      const slab = new THREE.Mesh(new THREE.BoxGeometry(48, SIDEWALK_Y, 48), sidewalkMat);
      slab.position.set(cx, SIDEWALK_Y / 2, cz);
      slab.receiveShadow = true;
      scene.add(slab);
      freeze(slab);

      if (theme !== 'park') {
        const inner = new THREE.Mesh(new THREE.BoxGeometry(39, 0.04, 39), innerMat);
        inner.position.set(cx, SIDEWALK_Y + 0.02, cz);
        inner.receiveShadow = true;
        scene.add(inner);
        freeze(inner);
      }

      if (theme === 'low') {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const w = 11 + rng() * 3.2;
            const d = 11 + rng() * 3.2;
            const h = 7 + Math.floor(rng() * 3) * 3.2;
            addBuilding(cx + sx * 10.6, cz + sz * 10.6, w, d, h, pick(lowPalette), rng() > 0.5 ? 'balcony' : 'windows', Math.floor(rng() * 1000));
          }
        }
      } else if (theme === 'mid') {
        addBuilding(cx, cz - 8.4, 26, 15, 17 + Math.floor(rng() * 4) * 3, pick(midPalette), 'windows', Math.floor(rng() * 1000));
        addBuilding(cx - 7, cz + 11.4, 14, 11, 11 + Math.floor(rng() * 3) * 2.6, pick(midPalette), 'balcony', Math.floor(rng() * 1000));
        addBuilding(cx + 10.5, cz + 11.4, 11, 11, 9 + Math.floor(rng() * 3) * 2.4, pick(midPalette), 'windows', Math.floor(rng() * 1000));
      } else if (theme === 'market') {
        const top = addBuilding(cx, cz - 12.5, 29, 10, 11 + Math.floor(rng() * 2) * 2.6, pick(midPalette), 'balcony', Math.floor(rng() * 1000));
        // market stalls in the open half of the block
        const stallColors = ['#d94f3d', '#e48f2c', '#2f8a80', '#d6a12a'];
        for (let i = 0; i < 4; i++) {
          const sx = cx + (i < 2 ? -11 + i * 5.6 : 6 + (i - 2) * 5.6);
          const sz = cz + 8 + (i % 2) * 6;
          const color = stallColors[i % stallColors.length];
          addBox(scene, 3.4, 1.0, 2.2, sx, SIDEWALK_Y + 0.5, sz, '#8a6a4a');
          addBox(scene, 3.8, 0.18, 2.7, sx, SIDEWALK_Y + 2.35, sz, color);
          addBox(scene, 0.12, 2.3, 0.12, sx - 1.6, SIDEWALK_Y + 1.15, sz - 1.0, '#5a4632');
          addBox(scene, 0.12, 2.3, 0.12, sx + 1.6, SIDEWALK_Y + 1.15, sz - 1.0, '#5a4632');
          addBox(scene, 0.12, 2.3, 0.12, sx - 1.6, SIDEWALK_Y + 1.15, sz + 1.0, '#5a4632');
          addBox(scene, 0.12, 2.3, 0.12, sx + 1.6, SIDEWALK_Y + 1.15, sz + 1.0, '#5a4632');
          addBox(scene, 2.6, 0.5, 1.2, sx, SIDEWALK_Y + 1.35, sz, pick(['#e0a13c', '#c8553d', '#4d8f7a']));
          addCollider(sx, sz, 3.6, 2.4, 2.4);
        }
        if (cz === -30) {
          billboards.push({ x: cx, y: top + 3.4, z: cz - 12.5, lines: ['SETH SKYLINES', 'OWN YOUR SKY'], bg: '#1f2a33', fg: '#ffd27a', accent: '#d98a2b' });
        } else {
          billboards.push({ x: cx, y: top + 3.4, z: cz - 12.5, lines: ['SHARMA CHAI', 'GARAM GARAM!'], bg: '#7c1f16', fg: '#ffe9c7', accent: '#f2a43a' });
        }
      } else if (theme === 'tech') {
        const top = addBuilding(cx, cz - 4, 24, 22, 40 + Math.floor(rng() * 4) * 5, techPalette[(col + row) % techPalette.length], 'glass', 5);
        // entrance canopy + sign
        addBox(scene, 11, 0.4, 3.2, cx, SIDEWALK_Y + 3.6, cz + 8.4, '#d8d4c8');
        addBox(scene, 0.3, 3.6, 0.3, cx - 5, SIDEWALK_Y + 1.8, cz + 9.6, '#9a9a94');
        addBox(scene, 0.3, 3.6, 0.3, cx + 5, SIDEWALK_Y + 1.8, cz + 9.6, '#9a9a94');
        const signTex = textTexture(['KALPANA INFOTECH'], { bg: '#0f2a33', fg: '#a8e6e2', accent: '#2aa7a0', w: 640, h: 120 });
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(13, 2.4), new THREE.MeshBasicMaterial({ map: signTex }));
        sign.position.set(cx, SIDEWALK_Y + 6.4, cz + 7.06);
        scene.add(sign);
        freeze(sign);
        // planters on the plaza
        for (const px of [-8, 8]) {
          addBox(scene, 2.6, 0.7, 2.6, cx + px, SIDEWALK_Y + 0.35, cz + 13.5, '#8a8577');
          addBox(scene, 2.0, 0.8, 2.0, cx + px, SIDEWALK_Y + 1.0, cz + 13.5, '#5a8f4c');
          addCollider(cx + px, cz + 13.5, 2.6, 2.6, 1.4);
        }
        if (cz === -90) {
          billboards.push({ x: cx - 1, y: top + 3.6, z: cz - 5, lines: ['KALPANA INFOTECH', "BUILD WHAT'S NEXT"], bg: '#0c2733', fg: '#d6f5f2', accent: '#2aa7a0' });
        }
      } else if (theme === 'docks') {
        const top = addBuilding(cx, cz - 3, 26, 22, 10, dockPalette[(col + row) % dockPalette.length], 'warehouse', 9);
        const containerColors = ['#c0563c', '#3b7a8c', '#d19a32', '#6f7f4a'];
        const containers: Array<[number, number, number]> = [
          [cx - 17, cz - 11, 0],
          [cx - 17, cz - 5, 1],
          [cx + 17, cz - 12, 2],
          [cx + 17, cz + 4, 3],
        ];
        containers.forEach(([x, z, ci]) => {
          addBox(scene, 4.2, 2.6, 2.5, x, SIDEWALK_Y + 1.3, z, containerColors[ci % 4]);
          addBox(scene, 4.4, 0.15, 2.7, x, SIDEWALK_Y + 2.68, z, shade(containerColors[ci % 4], -0.25));
          addCollider(x, z, 4.2, 2.5, 2.6);
        });
        // crane silhouette
        if (cx === 90 && cz === 90) {
          addBox(scene, 0.7, 26, 0.7, cx + 18, SIDEWALK_Y + 13, cz - 16, '#d9a13b');
          addBox(scene, 22, 0.6, 0.6, cx + 8, SIDEWALK_Y + 25, cz - 16, '#d9a13b');
          addBox(scene, 0.2, 6, 0.2, cx - 2, SIDEWALK_Y + 22, cz - 16, '#3a3a3a');
          addBox(scene, 2.0, 1.4, 2.0, cx - 2, SIDEWALK_Y + 18.4, cz - 16, '#c0563c');
        }
        const dockSign = textTexture(['SETH DOCKS'], { bg: '#1c2228', fg: '#f2c14e', accent: '#b54a32', w: 640, h: 140 });
        const s = new THREE.Mesh(new THREE.PlaneGeometry(14, 3), new THREE.MeshBasicMaterial({ map: dockSign }));
        s.position.set(cx, SIDEWALK_Y + 8.0, cz + 8.06);
        scene.add(s);
        freeze(s);
        if (cx === 90 && cz === 90) {
          billboards.push({ x: cx + 2, y: top + 3.5, z: cz - 3, lines: ['SETH DOCKS', 'PRIVATE PROPERTY'], bg: '#221d18', fg: '#f6cf7a', accent: '#b54a32' });
        }
      } else if (theme === 'civic') {
        const top = addBuilding(cx, cz - 6, 32, 18, 9, '#e8d8bd', 'windows', 12);
        const tex = textTexture(['SURYAPUR GENERAL'], { bg: '#f4efe2', fg: '#9c2b24', accent: '#c0392b', w: 720, h: 130 });
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 2.9), new THREE.MeshBasicMaterial({ map: tex }));
        sign.position.set(cx, SIDEWALK_Y + 7.0, cz + 3.06);
        scene.add(sign);
        freeze(sign);
        addBox(scene, 9, 0.35, 3.4, cx, SIDEWALK_Y + 3.4, cz + 4.8, '#f4efe2');
        addBox(scene, 0.3, 3.4, 0.3, cx - 4.2, SIDEWALK_Y + 1.7, cz + 6.2, '#b7b3a8');
        addBox(scene, 0.3, 3.4, 0.3, cx + 4.2, SIDEWALK_Y + 1.7, cz + 6.2, '#b7b3a8');
        billboards.push({ x: cx, y: top + 3.2, z: cz - 6, lines: ['SURYAPUR GENERAL', '24 HOUR EMERGENCY'], bg: '#f4efe2', fg: '#9c2b24', accent: '#c0392b' });
      } else if (theme === 'park') {
        const lawn = new THREE.Mesh(new THREE.BoxGeometry(39, 0.08, 39), parkMat);
        lawn.position.set(cx, SIDEWALK_Y + 0.04, cz);
        lawn.receiveShadow = true;
        scene.add(lawn);
        freeze(lawn);
        // paths
        addBox(scene, 3, 0.1, 39, cx, SIDEWALK_Y + 0.09, cz, '#d6c8ae');
        addBox(scene, 39, 0.1, 3, cx, SIDEWALK_Y + 0.09, cz, '#d6c8ae');
        // fountain
        const fountainMat = new THREE.MeshLambertMaterial({ color: '#c7bfae' });
        const basin = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.0, 0.9, 14), fountainMat);
        basin.position.set(cx, SIDEWALK_Y + 0.45, cz);
        scene.add(basin);
        freeze(basin);
        const pool = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 0.08, 14), new THREE.MeshLambertMaterial({ color: '#49a6bd' }));
        pool.position.set(cx, SIDEWALK_Y + 0.9, cz);
        scene.add(pool);
        freeze(pool);
        const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 1.8, 8), fountainMat);
        spout.position.set(cx, SIDEWALK_Y + 1.6, cz);
        scene.add(spout);
        freeze(spout);
        addCollider(cx, cz, 7.4, 7.4, 1.2);
        for (const [bx, bz] of [[-8, 10], [8, 10], [-8, -10], [8, -10]] as Array<[number, number]>) {
          addBox(scene, 2.4, 0.12, 0.6, cx + bx, SIDEWALK_Y + 0.55, cz + bz, '#8a5a3c');
          addBox(scene, 2.4, 0.5, 0.12, cx + bx, SIDEWALK_Y + 0.85, cz + bz - 0.28, '#8a5a3c');
        }
        for (let i = 0; i < 14; i++) {
          treeMats.push({
            x: cx + (rng() - 0.5) * 34,
            z: cz + (rng() - 0.5) * 34,
            y: SIDEWALK_Y + 0.08,
            s: 0.9 + rng() * 0.6,
            color: new THREE.Color(pick(['#3f7f45', '#4d8c4a', '#5d9a4d', '#3a7444'])),
          });
        }
      }

      // street trees on block corners (avoid market stalls and objective spots)
      if (theme !== 'park' && theme !== 'tech' && theme !== 'docks') {
        const patches: Array<[number, number]> = [
          [cx - 21.6, cz - 21.6],
          [cx + 21.6, cz - 21.6],
          [cx + 21.6, cz + 21.6],
          [cx - 21.6, cz + 21.6],
        ];
        for (const [tx, tz] of patches) {
          if (rng() < 0.75) {
            treeMats.push({
              x: tx + (rng() - 0.5) * 0.8,
              z: tz + (rng() - 0.5) * 0.8,
              y: SIDEWALK_Y,
              s: 0.8 + rng() * 0.5,
              color: new THREE.Color(pick(['#3f7f45', '#4b8a48', '#5d9a4d', '#3c7a4d'])),
            });
          }
        }
      }
    }
  }

  // --- Promenade props ---------------------------------------------------------
  for (let z = -120; z <= 120; z += 24) {
    const x = -134.6;
    dummy.position.set(x, SIDEWALK_Y, z);
    dummy.rotation.set(0, 0, 0.05);
    dummy.scale.set(0.32, 7.0, 0.32);
    dummy.updateMatrix();
    palmTrunkMats.push(dummy.matrix.clone());
    dummy.scale.set(1, 1, 1);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      dummy.position.set(x + Math.cos(a) * 1.1, SIDEWALK_Y + 7.05, z + Math.sin(a) * 1.1);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(0.55, 0.09, 2.5);
      dummy.updateMatrix();
      palmLeafMats.push(dummy.matrix.clone());
    }
  }
  // promenade railings
  for (let z = -146; z <= 146; z += 4) {
    dummy.position.set(-136.5, SIDEWALK_Y + 0.55, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.1, 1.1, 0.1);
    dummy.updateMatrix();
    railPostMats.push(dummy.matrix.clone());
  }
  addBox(scene, 0.1, 0.1, 294, -136.5, SIDEWALK_Y + 1.12, 0, '#d9d2c2');
  // benches
  for (const bz of [-60, 0, 60]) {
    addBox(scene, 0.7, 0.12, 2.6, -133.4, SIDEWALK_Y + 0.55, bz, '#8a5a3c');
    addBox(scene, 0.12, 0.6, 2.6, -133.72, SIDEWALK_Y + 0.95, bz, '#8a5a3c');
    addCollider(-133.4, bz, 0.7, 2.6, 1.2);
  }

  // --- Burned-out SUV near Marine Promenade (Paper Trail objective) -----------
  {
    const wx = -112.6;
    const wz = 92.8;
    const charred = '#211b18';
    const rust = '#3d2a22';
    addBox(scene, 2.0, 0.34, 4.5, wx, SIDEWALK_Y + 0.42, wz, charred); // lower body
    addBox(scene, 1.94, 0.42, 3.0, wx, SIDEWALK_Y + 0.82, wz + 0.25, rust); // doors / sill
    addBox(scene, 1.78, 0.62, 2.5, wx, SIDEWALK_Y + 1.3, wz + 0.2, charred); // cabin
    addBox(scene, 1.8, 0.1, 2.56, wx, SIDEWALK_Y + 1.62, wz + 0.2, rust); // peeled roof
    addBox(scene, 1.2, 0.5, 0.04, wx, SIDEWALK_Y + 1.26, wz + 0.72, '#0d0b0a'); // blown side window
    addBox(scene, 0.04, 0.46, 1.3, wx - 0.9, SIDEWALK_Y + 1.26, wz + 0.2, '#0d0b0a');
    addBox(scene, 0.04, 0.46, 1.3, wx + 0.9, SIDEWALK_Y + 1.26, wz + 0.2, '#0d0b0a');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(scene, 0.32, 0.66, 0.82, wx + sx * 0.98, SIDEWALK_Y + 0.33, wz + sz * 1.42, '#171412');
      }
    }
    addBox(scene, 0.9, 0.05, 1.5, wx, SIDEWALK_Y + 0.62, wz - 1.35, '#2b2420'); // scorched hood
    addBox(scene, 0.5, 0.05, 0.3, wx, SIDEWALK_Y + 1.68, wz + 0.1, '#ff8a3a', { basic: true }); // last embers
    addCollider(wx, wz, 2.1, 4.6, 1.7);
  }

  // --- Road markings (instanced) ----------------------------------------------
  for (const line of ROAD_LINES) {
    // dashes along z-running roads
    for (let z = -143; z <= 143; z += 6) {
      if (ROAD_LINES.some((r) => Math.abs(r - z) < 9)) continue;
      dummy.position.set(line, ROAD_Y + 0.02, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.18, 0.03, 2.6);
      dummy.updateMatrix();
      dashMats.push(dummy.matrix.clone());
    }
    // dashes along x-running roads
    for (let x = -143; x <= 143; x += 6) {
      if (ROAD_LINES.some((r) => Math.abs(r - x) < 9)) continue;
      dummy.position.set(x, ROAD_Y + 0.02, line);
      dummy.scale.set(2.6, 0.03, 0.18);
      dummy.updateMatrix();
      dashMats.push(dummy.matrix.clone());
    }
  }
  // zebra crossings around every intersection
  for (const rx of ROAD_LINES) {
    for (const rz of ROAD_LINES) {
      for (const dir of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as Array<[number, number]>) {
        for (let k = -2; k <= 2; k++) {
          const lateral = k * 1.8;
          dummy.position.set(rx + dir[0] * 8.4 + (dir[0] === 0 ? lateral : 0), ROAD_Y + 0.018, rz + dir[1] * 8.4 + (dir[1] === 0 ? lateral : 0));
          dummy.rotation.set(0, dir[0] !== 0 ? Math.PI / 2 : 0, 0);
          dummy.scale.set(dir[0] !== 0 ? 0.75 : 2.4, 0.03, dir[0] !== 0 ? 2.4 : 0.75);
          dummy.updateMatrix();
          zebraMats.push(dummy.matrix.clone());
        }
      }
    }
  }

  // --- Streetlights -------------------------------------------------------------
  for (const line of ROAD_LINES) {
    for (let along = -105; along <= 105; along += 30) {
      for (const side of [-1, 1]) {
        // light along each road (two orientations)
        if (Math.abs(along) % 60 !== 0) {
          // skip some to keep draw count low
        }
        const x1 = line + side * 6.9;
        if (!ROAD_LINES.some((r) => Math.abs(r - along) < 11) && Math.abs(x1) < 125) {
          dummy.position.set(x1, SIDEWALK_Y + 3.1, along);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.16, 6.2, 0.16);
          dummy.updateMatrix();
          poleMats.push(dummy.matrix.clone());
          dummy.position.set(x1, SIDEWALK_Y + 6.15, along);
          dummy.scale.set(0.75, 0.14, 0.28);
          dummy.updateMatrix();
          lampMats.push(dummy.matrix.clone());
        }
        const z1 = line + side * 6.9;
        if (!ROAD_LINES.some((r) => Math.abs(r - along) < 11) && Math.abs(z1) < 125) {
          dummy.position.set(along, SIDEWALK_Y + 3.1, z1);
          dummy.scale.set(0.16, 6.2, 0.16);
          dummy.updateMatrix();
          poleMats.push(dummy.matrix.clone());
          dummy.position.set(along, SIDEWALK_Y + 6.15, z1);
          dummy.scale.set(0.28, 0.14, 0.75);
          dummy.updateMatrix();
          lampMats.push(dummy.matrix.clone());
        }
      }
    }
  }

  // --- Stalls on sidewalks ---------------------------------------------------------
  const stallDefs: Array<{ x: number; z: number; name: string; color: string; bg: string; fg: string; rot?: boolean }> = [
    { x: -94.8, z: -68.2, name: 'SHARMA CHAI', color: '#d94f3d', bg: '#7c1f16', fg: '#ffe9c7' },
    { x: -8.2, z: -36.2, name: 'GUPTA PAAN', color: '#2f8a70', bg: '#0f3a31', fg: '#d9f2e6', rot: true },
    { x: -112.2, z: -35.2, name: 'RAFIQ AUTO', color: '#e08a2b', bg: '#3a2a14', fg: '#ffd98f', rot: true },
    { x: -24.0, z: 8.2, name: 'SURYA CHAI', color: '#e09a2c', bg: '#5a2c11', fg: '#ffe9c7' },
    { x: -131.6, z: -22, name: 'PROMENADE CHAI', color: '#3a7fa0', bg: '#173544', fg: '#e6f4fa', rot: true },
  ];
  for (const s of stallDefs) {
    const w = s.rot ? 1.9 : 2.9;
    const d = s.rot ? 3.0 : 1.9;
    addBox(scene, w, 1.0, d, s.x, SIDEWALK_Y + 0.5, s.z, '#8a6a4a');
    addBox(scene, w + 0.3, 0.16, d + 0.3, s.x, SIDEWALK_Y + 2.25, s.z, s.color);
    addBox(scene, w + 0.1, 0.5, 0.12, s.x, SIDEWALK_Y + 2.5, s.z - d * 0.35, s.color);
    // legs
    const legX = w / 2 - 0.12;
    const legZ = d / 2 - 0.12;
    for (const lx of [-legX, legX]) {
      for (const lz of [-legZ, legZ]) {
        addBox(scene, 0.1, 2.3, 0.1, s.x + lx, SIDEWALK_Y + 1.15, s.z + lz, '#4e3d2c');
      }
    }
    addBox(scene, w * 0.55, 0.5, d * 0.5, s.x, SIDEWALK_Y + 1.25, s.z, '#d9b06a');
    // kettle
    const kettle = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.34, 8), new THREE.MeshLambertMaterial({ color: '#b8bcc0' }));
    kettle.position.set(s.x - w * 0.22, SIDEWALK_Y + 1.67, s.z + d * 0.1);
    scene.add(kettle);
    freeze(kettle);
    // sign plane
    const tex = textTexture([s.name], { bg: s.bg, fg: s.fg, w: 384, h: 110 });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.95, 0.72), new THREE.MeshBasicMaterial({ map: tex }));
    if (s.rot) {
      sign.rotation.y = s.x < -120 ? Math.PI / 2 : -Math.PI / 2;
      sign.position.set(s.x + (s.x < -120 ? -0.96 : 0.96), SIDEWALK_Y + 3.02, s.z);
    } else {
      sign.position.set(s.x, SIDEWALK_Y + 3.02, s.z + d / 2 - 0.5);
    }
    scene.add(sign);
    freeze(sign);
    addCollider(s.x, s.z, w, d, 2.4);
  }

  // --- Billboards on rooftops -----------------------------------------------------
  for (const b of billboards) {
    const tex = textTexture(b.lines, { bg: b.bg, fg: b.fg, accent: b.accent, w: 640, h: 230 });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(14, 5), new THREE.MeshBasicMaterial({ map: tex }));
    panel.position.set(b.x, b.y, b.z + 0.15);
    scene.add(panel);
    freeze(panel);
    addBox(scene, 14.6, 5.6, 0.3, b.x, b.y, b.z, '#2b2b2b');
    addBox(scene, 0.25, 2.2, 0.25, b.x - 5, b.y - 2.8, b.z, '#2b2b2b');
    addBox(scene, 0.25, 2.2, 0.25, b.x + 5, b.y - 2.8, b.z, '#2b2b2b');
  }

  // --- Distant skyline backdrop (instanced) -----------------------------------------
  const backRng = mulberry32(77123);
  const backCols = ['#c9a88a', '#b9a082', '#a89486', '#d2b48c', '#9e8f86', '#b79b8a'];
  for (let i = 0; i < 44; i++) {
    const side = i % 3;
    let x: number;
    let z: number;
    if (side === 0) {
      x = -140 + backRng() * 290;
      z = -154 - backRng() * 34;
    } else if (side === 1) {
      x = 148 + backRng() * 36;
      z = -150 + backRng() * 300;
    } else {
      x = -140 + backRng() * 290;
      z = 154 + backRng() * 34;
    }
    const w = 9 + backRng() * 14;
    const h = 10 + backRng() * 30;
    const d = 9 + backRng() * 12;
    dummy.position.set(x, h / 2, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    backdropMats.push({ m: dummy.matrix.clone(), c: new THREE.Color(backCols[i % backCols.length]) });
  }
  const backdropMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#ffffff' }), backdropMats.length);
  backdropMats.forEach((b, i) => {
    backdropMesh.setMatrixAt(i, b.m);
    backdropMesh.setColorAt(i, b.c);
  });
  backdropMesh.instanceMatrix.needsUpdate = true;
  if (backdropMesh.instanceColor) backdropMesh.instanceColor.needsUpdate = true;
  scene.add(backdropMesh);

  // --- Instanced road markings & trees & lights ------------------------------------
  const makeInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]): THREE.InstancedMesh | null => {
    if (mats.length === 0) return null;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    scene.add(im);
    return im;
  };
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), whiteMat, dashMats);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), whiteMat, zebraMats);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), poleMat, poleMats);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), lampMat, lampMats);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#c9c2b2' }), railPostMats);
  makeInstanced(new THREE.CylinderGeometry(0.2, 0.28, 1, 6).translate(0, 0.5, 0), trunkMat, palmTrunkMats);
  makeInstanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#3e7d48' }), palmLeafMats);

  // Trees (trunk + foliage instanced, per-tree tint)
  if (treeMats.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.4, 6);
    const leafGeo = new THREE.IcosahedronGeometry(1.45, rich ? 2 : 1);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeMats.length);
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshLambertMaterial({ color: '#ffffff' }), treeMats.length);
    treeMats.forEach((t, i) => {
      dummy.position.set(t.x, t.y + 1.2 * t.s, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(t.s, t.s, t.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(t.x, t.y + (2.4 + 1.15) * t.s, t.z);
      dummy.scale.set(t.s * (0.9 + (i % 3) * 0.08), t.s * (0.85 + (i % 4) * 0.06), t.s * (0.9 + (i % 2) * 0.1));
      dummy.rotation.set(0, i * 1.3, 0);
      dummy.updateMatrix();
      leaves.setMatrixAt(i, dummy.matrix);
      leaves.setColorAt(i, t.color);
    });
    trunks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
    trunks.frustumCulled = false;
    leaves.frustumCulled = false;
    trunks.castShadow = true;
    leaves.castShadow = true;
    scene.add(trunks);
    scene.add(leaves);
  }

  // --- Traffic lights at Surya Chowk and two other junctions ------------------------
  for (const [nx, nz] of [[0, 0], [-60, 0], [60, 0], [0, -60], [0, 60]] as Array<[number, number]>) {
    for (const [ox, oz] of [[-8, -8], [8, -8], [8, 8], [-8, 8]] as Array<[number, number]>) {
      addBox(scene, 0.16, 4.4, 0.16, nx + ox, SIDEWALK_Y + 2.2, nz + oz, '#2d3035');
      addBox(scene, 0.42, 1.1, 0.42, nx + ox, SIDEWALK_Y + 4.9, nz + oz, '#1b1d20');
    }
  }
  // lit signal dots (instanced small basic spheres) on the Surya Chowk lights
  const dotGeo = new THREE.SphereGeometry(0.12, 6, 6);
  const greenDots: THREE.Matrix4[] = [];
  const redDots: THREE.Matrix4[] = [];
  for (const [nx, nz] of [[0, 0], [-60, 0], [60, 0]] as Array<[number, number]>) {
    for (const [ox, oz] of [[-8, -8], [8, -8], [8, 8], [-8, 8]] as Array<[number, number]>) {
      dummy.position.set(nx + ox, SIDEWALK_Y + 5.15, nz + oz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      (nx === 0 && nz === 0 ? greenDots : redDots).push(dummy.matrix.clone());
    }
  }
  makeInstanced(dotGeo, new THREE.MeshBasicMaterial({ color: '#5cf28a' }), greenDots);
  makeInstanced(dotGeo, new THREE.MeshBasicMaterial({ color: '#ff5545' }), redDots);

  // Merged static boxes: one draw call for plain boxes, one for glowing ones.
  for (const batch of [boxBatch, glowBatch]) {
    const mesh = batch.build();
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    if (batch === boxBatch) mesh.castShadow = rich;
    scene.add(mesh);
  }

  return { colliders, blocks, sun, extras };
}
