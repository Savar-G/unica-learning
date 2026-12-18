// External (Browser ICU / React): browser tzdata can differ from Node tzdata, so render server-formatted text to avoid hydration mismatches.
export function FamilyTime({ at, text }: { at: number; text: string }) {
  return <time dateTime={new Date(at).toISOString()}>{text}</time>;
}
