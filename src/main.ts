import './style.css';
import { Chess, type Move, type Square } from 'chess.js';
import { PERSONAS } from './ai/personas';
import { requestAiChat, requestAiMove } from './ai/llmClient';
import {
  DIFFICULTY_META,
  PROVIDER_META,
  getActiveModel,
  getDifficultyLabel,
  getTierLabel,
  hasAnySavedApiKey,
  hasUsableApiKey,
  isWelcomeDismissed,
  loadApiSettings,
  loadGameConfig,
  saveApiSettings,
  saveGameConfig,
  setWelcomeDismissed,
} from './ai/settings';
import { SoundEngine, type GameOverSoundResult } from './audio/soundEngine';
import {
  CREDITS,
  verifyCreditsIntegrity,
  verifyDomCreditsIntegrity,
} from './config/credits';
import { buildFieldIntelligence } from './engine/fieldIntel';
import { type CandidateMove, StockfishSnitch } from './engine/snitchWorker';
import { ThreeBoardRenderer, type ActiveMoveAnimation } from './render/threeBoardRenderer';
import {
  openApiSettingsModal,
  openNewGameModal,
  openWelcomeModal,
  showPromotionOverlay,
} from './ui/modals';
import type {
  ApiSettings,
  ChatMessage,
  DifficultyLevel,
  GameConfig,
  ModelTier,
  SnitchAnalysis,
} from './types/game';
import type { Faction, PieceColor, PieceType } from './types/manifest';

const PORTRAIT_DISMISSED_SESSION_KEY = 'teutoburg_portrait_dismissed';

function isPortraitOverlayDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(PORTRAIT_DISMISSED_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function dismissPortraitOverlay(): void {
  try {
    window.sessionStorage.setItem(PORTRAIT_DISMISSED_SESSION_KEY, '1');
  } catch {
    // Ignoruj omezený sessionStorage
  }
}

const STARTING_ARMY: Record<Exclude<PieceType, 'k'>, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
};
const CAPTURE_ORDER: Exclude<PieceType, 'k'>[] = ['q', 'r', 'b', 'n', 'p'];

function moveToUci(m: Move): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function factionTitle(f: Faction): string {
  if (f === 'roman') return 'Římani';
  if (f === 'german') return 'Germáni';
  return 'Klasické';
}

function getThinkingLabel(config: GameConfig): string {
  switch (config.personaId) {
    case 'legate':
      return 'Legát přeměřuje bitevní linie…';
    case 'blackadder':
      return 'Černá Zmije chystá jedovatý tah…';
    case 'inquisitor':
      return 'Inkvizitor hledá kacířství na desce…';
    case 'chess_player':
      return 'Karel propočítává varianty…';
  }
}

class TeutoburgGame {
  private root: HTMLElement;
  private renderer!: ThreeBoardRenderer;
  private snitch = new StockfishSnitch();
  private sound = new SoundEngine();
  private chess = new Chess();

  private config: GameConfig = loadGameConfig();
  private apiSettings: ApiSettings = loadApiSettings();

  private selectedSquare: Square | null = null;
  private hoveredSquare: Square | null = null;
  private lastMove: { from: Square; to: Square } | null = null;
  private animation: ActiveMoveAnimation | null = null;
  private pendingPromo: { from: Square; to: Square; overlay: HTMLElement } | null = null;

  private isAiThinking = false;
  private turnGeneration = 0;
  private showSnitchDebug = false;
  private recentTaunts: string[] = [];
  private chatMessages: ChatMessage[] = [];
  private activePointers = new Set<number>();
  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerMultiTouch = false;

  // UI elementy
  private canvas!: HTMLCanvasElement;
  private canvasWrap!: HTMLDivElement;
  private statusPill!: HTMLSpanElement;
  private btnUndo!: HTMLButtonElement;
  private btnSoundToggle!: HTMLButtonElement;
  private camViewLabelEl!: HTMLSpanElement;
  private btnCamTop!: HTMLButtonElement;
  private debugCheck!: HTMLInputElement;
  private aiCapturedEl!: HTMLDivElement;
  private playerCapturedEl!: HTMLDivElement;
  private aiSideLabel!: HTMLSpanElement;
  private playerSideLabel!: HTMLSpanElement;
  private sanHistoryEl!: HTMLDivElement;
  private personaTitleEl!: HTMLHeadingElement;
  private personaSubEl!: HTMLParagraphElement;
  private modelBadgeEl!: HTMLSpanElement;
  private chatListEl!: HTMLDivElement;
  private portraitOverlayEl!: HTMLDivElement;
  private thinkingBarEl!: HTMLDivElement;
  private thinkingTextEl!: HTMLSpanElement;
  private chatInputEl!: HTMLInputElement;
  private btnTauntSend!: HTMLButtonElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  public async init(): Promise<void> {
    const metaCheck = verifyCreditsIntegrity();
    if (!metaCheck.ok) {
      this.renderIntegrityFailure(metaCheck.reason ?? 'Porušení integrity autorských práv.');
      return;
    }

    this.buildDom();
    const domCheck = verifyDomCreditsIntegrity(this.root);
    if (!domCheck.ok) {
      this.renderIntegrityFailure(domCheck.reason ?? 'Porušení integrity autorských práv.');
      return;
    }

    try {
      this.renderer = await ThreeBoardRenderer.create(this.canvas);
    } catch (err) {
      this.appendMessage({
        id: crypto.randomUUID(),
        sender: 'system',
        text: `Chyba načtení 3D scény: ${String(err)}`,
        timestamp: Date.now(),
      });
      return;
    }

    this.renderer.onCameraChange = () => this.updateCameraHud();
    this.bindEvents();
    this.renderer.resize();
    this.renderer.startLoop(() => {
      const liveCheck = verifyDomCreditsIntegrity(this.root);
      if (!liveCheck.ok) {
        this.renderer.stopLoop();
        this.renderIntegrityFailure(liveCheck.reason ?? 'Porušení integrity autorských práv.');
      }
      return {
        chess: this.chess,
        playerFaction: this.config.playerFaction,
        aiFaction: this.config.aiFaction,
        playerColor: this.config.playerColor,
        playerMaterial: this.config.playerMaterial,
        aiMaterial: this.config.aiMaterial,
        selectedSquare: this.selectedSquare,
        hoveredSquare: this.hoveredSquare,
        legalTargets: this.getLegalTargetsForSelected(),
        lastMove: this.lastMove,
        checkSquare: this.findCheckedKingSquare(),
        animation: this.animation,
      };
    });

    this.startNewGame(this.config, false);
    if (!hasAnySavedApiKey(this.apiSettings) && !isWelcomeDismissed()) {
      this.openWelcome(true);
    } else {
      this.openNewGame(false);
    }
  }

