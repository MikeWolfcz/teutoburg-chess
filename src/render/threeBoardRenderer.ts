import type { Chess, Square } from 'chess.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { verifyCreditsIntegrity } from '../config/credits';
import {
  PieceMaterialLibrary,
  enhanceBoardMaterials,
  ensureBoxProjectedUvs,
} from './pieceMaterials';
import { resolveAssetUrl } from '../utils/assetUrl';
import type {
  Faction,
  ModelPieceKey,
  ModelsManifest,
  PieceColor,
  PieceMaterialId,
  PieceType,
} from '../types/manifest';

export interface ActiveMoveAnimation {
  from: Square;
  to: Square;
  movingColor: 'w' | 'b';
  movingFaction: Faction;
  movingType: PieceType;
  capturedColor?: 'w' | 'b';
  capturedFaction?: Faction;
  capturedType?: PieceType;
  capturedSquare?: Square;
  castleRookFrom?: Square;
  castleRookTo?: Square;
  isKnightJump?: boolean;
  isCapture?: boolean;
  startTime: number;
  durationMs: number;
}

export interface RenderBoardState {
  chess: Chess;
  playerFaction: Faction;
  aiFaction: Faction;
  playerColor: 'w' | 'b';
  playerMaterial: PieceMaterialId;
  aiMaterial: PieceMaterialId;
  selectedSquare: Square | null;
  hoveredSquare: Square | null;
  legalTargets: { to: Square; isCapture: boolean }[];
  lastMove: { from: Square; to: Square } | null;
  checkSquare: Square | null;
  animation: ActiveMoveAnimation | null;
}

