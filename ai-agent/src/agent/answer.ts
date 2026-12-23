export interface Passage {
  slug: string;
  title: string;
  category: string;
  body: string;
  score: number;
}

const STOP = new Set(
  "a an and are as at be by can do does for from how i if in is it me my of on or our the to was what when where which who why will with you your have has had many much any some long take takes".split(
    " ",
  ),
);

export const terms = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

const sentences = (body: string): string[] =>
  body
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/** The sentences of the best passages that share the most words with the question, in reading order. */
export function extractAnswer(
  question: string,
  passages: readonly Passage[],
  maxSentences = 3,
): string {
  const want = new Set(terms(question));
  const scored = passages.slice(0, 2).flatMap((p) =>
    sentences(p.body).map((text, index) => ({
      text,
      index,
      slug: p.slug,
      hits: terms(text).filter((w) => want.has(w)).length,
    })),
  );
  const best = scored
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, maxSentences)
    .sort((a, b) => (a.slug === b.slug ? a.index - b.index : 0));
  const first = passages[0];
  if (best.length > 0) return best.map((s) => s.text).join(" ");
  return first ? (sentences(first.body)[0] ?? first.body) : "";
}
