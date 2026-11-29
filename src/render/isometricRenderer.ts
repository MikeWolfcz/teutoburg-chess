import type { Chess, Square } from 'chess.js';
import { verifyCreditsIntegrity } from '../config/credits';
import { resolveAssetUrl } from '../utils/assetUrl';
import type {
  AssetManifest,
  BoardViewManifest,
  CameraViewId,
  Faction,
  PieceColor,
  PieceKey,
  PieceType,
  Point2D,
} from '../types/manifest';

export interface ActiveMoveAnimation {
  from: Square;
  to: Square;
  pieceKey: PieceKey;
  capturedKey?: PieceKey;
  capturedSquare?: Square;
  startTime: number;
  durationMs: number;
}

export interface RenderBoardState {
  chess: Chess;
  playerFaction: Faction;
  aiFaction: Faction;
  playerColor: 'w' | 'b';
  view: CameraViewId;
  selectedSquare: Square | null;
  hoveredSquare: Square | null;
  legalTargets: { to: Square; isCapture: boolean }[];
  lastMove: { from: Square; to: Square } | null;
  checkSquare: Square | null;
  animation: ActiveMoveAnimation | null;
}

interface BoardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;
const VIEW_IDS: CameraViewId[] = ['iso_0', 'iso_90', 'iso_180', 'iso_270', 'top_down'];

