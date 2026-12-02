import { PERSONAS, type PersonaId } from '../ai/personas';
import { fetchProviderModels, testApiConnection } from '../ai/llmClient';
import { renderCreditsCardHtml } from '../config/credits';
import { PIECE_MATERIAL_LIST } from '../render/pieceMaterials';
import {
  DIFFICULTY_META,
  PROVIDER_META,
  getActiveModel,
  getTierLabel,
  hasUsableApiKey,
  saveApiSettings,
} from '../ai/settings';
import type {
  ApiProvider,
  ApiSettings,
  DifficultyLevel,
  FetchedModelOption,
  GameConfig,
  ModelTier,
  PlayerColor,
} from '../types/game';
import type { Faction, PieceColor, PieceMaterialId, PieceType } from '../types/manifest';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMaterialPickerHtml(groupName: string, selectedId: PieceMaterialId): string {
  return `
    <div class="material-grid" data-mat-group="${escapeHtml(groupName)}">
      ${PIECE_MATERIAL_LIST.map(
        (m) => `
          <button
            type="button"
            class="mat-btn ${selectedId === m.id ? 'active' : ''}"
            data-mat-val="${m.id}"
            title="${escapeHtml(`${m.label} – ${m.description}`)}"
          >
            <span class="mat-swatch" style="background:${m.swatchCss};border-color:${m.accentCss};"></span>
            <span class="mat-label">${escapeHtml(m.shortLabel)}</span>
          </button>
        `,
      ).join('')}
    </div>
  `;
}

