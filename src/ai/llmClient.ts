import {
  PERSONAS,
  buildChatUserPrompt,
  buildMoveUserPrompt,
  buildSystemPrompt,
  type PersonaId,
} from './personas';
import {
  classifyModelTier,
  getActiveModel,
  getDifficultyLabel,
  hasUsableApiKey,
} from './settings';
import type { ApiProvider, ApiSettings, DifficultyLevel, FetchedModelOption } from '../types/game';
import type { Faction } from '../types/manifest';

const FOREIGN_SCRIPT_REGEX =
  /[\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]+/g;

const GEMINI_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
] as const;

export function sanitizeCzechTaunt(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(FOREIGN_SCRIPT_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["„“'«]+|["“”'»]+$/g, '')
    .trim();
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // pokračuj vyhledáním vyváženého objektu
  }

  const start = trimmed.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) {
        const slice = trimmed.slice(start, i + 1);
        try {
          const parsed = JSON.parse(slice);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function parseMoveJsonResponse(
  raw: string,
  legalUciMoves: string[],
): { ok: true; move: string; taunt: string } | { ok: false; reason: string } {
  const obj = extractJsonObject(raw);
  if (!obj) {
    return { ok: false, reason: 'Odpověď nebyla validní JSON objekt.' };
  }

  const rawMove = typeof obj.move === 'string' ? obj.move.trim().toLowerCase() : '';
  if (!rawMove) {
    return { ok: false, reason: 'V JSON chybí pole "move".' };
  }

  const legalSet = new Set(legalUciMoves.map((m) => m.toLowerCase()));
  if (!legalSet.has(rawMove)) {
    return {
      ok: false,
      reason: `Tah "${rawMove}" není v seznamu legálních UCI tahů.`,
    };
  }

  const rawTaunt = typeof obj.taunt === 'string' ? obj.taunt : '';
  const taunt = sanitizeCzechTaunt(rawTaunt);
  if (!taunt) {
    return { ok: false, reason: 'V JSON chybí neprázdná česká hláška "taunt".' };
  }

  return { ok: true, move: rawMove, taunt };
}

export function parseChatJsonResponse(
  raw: string,
): { ok: true; taunt: string } | { ok: false; reason: string } {
  const obj = extractJsonObject(raw);
  if (!obj) {
    return { ok: false, reason: 'Odpověď nebyla validní JSON objekt.' };
  }
  const rawTaunt = typeof obj.taunt === 'string' ? obj.taunt : '';
  const taunt = sanitizeCzechTaunt(rawTaunt);
  if (!taunt) {
    return { ok: false, reason: 'V JSON chybí neprázdná česká hláška "taunt".' };
  }
  return { ok: true, taunt };
}

export function pickFallbackTaunt(personaId: PersonaId, recentTaunts: string[]): string {
  const pool = PERSONAS[personaId].fallbackTaunts;
  const fresh = pool.filter((t) => !recentTaunts.includes(t));
  const candidates = fresh.length > 0 ? fresh : pool;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function factionLabel(faction: Faction): 'Římani' | 'Germáni' | 'Klasické' {
  if (faction === 'roman') return 'Římani';
  if (faction === 'german') return 'Germáni';
  return 'Klasické';
}

function normalizeOpenAiCompatibleUrl(baseUrl: string | undefined): string {
  const trimmed = (baseUrl ?? '').trim();
  if (!trimmed) {
    return 'https://openrouter.ai/api/v1/chat/completions';
  }
  const noTrail = trimmed.replace(/\/+$/, '');
  if (noTrail.endsWith('/chat/completions')) {
    return noTrail;
  }
  return `${noTrail}/chat/completions`;
}

function normalizeModelsEndpointUrl(baseUrl: string | undefined): string {
  const trimmed = (baseUrl ?? '').trim();
  if (!trimmed) {
    return 'https://openrouter.ai/api/v1/models';
  }
  const noTrail = trimmed.replace(/\/+$/, '');
  if (noTrail.endsWith('/chat/completions')) {
    return `${noTrail.slice(0, -'/chat/completions'.length)}/models`;
  }
  if (noTrail.endsWith('/models')) {
    return noTrail;
  }
  return `${noTrail}/models`;
}

function extractApiError(data: unknown, fallbackText: string): string {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (obj.error && typeof obj.error === 'object') {
      const errObj = obj.error as Record<string, unknown>;
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        return errObj.message;
      }
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message;
    }
  }
  return fallbackText;
}

function parseGeminiParts(parsed: Record<string, unknown> | null): {
  text: string;
  diagnostic: string;
} {
  const candidates = Array.isArray(parsed?.candidates)
    ? (parsed?.candidates as Array<Record<string, unknown>>)
    : [];
  const firstCandidate = candidates[0];
  const content = firstCandidate?.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(content?.parts)
    ? (content?.parts as Array<Record<string, unknown>>)
    : [];

  const text = parts
    .filter((p) => p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('')
    .trim();

  if (text) return { text, diagnostic: '' };

  const promptFeedback = parsed?.promptFeedback as Record<string, unknown> | undefined;
  const usageMetadata = parsed?.usageMetadata as Record<string, unknown> | undefined;
  const apiError = parsed?.error as Record<string, unknown> | undefined;

  const details: string[] = [];
  if (typeof apiError?.message === 'string' && apiError.message.trim()) {
    details.push(`apiError: ${apiError.message.trim()}`);
  }
  if (typeof promptFeedback?.blockReason === 'string') {
    details.push(`blockReason: ${promptFeedback.blockReason}`);
  }
  if (typeof firstCandidate?.finishReason === 'string') {
    details.push(`finishReason: ${firstCandidate.finishReason}`);
  }
  if (typeof firstCandidate?.finishMessage === 'string' && firstCandidate.finishMessage.trim()) {
    details.push(`finishMessage: ${firstCandidate.finishMessage.trim()}`);
  }
  if (typeof usageMetadata?.thoughtsTokenCount === 'number') {
    details.push(`thoughtsTokens: ${usageMetadata.thoughtsTokenCount}`);
  }
  if (candidates.length === 0 && details.length === 0) {
    details.push('prázdné pole candidates');
  }

  return {
    text: '',
    diagnostic: details.length > 0 ? details.join(', ') : 'neznámý prázdý výstup',
  };
}

function detectDirectRetryHints(status: number, errMsg: string): {
  dropTemperature: boolean;
  dropResponseFormat: boolean;
  dropCivicIntegrity: boolean;
  dropThinkingConfig: boolean;
} {
  if (status !== 400 && status !== 422) {
    return {
      dropTemperature: false,
      dropResponseFormat: false,
      dropCivicIntegrity: false,
      dropThinkingConfig: false,
    };
  }
  const lower = errMsg.toLowerCase();
  return {
    dropTemperature:
      lower.includes('temperature') ||
      lower.includes('unsupported_value') ||
      lower.includes('unsupported value'),
    dropResponseFormat:
      lower.includes('response_format') ||
      lower.includes('responsemimetype') ||
      lower.includes('response_mime_type') ||
      lower.includes('json_object') ||
      lower.includes('json mode'),
    dropCivicIntegrity: lower.includes('civic_integrity') || lower.includes('harm_category'),
    dropThinkingConfig:
      lower.includes('thinkingconfig') ||
      lower.includes('thinking_config') ||
      lower.includes('thinkingbudget') ||
      lower.includes('thinking_budget'),
  };
}

async function sendDirectRequest(
  settings: ApiSettings,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  maxTokens: number,
  options: {
    includeTemperature: boolean;
    includeResponseFormat: boolean;
    includeCivicIntegrity: boolean;
    includeThinkingConfig: boolean;
  },
): Promise<{ status: number; ok: boolean; text?: string; error?: string }> {
  const provider = settings.activeProvider;
  const profile = settings.profiles[provider];
  const apiKey = profile.apiKey.trim();
  const model = getActiveModel(settings).trim();

  if (provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const useThinkingBudget =
      options.includeThinkingConfig &&
      /(?:hydrogen|pro|thinking|neon|carbon|argon)/i.test(model);

    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: useThinkingBudget ? Math.max(maxTokens, 3072) : Math.max(maxTokens, 2048),
    };
    if (options.includeTemperature) generationConfig.temperature = temperature;
    if (options.includeResponseFormat) generationConfig.responseMimeType = 'application/json';
    if (useThinkingBudget) generationConfig.thinkingConfig = { thinkingBudget: 2048 };

    const safetySettings = options.includeCivicIntegrity
      ? GEMINI_SAFETY_SETTINGS
      : GEMINI_SAFETY_SETTINGS.filter((s) => s.category !== 'HARM_CATEGORY_CIVIC_INTEGRITY');

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        safetySettings,
        generationConfig,
      }),
    });

    const rawText = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!upstream.ok) {
      return {
        status: upstream.status,
        ok: false,
        error: extractApiError(parsed, rawText || `Gemini HTTP ${upstream.status}`),
      };
    }

    const { text, diagnostic } = parseGeminiParts(parsed);
    if (!text) {
      return {
        status: 502,
        ok: false,
        error: `Gemini nevrátil žádný textový výstup (${diagnostic}).`,
      };
    }
    return { status: 200, ok: true, text };
  }

  if (provider === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    };
    if (options.includeTemperature) {
      body.temperature = temperature;
    }

    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });

    const rawText = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!upstream.ok) {
      return {
        status: upstream.status,
        ok: false,
        error: extractApiError(parsed, rawText || `Anthropic HTTP ${upstream.status}`),
      };
    }

    const blocks = parsed?.content as Array<Record<string, unknown>> | undefined;
    const joined = (blocks ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text as string)
      .join('')
      .trim();

    if (!joined) {
      return { status: 502, ok: false, error: 'Anthropic nevrátil žádný textový obsah.' };
    }
    return { status: 200, ok: true, text: joined };
  }

  // OpenAI nebo OpenRouter / Custom OpenAI-compatible
  const endpoint =
    provider === 'openai'
      ? 'https://api.openai.com/v1/chat/completions'
      : normalizeOpenAiCompatibleUrl(profile.baseUrl);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (provider === 'openrouter') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      headers['HTTP-Referer'] = window.location.origin;
    }
    headers['X-Title'] = 'Teutoburg Chess';
  }

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
  if (options.includeTemperature) body.temperature = temperature;
  if (options.includeResponseFormat && provider === 'openai') {
    body.response_format = { type: 'json_object' };
  }

  const upstream = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const rawText = await upstream.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = null;
  }

  if (!upstream.ok) {
    return {
      status: upstream.status,
      ok: false,
      error: extractApiError(parsed, rawText || `HTTP ${upstream.status}`),
    };
  }

  const choices = parsed?.choices as Array<Record<string, unknown>> | undefined;
  const message = choices?.[0]?.message as Record<string, unknown> | undefined;
  const content = typeof message?.content === 'string' ? message.content.trim() : '';

  if (!content) {
    return { status: 502, ok: false, error: 'Model nevrátil žádný textový obsah.' };
  }
  return { status: 200, ok: true, text: content };
}

