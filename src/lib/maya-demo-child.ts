import { createSession, storedTest, type StoredTest } from "@/lib/assessment";
import { SUPPORTED_ASSESSMENT_TEMPLATES } from "@/lib/question-package-assessment";

export const DEMO_NAME = "Iris";
const SEED_TRIES = 300;
const DAY = 86_400_000;

export interface DemoChild {
  id: string;
  firstName: string;
  grade: number;
  province: string;
}

export interface DemoChildStore {
  isTestFamily(parentId: string): Promise<boolean>;
  markedChild(parentId: string): Promise<DemoChild | null>;
  childrenNamed(parentId: string, name: string): Promise<DemoChild[]>;
  createMarkedChild(parentId: string, name: string): Promise<DemoChild>;
  rename(parentId: string, childId: string, name: string): Promise<void>;
  tests(childId: string): Promise<string[]>;
  createTest(parentId: string, childId: string, test: { seed: number; test: StoredTest; startedAt: string; resumeUntil: string }): Promise<string>;
}

export interface DemoChildResult {
  child: DemoChild;
  testId: string;
  created: boolean;
  renamedFrom: string | null;
  testCreated: boolean;
}

export async function ensureDemoChild(store: DemoChildStore, parentId: string, options: { now: number; seed: () => number }): Promise<DemoChildResult> {
  if (!(await store.isTestFamily(parentId))) throw new Error("the family is not a test family (public.test_accounts)");

  let child = await store.markedChild(parentId);
  let created = false;
  let renamedFrom: string | null = null;
  if (child) {
    if (child.grade !== 2 || child.province !== "BC") throw new Error(`the marked demo child ${child.id} is not a Grade 2 BC child`);
    if (child.firstName !== DEMO_NAME) {
      if ((await store.childrenNamed(parentId, DEMO_NAME)).length > 0) throw new Error(`the family already has a child named ${DEMO_NAME}: the demo child keeps its name ${child.firstName}`);
      renamedFrom = child.firstName;
      await store.rename(parentId, child.id, DEMO_NAME);
      child = { ...child, firstName: DEMO_NAME };
    }
  } else {
    if ((await store.childrenNamed(parentId, DEMO_NAME)).length > 0) {
      throw new Error(`the family has a child named ${DEMO_NAME} that this script did not make: pick another family`);
    }
    child = await store.createMarkedChild(parentId, DEMO_NAME);
    created = true;
  }

  const tests = await store.tests(child.id);
  if (tests.length > 0) return { child, testId: tests[0], created, renamedFrom, testCreated: false };

  const supported = new Set(SUPPORTED_ASSESSMENT_TEMPLATES);
  let best = { seed: 0, count: 0 };
  for (let i = 0; i < SEED_TRIES; i++) {
    const seed = options.seed();
    const count = createSession({ grade: 2, province: "BC" }, seed).stage1.filter((q) => supported.has(q.templateId)).length;
    if (count > best.count) best = { seed, count };
  }
  if (best.count === 0) throw new Error(`no Grade 2 test with a supported question in ${SEED_TRIES} seeds`);
  const testId = await store.createTest(parentId, child.id, {
    seed: best.seed,
    test: storedTest(createSession({ grade: 2, province: "BC" }, best.seed)),
    startedAt: new Date(options.now - 40 * DAY).toISOString(),
    resumeUntil: new Date(options.now - 39 * DAY).toISOString(),
  });
  return { child, testId, created, renamedFrom, testCreated: true };
}