export function openNewGameModal(params: {
  initialConfig: GameConfig;
  apiSettings: ApiSettings;
  canCancel: boolean;
  onStart: (config: GameConfig) => void;
  onOpenApiSettings: () => void;
  onChangeTier?: (tier: ModelTier) => void;
}): HTMLElement {
  const { initialConfig, apiSettings, canCancel, onStart, onOpenApiSettings, onChangeTier } = params;
  const draft: GameConfig = { ...initialConfig };

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const providerLabel = PROVIDER_META[apiSettings.activeProvider].label;
  const keyOk = hasUsableApiKey(apiSettings);

  const personaCards = (Object.keys(PERSONAS) as PersonaId[])
    .map((pid) => {
      const p = PERSONAS[pid];
      return `
        <button type="button" class="choice-card ${draft.personaId === pid ? 'active' : ''}" data-persona="${pid}">
          <strong>${escapeHtml(p.title)}</strong>
          <span>${escapeHtml(p.name)}</span>
        </button>
      `;
    })
    .join('');

  const difficultyCards = (['easy', 'normal', 'hard'] as DifficultyLevel[])
    .map((did) => {
      const meta = DIFFICULTY_META[did];
      return `
        <button type="button" class="choice-card diff-card ${draft.difficulty === did ? 'active' : ''}" data-difficulty="${did}">
          <strong>${escapeHtml(meta.label)}</strong>
          <span>${escapeHtml(meta.description)}</span>
        </button>
      `;
    })
    .join('');

  backdrop.innerHTML = `
    <div class="modal-card modal-new-game" role="dialog" aria-modal="true" aria-labelledby="ng-title">
      <div class="modal-header">
        <div>
          <h2 id="ng-title">Nová bitva – Teutoburg Chess</h2>
          <p class="modal-sub">Zvol si sadu figurek, stranu desky a osobnost soupeře.</p>
        </div>
        ${canCancel ? '<button type="button" class="icon-btn" data-close title="Zavřít">✕</button>' : ''}
      </div>

      <div class="modal-body">
        <div class="field-group">
          <label>Tvoje sada figurek</label>
          <div class="segmented segmented-3" data-group="playerFaction">
            <button type="button" class="seg-btn ${draft.playerFaction === 'roman' ? 'active' : ''}" data-val="roman">Římani</button>
            <button type="button" class="seg-btn ${draft.playerFaction === 'german' ? 'active' : ''}" data-val="german">Germáni</button>
            <button type="button" class="seg-btn ${draft.playerFaction === 'classic' ? 'active' : ''}" data-val="classic">Klasické (Staunton)</button>
          </div>
        </div>

        <div class="field-group">
          <label>Sada figurek soupeře (AI)</label>
          <div class="segmented segmented-3" data-group="aiFaction">
            <button type="button" class="seg-btn ${draft.aiFaction === 'german' ? 'active' : ''}" data-val="german">Germáni</button>
            <button type="button" class="seg-btn ${draft.aiFaction === 'roman' ? 'active' : ''}" data-val="roman">Římani</button>
            <button type="button" class="seg-btn ${draft.aiFaction === 'classic' ? 'active' : ''}" data-val="classic">Klasické (Staunton)</button>
          </div>
        </div>

        <div class="field-group">
          <label>Tvoje barva a orientace kamery</label>
          <div class="segmented" data-group="playerColor">
            <button type="button" class="seg-btn ${draft.playerColor === 'w' ? 'active' : ''}" data-val="w">
              Bílá (začínáš)
            </button>
            <button type="button" class="seg-btn ${draft.playerColor === 'b' ? 'active' : ''}" data-val="b">
              Černá (kamera se otočí)
            </button>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field-group">
            <label>Materiál tvých figurek</label>
            ${renderMaterialPickerHtml('playerMaterial', draft.playerMaterial)}
          </div>
          <div class="field-group">
            <label>Materiál figurek soupeře (AI)</label>
            ${renderMaterialPickerHtml('aiMaterial', draft.aiMaterial)}
          </div>
        </div>
        <div class="material-same-warn ${draft.playerMaterial === draft.aiMaterial ? 'visible' : ''}" id="ng-material-warn">
          Stejný materiál na obou stranách – pro přehlednost se přidá rozlišovací proužek na podstavec.
        </div>

        <div class="field-group">
          <label>Persona soupeře (AI)</label>
          <div class="persona-grid">
            ${personaCards}
          </div>
        </div>

        <div class="field-group">
          <label>Obtížnost soupeře</label>
          <div class="difficulty-grid">
            ${difficultyCards}
          </div>
        </div>

        <div class="api-summary-box">
          <div>
            <span class="api-summary-label">Aktivní AI mozek:</span>
            <strong id="ng-active-model-label">${escapeHtml(providerLabel)} · ${escapeHtml(getActiveModel(apiSettings))} (${escapeHtml(getTierLabel(apiSettings.activeTier))})</strong>
            <span class="api-key-pill ${keyOk ? 'ok' : 'warn'}">
              ${keyOk ? 'API připraveno' : 'Bez API klíče (pojede Stockfish fallback)'}
            </span>
          </div>
          <div class="ng-api-actions">
            <div class="tier-switch" id="ng-tier-switch">
              <button type="button" class="tier-btn ${apiSettings.activeTier === 'fast' ? 'active' : ''}" data-ng-tier="fast">⚡ Rychlý</button>
              <button type="button" class="tier-btn ${apiSettings.activeTier === 'tactician' ? 'active' : ''}" data-ng-tier="tactician">🧠 Taktik</button>
            </div>
            <button type="button" class="btn-secondary" data-open-api>Nastavení API</button>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        ${canCancel ? '<button type="button" class="btn-secondary" data-close>Zrušit</button>' : ''}
        <button type="button" class="btn-primary" data-start>Zahájit bitvu</button>
      </div>
    </div>
  `;

  const close = () => backdrop.remove();

  const syncMaterialUi = () => {
    backdrop.querySelectorAll<HTMLDivElement>('[data-mat-group]').forEach((groupEl) => {
      const groupName = groupEl.dataset.matGroup as 'playerMaterial' | 'aiMaterial';
      const activeId = draft[groupName];
      groupEl.querySelectorAll<HTMLButtonElement>('[data-mat-val]').forEach((b) => {
        b.classList.toggle('active', b.dataset.matVal === activeId);
      });
    });
    const warnEl = backdrop.querySelector('#ng-material-warn');
    if (warnEl) {
      warnEl.classList.toggle('visible', draft.playerMaterial === draft.aiMaterial);
    }
  };

  backdrop.querySelectorAll<HTMLButtonElement>('[data-group] .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.parentElement?.dataset.group;
      const val = btn.dataset.val;
      if (!group || !val) return;
      btn.parentElement?.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (group === 'playerFaction') draft.playerFaction = val as Faction;
      if (group === 'aiFaction') draft.aiFaction = val as Faction;
      if (group === 'playerColor') {
        const nextColor = val as PlayerColor;
        const isDefaultPair =
          (draft.playerMaterial === 'marble' && draft.aiMaterial === 'obsidian') ||
          (draft.playerMaterial === 'obsidian' && draft.aiMaterial === 'marble');
        draft.playerColor = nextColor;
        if (isDefaultPair) {
          draft.playerMaterial = nextColor === 'w' ? 'marble' : 'obsidian';
          draft.aiMaterial = nextColor === 'w' ? 'obsidian' : 'marble';
          syncMaterialUi();
        }
      }
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>('[data-mat-group] [data-mat-val]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.parentElement?.dataset.matGroup as 'playerMaterial' | 'aiMaterial' | undefined;
      const val = btn.dataset.matVal as PieceMaterialId | undefined;
      if (!group || !val) return;
      draft[group] = val;
      syncMaterialUi();
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>('[data-persona]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.dataset.persona as PersonaId;
      draft.personaId = pid;
      backdrop.querySelectorAll('[data-persona]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const did = btn.dataset.difficulty as DifficultyLevel;
      draft.difficulty = did;
      backdrop.querySelectorAll('[data-difficulty]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>('[data-ng-tier]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTier = btn.dataset.ngTier as ModelTier;
      apiSettings.activeTier = nextTier;
      backdrop.querySelectorAll('[data-ng-tier]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const labelEl = backdrop.querySelector('#ng-active-model-label');
      if (labelEl) {
        labelEl.textContent = `${providerLabel} · ${getActiveModel(apiSettings)} (${getTierLabel(nextTier)})`;
      }
      onChangeTier?.(nextTier);
    });
  });

  backdrop.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));
  backdrop.querySelector('[data-open-api]')?.addEventListener('click', () => {
    close();
    onOpenApiSettings();
  });
  backdrop.querySelector('[data-start]')?.addEventListener('click', () => {
    close();
    onStart(draft);
  });

  if (canCancel) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
  }

  document.body.appendChild(backdrop);
  return backdrop;
}