async function callDirectLlm(
  settings: ApiSettings,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  maxTokens: number,
): Promise<string> {
  let result = await sendDirectRequest(settings, systemPrompt, userPrompt, temperature, maxTokens, {
    includeTemperature: true,
    includeResponseFormat: true,
    includeCivicIntegrity: true,
    includeThinkingConfig: true,
  });

  if (!result.ok && result.error) {
    const hints = detectDirectRetryHints(result.status, result.error);
    if (
      hints.dropTemperature ||
      hints.dropResponseFormat ||
      hints.dropCivicIntegrity ||
      hints.dropThinkingConfig
    ) {
      result = await sendDirectRequest(
        settings,
        systemPrompt,
        userPrompt,
        temperature,
        maxTokens,
        {
          includeTemperature: !hints.dropTemperature,
          includeResponseFormat: !hints.dropResponseFormat,
          includeCivicIntegrity: !hints.dropCivicIntegrity,
          includeThinkingConfig: !hints.dropThinkingConfig,
        },
      );
    }
  }

  if (!result.ok || !result.text) {
    throw new Error(result.error || `HTTP ${result.status}`);
  }
  return result.text;
}

async function callLlmEndpoint(
  settings: ApiSettings,
  systemPrompt: string,
  userPrompt: string,
  temperature = 0.6,
  maxTokens = 2048,
): Promise<string> {
  if (!settings.useLocalProxy) {
    return await callDirectLlm(settings, systemPrompt, userPrompt, temperature, maxTokens);
  }

  const provider = settings.activeProvider;
  const profile = settings.profiles[provider];
  const model = getActiveModel(settings);

  const response = await fetch('/api/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider,
      apiKey: profile.apiKey,
      model,
      baseUrl: profile.baseUrl,
      systemPrompt,
      userPrompt,
      temperature,
      maxTokens,
    }),
  });

  const data = (await response.json()) as { ok?: boolean; text?: string; error?: string };
  if (!response.ok || !data.ok || !data.text) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data.text;
}

