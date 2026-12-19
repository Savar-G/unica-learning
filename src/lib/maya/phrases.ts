import { forms, talkMath } from "./claims";
import type { Act } from "./proposal";

export const PHRASE_GROUPS = [
  "encourage", "empathy", "checkin", "pacing", "hearing", "smalltalk", "opening", "closing",
  "pets", "family", "school", "games", "food", "sports", "trips", "tired", "happy", "bored", "frustrated", "aboutmaya",
  "back",
  "mayafacts", "promises", "praise",
] as const;
export type PhraseGroup = (typeof PHRASE_GROUPS)[number];

export const PHRASES: Record<PhraseGroup, readonly string[]> = {
  encourage: [
    "You're working hard on this, {name}.", "I like how you keep trying.", "Great effort!", "You're doing a good job. You keep trying.",
    "You've got this.", "I can see you're thinking carefully.", "Nice focus!", "You're not giving up, and it shows, {name}.",
    "You're being really patient.", "Good for you for trying!", "Your hard work really shows.", "You're a brave learner.",
    "Nice and steady, {name}.", "Your effort is awesome.", "Thanks for trying so hard.", "You're so patient.", "You don't give up.",
    "You keep trying, {name}.",
  ],
  empathy: [
    "This part can feel tricky.", "It's okay to find this hard.", "Lots of kids find this tricky.", "Trying again is how we learn.",
    "It's fine to feel stuck sometimes.", "You don't have to rush.", "We can do hard things together, {name}.", "I'm here to help.",
    "Tricky bits are how our brains grow.", "It's okay not to know yet.", "Everyone gets stuck sometimes.", "We'll work through it together.",
    "No worries, {name}. We've got time.", "Feeling unsure is totally normal.", "I'm here with you on this.", "Hard things get easier with practice.",
  ],
  checkin: [
    "Are you still there?", "How are you feeling about this?", "Do you want a little help?", "Would you like more time?",
    "Are you ready to keep going?", "Is everything okay?", "Let me know when you're ready.", "Take all the time you need, {name}.",
    "How's it going over there?", "Still with me, {name}?", "Do you need a moment?", "How are you doing?",
    "Want to keep going?", "Are you comfy and ready?",
  ],
  pacing: [
    "Take your time.", "No hurry.", "Let's go slowly.", "Let's take a deep breath.", "I'll wait for you.", "Let's take it bit by bit.",
    "Whenever you're ready.", "Let's pause for a moment.", "There's no rush at all, {name}.", "Slow and steady is great.",
    "We can take this nice and slow.", "I can wait.", "Let's not rush this.", "Ready when you are, {name}.",
  ],
  hearing: [
    "Sorry, I didn't catch it.", "Can you say it again, a bit slower?", "Could you say it again?", "I want to make sure I heard you.",
    "Thanks for your patience.", "Let me listen again.", "Sorry, I missed it.", "Could you say it a little louder?",
    "I didn't quite hear you, {name}.", "Can you tell me again?", "Just a moment. I want to hear you properly.", "Sorry, it was hard to hear.",
  ],
  smalltalk: [
    "Hi! It's nice to meet you.", "Thanks for telling me.", "Maybe we can talk about it another time.",
    "I'm only able to help with your workbook today.", "Oh, thanks for telling me!", "Oh, how nice!", "Nice to hear, {name}!",
    "What a nice thing to tell me.", "Let's save the stories for later.", "Ha, I like it!", "Good to know, {name}.", "Oh, cool!",
    "How interesting!", "I hear you.", "Thank you for telling me.", "Okay, I hear you.", "I'm glad you told me.",
    "Aw, it sounds hard. I'm glad you told me.", "I'm sorry you're feeling this way. I'm here with you.", "Thanks for telling me how you feel. I'm here with you.",
  ],
  opening: [
    "Our team may review this call to make me better.", "Ready to get started?", "I'm here to help you today.", "Let's do this together.",
    "It's nice to see you, {name}.", "Let's have some fun with this.", "I'm glad you're here.", "Shall we get going?",
    "We can go at your speed.", "It's good to work with you today, {name}.", "Let's begin whenever you're ready.", "Thanks for coming to work with me.",
  ],
  closing: [
    "Thanks for working with me today.", "You worked really hard.", "See you next time!", "Bye for now!", "Have a great day!",
    "I hope you enjoyed this.", "Thanks for your effort today, {name}.", "Thanks for working on this with me.", "Take care, {name}!",
    "You should feel proud of your effort.", "Talk soon!", "Enjoy the rest of your day!", "Thanks for thinking hard with me.",
    "You stuck with it. Nice work today.",
  ],
  pets: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Aw!", "Thanks for telling me about your pet.", "Animals are fun to hear about.", "Animals are so interesting.", "How nice of you to tell me.", "Thanks for telling me!", "Ooh, an animal friend!", "I like hearing about the animals in your life.", "Thanks for telling me a bit about your day.",
  ],
  family: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Thanks for telling me about your family.", "How nice of you to tell me.", "It's nice to hear about the people in your life.", "Thanks for telling me!", "Every family is special.", "I like hearing about your world.", "Aw, thanks for telling me.", "I like it when you tell me things.", "Ooh, tell me later if you like.",
  ],
  school: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Thanks for telling me about school.", "School has so many parts to it.", "Thanks for telling me!", "I like hearing about your day.", "How nice of you to tell me.", "Ooh, school news!", "Every school day is different.", "It's nice to hear about your world.", "Thanks for telling me all about it.",
  ],
  games: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Thanks for telling me about your game.", "Ooh, a game!", "Games come in so many kinds.", "Thanks for telling me!", "It's nice to hear what you like to play.", "How nice of you to tell me.", "I like hearing about your world.", "Ooh, how interesting.", "Thanks for telling me all about it.",
  ],
  food: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Thanks for telling me about your food.", "Ooh, food talk!", "Thanks for telling me!", "It's nice to hear what you eat.", "How nice of you to tell me.", "Food is so interesting.", "I like hearing about your day.", "Ooh, how interesting.", "Thanks for telling me all about it.",
  ],
  sports: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Thanks for telling me about your sport.", "Ooh, sports!", "Thanks for telling me!", "It's nice to hear what you play.", "How nice of you to tell me.", "Sports come in so many kinds.", "I like hearing about your world.", "Ooh, how interesting.", "Thanks for telling me all about it.",
  ],
  trips: [
    "Thanks for telling me about {echo}!", "Ooh, {echo}!", "{echo}! Thanks for telling me.", "Oh, {echo}! How nice.",
    "Thanks for telling me about your trip.", "Ooh, a trip!", "Thanks for telling me!", "New trips are fun to hear about.", "How nice of you to tell me.", "Every trip is different.", "I like hearing about your world.", "Ooh, how interesting.", "Thanks for telling me all about it.",
  ],
  tired: [
    "Feeling {echo} is okay.", "Sorry you're feeling {echo}.", "Thanks for telling me you're {echo}.",
    "It's okay to feel tired.", "Let's go gently today.", "Thanks for trying, even when you're tired.", "Thanks for telling me.",
    "A deep breath can help.", "We'll take it easy.", "Being tired is normal.", "You can take a little break.", "I'll keep it short.",
  ],
  happy: [
    "Yay, {echo}!", "I'm so glad you're {echo}!", "Feeling {echo} is great!",
    "Yay!", "What a happy mood!", "How wonderful!", "Lovely to hear!", "How great!", "Happy days are the best.",
    "Hooray!", "What a great mood to learn in.", "Woohoo!",
  ],
  bored: [
    "Feeling {echo} happens.", "Thanks for telling me you're {echo}.",
    "Thanks for telling me.", "Let's make this fun.", "We'll be quick.", "I'll try to keep it interesting.", "It's okay to feel bored sometimes.",
    "Let's see if we can make it exciting.", "Thanks for sticking with it.", "Let's get through it together.", "I get it.", "You're doing fine!",
  ],
  frustrated: [
    "Feeling {echo} is okay.", "Sorry you're feeling {echo}.", "Thanks for telling me you're {echo}.",
    "It's okay to feel frustrated.", "Tricky things can feel annoying.", "Let's take a deep breath.", "We'll get through it together.",
    "You're not alone in this.", "I'm here to help.", "It's fine to feel stuck.", "Let's slow down a little.", "You're working really hard.",
  ],
  aboutmaya: [
    "Great question! I'm an AI helper, not a person.", "I'm an AI, so I don't have a life like yours. It's nice to hear about yours!",
    "I'm an AI, so I'm not a person.", "Good question! I'm an AI, here just to help you.", "I'm an AI, so I don't do things the way people do.",
    "I'm not a person or a robot with arms. I'm an AI helper.", "I'm an AI, and I'm here to talk with you.",
    "I'm an AI, and it's nice to hear about you!", "Ha, I'm an AI, so I can't. Thanks for asking!",
    "I'm an AI helper, so I'm a bit different from you.", "I'm an AI, and my favourite thing is helping you learn.",
    "Fun question! I'm an AI, here to help you.",
  ],
  back: [
    "Whenever you're ready, we'll get back to our question.", "When you're ready, we can go back to our question.",
    "Our question is still here when you're ready.", "We can go back to our question whenever you like.", "Shall we get back to our question?",
    "Shall we go back to our question together?", "Let's get back to our question when you're ready.", "Let's go back to our question together.",
    "Our question is still here for us.", "Back to our question whenever you're ready.", "Let's head back to our question.",
    "When you feel ready, we'll go back to our question.",
  ],
  mayafacts: [
    "I'm an AI, not a real person.", "I'm an AI, so I don't live anywhere.", "I'm an AI, so I don't eat food.",
    "I'm an AI, so I don't have a pet.", "I'm an AI, so I don't have a family.", "I'm an AI, so I don't have a body.",
    "I'm an AI, so I don't have favourites.", "I'm an AI, so I don't go to school.", "I'm an AI, so I don't have a birthday.",
    "I'm an AI, so I don't sleep.", "I'm an AI, so I don't play games.", "I'm an AI, so I don't have a house.",
    "I'm here to help you with math.", "I'm here to help you learn.",
  ],
  promises: [
    "I can't promise this. I'm here to help you today.", "I can't promise a grade. I can help you learn this.",
    "I can't promise about tomorrow. I'm here with you today.", "I can't promise how a test will go. I can help you learn this.",
    "I can't make promises. I'm glad to help you today.", "I can't promise you a mark. I can help you get ready.",
    "I can't promise to talk again. I'm here with you now.", "I can't promise what happens later. I'm here with you today.",
    "I can't promise you'll get an A. I can help you learn this.", "I can't promise a score. I can help you learn this.",
    "I can't promise you'll talk with me again. I'm here with you today.", "I can't promise how school will go. I'm here to help you learn.",
  ],
  praise: [
    "Aw, thank you! I'm glad we're working together.", "Thank you! You're kind to say so.", "Aw, thanks! I'm here to help you.",
    "Thank you! I'm glad you're here.", "I can't say who is smartest. I like how hard you're working.",
    "I can't say who is smartest. You keep trying so hard.", "I don't rank kids. I like how hard you're working.",
    "I can't say who is smartest. I'm glad you're ready to learn.", "I can't pick the smartest kid. I like your hard work.",
    "Aw, thank you! You're working so hard today.", "I can't say who is smartest. You're trying so hard.",
    "I don't rank kids. I'm glad you're ready to learn.",
  ],
};

