export type Faction = 'roman' | 'german' | 'classic';
export type PieceColor = 'white' | 'black';
export type PieceType = 'p' | 'r' | 'n' | 'b' | 'q' | 'k';
export type PieceKey = `${Faction}_${PieceColor}_${PieceType}`;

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
