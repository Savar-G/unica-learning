// The one wording table of the v2 parent report and its email (UNI-365, spec "Pre-written text"). Every sentence the
// page or the email shows comes from here: a fixed string, or a template whose [slots] are filled by `fillWording`
// (./fill.ts) with typed values. Nothing else writes report text, and no AI writes it at report time.
//
// Source: round 8 v11 (the design source of "What the parent sees") and the spec's "Email" section. `source` says
// where each line comes from: "v11" (as on the v11 page), "spec" (the spec's words, not drawn on v11), or "new" (a
// line neither has, added so a state is complete). Cedric approves the table on the review page.
//
// Slot names and what they hold are in SLOT_TYPES (./slots.ts). Grade and level slots hold the whole label ("Grade 6",
// "Secondary 3", "Calc 1"), so a Calc level never reads as "Grade Calc 1".
//
// States (spec "State matrix", "Which sections each state shows", "Email"). A report state has four independent parts:
// the status (placed, early sign, Clear), how the working level compares with the school grade (at, behind, ahead; a
// Clear result has none), the rushed modifier (not rushed, rushed, rushed and seen anyway; never with Clear) and the
// start modifier (a new start, a start already written, or a child who already has a plan). Each line says in which
// states it may show (`states`, a union of rules; a rule leaves out a part to mean any value) and where (`on`).

/** The result's status. */
export const STATUSES = ["placed", "early", "clear"] as const;
export type ReportStatus = (typeof STATUSES)[number];

/** How the working level compares with the school grade. A Clear result has no comparison. */
export const GRADE_FITS = ["at", "behind", "ahead"] as const;
export type GradeFit = (typeof GRADE_FITS)[number];

/** The rushed modifier: not rushed, the rushed card, or rushed and the parent chose "See this result anyway". */
export const RUSH_STATES = ["none", "rushed", "seenAnyway"] as const;
export type RushState = (typeof RUSH_STATES)[number];

/** The start modifier: a new start, a start already written (no book or plan), or a child who already has a plan. */
export const START_STATES = ["new", "written", "hasPlan"] as const;
export type StartState = (typeof START_STATES)[number];

export interface ReportState {
  readonly status: ReportStatus;
  readonly fit: GradeFit | null;
  readonly rush: RushState;
  readonly start: StartState;
  readonly clearWaitlist?: boolean;
}

/** Every state a report can be in. Clear has no grade comparison and is never rushed. */
export const REPORT_STATES: readonly ReportState[] = [
  ...(["placed", "early"] as const).flatMap((status) =>
    GRADE_FITS.flatMap((fit) => RUSH_STATES.flatMap((rush) => START_STATES.map((start) => ({ status, fit, rush, start }))))),
  ...START_STATES.map((start) => ({ status: "clear" as const, fit: null, rush: "none" as const, start })),
  { status: "clear", fit: null, rush: "none", start: "new", clearWaitlist: true },
];

/** The states an email is sent in: once, when the attempt finishes, so never after "See this result anyway". */
export const EMAIL_STATES: readonly ReportState[] = REPORT_STATES.filter((state) => state.rush !== "seenAnyway");

/** Which states a line shows in: each part left out means any value. */
export interface StateRule {
  readonly status?: readonly ReportStatus[];
  readonly fit?: readonly GradeFit[];
  readonly rush?: readonly RushState[];
  readonly start?: readonly StartState[];
  readonly clearWaitlist?: boolean;
}

/** Words for each part of a state, for the review page. */
export const STATE_PART_LABELS = {
  status: { placed: "Placed", early: "Early sign", clear: "Clear" },
  fit: { at: "at grade", behind: "behind", ahead: "ahead" },
  rush: { none: "not rushed", rushed: "rushed (the quick-note card)", seenAnyway: "rushed, seen anyway" },
  start: { new: "new start", written: "start already written", hasPlan: "already has a plan" },
} as const;