interface CameraPresetAnimation {
  startTheta: number;
  targetTheta: number;
  startPhi: number;
  targetPhi: number;
  startRadius: number;
  targetRadius: number;
  startTime: number;
  durationMs: number;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const FACTIONS: readonly Faction[] = ['roman', 'german', 'classic'];
const PIECE_TYPES: readonly PieceType[] = ['p', 'r', 'n', 'b', 'q', 'k'];

const MIN_POLAR_RAD = THREE.MathUtils.degToRad(8);
const MAX_POLAR_RAD = THREE.MathUtils.degToRad(72);
const TOP_DOWN_POLAR_RAD = THREE.MathUtils.degToRad(8.5);
const DEFAULT_POLAR_RAD = THREE.MathUtils.degToRad(46);
const DEFAULT_CAMERA_RADIUS = 13.4;
const TOP_DOWN_RADIUS = 14.0;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function shortestAngleDelta(fromRad: number, toRad: number): number {
  let diff = ((toRad - fromRad + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function squareToWorld(sq: Square, tileSize: number, surfaceY: number): THREE.Vector3 {
  const fileIdx = sq.charCodeAt(0) - 97;
  const rankIdx = Number(sq[1]) - 1;
  return new THREE.Vector3(
    (fileIdx - 3.5) * tileSize,
    surfaceY,
    (3.5 - rankIdx) * tileSize,
  );
}

function worldToSquare(x: number, z: number, tileSize: number): Square | null {
  const fileIdx = Math.floor(x / tileSize + 4);
  const rankIdx = Math.floor(4 - z / tileSize);
  if (fileIdx < 0 || fileIdx > 7 || rankIdx < 0 || rankIdx > 7) {
    return null;
  }
  return `${FILES[fileIdx]}${rankIdx + 1}` as Square;
}

function createCoordinateStripTexture(labels: string[]): THREE.CanvasTexture {
  const width = 1024;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    ctx.font = '700 34px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = '#e8c47a';

    const step = width / labels.length;
    for (let i = 0; i < labels.length; i++) {
      ctx.fillText(labels[i], step * (i + 0.5), height * 0.52);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class ThreeBoardRenderer {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private envRenderTarget: THREE.WebGLRenderTarget;
  private manifest: ModelsManifest;
  private pieceTemplates = new Map<ModelPieceKey, THREE.Group>();
  private materialLib = new PieceMaterialLibrary();
  private boardTextures: THREE.Texture[] = [];
  private labelTextures: THREE.Texture[] = [];

  private boardGroup = new THREE.Group();
  private highlightsGroup = new THREE.Group();
  private piecesGroup = new THREE.Group();
  private tempCaptureGroup = new THREE.Group();

  private pieceNodes = new Map<Square, THREE.Group>();
  private lastPiecesSignature = '';
  private activeCaptureAnimId = '';
  private capturedGhost: { node: THREE.Group; basePos: THREE.Vector3 } | null = null;

  private raycaster = new THREE.Raycaster();
  private boardPlane: THREE.Plane;

  private lastState: RenderBoardState | null = null;
  private rafId: number | null = null;
  private lastFrameTime = performance.now();

  private cameraPreset: CameraPresetAnimation | null = null;
  private savedPolarRad = DEFAULT_POLAR_RAD;
  private savedRadius = DEFAULT_CAMERA_RADIUS;
  private lastNotifiedCamKey = '';
  public onCameraChange?: () => void;

  // Pooled highlight meshes
  private tileGeo = new THREE.PlaneGeometry(0.95, 0.95);
  private lastMoveFromMesh: THREE.Mesh;
  private lastMoveToMesh: THREE.Mesh;
  private hoverMesh: THREE.Mesh;
  private selectedTileMesh: THREE.Mesh;
  private selectedHaloMesh: THREE.Mesh;
  private checkTileMesh: THREE.Mesh;
  private checkHaloMesh: THREE.Mesh;
  private checkMat: THREE.MeshBasicMaterial;
  private checkHaloMat: THREE.MeshBasicMaterial;
  private legalDotsPool: THREE.Mesh[] = [];
  private legalCaptureTilesPool: THREE.Mesh[] = [];
  private legalCaptureRingsPool: THREE.Mesh[] = [];
  private collarGeo = new THREE.TorusGeometry(0.365, 0.022, 10, 36);

  private constructor(
    canvas: HTMLCanvasElement,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    controls: OrbitControls,
    envRenderTarget: THREE.WebGLRenderTarget,
    manifest: ModelsManifest,
    boardRoot: THREE.Group,
    pieceTemplates: Map<ModelPieceKey, THREE.Group>,
  ) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.controls = controls;
    this.envRenderTarget = envRenderTarget;
    this.manifest = manifest;
    this.pieceTemplates = pieceTemplates;
    this.boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -manifest.boardSurfaceY);

    this.boardTextures = enhanceBoardMaterials(boardRoot);
    this.boardGroup.add(boardRoot);
    this.buildBoardCoordinateLabels();

    this.scene.add(this.boardGroup);
    this.scene.add(this.highlightsGroup);
    this.scene.add(this.piecesGroup);
    this.scene.add(this.tempCaptureGroup);

    // Highlight meshes
    this.lastMoveFromMesh = this.createTileOverlay('#d9a53e', 0.28, 0.003);
    this.lastMoveToMesh = this.createTileOverlay('#f5ce6b', 0.36, 0.0035);
    this.hoverMesh = this.createTileOverlay('#fff1c7', 0.14, 0.004);
    this.selectedTileMesh = this.createTileOverlay('#f7cb56', 0.42, 0.0045);

    const haloGeo = new THREE.RingGeometry(0.37, 0.45, 36);
    haloGeo.rotateX(-Math.PI / 2);
    this.selectedHaloMesh = new THREE.Mesh(
      haloGeo,
      new THREE.MeshBasicMaterial({
        color: '#ffe694',
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      }),
    );
    this.selectedHaloMesh.position.y = manifest.boardSurfaceY + 0.007;
    this.selectedHaloMesh.visible = false;
    this.highlightsGroup.add(this.selectedHaloMesh);

    this.checkMat = new THREE.MeshBasicMaterial({
      color: '#d9212a',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.checkTileMesh = new THREE.Mesh(this.tileGeo, this.checkMat);
    this.checkTileMesh.rotation.x = -Math.PI / 2;
    this.checkTileMesh.position.y = manifest.boardSurfaceY + 0.005;
    this.checkTileMesh.visible = false;
    this.highlightsGroup.add(this.checkTileMesh);

    this.checkHaloMat = new THREE.MeshBasicMaterial({
      color: '#ff5d5d',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.checkHaloMesh = new THREE.Mesh(haloGeo, this.checkHaloMat);
    this.checkHaloMesh.position.y = manifest.boardSurfaceY + 0.008;
    this.checkHaloMesh.visible = false;
    this.highlightsGroup.add(this.checkHaloMesh);

    const dotGeo = new THREE.CircleGeometry(0.14, 24);
    dotGeo.rotateX(-Math.PI / 2);
    const dotMat = new THREE.MeshBasicMaterial({
      color: '#fce094',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    const capTileMat = new THREE.MeshBasicMaterial({
      color: '#d8342e',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const capRingGeo = new THREE.RingGeometry(0.36, 0.45, 32);
    capRingGeo.rotateX(-Math.PI / 2);
    const capRingMat = new THREE.MeshBasicMaterial({
      color: '#ff9b6a',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });

    for (let i = 0; i < 28; i++) {
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.position.y = manifest.boardSurfaceY + 0.008;
      dot.visible = false;
      this.highlightsGroup.add(dot);
      this.legalDotsPool.push(dot);

      const capTile = new THREE.Mesh(this.tileGeo, capTileMat);
      capTile.rotation.x = -Math.PI / 2;
      capTile.position.y = manifest.boardSurfaceY + 0.004;
      capTile.visible = false;
      this.highlightsGroup.add(capTile);
      this.legalCaptureTilesPool.push(capTile);

      const capRing = new THREE.Mesh(capRingGeo, capRingMat);
      capRing.position.y = manifest.boardSurfaceY + 0.009;
      capRing.visible = false;
      this.highlightsGroup.add(capRing);
      this.legalCaptureRingsPool.push(capRing);
    }

    this.controls.addEventListener('start', () => {
      this.cameraPreset = null;
    });
  }

  public static async create(canvas: HTMLCanvasElement): Promise<ThreeBoardRenderer> {
    const integrity = verifyCreditsIntegrity();
    if (!integrity.ok) {
      throw new Error(integrity.reason ?? 'Porušení integrity autorských práv.');
    }

    const manifestRes = await fetch(resolveAssetUrl('assets/models/models_manifest.json'));
    if (!manifestRes.ok) {
      throw new Error(`Chyba načítání models_manifest.json (HTTP ${manifestRes.status})`);
    }
    const manifest = (await manifestRes.json()) as ModelsManifest;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();

    // PMREM prostředí pro kovové odlesky (zlato, stříbro, bronz, obsidián)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // Studiové 3-bodové osvětlení scény
    const hemi = new THREE.HemisphereLight(0xdce6ff, 0x2a241d, 0.45);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(7.5, 13.5, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 2.0;
    keyLight.shadow.camera.far = 32.0;
    keyLight.shadow.camera.left = -6.2;
    keyLight.shadow.camera.right = 6.2;
    keyLight.shadow.camera.top = 6.2;
    keyLight.shadow.camera.bottom = -6.2;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = 2.5;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x9ec0ff, 0.95);
    rimLight.position.set(-8.0, 8.5, -7.5);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xffcf94, 0.55);
    fillLight.position.set(-6.0, 4.5, 7.0);
    scene.add(fillLight);

    const rect = canvas.getBoundingClientRect();
    const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 4 / 3;
    const camera = new THREE.PerspectiveCamera(40, aspect, 0.1, 100);

    const controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minPolarAngle = MIN_POLAR_RAD;
    controls.maxPolarAngle = MAX_POLAR_RAD;
    controls.minDistance = 7.5;
    controls.maxDistance = 22.0;

    // Načtení desky a všech 18 unikátních GLB figurek
    const loader = new GLTFLoader();
    const loadGlb = (relPath: string): Promise<THREE.Group> =>
      new Promise((resolve, reject) => {
        loader.load(
          resolveAssetUrl(relPath),
          (gltf) => resolve(gltf.scene),
          undefined,
          (err) => reject(new Error(`Nepodařilo se načíst model ${relPath}: ${String(err)}`)),
        );
      });

    const pieceKeys: ModelPieceKey[] = [];
    for (const f of FACTIONS) {
      for (const t of PIECE_TYPES) {
        pieceKeys.push(`${f}_${t}`);
      }
    }

    const [boardRoot, ...loadedPieces] = await Promise.all([
      loadGlb(manifest.board.file),
      ...pieceKeys.map((k) => loadGlb(manifest.pieces[k].file)),
    ]);

    boardRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.receiveShadow = true;
        obj.castShadow = !obj.name.includes('Tiles');
      }
    });

    const pieceTemplates = new Map<ModelPieceKey, THREE.Group>();
    pieceKeys.forEach((key, idx) => {
      const group = loadedPieces[idx];
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          ensureBoxProjectedUvs(obj.geometry, 0.9);
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      pieceTemplates.set(key, group);
    });

    const instance = new ThreeBoardRenderer(
      canvas,
      renderer,
      scene,
      camera,
      controls,
      envRT,
      manifest,
      boardRoot,
      pieceTemplates,
    );
    instance.resetCamera('w', true);
    instance.resize();
    return instance;
  }

  private createTileOverlay(color: string, opacity: number, yOffset: number): THREE.Mesh {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.tileGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = this.manifest.boardSurfaceY + yOffset;
    mesh.visible = false;
    this.highlightsGroup.add(mesh);
    return mesh;
  }

  private buildBoardCoordinateLabels(): void {
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const stripGeo = new THREE.PlaneGeometry(8.0, 0.42);
    const tiltRad = Math.atan2(0.07, 0.54); // Sklon vnějšího dubového rámu (~7.39°)
    const stripY = 0.022;
    const stripOffset = 4.35;

    const specs: {
      labels: string[];
      pos: [number, number, number];
      rotY: number;
    }[] = [
      { labels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], pos: [0, stripY, stripOffset], rotY: 0 },
      { labels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], pos: [0, stripY, -stripOffset], rotY: Math.PI },
      { labels: ['8', '7', '6', '5', '4', '3', '2', '1'], pos: [-stripOffset, stripY, 0], rotY: -Math.PI / 2 },
      { labels: ['1', '2', '3', '4', '5', '6', '7', '8'], pos: [stripOffset, stripY, 0], rotY: Math.PI / 2 },
    ];

    for (const spec of specs) {
      const tex = createCoordinateStripTexture(spec.labels);
      tex.anisotropy = maxAniso;
      this.labelTextures.push(tex);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const mesh = new THREE.Mesh(stripGeo, mat);
      mesh.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = spec.rotY;
      mesh.rotation.x = -Math.PI / 2 + tiltRad;
      this.boardGroup.add(mesh);
    }
  }

  public getPieceImageSrc(faction: Faction, color: PieceColor, type: PieceType): string {
    return resolveAssetUrl(`assets/pieces/${faction}_${color}_${type}.png`);
  }

  private computeIdealRadius(): number {
    const aspect = this.camera.aspect || 1.33;
    return aspect < 1.15 ? 15.2 : DEFAULT_CAMERA_RADIUS;
  }

  private getCurrentSpherical(): THREE.Spherical {
    const offset = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    return new THREE.Spherical().setFromVector3(offset);
  }

  private applySpherical(radius: number, phi: number, theta: number): void {
    const s = new THREE.Spherical(
      THREE.MathUtils.clamp(radius, this.controls.minDistance, this.controls.maxDistance),
      THREE.MathUtils.clamp(phi, this.controls.minPolarAngle, this.controls.maxPolarAngle),
      theta,
    );
    const offset = new THREE.Vector3().setFromSpherical(s);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
  }

  public isTopDown(): boolean {
    const s = this.getCurrentSpherical();
    return s.phi < THREE.MathUtils.degToRad(16);
  }

  public getAzimuthDeg(): number {
    const s = this.getCurrentSpherical();
    const deg = THREE.MathUtils.radToDeg(s.theta);
    return ((Math.round(deg) % 360) + 360) % 360;
  }

  public rotateByStep(delta: 1 | -1): void {
    const s = this.getCurrentSpherical();
    const baseTheta = this.cameraPreset ? this.cameraPreset.targetTheta : s.theta;
    const basePhi = this.cameraPreset ? this.cameraPreset.targetPhi : s.phi;
    const baseRadius = this.cameraPreset ? this.cameraPreset.targetRadius : s.radius;

    this.cameraPreset = {
      startTheta: s.theta,
      targetTheta: baseTheta + delta * (Math.PI / 2),
      startPhi: s.phi,
      targetPhi: basePhi,
      startRadius: s.radius,
      targetRadius: baseRadius,
      startTime: performance.now(),
      durationMs: 350,
    };
  }

  public toggleTopDown(): void {
    const s = this.getCurrentSpherical();
    const currentlyTop = this.cameraPreset
      ? this.cameraPreset.targetPhi < THREE.MathUtils.degToRad(16)
      : this.isTopDown();

    if (!currentlyTop) {
      this.savedPolarRad = Math.max(THREE.MathUtils.degToRad(24), s.phi);
      this.savedRadius = s.radius;
      this.cameraPreset = {
        startTheta: s.theta,
        targetTheta: s.theta,
        startPhi: s.phi,
        targetPhi: TOP_DOWN_POLAR_RAD,
        startRadius: s.radius,
        targetRadius: TOP_DOWN_RADIUS,
        startTime: performance.now(),
        durationMs: 360,
      };
    } else {
      this.cameraPreset = {
        startTheta: s.theta,
        targetTheta: s.theta,
        startPhi: s.phi,
        targetPhi: this.savedPolarRad || DEFAULT_POLAR_RAD,
        startRadius: s.radius,
        targetRadius: this.savedRadius || this.computeIdealRadius(),
        startTime: performance.now(),
        durationMs: 360,
      };
    }
  }

  public resetCamera(playerColor: 'w' | 'b', instant = false): void {
    const targetTheta = playerColor === 'w' ? 0 : Math.PI;
    const targetPhi = DEFAULT_POLAR_RAD;
    const targetRadius = this.computeIdealRadius();
    this.savedPolarRad = targetPhi;
    this.savedRadius = targetRadius;

    if (instant) {
      this.cameraPreset = null;
      this.applySpherical(targetRadius, targetPhi, targetTheta);
      this.controls.update();
      return;
    }

    const s = this.getCurrentSpherical();
    this.cameraPreset = {
      startTheta: s.theta,
      targetTheta: s.theta + shortestAngleDelta(s.theta, targetTheta),
      startPhi: s.phi,
      targetPhi,
      startRadius: s.radius,
      targetRadius,
      startTime: performance.now(),
      durationMs: 380,
    };
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(rect.width, rect.height, false);
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
  }

  public hitTest(clientX: number, clientY: number): Square | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    // 1) Nejprve testuj zásah 3D figurky (umožňuje kliknout na horní část vysokých figurek)
    const pieceHits = this.raycaster.intersectObjects(this.piecesGroup.children, true);
    for (const hit of pieceHits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur && cur !== this.piecesGroup) {
        if (typeof cur.userData?.square === 'string') {
          return cur.userData.square as Square;
        }
        cur = cur.parent;
      }
    }

    // 2) Jinak promítni paprsek na hrací rovinu políček (Y = boardSurfaceY)
    const planeHit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.boardPlane, planeHit)) {
      return null;
    }
    return worldToSquare(planeHit.x, planeHit.z, this.manifest.tileSize);
  }

  public startLoop(getState: () => RenderBoardState): void {
    this.stopLoop();
    this.lastFrameTime = performance.now();
    const tick = () => {
      this.render(getState());
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private clonePieceMesh(
    faction: Faction,
    type: PieceType,
    side: 'w' | 'b',
    materialId: PieceMaterialId,
    addCollar: boolean,
  ): THREE.Group {
    const template = this.pieceTemplates.get(`${faction}_${type}`);
    if (!template) {
      return new THREE.Group();
    }
    const root = template.clone(true);
    const mats = this.materialLib.getMaterials(materialId);
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const origName = origMat?.name ?? '';
      obj.material = origName.includes('accent') ? mats.accent : mats.body;
      obj.castShadow = true;
      obj.receiveShadow = true;
    });

    if (addCollar) {
      const collar = new THREE.Mesh(this.collarGeo, this.materialLib.getCollarMaterial(side));
      collar.rotation.x = Math.PI / 2;
      collar.position.y = 0.022;
      root.add(collar);
    }

    root.rotation.y =
      side === 'w' ? this.manifest.facingYawRad.white : this.manifest.facingYawRad.black;
    return root;
  }

  private syncPiecesWithBoard(state: RenderBoardState): void {
    const sameMat = state.playerMaterial === state.aiMaterial;
    const sig = [
      state.chess.fen(),
      state.playerFaction,
      state.aiFaction,
      state.playerColor,
      state.playerMaterial,
      state.aiMaterial,
    ].join('|');

    if (sig === this.lastPiecesSignature) return;
    this.lastPiecesSignature = sig;

    while (this.piecesGroup.children.length > 0) {
      this.piecesGroup.remove(this.piecesGroup.children[0]);
    }
    this.pieceNodes.clear();

    const board = state.chess.board();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const cell = board[row][col];
        if (!cell) continue;
        const sq = `${FILES[col]}${8 - row}` as Square;
        const isPlayer = cell.color === state.playerColor;
        const faction = isPlayer ? state.playerFaction : state.aiFaction;
        const matId = isPlayer ? state.playerMaterial : state.aiMaterial;
        const node = this.clonePieceMesh(faction, cell.type, cell.color, matId, sameMat);
        node.userData.square = sq;
        const pos = squareToWorld(sq, this.manifest.tileSize, this.manifest.boardSurfaceY);
        node.position.copy(pos);
        this.piecesGroup.add(node);
        this.pieceNodes.set(sq, node);
      }
    }
  }

