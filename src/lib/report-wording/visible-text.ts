/**
 * Strip whitespace, format characters, nonspacing and enclosing marks, and blank Hangul and Braille fillers.
 * Use this for validation only so names keep their accents and joiners when printed.
 */
export function stripInvisible(text: string): string {
  return text.replace(/[\p{White_Space}\p{Cf}\p{Mn}\p{Me}\u115F\u1160\u3164\uFFA0\u2800]/gu, "");
}
