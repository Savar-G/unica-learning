import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import * as report from "@/components/report";
import * as samples from "@/lib/sample-children";
import Start from "./page";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ parentId: async () => null, sessionClient: async () => ({}) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
  usePathname: () => "/start",
  useRouter: () => ({}),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("builds the sample only for signup and isolates each visitor's preview", async () => {
  const open = async () => renderToStaticMarkup(await Start({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
  const expected = samples.sampleReportView();
  const build = vi.spyOn(samples, "sampleReportView");
  const preview = vi.spyOn(report, "ReportLevelPreview");
  vi.stubEnv("SIGNUP_PAUSE_FROM", undefined);
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  await expect(open()).rejects.toThrow("REDIRECT /start/test");
  expect(build).not.toHaveBeenCalled();

  vi.stubEnv("ASSESSMENT_V2_ENABLED", "off");
  build.mockImplementationOnce(() => { throw new Error("sample unavailable"); });
  await expect(open()).rejects.toThrow("sample unavailable");
  build.mockClear();

  const first = await open();
  const view = preview.mock.calls[0][0].view;
  expect(view).toEqual(expected);
  view.model.level.working = null;
  expect(await open()).toBe(first);
  expect(preview.mock.calls[1][0].view).toEqual(expected);
  expect(build).toHaveBeenCalledOnce();
});
