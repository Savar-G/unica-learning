type Page<T> = PromiseLike<{ data: T[] | null; count: number | null; error: { message: string } | null }>;

/** Read an immutable, uniquely ordered row set. A shorter server page is allowed. A missing page is an error. */
export async function readCountedPages<T>(read: (from: number, to: number) => Page<T>, size = 1000): Promise<T[]> {
  const rows: T[] = [];
  let total: number | null = null;
  do {
    const { data, count, error } = await read(rows.length, rows.length + size - 1);
    if (error) throw new Error(error.message);
    if (count === null || !Number.isSafeInteger(count) || total !== null && count !== total || !data
      || data.length > Math.min(size, count - rows.length) || !data.length && rows.length !== count) throw new Error("incomplete row read");
    total = count;
    rows.push(...data);
  } while (rows.length < total);
  return rows;
}
