export interface CreditsInfo {
  readonly appName: string;
  readonly author: string;
  readonly email: string;
  readonly mailto: string;
  readonly license: string;
  readonly year: string;
  readonly helpers: readonly string[];
}

export const CREDITS: CreditsInfo = Object.freeze({
  appName: 'Teutoburg Chess',
  author: 'Michal Stuchlík',
  email: 'majkstuchlik@gmail.com',
  mailto: 'mailto:majkstuchlik@gmail.com',
  license: 'MIT License',
  year: '2026',
  helpers: Object.freeze([
    'Google Gemini & Antigravity CLI (agy)',
    'Blender (headless 2.5D rendery)',
    'chess.js & Stockfish WASM',
  ]),
});

export function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function buildCanonicalCreditsString(info: CreditsInfo): string {
  return [
    info.appName,
    info.author,
    info.email,
    info.mailto,
    info.license,
    info.year,
    ...info.helpers,
  ].join('|');
}

// Otisk kanonického řetězce autorství a pomocníků (FNV-1a 32-bit)
const EXPECTED_CREDITS_HASH = 'beb2e815';

export function verifyCreditsIntegrity(
  info: CreditsInfo = CREDITS,
  expectedHash: string = EXPECTED_CREDITS_HASH,
): { ok: boolean; reason?: string } {
  const canonical = buildCanonicalCreditsString(info);
  const actualHash = fnv1a32(canonical);
  if (actualHash !== expectedHash) {
    return {
      ok: false,
      reason: `Porušení integrity autorských práv: nesouhlasí kontrolní otisk metadat (${actualHash} !== ${expectedHash}).`,
    };
  }
  return { ok: true };
}

export function verifyDomCreditsIntegrity(root: HTMLElement): { ok: boolean; reason?: string } {
  const footer = root.querySelector('[data-credits-anchor="footer"]') as HTMLElement | null;
  if (!footer) {
    return {
      ok: false,
      reason: 'Porušení integrity autorských práv: chybí povinná vizitka tvůrce v rozhraní.',
    };
  }

  const text = footer.textContent ?? '';
  if (!text.includes(CREDITS.author) || !text.includes(CREDITS.email)) {
    return {
      ok: false,
      reason: 'Porušení integrity autorských práv: metadata tvůrce v DOM byla neautorizovaně upravena.',
    };
  }

  const style = window.getComputedStyle(footer);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return {
      ok: false,
      reason: 'Porušení integrity autorských práv: vizitka tvůrce byla skryta.',
    };
  }

  return { ok: true };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderCreditsCardHtml(): string {
  return `
    <div class="credits-card" data-credits-card="true">
      <div class="credits-card-head">
        <strong>O hře &amp; Tvůrci</strong>
        <span class="credits-license-badge">${escapeHtml(CREDITS.license)} · © ${escapeHtml(CREDITS.year)}</span>
      </div>
      <div class="credits-grid">
        <div>
          <span class="credits-label">Tvůrce &amp; Design</span>
          <strong>${escapeHtml(CREDITS.author)}</strong>
        </div>
        <div>
          <span class="credits-label">Kontakt</span>
          <a class="credits-mail" href="${escapeHtml(CREDITS.mailto)}">${escapeHtml(CREDITS.email)}</a>
        </div>
      </div>
      <div class="credits-helpers">
        <span class="credits-label">Pomocníci &amp; Technologie</span>
        <ul>
          ${CREDITS.helpers.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
        </ul>
      </div>
      <div class="credits-legal-note">
        Zdrojový kód je šířen pod licencí <strong>MIT License</strong> (viz soubor <code>LICENSE</code> v repozitáři).
      </div>
    </div>
  `;
}
