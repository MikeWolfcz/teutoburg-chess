import * as THREE from 'three';
import type { PieceMaterialId } from '../types/manifest';

export interface PieceMaterialMeta {
  id: PieceMaterialId;
  label: string;
  shortLabel: string;
  swatchCss: string;
  accentCss: string;
  description: string;
}

export const PIECE_MATERIAL_LIST: readonly PieceMaterialMeta[] = [
  {
    id: 'marble',
    label: 'Carrarský mramor',
    shortLabel: 'Mramor',
    swatchCss: 'radial-gradient(circle at 32% 30%, #ffffff 0%, #ede8df 56%, #b6aea0 100%)',
    accentCss: '#d9b24c',
    description: 'Leštěná slonovina a bílý mramor se zlatými detaily',
  },
  {
    id: 'obsidian',
    label: 'Sopečný obsidián',
    shortLabel: 'Obsidián',
    swatchCss: 'radial-gradient(circle at 32% 30%, #434857 0%, #16181f 58%, #090a0e 100%)',
    accentCss: '#b87b44',
    description: 'Hluboký sopečný lesk s patinovaným bronzem',
  },
  {
    id: 'gold',
    label: 'Imperiální zlato',
    shortLabel: 'Zlato',
    swatchCss: 'radial-gradient(circle at 30% 28%, #fff0a8 0%, #d9b24c 54%, #7c5819 100%)',
    accentCss: '#5a3b1e',
    description: 'Těžký zlatý kov s tmavým bronzem na ozdobách',
  },
  {
    id: 'silver',
    label: 'Leštěné stříbro',
    shortLabel: 'Stříbro',
    swatchCss: 'radial-gradient(circle at 30% 28%, #ffffff 0%, #d7dde6 54%, #76808f 100%)',
    accentCss: '#38414e',
    description: 'Chladný zrcadlový kov s tmavou ocelí',
  },
  {
    id: 'bronze',
    label: 'Antický bronz',
    shortLabel: 'Bronz',
    swatchCss: 'radial-gradient(circle at 30% 28%, #e2a46b 0%, #a46936 56%, #4d2c12 100%)',
    accentCss: '#ebd083',
    description: 'Teplý tepaný bronz se světle zlatou korunkou',
  },
] as const;

export function getPieceMaterialMeta(id: PieceMaterialId): PieceMaterialMeta {
  return PIECE_MATERIAL_LIST.find((m) => m.id === id) ?? PIECE_MATERIAL_LIST[0];
}

/**
 * Vygeneruje deterministické box-projected UV souřadnice pro geometrie bez TEXCOORD_0
 * (naše GLB z Blenderu nemají bitmapové UV, procedurální PBR textury je ale využijí).
 */
export function ensureBoxProjectedUvs(geometry: THREE.BufferGeometry, uvScale = 0.85): void {
  if (geometry.getAttribute('uv')) return;
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute('normal');
  const uvArray = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 1;
    const nz = norm ? Math.abs(norm.getZ(i)) : 0;

    let u = x;
    let v = z;
    if (nx >= ny && nx >= nz) {
      u = z;
      v = y;
    } else if (nz >= nx && nz >= ny) {
      u = x;
      v = y;
    }
    uvArray[i * 2] = u * uvScale;
    uvArray[i * 2 + 1] = v * uvScale;
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
}

function makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Nelze vytvořit 2D kontext pro procedurální PBR texturu.');
  }
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColorMap: boolean,
  repeat = 2,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = isColorMap ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy);
  const b = hash2d(ix + 1, iy);
  const c = hash2d(ix, iy + 1);
  const d = hash2d(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * smoothNoise(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function createMarbleMaps(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size);
  const [bCanvas, bCtx] = makeCanvas(size);
  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 5.0;
      const ny = (y / size) * 5.0;
      const n = fbm(nx, ny, 4);
      const warp = fbm(nx * 1.4 + 3.7, ny * 1.4 + 1.9, 3);
      const vein = Math.pow(1.0 - Math.abs(Math.sin((nx * 1.6 + ny * 0.9 + warp * 3.4) * Math.PI)), 6.0);
      const baseMix = 0.88 + n * 0.12 - vein * 0.16;

      const r = Math.max(0, Math.min(255, Math.round(237 * baseMix)));
      const g = Math.max(0, Math.min(255, Math.round(232 * baseMix)));
      const b = Math.max(0, Math.min(255, Math.round(223 * baseMix)));

      const idx = (y * size + x) * 4;
      cImg.data[idx] = r;
      cImg.data[idx + 1] = g;
      cImg.data[idx + 2] = b;
      cImg.data[idx + 3] = 255;

      const hVal = Math.max(0, Math.min(255, Math.round(140 + n * 55 - vein * 70)));
      bImg.data[idx] = hVal;
      bImg.data[idx + 1] = hVal;
      bImg.data[idx + 2] = hVal;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  return {
    map: finalizeTexture(cCanvas, true, 1.5),
    bumpMap: finalizeTexture(bCanvas, false, 1.5),
  };
}

function createObsidianMaps(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size);
  const [bCanvas, bCtx] = makeCanvas(size);
  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 7.0;
      const ny = (y / size) * 7.0;
      const n = fbm(nx, ny, 4);
      const glint = Math.pow(fbm(nx * 2.1 + 7.2, ny * 2.1 + 4.1, 3), 2.2);
      const tone = 0.78 + n * 0.25 + glint * 0.16;

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, Math.round(22 * tone));
      cImg.data[idx + 1] = Math.min(255, Math.round(24 * tone));
      cImg.data[idx + 2] = Math.min(255, Math.round(31 * tone));
      cImg.data[idx + 3] = 255;

      const hVal = Math.max(0, Math.min(255, Math.round(115 + n * 85)));
      bImg.data[idx] = hVal;
      bImg.data[idx + 1] = hVal;
      bImg.data[idx + 2] = hVal;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  return {
    map: finalizeTexture(cCanvas, true, 1.5),
    bumpMap: finalizeTexture(bCanvas, false, 1.5),
  };
}

