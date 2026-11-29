# STATUS.md — Technický záchytný bod projektu Teutoburg Chess

> **Aktualizováno:** 2026-11-29  
> **Repozitář:** [`MikeWolfcz/teutoburg-chess`](https://github.com/MikeWolfcz/teutoburg-chess) (`teutoburg-chess@0.1.0`)  
> **Živá aplikace (GitHub Pages):** https://mikewolfcz.github.io/teutoburg-chess/  
> **Stack:** Vite `8.4.0` · TypeScript `7.0.2` · HTML5 Canvas 2.5D · `chess.js@^1.4.0` · `stockfish.js@^10.0.2` · Blender `5.3.0` (`bpy`) · Node `v22.22.1`

---

## 1. Aktuální stav projektu & Nasazení (Snapshot)

Projekt **Teutoburg Chess** je plně funkční, verzovaný na GitHubu (`https://github.com/MikeWolfcz/teutoburg-chess`) a živě publikovaný přes GitHub Actions na GitHub Pages (**`https://mikewolfcz.github.io/teutoburg-chess/`**). Jsou dokončeny všechny vývojové fáze (Fáze 1–5) včetně optimalizace AI kontextu a taktické rozvědky, 5kamerového systému, 3 sad figurek (`roman`, `german`, `classic` Staunton), 4 českých AI person (včetně civilní persony `chess_player` – *Klubový šachista*), procedurálního Web Audio enginu, Quick Start průvodce, ochrany autorství a aktualizovaného `README.md` (včetně odkazu na živou hru, návodu na bezplatný Gemini API klíč i sekce *English Summary*).

### Ověřený stav buildu
- Příkaz `npm run build` (`tsc && vite build`) projde čistě s návratovým kódem `0`:
  - `✓ 16 modules transformed`
  - `dist/index.html` (`0.40 kB`)
  - `dist/assets/index-D5ZWFDRk.css` (`18.05 kB`)
  - `dist/assets/index-CjtAOTmX.js` (`138.83 kB`)
  - Doba sestavení: `~118 ms`
- `npx tsc --noEmit` projde bez chyb.

### Ověřená přítomnost assetů a enginu
- **Desky v `public/assets/` (6 PNG):**
  - `board_0.png` (`1600×1200`) — základní izometrický pohled (bílá dole)
  - `board_90.png` (`1600×1200`) — otočení o 90°
  - `board_180.png` (`1600×1200`) — otočení o 180° (černá dole)
  - `board_270.png` (`1600×1200`) — otočení o 270°
  - `board_top.png` (`1200×1200`) — taktický pohled kolmo shora (`top_down`)
  - `board.png` (`1600×1200`) — kopie `board_0.png` pro zpětnou kompatibilitu
- **Figurky v `public/assets/pieces/` (36 PNG, `256×384`):**
  - Kombinace `{roman|german|classic}_{white|black}_{p|r|n|b|q|k}.png` (včetně upraveného matného bazaltového materiálu pro `roman_black_r.png`, `german_black_r.png` i `classic_black_r.png`).
- **Manifest a přehled v `public/assets/`:**
  - `manifest.json` (`version: 2`, 5 pohledů × 64 políček = 320 projekčních quadů, 36 figurek s normalizovaným `anchor` bodem, relativní cesty `assets/...`).
  - `preview_sheet.png` — kontrolní `6×6` mřížka všech 36 figurek vedle sebe (Římani W/B, Germáni W/B, Klasické Staunton W/B).
- **Stockfish WASM v `public/stockfish/`:**
  - `stockfish.js`, `stockfish.wasm`, `stockfish.wasm.js` (single-threaded varianta bez potřeby `SharedArrayBuffer` ani COOP/COEP hlaviček).

### NPM skripty (`package.json`)
- `npm run dev` — spustí Vite dev server včetně lokální proxy middleware (`/api/llm`, `/api/llm/models`).
- `npm run build` — typová kontrola `tsc` + produkční static build do `dist/`.
- `npm run preview` — náhled produkčního buildu.
- `npm run assets` — headless přerenderování assetů (`blender --background --python scripts/generate_assets.py`; skript podporuje i `--boards-only`, `--faction <sada>` např. `--faction classic`, a `--only <klíč>`).
- `npm run copy:stockfish` — zkopíruje WASM soubory `stockfish.js` z `node_modules` do `public/stockfish/`.

---

## 2. Architektura a mapa klíčových souborů

Celkový rozsah kódu činí přibližně `9 617` řádků napříč `src/`, `scripts/generate_assets.py` a `vite.config.ts`.

### A. 2.5D Asset Pipeline
- `scripts/generate_assets.py` (`2259` ř.)
  - Plně headless generátor pro **Blender 5.3.0** (`CYCLES` CPU + `OPENIMAGEDENOISE`, `film_transparent = True`, reálný `is_shadow_catcher = True`).
  - Generuje 3 kompletní sady figur: **Římani** (`roman`), **Germáni** (`german`) a **Klasické Staunton** (`classic`) v bílé mramorové i černé obsidiánové variantě (celkem 36 figurek; u černých věží matný bazalt bez bílých odlesků na cimbuří). Podporuje selektivní běh `--faction <sada>`, `--boards-only` i `--only <klíč>`.
  - Renderuje 4 izometrické rotace desky kolem osy Z (`0°`, `90°`, `180°`, `270°`) při pevně zafixovaných světlech (konzistentní směr stínů s figurkami) + kolmý pohled shora (`top_down`).
  - Přes `bpy_extras.object_utils.world_to_camera_view` vypočítává přesné normalizované 2D souřadnice všech 64 políček pro každý z 5 pohledů a kotvicí bod podstavce figurky; ukládá je do `public/assets/manifest.json` (v2) a skládá 6×6 `public/assets/preview_sheet.png`.

### B. Renderer & 16:9 UI
- `src/render/isometricRenderer.ts` (`579` ř.)
  - Čistý 2.5D HTML5 Canvas renderer (`IsometricRenderer`, bez Three.js).
  - Dynamický **Painter's algorithm** řadící figury v každém snímku podle obrazovkové `Y` souřadnice jejich podstavce (`anchor`).
  - Přesný quad hit-testing (`pointInQuad`) pro výběr políček myší ve všech 5 pohledech (`iso_0`, `iso_90`, `iso_180`, `iso_270`, `top_down`).
  - Vykreslování okrajových šachovnicových popisků `a–h` / `1–8` orientovaných podle pohledu, zvýraznění posledního tahu, legálních cílů, šachu krále, plynulé animace přesunu (`ActiveMoveAnimation`) a runtime kontrola integrity autorství.
- `src/main.ts` (`1150` ř.), `src/ui/modals.ts` (`786` ř.), `src/style.css` (`1317` ř.), `index.html`
  - Pevný desktopový `16:9` layout (`68 %` levé bojiště + `32 %` pravý chat panel).
  - Horní lišta s ovládáním: `Nová hra`, `Zpět`, `Nastavení API`, `Zvuk` (`M`), `? Jak hrát`, přepínač režimu AI (`⚡ Rychlý` / `🧠 Taktik`) a přepínač *Hlášení špeha (Debug)*.
  - Plovoucí kamera HUD na plátně s klávesovými zkratkami `Q` / `E` (otočení o 90°) a `T` (přepnutí pohledu kolmo shora); automatické otočení výchozího izometrického úhlu při hře za černé.
  - Modály: `openNewGameModal`, `openApiSettingsModal`, `openWelcomeModal` (Quick Start průvodce pro rychlé vložení Gemini klíče) a `showPromotionOverlay` (výběr figury při promoci pěšce).
- `src/utils/assetUrl.ts` (`6` ř.), `src/types/game.ts` (`61` ř.), `src/types/manifest.ts` (`47` ř.), `src/vite-env.d.ts` (`1` ř.)
  - `resolveAssetUrl()` převádí relativní cesty přes `import.meta.env.BASE_URL`; datové typy hry, API nastavení a manifestu v2.

### C. Šachové jádro & Tajný bonzák
- `chess.js`
  - Jediný zdroj pravdy pro stav šachovnice, legalitu tahů, šach, mat, pat, rošádu a promoci.
- `src/engine/snitchWorker.ts` (`479` ř.)
  - `StockfishSnitch` obalující single-threaded Stockfish WASM ve Web Workeru (`public/stockfish/stockfish.js`).
  - Hodnotí tahy hráče do hloubky 11 (detekce hrubých chyb, obětí, zmeškaných matů a výborných tahů pro tajného bonzáka; s cache).
  - Poskytuje `getCandidateMoves()` pomocí `MultiPV` (`3–4` nejlepší linie) s povinným resetem zpět na `MultiPV 1`, a deterministický fallback tah při výpadku nebo nevalidní odpovědi LLM.
- `src/engine/fieldIntel.ts` (`218` ř.)
  - `buildFieldIntelligence()` vytváří stručný taktický briefing před zavoláním AI:
    - `KRITICKÉ OHROŽENÍ` — nebráněné či slabší figurou napadené vlastní figury.
    - `AKTIVNÍ TAHY` — dostupná braní a šachy.
    - `ZÁKAZ CYKLENÍ` — detekce a potlačení opakování posledních tahů tam a zpět.
    - `[DOPORUČENÍ VELITELŮ]` — kandidátní UCI tahy ze Stockfishe.

### D. AI Mozek, Persony & API
- `src/ai/personas.ts` (`221` ř.)
  - Jediný zdroj pravdy pro **4 české persony**:
    - `legate` — Římský legát (*Titus Flavius Severus*)
    - `blackadder` — *Edmund Černá Zmije* (Cynický stratég)
    - `inquisitor` — *Inkvizitor Malakor* (Ordo Hereticus)
    - `chess_player` — *Karel Dvořák* (Klubový šachista – civilní, sportovní styl)
  - Obsahuje `BASE_SYSTEM_RULES`, `buildSystemPrompt()`, `buildMoveUserPrompt()` (včetně volitelné Polní rozvědky), `buildChatUserPrompt()`, `fallbackTaunts`, hodnocení bonzáka (`SnitchVerdict`) a seznam `recentTaunts` proti opakování frází.
- `src/ai/settings.ts` (`320` ř.)
  - Dvoustupňové rozdělení modelů (`fast` / `tactician`) pro Google Gemini, OpenAI, Anthropic a OpenRouter / Custom.
  - `classifyModelTier()` třídí modely podle word-boundary regexů (`\b(?:flash|lite|mini|nano|haiku|luna|hydrogen|terra|small|instant|turbo|7b|8b)\b` vs. reasoning/taktické modely).
  - Persistence v `localStorage`: klíče nastavení API, herní konfigurace (validace všech 3 sad `roman`/`german`/`classic` a 4 person) a `WELCOME_DISMISSED_KEY = 'teutoburg_welcome_dismissed'`; helpery `hasUsableApiKey()`, `hasAnySavedApiKey()`, `isWelcomeDismissed()`, `setWelcomeDismissed()`. Výchozí `useLocalProxy` je `false`.
- `src/ai/llmClient.ts` (`949` ř.) & `vite.config.ts` (`700` ř.)
  - **Bezstavový tah (`REŽIM: TAH`):** posílá výhradně dvojici `[systemPrompt, currentMoveUserPrompt]` bez nabalování starých seznamů legálních tahů.
  - **Optimalizace pro Gemini & thinking modely:** `safetySettings` nastaveno na `BLOCK_NONE` pro všech 5 kategorií, `maxOutputTokens >= 3072`, `thinkingConfig: { thinkingBudget: 2048 }` pro těžké/thinking modely (s automatickým opakováním bez něj při chybě `400`), filtrování interních částí `part.thought === true`.
  - **Robustní výstup:** `extractJsonObject()`, `parseMoveJsonResponse()`, `parseChatJsonResponse()`, `sanitizeCzechTaunt()` (odstraňuje cizí abecedy a nadbytečné uvozovky), až 3 pokusy s chybovou hláškou zpět modelu a plynulý fallback na Stockfish + `pickFallbackTaunt()`.
  - **Statické vs. lokální volání:** v produkci (GitHub Pages) komunikuje přímo z prohlížeče (`anthropic-dangerous-direct-browser-access: true` pro Claude, přímé CORS endpointy pro Gemini/OpenAI/OpenRouter); v lokálním dev režimu může volitelně využít Vite middleware `POST /api/llm` a `POST /api/llm/models`. Podporuje živé načítání modelů (`fetchProviderModels`) a test spojení (`testApiConnection`).

### E. Zvuky, Ochrana autorství & GitHub nasazení
- `src/audio/soundEngine.ts` (`396` ř.)
  - `SoundEngine` čistě nad nativním Web Audio API (oscilátory, bílý/růžový šum, biquad filtry, společný `MasterGainNode`).
  - Líná inicializace při první interakci uživatele + `ctx.resume()` pro kompatibilitu s Autoplay Policy prohlížečů.
  - Efekty: `playMove()`, `playCastle()`, `playCapture()`, `playCheck()`, `playPromote()`, `playGameOver()`, `playChatMessage()`, ztlumení klávesou `M` s uložením do `localStorage`.
- `src/config/credits.ts` (`128` ř.)
  - Zmrazená metadata tvůrce a pomocníků (`Michal Stuchlík`, `majkstuchlik@gmail.com`, `Google Gemini & Antigravity CLI (agy)`, `Blender (headless 2.5D rendery)`, `chess.js & Stockfish WASM`, `MIT License`, `2026`).
  - 32bitový FNV-1a otisk (`EXPECTED_CREDITS_HASH = 'beb2e815'`) + `verifyCreditsIntegrity()` a `verifyDomCreditsIntegrity()`, které při startu i během renderovací smyčky ověřují přítomnost a viditelnost `[data-credits-anchor="footer"]`.
- **Dokumentace a GitHub Pages:**
  - `.gitignore`, `LICENSE` (MIT), `README.md` (`107` ř. — odkaz na živou hru, 36 figurek, 4 persony, návod na bezplatný Gemini klíč, *English Summary*), `AGENTS.md` (symlink `GEMINI.md`), `TASK.md`.
  - `.github/workflows/deploy.yml` — automatický CI/CD build (`npm ci`, `npm run build` na Node 22) a nasazení `./dist` na GitHub Pages při pushi do `main` nebo ručním spuštěním.

---

## 3. Technická pravidla & známé citlivé body (na co nesahat bez rozmyslu)

1. **Bezstavovost `REŽIM: TAH`:** Do LLM nikdy neposílat rostoucí historii uživatelských promptů se starými seznamy legálních tahů. Kontext partie nesou výhradně `recentSanMoves`, `recentTaunts` a čerstvý výstup `buildFieldIntelligence()`.
2. **Povinný reset `MultiPV` v `src/engine/snitchWorker.ts`:** Po dokončení `getCandidateMoves()` musí `snitchWorker.ts` vždy vrátit `setoption name MultiPV value 1`. Pokud zůstane `MultiPV > 1`, výrazně se zpomalí průběžné hodnocení tahů hráče v `evaluateMove()`.
3. **Kompatibilita se statickým GitHub Pages hostingem:**
   - V `vite.config.ts` ponechat `base: './'`.
   - Veškeré statické cesty k assetům a workerům řešit přes relativní cesty (`assets/...` v `manifest.json` a `resolveAssetUrl()` nad `import.meta.env.BASE_URL`).
   - Ponechat `useLocalProxy: false` jako výchozí hodnotu a přímé klientské `fetch` volání v `src/ai/llmClient.ts` (na GitHub Pages žádný Node backend neběží).
4. **Ochrana autorství v `src/config/credits.ts`:**
   - Neměnit hodnoty v `CREDITS` bez odpovídající aktualizace `EXPECTED_CREDITS_HASH`.
   - Neodstraňovat ani neskrývat patičku `[data-credits-anchor="footer"]` v `src/main.ts` / `src/style.css` — renderer záměrně zastaví Canvas a zobrazí chybovou obrazovku integrity.
5. **Regex pro třídění modelů (`classifyModelTier`):**
   - V `src/ai/settings.ts` i `vite.config.ts` zachovat hranice slov (`\b(?:flash|lite|mini|...)\b`), jinak podřetězec `mini` falešně zařadí modely `gemini-*` (např. `gemini-4-neon`) do lehké kategorie `fast`.
6. **Jediný zdroj pravdy pro persony a Blender 5.3 API:**
   - Texty a pravidla v `src/ai/personas.ts` neměnit ani nezjemňovat bez výslovného zadání.
   - V `scripts/generate_assets.py` nepoužívat odstraněné Blender 4.x/3.x konstrukce (`BLENDER_EEVEE_NEXT`, `ShaderNodeTexMusgrave`, `mesh.use_auto_smooth`).

---

## 4. Náměty na další vylepšení (Backlog pro příště)

- **Auto-save partie & PGN export:** Automatické ukládání rozehrané partie (FEN, historie tahů, chat log, aktivní pohled a konfigurace) do `localStorage` pro přežití refreshu stránky + tlačítko pro stažení/zkopírování partie ve formátu PGN.
- **Volitelný ukazatel výhody (Eval Bar):** Přepínatelný sloupcový indikátor hodnocení pozice napojený na Stockfish bonzáka (přepínatelný v horní liště se zachováním momentu překvapení při vypnutí).
- **Poslušnost AI vůči Polní rozvědce / editor vlastní persony:** Přepínač taktické disciplíny AI (např. *Taktik* vs. *Vyvážený* vs. *Volná ruka bez nápovědy*) a možnost nadefinovat si vlastní personu přímo v UI.
- **Dotykové ovládání & menší displeje:** Doladění responzivity a dotykového ovládání mimo pevnou desktopovou `16:9` scénu.
- **Šachové hodiny, kapitulace & TTS:** Volitelné tempo hry (např. 5+3, 10+0), možnost vzdát bitvu / nabídnout remízu a volitelné předčítání hlášek přes Web Speech API.
