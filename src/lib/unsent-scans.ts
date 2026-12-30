export interface UnsentScans { childId: string; name: string; ready: number; checking: number; look: number }

const pages = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? `page ${one}` : `pages ${many}`}.`] : []);

export const unsentText = ({ ready, checking, look }: UnsentScans): string => [
  ...pages(ready, "is ready to send", "are ready to send"),
  ...pages(checking, "still needs checking", "still need checking"),
  ...pages(look, "needs another look", "need another look"),
].join(" ");