function createMetalMicroMaps(
  baseHex: [number, number, number],
  patinaFactor = 0.1,
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size);
  const [rCanvas, rCtx] = makeCanvas(size);
  const [bCanvas, bCtx] = makeCanvas(size);
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const brush = fbm((x / size) * 4.0, (y / size) * 28.0, 3);
      const hammer = fbm((x / size) * 8.0 + 5.3, (y / size) * 8.0 + 2.1, 4);
      const delta = (brush - 0.5) * 0.08 + (hammer - 0.5) * patinaFactor;

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.max(0, Math.min(255, Math.round(baseHex[0] * (1 + delta))));
      cImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(baseHex[1] * (1 + delta))));
      cImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(baseHex[2] * (1 + delta))));
      cImg.data[idx + 3] = 255;

      const roughByte = Math.max(150, Math.min(255, Math.round(215 + (hammer - 0.5) * 55 + (brush - 0.5) * 35)));
      rImg.data[idx] = roughByte;
      rImg.data[idx + 1] = roughByte;
      rImg.data[idx + 2] = roughByte;
      rImg.data[idx + 3] = 255;

      const bumpByte = Math.max(0, Math.min(255, Math.round(128 + (hammer - 0.5) * 80 + (brush - 0.5) * 50)));
      bImg.data[idx] = bumpByte;
      bImg.data[idx + 1] = bumpByte;
      bImg.data[idx + 2] = bumpByte;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  return {
    map: finalizeTexture(cCanvas, true, 2),
    roughnessMap: finalizeTexture(rCanvas, false, 2),
    bumpMap: finalizeTexture(bCanvas, false, 2),
  };
}

export class PieceMaterialLibrary {
  private cache = new Map<PieceMaterialId, { body: THREE.Material; accent: THREE.Material }>();
  private textures: THREE.Texture[] = [];
  private collarWhite: THREE.MeshStandardMaterial;
  private collarBlack: THREE.MeshStandardMaterial;