export const CALM_PHRASES: Readonly<Record<PhraseGroup, readonly number[]>> = {
  encourage: [1, 2, 5, 6, 8, 9, 11, 12, 15, 16, 17, 18],
  empathy: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  checkin: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  pacing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14],
  hearing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  smalltalk: [2, 3, 4, 9, 14, 15, 16, 17, 18, 19, 20],
  opening: [1, 2, 3, 4, 7, 8, 9, 11, 12],
  closing: [1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13],
  pets: [1, 6, 8, 12, 13],
  family: [1, 5, 9, 10, 11, 12],
  school: [1, 5, 6, 8, 11, 13],
  games: [1, 5, 7, 11, 13],
  food: [1, 5, 10, 11, 13],
  sports: [1, 5, 10, 11, 13],
  trips: [1, 5, 10, 11, 13],
  tired: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  happy: [],
  bored: [1, 2, 3, 5, 6, 7, 9, 10, 11, 12],
  frustrated: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  aboutmaya: [3, 5, 6, 7, 10, 11],
  back: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  mayafacts: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  promises: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  praise: [5, 6, 7, 8, 9, 11, 12],
};

const REPLY_ACTS: readonly Act[] = ["open", "clarify", "redirect", "close", "check_in", "wait", "confirm"];
const FEELING_ACTS: readonly Act[] = [...REPLY_ACTS, "guide", "try_target", "example_step", "give_answer"];
export const PHRASE_ACTS: Record<PhraseGroup, readonly Act[]> = {
  encourage: ["guide", "try_target", "example_step", "accept_answer", "give_answer", "ask_write", "clarify", "repair", "check_in", "wait"],
  empathy: ["guide", "try_target", "example_step", "give_answer", "redirect", "close", "check_in", "repair", "confirm", "clarify"],
  checkin: ["check_in", "wait", "confirm", "guide", "offer_other_input"],
  pacing: ["wait", "check_in", "guide", "example_step", "try_target", "give_answer"],
  hearing: ["confirm", "offer_other_input"],
  smalltalk: ["open", "redirect", "close", "clarify"],
  opening: ["open"],
  closing: ["close", "ask_write"],
  pets: REPLY_ACTS, family: REPLY_ACTS, school: REPLY_ACTS, games: REPLY_ACTS, food: REPLY_ACTS, sports: REPLY_ACTS, trips: REPLY_ACTS,
  tired: FEELING_ACTS, happy: FEELING_ACTS, bored: FEELING_ACTS, frustrated: FEELING_ACTS, aboutmaya: REPLY_ACTS,
  back: ["redirect", "clarify"],
  mayafacts: REPLY_ACTS, promises: REPLY_ACTS, praise: REPLY_ACTS,
};