/** "Early sign, behind, rushed, seen anyway, already has a plan". */
export function stateLabel(state: ReportState): string {
  const parts: string[] = [STATE_PART_LABELS.status[state.status]];
  if (state.fit) parts.push(STATE_PART_LABELS.fit[state.fit]);
  if (state.rush !== "none") parts.push(STATE_PART_LABELS.rush[state.rush]);
  if (state.start !== "new") parts.push(STATE_PART_LABELS.start[state.start]);
  if (state.clearWaitlist) parts.push("Level 8 workbook waitlist");
  return parts.join(", ");
}

export const SECTIONS = ["header", "where", "found", "reach", "next", "included", "full", "rushed", "footer", "email"] as const;
export type WordingSection = (typeof SECTIONS)[number];

export const SECTION_LABELS: Readonly<Record<WordingSection, string>> = {
  header: "Header and top bar",
  where: "1. Where [child] is",
  found: "2. What the test found",
  reach: "3. Where [child] can get to",
  next: "4. Next step",
  included: "5. What's included every month",
  full: "6. [child]'s full results",
  rushed: "Rushed card",
  footer: "Footer and print",
  email: "Email",
};

export interface WordingEntry {
  readonly text: string;
  readonly section: WordingSection;
  /** Where it shows: on the page, in the email, or both. */
  readonly on: "page" | "email" | "both";
  /** The states it may show in: any one of these rules. */
  readonly states: readonly StateRule[];
  readonly source: "v11" | "spec" | "new";
  /** When the line shows within those states, for the review page and the page ticket. */
  readonly when?: string;
}

const NOT_CARD = ["none", "seenAnyway"] as const;
const MEASURED = ["placed", "early"] as const;

/** Every state, the rushed card too. */
const EVERY: StateRule = {};
/** The report itself, Clear included: every state but the rushed card. */
const REPORT: StateRule = { rush: NOT_CARD };
/** A measured level (placed or early sign), already has a plan included. */
const PLACED: StateRule = { status: MEASURED, rush: NOT_CARD };
/** A measured level with a Workbook 1 being started: no book or plan yet. */
const STARTING: StateRule = { ...PLACED, start: ["new", "written"] };
const at = (fit: GradeFit[], rule: StateRule = PLACED): StateRule => ({ ...rule, fit });
/** Section 3 (the road): a measured level, hidden when the child already has a plan (spec v18.1: the saved start is
 * where the level began, so a path from it would count finished topics). */
const ROAD: StateRule = STARTING;
/** The rushed card. */
const CARD: StateRule = { status: MEASURED, rush: ["rushed"] };
const CLEAR: StateRule = { status: ["clear"] };
const CLEAR_WAITLIST: StateRule = { ...CLEAR, clearWaitlist: true };
/** The states whose Start Plan joins the workbook waitlist: a Workbook 1 being started, and a verified Level 8 Clear,
 * which reads like any other report (decision 2026-12-12). */
const WAITLIST = [STARTING, CLEAR_WAITLIST];
const RUSHED_RESULT = "[child] answered a lot of questions very quickly, so this result may not show what they really know.";

const entry = <T extends string>(text: T, section: WordingSection, states: StateRule | readonly StateRule[], source: WordingEntry["source"], when?: string, on: WordingEntry["on"] = "page") =>
  ({ text, section, on, states: Array.isArray(states) ? states : [states as StateRule], source, ...(when ? { when } : {}) }) as const;

