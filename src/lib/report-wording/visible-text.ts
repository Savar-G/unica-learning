export function stripInvisible(text: string): string {
  return text.replace(/[\p{White_Space}\p{Cf}\p{Mn}\p{Me}\u115F\u1160\u3164\uFFA0\u2800]/gu, "");
}
