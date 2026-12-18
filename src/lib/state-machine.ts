export type Table<S extends string, E extends string> = { readonly [K in S]: Partial<Record<E, S>> };

export const next = <S extends string, E extends string>(table: Table<S, E>, from: S, event: E): S | null =>
  (Object.prototype.hasOwnProperty.call(table, from) ? table[from][event] : undefined) ?? null;

export const moves = <S extends string, E extends string>(table: Table<S, E>): [S, E, S][] =>
  (Object.keys(table) as S[]).flatMap((from) => (Object.entries(table[from]) as [E, S][]).map(([event, to]): [S, E, S] => [from, event, to]));
