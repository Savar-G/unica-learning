// A full-size invented book for the v2 publish path (UNI-141): a Level 3 snapshot of 56 sheets (7 copies of eight invented
// sheets, written here as TypeScript data) and the plan of a whole book of 54 sheets (108 pages and the 4 of the cover, 112
// in all; 9 days of 6 sheets). It is the scan conformance book, so it holds each answer layout that marking reads: one
// area, a quotient and a remainder in two areas, a row of blanks, the digits of places, a quantity, a fraction, an
// improper fraction and a signed number. The plan is a whole book (UNI-259): its repeats come first, then
// its new sheets, each part in level order. All content is invented. App code may not name the engine's data files
// (scripts/engine-guard.mjs, engine-asset-use), so the rows are written out here; validateSnapshot checks them like any
// other snapshot.

import type { QueueReason } from "@/lib/workbook-v2/assemble/position";

/** One sheet of a book plan. The first sheet of each day starts it, so its front page has the time log. */
export interface PlannedBookSheet { sheetId: string; attempt: number; startsDay: boolean; day: number; reason?: QueueReason }

/** The eight invented sheets: facts, fractions, signed numbers, brackets, remainders, skip counts, columns, bar models and word problems with the CA and US packs. */
const EIGHT_SHEETS = {
  format: 1,
  id: "invented-full-level-3-v1",
  level: { id: "level-3", name: "3" },
  defaultRegion: "CA",
  regionPacks: [
    {"id": "CA", "units": {"length": {"one": "centimetre", "many": "centimetres"}, "volume": {"one": "litre", "many": "litres"}, "money": {"one": "dollar", "many": "dollars"}, "cent": {"one": "cent", "many": "cents"}}, "coins": {"rounding": "nearest-5-cents", "list": [{"id": "loonie", "one": "loonie", "many": "loonies", "cents": 100}, {"id": "toonie", "one": "toonie", "many": "toonies", "cents": 200}, {"id": "quarter", "one": "quarter", "many": "quarters", "cents": 25}, {"id": "dime", "one": "dime", "many": "dimes", "cents": 10}, {"id": "nickel", "one": "nickel", "many": "nickels", "cents": 5}]}, "spelling": {"colour": "colour", "metre": "metre", "litre": "litre", "favourite": "favourite"}},
    {"id": "US", "units": {"length": {"one": "inch", "many": "inches"}, "volume": {"one": "quart", "many": "quarts"}, "money": {"one": "dollar", "many": "dollars"}, "cent": {"one": "cent", "many": "cents"}}, "coins": {"rounding": "none", "list": [{"id": "dollar", "one": "dollar coin", "many": "dollar coins", "cents": 100}, {"id": "quarter", "one": "quarter", "many": "quarters", "cents": 25}, {"id": "dime", "one": "dime", "many": "dimes", "cents": 10}, {"id": "nickel", "one": "nickel", "many": "nickels", "cents": 5}, {"id": "penny", "one": "penny", "many": "pennies", "cents": 1}]}, "spelling": {"colour": "color", "metre": "meter", "litre": "liter", "favourite": "favorite"}},
  ],
  scenarios: [
    {"id": "bakery-boxes", "interest": "default", "kind": "groups", "place": "bakery", "container": {"one": "box", "many": "boxes"}, "thing": {"one": "muffin", "many": "muffins"}, "verb": "packs", "unit": {"one": "muffin", "many": "muffins"}, "quantityLimits": {"groups": {"min": 2, "max": 9}, "each": {"min": 2, "max": 12}, "taken": {"min": 2, "max": 4}}},
    {"id": "station-crates", "interest": "space", "kind": "groups", "place": "space station", "container": {"one": "crate", "many": "crates"}, "thing": {"one": "moon rock", "many": "moon rocks"}, "verb": "loads", "unit": {"one": "moon rock", "many": "moon rocks"}, "quantityLimits": {"groups": {"min": 2, "max": 6}, "each": {"min": 2, "max": 10}, "taken": {"min": 2, "max": 4}}},
    {"id": "class-stickers", "interest": "default", "kind": "share", "place": "classroom", "container": {"one": "sheet", "many": "sheets"}, "thing": {"one": "sticker", "many": "stickers"}, "verb": "shares", "unit": {"one": "sticker", "many": "stickers"}, "quantityLimits": {"count": {"min": 4, "max": 40}}},
    {"id": "rocket-snacks", "interest": "space", "kind": "share", "place": "rocket", "container": {"one": "pouch", "many": "pouches"}, "thing": {"one": "snack bar", "many": "snack bars"}, "verb": "packs", "unit": {"one": "snack bar", "many": "snack bars"}, "quantityLimits": {"count": {"min": 4, "max": 30}}},
    {"id": "craft-ribbon", "interest": "default", "kind": "measure", "place": "craft table", "container": {"one": "spool", "many": "spools"}, "thing": {"one": "ribbon", "many": "ribbons"}, "verb": "cuts", "unit": {"one": "ribbon", "many": "ribbons"}, "quantityLimits": {"length": {"min": 25, "max": 90}, "cut": {"min": 5, "max": 19}}},
    {"id": "picnic-juice", "interest": "default", "kind": "pour", "place": "picnic", "container": {"one": "jug", "many": "jugs"}, "thing": {"one": "cup", "many": "cups"}, "verb": "pours", "unit": {"one": "cup", "many": "cups"}, "quantityLimits": {"jugs": {"min": 2, "max": 5}, "size": {"min": 3, "max": 4}, "drunk": {"min": 2, "max": 4}}},
    {"id": "piggy-bank", "interest": "default", "kind": "coins", "place": "toy shop", "container": {"one": "jar", "many": "jars"}, "thing": {"one": "coin", "many": "coins"}, "verb": "saves", "unit": {"one": "coin", "many": "coins"}, "quantityLimits": {"count": {"min": 2, "max": 9}}},
  ],
  questions: [
    {"id": "muffin-boxes", "scenarioKind": "groups", "slots": {"groups": {"min": 2, "max": 9}, "each": {"min": 2, "max": 12}}, "unit": "[unit]", "solver": {"op": "×", "left": {"slot": "groups"}, "right": {"slot": "each"}}, "difficulty": 1, "phrasings": [{"id": "packs", "tokens": [{"word": "The"}, {"word": "[place]"}, {"word": "[verb]"}, {"word": "[groups]"}, {"word": "[containers]"}, {"word": "with"}, {"word": "[each]"}, {"word": "[things]"}, {"word": "in"}, {"word": "each."}, {"word": "How"}, {"word": "many"}, {"word": "[things]"}, {"word": "is"}, {"word": "that?"}]}, {"id": "holds", "tokens": [{"word": "There"}, {"word": "are"}, {"word": "[groups]"}, {"word": "[containers]"}, {"word": "at"}, {"word": "the"}, {"word": "[place]."}, {"word": "Each"}, {"word": "one"}, {"word": "holds"}, {"word": "[each]"}, {"word": "[things]."}, {"word": "How"}, {"word": "many"}, {"word": "[things]"}, {"word": "are"}, {"word": "there"}, {"word": "in"}, {"word": "all?"}]}]},
    {"id": "half-of-them", "scenarioKind": "share", "slots": {"count": {"min": 4, "max": 40, "multipleOf": 2}}, "unit": "[unit]", "solver": {"op": "×", "left": {"fraction": [1, 2]}, "right": {"slot": "count"}}, "difficulty": 2, "phrasings": [{"id": "takes", "tokens": [{"word": "There"}, {"word": "are"}, {"word": "[count]"}, {"word": "[things]"}, {"word": "in"}, {"word": "the"}, {"word": "[place]."}, {"word": "Ana"}, {"word": "takes"}, {"math": "½"}, {"word": "of"}, {"word": "them."}, {"word": "How"}, {"word": "many"}, {"word": "[things]"}, {"word": "does"}, {"word": "Ana"}, {"word": "take?"}]}, {"id": "gives", "tokens": [{"word": "Ana"}, {"word": "has"}, {"word": "[count]"}, {"word": "[things]."}, {"word": "She"}, {"word": "gives"}, {"math": "½"}, {"word": "of"}, {"word": "the"}, {"word": "[things]"}, {"word": "to"}, {"word": "a"}, {"word": "friend."}, {"word": "How"}, {"word": "many"}, {"word": "[things]"}, {"word": "does"}, {"word": "she"}, {"word": "give"}, {"word": "away?"}]}]},
    {"id": "ribbon-cut", "scenarioKind": "measure", "slots": {"length": {"min": 25, "max": 90}, "cut": {"min": 5, "max": 19}}, "unit": "[unit.length]", "solver": {"op": "-", "left": {"slot": "length"}, "right": {"slot": "cut"}}, "difficulty": 2, "phrasings": [{"id": "cuts", "tokens": [{"word": "Sam"}, {"word": "has"}, {"word": "a"}, {"word": "[spell.colour]ful"}, {"word": "ribbon"}, {"word": "that"}, {"word": "is"}, {"word": "[length]"}, {"word": "[units.length]"}, {"word": "long."}, {"word": "Sam"}, {"word": "cuts"}, {"word": "off"}, {"word": "[cut]"}, {"word": "[units.length]."}, {"word": "How"}, {"word": "long"}, {"word": "is"}, {"word": "the"}, {"word": "ribbon"}, {"word": "now?"}]}, {"id": "bow", "tokens": [{"word": "A"}, {"word": "ribbon"}, {"word": "at"}, {"word": "the"}, {"word": "[place]"}, {"word": "is"}, {"word": "[length]"}, {"word": "[units.length]"}, {"word": "long."}, {"word": "A"}, {"word": "bow"}, {"word": "uses"}, {"word": "[cut]"}, {"word": "[units.length]"}, {"word": "of"}, {"word": "it."}, {"word": "How"}, {"word": "much"}, {"word": "ribbon"}, {"word": "is"}, {"word": "left?"}]}]},
    {"id": "muffins-left", "scenarioKind": "groups", "slots": {"groups": {"min": 3, "max": 6}, "each": {"min": 2, "max": 10}, "taken": {"min": 2, "max": 4}}, "unit": "[unit]", "solver": {"op": "-", "left": {"op": "×", "left": {"slot": "groups"}, "right": {"slot": "each"}}, "right": {"slot": "taken"}}, "difficulty": 3, "phrasings": [{"id": "given", "tokens": [{"word": "The"}, {"word": "[place]"}, {"word": "[verb]"}, {"word": "[groups]"}, {"word": "[containers]"}, {"word": "with"}, {"word": "[each]"}, {"word": "[things]"}, {"word": "in"}, {"word": "each."}, {"word": "Then"}, {"word": "[taken]"}, {"word": "[things]"}, {"word": "are"}, {"word": "given"}, {"word": "away."}, {"word": "How"}, {"word": "many"}, {"word": "[things]"}, {"word": "are"}, {"word": "left?"}]}, {"id": "home", "tokens": [{"word": "There"}, {"word": "are"}, {"word": "[groups]"}, {"word": "[containers]"}, {"word": "of"}, {"word": "[each]"}, {"word": "[things]"}, {"word": "at"}, {"word": "the"}, {"word": "[place]."}, {"word": "Lee"}, {"word": "takes"}, {"word": "[taken]"}, {"word": "[things]"}, {"word": "home."}, {"word": "How"}, {"word": "many"}, {"word": "[things]"}, {"word": "are"}, {"word": "still"}, {"word": "there?"}]}]},
    {"id": "juice-left", "scenarioKind": "pour", "slots": {"jugs": {"min": 2, "max": 5}, "size": {"min": 3, "max": 4}, "drunk": {"min": 2, "max": 4}}, "unit": "[unit.volume]", "solver": {"op": "-", "left": {"op": "×", "left": {"slot": "jugs"}, "right": {"slot": "size"}}, "right": {"slot": "drunk"}}, "difficulty": 3, "phrasings": [{"id": "fills", "tokens": [{"word": "Each"}, {"word": "[container]"}, {"word": "holds"}, {"word": "[size]"}, {"word": "[units.volume]"}, {"word": "of"}, {"word": "juice."}, {"word": "Mo"}, {"word": "fills"}, {"word": "[jugs]"}, {"word": "[containers]"}, {"word": "for"}, {"word": "the"}, {"word": "[place]."}, {"word": "The"}, {"word": "family"}, {"word": "drinks"}, {"word": "[drunk]"}, {"word": "[units.volume]."}, {"word": "How"}, {"word": "much"}, {"word": "juice"}, {"word": "is"}, {"word": "left?"}]}, {"id": "spills", "tokens": [{"word": "Mo"}, {"word": "pours"}, {"word": "[size]"}, {"word": "[units.volume]"}, {"word": "of"}, {"word": "juice"}, {"word": "into"}, {"word": "each"}, {"word": "of"}, {"word": "[jugs]"}, {"word": "[containers]."}, {"word": "Then"}, {"word": "[drunk]"}, {"word": "[units.volume]"}, {"word": "spill"}, {"word": "on"}, {"word": "the"}, {"word": "grass."}, {"word": "How"}, {"word": "much"}, {"word": "juice"}, {"word": "is"}, {"word": "in"}, {"word": "the"}, {"word": "[containers]"}, {"word": "now?"}]}]},
    {"id": "toonie-savings", "scenarioKind": "coins", "regions": ["CA"], "slots": {"count": {"min": 2, "max": 9}}, "unit": "[unit.money]", "solver": {"op": "×", "left": {"slot": "count"}, "right": {"number": 2}}, "difficulty": 2, "phrasings": [{"id": "saves", "tokens": [{"word": "Pia"}, {"word": "saves"}, {"word": "[count]"}, {"word": "[coins.toonie]"}, {"word": "in"}, {"word": "a"}, {"word": "[container]."}, {"word": "A"}, {"word": "[coin.toonie]"}, {"word": "is"}, {"word": "worth"}, {"word": "two"}, {"word": "dollars."}, {"word": "How"}, {"word": "many"}, {"word": "dollars"}, {"word": "does"}, {"word": "Pia"}, {"word": "have?"}]}, {"id": "finds", "tokens": [{"word": "Pia"}, {"word": "finds"}, {"word": "[count]"}, {"word": "[coins.toonie]"}, {"word": "at"}, {"word": "the"}, {"word": "[place]."}, {"word": "Each"}, {"word": "[coin.toonie]"}, {"word": "is"}, {"word": "two"}, {"word": "dollars."}, {"word": "How"}, {"word": "many"}, {"word": "dollars"}, {"word": "is"}, {"word": "that?"}]}]},
    {"id": "nickels-to-pennies", "scenarioKind": "coins", "regions": ["US"], "slots": {"count": {"min": 2, "max": 9}}, "unit": "[unit.cent]", "solver": {"op": "×", "left": {"slot": "count"}, "right": {"number": 5}}, "difficulty": 2, "phrasings": [{"id": "trades", "tokens": [{"word": "A"}, {"word": "[coin.nickel]"}, {"word": "is"}, {"word": "worth"}, {"word": "five"}, {"word": "[coins.penny]."}, {"word": "Pia"}, {"word": "trades"}, {"word": "[count]"}, {"word": "[coins.nickel]"}, {"word": "for"}, {"word": "[coins.penny]."}, {"word": "How"}, {"word": "many"}, {"word": "cents"}, {"word": "does"}, {"word": "she"}, {"word": "get?"}]}, {"id": "jar", "tokens": [{"word": "Pia"}, {"word": "has"}, {"word": "[count]"}, {"word": "[coins.nickel]"}, {"word": "in"}, {"word": "a"}, {"word": "[container]."}, {"word": "Each"}, {"word": "one"}, {"word": "is"}, {"word": "worth"}, {"word": "five"}, {"word": "[coins.penny]."}, {"word": "How"}, {"word": "many"}, {"word": "cents"}, {"word": "are"}, {"word": "in"}, {"word": "the"}, {"word": "[container]?"}]}]},
  ],
  topics: [
    {"id": "topic-1", "code": "3-1", "title": "Number facts", "sheets": ["times-facts", "add-and-take-away", "division-facts"]},
    {"id": "topic-2", "code": "3-2", "title": "Dividing in brackets", "sheets": ["division-brackets", "remainders-and-counts"]},
    {"id": "topic-3", "code": "3-3", "title": "Multiplying 2 digits by 1 digit", "sheets": ["column-multiplication", "equal-groups", "story-problems"]},
  ],
  sheets: [
    {
      id: "times-facts", firstPage: 1,
      front: { instruction: "Multiply.", template: "facts-2x10", rows: [
        {"id": "table-of-5", "shape": "fact.mul", "items": 9, "limits": {"tables": [5], "second": {"min": 1, "max": 9}, "result": {"min": 0, "max": 100}, "order": "up"}},
        {"id": "hard-tables", "shape": "fact.mul", "items": 11, "limits": {"tables": [6, 7, 8, 9], "second": {"min": 3, "max": 9}, "result": {"min": 0, "max": 100}, "order": "mixed"}},
      ] },
      back: { instruction: "Work out each one. A number below 0 has a minus sign.", template: "expressions-1x10", rows: [
        {"id": "expression-values", "shape": "alg.substitute", "items": 1, "limits": {"input": {"min": -9, "max": 9}, "coefficient": {"min": 2, "max": 9}}},
        {"id": "sums-below-0", "shape": "int.signed", "items": 1, "limits": {"operation": "add", "size": {"min": 1, "max": 12}, "negativeFirst": "only", "negativeSecond": "only", "negativeResult": "allowed"}},
        {"id": "take-away-below-0", "shape": "int.signed", "items": 1, "limits": {"operation": "subtract", "size": {"min": 1, "max": 12}, "negativeFirst": "allowed", "negativeSecond": "only", "negativeResult": "allowed"}},
        {"id": "products", "shape": "int.signed", "items": 1, "limits": {"operation": "multiply", "size": {"min": 2, "max": 9}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "allowed"}},
        {"id": "quotients", "shape": "int.signed", "items": 1, "limits": {"operation": "divide", "size": {"min": 2, "max": 9}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "only"}},
        {"id": "linear-equation", "shape": "eq.linear", "items": 1, "limits": {"solution": {"min": -9, "max": 9}, "coefficient": {"min": 2, "max": 9}}},
        {"id": "equation-pair", "shape": "sys2.solve", "items": 1, "limits": {"x": {"min": -9, "max": 9}, "y": {"min": -9, "max": 9}}},
        {"id": "expansion", "shape": "alg.polynomial", "items": 2, "limits": {"first": {"min": 2, "max": 4}, "second": {"min": 2, "max": 4}, "operation": "polynomials"}},
        {"id": "factor", "shape": "alg.polynomial", "items": 1, "limits": {"first": {"min": 2, "max": 4}, "second": {"min": 2, "max": 4}, "operation": "factor"}},
      ] },
    },
    {
      id: "add-and-take-away", firstPage: 3,
      front: { instruction: "Add.", template: "facts-2x10", rows: [
        {"id": "sums-to-10", "shape": "fact.add", "items": 11, "limits": {"tables": [1, 2, 3, 4, 5, 6, 7, 8, 9], "second": {"min": 1, "max": 9}, "result": {"min": 2, "max": 10}, "order": "mixed"}},
        {"id": "table-of-6-down", "shape": "fact.add", "items": 9, "limits": {"tables": [6], "second": {"min": 1, "max": 9}, "result": {"min": 0, "max": 20}, "order": "down"}},
      ] },
      back: { instruction: "Write each fraction in the form it asks for.", template: "expressions-1x10", rows: [
        {"id": "to-mixed", "shape": "frac.to-mixed", "items": 3, "limits": {"bottom": {"min": 2, "max": 12}, "whole": {"min": 1, "max": 9}, "wholeAnswer": "allowed", "reduces": "allowed"}},
        {"id": "to-improper", "shape": "frac.to-improper", "items": 3, "limits": {"bottom": {"min": 2, "max": 12}, "whole": {"min": 1, "max": 9}}},
        {"id": "reduce", "shape": "frac.reduce", "items": 2, "limits": {"bottom": {"min": 4, "max": 60}, "factor": {"min": 2, "max": 12}}},
        {"id": "reduce-once", "shape": "frac.reduce-once", "items": 2, "limits": {"bottom": {"min": 4, "max": 60}, "factor": {"min": 2, "max": 12}}},
      ] },
    },
    {
      id: "division-facts", firstPage: 5,
      front: { instruction: "Divide.", template: "facts-2x10", rows: [
        {"id": "front-easy-tables", "shape": "div.fact", "items": 9, "limits": {"divisors": [2, 10], "quotient": {"min": 1, "max": 9}, "order": "mixed", "form": "line"}},
        {"id": "front-hundred", "shape": "div.fact", "items": 1, "limits": {"divisors": [10], "quotient": {"min": 10, "max": 10}, "order": "mixed", "form": "line"}},
        {"id": "front-threes-and-fours", "shape": "div.fact", "items": 10, "limits": {"divisors": [3, 4], "quotient": {"min": 1, "max": 10}, "order": "up", "form": "line"}},
      ] },
      back: { instruction: "Divide.", template: "facts-2x10", rows: [
        {"id": "back-three-digits", "shape": "div.long", "items": 20, "limits": {"dividendDigits": {"min": 3, "max": 3}, "dividend": {"min": 10, "max": 999}, "divisor": {"min": 2, "max": 9}, "quotient": {"min": 1, "max": 499}, "quotientDigits": {"min": 1, "max": 3}, "remainder": "none", "start": "either", "bringDownZero": "allowed", "zeroInside": "allowed", "zeroAtEnd": "allowed", "leftOver": {"min": 0, "max": 2}, "form": "line"}},
      ] },
    },
    {
      id: "division-brackets", firstPage: 7,
      front: { instruction: "Divide.", template: "brackets-2x6", rows: [
        {"id": "front-easy-tables", "shape": "div.fact", "items": 11, "limits": {"divisors": [2, 10], "quotient": {"min": 1, "max": 9}, "order": "mixed", "form": "bracket"}},
        {"id": "front-hundred", "shape": "div.fact", "items": 1, "limits": {"divisors": [10], "quotient": {"min": 10, "max": 10}, "order": "mixed", "form": "bracket"}},
      ] },
      back: { instruction: "Divide.", template: "brackets-2x6", rows: [
        {"id": "back-hundred", "shape": "div.fact", "items": 1, "limits": {"divisors": [10], "quotient": {"min": 10, "max": 10}, "order": "mixed", "form": "bracket"}},
        {"id": "back-hard-tables", "shape": "div.fact", "items": 11, "limits": {"divisors": [6, 7, 8, 9], "quotient": {"min": 2, "max": 9}, "order": "mixed", "form": "bracket"}},
      ] },
    },
    {
      id: "remainders-and-counts", firstPage: 9,
      front: { instruction: "Divide. Write 0 after R when nothing is left.", template: "remainders-1x10", rows: [
        {"id": "maybe-none-left", "shape": "div.remainder", "items": 10, "limits": {"dividend": {"min": 1, "max": 89}, "divisors": [2, 3, 4, 5, 6, 7, 8, 9], "quotient": {"min": 1, "max": 9}, "remainder": "any", "form": "line"}},
      ] },
      back: { instruction: "The step stays the same. Write the missing numbers.", template: "sequences-2x2", rows: [
        {"id": "count-up", "shape": "count.skip", "items": 2, "limits": {"step": {"min": 2, "max": 5}, "direction": "up", "start": {"min": 0, "max": 30}, "offStep": "never", "terms": {"min": 5, "max": 5}, "blanks": {"min": 1, "max": 3}, "places": {"min": 3, "max": 10}}},
        {"id": "count-down", "shape": "count.skip", "items": 2, "limits": {"step": {"min": 2, "max": 10}, "direction": "down", "start": {"min": 20, "max": 100}, "offStep": "never", "terms": {"min": 5, "max": 5}, "blanks": {"min": 2, "max": 3}, "places": {"min": 3, "max": 10}}},
      ] },
    },
    {
      id: "column-multiplication", firstPage: 11,
      front: { instruction: "Multiply. Start with the ones.", template: "columns-2x4", rows: [
        {"id": "no-carry", "shape": "mul.column", "items": 4, "limits": {"digits": {"min": 2, "max": 2}, "a": {"min": 11, "max": 43}, "b": {"min": 2, "max": 4}, "carries": {"min": 0, "max": 0}, "carryIntoTens": {"min": 0, "max": 0}, "carryIntoHundreds": {"min": 0, "max": 0}, "carryIntoThousands": {"min": 0, "max": 0}, "product": {"min": 10, "max": 99}, "zeroInProduct": "never", "wholeTens": "allowed"}},
        {"id": "one-carry", "shape": "mul.column", "items": 4, "limits": {"digits": {"min": 2, "max": 2}, "a": {"min": 12, "max": 49}, "b": {"min": 2, "max": 4}, "carries": {"min": 1, "max": 1}, "carryIntoTens": {"min": 0, "max": 8}, "carryIntoHundreds": {"min": 0, "max": 0}, "carryIntoThousands": {"min": 0, "max": 0}, "product": {"min": 10, "max": 99}, "zeroInProduct": "never", "wholeTens": "allowed"}},
      ] },
      back: { instruction: "Multiply. If you carry, write the number above the tens.", template: "columns-2x4", rows: [
        {"id": "one-carry-larger", "shape": "mul.column", "items": 4, "limits": {"digits": {"min": 2, "max": 2}, "a": {"min": 12, "max": 49}, "b": {"min": 2, "max": 8}, "carries": {"min": 1, "max": 1}, "carryIntoTens": {"min": 0, "max": 8}, "carryIntoHundreds": {"min": 0, "max": 0}, "carryIntoThousands": {"min": 0, "max": 0}, "product": {"min": 10, "max": 99}, "zeroInProduct": "never", "wholeTens": "allowed"}},
        {"id": "past-one-hundred", "shape": "mul.column", "items": 4, "limits": {"digits": {"min": 2, "max": 2}, "a": {"min": 21, "max": 98}, "b": {"min": 3, "max": 9}, "carries": {"min": 0, "max": 1}, "carryIntoTens": {"min": 0, "max": 8}, "carryIntoHundreds": {"min": 0, "max": 0}, "carryIntoThousands": {"min": 0, "max": 0}, "product": {"min": 100, "max": 999}, "zeroInProduct": "allowed", "wholeTens": "allowed"}},
      ] },
    },
    {
      id: "equal-groups", firstPage: 13,
      front: { instruction: "Each bar is one group. Find the total.", template: "figures-1x4", rows: [
        {"id": "two-or-three-bars", "shape": "figure.bar", "items": 2, "limits": {"groups": {"min": 2, "max": 3}, "size": {"min": 2, "max": 20}, "product": {"min": 4, "max": 60}}},
        {"id": "four-to-six-bars", "shape": "figure.bar", "items": 2, "limits": {"groups": {"min": 4, "max": 6}, "size": {"min": 2, "max": 25}, "product": {"min": 8, "max": 150}}},
      ] },
      back: { instruction: "Add the bars to find the total.", template: "figures-1x4", rows: [
        {"id": "larger-bars", "shape": "figure.bar", "items": 2, "limits": {"groups": {"min": 2, "max": 4}, "size": {"min": 10, "max": 50}, "product": {"min": 20, "max": 200}}},
        {"id": "five-or-six-bars", "shape": "figure.bar", "items": 2, "limits": {"groups": {"min": 5, "max": 6}, "size": {"min": 10, "max": 99}, "product": {"min": 50, "max": 594}}},
      ] },
    },
    {
      id: "story-problems", firstPage: 15,
      front: { instruction: "Read each story. Write the answer in the box.", template: "stories-1x3", rows: [
        {"id": "one-step", "shape": "story", "items": 3, "limits": {"questions": ["muffin-boxes", "half-of-them", "ribbon-cut"]}},
      ] },
      back: { instruction: "Use the work space. Write the answer in the box.", template: "stories-1x3", rows: [
        {"id": "two-steps", "shape": "story", "items": 3, "limits": {"questions": ["muffins-left", "juice-left", "toonie-savings", "nickels-to-pennies"]}},
      ] },
    },
  ],

} as const;