export const WORDING = {
  // Header and top bar
  "header.title": entry("[child]'s math report", "header", EVERY, "v11"),
  "header.schoolGrade": entry("School grade: [S], [region]", "header", EVERY, "v11"),
  "header.resultsFrom": entry("Results from: [testDate]", "header", EVERY, "v11", "The only date on the report."),
  "header.print": entry("Print or save as PDF", "header", REPORT, "v11"),
  "header.printShort": entry("Report", "header", REPORT, "spec"),
  "header.printFull": entry("Report with every topic and full results", "header", REPORT, "spec"),
  "header.topReport": entry("[child]'s report", "header", EVERY, "spec"),
  "header.topHelp": entry("Help", "header", EVERY, "spec"),

  // 1. Where [child] is
  "where.title": entry("Where [child] is", "where", REPORT, "v11"),
  "where.label": entry("Math placement", "where", CLEAR, "v11"),
  "where.startLabel": entry("Starts at", "where", PLACED, "new"),
  "where.level": entry("[level]", "where", PLACED, "v11", "The big label: Level 6, or Calc 1."),
  "where.startWork": entry("[W] work", "where", PLACED, "spec"),
  "where.levelTwoReason": entry("Level 2 builds the adding and subtracting that Level 3 depends on.", "where", PLACED, "new", "Only when the child starts in Level 2 and measured at Level 3 or higher. Cedric's wording (2026-11-29)."),
  "where.startCalc": entry("Ahead of [child]'s grade at school", "where", at(["ahead"]), "new", "Calc levels only."),
  "where.behind": entry("[level] matches [W]. [child] is in [S] at school.", "where", at(["behind"]), "spec", "Level N and Grade N, with [S] above it. Cedric's wording (2026-12-05). In the email, right after the headline.", "email"),
  "where.at": entry("[level] matches [W], [child]'s grade at school.", "where", at(["at"]), "spec", "Level N and Grade N, the school grade. Cedric's wording (2026-12-05). In the email, right after the headline.", "email"),
  "where.ahead": entry("[level] matches [W], a grade ahead of [child]'s grade at school.", "where", at(["ahead"]), "spec", "Level N and Grade N, one grade above the school grade. Cedric's wording (2026-12-05). In the email, right after the headline.", "email"),
  "where.aheadMore": entry("[level] matches [W], [k] grades ahead of [child]'s grade at school.", "where", at(["ahead"]), "spec", "Level N and Grade N, [k] (2 or more) grades above the school grade. Cedric's wording (2026-12-05). In the email, right after the headline.", "email"),
  "where.aheadCalc": entry("[level] is ahead of [child]'s grade at school.", "where", at(["ahead"]), "new", "Calc 1 and Calc 2 only, which have no grade to match. In the email, right after the headline.", "email"),
  "where.early": entry("Workbook 1 starts with a quick review of the foundations to make sure they're solid.", "where", { ...STARTING, status: ["early"] }, "v11", "Early sign, only when a Workbook 1 is being started.", "both"),
  "where.caution": entry("Taken quickly; this result may be lower than [child]'s real level.", "where", { ...PLACED, rush: ["seenAnyway"] }, "v11"),
  "where.retakeLink": entry("Retake the test", "where", { ...PLACED, rush: ["seenAnyway"] }, "v11", "Only while a retake is available."),
  "where.goalLabel": entry("Goal", "where", [PLACED, CLEAR_WAITLIST], "v11"),
  "where.goal": entry("[G]", "where", [PLACED, CLEAR_WAITLIST], "v11", "The big goal label: the school grade when behind, else the next grade (Calc 1 after Level 12; Grade 9 after a Level 8 Clear)."),
  "where.goalTimingMonths": entry("In about [months]", "where", STARTING, "spec"),
  "where.goalTimingPace": entry("At their own pace", "where", [PLACED, CLEAR_WAITLIST], "new"),
  "where.floorSchool": entry("[child] is in [S] at school.", "where", { ...PLACED, status: ["placed"] }, "new", "School grade for a measured placement at the first available topic.", "both"),
  "where.floorEarly": entry("The assessment suggests starting with [W] work.", "where", { ...PLACED, status: ["early"] }, "new", "Recommendation when the floor check ended early.", "both"),
  "where.clearLevel": entry("Passed [level].", "where", CLEAR, "v11", "The highest level on this attempt's pinned ladder.", "both"),
  "where.clearLine": entry("[child] passed the highest level checked in this test.", "where", CLEAR, "v11", "Shown after a confirmed pass of the tested ceiling.", "both"),
  "where.clearGap": entry("The report also shows a gap in [W] work.", "where", CLEAR, "new", "The first recorded gap below the tested ceiling.", "email"),
  "where.higherSoon": entry("Higher levels are coming soon.", "where", CLEAR, "new", "Only for a current result on the current live range.", "both"),

  // 2. What the test found
  "found.title": entry("What the test found", "found", REPORT, "v11"),
  "found.strong": entry("[child]'s strengths", "found", REPORT, "spec", "Column heading, with no topic count (Cedric, 2026-12-05)."),
  "found.work": entry("What [child] needs to work on", "found", REPORT, "spec", "Column heading, with no topic count (Cedric, 2026-12-05)."),
  "found.addition": entry("Addition facts", "found", REPORT, "v11"),
  "found.subtraction": entry("Subtraction facts", "found", REPORT, "v11"),
  "found.multiplication": entry("Multiplication facts", "found", REPORT, "v11"),
  "found.division": entry("Division facts", "found", REPORT, "v11"),
  "found.quickCheck": entry("[W] quick check", "found", REPORT, "v11", "A probe level's row."),
  "found.right": entry("[r] of [a] right", "found", REPORT, "v11", "Beside the bar: one block per question asked."),
  "found.noteSlower": entry("A little slower than adding and subtracting.", "found", REPORT, "v11", "Multiplication or division facts, only when timing supports it."),
  "found.noteMultiplying": entry("Multiplying by [by] needs more practice.", "found", REPORT, "new", "Multiplication facts with wrong answers."),
  "found.noteDividing": entry("Dividing by [by] needs more practice.", "found", REPORT, "v11", "Division facts with wrong answers."),
  "found.noteProbe": entry("One question each on [count] topics.", "found", REPORT, "v11"),
  "found.noteJustBefore": entry("The topic just before where [child] starts.", "found", STARTING, "v11"),
  "found.mistakeAddAcross": entry("Added the tops and the bottoms.", "found", REPORT, "v11", "Only when the known mistake 'add-across' matched."),
  "found.mistakeAddAcrossAgain": entry("Same mistake: added the tops and the bottoms.", "found", REPORT, "v11", "A second row with the same known mistake."),
  "found.mistakeAddAcrossDetail": entry("[wrote] is what you get by adding the tops and the bottoms separately.", "found", REPORT, "v11", "Under the question, when 'add-across' matched."),
  "found.seeMultiplication": entry("See questions for multiplication facts", "found", REPORT, "spec"),
  "found.seeQuestion": entry("See the question", "found", REPORT, "v11"),
  "found.seeQuestions": entry("See the questions", "found", REPORT, "v11"),
  "found.hideQuestion": entry("Hide the question", "found", REPORT, "v11"),
  "found.hideQuestions": entry("Hide the questions", "found", REPORT, "v11"),
  "found.question": entry("Question", "found", REPORT, "v11"),
  "found.wrote": entry("[child] wrote", "found", REPORT, "v11"),
  "found.answer": entry("Answer", "found", REPORT, "v11"),
  "found.causeOne": entry("Likely cause: [gaps].", "found", REPORT, "v11", "One gap topic. Clear shows it only when there is a gap.", "both"),
  "found.causeTwo": entry("Likely causes: [gaps].", "found", REPORT, "v11", "Two gap topics. Clear shows it only when there are gaps.", "both"),
  "found.causeWorkbookOne": entry("Workbook 1 practises this from the first pages, inside [weak].", "found", STARTING, "v11", "Hidden when the gap explains no weak topic."),
  "found.causeWorkbookTwo": entry("Workbook 1 practises these from the first pages, inside [weak].", "found", STARTING, "new", "Two gap topics."),
  "found.causeChecked": entry("The test checked the skills under [start] and found no gaps there.", "found", PLACED, "v11", "Root cause checked, no gaps.", "both"),
  "found.causeNotCheckedRest": entry("It didn't get far enough to check the rest.", "found", PLACED, "spec", "Root cause not checked, after the gap sentence."),
  "found.causeNotChecked": entry("The test didn't get far enough to check the skills underneath.", "found", PLACED, "spec", "Root cause not checked, no gaps.", "both"),
  "found.emptyWork": entry("Nothing the test checked needs work.", "found", REPORT, "v11"),

  // 3. Where [child] can get to
  "reach.title": entry("Where [child] can get to", "reach", ROAD, "v11"),
  "reach.head": entry("[child]'s road to [G]: [topics].", "reach", ROAD, "spec", "Cedric's wording (2026-12-05). [G] as the goal; [topics]: the topics the steps cover (the ones counted for M). Hidden when planning failed."),
  "reach.goalMonths": entry("In about [months], [child] can master [W] and move on to [G].", "reach", ROAD, "spec"),
  "reach.goalPace": entry("At their own pace, [child] can master [W] and move on to [G].", "reach", ROAD, "spec"),
  "reach.goalCatchUpMonths": entry("In about [months], [child] can master [W] and catch up to [G], [child]'s school grade.", "reach", at(["behind"], ROAD), "new"),
  "reach.goalCatchUpPace": entry("At their own pace, [child] can master [W] and catch up to [G], [child]'s school grade.", "reach", at(["behind"], ROAD), "new"),
  "reach.steps": entry("In [steps].", "reach", ROAD, "spec", "Hidden when planning failed."),
  "reach.startsHere": entry("[child] starts here", "reach", ROAD, "v11"),
  "reach.goal": entry("Goal", "reach", ROAD, "v11"),
  "reach.schoolGrade": entry("[child]'s school grade", "reach", ROAD, "v11"),
  "reach.aheadOfSchool": entry("Ahead of school grade", "reach", ROAD, "v11"),
  "reach.then": entry("Keep getting ahead, at [child]'s own pace.", "reach", at(["at", "ahead"], ROAD), "v11"),
  "reach.thenBehind": entry("Then keep going through [afterS], at [child]'s own pace.", "reach", at(["behind"], ROAD), "v11"),
  "reach.stepMeta": entry("[W] · [topics]", "reach", ROAD, "v11"),
  "reach.workbookStart": entry("Workbook 1 starts with [start], topic [i] of [N] in [W].", "reach", { ...ROAD, start: ["new"] }, "v11", "The start line in the email too.", "both"),
  "reach.workbookFallback": entry("Workbook 1 starts with [start].", "reach", { ...ROAD, start: ["new"] }, "spec", "When the topic is known but its position is unavailable."),
  "reach.workbookStill": entry("Workbook 1 still starts with [start].", "reach", { ...ROAD, start: ["written"] }, "spec", "A start was already written. The start line in the email too.", "both"),
  "reach.workbookBelow": entry("That's [L] work, to make sure the basics are solid.", "reach", { ...ROAD, start: ["new"] }, "spec", "Only when the start is this attempt's and below the working level."),
  "reach.seeEvery": entry("See every topic", "reach", ROAD, "v11"),
  "reach.moreBeforeGoal": entry("More before the goal", "reach", ROAD, "new"),
  "reach.moreAfterGoal": entry("After the goal", "reach", ROAD, "new"),
  "reach.hideEvery": entry("Hide the topics", "reach", ROAD, "v11"),
  "reach.restOf": entry("Rest of [W]", "reach", ROAD, "v11"),
  "reach.restSteps": entry("Steps 1 to [n], up to the goal", "reach", ROAD, "v11"),
  "reach.afterGoal": entry("After the goal: [next]", "reach", ROAD, "v11"),
  "reach.topicCount": entry("[topics]", "reach", ROAD, "v11"),
  "reach.nextLevel": entry("Then on to the next level", "reach", ROAD, "spec", "A level with no live snapshot ends the list."),
  "reach.curriculum": entry("See the full curriculum →", "reach", ROAD, "v11"),

  // 4. Next step
  "next.band": entry("Next step", "next", REPORT, "v11"),
  "next.head": entry("Ready to start [child]'s learning program?", "next", WAITLIST, "v11"),
  "next.start": entry("Start [child]'s Plan", "next", WAITLIST, "spec", "Also the small button in the top bar when the plan is available."),
  "next.waitlistJoined": entry("You’re on the waitlist.", "next", WAITLIST, "spec"),
  "next.waitlistAvailability": entry("We'll email you when [child]'s workbooks are ready to order. You won't pay anything until then.", "next", WAITLIST, "new"),
  "next.levelTwoNotReady": entry("Level 2 workbooks aren't ready yet. You can join the waitlist now, and you won't pay anything until they're ready to order.", "next", STARTING, "new", "Draft for Cedric (UNI-383). Only when the child starts in Level 2 and its workbooks can't be ordered yet."),
  "next.callAsk": entry("Want to go over the results or ask about the program?", "next", WAITLIST, "v11", "Page only: the email has its own call line."),
  "next.callLink": entry("Book a free call with our founders.", "next", WAITLIST, "v11", "Page only: the email has its own call line."),
  "next.paperScan": entry("Scan or visit [planLink]", "next", STARTING, "v11", "On paper, under the QR code."),
  "next.clearHead": entry("Book a call with our founders and we'll talk about what's next for [child].", "next", { ...CLEAR, clearWaitlist: false }, "v11", "Page only: the Clear email's call is its main button."),
  "next.clearButton": entry("Book a call", "next", CLEAR, "v11", "The main button of the Clear email too. A Level 8 Clear page uses the usual call line instead.", "both"),
  "next.dashboard": entry("Continue in [child]'s dashboard", "next", { rush: NOT_CARD, start: ["hasPlan"] }, "spec", "Clear shows it as a link only when a v2 book exists."),

  // 5. What's included every month
  "included.title": entry("What's included every month", "included", WAITLIST, "v11"),
  "included.workbooks": entry("Printed workbooks", "included", WAITLIST, "v11"),
  "included.workbooksText": entry("A new one every 2 weeks, mailed home.", "included", WAITLIST, "v11"),
  "included.workbooksLink": entry("See what [child]'s workbook will look like →", "included", WAITLIST, "v11", "Only when the Workbook 1 pages are ready."),
  "included.viewerPage": entry("Example page [i] of [n]", "included", WAITLIST, "v11"),
  "included.viewerBack": entry("← Back", "included", WAITLIST, "v11"),
  "included.viewerNext": entry("Next →", "included", WAITLIST, "v11"),
  "included.viewerClose": entry("Close", "included", WAITLIST, "v11"),
  "included.marking": entry("Marking from a photo", "included", WAITLIST, "v11"),
  "included.markingText": entry("Snap a photo and every answer gets marked, with a worked solution for any mistake.", "included", WAITLIST, "v11"),
  "included.maya": entry("Maya, the AI Teaching Assistant", "included", WAITLIST, "v11"),
  "included.mayaText": entry("Talks [child] through the steps by voice, shown on screen.", "included", WAITLIST, "v11"),
  "included.dashboard": entry("Your parent dashboard", "included", WAITLIST, "v11"),
  "included.dashboardText": entry("See [child]'s progress over time, page by page.", "included", WAITLIST, "v11"),

  // 6. [child]'s full results
  "full.title": entry("[child]'s full results", "full", REPORT, "v11"),
  "full.lead": entry("Every question [child] answered, by level and topic.", "full", REPORT, "v11"),
  "full.open": entry("View [child]'s full results", "full", REPORT, "v11"),
  "full.close": entry("Hide full results", "full", REPORT, "v11"),
  "full.adapts": entry("Each check adapts to [child] and stops once [child]'s answers are consistent.", "full", REPORT, "v11", "v11 had 'his answers'; the report does not know a child's pronouns."),
  "full.facts": entry("Math facts", "full", REPORT, "v11"),
  "full.level": entry("[level] · [W] work", "full", REPORT, "v11", "Levels 1 to 12."),
  "full.levelCalc": entry("[level] work", "full", REPORT, "new", "Calc 1 and Calc 2, which have no grade."),
  "full.later": entry("Later in [W]", "full", PLACED, "v11"),
  "full.laterNote": entry("The test asked these while it looked for [child]'s starting point. They come later in the plan, so [child] isn't expected to know them yet.", "full", PLACED, "v11"),
  "full.quickCheck": entry("Quick check: one question on each of [count] key topics", "full", REPORT, "v11"),
  "full.question": entry("Question", "full", REPORT, "v11"),
  "full.resultStatus": entry("Result", "full", REPORT, "new"),
  "full.yourAnswer": entry("[child]'s answer", "full", REPORT, "v11"),
  "full.answer": entry("Answer", "full", REPORT, "v11"),
  "full.right": entry("Right", "full", REPORT, "v11"),
  "full.incorrect": entry("Incorrect", "full", REPORT, "v11"),
  "full.quick": entry("Quick", "full", REPORT, "spec", "Only when timing supports it."),
  "full.strong": entry("Strong", "full", REPORT, "v11", "Never 'mastered' for a topic the test only asked in its rows."),

  // Rushed card
  "rushed.title": entry("One quick note", "rushed", CARD, "v11"),
  "rushed.body": entry(`${RUSHED_RESULT} A retake usually gives a clearer picture.`, "rushed", CARD, "v11", "On the rushed card. In the email, only while a retake is available.", "both"),
  "rushed.bodyNoRetake": entry(RUSHED_RESULT, "rushed", CARD, "new", "In the rushed email after the one retake has been used.", "email"),
  "rushed.retake": entry("Retake the test", "rushed", CARD, "v11", "Only while a retake is available.", "both"),
  "rushed.seeAnyway": entry("See this result anyway", "rushed", CARD, "v11"),

  // Footer and print
  "footer.line": entry("© [year] Unica Learning · unicalearning.com", "footer", EVERY, "v11", "The year of the copyright notice, not a date about the child."),
  "footer.printPage1": entry("Page 1 of 2 · the next step and what's included are on page 2", "footer", STARTING, "v11", "Print only."),
  "footer.printOnline": entry("Full results are online", "footer", REPORT, "v11", "Print only."),
  "footer.printAppendix": entry("Every topic on [child]'s path", "footer", PLACED, "v11", "Print appendix title."),

  // Email (spec "Email"; it reuses the page's sentences above where they match)
  "email.subject": entry("[child]'s math results are ready", "email", { rush: ["none"] }, "spec", undefined, "email"),
  "email.subjectRushed": entry("[child]'s math results: one quick note", "email", { rush: ["rushed"] }, "spec", undefined, "email"),
  "email.greeting": entry("Hi [parent],", "email", EVERY, "new", undefined, "email"),
  "email.greetingNoName": entry("Hi,", "email", EVERY, "new", "The parent's first name is missing.", "email"),
  "email.headline": entry("[level] is the right place for [child] to start.", "email", { status: MEASURED, rush: ["none"] }, "spec", "The first line of the email; the page's 'That's [W] work…' line comes right after it.", "email"),
  "email.strength": entry("Strong at [strength]: every question right.", "email", { status: MEASURED, rush: ["none"] }, "spec", "One strength, if any.", "email"),
  "email.button": entry("See [child]'s report", "email", [{ status: MEASURED, rush: ["none"], start: ["new", "written"] }, { ...CLEAR, rush: ["none"] }], "spec", "The main button; in the Clear email, a secondary link under 'Book a call'.", "email"),
  "email.buttonPlain": entry("See the report", "email", [CARD, { status: MEASURED, rush: ["none"], start: ["hasPlan"] }], "spec", "Already has a plan: the main button. Rushed: a link under the retake button while a retake is available, otherwise the only button.", "email"),
  "email.dashboard": entry("Continue in [child]'s dashboard", "email", { ...CLEAR, rush: ["none"], start: ["hasPlan"] }, "spec", "Clear, only when a v2 book exists (not v1 books, a v1 card or a plan alone): a link under 'See [child]'s report'.", "email"),
  "email.callLine": entry("Want to go over the results? Book a free call with our founders: [callLink]", "email", { status: MEASURED, rush: ["none"], start: ["new", "written"] }, "spec", "The email's one call line. Not when the child already has a plan.", "email"),
  "email.reason": entry("You asked for [child]'s free math placement report on Unica Learning.", "email", EVERY, "new", undefined, "email"),
} as const satisfies Record<string, WordingEntry>;

