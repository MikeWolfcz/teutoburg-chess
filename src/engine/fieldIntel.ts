import type { Chess, Move, PieceSymbol, Square } from 'chess.js';
import type { CandidateMove } from './snitchWorker';
import type { DifficultyLevel, PlayerColor, SnitchAnalysis } from '../types/game';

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

function describeCandidateStrength(cand: CandidateMove, rankIndex: number, bestCp: number): string {
  if (cand.matePov !== null) {
    return cand.matePov > 0 ? 'vítězný útok' : 'nutná obrana';
  }
  if (rankIndex === 0 && cand.scoreCpPov >= 150) {
    return 'velmi silný tah';
  }
  const diff = bestCp - cand.scoreCpPov;
  if (diff <= 40) return 'silný tah';
  if (diff <= 120) return 'hratelný tah';
  return 'riskantnější tah';
}

function pickRandomSubset<T>(items: T[], count: number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

function pickEasySampleMoves(legalMovesVerbose: Move[], loopAvoidMoves: string[]): Move[] {
  const loopSet = new Set(loopAvoidMoves);
  const calm = legalMovesVerbose.filter(
    (m) =>
      !m.san.includes('#') &&
      (!m.captured || PIECE_VALUES[m.captured] < 3) &&
      !loopSet.has(toUci(m)),
  );
  const picked = pickRandomSubset(calm, 3);
  if (picked.length < 3) {
    const pickedUci = new Set(picked.map(toUci));
    const rest = legalMovesVerbose.filter((m) => !pickedUci.has(toUci(m)));
    picked.push(...pickRandomSubset(rest, 3 - picked.length));
  }
  return picked;
}

export function buildFieldIntelligence(params: {
  chess: Chess;
  aiColor: PlayerColor;
  legalMovesVerbose: Move[];
  candidateMoves: CandidateMove[];
  difficulty: DifficultyLevel;
  snitchAnalysis?: SnitchAnalysis;
}): FieldIntelligenceResult {
  const { chess, aiColor, legalMovesVerbose, candidateMoves, difficulty, snitchAnalysis } = params;
  const oppColor: PlayerColor = aiColor === 'w' ? 'b' : 'w';

  // 1) Ohrožené vlastní figury
  interface ThreatenedPiece {
    square: Square;
    type: PieceSymbol;
    reason: string;
    severity: number;
    isDirectHanging: boolean;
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
          isDirectHanging: true,
        });
      } else if (attackedByLower) {
        threatened.push({
          square: sq,
          type: cell.type,
          reason: 'napadena slabší figurou!',
          severity: val * 10 + 4,
          isDirectHanging: true,
        });
      } else if (oppAttackers.length > defenders.length || val >= 5) {
        threatened.push({
          square: sq,
          type: cell.type,
          reason: 'pod útokem',
          severity: val * 10,
          isDirectHanging: false,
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

  const uciToSan = new Map<string, string>();
  for (const m of legalMovesVerbose) {
    uciToSan.set(toUci(m), m.san);
  }

  // Snadná obtížnost: neposílá nejlepší tahy ze Stockfishe, pouze 3 běžné/suboptimální legální tahy bez hodnocení
  if (difficulty === 'easy') {
    const sampleMoves = pickEasySampleMoves(legalMovesVerbose, loopAvoidMoves);
    const sampleText = sampleMoves.map((m) => `${toUci(m)} (${m.san})`).join(', ');
    const lines = [
      `POLNÍ ROZVĚDKA (úroveň Snadná – bez taktické podpory):`,
      `- Příklad několika běžných legálních tahů bez hodnocení (jen pro jistotu legality): ${sampleText}`,
      `- ${antiLoopLines[0]}`,
    ];
    return {
      promptBlock: lines.join('\n'),
      threatenedSummary: null,
      loopAvoidMoves,
    };
  }

  // Normální obtížnost: top 3 kandidáti se slovním náznakem síly + upozornění na přímé visící figury nebo šach
  if (difficulty === 'normal') {
    const directHanging = threatened.filter((t) => t.isDirectHanging);
    const directParts: string[] = [];
    if (chess.inCheck()) {
      directParts.push('TVŮJ KRÁL JE V ŠACHU');
    }
    if (directHanging.length > 0) {
      directParts.push(
        `Přímé visící figury: ${directHanging
          .slice(0, 3)
          .map((t) => `${PIECE_NAMES_NOM_CZ[t.type]} na ${t.square} (${t.reason})`)
          .join(', ')}`,
      );
    }
    const directSummary = directParts.length > 0 ? directParts.join(' | ') : null;

    const top3 = candidateMoves.slice(0, 3);
    const bestCp = top3[0]?.scoreCpPov ?? 0;
    const normalPicks: string[] = [];
    const usedUci = new Set<string>();

    top3.forEach((cand, idx) => {
      const san = uciToSan.get(cand.uci);
      if (!san) return;
      usedUci.add(cand.uci);
      const strength = describeCandidateStrength(cand, idx, bestCp);
      normalPicks.push(`#${idx + 1} ${cand.uci} (${san} – ${strength})`);
    });

    if (normalPicks.length < 3) {
      const loopSet = new Set(loopAvoidMoves);
      const extras = [...tacticalMoves, ...legalMovesVerbose].filter((m) => {
        const u = toUci(m);
        return !usedUci.has(u) && !loopSet.has(u);
      });
      for (const m of extras) {
        if (normalPicks.length >= 3) break;
        const u = toUci(m);
        usedUci.add(u);
        normalPicks.push(`#${normalPicks.length + 1} ${u} (${m.san} – záložní volba)`);
      }
    }

    const lines = [
      `POLNÍ ROZVĚDKA (úroveň Normální):`,
      directSummary
        ? `- PŘÍMÉ OHROŽENÍ: ${directSummary}`
        : `- PŘÍMÉ OHROŽENÍ: Žádná z tvých figur přímo nevisí pod úderem.`,
      `- ${antiLoopLines[0]}`,
      `- [DOPORUČENÍ VELITELŮ – top 3 kandidáti]: ${normalPicks.join(' | ')} — Vybírej rozumně mezi návrhy #1 až #3 podle průběhu partie.`,
    ];

    return {
      promptBlock: lines.join('\n'),
      threatenedSummary: directSummary,
      loopAvoidMoves,
    };
  }

  // Těžká obtížnost: maximum taktických dat, přesné cp/mate, detekce hrubky hráče i strategický plán
  const top3Hard = candidateMoves.slice(0, 3);
  const hardPicks: string[] = [];
  const usedUci = new Set<string>();

  top3Hard.forEach((cand, idx) => {
    const san = uciToSan.get(cand.uci);
    if (!san) return;
    usedUci.add(cand.uci);
    const evalDesc =
      cand.matePov !== null
        ? cand.matePov > 0
          ? `NUCENÝ MAT v ${cand.matePov}`
          : `soupeř hrozí matem v ${Math.abs(cand.matePov)}`
        : `${cand.scoreText} pěšce (${cand.scoreCpPov >= 0 ? '+' : ''}${cand.scoreCpPov} cp)`;
    hardPicks.push(`#${idx + 1} ${cand.uci} (${san}: ${evalDesc})`);
  });

  if (hardPicks.length < 3) {
    const loopSet = new Set(loopAvoidMoves);
    const extras = [...tacticalMoves, ...legalMovesVerbose].filter((m) => {
      const u = toUci(m);
      return !usedUci.has(u) && !loopSet.has(u);
    });
    for (const m of extras) {
      if (hardPicks.length >= 3) break;
      const u = toUci(m);
      usedUci.add(u);
      hardPicks.push(`#${hardPicks.length + 1} ${u} (${m.san})`);
    }
  }

  let blunderLine =
    'Začátek partie nebo vyrovnaná pozice – drž maximální tlak na centrum a koordinaci figur.';
  if (snitchAnalysis) {
    if (snitchAnalysis.verdict === 'BLUNDER' || snitchAnalysis.verdict === 'MISSED_MATE') {
      blunderLine = `HRUBKA HRÁČE DETEKOVÁNA (${snitchAnalysis.verdict}, ztráta ${snitchAnalysis.cpLoss} cp, stav ${snitchAnalysis.beforeScoreText} -> ${snitchAnalysis.afterScoreText}) – okamžitě chybu nekompromisně potrestat!`;
    } else if (snitchAnalysis.verdict === 'INACCURACY') {
      blunderLine = `Nepřesnost hráče (ztráta ${snitchAnalysis.cpLoss} cp, stav ${snitchAnalysis.beforeScoreText} -> ${snitchAnalysis.afterScoreText}) – převezmi iniciativu a stupňuj tlak.`;
    } else {
      blunderLine = `Poslední tah hráče byl bez hrubky (hodnocení pozice hráče: ${snitchAnalysis.afterScoreText}) – hledej nejpřesnější taktický či poziční úder.`;
    }
  }

  const topCand = top3Hard[0];
  let planGoal = 'získej poziční převahu v centru a aktivuj nejhůře postavenou figuru';
  if (topCand?.matePov !== null && topCand?.matePov !== undefined && topCand.matePov > 0) {
    planGoal = `dotáhni NUCENÝ MAT v ${topCand.matePov} tazích`;
  } else if (snitchAnalysis?.verdict === 'BLUNDER' || snitchAnalysis?.verdict === 'MISSED_MATE') {
    planGoal = 'nekompromisně potrestat hráčovu hrubku a zúročit taktickou převahu';
  } else if (chess.inCheck() || threatened.some((t) => t.isDirectHanging)) {
    planGoal = 'odrazit bezprostřední hrozbu / zachránit napadenou figuru při udržení iniciativy';
  } else if (topCand && topCand.scoreCpPov >= 150) {
    planGoal = 'rozdrtit obranu soupeře konkrétní taktickou kombinací a ziskem materiálu';
  }
  const pvLine =
    topCand?.pvMoves && topCand.pvMoves.length > 1
      ? ` Hlavní varianta: ${topCand.pvMoves.join(' -> ')}.`
      : '';

  const lines: string[] = [
    `POLNÍ ROZVĚDKA (úroveň Těžká – plná taktická analýza):`,
    threatenedSummary
      ? `- KRITICKÉ OHROŽENÍ: ${threatenedSummary}`
      : `- KRITICKÉ OHROŽENÍ: Žádná z tvých figur nestojí nechráněně pod přímým úderem.`,
    `- HLAVNÍ TAKTICKÉ HROZBY A AKTIVNÍ TAHY: ${activeMovesLine}`,
    `- DETEKCE HRUBKY HRÁČE: ${blunderLine}`,
    `- [HLUBOKÁ ANALÝZA VELITELŮ – přesné hodnocení]: ${hardPicks.join(' | ')}`,
    `- DOPORUČENÝ STRATEGICKÝ PLÁN: ${planGoal}.${pvLine}`,
    `- ${antiLoopLines[0]}`,
    `- POKYN VELENÍ: VŽDY zvol objektivně nejsilnější tah (#1 kandidát nebo vynucený mat).`,
  ];

  return {
    promptBlock: lines.join('\n'),
    threatenedSummary,
    loopAvoidMoves,
  };
}
