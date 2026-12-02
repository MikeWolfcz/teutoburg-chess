import type { PersonaId, SnitchVerdict } from '../ai/personas';
import type { Faction, PieceMaterialId, PieceType } from './manifest';

export type PlayerColor = 'w' | 'b';

export type DifficultyLevel = 'easy' | 'normal' | 'hard';

export type ApiProvider = 'gemini' | 'openai' | 'anthropic' | 'openrouter';

export type ModelTier = 'fast' | 'tactician';

export interface FetchedModelOption {
  id: string;
  label: string;
  tier: ModelTier;
}

export interface ProviderProfile {
  fastModel: string;
  tacticianModel: string;
  apiKey: string;
  baseUrl?: string;
  fetchedModels?: FetchedModelOption[];
  fetchedAt?: number;
}

export interface ApiSettings {
  activeProvider: ApiProvider;
  activeTier: ModelTier;
  useLocalProxy?: boolean;
  profiles: Record<ApiProvider, ProviderProfile>;
}

export interface GameConfig {
  playerFaction: Faction;
  aiFaction: Faction;
  playerColor: PlayerColor;
  personaId: PersonaId;
  playerMaterial: PieceMaterialId;
  aiMaterial: PieceMaterialId;
  difficulty: DifficultyLevel;
}

export interface ChatMessage {
  id: string;
  sender: 'ai' | 'player' | 'system';
  text: string;
  moveSan?: string;
  snitchDebug?: string;
  isFallback?: boolean;
  timestamp: number;
}

export interface SnitchAnalysis {
  verdict: SnitchVerdict;
  report: string;
  cpLoss: number;
  bestMoveBefore: string | null;
  beforeScoreText: string;
  afterScoreText: string;
}

export interface CapturedState {
  byPlayer: PieceType[];
  byAi: PieceType[];
}