export interface RequestAiMoveParams {
  settings: ApiSettings;
  personaId: PersonaId;
  difficulty: DifficultyLevel;
  fen: string;
  aiColor: 'w' | 'b';
  aiFaction: Faction;
  playerFaction: Faction;
  recentSanMoves: string[];
  legalUciMoves: string[];
  fieldIntel?: string;
  snitchReport: string;
  recentTaunts: string[];
  playerChatMessage?: string;
  getFallbackMove: () => Promise<string>;
}

export interface AiMoveResult {
  move: string;
  taunt: string;
  isFallback: boolean;
  fallbackReason?: string;
}

export async function requestAiMove(params: RequestAiMoveParams): Promise<AiMoveResult> {
  const {
    settings,
    personaId,
    difficulty,
    fen,
    aiColor,
    aiFaction,
    playerFaction,
    recentSanMoves,
    legalUciMoves,
    fieldIntel,
    snitchReport,
    recentTaunts,
    playerChatMessage,
    getFallbackMove,
  } = params;

  if (!hasUsableApiKey(settings)) {
    const move = await getFallbackMove();
    return {
      move,
      taunt: pickFallbackTaunt(personaId, recentTaunts),
      isFallback: true,
      fallbackReason: `Není nastaven API klíč – tah odehrán přes lokální Stockfish (${getDifficultyLabel(difficulty)}).`,
    };
  }

  const systemPrompt = buildSystemPrompt(personaId, difficulty);
  const baseUserPrompt = buildMoveUserPrompt({
    fen,
    aiColor: aiColor === 'w' ? 'bílá' : 'černá',
    aiFaction: factionLabel(aiFaction),
    playerFaction: factionLabel(playerFaction),
    difficulty,
    recentSanMoves: recentSanMoves.slice(-6),
    legalUciMoves,
    fieldIntel,
    snitchReport,
    recentTaunts: recentTaunts.slice(-5),
    playerChatMessage,
  });

  const temperature = difficulty === 'easy' ? 0.85 : difficulty === 'hard' ? 0.35 : 0.6;
  let currentPrompt = baseUserPrompt;
  let lastError = 'Neznámá chyba LLM.';

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const rawText = await callLlmEndpoint(settings, systemPrompt, currentPrompt, temperature, 2048);
      const parsed = parseMoveJsonResponse(rawText, legalUciMoves);
      if (parsed.ok) {
        return {
          move: parsed.move,
          taunt: parsed.taunt,
          isFallback: false,
        };
      }
      lastError = parsed.reason;
      currentPrompt = `${baseUserPrompt}\n\nOPRAVA (pokus ${attempt}/3 selhal): ${parsed.reason} Musíš vybrat PŘESNĚ JEDEN tah ze seznamu LEGÁLNÍ TAHY (${legalUciMoves.join(', ')}) a vrátit čistý JSON {"move": "...", "taunt": "..."}.`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      currentPrompt = `${baseUserPrompt}\n\nOPRAVA: Předchozí odpověď selhala (${lastError}). Vrať pouze čistý JSON {"move": "...", "taunt": "..."}.`;
    }
  }

  const fallbackMove = await getFallbackMove();
  return {
    move: fallbackMove,
    taunt: pickFallbackTaunt(personaId, recentTaunts),
    isFallback: true,
    fallbackReason: `LLM selhalo po 3 pokusech (${lastError}) – použit záložní tah.`,
  };
}