export type WordingKey = keyof typeof WORDING;

export const WORDING_KEYS = Object.keys(WORDING) as WordingKey[];

const matches = (rule: StateRule, state: ReportState) =>
  (!rule.status || rule.status.includes(state.status)) &&
  (!rule.fit || (state.fit !== null && rule.fit.includes(state.fit))) &&
  (!rule.rush || rule.rush.includes(state.rush)) &&
  (!rule.start || rule.start.includes(state.start)) &&
  (rule.clearWaitlist === undefined || rule.clearWaitlist === Boolean(state.clearWaitlist));

/** Whether `key` may show in `state` on the page or in the email. */
export function wordingShows(key: WordingKey, state: ReportState, medium: "page" | "email"): boolean {
  const e: WordingEntry = WORDING[key];
  if (e.on !== "both" && e.on !== medium) return false;
  if (medium === "email" && state.rush === "seenAnyway") return false;
  return e.states.some((rule) => matches(rule, state));
}

/**
 * The email, top to bottom (spec "Email", "Order in every email"): the subject, the greeting, the headline, the grade
 * comparison right after it (or the top result explanation, or the rushed line), the other lines, the main button, its links, the
 * one call line and the reason. A key is listed once; lines of one place are alternatives, at most one of them shows.
 * Every key that may show in an email is here, and nothing else (a test checks both).
 */