  constructor() {
    this.collarWhite = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f4eee0'),
      emissive: new THREE.Color('#4a402b'),
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.15,
    });
    this.collarBlack = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#101218'),
      emissive: new THREE.Color('#241014'),
      emissiveIntensity: 0.4,
      roughness: 0.35,
      metalness: 0.2,
    });
  }

  private track<T extends THREE.Texture>(tex: T): T {
    this.textures.push(tex);
    return tex;
  }

  public getMaterials(id: PieceMaterialId): { body: THREE.Material; accent: THREE.Material } {
    const cached = this.cache.get(id);
    if (cached) return cached;

    let pair: { body: THREE.Material; accent: THREE.Material };

    switch (id) {
      case 'marble': {
        const { map, bumpMap } = createMarbleMaps();
        this.track(map);
        this.track(bumpMap);
        const body = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#ffffff'),
          map,
          bumpMap,
          bumpScale: 0.008,
          roughness: 0.24,
          metalness: 0.05,
          clearcoat: 0.45,
          clearcoatRoughness: 0.14,
          envMapIntensity: 1.05,
        });
        const accent = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#d9b24c'),
          roughness: 0.24,
          metalness: 0.92,
          envMapIntensity: 1.3,
        });
        pair = { body, accent };
        break;
      }

      case 'obsidian': {
        const { map, bumpMap } = createObsidianMaps();
        this.track(map);
        this.track(bumpMap);
        const body = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#ffffff'),
          map,
          bumpMap,
          bumpScale: 0.006,
          roughness: 0.14,
          metalness: 0.18,
          clearcoat: 0.85,
          clearcoatRoughness: 0.08,
          envMapIntensity: 1.25,
        });
        const accent = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#b87b44'),
          roughness: 0.30,
          metalness: 0.88,
          envMapIntensity: 1.25,
        });
        pair = { body, accent };
        break;
      }

      case 'gold': {
        const { map, roughnessMap, bumpMap } = createMetalMicroMaps([217, 178, 76], 0.09);
        this.track(map);
        this.track(roughnessMap);
        this.track(bumpMap);
        const body = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#ffffff'),
          map,
          roughnessMap,
          bumpMap,
          bumpScale: 0.005,
          roughness: 0.24,
          metalness: 0.92,
          envMapIntensity: 1.35,
        });
        const accent = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#5a3b1e'),
          roughness: 0.34,
          metalness: 0.85,
          envMapIntensity: 1.15,
        });
        pair = { body, accent };
        break;
      }

      case 'silver': {
        const { map, roughnessMap, bumpMap } = createMetalMicroMaps([215, 221, 230], 0.07);
        this.track(map);
        this.track(roughnessMap);
        this.track(bumpMap);
        const body = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#ffffff'),
          map,
          roughnessMap,
          bumpMap,
          bumpScale: 0.004,
          roughness: 0.18,
          metalness: 0.94,
          envMapIntensity: 1.38,
        });
        const accent = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#38414e'),
          roughness: 0.30,
          metalness: 0.88,
          envMapIntensity: 1.2,
        });
        pair = { body, accent };
        break;
      }

      case 'bronze': {
        const { map, roughnessMap, bumpMap } = createMetalMicroMaps([164, 105, 54], 0.16);
        this.track(map);
        this.track(roughnessMap);
        this.track(bumpMap);
        const body = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#ffffff'),
          map,
          roughnessMap,
          bumpMap,
          bumpScale: 0.007,
          roughness: 0.34,
          metalness: 0.86,
          envMapIntensity: 1.25,
        });
        const accent = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#ebd083'),
          roughness: 0.22,
          metalness: 0.92,
          envMapIntensity: 1.3,
        });
        pair = { body, accent };
        break;
      }
    }

    this.cache.set(id, pair);
    return pair;
  }

  public getCollarMaterial(side: 'w' | 'b'): THREE.MeshStandardMaterial {
    return side === 'w' ? this.collarWhite : this.collarBlack;
  }

  public dispose(): void {
    for (const { body, accent } of this.cache.values()) {
      body.dispose();
      accent.dispose();
    }
    this.cache.clear();
    for (const tex of this.textures) {
      tex.dispose();
    }
    this.textures = [];
    this.collarWhite.dispose();
    this.collarBlack.dispose();
  }
}

/**
 * Zjemní povrch desky z board.glb přidáním subtilní procedurální textury kamene a dřeva,
 * aniž by přepsal původní PBR odstíny vyexportované z Blenderu.
 */
export function enhanceBoardMaterials(boardRoot: THREE.Object3D): THREE.Texture[] {
  const createdTextures: THREE.Texture[] = [];

  const stoneBumpCanvas = document.createElement('canvas');
  stoneBumpCanvas.width = 256;
  stoneBumpCanvas.height = 256;
  const sCtx = stoneBumpCanvas.getContext('2d');
  if (sCtx) {
    const img = sCtx.createImageData(256, 256);
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const n = fbm((x / 256) * 8.0, (y / 256) * 8.0, 4);
        const b = Math.max(0, Math.min(255, Math.round(128 + (n - 0.5) * 110)));
        const idx = (y * 256 + x) * 4;
        img.data[idx] = b;
        img.data[idx + 1] = b;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    sCtx.putImageData(img, 0, 0);
  }
  const stoneBump = finalizeTexture(stoneBumpCanvas, false, 4);
  createdTextures.push(stoneBump);

  const woodBumpCanvas = document.createElement('canvas');
  woodBumpCanvas.width = 256;
  woodBumpCanvas.height = 256;
  const wCtx = woodBumpCanvas.getContext('2d');
  if (wCtx) {
    const img = wCtx.createImageData(256, 256);
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const grain = fbm((x / 256) * 3.0, (y / 256) * 22.0, 3);
        const b = Math.max(0, Math.min(255, Math.round(128 + (grain - 0.5) * 120)));
        const idx = (y * 256 + x) * 4;
        img.data[idx] = b;
        img.data[idx + 1] = b;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    wCtx.putImageData(img, 0, 0);
  }
  const woodBump = finalizeTexture(woodBumpCanvas, false, 3);
  createdTextures.push(woodBump);

  boardRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    ensureBoxProjectedUvs(obj.geometry, 0.5);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.name.includes('tile_light') || mat.name.includes('tile_dark') || mat.name.includes('stone')) {
        mat.bumpMap = stoneBump;
        mat.bumpScale = 0.008;
        mat.envMapIntensity = 0.85;
      } else if (mat.name.includes('wood')) {
        mat.bumpMap = woodBump;
        mat.bumpScale = 0.012;
        mat.envMapIntensity = 0.65;
      } else if (mat.name.includes('bronze')) {
        mat.envMapIntensity = 1.35;
      }
      mat.needsUpdate = true;
    }
  });

  return createdTextures;
}