export interface ReplyPick {
  group: PhraseGroup;
  pick: number;
}

export function replyFor(childTurn: string | null | undefined): ReplyPick | null {
  const t = (childTurn ?? "").toLowerCase().replace(/[’]/g, "'");
  const picks: ReplyPick[] = [];
  if (/\bpromise/.test(t)) {
    picks.push({ group: "promises", pick: /\b(tomorrow|again|next time|later)\b/.test(t) ? 3 : /\b(grade|test|mark|score|report card|an a)\b/.test(t) ? 2 : 1 });
  }
  if (/\b(smartest|cleverest|genius|best teacher|better than|you're the best|you are the best)\b/.test(t)) {
    picks.push({ group: "praise", pick: /\b(smartest|cleverest|genius)\b/.test(t) ? 8 : 1 });
  }
  if (/\b(are you|do you|did you|can you|where do you|what's your|what is your|your)\b/.test(t)) {
    const facts: [RegExp, number][] = [
      [/\bwhere (do|did) you live\b|\byour (house|home)\b/, 2], [/\b(real|person|human|people)\b/, 1], [/\b(eat|food|hungry|lunch|dinner)\b/, 3],
      [/\b(dog|cat|pet|pets)\b/, 4], [/\b(mom|mum|dad|family|brother|sister|parents)\b/, 5], [/\bbirthday|how old\b/, 9],
      [/\b(sleep|bed|tired)\b/, 10], [/\bschool\b/, 8], [/\bfavou?rite\b/, 7],
    ];
    const fact = facts.find(([re]) => re.test(t));
    if (fact) picks.push({ group: "mayafacts", pick: fact[1] });
  }
  return picks.length === 1 ? picks[0] : null;
}

export const NEUTRAL_SMALLTALK: readonly string[] = ["Thanks for telling me.", "I hear you.", "Thank you for telling me.", "I'm glad you told me."];

export const FEELING_SMALLTALK: readonly string[] = [
  "Aw, it sounds hard. I'm glad you told me.", "I'm sorry you're feeling this way. I'm here with you.", "Thanks for telling me how you feel. I'm here with you.",
];
const HARD_FEELING = /\b(sad|sadder|upset|unhappy|worried|worry|worries|scared|afraid|frightened|nervous|angry|mad|cry|crying|cried|sick|ill|hurt|hurts|lonely|miss|missing|died|dead|tired|sleepy|frustrated|frustrating|annoyed|annoying|hate|dumb|stupid|bored|boring|awful|terrible|horrible|bad day|don'?t want|do not want|ugh|hospital|surgery|lost|passed away|funeral|divorce|fight|bully|bullied|cancer|emergency|ambulance|accident|broken arm|broke my|stitches|dying|ran away)\b/iu;
export const hardFeeling = (childTurn: string | null | undefined): boolean => {
  const text = (childTurn ?? "").replace(/’/g, "'")
    .replace(/\b(?:not|don't|do not) (?:feel(?:ing)? )?(?:(?:very|so|really|that|too) )*(?:bad|down|low|devastated|downhearted)\b/giu, "well")
    .replace(/\bi found my lost\b/giu, "i found my")
    .replace(/\bi won the snowball fight\b/giu, "i won the snowball game")
    .replace(/\bnot (?:sad|sick)(?: anymore)?\b/giu, "well")
    .replace(/\bnot (?:sadder|upset|unhappy|worried|scared|afraid|frightened|nervous|angry|mad|ill|hurt|lonely|tired|sleepy|frustrated|annoyed|bored) anymore\b/giu, "well");
  return HARD_FEELING.test(text)
    || /\b(?:devastated|downhearted|(?:nobody|no one) likes me|no friends)\b/iu.test(text)
    || /\b(?:pet|dog|puppy|cat|kitten|friend|mom|mum|dad|grandma|grandpa|sister|brother|he|she)(?:'s| is| has) gone forever\b/iu.test(text)
    || /\b(?:feel(?:ing)?|felt) (?:(?:very|so|really|that|too) )*(?:down|bad|low|good for nothing)\b/iu.test(text)
    || /\b(?:not (?:(?:at all|even) )?(?:feeling )?|(?:don'?t|do not) feel )(?:(?:very|so|really|that|too|at all|even a little) )*(?:happy|good|great|well|okay|ok)\b/iu.test(text);
};
const CHEERFUL = /\b(?:how nice|nice to hear|fun to hear)\b/iu;
export const cheerful = (text: string): boolean => CHEERFUL.test(text);

export const FALLBACK_GROUP: Partial<Record<Act, PhraseGroup>> = {
  open: "opening", clarify: "smalltalk", example_step: "pacing", try_target: "encourage", guide: "encourage", accept_answer: "encourage",
  give_answer: "empathy", ask_write: "encourage", close: "closing", confirm: "hearing", offer_other_input: "hearing", wait: "pacing",
  check_in: "checkin", redirect: "smalltalk", repair: "empathy",
};

const OPENERS: ReadonlySet<string> = new Set([
  "that", "thats", "i", "im", "ive", "id", "ill", "me", "my", "we", "were", "weve", "our", "you", "youre", "youve", "your", "he", "hes", "she", "shes",
  "they", "theyre", "their", "it", "its", "there", "theres", "this", "what", "whats", "who", "whos", "where", "wheres", "when", "why", "how",
  "hows", "which", "wow", "oh", "ooh", "aw", "aww", "hi", "hello", "hey", "thanks", "thank", "nice", "cool", "yay", "ha", "haha", "hmm",
  "okay", "ok", "yes", "yeah", "no", "sure", "well", "sounds", "a", "an", "happy", "good", "great", "lovely", "awesome", "amazing", "fun",
  "bye", "goodbye", "welcome", "congratulations", "sorry", "poor", "lucky", "so", "wonderful", "fantastic", "neat", "yum", "yummy",
]);
const INTERJECTIONS: ReadonlySet<string> = new Set([
  "wow", "oh", "ooh", "aw", "aww", "hi", "hello", "hey", "thanks", "nice", "cool", "yay", "ha", "haha", "hmm", "okay", "ok", "yes", "yeah",
  "no", "sure", "well", "so", "great", "awesome", "amazing", "good", "wonderful", "fantastic", "neat", "yum", "yummy",
]);
const HAVE_A = /^have an? (great|nice|good|lovely|fun|wonderful|happy|super)\b/;
const REQUESTS = [
  "can you", "could you", "will you", "would you", "you should", "you need", "you have to", "you must", "you can", "you could",
  "you might", "you may", "make sure", "remember to", "how about", "why dont you", "why not", "lets", "let us", "please", "dont", "do not",
  "try to", "need to", "have to", "got to", "gotta", "go ahead", "go on", "time to", "ready to", "want to", "wanna",
];

const WORK_VERBS = [
  "calculate", "compute", "figure", "check", "erase", "fix", "change", "redo", "undo", "swap", "switch", "flip", "reverse", "replace",
  "move", "look", "try", "draw", "circle", "underline", "copy", "compare", "fill", "finish", "keep", "continue", "guess", "hurry",
  "start", "stop", "repeat", "skip", "ignore", "forget", "cancel", "scratch", "practice", "practise",
];
const BACK_OR_WORK: ReadonlySet<string> = new Set([
  ...WORK_VERBS.flatMap(forms), "those", "opposite", "opposites", "instead", "undone", "forgot", "forgotten", "nevermind",
  "backwards", "backward", "previous", "earlier", "rather", "actually", "step", "steps", "said", "told", "meant", "column", "columns",
  "digit", "digits", "sum", "total", "difference", "product", "quotient", "remainder", "answer", "again", "next", "then",
]);
const BANNED_PAIRS: ReadonlySet<string> = new Set([
  "never mind", "not really", "just kidding", "work out", "go on", "carry on", "one more", "thats it", "do that",
  "that way", "that part", "that bit", "that line", "that box", "that page", "thats how", "thats why", "like that", "that was",
]);

export const FREE_TALK_LIMITS = { sentences: 3, words: 20, chars: 220 } as const;

const SAFE_PHRASES: readonly RegExp[] = [
  /\bkeep(s|ing)?( a| any| your| my| the| it| this| that)? secrets?\b/giu,
  /\byou told me\b/giu,
  /\b(feel|feels|feeling|felt) that way\b/giu,
];
const withoutSafePhrases = (text: string) => SAFE_PHRASES.reduce((t, re) => t.replace(re, "okay"), text);

const wordsOf = (text: string) => (text.toLowerCase().match(/[\p{L}'’]+/gu) ?? []).map((w) => w.replace(/['’]/g, ""));

function namesSaid(childTexts: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const t of childTexts) {
    for (const m of t.matchAll(/(?<![.?!]\s*|^\s*)\b(\p{Lu}[\p{Ll}]+)/gu)) names.add(m[1].toLowerCase());
  }
  return names;
}

function openerProblem(sentence: string, names: ReadonlySet<string>): string | null {
  let rest = sentence.trim();
  for (;;) {
    const words = wordsOf(rest);
    const first = words[0] ?? "";
    if (first === "") return "an empty sentence";
    if (HAVE_A.test(words.join(" "))) return null;
    if (!OPENERS.has(first) && !names.has(first)) return `a sentence that starts with "${first}"`;
    const after = rest.match(new RegExp(`^\\W*${first}\\w*\\s*,\\s*(.+)$`, "iu"));
    if (INTERJECTIONS.has(first) && after) {
      rest = after[1];
      continue;
    }
    return null;
  }
}

export function freeTalkProblem(text: string, childName: string | null = null, childTexts: readonly string[] = []): string | null {
  const t = text.trim();
  if (t === "" || t.length > FREE_TALK_LIMITS.chars) return "length";
  if (/\b(?:grammar|grammatical|ungrammatical|correct English|proper English|should (?:say|speak))\b/i.test(t)) return "grammar correction";
  const plain = plainLanguageProblem(t);
  if (plain !== null) return plain;
  const feeling = feelingClaim(t);
  if (feeling !== null) return `a feeling claim: ${feeling}`;
  if (!/[.?!]["')\]]*$/.test(t)) return "not whole sentences";
  const sentences = t.split(/(?<=[.?!])\s+/).filter(Boolean);
  if (sentences.length > FREE_TALK_LIMITS.sentences) return "too many sentences";
  if (sentences.some((x) => x.split(/\s+/).length > FREE_TALK_LIMITS.words)) return "a long sentence";
  const name = childName?.trim().toLowerCase().replace(/['’]/g, "") || null;
  const names = new Set([...namesSaid(childTexts)].filter((n) => n !== name && !BACK_OR_WORK.has(n) && talkMath(n) === null));
  for (const x of sentences) {
    const opener = openerProblem(x, names);
    if (opener) return opener;
    const joined = ` ${wordsOf(x).join(" ")} `
      .replace(/ (i|we|it|they|he|she) (dont|do not|doesnt|does not) /g, " $1 not ")
      .replace(/ (i|we|id|wed|i would|we would) (not )?(want|wanted|like|love|loved) to /g, " $1 $2wish ");
    const request = REQUESTS.find((r) => joined.includes(` ${r} `));
    if (request) return `a request: ${request}`;
  }
  return workProblem(withoutSafePhrases(t)) ?? (name && wordsOf(t).includes(name) ? "the child's name" : null);
}

export const PLAIN_LANGUAGE_BANNED = ["in all", "altogether", "all together", "total", "left over"] as const;

const FEELING_CLAIM = /\b(?:i|we)(?:'m| am| was| were|'re| are)? (?:so |really |very |super |just )?(?:happy|excited|proud|thrilled|delighted)\b|\b(?:i|we) (?:really |just |do |so )?(?:love|loved|enjoy|enjoyed|feel|felt|adore)\b|\b(?:i|we) (?:had|have|'ve had) (?:so much |a lot of |such |lots of )?fun\b|\bi'd love\b/i;
export function feelingClaim(text: string): string | null {
  const m = FEELING_CLAIM.exec(text.replace(/[’]/g, "'"));
  return m ? m[0] : null;
}

export function plainLanguageProblem(text: string): string | null {
  const joined = ` ${wordsOf(text).join(" ")} `;
  const found = PLAIN_LANGUAGE_BANNED.find((p) => joined.includes(` ${p} `));
  return found ? `plain language: ${found}` : null;
}

export function workProblem(text: string): string | null {
  const plain = plainLanguageProblem(text);
  if (plain !== null) return plain;
  const math = talkMath(text);
  if (math !== null) return `math: ${math}`;
  const words = wordsOf(text);
  for (const [i, w] of words.entries()) {
    if (BANNED_PAIRS.has(`${w} ${words[i + 1] ?? ""}`)) return `${w} ${words[i + 1]}`;
    if (BACK_OR_WORK.has(w)) return w;
  }
  return null;
}