export const EMAIL_ORDER = [
  "email.subject", "email.subjectRushed",
  "email.greeting", "email.greetingNoName",
  "email.headline", "where.clearLevel",
  "where.behind", "where.at", "where.ahead", "where.aheadMore", "where.aheadCalc",
  "where.floorSchool", "where.floorEarly",
  "where.clearLine", "where.clearGap", "where.higherSoon",
  "rushed.body", "rushed.bodyNoRetake",
  "email.strength",
  "found.causeOne", "found.causeTwo", "found.causeChecked", "found.causeNotChecked",
  "reach.workbookStart", "reach.workbookStill",
  "where.early",
  "rushed.retake", "next.clearButton", "email.button", "email.buttonPlain",
  "email.dashboard",
  "email.callLine",
  "email.reason",
] as const satisfies readonly WordingKey[];

/**
 * The keys that may show in `state` on the page or in the email. The page's keys come in table order; the email's in
 * the email's order (EMAIL_ORDER). Pass retake availability to select the rushed email's body and actions.
 */
export function wordingFor(state: ReportState, medium: "page" | "email", facts?: Pick<EmailFacts, "retakeAvailable">): WordingKey[] {
  const keys: readonly WordingKey[] = medium === "email" ? EMAIL_ORDER : WORDING_KEYS;
  const shown = keys.filter((key) => wordingShows(key, state, medium));
  if (medium !== "email" || state.rush !== "rushed" || !facts) return shown;
  return facts.retakeAvailable
    ? shown.filter((key) => key !== "rushed.bodyNoRetake")
    : shown.filter((key) => key !== "rushed.body" && key !== "rushed.retake");
}