function populateTierDropdown(
  selectEl: HTMLSelectElement,
  tier: ModelTier,
  provider: ApiProvider,
  currentModelId: string,
  fetchedModels: FetchedModelOption[] | undefined,
): void {
  const meta = PROVIDER_META[provider];
  const recommended = meta.presets[tier];
  const live = fetchedModels ?? [];
  const primaryLive = live.filter((m) => m.tier === tier);
  const secondaryLive = live.filter((m) => m.tier !== tier);

  const chunks: string[] = [];

  if (primaryLive.length > 0) {
    const groupTitle =
      tier === 'fast' ? 'Živé z API – Rychlý / Svižný' : 'Živé z API – Těžký / Taktik';
    chunks.push(
      `<optgroup label="${groupTitle}">${primaryLive
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
        .join('')}</optgroup>`,
    );
  }

  chunks.push(
    `<optgroup label="Doporučené předvolby (${tier === 'fast' ? 'Rychlý' : 'Taktik'})">${recommended
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
      .join('')}</optgroup>`,
  );

  if (secondaryLive.length > 0) {
    const otherTitle =
      tier === 'fast' ? 'Ostatní živé z API (Taktik)' : 'Ostatní živé z API (Rychlý)';
    chunks.push(
      `<optgroup label="${otherTitle}">${secondaryLive
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
        .join('')}</optgroup>`,
    );
  }

  chunks.push('<option value="__custom__">— Vlastní Model ID —</option>');
  selectEl.innerHTML = chunks.join('');

  const allKnownIds = new Set<string>([
    ...recommended.map((m) => m.id),
    ...live.map((m) => m.id),
  ]);
  selectEl.value = allKnownIds.has(currentModelId) ? currentModelId : '__custom__';
}