/** How many copies of the eight sheets the level has: 56 sheets, enough for a whole book of new sheets in level order. */
const COPIES = 7;
const idOf = (id: string, copy: number): string => (copy === 0 ? id : `${id}-${copy + 1}`);

/** Place value, the digit of each place: it takes the place of the second copy of the bar models. */
const placeSide = (rows: { id: string; items: number; zeros: number; zeroInOnes: string }[]) => ({
  instruction: "Write the digit of each place. A zero is 0.", template: "places-2x3",
  rows: rows.map(({ id, items, zeros, zeroInOnes }) => ({ id, shape: "place.value", items, limits: {
    digits: { min: 2, max: 2 }, number: { min: 10, max: 9999 }, zeros: { min: 0, max: zeros }, zeroInOnes, zeroInTens: "allowed", zeroInHundreds: "allowed",
  } })),
});
const PLACE_VALUES = {
  id: "place-values-2",
  front: placeSide([{ id: "two-digits-no-zero", items: 3, zeros: 0, zeroInOnes: "allowed" }, { id: "two-digits-end-zero", items: 3, zeros: 3, zeroInOnes: "only" }]),
  back: placeSide([{ id: "any-two-digits", items: 6, zeros: 3, zeroInOnes: "allowed" }]),
};
const REPLACED = "equal-groups-2";
const sheetIdOf = (id: string, copy: number): string => (idOf(id, copy) === REPLACED ? PLACE_VALUES.id : idOf(id, copy));

