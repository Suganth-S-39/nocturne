// Which words get a little picture (PROMPT.md §9.4), and the pictures. A
// word is lower-cased and stripped of punctuation, then tried as it is and in
// simple base forms (stars → star, cries → cry, dancing → dance, burned →
// burn, dancin' → dancing), each through the synonym table, against the word
// map (word-icons.json). Everyday words ("the", "my", "oh"…) never get one.
// The pictures are Phosphor's filled icons (icons.generated.ts) or, in
// colour-emoji mode, Windows' own emoji.

import map from "./word-icons.json";
import { ICON_PATHS } from "./icons.generated";

export type IconId = string;

const ICONS: Readonly<Record<string, string>> = map.icons;
const SYNONYMS: Readonly<Record<string, string>> = map.synonyms;
const EMOJI: Readonly<Record<string, string>> = map.emoji;
const STOPWORDS: ReadonlySet<string> = new Set(map.stopwords);

/** Lower-case, curly apostrophes made straight, punctuation trimmed off. */
export function normalizeWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, "")
    .replace(/'$/, "'");
}

/** The word as written, then plausible base forms, most likely first. */
export function baseForms(word: string): string[] {
  const forms = [word];
  const add = (form: string) => {
    if (form.length >= 2 && !forms.includes(form)) forms.push(form);
  };
  if (word.endsWith("in'")) add(`${word.slice(0, -1)}g`); // dancin' → dancing
  for (const form of [...forms]) {
    if (form.endsWith("ies") && form.length > 4) add(`${form.slice(0, -3)}y`);
    if (form.endsWith("es") && form.length > 3) add(form.slice(0, -2));
    if (form.endsWith("s") && !form.endsWith("ss") && form.length > 3) add(form.slice(0, -1));
    for (const suffix of ["ing", "ed"]) {
      if (!form.endsWith(suffix) || form.length <= suffix.length + 2) continue;
      const stem = form.slice(0, -suffix.length);
      add(stem);
      add(`${stem}e`); // dancing → dance
      if (stem.length > 2 && stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1)); // running → run
      if (stem.endsWith("i")) add(`${stem.slice(0, -1)}y`); // cried → cry
    }
  }
  return forms;
}

/** The icon for a word, or null. */
export function iconFor(text: string): IconId | null {
  const word = normalizeWord(text);
  if (!word || STOPWORDS.has(word)) return null;
  for (const form of baseForms(word)) {
    if (STOPWORDS.has(form)) return null;
    const icon = ICONS[SYNONYMS[form] ?? form];
    if (icon) return icon;
  }
  return null;
}

/** SVG path data (256×256 grid) for a filled icon. */
export function iconPaths(id: IconId): readonly string[] {
  return ICON_PATHS[id] ?? [];
}

/** The emoji standing in for an icon in colour-emoji mode. */
export function iconEmoji(id: IconId): string {
  return EMOJI[id] ?? "";
}

/** Every icon the word map can produce (for tests and the build script). */
export function allIcons(): IconId[] {
  return [...new Set(Object.values(ICONS))];
}
