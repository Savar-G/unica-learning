type Rule = [RegExp, string | ((m: RegExpExecArray) => string)];

const RULES: Rule[] = [
  [/^the solve check read the printed question another way/, "Checking AI got a different answer"],
  [/^the solve check (could not confirm|was late|failed)/, "Checking AI couldn't check it"],
  [/^the AI gave no answer|^the AI wrote nothing/, "The AI wrote nothing usable"],
  [/used its AI attempts/, "Ran out of tries"],
  [/^code could not build the question/, "Couldn't build the question"],
  [/repeats a question already asked on page (\d+)/, (m) => `Repeats a question from page ${m[1]}`],
  [/the book already asks this kind of question/, "Same kind of question too often in the book"],
  [/works the same sum as question (\d+)/, (m) => `Same sum as question ${m[1]}`],
  [/^its text is the same as question (\d+)/, (m) => `Same words as question ${m[1]}`],
  [/^it is the same as question (\d+)/, (m) => `Same as question ${m[1]}`],
  [/^it differs from question (\d+) .*only by one number/, (m) => `Only one number different from question ${m[1]}`],
  [/same kind of question as question (\d+)/, (m) => `Same kind of question as question ${m[1]}`],
  [/gives its own answer/, "Gives away its answer"],
  [/adding or taking away 0/, "Adds or takes away 0"],
  [/^a package with no operation/, "Answer key is in the wrong place"],
  [/easier example has the question's answer/, "Easier example has the same answer"],
  [/easier example is not smaller/, "Easier example isn't easier"],
  [/no easier example|easier example has no text|easier example is not the same operation|^the easier example/, "Easier example doesn't work"],
  [/is too big for this question/, "A number is too big for this level"],
  [/this question uses (no |none)|is negative: /, "Uses math from a later level"],
  [/is a number in words/, "A number is written in words"],
  [/is not a number form we print/, "A number is written in a form we don't print"],
  [/^the character .* is not allowed/, "Uses a character we can't print"],
  [/is a count: write it as the sequence|^the text counts (from|back|up|by)|^the text starts at/, "Words don't match the number pattern"],
  [/^the text says the picture shows/, "Words don't match the picture"],
  [/^the text (names|asks)|^the operation works .* but the text/, "Words don't match the math"],
  [/^a draw item asks/, "Unclear what to draw"],
  [/^an order item asks to put/, "Doesn't ask to put the numbers in order"],
  [/Sam's (mistake|steps)|^a spot-the-error item|^a shown wrong solution|^the shown (error|answer)|^a shown-answer statement|shows a wrong solution/, "Spot-the-mistake example doesn't work"],
  [/^the wrong answer \S+ is a right answer/, "A listed wrong answer is right"],
  [/wrong answers?\b/, "Wrong answers list doesn't work"],
  [/accepted form|takes only its answer/, "Other accepted answers don't work"],
  [/^the unit |is not in .*, the unit the question asks for|do not measure the same thing/, "Wrong unit"],
  [/holds .*, but the picture shows/, "Answer doesn't match the picture"],
  [/^the picture shows .*, not /, "Picture doesn't match the question"],
  [/its answer is the operation's number|holds .*, but |answer is not what its operation gives|is not the answer's|is not the unit of the answer|^is .*, but its operation gives|which is not true/, "Answer doesn't match"],
  [/^two equations are .*: the ways must differ/, "Two answers are the same"],
  [/holds .*, not a number/, "Answer box holds no number"],
  [/has no choice for|does not offer the relation's choices|'s answer is not one of its choices/, "The right choice is missing"],
  [/code cannot read|^the steps version|^a version 1 package/, "Saved in a form code can't read"],
  [/worked steps/, "Worked steps don't match the math"],
  [/^the answer is missing|answer is missing|'s answer (is not|has)|code cannot check answers of type|is not a number(, a fraction or a mixed number| code can read exactly)/, "Answer is missing or unreadable"],
  [/is not an equation with/, "Equation is missing or unreadable"],
  [/^(a term|a number to order|the (left number|right number|step)|(an equation|the statement)'s (left side|right side|result)) (is (missing|not)|has)/, "A number in the check is missing or unreadable"],
  [/^code cannot check the unit/, "Code can't check this unit"],
  [/^code cannot check the operation|^code cannot name one sign/, "Code can't check this kind of math"],
  [/^code checks (additions|subtractions|multiplications|divisions|missing parts|decimals|fractions|decimal multiplications|new denominators|amounts)|^code adds only whole minutes/, "Numbers are outside the code check's limits"],
  [/^code checks expressions|^code reads|^code does not read|^code solves only equations/, "Code can't check this expression or equation"],
  [/^code cannot write/, "The converted answer has a decimal that does not end"],
  [/^the \S+ place takes the .* format/, "Wrong type of question for this spot"],
  [/^the skill .* (is not one the plan asks for|is not in the BC skill map)/, "Wrong skill for this page"],
  [/^the standard .* is not in the BC skill map|is not a skill of standard|^the skill needs a standard/, "Skill isn't in the skill map"],
  [/^the level is not|^the difficulty is not/, "Level or difficulty is out of range"],
  [/reference/, "Missing where the question belongs"],
  [/^the package (is not an object|has no id)|^the template id|^the question has no text/, "Question is missing its words or id"],
  [/^code cannot tell whether /, "Code can't check the picture"],
  [/^the item format is not one the generator builds|^the item's format is not one code knows/, "A question type the generator can't make"],
  [/^a panel's worked example/, "Worked example code can't work out"],
  [/^a pattern item|^a pattern (check|figure)|^a pattern's (core|blank)|^a pattern (needs|shows)/, "Shape pattern is missing a part"],
  [/^a places item|^the places check|^a part of the places check|but the item has no box for the/, "Place value boxes don't work"],
  [/^an order item|^the order check/, "Numbers to put in order don't work"],
  [/^a sequence item|^the sequence('s| check)/, "Number pattern doesn't work"],
  [/^a compare item needs/, "Comparison needs two numbers"],
  [/relation|is halfway between|^the two numbers are the same/, "Which-is-more question doesn't work"],
  [/^a Mixed set item/, "Mixed set needs a +, −, × or ÷ sum"],
  [/^the yes-no check|^the statement has|^the statement's equation|^a factor statement/, "Yes-or-no question doesn't work"],
  [/^the picture is not|picture|figure|ten-frame|base-ten blocks|^an array|number.line|draws dots|^a count (item|check)/, "The picture doesn't work"],
  [/needs an operation|has no operation|needs the package's operation/, "Can't work out the answer"],
  [/^an? \S+ item (has no|needs|has at most)|region|^the item|^a scorable item|^a check has|^the \S+ check (names|needs)|^the equations check|is never scorable/, "Answer boxes are set up wrong"],
  [/below zero/, "Answer would be below zero"],
  [/by zero|divides by 0/, "Divides by zero"],
  [/known part is more than the total/, "A part is bigger than the whole"],
  [/is already (solved|in)|the two times are the same|the time to add is 0/, "Nothing to work out"],
  [/^the (operation|expression|equation|conversion|solution|value|values|amount|two times|time between|unit asked|new denominator)\b|^only an amount of money|^an amount in/, "The math can't be worked out"],
  [/runs \d+ px past the bottom|does not fit/, "Doesn't fit on the page"],
  [/slot holds \d+ items/, "Too many questions in one part"],
  [/(answer box covers|choices cover) its own text/, "Answer box covers the words"],
  [/px; the design allows no less than/, "Too small to read"],
];

export const NEEDS_A_LOOK = "Needs a look";

export function plainReason(reason: string): string {
  for (const [pattern, line] of RULES) {
    const m = pattern.exec(reason);
    if (m) return typeof line === "string" ? line : line(m);
  }
  return NEEDS_A_LOOK;
}

const FAILED = /^question \d+ failed: /;
const FIT = /^fit check: (?:day \d+ page \d+ \([^)]*\): )?/;

export function plainProblem(p: { question: number | null; reason: string }): string {
  const failed = FAILED.exec(p.reason);
  const fit = !failed && FIT.exec(p.reason);
  const line = failed ? plainReason(p.reason.slice(failed[0].length)) : fit ? plainReason(p.reason.slice(fit[0].length)) : p.reason;
  if (!p.question || new RegExp(`\\bquestion ${p.question}\\b`, "i").test(line)) return line;
  return `Question ${p.question}: ${line}`;
}
