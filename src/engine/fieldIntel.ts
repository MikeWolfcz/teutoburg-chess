import type { Chess, Move, PieceSymbol, Square } from 'chess.js';
import type { CandidateMove } from './snitchWorker';
import type { PlayerColor } from '../types/game';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NAMES_NOM_CZ: Record<PieceSymbol, string> = {
  p: 'pěšec',
  n: 'jezdec',
  b: 'střelec',
  r: 'věž',
  q: 'dáma',
  k: 'král',
};

export interface FieldIntelligenceResult {
  promptBlock: string;
  threatenedSummary: string | null;
  loopAvoidMoves: string[];
}

function toUci(m: Move): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

export function buildFieldIntelligence(params: {
  chess: Chess;
  aiColor: PlayerColor;
  legalMovesVerbose: Move[];
  candidateMoves: CandidateMove[];
}): FieldIntelligenceResult {
  const { chess, aiColor, legalMovesVerbose, candidateMoves } = params;
  const oppColor: PlayerColor = aiColor === 'w' ? 'b' : 'w';

  // 1) Ohrožené vlastní figury
  interface ThreatenedPiece {
    square: Square;
    type: PieceSymbol;
    reason: string;
    severity: number;
  }

  const threatened: ThreatenedPiece[] = [];
  const board = chess.board();

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const cell = board[row][col];
      if (!cell || cell.color !== aiColor || cell.type === 'k') continue;

      const sq = `${FILES[col]}${8 - row}` as Square;
      const oppAttackers = chess.attackers(sq, oppColor);
      if (oppAttackers.length === 0) continue;

      const defenders = chess.attackers(sq, aiColor);
      const val = PIECE_VALUES[cell.type];
      const attackedByLower = oppAttackers.some((attSq) => {
        const att = chess.get(attSq);
        return att ? PIECE_VALUES[att.type] < val : false;
      });

      if (defenders.length === 0) {
        threatened.push({
          square: sq,
          type: cell.type,
          reason: 'nebráněná!',
          severity: val * 10 + 5,
        });
      } else if (attackedByLower) {
        threatened.push({
          square: sq,
          type: cell.type,
          reason: 'napadena slabší figurou!',
          severity: val * 10 + 4,
        });
      } else if (oppAttackers.length > defenders.length || val >= 5) {
        threatened.push({
          square: sq,
          type: cell.type,
          reason: 'pod útokem',
          severity: val * 10,
        });
      }
    }
  }

  threatened.sort((a, b) => b.severity - a.severity);

  let threatenedSummary: string | null = null;
  if (chess.inCheck() || threatened.length > 0) {
    const parts: string[] = [];
    if (chess.inCheck()) {
      parts.push('TVŮJ KRÁL JE V ŠACHU');
    }
    if (threatened.length > 0) {
      const list = threatened
        .slice(0, 4)
        .map((t) => `${PIECE_NAMES_NOM_CZ[t.type]} na ${t.square} (${t.reason})`)
        .join(', ');
      parts.push(`Ohrožené figury: ${list}`);
    }
    threatenedSummary = parts.join(' | ');
  }

  // 2) Aktivní tahy (braní, šachy, maty)
  const tacticalMoves = legalMovesVerbose
    .filter((m) => m.isCapture() || m.san.includes('+') || m.san.includes('#'))
    .sort((a, b) => {
      const score = (m: Move): number => {
        let s = 0;
        if (m.san.includes('#')) s += 1000;
        if (m.san.includes('+')) s += 40;
        if (m.captured) s += PIECE_VALUES[m.captured] * 15 - PIECE_VALUES[m.piece];
        return s;
      };
      return score(b) - score(a);
    })
    .slice(0, 10);

  const activeMovesLine =
    tacticalMoves.length > 0
      ? tacticalMoves
          .map((m) => `${toUci(m)} (${m.san}${m.san.includes('#') ? ' MAT!' : ''})`)
          .join(', ')
      : 'Žádná přímá braní ani šachy – rozvíjej figury do centra a obsazuj volné linie.';

  // 3) Detekce cyklování jednou figurou (Anti-Loop)
  const historyVerbose = chess.history({ verbose: true });
  const aiHistory = historyVerbose.filter((m) => m.color === aiColor).slice(-3);
  const lastAiMove = aiHistory[aiHistory.length - 1];
  const prevAiMove = aiHistory[aiHistory.length - 2];

  const loopAvoidMoves: string[] = [];
  if (lastAiMove) {
    for (const m of legalMovesVerbose) {
      if (
        m.from === lastAiMove.to &&
        m.to === lastAiMove.from &&
        !m.isCapture() &&
        !m.san.includes('+') &&
        !m.san.includes('#')
      ) {
        loopAvoidMoves.push(toUci(m));
      }
    }
  }

  const repeatedSamePiece =
    Boolean(lastAiMove && prevAiMove && prevAiMove.to === lastAiMove.from && !lastAiMove.isCapture());

  const antiLoopLines: string[] = [];
  if (loopAvoidMoves.length > 0 || repeatedSamePiece) {
    const recentStr = aiHistory.map((m) => toUci(m)).join(' -> ');
    const avoidStr = loopAvoidMoves.length > 0 ? ` Vyhni se návratu: ${loopAvoidMoves.join(', ')}.` : '';
    antiLoopLines.push(
      `ZÁKAZ CYKLENÍ (poslední tvé tahy: ${recentStr}): Netáhni znovu tou samou figurou tam a zpět, pokud tím neodvracíš přímý mat nebo nezískáváš figuru. Aktivuj ostatní části armády!${avoidStr}`,
    );
  } else {
    antiLoopLines.push(
      `ZÁKAZ CYKLENÍ: Netáhni tou samou figurou tam a zpět bez taktického zisku – zapojuj do boje i zbylé figury.`,
    );
  }

  // 4) Doporučení polních velitelů (MultiPV ze Stockfishe + záloha)
  const uciToSan = new Map<string, string>();
  for (const m of legalMovesVerbose) {
    uciToSan.set(toUci(m), m.san);
  }

  const commanderPicks: string[] = [];
  const usedUci = new Set<string>();
  for (const cand of candidateMoves.slice(0, 4)) {
    const san = uciToSan.get(cand.uci);
    if (!san) continue;
    usedUci.add(cand.uci);
    commanderPicks.push(`${cand.uci} (${san}, ${cand.scoreText})`);
  }

  // Pokud by Stockfish vrátil méně než 3 návrhy, doplníme aktivní necyklické tahy
  if (commanderPicks.length < 3) {
    const loopSet = new Set(loopAvoidMoves);
    const extras = [...tacticalMoves, ...legalMovesVerbose].filter((m) => {
      const u = toUci(m);
      return !usedUci.has(u) && !loopSet.has(u);
    });
    for (const m of extras) {
      if (commanderPicks.length >= 3) break;
      const u = toUci(m);
      usedUci.add(u);
      commanderPicks.push(`${u} (${m.san})`);
    }
  }

  const lines: string[] = [
    `POLNÍ ROZVĚDKA (taktické shrnutí pozice):`,
    threatenedSummary
      ? `- KRITICKÉ OHROŽENÍ: ${threatenedSummary}`
      : `- KRITICKÉ OHROŽENÍ: Žádná z tvých figur nestojí nechráněně pod přímým úderem.`,
    `- AKTIVNÍ TAHY (braní a šachy): ${activeMovesLine}`,
    `- ${antiLoopLines[0]}`,
    `- [DOPORUČENÍ VELITELŮ]: ${commanderPicks.join(' | ')} — Můžeš vybrat některý z těchto návrhů velitelů (nebo jiný legální tah z hlavního seznamu, pokud máš vlastní agresivní plán), ale nesmíš nechat zadarmo ničit zbytek šachovnice.`,
  ];

  return {
    promptBlock: lines.join('\n'),
    threatenedSummary,
    loopAvoidMoves,
  };
}
