// External (POSIX): opening a symlink or FIFO can read unexpected bytes or block indefinitely, so open with O_NOFOLLOW | O_NONBLOCK and check stat().isFile().
import { constants, open } from "node:fs/promises";

export async function readRegularFile(path: string): Promise<Uint8Array | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!file) return null;
  try {
    return (await file.stat()).isFile() ? await file.readFile() : null;
  } finally {
    await file.close();
  }
}