  private updateHighlights(state: RenderBoardState, now: number): void {
    const ts = this.manifest.tileSize;
    const sy = this.manifest.boardSurfaceY;

    if (state.lastMove) {
      const pFrom = squareToWorld(state.lastMove.from, ts, sy);
      const pTo = squareToWorld(state.lastMove.to, ts, sy);
      this.lastMoveFromMesh.position.set(pFrom.x, sy + 0.003, pFrom.z);
      this.lastMoveToMesh.position.set(pTo.x, sy + 0.0035, pTo.z);
      this.lastMoveFromMesh.visible = true;
      this.lastMoveToMesh.visible = true;
    } else {
      this.lastMoveFromMesh.visible = false;
      this.lastMoveToMesh.visible = false;
    }

    if (state.hoveredSquare && state.hoveredSquare !== state.selectedSquare) {
      const pHov = squareToWorld(state.hoveredSquare, ts, sy);
      this.hoverMesh.position.set(pHov.x, sy + 0.004, pHov.z);
      this.hoverMesh.visible = true;
    } else {
      this.hoverMesh.visible = false;
    }

    if (state.selectedSquare) {
      const pSel = squareToWorld(state.selectedSquare, ts, sy);
      this.selectedTileMesh.position.set(pSel.x, sy + 0.0045, pSel.z);
      this.selectedHaloMesh.position.set(pSel.x, sy + 0.007, pSel.z);
      this.selectedTileMesh.visible = true;
      this.selectedHaloMesh.visible = true;
    } else {
      this.selectedTileMesh.visible = false;
      this.selectedHaloMesh.visible = false;
    }

    if (state.checkSquare) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.007);
      const pChk = squareToWorld(state.checkSquare, ts, sy);
      this.checkTileMesh.position.set(pChk.x, sy + 0.005, pChk.z);
      this.checkHaloMesh.position.set(pChk.x, sy + 0.008, pChk.z);
      this.checkMat.opacity = 0.28 + pulse * 0.3;
      this.checkHaloMat.opacity = 0.68 + pulse * 0.32;
      this.checkTileMesh.visible = true;
      this.checkHaloMesh.visible = true;
    } else {
      this.checkTileMesh.visible = false;
      this.checkHaloMesh.visible = false;
    }

    for (let i = 0; i < this.legalDotsPool.length; i++) {
      this.legalDotsPool[i].visible = false;
      this.legalCaptureTilesPool[i].visible = false;
      this.legalCaptureRingsPool[i].visible = false;
    }

    let dotIdx = 0;
    let capIdx = 0;
    for (const target of state.legalTargets) {
      const p = squareToWorld(target.to, ts, sy);
      if (target.isCapture) {
        if (capIdx < this.legalCaptureTilesPool.length) {
          const tile = this.legalCaptureTilesPool[capIdx];
          const ring = this.legalCaptureRingsPool[capIdx];
          tile.position.set(p.x, sy + 0.004, p.z);
          ring.position.set(p.x, sy + 0.009, p.z);
          tile.visible = true;
          ring.visible = true;
          capIdx++;
        }
      } else if (dotIdx < this.legalDotsPool.length) {
        const dot = this.legalDotsPool[dotIdx];
        dot.position.set(p.x, sy + 0.008, p.z);
        dot.visible = true;
        dotIdx++;
      }
    }
  }

  private updatePieceTransforms(state: RenderBoardState, now: number, dtSec: number): void {
    const ts = this.manifest.tileSize;
    const sy = this.manifest.boardSurfaceY;
    const liftLerp = 1 - Math.exp(-16 * dtSec);

    const anim = state.animation;
    const animActive = anim !== null && now - anim.startTime < anim.durationMs;

    // Dočasná vyhozená figurka během animace
    if (
      animActive &&
      anim &&
      anim.capturedSquare &&
      anim.capturedFaction &&
      anim.capturedType &&
      anim.capturedColor
    ) {
      const capId = `${anim.startTime}_${anim.capturedSquare}_${anim.capturedType}`;
      if (this.activeCaptureAnimId !== capId) {
        this.clearCapturedGhost();
        this.activeCaptureAnimId = capId;
        const capMatId =
          anim.capturedColor === state.playerColor ? state.playerMaterial : state.aiMaterial;
        const ghost = this.clonePieceMesh(
          anim.capturedFaction,
          anim.capturedType,
          anim.capturedColor,
          capMatId,
          state.playerMaterial === state.aiMaterial,
        );
        const basePos = squareToWorld(anim.capturedSquare, ts, sy);
        ghost.position.copy(basePos);
        this.tempCaptureGroup.add(ghost);
        this.capturedGhost = { node: ghost, basePos };
      }

      if (this.capturedGhost) {
        const capProgress = Math.min(1, (now - anim.startTime) / Math.min(180, anim.durationMs));
        const s = Math.max(0.01, 1 - capProgress);
        this.capturedGhost.node.scale.setScalar(s);
        this.capturedGhost.node.position.set(
          this.capturedGhost.basePos.x,
          sy - capProgress * 0.15,
          this.capturedGhost.basePos.z,
        );
      }
    } else if (this.capturedGhost) {
      this.clearCapturedGhost();
    }

    for (const [sq, node] of this.pieceNodes.entries()) {
      // Animovaná hlavní figurka (již přesunutá v chess.js na `anim.to`)
      if (animActive && anim && sq === anim.to) {
        const rawT = Math.min(1, Math.max(0, (now - anim.startTime) / anim.durationMs));
        const easedT = easeOutCubic(rawT);
        const pFrom = squareToWorld(anim.from, ts, sy);
        const pTo = squareToWorld(anim.to, ts, sy);
        const arcHeight = anim.isKnightJump ? 0.92 : anim.isCapture ? 0.38 : 0.22;
        const lift = Math.sin(Math.PI * rawT) * arcHeight;

        node.position.set(
          THREE.MathUtils.lerp(pFrom.x, pTo.x, easedT),
          sy + lift,
          THREE.MathUtils.lerp(pFrom.z, pTo.z, easedT),
        );
        continue;
      }

      // Animovaná věž při rošádě
      if (animActive && anim?.castleRookFrom && anim.castleRookTo && sq === anim.castleRookTo) {
        const rawT = Math.min(1, Math.max(0, (now - anim.startTime) / anim.durationMs));
        const easedT = easeOutCubic(rawT);
        const rFrom = squareToWorld(anim.castleRookFrom, ts, sy);
        const rTo = squareToWorld(anim.castleRookTo, ts, sy);
        const lift = Math.sin(Math.PI * rawT) * 0.28;
        node.position.set(
          THREE.MathUtils.lerp(rFrom.x, rTo.x, easedT),
          sy + lift,
          THREE.MathUtils.lerp(rFrom.z, rTo.z, easedT),
        );
        continue;
      }

      const restPos = squareToWorld(sq, ts, sy);
      const targetY = state.selectedSquare === sq ? sy + 0.14 : sy;
      node.position.x = restPos.x;
      node.position.z = restPos.z;
      node.position.y = THREE.MathUtils.lerp(node.position.y, targetY, liftLerp);
    }
  }

  private clearCapturedGhost(): void {
    this.activeCaptureAnimId = '';
    while (this.tempCaptureGroup.children.length > 0) {
      this.tempCaptureGroup.remove(this.tempCaptureGroup.children[0]);
    }
    this.capturedGhost = null;
  }

  public render(state: RenderBoardState): void {
    const integrity = verifyCreditsIntegrity();
    if (!integrity.ok) {
      this.stopLoop();
      return;
    }

    const now = performance.now();
    const dtSec = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.lastState = state;

    if (this.cameraPreset) {
      const rawT = (now - this.cameraPreset.startTime) / this.cameraPreset.durationMs;
      if (rawT >= 1) {
        this.applySpherical(
          this.cameraPreset.targetRadius,
          this.cameraPreset.targetPhi,
          this.cameraPreset.targetTheta,
        );
        this.cameraPreset = null;
      } else {
        const t = easeInOutCubic(Math.max(0, rawT));
        this.applySpherical(
          THREE.MathUtils.lerp(this.cameraPreset.startRadius, this.cameraPreset.targetRadius, t),
          THREE.MathUtils.lerp(this.cameraPreset.startPhi, this.cameraPreset.targetPhi, t),
          THREE.MathUtils.lerp(this.cameraPreset.startTheta, this.cameraPreset.targetTheta, t),
        );
      }
    }

    this.controls.update();

    const camKey = `${this.isTopDown() ? 1 : 0}_${this.getAzimuthDeg()}`;
    if (camKey !== this.lastNotifiedCamKey) {
      this.lastNotifiedCamKey = camKey;
      this.onCameraChange?.();
    }

    this.syncPiecesWithBoard(state);
    this.updateHighlights(state, now);
    this.updatePieceTransforms(state, now, dtSec);

    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.stopLoop();
    this.controls.dispose();
    this.materialLib.dispose();
    this.envRenderTarget.dispose();
    this.tileGeo.dispose();
    this.collarGeo.dispose();
    for (const tex of this.boardTextures) tex.dispose();
    for (const tex of this.labelTextures) tex.dispose();
    this.renderer.dispose();
  }
}
