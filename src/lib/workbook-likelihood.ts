export const LIKELIHOOD_CHOICES = ["never", "sometimes", "always"] as const;

const RATING = /\b(?:unlikely|uncertain|certain(?:ly)?|impossible|possible|possibly|probable|improbable|probably)\b|(?<!\b(?:more|less|most|least|equally) )\blikely\b/i;

export function likelihoodWord(text: string): string | null {
  return RATING.exec(text)?.[0].toLowerCase() ?? null;
}

export function likelihoodChoicesProblem(choices: readonly string[]): string | null {
  const rating = choices.some((c) => /\blikely\b|\bcertain\b|\bimpossible\b|\bpossible\b/i.test(c) || LIKELIHOOD_CHOICES.includes(c.trim().toLowerCase() as never));
  if (!rating) return null;
  const off = choices.find((c) => !LIKELIHOOD_CHOICES.includes(c.trim().toLowerCase() as never));
  return off ? `a likelihood choice must be never, sometimes or always, not "${off}"` : null;
}
