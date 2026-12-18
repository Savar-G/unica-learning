export const NOT_ADMITTED = { status: "refused", error: "The send did not start: the email may no longer go" } as const;

export async function admitted(options?: { admit?(): Promise<boolean> }): Promise<boolean> {
  if (!options?.admit) return true;
  try {
    return (await options.admit()) === true;
  } catch {
    return false;
  }
}
