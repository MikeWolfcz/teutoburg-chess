import type {
  ApiProvider,
  ApiSettings,
  DifficultyLevel,
  FetchedModelOption,
  GameConfig,
  ModelTier,
} from '../types/game';

export interface ProviderPresetMeta {
  id: ApiProvider;
  label: string;
  keyPlaceholder: string;
  defaultFastModel: string;
  defaultTacticianModel: string;
  presets: Record<ModelTier, { id: string; label: string }[]>;
  supportsBaseUrl?: boolean;
  defaultBaseUrl?: string;
}

export const PROVIDER_META: Record<ApiProvider, ProviderPresetMeta> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    keyPlaceholder: 'AIza...',
    defaultFastModel: 'gemini-3.8-flash',
    defaultTacticianModel: 'gemini-4-neon',
    presets: {
      fast: [
        { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
        { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
      ],
      tactician: [
        { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
        { id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
        { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
      ],
    },
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    keyPlaceholder: 'sk-...',
    defaultFastModel: 'gpt-6-luna',
    defaultTacticianModel: 'gpt-6.2-sol',
    presets: {
      fast: [
        { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
        { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
        { id: 'gpt-5-mini', label: 'GPT-5 mini' },
      ],
      tactician: [
        { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
        { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
        { id: 'o4-mini', label: 'o4-mini (Reasoning)' },
      ],
    },
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    keyPlaceholder: 'sk-ant-...',
    defaultFastModel: 'claude-haiku-5-5',
    defaultTacticianModel: 'claude-sonnet-5-5',
    presets: {
      fast: [
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
      ],
      tactician: [
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
        { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
      ],
    },
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter / Custom API',
    keyPlaceholder: 'sk-or-v1-... (volitelné pro localhost)',
    defaultFastModel: 'google/gemini-3.8-flash',
    defaultTacticianModel: 'google/gemini-4-neon',
    supportsBaseUrl: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    presets: {
      fast: [
        { id: 'google/gemini-3.8-flash', label: 'OpenRouter: Gemini 3.8 Flash' },
        { id: 'openai/gpt-6-luna', label: 'OpenRouter: GPT-6 Luna' },
        { id: 'anthropic/claude-haiku-5-5', label: 'OpenRouter: Claude Haiku 5.5' },
      ],
      tactician: [
        { id: 'google/gemini-4-neon', label: 'OpenRouter: Gemini 4 Neon' },
        { id: 'openai/gpt-6.2-sol', label: 'OpenRouter: GPT-6.2 Sol' },
        { id: 'anthropic/claude-sonnet-5-5', label: 'OpenRouter: Claude Sonnet 5.5' },
      ],
    },
  },
};

const API_STORAGE_KEY = 'teutoburg_chess_api_settings_v1';
const GAME_STORAGE_KEY = 'teutoburg_chess_game_config_v1';
export const DIFFICULTY_STORAGE_KEY = 'teutoburg_difficulty';
export const WELCOME_DISMISSED_KEY = 'teutoburg_welcome_dismissed';

export const DIFFICULTY_META: Record<
  DifficultyLevel,
  { id: DifficultyLevel; label: string; description: string }
> = {
  easy: {
    id: 'easy',
    label: 'Snadná',
    description: 'Uvolněný soupeř s občasnými chybami; AI bez nápovědy Stockfishe.',
  },
  normal: {
    id: 'normal',
    label: 'Normální',
    description: 'Vyrovnaná klubová partie (~1450 Elo); Polní rozvědka dává 3 návrhy.',
  },
  hard: {
    id: 'hard',
    label: 'Těžká',
    description: 'Plná síla Stockfishe a nemilosrdná taktika s hlubokou analýzou.',
  },
};

export function isDifficultyLevel(v: unknown): v is DifficultyLevel {
  return v === 'easy' || v === 'normal' || v === 'hard';
}

export function getDifficultyLabel(level: DifficultyLevel): string {
  return DIFFICULTY_META[level].label;
}

export function loadDifficulty(): DifficultyLevel {
  try {
    const raw = localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    return isDifficultyLevel(raw) ? raw : 'normal';
  } catch {
    return 'normal';
  }
}

export function saveDifficulty(level: DifficultyLevel): void {
  try {
    localStorage.setItem(DIFFICULTY_STORAGE_KEY, level);
  } catch {
    // Ignore storage unavailability
  }
}

const DEPRECATED_DEFAULT_IDS = new Set([
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gpt-4o-mini',
  'openai/gpt-4o-mini',
  'claude-sonnet-4-20250514',
]);

export function classifyModelTier(modelId: string): ModelTier {
  const lower = modelId.toLowerCase();
  if (/\bo[134](?:-|$)/.test(lower) || lower.includes('reasoning')) {
    return 'tactician';
  }
  if (
    /\b(?:flash|lite|mini|nano|haiku|luna|hydrogen|terra|small|instant|turbo|7b|8b)\b/.test(
      lower,
    )
  ) {
    return 'fast';
  }
  return 'tactician';
}

export function getActiveModel(settings: ApiSettings): string {
  const profile = settings.profiles[settings.activeProvider];
  return settings.activeTier === 'fast' ? profile.fastModel : profile.tacticianModel;
}

export function getTierLabel(tier: ModelTier): string {
  return tier === 'fast' ? 'Rychlý' : 'Taktik';
}

export function createDefaultApiSettings(): ApiSettings {
  return {
    activeProvider: 'gemini',
    activeTier: 'fast',
    useLocalProxy: false,
    profiles: {
      gemini: {
        fastModel: PROVIDER_META.gemini.defaultFastModel,
        tacticianModel: PROVIDER_META.gemini.defaultTacticianModel,
        apiKey: '',
      },
      openai: {
        fastModel: PROVIDER_META.openai.defaultFastModel,
        tacticianModel: PROVIDER_META.openai.defaultTacticianModel,
        apiKey: '',
      },
      anthropic: {
        fastModel: PROVIDER_META.anthropic.defaultFastModel,
        tacticianModel: PROVIDER_META.anthropic.defaultTacticianModel,
        apiKey: '',
      },
      openrouter: {
        fastModel: PROVIDER_META.openrouter.defaultFastModel,
        tacticianModel: PROVIDER_META.openrouter.defaultTacticianModel,
        apiKey: '',
        baseUrl: PROVIDER_META.openrouter.defaultBaseUrl,
      },
    },
  };
}

function sanitizeFetchedModels(raw: unknown): FetchedModelOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: FetchedModelOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) continue;
    const id = rec.id.trim();
    const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : id;
    const tier: ModelTier =
      rec.tier === 'fast' || rec.tier === 'tactician' ? rec.tier : classifyModelTier(id);
    out.push({ id, label, tier });
  }
  return out.length > 0 ? out : undefined;
}

export function loadApiSettings(): ApiSettings {
  const defaults = createDefaultApiSettings();
  try {
    const raw = localStorage.getItem(API_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const activeProvider: ApiProvider =
      typeof parsed.activeProvider === 'string' && parsed.activeProvider in PROVIDER_META
        ? (parsed.activeProvider as ApiProvider)
        : defaults.activeProvider;
    const activeTier: ModelTier =
      parsed.activeTier === 'tactician' ? 'tactician' : defaults.activeTier;
    const useLocalProxy = parsed.useLocalProxy === true;

    const profiles = { ...defaults.profiles };
    const savedProfiles = parsed.profiles as Record<string, Record<string, unknown>> | undefined;
    for (const provider of Object.keys(PROVIDER_META) as ApiProvider[]) {
      const saved = savedProfiles?.[provider];
      if (!saved) continue;

      let fastModel =
        typeof saved.fastModel === 'string' && saved.fastModel.trim()
          ? saved.fastModel.trim()
          : profiles[provider].fastModel;
      let tacticianModel =
        typeof saved.tacticianModel === 'string' && saved.tacticianModel.trim()
          ? saved.tacticianModel.trim()
          : profiles[provider].tacticianModel;

      // Migrace ze starší verze s jedním polem `model`
      if (
        typeof saved.model === 'string' &&
        saved.model.trim() &&
        !saved.fastModel &&
        !saved.tacticianModel
      ) {
        const legacyModel = saved.model.trim();
        if (!DEPRECATED_DEFAULT_IDS.has(legacyModel)) {
          if (classifyModelTier(legacyModel) === 'fast') {
            fastModel = legacyModel;
          } else {
            tacticianModel = legacyModel;
          }
        }
      }

      profiles[provider] = {
        fastModel,
        tacticianModel,
        apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : '',
        baseUrl:
          typeof saved.baseUrl === 'string' && saved.baseUrl.trim()
            ? saved.baseUrl.trim()
            : profiles[provider].baseUrl,
        fetchedModels: sanitizeFetchedModels(saved.fetchedModels),
        fetchedAt: typeof saved.fetchedAt === 'number' ? saved.fetchedAt : undefined,
      };
    }
    return { activeProvider, activeTier, useLocalProxy, profiles };
  } catch {
    return defaults;
  }
}

export function saveApiSettings(settings: ApiSettings): void {
  localStorage.setItem(API_STORAGE_KEY, JSON.stringify(settings));
}

export function createDefaultGameConfig(): GameConfig {
  return {
    playerFaction: 'roman',
    aiFaction: 'german',
    playerColor: 'w',
    personaId: 'legate',
    playerMaterial: 'marble',
    aiMaterial: 'obsidian',
    difficulty: 'normal',
  };
}

export function loadGameConfig(): GameConfig {
  const defaults = createDefaultGameConfig();
  const isFaction = (v: unknown): v is GameConfig['playerFaction'] =>
    v === 'roman' || v === 'german' || v === 'classic';
  const isMaterial = (v: unknown): v is GameConfig['playerMaterial'] =>
    v === 'marble' || v === 'obsidian' || v === 'gold' || v === 'silver' || v === 'bronze';

  let savedDiffRaw: string | null = null;
  try {
    savedDiffRaw = localStorage.getItem(DIFFICULTY_STORAGE_KEY);
  } catch {
    savedDiffRaw = null;
  }

  try {
    const raw = localStorage.getItem(GAME_STORAGE_KEY);
    if (!raw) {
      return {
        ...defaults,
        difficulty: isDifficultyLevel(savedDiffRaw) ? savedDiffRaw : defaults.difficulty,
      };
    }
    const parsed = JSON.parse(raw) as Partial<GameConfig>;
    const playerColor = parsed.playerColor === 'b' ? 'b' : 'w';
    const defaultPlayerMat = playerColor === 'w' ? 'marble' : 'obsidian';
    const defaultAiMat = playerColor === 'w' ? 'obsidian' : 'marble';
    const difficulty: DifficultyLevel = isDifficultyLevel(savedDiffRaw)
      ? savedDiffRaw
      : isDifficultyLevel(parsed.difficulty)
        ? parsed.difficulty
        : defaults.difficulty;
    return {
      playerFaction: isFaction(parsed.playerFaction) ? parsed.playerFaction : 'roman',
      aiFaction: isFaction(parsed.aiFaction) ? parsed.aiFaction : 'german',
      playerColor,
      personaId:
        parsed.personaId === 'blackadder' ||
        parsed.personaId === 'inquisitor' ||
        parsed.personaId === 'chess_player'
          ? parsed.personaId
          : 'legate',
      playerMaterial: isMaterial(parsed.playerMaterial) ? parsed.playerMaterial : defaultPlayerMat,
      aiMaterial: isMaterial(parsed.aiMaterial) ? parsed.aiMaterial : defaultAiMat,
      difficulty,
    };
  } catch {
    return {
      ...defaults,
      difficulty: isDifficultyLevel(savedDiffRaw) ? savedDiffRaw : defaults.difficulty,
    };
  }
}

export function saveGameConfig(config: GameConfig): void {
  localStorage.setItem(GAME_STORAGE_KEY, JSON.stringify(config));
  saveDifficulty(config.difficulty);
}

export function hasUsableApiKey(settings: ApiSettings): boolean {
  const profile = settings.profiles[settings.activeProvider];
  if (profile.apiKey.trim().length > 0) return true;
  if (settings.activeProvider === 'openrouter' && profile.baseUrl) {
    return /localhost|127\.0\.0\.1|\[::1\]/i.test(profile.baseUrl);
  }
  return false;
}

export function hasAnySavedApiKey(settings: ApiSettings): boolean {
  if (hasUsableApiKey(settings)) return true;
  return Object.values(settings.profiles).some((profile) => profile.apiKey.trim().length > 0);
}

export function isWelcomeDismissed(): boolean {
  try {
    return localStorage.getItem(WELCOME_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setWelcomeDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      localStorage.setItem(WELCOME_DISMISSED_KEY, 'true');
    } else {
      localStorage.removeItem(WELCOME_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}
