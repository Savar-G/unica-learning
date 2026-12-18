export const SKILL_NAME_FIT = 45;

export function plainSkillName(text: string): string {
  return text
    .replace(/\s*\([^()]*\)/g, "")
    .replace(/^\s*financial literacy\s+[-–—]\s+/i, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,;.])/g, "$1")
    .trim();
}

export const capitalName = (name: string): string => `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`;

export const fitsInSentence = (name: string): boolean => name.length > 0 && name.length <= SKILL_NAME_FIT;
