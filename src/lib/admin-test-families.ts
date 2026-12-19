export const ADMIN_TESTS_COOKIE = "unica_admin_tests";
export const TESTS_SHOWING_NOTE = "Test families are showing. They are tagged test and are left out of every number.";

export function testsShown(cookie: string | null | undefined): boolean {
  return cookie === "1";
}

export function testsCookie(on: boolean, secure: boolean): string {
  return `${ADMIN_TESTS_COOKIE}=${on ? "1" : ""}; Path=/admin; SameSite=Lax; Max-Age=${on ? 31_536_000 : 0}${secure ? "; Secure" : ""}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TestFamilies {
  show: boolean;
  isTest: (parentId: string | null | undefined) => boolean;
  keep: (parentId: string | null | undefined) => boolean;
  hidden: string[];
  ids: string[];
}

export function testFamilies(ids: Iterable<string>, show: boolean): TestFamilies {
  const set = new Set([...ids].filter((id) => UUID.test(id)));
  const isTest = (id: string | null | undefined) => !!id && set.has(id);
  const all = [...set].sort();
  return { show, isTest, keep: (id) => show || !isTest(id), hidden: show ? [] : all, ids: all };
}

export function keepRows<T>(rows: readonly T[], view: TestFamilies, parentOf: (row: T) => string | null | undefined): T[] {
  return rows.filter((r) => view.keep(parentOf(r)));
}

export function notIn(ids: readonly string[]): string | null {
  const ok = ids.filter((id) => UUID.test(id));
  return ok.length ? `(${ok.join(",")})` : null;
}