export interface RequestAiChatParams {
  settings: ApiSettings;
  personaId: PersonaId;
  fen: string;
  aiColor: 'w' | 'b';
  aiFaction: Faction;
  playerFaction: Faction;
  recentSanMoves: string[];
  recentTaunts: string[];
  playerChatMessage: string;
}

export async function requestAiChat(params: RequestAiChatParams): Promise<{
  taunt: string;
  isFallback: boolean;
  fallbackReason?: string;
}> {
  if (!hasUsableApiKey(params.settings)) {
    return {
      taunt: pickFallbackTaunt(params.personaId, params.recentTaunts),
      isFallback: true,
      fallbackReason: 'Není nastaven API klíč.',
    };
  }

  const systemPrompt = buildSystemPrompt(params.personaId);
  const basePrompt = buildChatUserPrompt({
    fen: params.fen,
    aiColor: params.aiColor === 'w' ? 'bílá' : 'černá',
    aiFaction: factionLabel(params.aiFaction),
    playerFaction: factionLabel(params.playerFaction),
    recentSanMoves: params.recentSanMoves.slice(-6),
    recentTaunts: params.recentTaunts.slice(-5),
    playerChatMessage: params.playerChatMessage,
  });

  let prompt = basePrompt;
  let lastError = 'Neznámá chyba LLM.';

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const rawText = await callLlmEndpoint(params.settings, systemPrompt, prompt, 0.6, 2048);
      const parsed = parseChatJsonResponse(rawText);
      if (parsed.ok) {
        return { taunt: parsed.taunt, isFallback: false };
      }
      lastError = parsed.reason;
      prompt = `${basePrompt}\n\nOPRAVA: ${parsed.reason} Vrať výhradně čistý JSON {"taunt": "..."}.`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    taunt: pickFallbackTaunt(params.personaId, params.recentTaunts),
    isFallback: true,
    fallbackReason: lastError,
  };
}

