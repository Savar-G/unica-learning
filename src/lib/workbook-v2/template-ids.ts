/** A template whose answer areas print with no box ends in this, so that the page rules know it from the page model alone. */
export const OPEN_TEMPLATE_SUFFIX = "-open";
export const isOpenTemplate = (id: string): boolean => id.endsWith(OPEN_TEMPLATE_SUFFIX);
/** A template with the panel of a worked example starts with this, so that the page rules know it from the page model alone. */
export const EXAMPLE_TEMPLATE_PREFIX = "example-";
export const isExampleTemplate = (id: string): boolean => id.startsWith(EXAMPLE_TEMPLATE_PREFIX);
/**
 * The way of laying out questions that a template belongs to: its id with no example prefix, no open suffix and no grid
 * size. So "facts-2x10", "facts-2x10-open", "example-facts-2x7" and "example-facts-2x7-open" are all "facts".
 */
export function templateFamily(id: string): string {
  const boxed = isOpenTemplate(id) ? id.slice(0, -OPEN_TEMPLATE_SUFFIX.length) : id;
  return (isExampleTemplate(boxed) ? boxed.slice(EXAMPLE_TEMPLATE_PREFIX.length) : boxed).replace(/-\d+x\d+/, "");
}

/**
 * The practice facts of the approved sheets (Practice-final): a template of 16 places and its example sheet, which set the
 * number of a question `label` points into its slot, and print each fact in one line (layout/text-run.ts).
 */
export const PRACTICE_FACTS = { templates: ["facts-2x8", "example-facts-2x6"], label: 6 } as const;
export const isPracticeFacts = (id: string): boolean => (PRACTICE_FACTS.templates as readonly string[]).includes(isOpenTemplate(id) ? id.slice(0, -OPEN_TEMPLATE_SUFFIX.length) : id);
export const labelInset = (id: string): number => (isPracticeFacts(id) ? PRACTICE_FACTS.label : 0);
