/* Pure helpers for presenting CMS text. CMS text is never executed or inserted as HTML. */

export type InlineSegment = {text: string; href?: string; external?: boolean};

// [label](https://…) or [label](/site/path). Protocol-relative, javascript:, data:, mailto: and
// other schemes stay literal text, so an editor mistake can never produce an unsafe link.
const link = /\[([^\[\]\n]{1,200})\]\((https:\/\/[^\s()<>"']{1,500}|\/(?!\/)[^\s()<>"']{0,500})\)/g;

export function inlineSegments(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(link)) {
    const start = match.index ?? 0;
    if (start > last) segments.push({text: text.slice(last, start)});
    const href = match[2];
    segments.push({text: match[1], href, external: href.startsWith('https://')});
    last = start + match[0].length;
  }
  if (last < text.length || segments.length === 0) segments.push({text: text.slice(last)});
  return segments;
}

const kindLabels: Record<string, [string, string]> = {
  article: ['News', 'Neuigkeiten'],
  product: ['Product', 'Produkt'],
  job: ['Careers', 'Karriere'],
  research: ['Research', 'Forschung'],
  page: ['Onesa', 'Onesa'],
  section: ['Onesa', 'Onesa'],
};

/** The eyebrow above a CMS title: the editor's category, or the section name in the visitor's language. */
export function contentEyebrow(kind: string, category: string | undefined, locale: string): string {
  const named = category?.trim();
  if (named) return named;
  const labels = kindLabels[kind] ?? ['Onesa', 'Onesa'];
  return locale === 'de' ? labels[1] : labels[0];
}

/** Which figures follow each block: a figure keyed past the last block follows the last block, so an edited body never drops one. */
export function slotPlacement(blockCount: number, keys: number[]): Map<number, number[]> {
  const placement = new Map<number, number[]>();
  if (blockCount < 1) return placement;
  for (const key of [...keys].filter(Number.isInteger).sort((a, b) => a - b)) {
    const after = Math.min(Math.max(key, 0), blockCount - 1);
    placement.set(after, [...(placement.get(after) ?? []), key]);
  }
  return placement;
}