export async function testApiConnection(settings: ApiSettings): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
}> {
  const t0 = performance.now();
  try {
    const raw = await callLlmEndpoint(
      settings,
      'Jsi testovací endpoint. Odpověz výhradně validním JSON objektem {"ok": true, "msg": "Připojení v pořádku"}.',
      'Vrať {"ok": true, "msg": "Spojení navázáno"} v JSON.',
      0.2,
      2048,
    );
    const latencyMs = Math.round(performance.now() - t0);
    const obj = extractJsonObject(raw);
    if (obj) {
      return { ok: true, message: `Spojení OK (${latencyMs} ms)`, latencyMs };
    }
    return {
      ok: true,
      message: `Model odpověděl (${latencyMs} ms): ${raw.slice(0, 60)}`,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - t0);
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
      latencyMs,
    };
  }
}

async function fetchDirectModels(params: {
  provider: ApiProvider;
  apiKey: string;
  baseUrl?: string;
}): Promise<FetchedModelOption[]> {
  const apiKey = params.apiKey.trim();

  if (params.provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
      apiKey,
    )}&pageSize=200`;
    const upstream = await fetch(endpoint, { method: 'GET' });
    const rawText = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    if (!upstream.ok) {
      throw new Error(extractApiError(parsed, rawText || `Gemini HTTP ${upstream.status}`));
    }
    const rawModels = Array.isArray(parsed?.models)
      ? (parsed?.models as Array<Record<string, unknown>>)
      : [];
    const seen = new Set<string>();
    const models: FetchedModelOption[] = [];
    for (const m of rawModels) {
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? (m.supportedGenerationMethods as unknown[])
        : [];
      if (!methods.includes('generateContent')) continue;
      const fullName = typeof m.name === 'string' ? m.name : '';
      const id = fullName.replace(/^models\//, '').trim();
      if (!id || seen.has(id)) continue;
      if (/(?:embedding|imagen|veo|tts|aqa|robotics|audio|live|bisociative)/i.test(id)) continue;
      seen.add(id);
      const display =
        typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id;
      models.push({ id, label: `${display} (${id})`, tier: classifyModelTier(id) });
    }
    models.sort((a, b) => a.id.localeCompare(b.id));
    return models;
  }

  if (params.provider === 'anthropic') {
    const upstream = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    });
    const rawText = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    if (!upstream.ok) {
      throw new Error(extractApiError(parsed, rawText || `Anthropic HTTP ${upstream.status}`));
    }
    const rawModels = Array.isArray(parsed?.data)
      ? (parsed?.data as Array<Record<string, unknown>>)
      : [];
    const seen = new Set<string>();
    const models: FetchedModelOption[] = [];
    for (const m of rawModels) {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const display =
        typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : id;
      models.push({ id, label: display === id ? id : `${display} (${id})`, tier: classifyModelTier(id) });
    }
    return models;
  }

  const endpoint =
    params.provider === 'openai'
      ? 'https://api.openai.com/v1/models'
      : normalizeModelsEndpointUrl(params.baseUrl);
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (params.provider === 'openrouter') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      headers['HTTP-Referer'] = window.location.origin;
    }
    headers['X-Title'] = 'Teutoburg Chess';
  }

  const upstream = await fetch(endpoint, { method: 'GET', headers });
  const rawText = await upstream.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  if (!upstream.ok) {
    throw new Error(extractApiError(parsed, rawText || `HTTP ${upstream.status}`));
  }

  const rawModels = Array.isArray(parsed?.data)
    ? (parsed?.data as Array<Record<string, unknown>>)
    : [];
  const seen = new Set<string>();
  const models: FetchedModelOption[] = [];

  for (const m of rawModels) {
    const id = typeof m.id === 'string' ? m.id.trim() : '';
    if (!id || seen.has(id)) continue;

    if (params.provider === 'openai') {
      if (!/^(?:gpt-|o[134](?:-|$)|chatgpt-)/i.test(id)) continue;
      if (
        /(?:audio|realtime|transcribe|tts|whisper|dall-e|image|embedding|moderation|instruct|search-preview|codex)/i.test(
          id,
        )
      ) {
        continue;
      }
    } else {
      if (/(?:embedding|image|audio|tts|whisper|moderation|dall-e|flux|stable-diffusion)/i.test(id)) {
        continue;
      }
      const arch = m.architecture as Record<string, unknown> | undefined;
      const outMods = Array.isArray(arch?.output_modalities)
        ? (arch?.output_modalities as unknown[])
        : null;
      if (outMods && !outMods.includes('text')) continue;
    }

    seen.add(id);
    const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : '';
    models.push({
      id,
      label: name && name !== id ? `${name} (${id})` : id,
      tier: classifyModelTier(id),
    });
  }

  if (params.provider === 'openai') {
    const createdById = new Map<string, number>();
    for (const m of rawModels) {
      if (typeof m.id === 'string' && typeof m.created === 'number') {
        createdById.set(m.id.trim(), m.created);
      }
    }
    models.sort((a, b) => (createdById.get(b.id) ?? 0) - (createdById.get(a.id) ?? 0));
  } else {
    models.sort((a, b) => a.id.localeCompare(b.id));
  }
  return models.slice(0, 120);
}

export async function fetchProviderModels(params: {
  provider: ApiProvider;
  apiKey: string;
  baseUrl?: string;
  useLocalProxy?: boolean;
}): Promise<{ ok: boolean; models: FetchedModelOption[]; message: string }> {
  if (!params.apiKey.trim() && !(params.provider === 'openrouter' && /localhost|127\.0\.0\.1|\[::1\]/i.test(params.baseUrl ?? ''))) {
    return { ok: false, models: [], message: 'Pro načtení modelů nejprve vlož API klíč.' };
  }

  try {
    let models: FetchedModelOption[] = [];
    if (params.useLocalProxy) {
      const response = await fetch('/api/llm/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: params.provider,
          apiKey: params.apiKey,
          baseUrl: params.baseUrl,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        models?: FetchedModelOption[];
        error?: string;
      };
      if (!response.ok || !data.ok) {
        return {
          ok: false,
          models: [],
          message: data.error || `HTTP ${response.status}`,
        };
      }
      models = Array.isArray(data.models) ? data.models : [];
    } else {
      models = await fetchDirectModels(params);
    }

    return {
      ok: true,
      models,
      message:
        models.length > 0
          ? `Načteno ${models.length} modelů z API (uloženo lokálně).`
          : 'API vrátilo prázdný seznam chatových modelů.',
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