export function openApiSettingsModal(params: {
  initialSettings: ApiSettings;
  onSave: (settings: ApiSettings) => void;
  gameConfig?: GameConfig;
  onChangeMaterials?: (playerMaterial: PieceMaterialId, aiMaterial: PieceMaterialId) => void;
}): HTMLElement {
  const { initialSettings, onSave, gameConfig, onChangeMaterials } = params;
  let livePlayerMat: PieceMaterialId = gameConfig?.playerMaterial ?? 'marble';
  let liveAiMat: PieceMaterialId = gameConfig?.aiMaterial ?? 'obsidian';
  const draft: ApiSettings = {
    activeProvider: initialSettings.activeProvider,
    activeTier: initialSettings.activeTier,
    useLocalProxy: initialSettings.useLocalProxy === true,
    profiles: {
      gemini: {
        ...initialSettings.profiles.gemini,
        fetchedModels: initialSettings.profiles.gemini.fetchedModels
          ? [...initialSettings.profiles.gemini.fetchedModels]
          : undefined,
      },
      openai: {
        ...initialSettings.profiles.openai,
        fetchedModels: initialSettings.profiles.openai.fetchedModels
          ? [...initialSettings.profiles.openai.fetchedModels]
          : undefined,
      },
      anthropic: {
        ...initialSettings.profiles.anthropic,
        fetchedModels: initialSettings.profiles.anthropic.fetchedModels
          ? [...initialSettings.profiles.anthropic.fetchedModels]
          : undefined,
      },
      openrouter: {
        ...initialSettings.profiles.openrouter,
        fetchedModels: initialSettings.profiles.openrouter.fetchedModels
          ? [...initialSettings.profiles.openrouter.fetchedModels]
          : undefined,
      },
    },
  };

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  backdrop.innerHTML = `
    <div class="modal-card modal-api" role="dialog" aria-modal="true" aria-labelledby="api-title">
      <div class="modal-header">
        <div>
          <h2 id="api-title">Nastavení LLM API &amp; Inteligence</h2>
          <p class="modal-sub">Klíče a načtené seznamy modelů se ukládají pouze lokálně v prohlížeči (localStorage).</p>
        </div>
        <button type="button" class="icon-btn" data-close title="Zavřít">✕</button>
      </div>

      <div class="modal-body">
        <div class="form-grid-2">
          <div class="field-group">
            <label for="api-provider">Poskytovatel</label>
            <select id="api-provider" class="text-input">
              ${(Object.keys(PROVIDER_META) as ApiProvider[])
                .map(
                  (p) =>
                    `<option value="${p}" ${draft.activeProvider === p ? 'selected' : ''}>${escapeHtml(
                      PROVIDER_META[p].label,
                    )}</option>`,
                )
                .join('')}
            </select>
          </div>

          <div class="field-group">
            <label>Aktivní režim hry</label>
            <div class="segmented" id="api-active-tier-group">
              <button type="button" class="seg-btn ${draft.activeTier === 'fast' ? 'active' : ''}" data-tier-pick="fast">⚡ Rychlý</button>
              <button type="button" class="seg-btn ${draft.activeTier === 'tactician' ? 'active' : ''}" data-tier-pick="tactician">🧠 Taktik</button>
            </div>
          </div>
        </div>

        <div class="field-group" id="api-baseurl-wrap">
          <label for="api-baseurl">Base URL (OpenRouter / Custom OpenAI-compatible)</label>
          <input id="api-baseurl" class="text-input" type="text" placeholder="https://openrouter.ai/api/v1/chat/completions" />
        </div>

        <div class="field-group">
          <label for="api-key">API klíč</label>
          <div class="key-row">
            <input id="api-key" class="text-input" type="password" autocomplete="off" />
            <button type="button" class="btn-secondary" id="api-toggle-key">Zobrazit</button>
            <button type="button" class="btn-secondary" id="api-fetch-models-btn">Načíst modely z API</button>
          </div>
          <span id="api-fetch-status" class="fetch-status"></span>
        </div>

        <div class="tier-section">
          <div class="tier-section-head">
            <strong>⚡ Rychlý / Svižný (Flash / Mini / Haiku)</strong>
            <span>Bleskové reakce a jízlivé hlášky do 1–2 s</span>
          </div>
          <div class="form-grid-2">
            <div class="field-group">
              <label for="api-fast-preset">Výběr ze seznamu</label>
              <select id="api-fast-preset" class="text-input"></select>
            </div>
            <div class="field-group">
              <label for="api-fast-model">Model ID (ruční zadání)</label>
              <input id="api-fast-model" class="text-input" type="text" placeholder="např. gemini-3.8-flash" />
            </div>
          </div>
        </div>

        <div class="tier-section">
          <div class="tier-section-head">
            <strong>🧠 Těžký / Taktik (Pro / Reasoning / Sonnet)</strong>
            <span>Hlubší taktická hra a promyšlenější odpovědi</span>
          </div>
          <div class="form-grid-2">
            <div class="field-group">
              <label for="api-tactician-preset">Výběr ze seznamu</label>
              <select id="api-tactician-preset" class="text-input"></select>
            </div>
            <div class="field-group">
              <label for="api-tactician-model">Model ID (ruční zadání)</label>
              <input id="api-tactician-model" class="text-input" type="text" placeholder="např. gemini-4-neon" />
            </div>
          </div>
        </div>

        <div class="test-row">
          <button type="button" class="btn-secondary" id="api-test-btn">Otestovat spojení</button>
          <span id="api-test-status" class="test-status"></span>
        </div>

        <label class="proxy-toggle-row">
          <input type="checkbox" id="api-use-proxy" ${draft.useLocalProxy ? 'checked' : ''} />
          <span>Použít lokální Vite proxy (<code>/api/llm</code>) – výchozí vypnuto pro přímé volání z prohlížeče / GitHub Pages</span>
        </label>

        ${
          gameConfig
            ? `
          <div class="tier-section">
            <div class="tier-section-head">
              <strong>🎨 3D Materiály figurek (okamžitý náhled)</strong>
              <span>Změna se ihned projeví na rozehrané desce</span>
            </div>
            <div class="form-grid-2">
              <div class="field-group">
                <label>Tvoje figurky</label>
                ${renderMaterialPickerHtml('livePlayerMaterial', livePlayerMat)}
              </div>
              <div class="field-group">
                <label>Figurky soupeře (AI)</label>
                ${renderMaterialPickerHtml('liveAiMaterial', liveAiMat)}
              </div>
            </div>
            <div class="material-same-warn ${livePlayerMat === liveAiMat ? 'visible' : ''}" id="api-material-warn">
              Stejný materiál na obou stranách – aktivní rozlišovací proužek na podstavci.
            </div>
          </div>
        `
            : ''
        }

        ${renderCreditsCardHtml()}
      </div>

      <div class="modal-footer">
        <button type="button" class="btn-secondary" data-close>Zrušit</button>
        <button type="button" class="btn-primary" id="api-save-btn">Uložit nastavení</button>
      </div>
    </div>
  `;

  const providerSelect = backdrop.querySelector('#api-provider') as HTMLSelectElement;
  const baseUrlWrap = backdrop.querySelector('#api-baseurl-wrap') as HTMLDivElement;
  const baseUrlInput = backdrop.querySelector('#api-baseurl') as HTMLInputElement;
  const keyInput = backdrop.querySelector('#api-key') as HTMLInputElement;
  const toggleKeyBtn = backdrop.querySelector('#api-toggle-key') as HTMLButtonElement;
  const fetchModelsBtn = backdrop.querySelector('#api-fetch-models-btn') as HTMLButtonElement;
  const fetchStatus = backdrop.querySelector('#api-fetch-status') as HTMLSpanElement;

  const fastPresetSelect = backdrop.querySelector('#api-fast-preset') as HTMLSelectElement;
  const fastModelInput = backdrop.querySelector('#api-fast-model') as HTMLInputElement;
  const tacticianPresetSelect = backdrop.querySelector('#api-tactician-preset') as HTMLSelectElement;
  const tacticianModelInput = backdrop.querySelector('#api-tactician-model') as HTMLInputElement;

  const testBtn = backdrop.querySelector('#api-test-btn') as HTMLButtonElement;
  const testStatus = backdrop.querySelector('#api-test-status') as HTMLSpanElement;
  const useProxyCheck = backdrop.querySelector('#api-use-proxy') as HTMLInputElement;

  useProxyCheck.addEventListener('change', () => {
    draft.useLocalProxy = useProxyCheck.checked;
  });

  const syncFieldsFromDraft = () => {
    const prov = draft.activeProvider;
    const meta = PROVIDER_META[prov];
    const profile = draft.profiles[prov];

    fastModelInput.value = profile.fastModel;
    tacticianModelInput.value = profile.tacticianModel;
    populateTierDropdown(fastPresetSelect, 'fast', prov, profile.fastModel, profile.fetchedModels);
    populateTierDropdown(
      tacticianPresetSelect,
      'tactician',
      prov,
      profile.tacticianModel,
      profile.fetchedModels,
    );

    keyInput.value = profile.apiKey;
    keyInput.placeholder = meta.keyPlaceholder;

    if (meta.supportsBaseUrl) {
      baseUrlWrap.style.display = 'flex';
      baseUrlInput.value = profile.baseUrl ?? meta.defaultBaseUrl ?? '';
    } else {
      baseUrlWrap.style.display = 'none';
    }

    if (profile.fetchedModels && profile.fetchedModels.length > 0) {
      fetchStatus.textContent = `Uloženo ${profile.fetchedModels.length} živých modelů pro ${meta.label}.`;
      fetchStatus.className = 'fetch-status ok';
    } else {
      fetchStatus.textContent = '';
      fetchStatus.className = 'fetch-status';
    }

    testStatus.textContent = '';
    testStatus.className = 'test-status';
  };

  const commitFieldsToDraft = () => {
    const prov = draft.activeProvider;
    const meta = PROVIDER_META[prov];
    const existing = draft.profiles[prov];
    draft.profiles[prov] = {
      fastModel: fastModelInput.value.trim() || meta.defaultFastModel,
      tacticianModel: tacticianModelInput.value.trim() || meta.defaultTacticianModel,
      apiKey: keyInput.value.trim(),
      baseUrl: meta.supportsBaseUrl
        ? baseUrlInput.value.trim() || meta.defaultBaseUrl
        : undefined,
      fetchedModels: existing.fetchedModels,
      fetchedAt: existing.fetchedAt,
    };
  };

  backdrop.querySelectorAll<HTMLButtonElement>('[data-tier-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      draft.activeTier = btn.dataset.tierPick as ModelTier;
      backdrop.querySelectorAll('[data-tier-pick]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  providerSelect.addEventListener('change', () => {
    commitFieldsToDraft();
    draft.activeProvider = providerSelect.value as ApiProvider;
    syncFieldsFromDraft();
  });

  fastPresetSelect.addEventListener('change', () => {
    if (fastPresetSelect.value !== '__custom__') {
      fastModelInput.value = fastPresetSelect.value;
    } else {
      fastModelInput.focus();
    }
    commitFieldsToDraft();
  });

  tacticianPresetSelect.addEventListener('change', () => {
    if (tacticianPresetSelect.value !== '__custom__') {
      tacticianModelInput.value = tacticianPresetSelect.value;
    } else {
      tacticianModelInput.focus();
    }
    commitFieldsToDraft();
  });

  fastModelInput.addEventListener('input', () => {
    commitFieldsToDraft();
    populateTierDropdown(
      fastPresetSelect,
      'fast',
      draft.activeProvider,
      fastModelInput.value.trim(),
      draft.profiles[draft.activeProvider].fetchedModels,
    );
  });

  tacticianModelInput.addEventListener('input', () => {
    commitFieldsToDraft();
    populateTierDropdown(
      tacticianPresetSelect,
      'tactician',
      draft.activeProvider,
      tacticianModelInput.value.trim(),
      draft.profiles[draft.activeProvider].fetchedModels,
    );
  });

  keyInput.addEventListener('input', commitFieldsToDraft);
  baseUrlInput.addEventListener('input', commitFieldsToDraft);

  toggleKeyBtn.addEventListener('click', () => {
    const isHidden = keyInput.type === 'password';
    keyInput.type = isHidden ? 'text' : 'password';
    toggleKeyBtn.textContent = isHidden ? 'Skrýt' : 'Zobrazit';
  });

  fetchModelsBtn.addEventListener('click', async () => {
    commitFieldsToDraft();
    const prov = draft.activeProvider;
    const profile = draft.profiles[prov];
    fetchModelsBtn.disabled = true;
    fetchStatus.textContent = 'Stahuji dostupné modely z API...';
    fetchStatus.className = 'fetch-status pending';

    const res = await fetchProviderModels({
      provider: prov,
      apiKey: profile.apiKey,
      baseUrl: profile.baseUrl,
      useLocalProxy: draft.useLocalProxy,
    });

    fetchModelsBtn.disabled = false;
    if (res.ok && res.models.length > 0) {
      profile.fetchedModels = res.models;
      profile.fetchedAt = Date.now();
      saveApiSettings(draft);
      populateTierDropdown(fastPresetSelect, 'fast', prov, profile.fastModel, profile.fetchedModels);
      populateTierDropdown(
        tacticianPresetSelect,
        'tactician',
        prov,
        profile.tacticianModel,
        profile.fetchedModels,
      );
      fetchStatus.textContent = res.message;
      fetchStatus.className = 'fetch-status ok';
    } else {
      fetchStatus.textContent = res.message;
      fetchStatus.className = 'fetch-status err';
    }
  });

  testBtn.addEventListener('click', async () => {
    commitFieldsToDraft();
    const testedModel = getActiveModel(draft);
    testBtn.disabled = true;
    testStatus.textContent = `Testuji ${testedModel}...`;
    testStatus.className = 'test-status pending';
    const res = await testApiConnection(draft);
    testBtn.disabled = false;
    testStatus.textContent = `${testedModel}: ${res.message}`;
    testStatus.className = `test-status ${res.ok ? 'ok' : 'err'}`;
  });

  backdrop.querySelectorAll<HTMLButtonElement>('[data-mat-group] [data-mat-val]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.parentElement?.dataset.matGroup;
      const val = btn.dataset.matVal as PieceMaterialId | undefined;
      if (!group || !val) return;
      if (group === 'livePlayerMaterial') livePlayerMat = val;
      if (group === 'liveAiMaterial') liveAiMat = val;
      btn.parentElement?.querySelectorAll('[data-mat-val]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      const warnEl = backdrop.querySelector('#api-material-warn');
      if (warnEl) {
        warnEl.classList.toggle('visible', livePlayerMat === liveAiMat);
      }
      onChangeMaterials?.(livePlayerMat, liveAiMat);
    });
  });

  const close = () => backdrop.remove();
  backdrop.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector('#api-save-btn')?.addEventListener('click', () => {
    commitFieldsToDraft();
    close();
    onSave(draft);
  });

  syncFieldsFromDraft();
  document.body.appendChild(backdrop);
  return backdrop;
}

