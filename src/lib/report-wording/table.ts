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

/** The report states and modifiers a sentence belongs to (spec "State matrix", "Which sections each state shows"). */
export const REPORT_STATES = ["at", "behind", "ahead", "early", "clear", "rushed", "rushedSeen", "hasPlan", "startWritten"] as const;
export type ReportState = (typeof REPORT_STATES)[number];

/** Words for each state, for the review page. */
export const STATE_LABELS: Readonly<Record<ReportState, string>> = {
  at: "At grade",
  behind: "Behind",
  ahead: "Ahead",
  early: "Early sign",
  clear: "Clear",
  rushed: "Rushed",
  rushedSeen: "Rushed, seen anyway",
  hasPlan: "Already has a plan",
  startWritten: "Start written",
};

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
  /** The states that use it. */
  readonly states: readonly ReportState[];
  readonly source: "v11" | "spec" | "new";
  /** When the line shows, for the review page and the page ticket. */
  readonly when?: string;
}

const PLACED: readonly ReportState[] = ["at", "behind", "ahead", "early", "rushedSeen", "startWritten"];
const SHOWN: readonly ReportState[] = [...PLACED, "clear", "hasPlan"];
const EVERY: readonly ReportState[] = REPORT_STATES;

const entry = <T extends string>(text: T, section: WordingSection, states: readonly ReportState[], source: WordingEntry["source"], when?: string, on: WordingEntry["on"] = "page") =>
  ({ text, section, on, states, source, ...(when ? { when } : {}) }) as const;

