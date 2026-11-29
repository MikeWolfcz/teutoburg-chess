import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';

type ProviderId = 'gemini' | 'openai' | 'anthropic' | 'openrouter';
type ModelTier = 'fast' | 'tactician';

interface LlmProxyRequest {
  provider: ProviderId;
  apiKey?: string;
  model: string;
  baseUrl?: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

interface ModelsProxyRequest {
  provider: ProviderId;
  apiKey?: string;
  baseUrl?: string;
}

interface FetchedModelItem {
  id: string;
  label: string;
  tier: ModelTier;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isLocalEndpoint(urlStr: string | undefined): boolean {
  if (!urlStr) return false;
  try {
    const u = new URL(urlStr);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1';
  } catch {
    return false;
  }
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

function classifyTier(modelId: string): ModelTier {
  const lower = modelId.toLowerCase();
  if (/\bo[134](?:-|$)/.test(lower) || lower.includes('reasoning')) {
    return 'tactician';
  }
  if (/\b(?:flash|lite|mini|nano|haiku|luna|hydrogen|terra|small|instant|turbo|7b|8b)\b/.test(lower)) {
    return 'fast';
  }
  return 'tactician';
}

function extractErrorMessage(data: unknown, fallbackText: string): string {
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

function shouldRetryWithoutTemperatureOrFormat(status: number, errMsg: string): {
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
  const dropTemperature =
    lower.includes('temperature') ||
    lower.includes('unsupported_value') ||
    lower.includes('unsupported value');
  const dropResponseFormat =
    lower.includes('response_format') ||
    lower.includes('responsemimetype') ||
    lower.includes('response_mime_type') ||
    lower.includes('json_object') ||
    lower.includes('json mode');
  const dropCivicIntegrity = lower.includes('civic_integrity') || lower.includes('harm_category');
  const dropThinkingConfig =
    lower.includes('thinkingconfig') ||
    lower.includes('thinking_config') ||
    lower.includes('thinkingbudget') ||
    lower.includes('thinking_budget');
  return { dropTemperature, dropResponseFormat, dropCivicIntegrity, dropThinkingConfig };
}

export function buildGeminiGenerationConfig(
  model: string,
  maxTokens: number,
  temperature: number,
  options: {
    includeTemperature: boolean;
    includeResponseFormat: boolean;
    includeThinkingConfig?: boolean;
  },
): Record<string, unknown> {
  const useThinkingBudget =
    options.includeThinkingConfig !== false &&
    /(?:hydrogen|pro|thinking|neon|carbon|argon)/i.test(model);

  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: useThinkingBudget ? Math.max(maxTokens, 3072) : Math.max(maxTokens, 2048),
  };
  if (options.includeTemperature) {
    generationConfig.temperature = temperature;
  }
  if (options.includeResponseFormat) {
    generationConfig.responseMimeType = 'application/json';
  }
  if (useThinkingBudget) {
    generationConfig.thinkingConfig = { thinkingBudget: 2048 };
  }
  return generationConfig;
}

const GEMINI_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
] as const;

export function parseGeminiResponsePayload(parsed: Record<string, unknown> | null): {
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

  if (text) {
    return { text, diagnostic: '' };
  }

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
  if (candidates.length === 0 && !details.length) {
    details.push('prázdné pole candidates');
  }

  return {
    text: '',
    diagnostic: details.length > 0 ? details.join(', ') : 'neznámý prázdný výstup',
  };
}

async function fetchModelsFromProvider(
  reqData: ModelsProxyRequest,
): Promise<{ status: number; ok: boolean; models?: FetchedModelItem[]; error?: string }> {
  const apiKey = (reqData.apiKey ?? '').trim();

  if (reqData.provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=200`;
    const upstream = await fetch(endpoint, { method: 'GET' });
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
        error: extractErrorMessage(parsed, rawText || `Gemini HTTP ${upstream.status}`),
      };
    }

    const rawModels = Array.isArray(parsed?.models) ? (parsed?.models as Array<Record<string, unknown>>) : [];
    const seen = new Set<string>();
    const models: FetchedModelItem[] = [];
    for (const m of rawModels) {
      const methods = Array.isArray(m.supportedGenerationMethods) ? (m.supportedGenerationMethods as unknown[]) : [];
      if (!methods.includes('generateContent')) continue;
      const fullName = typeof m.name === 'string' ? m.name : '';
      const id = fullName.replace(/^models\//, '').trim();
      if (!id || seen.has(id)) continue;
      if (/(?:embedding|imagen|veo|tts|aqa|robotics|audio|live|bisociative)/i.test(id)) continue;
      seen.add(id);
      const display = typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id;
      models.push({ id, label: `${display} (${id})`, tier: classifyTier(id) });
    }
    models.sort((a, b) => a.id.localeCompare(b.id));
    return { status: 200, ok: true, models };
  }

  if (reqData.provider === 'anthropic') {
    const upstream = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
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
      return {
        status: upstream.status,
        ok: false,
        error: extractErrorMessage(parsed, rawText || `Anthropic HTTP ${upstream.status}`),
      };
    }
    const rawModels = Array.isArray(parsed?.data) ? (parsed?.data as Array<Record<string, unknown>>) : [];
    const seen = new Set<string>();
    const models: FetchedModelItem[] = [];
    for (const m of rawModels) {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const display = typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : id;
      models.push({ id, label: display === id ? id : `${display} (${id})`, tier: classifyTier(id) });
    }
    return { status: 200, ok: true, models };
  }

  // OpenAI nebo OpenRouter / Custom OpenAI-compatible
  const endpoint =
    reqData.provider === 'openai'
      ? 'https://api.openai.com/v1/models'
      : normalizeModelsEndpointUrl(reqData.baseUrl);
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (reqData.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'http://localhost:5173';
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
    return {
      status: upstream.status,
      ok: false,
      error: extractErrorMessage(parsed, rawText || `HTTP ${upstream.status}`),
    };
  }

  const rawModels = Array.isArray(parsed?.data) ? (parsed?.data as Array<Record<string, unknown>>) : [];
  const seen = new Set<string>();
  const models: FetchedModelItem[] = [];

  for (const m of rawModels) {
    const id = typeof m.id === 'string' ? m.id.trim() : '';
    if (!id || seen.has(id)) continue;

    if (reqData.provider === 'openai') {
      if (!/^(?:gpt-|o[134](?:-|$)|chatgpt-)/i.test(id)) continue;
      if (/(?:audio|realtime|transcribe|tts|whisper|dall-e|image|embedding|moderation|instruct|search-preview|codex)/i.test(id)) {
        continue;
      }
    } else {
      if (/(?:embedding|image|audio|tts|whisper|moderation|dall-e|flux|stable-diffusion)/i.test(id)) {
        continue;
      }
      const arch = m.architecture as Record<string, unknown> | undefined;
      const outMods = Array.isArray(arch?.output_modalities) ? (arch?.output_modalities as unknown[]) : null;
      if (outMods && !outMods.includes('text')) continue;
    }

    seen.add(id);
    const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : '';
    models.push({
      id,
      label: name && name !== id ? `${name} (${id})` : id,
      tier: classifyTier(id),
    });
  }

  if (reqData.provider === 'openai') {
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

  return { status: 200, ok: true, models: models.slice(0, 120) };
}

async function forwardToProvider(
  reqData: LlmProxyRequest,
  options: {
    includeTemperature: boolean;
    includeResponseFormat: boolean;
    includeCivicIntegrity?: boolean;
    includeThinkingConfig?: boolean;
  },
): Promise<{ status: number; ok: boolean; text?: string; error?: string }> {
  const model = reqData.model.trim();
  const apiKey = (reqData.apiKey ?? '').trim();
  const temperature = reqData.temperature ?? 0.6;
  const maxTokens = reqData.maxTokens ?? 2048;

  if (reqData.provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const generationConfig = buildGeminiGenerationConfig(model, maxTokens, temperature, options);

    const safetySettings =
      options.includeCivicIntegrity === false
        ? GEMINI_SAFETY_SETTINGS.filter((s) => s.category !== 'HARM_CATEGORY_CIVIC_INTEGRITY')
        : GEMINI_SAFETY_SETTINGS;

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: reqData.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: reqData.userPrompt }] }],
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
        error: extractErrorMessage(parsed, rawText || `Gemini HTTP ${upstream.status}`),
      };
    }

    const { text, diagnostic } = parseGeminiResponsePayload(parsed);
    if (!text) {
      return {
        status: 502,
        ok: false,
        error: `Gemini nevrátil žádný textový výstup (${diagnostic}).`,
      };
    }
    return { status: 200, ok: true, text };
  }

  if (reqData.provider === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      system: reqData.systemPrompt,
      messages: [{ role: 'user', content: reqData.userPrompt }],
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
        error: extractErrorMessage(parsed, rawText || `Anthropic HTTP ${upstream.status}`),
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
    reqData.provider === 'openai'
      ? 'https://api.openai.com/v1/chat/completions'
      : normalizeOpenAiCompatibleUrl(reqData.baseUrl);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (reqData.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'http://localhost:5173';
    headers['X-Title'] = 'Teutoburg Chess';
  }

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: reqData.systemPrompt },
      { role: 'user', content: reqData.userPrompt },
    ],
  };
  if (options.includeTemperature) {
    body.temperature = temperature;
  }
  if (options.includeResponseFormat && reqData.provider === 'openai') {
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
      error: extractErrorMessage(parsed, rawText || `Upstream HTTP ${upstream.status}`),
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

function llmProxyPlugin(): Plugin {
  return {
    name: 'teutoburg-llm-proxy',
    configureServer(server) {
      server.middlewares.use('/api/llm/models', async (req, res, next) => {
        if (req.method !== 'POST') {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204;
            res.end();
            return;
          }
          next();
          return;
        }

        try {
          const payload = (await readJsonBody(req)) as Partial<ModelsProxyRequest>;
          const provider = payload.provider;
          const apiKey = payload.apiKey?.trim() ?? '';

          if (!provider || !['gemini', 'openai', 'anthropic', 'openrouter'].includes(provider)) {
            sendJson(res, 400, { ok: false, error: 'Neplatný poskytovatel LLM API.' });
            return;
          }
          if (!apiKey && !(provider === 'openrouter' && isLocalEndpoint(payload.baseUrl))) {
            sendJson(res, 400, { ok: false, error: 'Pro načtení modelů nejprve vlož API klíč.' });
            return;
          }

          const result = await fetchModelsFromProvider({
            provider,
            apiKey,
            baseUrl: payload.baseUrl,
          });
          if (!result.ok) {
            sendJson(res, result.status || 502, {
              ok: false,
              error: result.error ?? 'Nepodařilo se načíst modely z API.',
            });
            return;
          }

          sendJson(res, 200, { ok: true, models: result.models ?? [] });
        } catch (err) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });

      server.middlewares.use('/api/llm', async (req, res, next) => {
        if (req.method !== 'POST') {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204;
            res.end();
            return;
          }
          next();
          return;
        }

        try {
          const payload = (await readJsonBody(req)) as Partial<LlmProxyRequest>;
          const provider = payload.provider;
          const model = payload.model?.trim() ?? '';
          const apiKey = payload.apiKey?.trim() ?? '';

          if (!provider || !['gemini', 'openai', 'anthropic', 'openrouter'].includes(provider)) {
            sendJson(res, 400, { ok: false, error: 'Neplatný poskytovatel LLM API.' });
            return;
          }
          if (!model) {
            sendJson(res, 400, { ok: false, error: 'Chybí ID modelu.' });
            return;
          }
          if (!apiKey && !(provider === 'openrouter' && isLocalEndpoint(payload.baseUrl))) {
            sendJson(res, 400, { ok: false, error: 'Chybí API klíč pro zvoleného poskytovatele.' });
            return;
          }

          const reqData: LlmProxyRequest = {
            provider,
            apiKey,
            model,
            baseUrl: payload.baseUrl,
            systemPrompt: payload.systemPrompt ?? '',
            userPrompt: payload.userPrompt ?? '',
            temperature: typeof payload.temperature === 'number' ? payload.temperature : 0.6,
            maxTokens: typeof payload.maxTokens === 'number' ? payload.maxTokens : 2048,
          };

          let result = await forwardToProvider(reqData, {
            includeTemperature: true,
            includeResponseFormat: true,
            includeCivicIntegrity: true,
            includeThinkingConfig: true,
          });

          if (!result.ok && result.error) {
            const retryHints = shouldRetryWithoutTemperatureOrFormat(result.status, result.error);
            if (
              retryHints.dropTemperature ||
              retryHints.dropResponseFormat ||
              retryHints.dropCivicIntegrity ||
              retryHints.dropThinkingConfig
            ) {
              result = await forwardToProvider(reqData, {
                includeTemperature: !retryHints.dropTemperature,
                includeResponseFormat: !retryHints.dropResponseFormat,
                includeCivicIntegrity: !retryHints.dropCivicIntegrity,
                includeThinkingConfig: !retryHints.dropThinkingConfig,
              });
            }
          }

          if (!result.ok) {
            sendJson(res, result.status || 502, {
              ok: false,
              status: result.status,
              error: result.error ?? 'Neznámá chyba API.',
            });
            return;
          }

          sendJson(res, 200, { ok: true, text: result.text });
        } catch (err) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [llmProxyPlugin()],
});