export function pointInQuad(px: number, py: number, quad: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = quad.length - 1; i < quad.length; j = i++) {
    const xi = quad[i].x;
    const yi = quad[i].y;
    const xj = quad[j].x;
    const yj = quad[j].y;

    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function pointToQuadEdgeDistance(px: number, py: number, quad: Point2D[]): number {
  if (quad.length === 0) return Infinity;
  let minDist = Infinity;
  for (let i = 0; i < quad.length; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % quad.length];
    const dist = pointToSegmentDistance(px, py, a.x, a.y, b.x, b.y);
    if (dist < minDist) minDist = dist;
  }
  return minDist;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Nepodařilo se načíst obrázek: ${src}`));
    img.src = src;
  });
}

export class IsometricRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private manifest: AssetManifest;
  private boardImages = new Map<CameraViewId, HTMLImageElement>();
  private pieceImages = new Map<PieceKey, HTMLImageElement>();
  private boardRect: BoardRect = { x: 0, y: 0, width: 800, height: 600 };
  private lastState: RenderBoardState | null = null;
  private rafId: number | null = null;

  private constructor(
    canvas: HTMLCanvasElement,
    manifest: AssetManifest,
    boardImages: Map<CameraViewId, HTMLImageElement>,
    pieceImages: Map<PieceKey, HTMLImageElement>,
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Nelze získat 2D kontext Canvasu.');
    }
    this.ctx = ctx;
    this.manifest = manifest;
    this.boardImages = boardImages;
    this.pieceImages = pieceImages;
  }

  public static async create(canvas: HTMLCanvasElement): Promise<IsometricRenderer> {
    const integrity = verifyCreditsIntegrity();
    if (!integrity.ok) {
      throw new Error(integrity.reason ?? 'Porušení integrity autorských práv.');
    }

    const res = await fetch(resolveAssetUrl('assets/manifest.json'));
    if (!res.ok) {
      throw new Error(`Chyba načítání manifest.json (HTTP ${res.status})`);
    }
    const manifest = (await res.json()) as AssetManifest;

    const boardEntries = await Promise.all(
      VIEW_IDS.map(async (vid) => [vid, await loadImage(resolveAssetUrl(manifest.views[vid].file))] as const),
    );
    const boardImages = new Map<CameraViewId, HTMLImageElement>(boardEntries);

    const pieceEntries = Object.entries(manifest.pieces) as [
      PieceKey,
      AssetManifest['pieces'][PieceKey],
    ][];
    const loadedPieces = await Promise.all(
      pieceEntries.map(async ([key, meta]) => [key, await loadImage(resolveAssetUrl(meta.file))] as const),
    );
    const pieceMap = new Map<PieceKey, HTMLImageElement>(loadedPieces);
    return new IsometricRenderer(canvas, manifest, boardImages, pieceMap);
  }

  public getManifest(): AssetManifest {
    return this.manifest;
  }

  public getPieceImageSrc(faction: Faction, color: PieceColor, type: PieceType): string {
    const key: PieceKey = `${faction}_${color}_${type}`;
    return resolveAssetUrl(this.manifest.pieces[key].file);
  }

  private computeBoardRect(
    viewMeta: BoardViewManifest,
    overrideCssW?: number,
    overrideCssH?: number,
  ): BoardRect {
    const rect =
      overrideCssW !== undefined && overrideCssH !== undefined
        ? null
        : this.canvas.getBoundingClientRect();
    const cssW = overrideCssW ?? (rect?.width || 800);
    const cssH = overrideCssH ?? (rect?.height || 600);
    const boardAspect = viewMeta.width / viewMeta.height;
    const topHeadroom = viewMeta.isTopDown ? cssH * 0.015 : cssH * 0.045;
    const availH = cssH - topHeadroom;

    let drawW = cssW;
    let drawH = drawW / boardAspect;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * boardAspect;
    }

    return {
      x: (cssW - drawW) * 0.5,
      y: topHeadroom + (availH - drawH) * 0.5,
      width: drawW,
      height: drawH,
    };
  }

  private syncCanvasSize(): { cssW: number; cssH: number; dpr: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    return { cssW: rect.width, cssH: rect.height, dpr };
  }

  public resize(): void {
    const dims = this.syncCanvasSize();
    if (!dims) return;

    const activeView = this.lastState?.view ?? 'iso_0';
    this.boardRect = this.computeBoardRect(this.manifest.views[activeView], dims.cssW, dims.cssH);

    if (this.lastState) {
      this.render(this.lastState);
    }
  }

  private normToCanvas(pt: Point2D, boardRect: BoardRect): Point2D {
    return {
      x: boardRect.x + pt.x * boardRect.width,
      y: boardRect.y + pt.y * boardRect.height,
    };
  }

  public hitTest(
    clientX: number,
    clientY: number,
    view: CameraViewId,
    tolerancePx = 0,
  ): Square | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    const viewMeta = this.manifest.views[view];
    const boardRect = this.computeBoardRect(viewMeta, rect.width, rect.height);

    const entries = Object.entries(viewMeta.squares);
    const quads: { sq: Square; quad: Point2D[]; center: Point2D }[] = [];

    for (const [sq, sqMeta] of entries) {
      const quad = sqMeta.corners.map((c) => this.normToCanvas(c, boardRect));
      if (pointInQuad(px, py, quad)) {
        return sq as Square;
      }
      if (tolerancePx > 0) {
        quads.push({
          sq: sq as Square,
          quad,
          center: this.normToCanvas(sqMeta.center, boardRect),
        });
      }
    }

    if (tolerancePx <= 0) return null;

    let bestSq: Square | null = null;
    let bestEdgeDist = Infinity;
    let bestCenterDist = Infinity;

    for (const entry of quads) {
      const edgeDist = pointToQuadEdgeDistance(px, py, entry.quad);
      const centerDist = Math.hypot(px - entry.center.x, py - entry.center.y);
      if (
        edgeDist < bestEdgeDist - 1e-6 ||
        (Math.abs(edgeDist - bestEdgeDist) <= 1e-6 && centerDist < bestCenterDist)
      ) {
        bestEdgeDist = edgeDist;
        bestCenterDist = centerDist;
        bestSq = entry.sq;
      }
    }

    return bestEdgeDist <= tolerancePx ? bestSq : null;
  }

  public startLoop(getState: () => RenderBoardState): void {
    this.stopLoop();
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

  public render(state: RenderBoardState): void {
    const integrity = verifyCreditsIntegrity();
    if (!integrity.ok) {
      this.stopLoop();
      return;
    }

    this.lastState = state;
    const dims = this.syncCanvasSize();
    const ctx = this.ctx;
    const dpr = dims?.dpr ?? Math.min(window.devicePixelRatio || 1, 2);
    const cssW = dims?.cssW ?? this.canvas.width / dpr;
    const cssH = dims?.cssH ?? this.canvas.height / dpr;

    const viewMeta = this.manifest.views[state.view];
    const boardImg = this.boardImages.get(state.view);
    if (!viewMeta || !boardImg) return;

    this.boardRect = this.computeBoardRect(viewMeta, cssW, cssH);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // 1) Deska pro zvolený pohled
    ctx.drawImage(
      boardImg,
      this.boardRect.x,
      this.boardRect.y,
      this.boardRect.width,
      this.boardRect.height,
    );

    // 2) Zvýraznění políček (poslední tah, výběr, hover, šach, legální tahy)
    this.drawHighlights(ctx, state, viewMeta);

    // 3) Souřadnice kolem desky podle aktivního pohledu
    this.drawBoardLabels(ctx, viewMeta);

    // 4) Figurky s dynamickým Painter's algoritmem nebo taktickým centrováním shora
    this.drawPieces(ctx, state, viewMeta);

    ctx.restore();
  }

  private drawSquareQuad(
    ctx: CanvasRenderingContext2D,
    viewMeta: BoardViewManifest,
    sq: string,
    fillStyle: string,
    strokeStyle?: string,
    lineWidth = 1.5,
  ): void {
    const sqMeta = viewMeta.squares[sq];
    if (!sqMeta) return;
    const pts = sqMeta.corners.map((c) => this.normToCanvas(c, this.boardRect));
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = fillStyle;
    ctx.fill();
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  private drawHighlights(
    ctx: CanvasRenderingContext2D,
    state: RenderBoardState,
    viewMeta: BoardViewManifest,
  ): void {
    const { lastMove, selectedSquare, hoveredSquare, legalTargets, checkSquare } = state;
    const ySquash = viewMeta.isTopDown ? 1.0 : 0.70;

    if (lastMove) {
      this.drawSquareQuad(
        ctx,
        viewMeta,
        lastMove.from,
        'rgba(218, 165, 62, 0.24)',
        'rgba(240, 194, 96, 0.55)',
        1.2,
      );
      this.drawSquareQuad(
        ctx,
        viewMeta,
        lastMove.to,
        'rgba(218, 165, 62, 0.32)',
        'rgba(246, 206, 110, 0.78)',
        1.5,
      );
    }

    if (hoveredSquare && hoveredSquare !== selectedSquare) {
      this.drawSquareQuad(
        ctx,
        viewMeta,
        hoveredSquare,
        'rgba(255, 240, 200, 0.10)',
        'rgba(255, 232, 178, 0.35)',
        1.1,
      );
    }

    if (selectedSquare) {
      this.drawSquareQuad(
        ctx,
        viewMeta,
        selectedSquare,
        'rgba(248, 204, 90, 0.44)',
        'rgba(255, 232, 150, 0.98)',
        2.4,
      );
    }

    if (checkSquare) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.007);
      this.drawSquareQuad(
        ctx,
        viewMeta,
        checkSquare,
        `rgba(205, 32, 42, ${0.30 + pulse * 0.28})`,
        `rgba(255, 88, 88, ${0.75 + pulse * 0.25})`,
        2.2,
      );
    }

    for (const target of legalTargets) {
      const meta = viewMeta.squares[target.to];
      if (!meta) continue;
      const center = this.normToCanvas(meta.center, this.boardRect);
      const corners = meta.corners.map((c) => this.normToCanvas(c, this.boardRect));
      const rx = Math.hypot(corners[2].x - corners[0].x, corners[2].y - corners[0].y) * 0.19;

      if (target.isCapture) {
        this.drawSquareQuad(
          ctx,
          viewMeta,
          target.to,
          'rgba(216, 52, 46, 0.32)',
          'rgba(255, 124, 98, 0.96)',
          2.2,
        );
        ctx.save();
        ctx.translate(center.x, center.y);
        ctx.scale(1.0, ySquash);
        ctx.beginPath();
        ctx.arc(0, 0, rx * 1.55, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(18, 12, 10, 0.78)';
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, rx * 1.55, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 214, 140, 0.98)';
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.restore();
      } else {
        this.drawSquareQuad(
          ctx,
          viewMeta,
          target.to,
          'rgba(246, 212, 134, 0.14)',
          'rgba(246, 212, 134, 0.45)',
          1.2,
        );
        ctx.save();
        ctx.translate(center.x, center.y);
        ctx.scale(1.0, ySquash);
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(5.5, rx * 0.65), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(252, 222, 146, 0.94)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(16, 14, 10, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private drawBoardLabels(ctx: CanvasRenderingContext2D, viewMeta: BoardViewManifest): void {
    ctx.save();
    const fontSize = Math.max(10, Math.round(this.boardRect.width * (viewMeta.isTopDown ? 0.015 : 0.012)));
    ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(232, 212, 174, 0.82)';

    const avgY = (sqs: string[]): number =>
      sqs.reduce((sum, s) => sum + (viewMeta.squares[s]?.center.y ?? 0), 0) / sqs.length;

    // Vyber přední hranu pro písmena (řada 1 vs řada 8) a pro čísla (sloupec a vs h)
    const rank1Sqs = FILES.map((f) => `${f}1`);
    const rank8Sqs = FILES.map((f) => `${f}8`);
    const fileRankEdge = avgY(rank1Sqs) >= avgY(rank8Sqs) ? '1' : '8';
    const fileInnerRank = fileRankEdge === '1' ? '2' : '7';

    const fileASqs = RANKS.map((r) => `a${r}`);
    const fileHSqs = RANKS.map((r) => `h${r}`);
    const rankFileEdge = viewMeta.isTopDown
      ? 'a'
      : avgY(fileASqs) >= avgY(fileHSqs)
        ? 'a'
        : 'h';
    const rankInnerFile = rankFileEdge === 'a' ? 'b' : 'g';

    const offsetFactor = viewMeta.isTopDown ? 0.72 : 0.78;

    for (const f of FILES) {
      const edgeMeta = viewMeta.squares[`${f}${fileRankEdge}`];
      const innerMeta = viewMeta.squares[`${f}${fileInnerRank}`];
      if (!edgeMeta || !innerMeta) continue;
      const pEdge = this.normToCanvas(edgeMeta.center, this.boardRect);
      const pInner = this.normToCanvas(innerMeta.center, this.boardRect);
      const ox = (pEdge.x - pInner.x) * offsetFactor;
      const oy = (pEdge.y - pInner.y) * offsetFactor;
      ctx.fillText(f.toUpperCase(), pEdge.x + ox, pEdge.y + oy);
    }

    for (const r of RANKS) {
      const edgeMeta = viewMeta.squares[`${rankFileEdge}${r}`];
      const innerMeta = viewMeta.squares[`${rankInnerFile}${r}`];
      if (!edgeMeta || !innerMeta) continue;
      const pEdge = this.normToCanvas(edgeMeta.center, this.boardRect);
      const pInner = this.normToCanvas(innerMeta.center, this.boardRect);
      const ox = (pEdge.x - pInner.x) * offsetFactor;
      const oy = (pEdge.y - pInner.y) * offsetFactor;
      ctx.fillText(r, pEdge.x + ox, pEdge.y + oy);
    }

    ctx.restore();
  }

  private drawPieces(
    ctx: CanvasRenderingContext2D,
    state: RenderBoardState,
    viewMeta: BoardViewManifest,
  ): void {
    const now = performance.now();
    const anim = state.animation;
    const animActive = anim !== null && now - anim.startTime < anim.durationMs;
    const animT = anim && animActive ? easeOutCubic((now - anim.startTime) / anim.durationMs) : 1;
    const rawT = anim && animActive ? (now - anim.startTime) / anim.durationMs : 1;

    interface DrawItem {
      key: PieceKey;
      canvasX: number;
      canvasY: number;
      groundY: number;
      alpha: number;
    }

    const items: DrawItem[] = [];
    const board = state.chess.board();

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const cell = board[row][col];
        if (!cell) continue;
        const sq = `${FILES[col]}${8 - row}` as Square;

        if (animActive && anim && sq === anim.to) {
          continue;
        }

        const faction = cell.color === state.playerColor ? state.playerFaction : state.aiFaction;
        const colorName: PieceColor = cell.color === 'w' ? 'white' : 'black';
        const key: PieceKey = `${faction}_${colorName}_${cell.type}`;
        const sqMeta = viewMeta.squares[sq];
        if (!sqMeta) continue;
        const pos = this.normToCanvas(sqMeta.center, this.boardRect);
        items.push({
          key,
          canvasX: pos.x,
          canvasY: pos.y,
          groundY: pos.y,
          alpha: 1,
        });
      }
    }

    if (animActive && anim?.capturedKey && anim.capturedSquare) {
      const fadeProgress = Math.min(1, (now - anim.startTime) / 140);
      if (fadeProgress < 1) {
        const capMeta = viewMeta.squares[anim.capturedSquare];
        if (capMeta) {
          const capPos = this.normToCanvas(capMeta.center, this.boardRect);
          items.push({
            key: anim.capturedKey,
            canvasX: capPos.x,
            canvasY: capPos.y,
            groundY: capPos.y - 0.5,
            alpha: 1 - fadeProgress,
          });
        }
      }
    }

    if (animActive && anim) {
      const fromMeta = viewMeta.squares[anim.from];
      const toMeta = viewMeta.squares[anim.to];
      if (fromMeta && toMeta) {
        const p0 = this.normToCanvas(fromMeta.center, this.boardRect);
        const p1 = this.normToCanvas(toMeta.center, this.boardRect);
        const arcLift = viewMeta.isTopDown
          ? 0
          : Math.sin(Math.PI * rawT) * this.boardRect.height * 0.036;
        const curGroundY = p0.y + (p1.y - p0.y) * animT;
        items.push({
          key: anim.pieceKey,
          canvasX: p0.x + (p1.x - p0.x) * animT,
          canvasY: curGroundY - arcLift,
          groundY: curGroundY + 0.5,
          alpha: 1,
        });
      }
    }

    // Painter's algorithm: podle Y souřadnice kotvicího bodu na obrazovce (zadní nahoře -> přední dole)
    items.sort((a, b) => a.groundY - b.groundY);

    let topDownSqSize = 0;
    if (viewMeta.isTopDown) {
      const refSq = viewMeta.squares.e4;
      if (refSq) {
        const c0 = this.normToCanvas(refSq.corners[0], this.boardRect);
        const c1 = this.normToCanvas(refSq.corners[1], this.boardRect);
        topDownSqSize = Math.hypot(c1.x - c0.x, c1.y - c0.y);
      }
    }

    const isoSpriteW = this.boardRect.width * viewMeta.scaleToBoardWidth;
    for (const item of items) {
      const img = this.pieceImages.get(item.key);
      const pieceMeta = this.manifest.pieces[item.key];
      if (!img || !pieceMeta) continue;

      let drawX: number;
      let drawY: number;
      let spriteW: number;
      let spriteH: number;

      if (viewMeta.isTopDown && topDownSqSize > 0) {
        // V taktickém pohledu shora vykreslíme figurky kompaktně přímo na střed čtverce
        spriteH = topDownSqSize * 1.14;
        spriteW = spriteH * (pieceMeta.width / pieceMeta.height);
        drawX = item.canvasX - spriteW * 0.5;
        drawY = item.canvasY - spriteH * 0.56;
      } else {
        spriteW = isoSpriteW;
        spriteH = spriteW * (pieceMeta.height / pieceMeta.width);
        drawX = item.canvasX - pieceMeta.anchor.x * spriteW;
        drawY = item.canvasY - pieceMeta.anchor.y * spriteH;
      }

      ctx.save();
      if (item.alpha < 1) {
        ctx.globalAlpha = item.alpha;
      }
      ctx.drawImage(img, drawX, drawY, spriteW, spriteH);
      ctx.restore();
    }
  }
}
