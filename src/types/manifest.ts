export type Faction = 'roman' | 'german' | 'classic';
export type PieceColor = 'white' | 'black';
export type PieceType = 'p' | 'r' | 'n' | 'b' | 'q' | 'k';
export type PieceKey = `${Faction}_${PieceColor}_${PieceType}`;
export type ModelPieceKey = `${Faction}_${PieceType}`;
export type PieceMaterialId = 'marble' | 'obsidian' | 'gold' | 'silver' | 'bronze';

export interface ModelPieceMeta {
  faction: Faction;
  type: PieceType;
  file: string;
  height: number;
  radius: number;
  boundingRadius: number;
  triangles: number;
  fileSizeBytes: number;
  materials: string[];
}

export interface ModelsManifest {
  version: number;
  units: string;
  coordinateSystem: string;
  tileSize: number;
  boardSurfaceY: number;
  boardBounds: {
    playingField: { minX: number; maxX: number; minZ: number; maxZ: number };
    a1Center: { x: number; y: number; z: number };
    h8Center: { x: number; y: number; z: number };
    a1IsDark: boolean;
  };
  frontAxis: string;
  facingYawRad: {
    white: number;
    black: number;
  };
  pieceMaterialSlots: string[];
  board: {
    file: string;
    width: number;
    depth: number;
    height: number;
    minY: number;
    maxY: number;
    triangles: number;
    fileSizeBytes: number;
    materials: string[];
  };
  pieces: Record<ModelPieceKey, ModelPieceMeta>;
}

export type IsoViewId = 'iso_0' | 'iso_90' | 'iso_180' | 'iso_270';
export type CameraViewId = IsoViewId | 'top_down';

export interface Point2D {
  x: number;
  y: number;
}

export interface SquareManifest {
  center: Point2D;
  corners: [Point2D, Point2D, Point2D, Point2D];
  depth: number;
}

export interface PieceManifest {
  file: string;
  width: number;
  height: number;
  anchor: Point2D;
}

export interface BoardManifest {
  file: string;
  width: number;
  height: number;
  orthoScale: number;
  pieceOrthoScale: number;
  scaleToBoardWidth: number;
}

export interface BoardViewManifest extends BoardManifest {
  isTopDown: boolean;
  squares: Record<string, SquareManifest>;
}

export interface AssetManifest {
  version: number;
  board: BoardManifest;
  squares: Record<string, SquareManifest>;
  views: Record<CameraViewId, BoardViewManifest>;
  pieces: Record<PieceKey, PieceManifest>;
}