export function openWelcomeModal(params: {
  initialGeminiKey: string;
  canClose: boolean;
  onSaveGeminiKey: (apiKey: string) => void;
  onOpenOtherProviders: () => void;
  onContinueWithoutKey: () => void;
}): HTMLElement {
  const {
    initialGeminiKey,
    canClose,
    onSaveGeminiKey,
    onOpenOtherProviders,
    onContinueWithoutKey,
  } = params;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  backdrop.innerHTML = `
    <div class="modal-card modal-welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div class="modal-header">
        <div>
          <h2 id="welcome-title">Vítej na bojišti Teutoburg Chess ⚔️</h2>
          <p class="modal-sub">Rychlý start &amp; bezplatné zapojení AI soupeře</p>
        </div>
        ${canClose ? '<button type="button" class="icon-btn" data-close title="Zavřít">✕</button>' : ''}
      </div>

      <div class="modal-body welcome-body">
        <p class="welcome-intro">
          Čekají tě 3D šachy proti ostrým AI personám (Římský legát, Černá Zmije, Inkvizitor),
          které pohotově komentují každý tvůj tah. Hra běží 100 % přímo v prohlížeči (BYOK – Bring Your Own Key)
          a tvůj klíč se nikam neposílá ani neukládá na cizí server – zůstává výhradně lokálně v tomto prohlížeči.
        </p>

        <section class="welcome-steps" aria-label="Návod na získání Gemini API klíče">
          <h3>Jak získat bezplatný Gemini API klíč za 30 sekund</h3>
          <ol>
            <li>
              Otevři
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a>.
            </li>
            <li>
              Přihlas se Google účtem a klikni na <strong>Create API key</strong> (bezplatný limit bohatě vystačí na desítky partií).
            </li>
            <li>
              Zkopíruj vygenerovaný klíč (začíná <code>AIza…</code>) a vlož ho níže.
            </li>
          </ol>
        </section>

        <form class="welcome-key-box" id="welcome-key-form" novalidate>
          <label for="welcome-gemini-key">Tvůj Google Gemini API klíč (uloží se jen do tohoto prohlížeče)</label>
          <div class="welcome-input-row">
            <input
              type="password"
              id="welcome-gemini-key"
              value="${escapeHtml(initialGeminiKey)}"
              placeholder="AIzaSy…"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="button" class="btn-secondary" id="welcome-toggle-key">Zobrazit</button>
          </div>
          <div class="welcome-error" id="welcome-error" aria-live="polite"></div>
          <button type="submit" class="btn-primary welcome-cta" id="welcome-save-btn">
            Uložit klíč a vyrazit do bitvy
          </button>
        </form>

        <div class="welcome-secondary-actions">
          <button type="button" class="welcome-link-btn" id="welcome-other-provider">
            Chci použít jiného poskytovatele (OpenAI / Claude / OpenRouter)
          </button>
          <button type="button" class="welcome-ghost-btn" id="welcome-skip-btn">
            Zatím vyzkoušet bez API klíče
          </button>
        </div>
      </div>
    </div>
  `;

  const form = backdrop.querySelector<HTMLFormElement>('#welcome-key-form')!;
  const keyInput = backdrop.querySelector<HTMLInputElement>('#welcome-gemini-key')!;
  const toggleKeyBtn = backdrop.querySelector<HTMLButtonElement>('#welcome-toggle-key')!;
  const errorEl = backdrop.querySelector<HTMLElement>('#welcome-error')!;

  const onKeyDown = (e: KeyboardEvent) => {
    if (canClose && e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  const close = () => {
    window.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };

  if (canClose) {
    window.addEventListener('keydown', onKeyDown);
    backdrop.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
  }

  toggleKeyBtn.addEventListener('click', () => {
    const isHidden = keyInput.type === 'password';
    keyInput.type = isHidden ? 'text' : 'password';
    toggleKeyBtn.textContent = isHidden ? 'Skrýt' : 'Zobrazit';
  });

  keyInput.addEventListener('input', () => {
    if (errorEl.textContent) {
      errorEl.textContent = '';
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const trimmed = keyInput.value.trim();
    if (!trimmed) {
      errorEl.textContent = 'Vlož prosím Gemini API klíč, nebo zvol možnost níže.';
      keyInput.focus();
      return;
    }
    close();
    onSaveGeminiKey(trimmed);
  });

  backdrop.querySelector('#welcome-other-provider')?.addEventListener('click', () => {
    close();
    onOpenOtherProviders();
  });

  backdrop.querySelector('#welcome-skip-btn')?.addEventListener('click', () => {
    close();
    onContinueWithoutKey();
  });

  document.body.appendChild(backdrop);
  if (!initialGeminiKey.trim()) {
    keyInput.focus();
  }
  return backdrop;
}

export function showPromotionOverlay(params: {
  container: HTMLElement;
  faction: Faction;
  color: PieceColor;
  getSpriteUrl: (faction: Faction, color: PieceColor, type: PieceType) => string;
  onSelect: (piece: 'q' | 'r' | 'b' | 'n') => void;
  onCancel: () => void;
}): HTMLElement {
  const { container, faction, color, getSpriteUrl, onSelect, onCancel } = params;
  const options: { type: 'q' | 'r' | 'b' | 'n'; label: string }[] = [
    { type: 'q', label: 'Dáma' },
    { type: 'r', label: 'Věž' },
    { type: 'b', label: 'Střelec' },
    { type: 'n', label: 'Jezdec' },
  ];

  const overlay = document.createElement('div');
  overlay.className = 'promo-overlay';
  overlay.innerHTML = `
    <div class="promo-card">
      <div class="promo-title">Promoce pěšce – vyber novou figuru</div>
      <div class="promo-grid">
        ${options
          .map(
            (o) => `
          <button type="button" class="promo-btn" data-promo="${o.type}">
            <img src="${escapeHtml(getSpriteUrl(faction, color, o.type))}" alt="${o.label}" />
            <span>${o.label}</span>
          </button>
        `,
          )
          .join('')}
      </div>
      <button type="button" class="promo-cancel" data-cancel>Zrušit tah</button>
    </div>
  `;

  overlay.querySelectorAll<HTMLButtonElement>('[data-promo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const piece = btn.dataset.promo as 'q' | 'r' | 'b' | 'n';
      overlay.remove();
      onSelect(piece);
    });
  });

  overlay.querySelector('[data-cancel]')?.addEventListener('click', () => {
    overlay.remove();
    onCancel();
  });

  container.appendChild(overlay);
  return overlay;
}
