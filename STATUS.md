# STATUS.md — Technický záchytný bod projektu Teutoburg Chess

> **Aktualizováno:** 2026-12-02  
> **Repozitář:** [`MikeWolfcz/teutoburg-chess`](https://github.com/MikeWolfcz/teutoburg-chess) (`teutoburg-chess@0.1.0`, větev `main` včetně sloučené `feat/threejs-3d`)  
> **Živá aplikace (GitHub Pages):** https://mikewolfcz.github.io/teutoburg-chess/  
> **Stack:** Vite `8.4.0` · TypeScript `7.0.2` · `three@^0.187.0` (`WebGLRenderer` + `OrbitControls` + `RoomEnvironment` IBL) · `chess.js@^1.4.0` · `stockfish.js@^10.0.2` · Blender `5.3.0` (`bpy` + `--export-glb`) · Node `v22.22.1`

---

## 1. Aktuální stav projektu & Nasazení (Snapshot)

Projekt **Teutoburg Chess** je plně funkční, verzovaný na GitHubu (`https://github.com/MikeWolfcz/teutoburg-chess`, větev `main` po sloučení větve `feat/threejs-3d`, commity `fcfde13` a `f67561d`) a živě publikovaný přes GitHub Actions na GitHub Pages (**`https://mikewolfcz.github.io/teutoburg-chess/`**).

Dokončena je kompletní 3D migrace (Fáze 1 i Fáze 2) z předrenderovaného 2.5D plátna na plnohodnotný **Three.js WebGL 3D engine** s volnou 360° rotací kamery (`OrbitControls`), realistickým IBL osvětlením kovů (`PMREMGenerator` + `RoomEnvironment`), měkkými stíny (`PCFSoftShadowMap`), 3D souřadnicemi na rámu desky, parabolickou animací tahů a výběrem z **5 procedurálních PBR materiálů** (`marble`, `obsidian`, `gold`, `silver`, `bronze`) ukládaných do `localStorage`. Součástí aktuální verze je také sjednocení popisku technologií v patičce a modálu *O hře & Tvůrci* na `Three.js 3D & Blender (.glb)` (včetně přepočítaného FNV-1a hashe integrity `26525141`) a **3úrovňový systém obtížnosti** (`easy` / `normal` / `hard` – **Snadná** / **Normální** / **Těžká**) ukládaný pod klíčem `teutoburg_difficulty`, který řídí jak sílu lokálního Stockfishe bez API klíče, tak taktickou hloubku Polní rozvědky a chování LLM v API režimu. Dokumentace v `README.md` (`109` ř.) je aktualizovaná pro plnohodnotnou 3D verzi (včetně odkazu na živou hru, návodu na bezplatný Gemini API klíč a sekce *English Summary*). Zůstávají zachovány všechny herní systémy: `chess.js`, Stockfish bonzák + Polní rozvědka, 3 sady figurek (`roman`, `german`, `classic` Staunton), 4 české AI persony, procedurální Web Audio engine, Quick Start průvodce, ochrana autorství a mobilní **landscape-first** i notebookové responzivní rozložení.

### Ověřený stav buildu
- Příkaz `npm run build` (`tsc && vite build`) projde čistě s návratovým kódem `0`:
  - `✓ 24 modules transformed`
  - `dist/index.html` (`0.73 kB`)
  - `dist/assets/index-DNQTbfbR.css` (`26.97 kB`)
  - `dist/assets/index-0cw6egsY.js` (`818.80 kB` / `215.47 kB` gzip)
  - Doba sestavení: `~373 ms`
- `npx tsc --noEmit` projde bez chyb.

### Ověřená přítomnost 3D i 2D assetů a enginu
- **3D modely v `public/assets/models/` (`2,65 MB` čistých dat / `2,8 MB` na disku):**
  - `board.glb` (`454 328 B`, `8 392` trojúhelníků) — centrovaná 3D deska (`tileSize = 1.0`, hrací rovina v `Y = 0.0`, FIDE orientace s tmavým `a1`), dubový/kamenný rám s bronzovým vykládáním a rohy.
  - `pieces/{roman|german|classic}_{p|r|n|b|q|k}.glb` (18 unikátních optimalizovaných `.glb` geometrií) — pivot ve středu spodku podstavce `(0, 0, 0)`, sjednocené čelo podél `+Z`, maximálně 2 čisté materiálové sloty (`piece_body`, `piece_accent`) pro real-time PBR přebarvování.
  - `models_manifest.json` (`6,8 kB`) — metadata 3D scény (`tileSize`, `boardSurfaceY`, `frontAxis`, `facingYawRad`, rozměry a velikosti všech `.glb`).
- **Zachované 2D PNG ikony a náhledy v `public/assets/`:**
  - `public/assets/pieces/` (36 PNG figurek `256×384`), `preview_sheet.png`, `board.png`, `board_{0,90,180,270,top}.png` a `manifest.json` — ponechány pro ikony v dialogu promoce pěšce, lištu sebraných figurek a náhledový obrázek v `README.md`.
- **Stockfish WASM v `public/stockfish/`:**
  - `stockfish.js`, `stockfish.wasm`, `stockfish.wasm.js` (single-threaded varianta bez potřeby `SharedArrayBuffer` ani COOP/COEP hlaviček).

### NPM skripty (`package.json`)
- `npm run dev` — spustí Vite dev server včetně lokální proxy middleware (`/api/llm`, `/api/llm/models`).
- `npm run build` — typová kontrola `tsc` + produkční static build do `dist/`.
- `npm run preview` — náhled produkčního buildu.
- `npm run assets` — headless přerenderování 2.5D PNG assetů (`blender --background --python scripts/generate_assets.py`); s `-- --export-glb` exportuje 3D `.glb` modely do `public/assets/models/`.
- `npm run copy:stockfish` — zkopíruje WASM soubory `stockfish.js` z `node_modules` do `public/stockfish/`.

---

## 2. Architektura a mapa klíčových souborů

Celkový rozsah kódu a dokumentace činí přibližně `12 697` řádků napříč `src/`, `scripts/`, `vite.config.ts`, `README.md` a `index.html`.

### A. 3D & 2.5D Asset Pipeline
- `scripts/generate_assets.py` (`2 273` ř.) & `scripts/export_glb.py` (`390` ř.)
  - Plně headless generátor pro **Blender 5.3.0**.
  - Režim `--export-glb` peče geometrie z `build_board`, `build_plinth` a `PIECE_BUILDERS` do optimalizovaných `.glb` s čistými PBR materiály, vyrovnává orientaci čela všech 18 figur na `+Z` a generuje `public/assets/models/models_manifest.json`.
  - Standardní režim nadále podporuje render 2.5D PNG desek (`0°/90°/180°/270°/top_down`), 36 figurek a `preview_sheet.png`.

### B. 3D Engine, Materiály & Responzivní UI
- `src/render/threeBoardRenderer.ts` (`979` ř.)
  - Plnohodnotný Three.js WebGL 3D renderer (`ThreeBoardRenderer`) s `ACESFilmicToneMapping`, `SRGBColorSpace`, `PCFSoftShadowMap`, `devicePixelRatio <= 2` a IBL odlesky přes `PMREMGenerator` + `RoomEnvironment`.
  - Načítá `board.glb` a všech 18 `.glb` modelů přes `GLTFLoader` s `resolveAssetUrl()` (`import.meta.env.BASE_URL`), cachuje šablony figurek v paměti a klonuje je pro desku.
  - Renderuje 3D zlatavé souřadnice `a–h` / `1–8` přímo na zkosených hranách dubového rámu desky.
  - `OrbitControls` s tlumením (`enableDamping = true`, `enablePan = false`, náklon `8°–72°`, plná 360° rotace) + plynule interpolované klávesové/HUD předvolby (`Q`/`E` o ±90°, `T` pohled shora, `R` reset kamery za hráčovu stranu).
  - Přesný `Raycaster` na figurky i rovinu políček s `< 6 px` tolerancí kliknutí vs. tažení (otáčení kamerou nikdy omylem neodehraje tah).
  - 3D zvýraznění posledního tahu, vybraného pole (včetně nadzdvižení figury), legálních cílů/braní a pulzujícího šachu krále + parabolické animace přesunu (včetně skoku jezdce a rošády) synchronizované s Web Audio zvuky.
- `src/render/pieceMaterials.ts` (`535` ř.)
  - 5 real-time PBR materiálů (`marble` – Carrarský mramor, `obsidian` – Obsidián, `gold` – Imperiální zlato, `silver` – Leštěné stříbro, `bronze` – Antický bronz) s generovanými 256×256 `CanvasTexture` mapami a automatickým box-projected UV mapováním (`ensureBoxProjectedUvs`) pro `.glb` bez bitmapových UV.
  - Nezávislý výběr materiálu pro hráče i AI, živé přepínání během partie, ukládání do `localStorage` a automatický rozlišovací prstenec na spodku podstavce (`getCollarMaterial`) při shodném materiálu na obou stranách.
- `src/render/isometricRenderer.ts` (`672` ř.) — původní 2.5D renderer ponechán v repozitáři jako záloha.
- `src/main.ts` (`1 293` ř.), `src/ui/modals.ts` (`904` ř.), `src/style.css` (`1 940` ř.), `index.html` (`19` ř.)
  - **Desktop (`> 950px` a výška `> 560px`):** Pevný centrovaný `16:9` layout (`68 %` levé bojiště + `32 %` pravý chat panel).
  - **Opravy pro menší notebookové displeje (`@media (max-width: 1440px)`, např. `1280×720` / `1366×768`):** Zalamovací a zkompaktněná horní lišta i zkrácené štítky bez překryvu tlačítek a ořezu patičky.
  - **Mobilní landscape-first režim (`@media (max-width: 950px), (orientation: landscape) and (max-height: 560px)`):** Dvousloupcový layout na `100dvw × 100dvh` (`63 %` bojiště vlevo + `37 %` chat vpravo) s `env(safe-area-inset-*)`, jednořádkovou horní lištou (`36–40 px`), plnošířkovým 3D plátnem sledovaným přes `ResizeObserver` / `orientationchange` / `visualViewport`, kompaktním pravým chatem, modály s `max-height: 90dvh; overflow-y: auto;` a jednořádkovou patičkou (`10 px`).
  - **Překryv při otočení na výšku (`@media (orientation: portrait) and (max-width: 768px)`):** Výzva k otočení telefonu na šířku s možností *„Pokračovat i tak“* (`sessionStorage`).
  - **Dotykové ovládání & OrbitControls:** `touch-action: none` na `<canvas>`, sjednocené `PointerEvent` s detekcí multidotykového pinch-zoomu a rozlišením kliknutí od tažení pod `6 px`.
  - Modály: `openNewGameModal` (frakce, barva, 5 PBR materiálů, persona, 3 úrovně obtížnosti), `openApiSettingsModal` (poskytovatel, modely, živý náhled 3D materiálů během partie), `openWelcomeModal` (Quick Start průvodce pro bezplatný Gemini klíč) a `showPromotionOverlay`, plus živý přepínač obtížnosti v `.chat-header` (`#difficulty-switch`).
- `src/utils/assetUrl.ts` (`6` ř.), `src/types/game.ts` (`65` ř.), `src/types/manifest.ts` (`93` ř.), `src/vite-env.d.ts` (`1` ř.)
  - `resolveAssetUrl()` převádí relativní cesty přes `import.meta.env.BASE_URL`; datové typy hry (včetně `DifficultyLevel`), API nastavení a obou manifestů (`manifest.json` i `models_manifest.json`).

### C. Šachové jádro & Tajný bonzák
- `chess.js` — jediný zdroj pravdy pro stav šachovnice, legalitu tahů, šach, mat, pat, rošádu a promoci.
- `src/engine/snitchWorker.ts` — `StockfishSnitch` obalující single-threaded Stockfish WASM ve Web Workeru (`public/stockfish/stockfish.js`); hodnotí tahy hráče do hloubky 11, poskytuje `MultiPV` kandidátní tahy podle obtížnosti (`depth 8` / `depth 13`) a přes `getMoveForDifficulty()` řídí sílu lokálního enginu bez API klíče (`easy`: `Skill Level 2`, `depth 3`, `movetime 120`, náhodný výběr z top 3 `MultiPV 3`; `normal`: `Skill Level 9`, `depth 7`, `movetime 300`; `hard`: `Skill Level 20`, `depth 14`, `movetime 900`) s povinným resetem na `MultiPV 1` a `Skill Level 20`.
- `src/engine/fieldIntel.ts` — `buildFieldIntelligence()` upravuje míru taktické podpory podle obtížnosti: `easy` bez Stockfish doporučení (jen 3 běžné legální tahy bez hodnocení), `normal` s top 3 kandidáty se slovním náznakem síly a upozorněním na přímé visící figury/šach, `hard` s přesnými `cp`/mat hodnotami, detekcí hrubky hráče, taktickými hrozbami a strategickým plánem.

### D. AI Mozek, Persony & API
- `src/ai/personas.ts` — 4 české persony + instrukce obtížnosti (`buildDifficultySystemInstruction()`, `buildDifficultyMoveInstruction()`):
  - `legate` — Římský legát (*Titus Flavius Severus*)
  - `blackadder` — *Edmund Černá Zmije* (Cynický stratég)
  - `inquisitor` — *Inkvizitor Malakor* (Ordo Hereticus)
  - `chess_player` — *Karel Dvořák* (Klubový šachista)
- `src/ai/settings.ts` — dvoustupňové třídění modelů (`fast`/`tactician` přes `classifyModelTier()`), persistence API nastavení, herní konfigurace (včetně `playerMaterial`, `aiMaterial` a `difficulty` synchronizovaného pod `teutoburg_difficulty`) a `WELCOME_DISMISSED_KEY` v `localStorage`. Výchozí `useLocalProxy` je `false`.
- `src/ai/llmClient.ts` & `vite.config.ts` (`700` ř.) — bezstavové volání `REŽIM: TAH` s teplotou podle obtížnosti (`0.85` / `0.6` / `0.35`), přímé klientské `fetch` volání pro Gemini, OpenAI, Anthropic Claude a OpenRouter / Custom endpoint, `safetySettings: BLOCK_NONE`, `thinkingConfig: { thinkingBudget: 2048 }` s automatickým fallbackem při `400`, až 3 pokusy validace JSON + Stockfish fallback podle obtížnosti.

### E. Zvuky, Ochrana autorství & GitHub nasazení
- `src/audio/soundEngine.ts` (`396` ř.) — procedurální Web Audio syntéza (`playMove`, `playCastle`, `playCapture`, `playCheck`, `playPromote`, `playGameOver`, `playChatMessage`, ztlumení klávesou `M` v `localStorage`).
- `src/config/credits.ts` (`128` ř.) — autorství (`Michal Stuchlík`, `majkstuchlik@gmail.com`), aktualizovaný popis technologií (`Three.js 3D & Blender (.glb)`) a 32bitová FNV-1a kontrola integrity (`EXPECTED_CREDITS_HASH = '26525141'`) + `verifyDomCreditsIntegrity()`.
- **Dokumentace a GitHub Pages:** `.gitignore`, `LICENSE` (MIT), `README.md` (`109` ř.), `AGENTS.md` (symlink `GEMINI.md`), `TASK.md`, `.github/workflows/deploy.yml` (CI/CD build na Node 22 a deploy `./dist` na GitHub Pages při pushi do `main`).

---

## 3. Technická pravidla & známé citlivé body (na co nesahat bez rozmyslu)

1. **Bezstavovost `REŽIM: TAH`:** Do LLM nikdy neposílat rostoucí historii uživatelských promptů se starými seznamy legálních tahů. Kontext partie nesou výhradně `recentSanMoves`, `recentTaunts` a čerstvý výstup `buildFieldIntelligence()`.
2. **Povinný reset `MultiPV` a `Skill Level` v `src/engine/snitchWorker.ts`:** Po dokončení `getCandidateMoves()` i `getMoveForDifficulty()` musí `snitchWorker.ts` vždy vrátit `setoption name MultiPV value 1` a `setoption name Skill Level value 20`. Pokud zůstane `MultiPV > 1` nebo snížený `Skill Level`, zkreslí se nebo výrazně zpomalí průběžné hodnocení tahů hráče v `evaluateMove()`.
3. **Kompatibilita se statickým GitHub Pages hostingem (`import.meta.env.BASE_URL`):**
   - V `vite.config.ts` ponechat `base: './'`.
   - Veškeré cesty k `.glb` modelům (`models_manifest.json`), 2D PNG ikonám i workerům řešit přes `resolveAssetUrl()` nad `import.meta.env.BASE_URL` kvůli nasazení v podadresáři `/teutoburg-chess/`.
   - Ponechat `useLocalProxy: false` jako výchozí hodnotu a přímé klientské `fetch` volání v `src/ai/llmClient.ts`.
4. **Ochrana autorství v `src/config/credits.ts`:**
   - Neměnit hodnoty v `CREDITS` bez odpovídající aktualizace `EXPECTED_CREDITS_HASH`.
   - Neodstraňovat ani neskrývat patičku `[data-credits-anchor="footer"]` v `src/main.ts` / `src/style.css` — renderer při porušení integrity zastaví smyčku a zobrazí chybovou obrazovku.
5. **Rozlišení kliknutí od rotace 3D kamery (`< 6 px`):**
   - V `src/main.ts` zachovat práh pohybu kurzoru/prstu (`CLICK_DRAG_THRESHOLD_PX = 6`) mezi `pointerdown` a `pointerup` i ochranu proti multidotyku (`pointerMultiTouch`), aby otáčení nebo zoomování 3D kamery v `OrbitControls` nikdy omylem nespouštělo tahy.
6. **Regex pro třídění modelů (`classifyModelTier`), persony a Blender 5.3 API:**
   - V `src/ai/settings.ts` i `vite.config.ts` zachovat hranice slov (`\b(?:flash|lite|mini|...)\b`).
   - Texty a pravidla v `src/ai/personas.ts` neměnit ani nezjemňovat bez výslovného zadání.
   - V `scripts/generate_assets.py` nepoužívat odstraněné Blender 4.x/3.x konstrukce (`BLENDER_EEVEE_NEXT`, `ShaderNodeTexMusgrave`, `mesh.use_auto_smooth`).

---

## 4. Náměty na další vylepšení (Backlog pro příště)

- **Auto-save partie & PGN export:** Automatické ukládání rozehrané partie (FEN, historie tahů, chat log a konfigurace) do `localStorage` pro přežití refreshu stránky + tlačítko pro stažení/zkopírování partie ve formátu PGN.
- **Volitelný ukazatel výhody (Eval Bar):** Přepínatelný sloupcový indikátor hodnocení pozice napojený na Stockfish bonzáka (přepínatelný v horní liště se zachováním momentu překvapení při vypnutí).
- **Editor vlastní persony:** Možnost nadefinovat si vlastní personu (jméno, tón, systémové instrukce a hlášky) přímo v UI.
- **Další 3D vizuální efekty:** Částicový efekt při braní figur, efekt plamenů/blesků při šachu a matu nebo šachové hodiny a možnost kapitulace / TTS předčítání hlášek.