export const WORDING = {
  // Header and top bar
  "header.title": entry("[child]'s math report", "header", EVERY, "v11"),
  "header.schoolGrade": entry("School grade: [S], [region]", "header", EVERY, "v11"),
  "header.resultsFrom": entry("Results from: [testDate]", "header", EVERY, "v11", "The only date on the report."),
  "header.print": entry("Print or save as PDF", "header", SHOWN, "v11"),
  "header.printShort": entry("Report (2 pages)", "header", SHOWN, "v11"),
  "header.printFull": entry("Report with every topic and full results (about 4 pages)", "header", SHOWN, "v11"),
  "header.topReport": entry("[child]'s report", "header", EVERY, "spec"),
  "header.topHelp": entry("Help", "header", EVERY, "spec"),

  // 1. Where [child] is
  "where.title": entry("Where [child] is", "where", SHOWN, "v11"),
  "where.label": entry("Math placement", "where", SHOWN, "v11"),
  "where.level": entry("[level]", "where", PLACED, "v11", "The big label: Level 6, or Calc 1."),
  "where.line": entry("The right place for [child] to start.", "where", PLACED, "v11"),
  "where.behind": entry("That's [W] work. [child] is in [S].", "where", ["behind"], "v11"),
  "where.at": entry("That's [W] work, which matches [child]'s school grade.", "where", ["at", "early", "rushedSeen", "startWritten", "hasPlan"], "v11"),
  "where.ahead": entry("That's [W] work, which is ahead of [child]'s school grade.", "where", ["ahead"], "v11"),
  "where.early": entry("Workbook 1 starts with a quick review of the foundations to make sure they're solid.", "where", ["early"], "v11", "Early sign, only when a Workbook 1 is being started.", "both"),
  "where.caution": entry("Taken quickly; this result may be lower than [child]'s real level.", "where", ["rushedSeen"], "v11"),
  "where.retakeLink": entry("Retake the test", "where", ["rushedSeen"], "v11", "Only while a retake is available."),
  "where.goalLabel": entry("Goal", "where", PLACED, "v11"),
  "where.goal": entry("[G]", "where", PLACED, "v11", "The big goal label: the school grade when behind, else the next grade (Calc 1 after Level 12)."),
  "where.goalBehind": entry("Master [W], then catch up in [S], [child]'s school grade.", "where", ["behind"], "v11"),
  "where.goalAt": entry("Master [W], then start [next].", "where", ["at", "early", "rushedSeen", "startWritten", "hasPlan"], "v11"),
  "where.goalAhead": entry("Master [W], then keep going into [next].", "where", ["ahead"], "v11"),
  "where.goalMonths": entry("In about [months], at [child]'s own pace.", "where", PLACED, "v11", "M is 6 or less."),
  "where.goalPace": entry("At [child]'s own pace.", "where", PLACED, "spec", "M is above 6, or planning failed."),
  "where.clearLevel": entry("Top level", "where", ["clear"], "v11"),
  "where.clearLine": entry("[child] passed the test's highest level ([W] work).", "where", ["clear"], "v11", "[W] reads Calc 2, or Grade 12 until the Calc questions exist.", "both"),

  // 2. What the test found
  "found.title": entry("What the test found", "found", SHOWN, "v11"),
  "found.strong": entry("Strong at", "found", SHOWN, "v11"),
  "found.work": entry("Needs work", "found", SHOWN, "v11"),
  "found.addition": entry("Addition facts", "found", SHOWN, "v11"),
  "found.subtraction": entry("Subtraction facts", "found", SHOWN, "v11"),
  "found.multiplication": entry("Multiplication facts", "found", SHOWN, "v11"),
  "found.division": entry("Division facts", "found", SHOWN, "v11"),
  "found.quickCheck": entry("[W] quick check", "found", SHOWN, "v11", "A probe level's row."),
  "found.right": entry("[r] of [a] right", "found", SHOWN, "v11", "Beside the bar: one block per question asked."),
  "found.noteSlower": entry("A little slower than adding and subtracting.", "found", SHOWN, "v11", "Multiplication or division facts, only when timing supports it."),
  "found.noteMultiplying": entry("Multiplying by [by] needs more practice.", "found", SHOWN, "new", "Multiplication facts with wrong answers."),
  "found.noteDividing": entry("Dividing by [by] needs more practice.", "found", SHOWN, "v11", "Division facts with wrong answers."),
  "found.noteProbe": entry("One question each on [count] topics.", "found", SHOWN, "v11"),
  "found.noteJustBefore": entry("The topic just before where [child] starts.", "found", PLACED, "v11"),
  "found.mistakeAddAcross": entry("Added the tops and the bottoms.", "found", SHOWN, "v11", "Only when the known mistake 'add-across' matched."),
  "found.mistakeAddAcrossAgain": entry("Same mistake: added the tops and the bottoms.", "found", SHOWN, "v11", "A second row with the same known mistake."),
  "found.mistakeAddAcrossDetail": entry("[wrote] is what you get by adding the tops and the bottoms separately.", "found", SHOWN, "v11", "Under the question, when 'add-across' matched."),
  "found.seeQuestion": entry("See the question", "found", SHOWN, "v11"),
  "found.seeQuestions": entry("See the questions", "found", SHOWN, "v11"),
  "found.hideQuestion": entry("Hide the question", "found", SHOWN, "v11"),
  "found.hideQuestions": entry("Hide the questions", "found", SHOWN, "v11"),
  "found.question": entry("Question", "found", SHOWN, "v11"),
  "found.wrote": entry("[child] wrote", "found", SHOWN, "v11"),
  "found.answer": entry("Answer", "found", SHOWN, "v11"),
  "found.causeOne": entry("Likely cause: [gaps].", "found", SHOWN, "v11", "One gap topic.", "both"),
  "found.causeTwo": entry("Likely causes: [gaps].", "found", SHOWN, "v11", "Two gap topics.", "both"),
  "found.causeWorkbookOne": entry("Workbook 1 practises this from the first pages, inside [weak].", "found", PLACED, "v11", "Hidden when no Workbook 1 is being started, or the gap explains no weak topic."),
  "found.causeWorkbookTwo": entry("Workbook 1 practises these from the first pages, inside [weak].", "found", PLACED, "new", "Two gap topics."),
  "found.causeChecked": entry("The test checked the skills under [start] and found no gaps there.", "found", SHOWN, "v11", "Root cause checked, no gaps.", "both"),
  "found.causeNotCheckedRest": entry("It didn't get far enough to check the rest.", "found", SHOWN, "spec", "Root cause not checked, after the gap sentence."),
  "found.causeNotChecked": entry("The test didn't get far enough to check the skills underneath.", "found", SHOWN, "spec", "Root cause not checked, no gaps.", "both"),
  "found.emptyWork": entry("Nothing the test checked needs work.", "found", SHOWN, "v11"),

  // 3. Where [child] can get to
  "reach.title": entry("Where [child] can get to", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.head": entry("In about [months], [child] can master [W] and start [next].", "reach", [...PLACED, "hasPlan"], "v11", "M is 6 or less."),
  "reach.headBehind": entry("In about [months], [child] can master [W] and start [S], [child]'s school grade.", "reach", ["behind"], "v11", "M is 6 or less."),
  "reach.headPace": entry("[child] can master [W] and start [next], at [child]'s own pace.", "reach", [...PLACED, "hasPlan"], "spec", "M is above 6, or planning failed."),
  "reach.headPaceBehind": entry("[child] can master [W] and start [S], [child]'s school grade, at [child]'s own pace.", "reach", ["behind"], "new", "Behind, M is above 6, or planning failed."),
  "reach.steps": entry("In [steps].", "reach", [...PLACED, "hasPlan"], "spec"),
  "reach.startsHere": entry("[child] starts here", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.goal": entry("Goal", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.schoolGrade": entry("[child]'s school grade", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.aheadOfSchool": entry("Ahead of school grade", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.then": entry("Keep getting ahead, at [child]'s own pace.", "reach", ["at", "ahead", "early", "rushedSeen", "startWritten", "hasPlan"], "v11"),
  "reach.thenBehind": entry("Then keep going through [afterS], at [child]'s own pace.", "reach", ["behind"], "v11"),
  "reach.stepMeta": entry("[W] · [topics]", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.workbookStart": entry("Workbook 1 starts with [start], topic [i] of [N] in [W].", "reach", PLACED, "v11", "Not when the child already has a plan.", "both"),
  "reach.workbookStill": entry("Workbook 1 still starts with [start].", "reach", ["startWritten"], "spec", "A start was already written.", "both"),
  "reach.workbookBelow": entry("That's [L] work, to make sure the basics are solid.", "reach", PLACED, "spec", "Only when the start is this attempt's and below the working level."),
  "reach.seeEvery": entry("See every topic", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.hideEvery": entry("Hide the topics", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.restOf": entry("Rest of [W]", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.restSteps": entry("Steps 1 to [n], up to the goal", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.afterGoal": entry("After the goal: [next]", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.topicCount": entry("[topics]", "reach", [...PLACED, "hasPlan"], "v11"),
  "reach.nextLevel": entry("Then on to the next level", "reach", [...PLACED, "hasPlan"], "spec", "A level with no live snapshot ends the list."),
  "reach.curriculum": entry("See the full curriculum →", "reach", [...PLACED, "hasPlan"], "v11"),

  // 4. Next step
  "next.band": entry("Next step", "next", [...PLACED, "clear"], "v11"),
  "next.head": entry("Ready to start [child]'s learning program?", "next", PLACED, "v11"),
  "next.start": entry("Start [child]'s plan", "next", PLACED, "v11", "Also the small button in the top bar."),
  "next.callAsk": entry("Want to go over the results or ask about the program?", "next", PLACED, "v11", undefined, "both"),
  "next.callLink": entry("Book a free call with our founders.", "next", PLACED, "v11", undefined, "both"),
  "next.paperScan": entry("Scan or visit [planLink]", "next", PLACED, "v11", "On paper, under the QR code."),
  "next.clearHead": entry("Book a call with our founders and we'll talk about what's next for [child].", "next", ["clear"], "v11", undefined, "both"),
  "next.clearButton": entry("Book a call", "next", ["clear"], "v11", undefined, "both"),
  "next.dashboard": entry("Continue in [child]'s dashboard", "next", ["hasPlan", "clear"], "spec", "Clear shows it as a link only when a v2 book exists.", "both"),

  // 5. What's included every month
  "included.title": entry("What's included every month", "included", PLACED, "v11"),
  "included.workbooks": entry("Printed workbooks", "included", PLACED, "v11"),
  "included.workbooksText": entry("A new one every 2 weeks, mailed home.", "included", PLACED, "v11"),
  "included.workbooksLink": entry("See what [child]'s workbook will look like →", "included", PLACED, "v11", "Only when the Workbook 1 pages are ready."),
  "included.viewerPage": entry("Example page [i] of [n]", "included", PLACED, "v11"),
  "included.viewerBack": entry("← Back", "included", PLACED, "v11"),
  "included.viewerNext": entry("Next →", "included", PLACED, "v11"),
  "included.viewerClose": entry("Close", "included", PLACED, "v11"),
  "included.marking": entry("Marking from a photo", "included", PLACED, "v11"),
  "included.markingText": entry("Snap a photo and every answer gets marked, with a worked solution for any mistake.", "included", PLACED, "v11"),
  "included.maya": entry("Maya, the AI Teaching Assistant", "included", PLACED, "v11"),
  "included.mayaText": entry("Talks [child] through the steps by voice, shown on screen.", "included", PLACED, "v11"),
  "included.dashboard": entry("Your parent dashboard", "included", PLACED, "v11"),
  "included.dashboardText": entry("See [child]'s progress over time, page by page.", "included", PLACED, "v11"),

  // 6. [child]'s full results
  "full.title": entry("[child]'s full results", "full", SHOWN, "v11"),
  "full.lead": entry("Every question [child] answered, by level and topic.", "full", SHOWN, "v11"),
  "full.open": entry("View [child]'s full results", "full", SHOWN, "v11"),
  "full.close": entry("Hide full results", "full", SHOWN, "v11"),
  "full.adapts": entry("Each check adapts to [child] and stops once [child]'s answers are consistent.", "full", SHOWN, "v11", "v11 had 'his answers'; the report does not know a child's pronouns."),
  "full.facts": entry("Math facts", "full", SHOWN, "v11"),
  "full.level": entry("[level] · [W] work", "full", SHOWN, "v11", "Levels 1 to 12."),
  "full.levelCalc": entry("[level] work", "full", SHOWN, "new", "Calc 1 and Calc 2, which have no grade."),
  "full.later": entry("Later in [W]", "full", PLACED, "v11"),
  "full.laterNote": entry("The test asked these while it looked for [child]'s starting point. They come later in the plan, so [child] isn't expected to know them yet.", "full", PLACED, "v11"),
  "full.quickCheck": entry("Quick check: one question on each of [count] key topics", "full", SHOWN, "v11"),
  "full.question": entry("Question", "full", SHOWN, "v11"),
  "full.yourAnswer": entry("[child]'s answer", "full", SHOWN, "v11"),
  "full.answer": entry("Answer", "full", SHOWN, "v11"),
  "full.right": entry("Right", "full", SHOWN, "v11"),
  "full.incorrect": entry("Incorrect", "full", SHOWN, "v11"),
  "full.quick": entry("Quick", "full", SHOWN, "spec", "Only when timing supports it."),
  "full.strong": entry("Strong", "full", SHOWN, "v11", "Never 'mastered' for a topic the test only asked in its rows."),

  // Rushed card
  "rushed.title": entry("One quick note", "rushed", ["rushed"], "v11"),
  "rushed.body": entry("[child] answered a lot of questions very quickly, so this result may not show what they really know. A retake usually gives a clearer picture.", "rushed", ["rushed"], "v11", undefined, "both"),
  "rushed.retake": entry("Retake the test", "rushed", ["rushed"], "v11", "Only while a retake is available.", "both"),
  "rushed.seeAnyway": entry("See this result anyway", "rushed", ["rushed"], "v11"),

  // Footer and print
  "footer.line": entry("© [year] Unica Learning · unicalearning.com", "footer", EVERY, "v11", "The year of the copyright notice, not a date about the child."),
  "footer.printPage1": entry("Page 1 of 2 · the next step and what's included are on page 2", "footer", PLACED, "v11", "Print only."),
  "footer.printOnline": entry("Full results are online", "footer", SHOWN, "v11", "Print only."),
  "footer.printAppendix": entry("Every topic on [child]'s path", "footer", PLACED, "v11", "Print appendix title."),

  // Email (spec "Email"; it reuses the page's sentences above where they match)
  "email.subject": entry("[child]'s math results are ready", "email", ["at", "behind", "ahead", "early", "clear", "startWritten", "hasPlan"], "spec", undefined, "email"),
  "email.subjectRushed": entry("[child]'s math results: one quick note", "email", ["rushed"], "spec", undefined, "email"),
  "email.greeting": entry("Hi [parent],", "email", EVERY, "new", undefined, "email"),
  "email.greetingNoName": entry("Hi,", "email", EVERY, "new", "The parent's first name is missing.", "email"),
  "email.headline": entry("[level] is the right place for [child] to start.", "email", PLACED, "spec", "Then the page's 'That's [W] work…' line.", "email"),
  "email.strength": entry("Strong at [strength]: every question right.", "email", PLACED, "spec", "One strength, if any.", "email"),
  "email.button": entry("See [child]'s report", "email", ["at", "behind", "ahead", "early", "clear"], "spec", undefined, "email"),
  "email.buttonPlain": entry("See the report", "email", ["rushed", "startWritten", "hasPlan"], "spec", "Rushed: a link under the retake button.", "email"),
  "email.callLine": entry("Want to go over the results? Book a free call with our founders: [callLink]", "email", PLACED, "spec", "One line with the call link.", "email"),
  "email.reason": entry("You asked for [child]'s free math placement report on Unica Learning.", "email", EVERY, "new", undefined, "email"),
} as const satisfies Record<string, WordingEntry>;

export type WordingKey = keyof typeof WORDING;

export const WORDING_KEYS = Object.keys(WORDING) as WordingKey[];