  private renderIntegrityFailure(reason: string): void {
    this.root.innerHTML = `
      <div class="integrity-block" role="alert">
        <h2>Chyba integrity aplikace</h2>
        <p>${escapeHtml(reason)}</p>
      </div>
    `;
  }

  private buildDom(): void {
    this.root.innerHTML = `
      <div class="stage">
        <section class="board-pane">
          <header class="top-bar">
            <div class="brand-group">
              <span class="brand-title">TEUTOBURG<span class="lbl-full"> CHESS</span></span>
              <span class="status-pill" id="status-pill">Na tahu: Bílá</span>
              <div class="tier-switch" id="tier-switch" role="group" aria-label="Režim inteligence AI">
                <button type="button" class="tier-btn" data-tier="fast" aria-label="Rychlý režim AI">⚡<span class="lbl-tier"> Rychlý</span></button>
                <button type="button" class="tier-btn" data-tier="tactician" aria-label="Taktik režim AI">🧠<span class="lbl-tier"> Taktik</span></button>
              </div>
            </div>
            <div class="top-actions">
              <button type="button" class="btn-bar primary" id="btn-new-game" title="Nová hra"><span class="btn-icon" aria-hidden="true">⚔</span><span class="lbl-full">Nová hra</span><span class="lbl-short">Nová</span></button>
              <button type="button" class="btn-bar" id="btn-undo" title="Vzít tah zpět"><span class="btn-icon" aria-hidden="true">↩</span><span class="lbl-full">Zpět</span><span class="lbl-short">Zpět</span></button>
              <button type="button" class="btn-bar" id="btn-api-settings" title="Nastavení API"><span class="btn-icon" aria-hidden="true">⚙</span><span class="lbl-full">Nastavení API</span><span class="lbl-short">API</span></button>
              <button type="button" class="btn-bar" id="btn-sound-toggle" title="Zapnout / ztlumit zvuk (M)"><span class="sound-icon" aria-hidden="true">🔊</span><span class="lbl-full"> Zvuk</span></button>
              <button type="button" class="btn-bar btn-help" id="btn-help-welcome" title="Jak hrát &amp; rychlé nastavení API klíče">?<span class="lbl-full"> Jak hrát</span></button>
              <label class="debug-toggle" title="Hlášení špeha (Debug) – zobrazit hlášení špeha pod zprávou AI">
                <input type="checkbox" id="chk-snitch-debug" />
                <span class="lbl-full"><span class="lbl-debug-full">Hlášení špeha (Debug)</span><span class="lbl-debug-compact">Špeh (Debug)</span></span><span class="lbl-short">Špeh</span>
              </label>
            </div>
          </header>

          <div class="captured-strip">
            <span class="side-label" id="ai-side-label"></span>
            <div class="captured-icons" id="ai-captured"></div>
          </div>

          <div class="canvas-wrap" id="canvas-wrap">
            <canvas id="board-canvas"></canvas>
            <div class="camera-hud" role="group" aria-label="Ovládání 3D kamery">
              <button type="button" class="cam-btn" id="btn-cam-ccw" title="Otočit kameru o 90° proti směru hodinových ručiček (Q)">
                ↺ <kbd class="cam-kbd">Q</kbd>
              </button>
              <span class="cam-label" id="cam-view-label">0°</span>
              <button type="button" class="cam-btn" id="btn-cam-cw" title="Otočit kameru o 90° po směru hodinových ručiček (E)">
                ↻ <kbd class="cam-kbd">E</kbd>
              </button>
              <span class="cam-sep"></span>
              <button type="button" class="cam-btn" id="btn-cam-top" title="Taktický pohled kolmo shora (T)">
                👁<span class="cam-top-text"> Shora</span> <kbd class="cam-kbd">T</kbd>
              </button>
              <button type="button" class="cam-btn" id="btn-cam-reset" title="Resetovat kameru za hráčovu stranu (R)">
                ⟲ <kbd class="cam-kbd">R</kbd>
              </button>
            </div>
          </div>

          <div class="captured-strip bottom">
            <div style="display:flex;align-items:center;gap:0.55rem;min-width:0;">
              <span class="side-label" id="player-side-label"></span>
              <div class="captured-icons" id="player-captured"></div>
            </div>
            <div class="san-history" id="san-history"></div>
          </div>

          <footer class="credits-footer" data-credits-anchor="footer">
            <div class="credits-footer-left">
              <span>© ${escapeHtml(CREDITS.year)} <strong>${escapeHtml(CREDITS.author)}</strong></span>
              <span>·</span>
              <a href="${escapeHtml(CREDITS.mailto)}">${escapeHtml(CREDITS.email)}</a>
              <span>·</span>
              <span>${escapeHtml(CREDITS.helpers.join(' · '))}</span>
            </div>
            <button type="button" class="credits-footer-btn" id="btn-open-credits">O hře<span class="credits-btn-extra"> &amp; Tvůrci (${escapeHtml(CREDITS.license)})</span></button>
          </footer>
        </section>

        <aside class="chat-pane">
          <header class="chat-header">
            <div class="chat-header-top">
              <div class="persona-meta">
                <h3 id="persona-title">Římský legát</h3>
                <p id="persona-sub">Titus Flavius Severus</p>
              </div>
              <span class="model-badge" id="model-badge" title="Aktivní poskytovatel a model"></span>
            </div>
            <div class="difficulty-bar" id="difficulty-switch" role="group" aria-label="Obtížnost soupeře">
              <span class="difficulty-bar-label">Obtížnost</span>
              <div class="difficulty-pills">
                <button type="button" class="diff-pill" data-difficulty="easy">Snadná</button>
                <button type="button" class="diff-pill" data-difficulty="normal">Normální</button>
                <button type="button" class="diff-pill" data-difficulty="hard">Těžká</button>
              </div>
            </div>
          </header>

          <div class="chat-messages" id="chat-messages"></div>

          <div class="thinking-bar" id="thinking-bar">
            <span class="spinner-dot"></span>
            <span id="thinking-text">Soupeř přemýšlí…</span>
          </div>

          <footer class="chat-composer">
            <div class="chat-input-row">
              <input
                type="text"
                class="chat-input"
                id="chat-input"
                maxlength="240"
                placeholder="Rejpni si do soupeře (nebo nech a přibalí se k tahu)…"
              />
              <button type="button" class="btn-bar primary" id="btn-taunt-send">Rejpnout</button>
            </div>
            <div class="chat-hint">
              Enter / Rejpnout = okamžitá reakce mimo tah · Necháš-li zprávu a potáhneš, přibalí se k tahu.
            </div>
          </footer>
        </aside>
      </div>
      <div class="portrait-overlay" id="portrait-overlay" role="dialog" aria-modal="true" aria-labelledby="portrait-overlay-title">
        <div class="portrait-overlay-card">
          <div class="portrait-overlay-icon" aria-hidden="true">📱🔄</div>
          <h2 id="portrait-overlay-title">Otoč telefon na šířku – celá legie se na výšku nevejde.</h2>
          <p class="portrait-overlay-sub">Bojiště i rozprava s generálem jsou připravené pro širokoúhlé zobrazení.</p>
          <button type="button" class="portrait-dismiss-btn" id="btn-portrait-dismiss">Pokračovat i tak</button>
        </div>
      </div>
    `;

    this.canvas = this.root.querySelector('#board-canvas') as HTMLCanvasElement;
    this.canvasWrap = this.root.querySelector('#canvas-wrap') as HTMLDivElement;
    this.statusPill = this.root.querySelector('#status-pill') as HTMLSpanElement;
    this.btnUndo = this.root.querySelector('#btn-undo') as HTMLButtonElement;
    this.btnSoundToggle = this.root.querySelector('#btn-sound-toggle') as HTMLButtonElement;
    this.camViewLabelEl = this.root.querySelector('#cam-view-label') as HTMLSpanElement;
    this.updateSoundButton();
    this.btnCamTop = this.root.querySelector('#btn-cam-top') as HTMLButtonElement;
    this.debugCheck = this.root.querySelector('#chk-snitch-debug') as HTMLInputElement;
    this.aiCapturedEl = this.root.querySelector('#ai-captured') as HTMLDivElement;
    this.playerCapturedEl = this.root.querySelector('#player-captured') as HTMLDivElement;
    this.aiSideLabel = this.root.querySelector('#ai-side-label') as HTMLSpanElement;
    this.playerSideLabel = this.root.querySelector('#player-side-label') as HTMLSpanElement;
    this.sanHistoryEl = this.root.querySelector('#san-history') as HTMLDivElement;
    this.personaTitleEl = this.root.querySelector('#persona-title') as HTMLHeadingElement;
    this.personaSubEl = this.root.querySelector('#persona-sub') as HTMLParagraphElement;
    this.modelBadgeEl = this.root.querySelector('#model-badge') as HTMLSpanElement;
    this.chatListEl = this.root.querySelector('#chat-messages') as HTMLDivElement;
    this.thinkingBarEl = this.root.querySelector('#thinking-bar') as HTMLDivElement;
    this.thinkingTextEl = this.root.querySelector('#thinking-text') as HTMLSpanElement;
    this.chatInputEl = this.root.querySelector('#chat-input') as HTMLInputElement;
    this.btnTauntSend = this.root.querySelector('#btn-taunt-send') as HTMLButtonElement;
    this.portraitOverlayEl = this.root.querySelector('#portrait-overlay') as HTMLDivElement;
    if (isPortraitOverlayDismissed()) {
      this.portraitOverlayEl.classList.add('dismissed');
    }
  }