/** The email's main button and the links under it. */
export interface EmailActions {
  readonly button: WordingKey;
  readonly links: readonly WordingKey[];
}

/** What the email's actions depend on beyond the state. */
export interface EmailFacts {
  /** The test's one finished retake is still unused (spec "Rushed and retake"). */
  readonly retakeAvailable: boolean;
  /** The child has a v2 book. A pending v1 card, v1 books or a plan alone is not one. */
  readonly v2Book: boolean;
}

/**
 * The email's main button and links (spec "Email"), or null for a state that sends no email. Rushed: "Retake the test",
 * then "See the report"; with no retake left, "See the report" alone. Clear: "Book a call", then "See [child]'s report",
 * and the dashboard only when a v2 book exists. Already has a plan: "See the report", with no Workbook 1 line and no
 * call line. Otherwise "See [child]'s report".
 */
export function emailActions(state: ReportState, facts: EmailFacts): EmailActions | null {
  if (state.rush === "seenAnyway") return null;
  if (state.rush === "rushed") return facts.retakeAvailable ? { button: "rushed.retake", links: ["email.buttonPlain"] } : { button: "email.buttonPlain", links: [] };
  if (state.status === "clear") return { button: "next.clearButton", links: state.start === "hasPlan" && facts.v2Book ? ["email.button", "email.dashboard"] : ["email.button"] };
  if (state.start === "hasPlan") return { button: "email.buttonPlain", links: [] };
  return { button: "email.button", links: [] };
}