/**
 * The invented Level 3 snapshot: the eight sheets, then copies of them under new ids, each copy with its own topics. The
 * first copy keeps the ids of the eight sheets. The publish route and every test use this one snapshot, so the book holds
 * all five answer layouts: one area, a quotient and a remainder, a row of blanks, the digits of places and a quantity.
 */
export const FULL_BOOK_SNAPSHOT = {
  ...EIGHT_SHEETS,
  topics: Array.from({ length: COPIES }, (_, copy) => EIGHT_SHEETS.topics.map((topic, t) => ({
    ...topic, id: idOf(topic.id, copy), code: `3-${copy * EIGHT_SHEETS.topics.length + t + 1}`, sheets: topic.sheets.map((id) => sheetIdOf(id, copy)),
  }))).flat(),
  sheets: Array.from({ length: COPIES }, (_, copy) => EIGHT_SHEETS.sheets.map((sheet, i) => {
    const firstPage = 2 * (copy * EIGHT_SHEETS.sheets.length + i) + 1;
    return idOf(sheet.id, copy) === REPLACED ? { ...PLACE_VALUES, firstPage } : { ...sheet, id: idOf(sheet.id, copy), firstPage };
  })).flat(),
};

/** The sheets of a whole book of 9 days of 6 sheets. */
export const FULL_BOOK_SHEETS = 54;
const SHEETS_A_DAY = 6;
/** The first sheets of the level print again (attempt 2) for the first two days; the next sheets of the level are new. */
const REPEATS = 12;

/**
 * The book plan: 9 days of 6 sheets, the repeats first and then the new sheets, each part in level order, so it is a whole
 * book. `sheets` keeps the first sheets of the plan only: 2, 4 or 6 (one day), or whole days of 6.
 */
export function fullBookPlan(sheets = FULL_BOOK_SHEETS): PlannedBookSheet[] {
  const order = FULL_BOOK_SNAPSHOT.topics.flatMap((topic) => topic.sheets);
  const plan = order.slice(0, FULL_BOOK_SHEETS).map((sheetId, i): PlannedBookSheet => ({
    sheetId, attempt: i < REPEATS ? 2 : 1, startsDay: i % SHEETS_A_DAY === 0, day: Math.floor(i / SHEETS_A_DAY) + 1,
    reason: i < REPEATS ? "repeat" : "new",
  }));
  return plan.slice(0, sheets);
}