  private bindEvents(): void {
    const syncCanvasLayout = () => this.renderer.resize();
    window.addEventListener('resize', syncCanvasLayout);
    window.addEventListener('orientationchange', () => {
      syncCanvasLayout();
      window.setTimeout(syncCanvasLayout, 80);
    });
    window.visualViewport?.addEventListener('resize', syncCanvasLayout);
    new ResizeObserver(syncCanvasLayout).observe(this.canvasWrap);

    this.root.querySelector('#btn-portrait-dismiss')?.addEventListener('click', () => {
      dismissPortraitOverlay();
      this.portraitOverlayEl.classList.add('dismissed');
      window.requestAnimationFrame(() => this.renderer.resize());
    });

    const unlockAudio = () => {
      void this.sound.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    const CLICK_DRAG_THRESHOLD_PX = 6;

    this.canvas.addEventListener('pointerdown', (e) => {
      this.activePointers.add(e.pointerId);
      if (this.activePointers.size > 1) {
        this.pointerMultiTouch = true;
        this.pointerDownPos = null;
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.pointerMultiTouch = false;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (
        e.pointerType === 'mouse' &&
        e.buttons === 0 &&
        !this.pendingPromo &&
        !this.isAiThinking &&
        !this.chess.isGameOver() &&
        this.chess.turn() === this.config.playerColor
      ) {
        this.hoveredSquare = this.renderer.hitTest(e.clientX, e.clientY);
        this.canvas.classList.toggle('hover-square', this.hoveredSquare !== null);
      } else {
        this.hoveredSquare = null;
        this.canvas.classList.remove('hover-square');
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      this.activePointers.delete(e.pointerId);
      const downPos = this.pointerDownPos;
      const wasMulti = this.pointerMultiTouch;
      if (this.activePointers.size === 0) {
        this.pointerDownPos = null;
        this.pointerMultiTouch = false;
      }

      if (wasMulti || !downPos) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const movedDist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (movedDist >= CLICK_DRAG_THRESHOLD_PX) return;

      if (this.pendingPromo || this.isAiThinking || this.chess.isGameOver()) return;
      if (this.chess.turn() !== this.config.playerColor) return;

      const sq = this.renderer.hitTest(e.clientX, e.clientY);
      if (!sq) {
        this.selectedSquare = null;
        return;
      }
      this.handleSquareClick(sq);
    });

    this.canvas.addEventListener('pointercancel', (e) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) {
        this.resetPointerState();
      }
      this.hoveredSquare = null;
      this.canvas.classList.remove('hover-square');
    });

    this.canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') {
        this.hoveredSquare = null;
        this.canvas.classList.remove('hover-square');
      }
    });

    this.root.querySelector('#btn-new-game')?.addEventListener('click', () => {
      this.openNewGame(true);
    });

    this.btnUndo.addEventListener('click', () => {
      this.handleUndo();
    });

    this.root.querySelector('#btn-cam-ccw')?.addEventListener('click', () => {
      this.rotateCamera(-1);
    });

    this.root.querySelector('#btn-cam-cw')?.addEventListener('click', () => {
      this.rotateCamera(1);
    });

    this.btnCamTop.addEventListener('click', () => {
      this.toggleTopDown();
    });

    this.root.querySelector('#btn-cam-reset')?.addEventListener('click', () => {
      this.resetCameraView();
    });

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('.modal-backdrop')) return;

      const key = e.key.toLowerCase();
      if (key === 'q') {
        e.preventDefault();
        this.rotateCamera(-1);
      } else if (key === 'e') {
        e.preventDefault();
        this.rotateCamera(1);
      } else if (key === 't') {
        e.preventDefault();
        this.toggleTopDown();
      } else if (key === 'r') {
        e.preventDefault();
        this.resetCameraView();
      } else if (key === 'm') {
        e.preventDefault();
        this.toggleSoundMute();
      }
    });

    this.root.querySelector('#btn-api-settings')?.addEventListener('click', () => {
      this.openApiSettings();
    });

    this.root.querySelector('#btn-help-welcome')?.addEventListener('click', () => {
      this.openWelcome(false);
    });

    this.root.querySelector('#btn-open-credits')?.addEventListener('click', () => {
      this.openApiSettings();
    });

    this.btnSoundToggle.addEventListener('click', () => {
      this.toggleSoundMute();
    });

    this.modelBadgeEl.addEventListener('click', () => {
      this.openApiSettings();
    });

    this.root.querySelectorAll<HTMLButtonElement>('#tier-switch [data-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.dataset.tier as ModelTier;
        if (this.apiSettings.activeTier === tier) return;
        this.apiSettings.activeTier = tier;
        saveApiSettings(this.apiSettings);
        this.refreshHeaderAndSidebars();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('#difficulty-switch [data-difficulty]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const level = btn.dataset.difficulty as DifficultyLevel;
        if (this.config.difficulty === level) return;
        this.config = { ...this.config, difficulty: level };
        saveGameConfig(this.config);
        this.refreshHeaderAndSidebars();
        this.appendMessage({
          id: crypto.randomUUID(),
          sender: 'system',
          text: `Obtížnost změněna na: ${getDifficultyLabel(level)}.`,
          timestamp: Date.now(),
        });
      });
    });

    this.debugCheck.addEventListener('change', () => {
      this.showSnitchDebug = this.debugCheck.checked;
      this.renderChatMessages();
    });

    this.btnTauntSend.addEventListener('click', () => {
      void this.handleImmediateChat();
    });

    this.chatInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.handleImmediateChat();
      }
    });
  }

  private openNewGame(canCancel: boolean): void {
    openNewGameModal({
      initialConfig: this.config,
      apiSettings: this.apiSettings,
      canCancel,
      onStart: (nextCfg) => {
        this.config = nextCfg;
        saveGameConfig(nextCfg);
        this.startNewGame(nextCfg, true);
      },
      onOpenApiSettings: () => {
        this.openApiSettings();
      },
      onChangeTier: (tier) => {
        this.apiSettings.activeTier = tier;
        saveApiSettings(this.apiSettings);
        this.refreshHeaderAndSidebars();
      },
    });
  }

  private openWelcome(isInitialLaunch: boolean): void {
    if (document.querySelector('.modal-backdrop')) return;
    openWelcomeModal({
      initialGeminiKey: this.apiSettings.profiles.gemini.apiKey,
      canClose: !isInitialLaunch,
      onSaveGeminiKey: (apiKey) => {
        this.apiSettings.activeProvider = 'gemini';
        this.apiSettings.activeTier = 'fast';
        this.apiSettings.profiles.gemini.apiKey = apiKey;
        saveApiSettings(this.apiSettings);
        setWelcomeDismissed(true);
        this.refreshHeaderAndSidebars();
        if (isInitialLaunch) {
          this.openNewGame(false);
        } else {
          this.appendMessage({
            id: crypto.randomUUID(),
            sender: 'system',
            text: `Gemini API klíč uložen (aktivní režim: ${getTierLabel(this.apiSettings.activeTier)} · ${getActiveModel(this.apiSettings)}).`,
            timestamp: Date.now(),
          });
        }
      },
      onOpenOtherProviders: () => {
        this.openApiSettings(isInitialLaunch);
      },
      onContinueWithoutKey: () => {
        setWelcomeDismissed(true);
        this.appendMessage({
          id: crypto.randomUUID(),
          sender: 'system',
          text: 'Hraješ v offline záložním režimu bez API klíče (tahy hraje lokální Stockfish bez živého AI chatu). Klíč můžeš kdykoliv doplnit v „Nastavení API“ nebo pod „? Jak hrát“.',
          timestamp: Date.now(),
        });
        if (isInitialLaunch && this.config.playerColor === 'b' && this.chess.history().length === 0) {
          void this.runAiTurn(
            this.turnGeneration,
            'Zahájení partie: AI má první tah bílými. Otevři hru ostrou úvodní hláškou.',
          );
        }
      },
    });
  }

  private openApiSettings(reopenNewGameAfterSave = false): void {
    openApiSettingsModal({
      initialSettings: this.apiSettings,
      gameConfig: this.config,
      onChangeMaterials: (playerMaterial, aiMaterial) => {
        this.config = { ...this.config, playerMaterial, aiMaterial };
        saveGameConfig(this.config);
      },
      onSave: (next) => {
        this.apiSettings = next;
        saveApiSettings(next);
        if (hasAnySavedApiKey(next)) {
          setWelcomeDismissed(true);
        }
        this.refreshHeaderAndSidebars();
        if (reopenNewGameAfterSave) {
          this.openNewGame(false);
        }
      },
    });
  }

  private startNewGame(cfg: GameConfig, triggerAiIfBlack: boolean): void {
    this.turnGeneration++;
    this.resetPointerState();
    this.clearPendingPromotion();
    this.config = cfg;
    this.renderer.resetCamera(cfg.playerColor, !triggerAiIfBlack);
    this.updateCameraHud();
    this.chess = new Chess();
    this.selectedSquare = null;
    this.hoveredSquare = null;
    this.lastMove = null;
    this.animation = null;
    this.isAiThinking = false;
    this.recentTaunts = [];
    this.chatMessages = [];

    const persona = PERSONAS[cfg.personaId];
    this.appendMessage({
      id: crypto.randomUUID(),
      sender: 'system',
      text: `Nová bitva: Ty (${factionTitle(cfg.playerFaction)}, ${
        cfg.playerColor === 'w' ? 'bílá' : 'černá'
      }) vs. ${persona.title} (${factionTitle(cfg.aiFaction)}, ${
        cfg.playerColor === 'w' ? 'černá' : 'bílá'
      }) · Obtížnost: ${getDifficultyLabel(cfg.difficulty)}.`,
      timestamp: Date.now(),
    });

    this.refreshHeaderAndSidebars();
    this.renderChatMessages();
    this.setThinking(false);

    if (cfg.playerColor === 'w') {
      this.snitch.primePosition(this.chess.fen());
    } else if (triggerAiIfBlack) {
      void this.runAiTurn(
        this.turnGeneration,
        'Zahájení partie: AI má první tah bílými. Otevři hru ostrou úvodní hláškou.',
      );
    }
  }

  private rotateCamera(delta: 1 | -1): void {
    this.renderer.rotateByStep(delta);
    this.hoveredSquare = null;
    this.updateCameraHud();
  }

  private toggleTopDown(): void {
    this.renderer.toggleTopDown();
    this.hoveredSquare = null;
    this.updateCameraHud();
  }

  private resetCameraView(): void {
    this.renderer.resetCamera(this.config.playerColor, false);
    this.hoveredSquare = null;
    this.updateCameraHud();
  }

  private updateCameraHud(): void {
    if (!this.renderer) return;
    if (this.renderer.isTopDown()) {
      this.camViewLabelEl.textContent = 'Shora';
      this.btnCamTop.classList.add('active');
    } else {
      this.camViewLabelEl.textContent = `${this.renderer.getAzimuthDeg()}°`;
      this.btnCamTop.classList.remove('active');
    }
  }

  private resetPointerState(): void {
    this.activePointers.clear();
    this.pointerDownPos = null;
    this.pointerMultiTouch = false;
  }

  private isLegalTarget(from: Square, to: Square): boolean {
    return this.chess.moves({ square: from, verbose: true }).some((m) => m.to === to);
  }

  private clearPendingPromotion(): void {
    if (this.pendingPromo) {
      this.pendingPromo.overlay.remove();
      this.pendingPromo = null;
    }
  }

  private getLegalTargetsForSelected(): { to: Square; isCapture: boolean }[] {
    if (!this.selectedSquare) return [];
    const moves = this.chess.moves({ square: this.selectedSquare, verbose: true });
    const seen = new Set<string>();
    const out: { to: Square; isCapture: boolean }[] = [];
    for (const m of moves) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      out.push({ to: m.to, isCapture: m.isCapture() });
    }
    return out;
  }

  private findCheckedKingSquare(): Square | null {
    if (!this.chess.inCheck()) return null;
    const turn = this.chess.turn();
    const board = this.chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = board[r][c];
        if (cell && cell.type === 'k' && cell.color === turn) {
          return `${'abcdefgh'[c]}${8 - r}` as Square;
        }
      }
    }
    return null;
  }

  private handleSquareClick(sq: Square): void {
    if (this.selectedSquare) {
      if (sq === this.selectedSquare) {
        this.selectedSquare = null;
        return;
      }

      const matching = this.chess
        .moves({ square: this.selectedSquare, verbose: true })
        .filter((m) => m.to === sq);

      if (matching.length > 0) {
        const hasPromo = matching.some((m) => Boolean(m.promotion));
        if (hasPromo) {
          const from = this.selectedSquare;
          const colorName: PieceColor = this.config.playerColor === 'w' ? 'white' : 'black';
          const overlay = showPromotionOverlay({
            container: this.canvasWrap,
            faction: this.config.playerFaction,
            color: colorName,
            getSpriteUrl: (f, c, t) => this.renderer.getPieceImageSrc(f, c, t),
            onSelect: (promo) => {
              this.pendingPromo = null;
              void this.executePlayerMove(from, sq, promo);
            },
            onCancel: () => {
              this.pendingPromo = null;
              this.selectedSquare = null;
            },
          });
          this.pendingPromo = { from, to: sq, overlay };
          return;
        }

        void this.executePlayerMove(this.selectedSquare, sq);
        return;
      }
    }

    const piece = this.chess.get(sq);
    if (piece && piece.color === this.config.playerColor) {
      this.selectedSquare = sq;
    } else {
      this.selectedSquare = null;
    }
  }

  private triggerMoveAnimation(move: Move, movingFaction: Faction, capturedFaction: Faction): number {
    const capturedColor: 'w' | 'b' = move.color === 'w' ? 'b' : 'w';
    const capturedSquare: Square | undefined = move.isEnPassant()
      ? (`${move.to[0]}${move.from[1]}` as Square)
      : move.captured
        ? move.to
        : undefined;

    let castleRookFrom: Square | undefined;
    let castleRookTo: Square | undefined;
    const rank = move.color === 'w' ? '1' : '8';
    if (move.isKingsideCastle()) {
      castleRookFrom = `h${rank}` as Square;
      castleRookTo = `f${rank}` as Square;
    } else if (move.isQueensideCastle()) {
      castleRookFrom = `a${rank}` as Square;
      castleRookTo = `d${rank}` as Square;
    }

    const durationMs = move.piece === 'n' ? 280 : 230;
    this.animation = {
      from: move.from,
      to: move.to,
      movingColor: move.color,
      movingFaction,
      movingType: move.piece,
      capturedColor: move.captured ? capturedColor : undefined,
      capturedFaction: move.captured ? capturedFaction : undefined,
      capturedType: move.captured ? move.captured : undefined,
      capturedSquare,
      castleRookFrom,
      castleRookTo,
      isKnightJump: move.piece === 'n',
      isCapture: Boolean(move.captured),
      startTime: performance.now(),
      durationMs,
    };
    return durationMs;
  }

  private async executePlayerMove(
    from: Square,
    to: Square,
    promotion?: 'q' | 'r' | 'b' | 'n',
  ): Promise<void> {
    const beforeFen = this.chess.fen();
    let move: Move;
    try {
      move = this.chess.move({ from, to, promotion });
    } catch {
      this.selectedSquare = null;
      return;
    }

    this.selectedSquare = null;
    this.hoveredSquare = null;
    this.lastMove = { from: move.from, to: move.to };
    const animDuration = this.triggerMoveAnimation(move, this.config.playerFaction, this.config.aiFaction);
    this.refreshHeaderAndSidebars();

    const gen = this.turnGeneration;
    this.scheduleMoveSound(move, gen, Math.max(120, animDuration - 25));

    const typedMsg = this.chatInputEl.value.trim();
    if (typedMsg) {
      this.chatInputEl.value = '';
      this.appendMessage({
        id: crypto.randomUUID(),
        sender: 'player',
        text: typedMsg,
        moveSan: move.san,
        timestamp: Date.now(),
      });
    }

    if (this.checkAndAnnounceGameOver()) {
      return;
    }

    this.setThinking(true);
    const snitchRes = await this.snitch.analyzePlayerMove({
      beforeFen,
      afterFen: this.chess.fen(),
      playerColor: this.config.playerColor,
      playedUci: moveToUci(move),
      playedSan: move.san,
    });

    if (gen !== this.turnGeneration) return;
    await this.runAiTurn(gen, snitchRes.report, typedMsg || undefined, snitchRes);
  }

  private async runAiTurn(
    gen: number,
    snitchReport: string,
    playerChatMessage?: string,
    snitchAnalysis?: SnitchAnalysis,
  ): Promise<void> {
    if (this.chess.isGameOver()) {
      this.setThinking(false);
      return;
    }

    this.setThinking(true);
    const fen = this.chess.fen();
    const legalMovesVerbose = this.chess.moves({ verbose: true });
    const legalUciMoves = legalMovesVerbose.map(moveToUci);
    const recentSanMoves = this.chess.history().slice(-6);
    const aiColor = this.config.playerColor === 'w' ? 'b' : 'w';
    const difficulty = this.config.difficulty;
    const apiEnabled = hasUsableApiKey(this.apiSettings);

    let fieldIntel: string | undefined;
    if (apiEnabled) {
      let candidateMoves: CandidateMove[] = [];
      if (difficulty === 'normal') {
        candidateMoves = await this.snitch.getCandidateMoves(fen, legalUciMoves, 3, 8, 380);
        if (gen !== this.turnGeneration) return;
      } else if (difficulty === 'hard') {
        candidateMoves = await this.snitch.getCandidateMoves(fen, legalUciMoves, 3, 13, 950);
        if (gen !== this.turnGeneration) return;
      }

      const intel = buildFieldIntelligence({
        chess: this.chess,
        aiColor,
        legalMovesVerbose,
        candidateMoves,
        difficulty,
        snitchAnalysis,
      });
      fieldIntel = intel.promptBlock;
    }

    const result = await requestAiMove({
      settings: this.apiSettings,
      personaId: this.config.personaId,
      difficulty,
      fen,
      aiColor,
      aiFaction: this.config.aiFaction,
      playerFaction: this.config.playerFaction,
      recentSanMoves,
      legalUciMoves,
      fieldIntel,
      snitchReport,
      recentTaunts: this.recentTaunts,
      playerChatMessage,
      getFallbackMove: () => this.snitch.getFallbackMove(fen, legalUciMoves, difficulty),
    });

    if (gen !== this.turnGeneration) return;

    const chosenMoveObj = legalMovesVerbose.find((m) => moveToUci(m) === result.move) ?? legalMovesVerbose[0];
    const applied = this.chess.move(chosenMoveObj);

    this.lastMove = { from: applied.from, to: applied.to };
    const aiAnimDuration = this.triggerMoveAnimation(applied, this.config.aiFaction, this.config.playerFaction);
    this.scheduleMoveSound(applied, gen, Math.max(120, aiAnimDuration - 25));

    this.recentTaunts = [...this.recentTaunts, result.taunt].slice(-5);
    this.appendMessage({
      id: crypto.randomUUID(),
      sender: 'ai',
      text: result.taunt,
      moveSan: applied.san,
      snitchDebug: `${snitchReport}${result.fallbackReason ? ` | ${result.fallbackReason}` : ''}`,
      isFallback: result.isFallback,
      timestamp: Date.now(),
    });
    void this.sound.playChatMessage();

    this.setThinking(false);
    this.refreshHeaderAndSidebars();

    if (!this.checkAndAnnounceGameOver()) {
      this.snitch.primePosition(this.chess.fen());
    }
  }

  private async handleImmediateChat(): Promise<void> {
    const text = this.chatInputEl.value.trim();
    if (!text || this.isAiThinking) return;

    this.chatInputEl.value = '';
    this.appendMessage({
      id: crypto.randomUUID(),
      sender: 'player',
      text,
      timestamp: Date.now(),
    });

    const gen = this.turnGeneration;
    this.setThinking(true);
    const aiColor = this.config.playerColor === 'w' ? 'b' : 'w';
    const res = await requestAiChat({
      settings: this.apiSettings,
      personaId: this.config.personaId,
      fen: this.chess.fen(),
      aiColor,
      aiFaction: this.config.aiFaction,
      playerFaction: this.config.playerFaction,
      recentSanMoves: this.chess.history().slice(-6),
      recentTaunts: this.recentTaunts,
      playerChatMessage: text,
    });

    if (gen !== this.turnGeneration) return;
    this.recentTaunts = [...this.recentTaunts, res.taunt].slice(-5);
    this.appendMessage({
      id: crypto.randomUUID(),
      sender: 'ai',
      text: res.taunt,
      isFallback: res.isFallback,
      snitchDebug: res.fallbackReason,
      timestamp: Date.now(),
    });
    void this.sound.playChatMessage();
    this.setThinking(false);
  }

  private toggleSoundMute(): void {
    this.sound.toggleMuted();
    this.updateSoundButton();
  }

  private updateSoundButton(): void {
    const muted = this.sound.isMuted();
    this.btnSoundToggle.innerHTML = `<span class="sound-icon" aria-hidden="true">${
      muted ? '🔇' : '🔊'
    }</span><span class="lbl-full"> ${muted ? 'Ztlumeno' : 'Zvuk'}</span>`;
    this.btnSoundToggle.classList.toggle('muted', muted);
    this.btnSoundToggle.title = muted
      ? 'Zvuk je ztlumený – kliknutím nebo klávesou M ho zapneš'
      : 'Zvuk zapnutý – kliknutím nebo klávesou M ztlumíš';
    this.btnSoundToggle.setAttribute('aria-label', muted ? 'Zvuk ztlumený' : 'Zvuk zapnutý');
  }

  private scheduleMoveSound(move: Move, gen: number, delayMs = 205): void {
    const isGameOver = this.chess.isGameOver();
    let gameOverResult: GameOverSoundResult | null = null;
    if (isGameOver) {
      if (this.chess.isCheckmate()) {
        gameOverResult = this.chess.turn() === this.config.playerColor ? 'loss' : 'win';
      } else {
        gameOverResult = 'draw';
      }
    }
    const isCheck = !isGameOver && this.chess.inCheck();

    window.setTimeout(() => {
      if (gen !== this.turnGeneration) return;
      if (move.isKingsideCastle() || move.isQueensideCastle()) {
        void this.sound.playCastle();
      } else if (move.promotion) {
        void this.sound.playPromote();
      } else if (move.isCapture()) {
        void this.sound.playCapture();
      } else {
        void this.sound.playMove();
      }

      if (gameOverResult) {
        window.setTimeout(() => {
          if (gen === this.turnGeneration) {
            void this.sound.playGameOver(gameOverResult);
          }
        }, 140);
      } else if (isCheck) {
        window.setTimeout(() => {
          if (gen === this.turnGeneration) {
            void this.sound.playCheck();
          }
        }, 120);
      }
    }, delayMs);
  }

  private handleUndo(): void {
    this.resetPointerState();
    this.clearPendingPromotion();
    const historyLen = this.chess.history().length;
    if (historyLen === 0) return;
    if (this.config.playerColor === 'b' && historyLen <= 1) return;

    this.turnGeneration++;
    this.isAiThinking = false;
    this.setThinking(false);
    this.selectedSquare = null;
    this.animation = null;

    if (this.chess.turn() !== this.config.playerColor) {
      this.chess.undo();
    } else if (historyLen >= 2) {
      this.chess.undo();
      this.chess.undo();
    }

    const hist = this.chess.history({ verbose: true });
    const last = hist[hist.length - 1];
    this.lastMove = last ? { from: last.from, to: last.to } : null;

    this.appendMessage({
      id: crypto.randomUUID(),
      sender: 'system',
      text: 'Tah vzat zpět.',
      timestamp: Date.now(),
    });

    this.refreshHeaderAndSidebars();
    this.snitch.primePosition(this.chess.fen());
  }

  private checkAndAnnounceGameOver(): boolean {
    if (!this.chess.isGameOver()) return false;
    let msg = 'Konec partie.';
    if (this.chess.isCheckmate()) {
      const winner = this.chess.turn() === this.config.playerColor ? 'AI' : 'Ty';
      msg =
        winner === 'Ty'
          ? 'Šach mat! Rozdrtil jsi nepřátelskou armádu!'
          : 'Šach mat! Nepřítel obsadil tvůj tábor.';
    } else if (this.chess.isStalemate()) {
      msg = 'Pat! Partie končí remízou.';
    } else if (this.chess.isThreefoldRepetition()) {
      msg = 'Remíza trojnásobným opakováním pozice.';
    } else if (this.chess.isInsufficientMaterial()) {
      msg = 'Remíza pro nedostatek materiálu.';
    } else if (this.chess.isDraw()) {
      msg = 'Partie skončila remízou.';
    }

    this.appendMessage({
      id: crypto.randomUUID(),
      sender: 'system',
      text: msg,
      timestamp: Date.now(),
    });
    this.refreshHeaderAndSidebars();
    return true;
  }

  private computeCapturedPieces(colorLost: 'w' | 'b'): Exclude<PieceType, 'k'>[] {
    const counts: Record<Exclude<PieceType, 'k'>, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
    for (const row of this.chess.board()) {
      for (const cell of row) {
        if (cell && cell.color === colorLost && cell.type !== 'k') {
          counts[cell.type]++;
        }
      }
    }
    const lost: Exclude<PieceType, 'k'>[] = [];
    for (const pt of CAPTURE_ORDER) {
      const diff = Math.max(0, STARTING_ARMY[pt] - counts[pt]);
      for (let i = 0; i < diff; i++) lost.push(pt);
    }
    return lost;
  }

  private renderCapturedBar(
    el: HTMLDivElement,
    pieces: Exclude<PieceType, 'k'>[],
    faction: Faction,
    color: PieceColor,
  ): void {
    if (pieces.length === 0) {
      el.innerHTML = '<span class="captured-empty">Zatím beze ztrát</span>';
      return;
    }
    el.innerHTML = pieces
      .map((pt) => `<img src="${escapeHtml(this.renderer.getPieceImageSrc(faction, color, pt))}" alt="${pt}" />`)
      .join('');
  }

  private refreshHeaderAndSidebars(): void {
    const persona = PERSONAS[this.config.personaId];
    this.personaTitleEl.textContent = persona.title;
    this.personaSubEl.textContent = persona.name;

    const prov = this.apiSettings.activeProvider;
    const profile = this.apiSettings.profiles[prov];
    const model = getActiveModel(this.apiSettings);
    const tierEmoji = this.apiSettings.activeTier === 'fast' ? '⚡' : '🧠';
    this.modelBadgeEl.textContent = `${tierEmoji} ${PROVIDER_META[prov].label.split(' ')[0]} · ${model}`;
    this.modelBadgeEl.title = `${PROVIDER_META[prov].label} (${getTierLabel(this.apiSettings.activeTier)}): ${model} — klikni pro nastavení`;

    this.root.querySelectorAll<HTMLButtonElement>('#tier-switch [data-tier]').forEach((btn) => {
      const t = btn.dataset.tier as ModelTier;
      btn.classList.toggle('active', t === this.apiSettings.activeTier);
      btn.title =
        t === 'fast'
          ? `Rychlý režim: ${profile.fastModel}`
          : `Taktik režim: ${profile.tacticianModel}`;
    });

    this.root
      .querySelectorAll<HTMLButtonElement>('#difficulty-switch [data-difficulty]')
      .forEach((btn) => {
        const level = btn.dataset.difficulty as DifficultyLevel;
        const isActive = level === this.config.difficulty;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
        btn.title = DIFFICULTY_META[level].description;
      });

    const aiColor: 'w' | 'b' = this.config.playerColor === 'w' ? 'b' : 'w';
    this.aiSideLabel.innerHTML = `<strong>${escapeHtml(persona.title)}</strong> (${factionTitle(this.config.aiFaction)} · ${aiColor === 'w' ? 'bílá' : 'černá'})`;
    this.playerSideLabel.innerHTML = `<strong>Ty</strong> (${factionTitle(this.config.playerFaction)} · ${this.config.playerColor === 'w' ? 'bílá' : 'černá'})`;

    // Vyhozené figurky: nahoře ty, které AI sebrala hráči; dole ty, které hráč sebral AI
    const lostByPlayer = this.computeCapturedPieces(this.config.playerColor);
    const lostByAi = this.computeCapturedPieces(aiColor);
    this.renderCapturedBar(
      this.aiCapturedEl,
      lostByPlayer,
      this.config.playerFaction,
      this.config.playerColor === 'w' ? 'white' : 'black',
    );
    this.renderCapturedBar(
      this.playerCapturedEl,
      lostByAi,
      this.config.aiFaction,
      aiColor === 'w' ? 'white' : 'black',
    );

    // SAN historie
    const history = this.chess.history();
    const pairs: string[] = [];
    for (let i = 0; i < history.length; i += 2) {
      const moveNo = i / 2 + 1;
      const wSan = history[i] ?? '';
      const bSan = history[i + 1] ?? '';
      pairs.push(`<span class="san-pair"><span class="num">${moveNo}.</span> ${escapeHtml(wSan)} ${escapeHtml(bSan)}</span>`);
    }
    this.sanHistoryEl.innerHTML = pairs.join('');
    this.sanHistoryEl.scrollLeft = this.sanHistoryEl.scrollWidth;

    // Stav tahu / šachu
    this.statusPill.className = 'status-pill';
    if (this.chess.isCheckmate()) {
      this.statusPill.textContent = 'Šach mat!';
      this.statusPill.classList.add('check');
    } else if (this.chess.isGameOver()) {
      this.statusPill.textContent = 'Remíza';
    } else if (this.chess.inCheck()) {
      const who = this.chess.turn() === this.config.playerColor ? 'Ty' : persona.title;
      this.statusPill.textContent = `Šach! Na tahu: ${who}`;
      this.statusPill.classList.add('check');
    } else if (this.chess.turn() === this.config.playerColor) {
      this.statusPill.textContent = 'Tvůj tah';
    } else {
      this.statusPill.textContent = `Táhne ${persona.title}`;
      this.statusPill.classList.add('ai-turn');
    }

    const minHistoryForUndo = this.config.playerColor === 'b' ? 2 : 1;
    this.btnUndo.disabled = history.length < minHistoryForUndo;
  }

  private setThinking(thinking: boolean): void {
    this.isAiThinking = thinking;
    this.thinkingTextEl.textContent = getThinkingLabel(this.config);
    this.thinkingBarEl.classList.toggle('visible', thinking);
    this.btnTauntSend.disabled = thinking;
  }

  private appendMessage(msg: ChatMessage): void {
    this.chatMessages.push(msg);
    this.renderChatMessages();
  }

  private renderChatMessages(): void {
    const persona = PERSONAS[this.config.personaId];
    this.chatListEl.innerHTML = this.chatMessages
      .map((m) => {
        if (m.sender === 'system') {
          return `<div class="msg system">${escapeHtml(m.text)}</div>`;
        }
        if (m.sender === 'player') {
          return `
            <div class="msg player">
              <div class="msg-meta">
                <span>Ty</span>
                ${m.moveSan ? `<span class="move-tag">${escapeHtml(m.moveSan)}</span>` : ''}
              </div>
              <div>${escapeHtml(m.text)}</div>
            </div>
          `;
        }
        return `
          <div class="msg ai">
            <div class="msg-meta">
              <span>${escapeHtml(persona.title)}</span>
              ${m.moveSan ? `<span class="move-tag">${escapeHtml(m.moveSan)}</span>` : ''}
              ${m.isFallback ? '<span class="fallback-tag">záložní tah</span>' : ''}
            </div>
            <div>${escapeHtml(m.text)}</div>
            ${
              this.showSnitchDebug && m.snitchDebug
                ? `<div class="snitch-note">[ŠPEH] ${escapeHtml(m.snitchDebug)}</div>`
                : ''
            }
          </div>
        `;
      })
      .join('');
    this.chatListEl.scrollTop = this.chatListEl.scrollHeight;
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  const game = new TeutoburgGame(appRoot);
  void game.init();
}
