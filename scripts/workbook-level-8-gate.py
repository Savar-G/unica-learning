"""Check a synthetic Level 8 atlas model against its approvals and print evidence."""

import argparse
import collections
from fractions import Fraction
from itertools import combinations
import json
from math import gcd, lcm, prod
from pathlib import Path
import re
import sys

NUMBER = re.compile(r"(?<![.\d])[−+-]?(?:\d+ +\d+/\d+|\d+[/⁄]\d+|\d+(?:\.\d+)?)(?![.\d])")
RAISED = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")
DISCRETE = re.compile(r"\b(apples?|books?|boxes?|cards?|children|counts?|cups?|digits?|hooks?|items?|pegs?|people|rivets?|screws?|students?|tickets?)\b", re.I)
COEFFICIENT = re.compile(
    r"(?<![\d./])(?:\(([−+-]?\d+[/⁄]\d+)\)|([−+-]?\d+(?:[/⁄.]\d+)?))"
    r"[^\S\n]*[a-z]{1,3}(?![a-z])(?:\^\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?(?:[^\S\n]*[/⁄]\s*(\d+))?", re.I
)
FRACTION_ANSWERS = re.compile(r"fraction(?:al)? (?:answers|solutions|values)|answers? (?:as|in|are) fractions?", re.I)
SYSTEM_ANSWER_SHAPES = ("system.linear", "system.compare", "word.two-speeds")
ALGEBRA_ANSWER_SHAPES = (*SYSTEM_ANSWER_SHAPES, "eq.linear-exact", "eq.literal", "eq.fraction")
MEASURE = r"(?:cm|mm|m|g|kg|L|litres?|liters?|hours?|minutes?)"
FRACTION_OPERAND = r"(?:[−-]?\d+\s+)?\d+[/⁄]\d+"
FRACTION_GROUP = re.compile(rf"\(({FRACTION_OPERAND})\s*([+−-])\s*({FRACTION_OPERAND})\)")
FRACTION_RIGHT_SIDE = re.compile(rf"=\s*({FRACTION_OPERAND})\s*([+−-])\s*({FRACTION_OPERAND})(?=\s*[,;]|\s*$)")
HYPHEN_MINUS = re.compile(r"(?:(?<=\d)|(?<=[(=]))\s*-\s*(?=\d|[a-z](?![a-z]))|(?:^|[\s(])-(?=[\d(]|[a-z](?:[ \t]*=|[+)]|[-−](?:\d|[a-z](?![a-z]))))|(?<=[\d)])\s+-\s+(?=[\d(])|(?<![a-z])[a-z]-(?=[\d(]|[a-z](?:[ \t]*=|[+)]))")
PLACEHOLDER = "Start with question 1. Then follow the next directions."
TASKS = {
    "system.linear": "solve", "eq.linear-exact": "solve",
    "poly.expand-product": "expand", "poly.expand-identity": "expand", "poly.distribute-monomial": "expand",
    "poly.factor-gcf": "factor", "poly.factor-common-bracket": "factor", "poly.factor-quadratic": "factor",
    "poly.factor-bracket-extended": "factor", "poly.factor-power-difference": "factor", "poly.factor-substitution": "factor",
}
RULING_DIRECTIONS = {
    **dict.fromkeys((192, 194, 204, 216, 218), "Read each problem. Show your work."),
    **dict.fromkeys((230, 238), "Simplify each product or power."),
    **dict.fromkeys((250, 256, 258), "Expand or divide as shown. Simplify each answer."),
}
PRACTICE_DIRECTIONS = {
    "alg.collect-terms": r"collect like terms|clear the denominators, then simplify",
    "alg.column-binomial": r"collect like terms",
    "alg.divide-monomials": r"divide|cancel matching|reduce coefficients",
    "alg.multiply-monomials": r"multiply|group matching letters|combine matching variables|simplify each product",
    "alg.power-monomials": r"power|raise the coefficient|raise the signed fraction",
    "alg.substitute-exact": r"put the given value in (?:brackets|parentheses)|work out each answer",
    "eq.linear-exact": r"solve for x|work out each answer",
    "eq.literal": r"solve for x",
    "poly.distribute-monomial": r"expand|distribute|multiply every term",
    "poly.divide-monomial": r"divide",
    "poly.expand-identity": r"expand|square rule",
    "poly.expand-product": r"expand|multiply each",
    "poly.factor-bracket-extended": r"factor|take out the (?:bracket|set of parentheses)",
    "poly.factor-common-bracket": r"factor|take out the (?:greatest common factor|(?:largest )?shared (?:bracket|power))",
    "poly.factor-gcf": r"factor|take out the greatest",
    "poly.factor-power-difference": r"factor|square difference|check each factor",
    "poly.factor-quadratic": r"factor",
    "poly.factor-substitution": r"factor",
    "system.linear": r"solve|eliminat|find .+ values|write .+ values|subtract the equations|match .+ coefficient|"
                     r"remove .+letter|put .+ into .+ equation|rearrange or clear|use the equation that already gives one letter",
}
LOCAL_TASKS = {
    "poly.factoring-coefficients": r"^(?:find the middle coefficient|complete the factors|complete the square|"
                                   r"take out the common (?:bracket|factor)|factor completely)\b",
    "story": r"\b(?:how many|how much|find the (?:amount|number|price)|what is .+ price|write an equation and solve)\b",
    "word.count-and-total": r"\bhow many of each are there\?",
    "word.expression": r"\bwrite the .+ as an expression in x\.",
    "word.factored-measure": r"\bfactor (?:its|the) (?:(?:total|remaining|difference in) )?(?:area|volume)|\bfind its (?:side length|width|length|height)\b",
    "word.monomial-measure": r"\bwrite its (?:area|volume) .+ as one monomial\.",
    "word.one-equation": r"\bwhat is x\?",
    "word.perimeter": r"\bsimplify its perimeter|\bwrite a simplified expression for its perimeter",
    "word.polynomial-measure": r"\b(?:write .+ (?:area|volume|difference).+ (?:expression|polynomial)|expand .+ (?:area|volume|difference))\b",
    "word.polynomial-quotient": r"\bwrite .+ as a simplified expression\.",
    "word.reversed-digits": r"\bwhat are the original tens and ones digits\?",
    "word.sentence-equation": r"\b(?:(?:what is|find) (?:the number|x)|solve .+ for x)\b",
    "word.three-quantities": r"\bfind each item.s weight\.",
    "word.two-equations": r"\b(?:how many|what was|what is|find (?:each item.s weight|the weight of each|the (?:original )?weights of|(?:the (?:original )?|last year.s )counts))\b",
    "word.two-speeds": r"\bhow long (?:do they spend )?at each speed\?",
}
MIXED_ALGEBRA_TASKS = {
    230: {"alg.multiply-monomials", "alg.power-monomials"},
    238: {"alg.multiply-monomials", "alg.power-monomials"},
    250: {"alg.divide-monomials", "poly.distribute-monomial"},
    256: {"poly.distribute-monomial", "poly.divide-monomial"},
    258: {"alg.divide-monomials", "poly.distribute-monomial", "poly.divide-monomial"},
}
MIXED_STORY_TASKS = {
    "story": (r"(?:how many|find the number).*?(?:[.?]|$)", r"write (?:an|one) equation and solve"),
    "word.one-equation": (r"what is x\?",),
    "word.expression": (r"write the .+ as an expression in x\.",),
    "word.count-and-total": (r"how many of each are there\?",),
    "word.two-equations": (r"write an equation for each mix.*find the weight of each kind in grams\.",),
    "word.reversed-digits": (r"what are the original tens and ones digits\?",),
    "word.two-speeds": (r"how long (?:do they spend )?at each speed\?",),
}
MIXED_STORY_PAGE_TASKS = {
    192: {"word.one-equation", "story"},
    194: {"story", "word.expression"},
    204: {"word.count-and-total", "word.two-equations"},
    216: {"word.two-equations", "word.reversed-digits"},
    218: {"word.reversed-digits", "word.two-speeds"},
}
RULES = tuple(f"R{i}" for i in range(1, 9))
STORY_SOLUTION_ROWS = "example-book-stories-1x3"
_R8_FAMILIES = {
    ("centre", "center"): ("s",), ("centred", "centered"): (), ("centring", "centering"): (),
    ("colour", "color"): ("s", "ed", "ing", "ful", "less"), ("favourite", "favorite"): ("s",),
    ("neighbour", "neighbor"): ("s", "hood", "hoods"), ("flavour", "flavor"): ("s", "ed"), ("honour", "honor"): ("s",),
    ("harbour", "harbor"): ("s",), ("behaviour", "behavior"): ("s",), ("odour", "odor"): ("s",), ("rumour", "rumor"): ("s",),
    ("armour", "armor"): (), ("labour", "labor"): (), ("vapour", "vapor"): ("s",), ("theatre", "theater"): ("s",),
    ("fibre", "fiber"): ("s",), ("grey", "gray"): ("s", "ish"), ("savoury", "savory"): (),
    ("labelled", "labeled"): (), ("labelling", "labeling"): (), ("travelled", "traveled"): (), ("travelling", "traveling"): (),
    ("traveller", "traveler"): ("s",), ("cancelled", "canceled"): (), ("cancelling", "canceling"): (),
    ("modelled", "modeled"): (), ("modelling", "modeling"): (), ("levelled", "leveled"): (), ("fuelled", "fueled"): (),
    ("totalled", "totaled"): (), ("jewellery", "jewelry"): (), ("catalogue", "catalog"): ("s",),
    ("doughnut", "donut"): ("s",), ("pyjamas", "pajamas"): (), ("mould", "mold"): ("s", "y"),
}
R8_PAIRS = tuple(sorted({
    *((ca + end, us + end) for (ca, us), ends in _R8_FAMILIES.items() for end in ("", *ends)),
    *((pre + base + end, pre + base[:-2] + "er" + end) for base in ("metre", "litre")
      for pre in ("", "centi", "milli", "kilo", "deci") for end in ("", "s")),
}))
R8_EXPECTED = {"US": {ca: us for ca, us in R8_PAIRS}, "CA": {us: ca for ca, us in R8_PAIRS}}
R8_WORD = re.compile(r"[^\W\d_]+")
R8_DEVICE = {"meter", "meters"}
R8_UNIT_BEFORE = re.compile(r"(?:\d[\d.,/⁄]*|\b(?:square|cubic|per|a|one|each))\s*$", re.I)
R8_UNIT_AFTER = re.compile(r"^\s*(?:long|wide|tall|high|deep|away|apart|of|per|each)\b", re.I)


def r8_expected(region, text, match):
    """The spelling this region expects for one word, or None. Proper names mid-sentence and a meter that is a device stay."""
    word = match[0]
    expected = R8_EXPECTED.get(region, {}).get(word.lower())
    if expected is None:
        return None
    before = text[:match.start()].rstrip()
    if word[0].isupper() and not word.isupper() and before and not re.search(r"[.?!:][\"”’)]?$", before):
        return None
    if word.lower() in R8_DEVICE and not R8_UNIT_BEFORE.search(text[:match.start()]) and not R8_UNIT_AFTER.match(text[match.end():]):
        return None
    return expected


SHARED_TERMINOLOGY = {"bracket": "expression in parentheses", "brackets": "parentheses"}


def regional_hits(region, text):
    return [(m[0], want) for m in R8_WORD.finditer(text)
            if (want := SHARED_TERMINOLOGY.get(m[0].lower()) or r8_expected(region, text, m))]


def to_source_spelling(text):
    def swap(match):
        word, spelled = match[0], r8_expected("CA", text, match)
        if spelled is None:
            return word
        return spelled.upper() if len(word) > 1 and word.isupper() else spelled[0].upper() + spelled[1:] if word[0].isupper() else spelled
    return R8_WORD.sub(swap, text)


def source_spelling_page(page):
    """R1-R7 read one spelling; R8 audits the printed spelling separately."""
    if page["region"] == "CA":
        return page
    local = lambda value: to_source_spelling(value) if isinstance(value, str) else value
    def deep(value):
        if isinstance(value, str):
            return local(value)
        if isinstance(value, list):
            return [deep(v) for v in value]
        if isinstance(value, dict):
            return {k: (v if k in ("region", "rowId", "shape", "fixedBookKey", "template", "sheet", "topic", "id", "role") else deep(v)) for k, v in value.items()}
        return value
    return {**deep(page), "region": page["region"]}


def regional_texts(page):
    texts = [("title", page.get("title", "")), ("instruction", page.get("instruction", ""))]
    texts += [(f"printed {entry['role']}", entry["text"]) for entry in page.get("printedText", [])]
    for item in page["items"]:
        for part in item.get("answer", []):
            if part.get("unit"):
                texts.append((f"answer unit {item['number']}", part["unit"]))
    return texts

SIZE_FIELDS = ("largestInput", "commonDenominator", "integerCoefficient", "fractionalCoefficientDenominator")


def exact(text):
    value = text.replace("−", "-").replace("⁄", "/")
    if " " in value:
        whole, rest = value.split()
        return Fraction(whole) + (-1 if whole.startswith("-") else 1) * Fraction(rest)
    return Fraction(value)


def quantities(text):
    value = re.sub(r"[⁰¹²³⁴⁵⁶⁷⁸⁹]+", lambda m: "^" + m[0].translate(RAISED), text)
    tokens = [match[0] for match in NUMBER.finditer(value)]
    return [(token, exact(token)) for token in tokens if not token.endswith("/0")]


def starter(text, numbers, shape=None):
    text = re.sub(r"^(?:Complete the square|Find the middle coefficient|Complete the factors|Factor completely|"
                  r"Take out the common bracket and factor completely)\.\s+", "", text)
    if shape == "eq.literal":
        left = re.sub(r"\s+", "", text.replace("−", "-")).split("=", 1)[0]
        term = re.match(r"^((?:\d+)?[a-z](?:[/⁄]\d+)?)", left)
        if term:
            return term[1]
    group = re.match(r"\s*(\([^()]+\))", text)
    if group:
        return re.sub(r"\s+", "", group[1].replace("−", "-"))
    if shape and shape.startswith(("alg.", "eq.", "poly.", "system.")):
        term = re.match(r"^([−+-]?\s*(?:\d+(?:[/⁄]\d+)?\s*)?(?:[a-z](?:\^\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?)+(?:[/⁄]\d+)?)(?![a-z])", text)
        if term:
            return re.sub(r"\s+", "", term[1].replace("−", "-"))
    return str(numbers[0][1]) if numbers else None


def literal_equation_key(item):
    if item["shape"] != "eq.literal":
        return None
    question = item.get("question") or {}
    equation = question.get("equation")
    if not isinstance(equation, str):
        equation = item["prompt"].split(",", 1)[0]
    sides = re.sub(r"\s+", "", equation.replace("−", "-").replace("⁄", "/")).split("=")
    return tuple(sorted(sides)) if len(sides) == 2 else None


def square_task_signature(item):
    question = item.get("question") or {}
    if item["shape"] != "poly.factoring-coefficients" or question.get("method") != "square":
        return None
    sides = question["expression"].replace("−", "-").replace(" ", "").split("=")
    if len(sides) != 2:
        return None
    first, second = sides
    binomial_pattern = r"\(([a-lo-z])([+-])(n|\d+)\)\^2"
    binomial = re.fullmatch(binomial_pattern, second)
    if binomial is None:
        binomial = re.fullmatch(binomial_pattern, first)
        first = second
    if binomial is None:
        return None
    letter, sign, offset = binomial.groups()
    terms = {term.lstrip("+") for term in re.findall(r"[+-]?[^+-]+", first)}
    if len(terms) != 3:
        return None
    if f"{letter}^2" not in terms:
        return None
    middle = next((term for term in terms if term.endswith(letter)), "")
    constant = next((term for term in terms if term not in (middle, f"{letter}^2")), "")
    if middle.startswith("-") != (sign == "-"):
        return None
    if middle.lstrip("-") == "m" + letter and constant.isdigit() and offset == "n":
        return "constant", sign, int(constant)
    if constant == "m" and middle.lstrip("-")[:-1].isdigit() and offset == "n":
        return "middle", sign, int(middle.lstrip("-")[:-1])
    if constant == "n" and middle.lstrip("-") == "m" + letter and offset.isdigit():
        return "binomial", sign, int(offset)
    return None


def two_letter_sum_square_key(item):
    if item["shape"] != "poly.expand-identity":
        return None
    expression = (item.get("question") or {}).get("expression", item["prompt"].split("=", 1)[0])
    square = re.fullmatch(r"\((\d*)([a-z])(?:\^(\d+))?\+(\d*)([a-z])(?:\^(\d+))?\)\^2",
                          re.sub(r"\s+", "", expression))
    if not square or square[2] == square[5]:
        return None
    return tuple(sorted(((int(square[1] or "1"), int(square[3] or "1")),
                         (int(square[4] or "1"), int(square[6] or "1")))))


def square_of_sum_sheet_issues(front, back):
    items = front["items"] + back["items"]
    if [len(front["items"]), len(back["items"])] != [3, 3]:
        yield "R2", "approved square practice count", [len(front["items"]), len(back["items"])], [3, 3], "Use exactly three scored questions on each side."
    if not back["items"] or "review" not in (back["items"][0].get("rowId") or "") or back["solution"]:
        yield "R2", "square recall first", back["solution"], [], "Start the back with the short recall and omit an example panel."
    models = solution_problems(front)
    if (len(models) != 1 or not front.get("fixedSolution") or
            not any("Square both terms" in line for line in front["solution"]) or
            not any("Add twice their product" in line for line in front["solution"])):
        yield "R2", "fixed square-of-a-sum formula", front["solution"], None, "Show both squares and twice their product in the fixed front Solution."
    keys = [two_letter_sum_square_key(item) for item in models + items]
    if None in keys:
        yield "R2", "square of a positive two-letter sum", [item["prompt"] for item in models + items], None, "Every prompt must use the same prescribed formula."
    present = [key for key in keys if key is not None]
    if len(present) != len(set(present)):
        yield "R1", "square sums equivalent across both faces", [item["prompt"] for item in models + items], None, "Renaming letters or swapping the two terms leaves the same square."


def factoring_polynomial_key(item):
    question = item.get("question") or {}
    shape = item["shape"]
    if shape in ("poly.factor-quadratic", "poly.factor-monic"):
        raw = question.get("polynomial")
    elif shape == "poly.factor-power-difference" or shape == "poly.factoring-coefficients" and question.get("method") == "quadratic":
        raw = question.get("expression")
    else:
        return None
    if not isinstance(raw, str):
        return None
    polynomial = re.sub(r"\s", "", raw.replace("−", "-"))
    written = re.findall(r"[+-]?[^+-]+", polynomial)
    if len(written) < 2 or "".join(written) != polynomial:
        return None
    variables = {letter: str(i) for i, letter in enumerate(sorted(set(re.findall("[a-z]", polynomial))))}
    terms = []
    for term in written:
        match = re.fullmatch(r"([+-]?)(\d*)((?:[a-z](?:\^\d+)?)*)", term)
        if not match:
            return None
        sign, size, letters = match.groups()
        monomial = tuple(sorted((variables[letter], int(power or 1)) for letter, power in re.findall(r"([a-z])(?:\^(\d+))?", letters)))
        terms.append((monomial, (-1 if sign == "-" else 1) * int(size or 1)))
    return tuple(sorted(terms))


def progression(values):
    amounts = list(values)
    if any(a != b and b - a == c - b for a, b, c in zip(amounts, amounts[1:], amounts[2:])):
        return True
    ordered = sorted(set(amounts))
    if len(ordered) < 3:
        return False
    return len({b - a for a, b in zip(ordered, ordered[1:])}) == 1


TWO_QUANTITY_FORMS = {
    r"^Mix A .+ Two copies of mix B": "two copies of a mix",
    r"^Mix A .+ Mix B weighs": "compare mix weights",
    r"^Mix A .+ (?:Mixes )?A and B together": "combined mix weights",
    r"^\d+ .+ weigh": "two mixes",
    r"^There are .+\. There are \d+ more\b": "total and difference",
    r"^There are .+ Each .+ pairs with one .+, and .+ are left over": "pair opposite kinds to expose a difference",
    r"^There are .+ After donating": "equal counts after a donation",
    r"^A .+ and its .+ With one .+ left": "container with a stated remaining fraction",
    r"^A .+ and its": "container and remaining contents",
    r"^A club has": "percentage donation",
    r"^A shop has .+ displays .+ in storage": "percentage kept and remaining stock",
    r"^A stall sold .+ (more|fewer) items this year": "percent change with a difference in total",
    r"^A stall sold": "year-to-year percentage change",
    r"^The .+ items in all\. Remove .+ counts match": "separate removals to make equal",
    r"^The .+ items in all\. Add .+ twice as many": "addition before a double comparison",
    r"^The .+ and .+ held": "move to make equal",
    r"^(?:Two orders|The same bunch of .+ was priced at two shops)": "same amounts at two prices",
    r"^There are .+ as many": "total and ratio",
    r"^There are .+ Divide the .+ into .+ equal groups": "match one equal group",
    r"^There are .+ For every": "compare counts in fixed groups",
    r"^There were .+ as many": "ratio before delivery",
    r"^There are .+ times the number": "total and scaled difference",
    r"^There are .+ Put .+ This leaves": "assign groups with extras",
    r"^There are .+ To put .+ you need .+ more": "assign groups with a shortfall",
}


def story_template(item):
    value = item.get("question")
    question = value if isinstance(value, dict) else {}
    if item["shape"] == "word.monomial-measure":
        form = "prism" if "height" in question else "cube" if "edge" in question else "square" if "side" in question else "rectangle"
        return item["shape"], form
    if item["shape"] == "word.perimeter":
        return item["shape"], question.get("form") or "rectangle"
    if item["shape"] == "word.two-equations":
        return item["shape"], next((form for pattern, form in TWO_QUANTITY_FORMS.items() if re.search(pattern, item["prompt"])), "")
    if item["shape"] == "word.count-and-total":
        return item["shape"], question.get("form") or ("weight totals" if "firstWeight" in question else "price totals")
    if item["shape"] == "word.reversed-digits":
        return item["shape"], "sum of both numbers" if question.get("combinedTotal") else "sum of digits"
    if item["shape"] == "word.two-speeds":
        return item["shape"], "total distance from a route marker" if question.get("markerDistance") else "given total distance"
    if item["shape"] == "word.one-equation":
        operation, change = question.get("operation"), question.get("change", 0)
        return item["shape"], (question.get("presentation") or (f"{operation} then adjust" if operation and change else
                               operation or ("add" if change >= 0 else "subtract")))
    if item["shape"] == "word.expression":
        return item["shape"], question.get("presentation") or "given relative to the previous group"
    if item["shape"] == "word.sentence-equation":
        sentence = question.get("sentence") or item["prompt"]
        form = "literal equation" if sentence.startswith("Solve ") else (
            "multiply then adjust" if sentence.startswith("Multiply ") else
            "adjust first then multiply" if sentence.startswith(("Add ", "Subtract ")) else "the number on both sides")
        return item["shape"], form
    if item["shape"] == "story":
        return (item["shape"], str(question.get("phrasing", "")))
    if item["shape"] in {"word.polynomial-measure", "word.factored-measure"} and question.get("presentation"):
        return item["shape"], question["presentation"]
    return (item["shape"], str(question.get("kind") or question.get("form") or question.get("templateId") or ""))


def story_cast(item):
    value = item.get("question")
    question = value if isinstance(value, dict) else {}
    cast = [question.get(key) for key in ("setting", "place", "first", "second", "actor", "actors", "names", "scenario", "scenarioId", "route", "object", "items")]
    named = [json.dumps(value, sort_keys=True) for value in cast if value]
    if named:
        return tuple(named)
    opening = item["prompt"].split(",", 1)[0].split(".", 1)[0]
    return (NUMBER.sub("#", opening.lower()),)


RELATIONAL_STORY_PAGES = {
    59: ({"total and difference", "pair opposite kinds to expose a difference"}, None),
    60: ({"equal counts after a donation", "two mixes"}, "equal counts after a donation"),
    99: ({"move to make equal", "separate removals to make equal"}, None),
    100: ({"addition before a double comparison", "same amounts at two prices"}, "addition before a double comparison"),
    119: ({"total and ratio", "match one equal group"}, None),
    120: ({"compare counts in fixed groups", "ratio before delivery"}, "compare counts in fixed groups"),
    139: ({"total and scaled difference", "assign groups with extras"}, None),
    140: ({"assign groups with a shortfall", "two mixes"}, "assign groups with a shortfall"),
}

GEOMETRY_STORY_PAGES = {
    239: (("word.monomial-measure", "rectangle"), ("word.monomial-measure", "square"), ("word.monomial-measure", "prism")),
    240: (("word.monomial-measure", "square"), ("word.monomial-measure", "cube")),
    259: (("word.polynomial-quotient", "rectangle"), ("word.polynomial-quotient", "rectangle-length")),
    260: (("word.polynomial-quotient", "rectangle"), ("word.polynomial-quotient", "sharing"), ("word.polynomial-quotient", "packing")),
    279: (("word.polynomial-measure", "rectangle"), ("word.polynomial-measure", "rectangle")),
    280: (("word.polynomial-measure", "rectangle"), ("word.polynomial-measure", "box")),
    299: (("word.polynomial-measure", "square"), ("word.polynomial-measure", "square")),
    300: (("word.polynomial-measure", "square"), ("word.polynomial-measure", "difference")),
    319: (("word.polynomial-quotient", "rectangle"), ("word.polynomial-quotient", "rectangle-length")),
    320: (("word.polynomial-quotient", "strip-width"), ("word.factored-measure", "square-side")),
    339: (("word.factored-measure", "factor-area"), ("word.factored-measure", "factor-area")),
    340: (("word.factored-measure", "factor-area"), ("word.factored-measure", "rectangle-width")),
    359: (("word.factored-measure", "rectangle-width"), ("word.factored-measure", "rectangle-width")),
    360: (("word.factored-measure", "factor-area"), ("word.factored-measure", "factor-area")),
    379: (("word.factored-measure", "bracket-area"), ("word.factored-measure", "bracket-area")),
    380: (("word.factored-measure", "bracket-area"), ("word.factored-measure", "bracket-volume")),
    399: (("word.factored-measure", "substitution-area"), ("word.factored-measure", "substitution-area")),
    400: (("word.factored-measure", "substitution-area"), ("word.factored-measure", "fourth-area")),
}

FIRST_TEACHING_MODELS = frozenset((
    5, 7, 13, 15, 17, 27, 29, 31, 47, 55, 67, 79, 85, 87, 99, 105, 107, 109, 119, 125, 127, 129, 139,
    141, 145, 149, 151, 153, 155, 157, 161, 165, 167, 171, 175, 177, 179, 189, 193, 205, 209, 211, 213,
    261, 265, 267, 269, 273, 275, 285, 287, 289, 291, 293, 295,
    223, 225, 227, 231, 233, 235, 245, 247, 251, 253,
    315, 325, 327, 329, 331, 333, 345, 347, 353, 355, 359, 363, 365, 369, 371, 373, 375,
    385, 387, 389, 391, 393, 395,
))

EQUATION_AND_STORY_STEPS = {
    181: ("literal isolate", None), 182: ("literal isolate", "literal isolate"),
    183: ("numeric division", None), 184: ("fraction equation", "literal isolate"),
    185: ("literal two steps", None), 186: ("literal two steps", "literal divide"),
    187: ("number sentence", None), 188: ("number on both sides", "literal sentence"),
    189: ("fractional number puzzle", None), 190: ("fractional number puzzle", "two-step puzzle"),
    191: ("one unknown", None), 192: ("one unknown", "fractional number puzzle"),
    193: ("relative expression", None), 194: ("relative expression", "one unknown"),
    195: ("sum and difference", None), 196: ("sum and difference", "relative expression"),
    197: ("transfer", None), 198: ("transfer", "sum and difference"),
    199: ("one unknown", None, "share with leftovers"), 200: ("share with leftovers", "one unknown"),
    201: ("count and weight", None), 202: ("count and weight", "count and weight"),
    203: ("mixture weights", None), 204: ("mixture weights", "count and weight"),
    205: ("sum and difference", None), 206: ("sum and difference", "mixture weights"),
    207: ("sum and difference", None), 208: ("sum and difference", "sum and difference"),
    209: ("container contents", None), 210: ("container contents", "sum and difference"),
    211: ("percent allocation", None), 212: ("percent allocation", "container contents"),
    213: ("change in percent", None), 214: ("change in percent", "percent allocation"),
    215: ("reverse digits", None), 216: ("reverse digits", "change in percent"),
    217: ("distance and speeds", None), 218: ("distance and speeds", "reverse digits"),
    219: ("count and weight", None), 220: ("distance and speeds", "count and weight"),
}

EARLY_REVIEW_STEPS = {
    1: ("one letter", None), 2: ("one letter", "one letter"), 3: ("one letter", None), 4: ("one letter", "one letter"),
    5: ("two letters", None), 6: ("two letters", "one letter"), 7: ("fraction terms", None),
    8: ("fraction terms", "two letters"), 9: ("mixed terms", None), 10: ("mixed terms", "fraction terms"),
    11: ("column brackets", None), 12: ("column brackets", "mixed terms"),
    13: ("inline brackets", None), 14: ("inline brackets", "column brackets"),
    15: ("distribute and collect", None), 16: ("distribute and collect", "inline brackets"),
    17: ("clear fractions and collect", None), 18: ("clear fractions and collect", "distribute and collect"),
    19: ("perimeter", None), 20: ("perimeter", "perimeter"),
    21: ("substitute a negative", None), 22: ("substitute a negative", "substitute a negative"),
    23: ("substitute in a square", None), 24: ("substitute in a square", "substitute a negative"),
    25: ("x on both sides", None), 26: ("x on both sides", "substitute in a square"),
    27: ("expand brackets first", None), 28: ("expand brackets first", "x on both sides"),
    29: ("one fraction term", None), 30: ("one fraction term", "expand brackets first"),
    31: ("fraction expressions on one side", None), 32: ("fraction expressions on one side", "one fraction term"),
    33: ("fraction expressions on both sides", None),
    34: ("fraction expressions on both sides", "fraction expressions on one side"),
    35: ("fraction coefficients", None), 36: ("fraction coefficients", "fraction expressions on both sides"),
    37: ("mixed fraction equations", None), 38: ("mixed fraction equations", "fraction coefficients"),
    39: ("one-step puzzle", None), 40: ("fraction puzzle", "one-step puzzle"),
}


def early_review_method(item):
    shape = item["shape"]
    prompt = item["prompt"]
    question = item.get("question") or {}
    if shape == "alg.collect-terms":
        if "(" in prompt:
            if re.match(r"\d+\s*\(", prompt):
                return "clear fractions and collect" if re.search(r"[/⁄]", prompt) else "distribute and collect"
            return "inline brackets"
        if re.search(r"[/⁄]", prompt):
            return "fraction terms"
        return "one letter" if len(set(re.findall(r"[a-z]", prompt))) == 1 else "two letters"
    if shape == "alg.column-binomial":
        return "column brackets"
    if shape == "word.perimeter":
        return "perimeter"
    if shape == "alg.substitute-exact" and re.search(r"=\s*[−-]\d", prompt):
        return "substitute in a square" if "^2" in prompt or "²" in prompt else "substitute a negative"
    if shape == "word.one-equation":
        if question.get("operation") == "divide":
            return "fraction puzzle"
        if not question.get("operation") or not question.get("change"):
            return "one-step puzzle"
    if shape == "eq.linear-exact":
        left, _, right = question.get("equation", "").partition("=")
        fraction = re.compile(r"[/⁄]")
        if re.search(r"\(\s*[1-9]\d*[/⁄]\d+\s*\)\s*x", left) and re.search(r"\(\s*[1-9]\d*[/⁄]\d+\s*\)\s*x", right):
            return "fraction coefficients"
        if fraction.search(left) and fraction.search(right):
            return "fraction expressions on both sides"
        if len(fraction.findall(left + right)) == 1 and not re.search(r"\)\s*[/⁄]", left + right):
            return "one fraction term"
        if fraction.search(left + right):
            return "fraction expressions on one side"
        if "(" in left + right:
            return "expand brackets first"
        if "x" in left and "x" in right:
            return "x on both sides"
    return None


def early_review_ladder_issue(page):
    number = page["page"]
    expected, review = EARLY_REVIEW_STEPS[number]
    items = page["items"]
    observed = [early_review_method(item) for item in items]
    if review is not None:
        allowed = {"one letter", "two letters", "fraction terms"} if review == "mixed terms" else {review}
        if not observed or observed[0] not in allowed:
            return "Keep the prescribed earlier review as the first question."
    if expected == "mixed terms":
        kinds = {(len(set(re.findall(r"[a-z]", item["prompt"]))), bool(re.search(r"[/⁄]", item["prompt"]))) for item in items}
        if {item["shape"] for item in items} != {"alg.collect-terms"} or kinds != {(1, False), (1, True), (2, False), (2, True)}:
            return "Use one-letter and two-letter expressions with whole and fractional coefficients."
        return None
    practice = observed if review is None else observed[1:]
    if expected == "mixed fraction equations":
        types = {"one fraction term", "fraction expressions on one side", "fraction expressions on both sides", "fraction coefficients"}
        if (not practice or any(kind not in types for kind in practice) or
                (number == 37 and set(practice) != types) or (number == 38 and len(set(practice)) < 3)):
            return "Revisit the fraction-equation methods and keep the back's earlier review first."
        return None
    if not practice or any(kind != expected for kind in practice):
        return f"Use {expected} on every practice row."
    if number in (11, 13):
        signs = {match[1] for item in items if (match := re.search(r"\)\s*([+−-])\s*\(", item["prompt"]))}
        if len(signs) < 2:
            return "Include both adding and subtracting bracketed expressions."
    return None


def equation_and_story_method(item):
    shape = item["shape"]
    question = item.get("question") or {}
    prompt = item["prompt"]
    if shape == "eq.literal":
        left, _, right = question.get("equation", "").partition("=")
        term = left if "x" in left else right
        if re.fullmatch(r"x[/⁄]\d+", term):
            return "literal divide"
        if re.match(r"[2-9]x[+-]", term):
            return "literal two steps"
        if re.match(r"x[+-]", term):
            return "literal isolate"
    if shape == "eq.linear-exact":
        if re.fullmatch(r"x\s*[/⁄]\s*\d+\s*=\s*[−+-]?\d+", question.get("equation", "")):
            return "numeric division"
        if re.search(r"[/⁄]", prompt):
            return "fraction equation"
    if shape == "word.sentence-equation":
        if prompt.startswith("Solve "):
            return "literal sentence"
        return "number on both sides" if "the same number" in prompt else "number sentence"
    if shape == "word.one-equation":
        return "fractional number puzzle" if question.get("operation") == "divide" else "two-step puzzle"
    if shape == "word.expression":
        return "relative expression"
    if shape == "story":
        givens = {value["name"] for value in question.get("slots", [])}
        if {"total", "gap"} <= givens:
            return "sum and difference"
        if {"total", "moved"} <= givens:
            return "transfer"
        if {"small", "large", "extra", "short"} <= givens:
            return "share with leftovers"
        if {"count", "groups"} <= givens or {"total", "base", "groups"} <= givens:
            return "one unknown"
    if shape == "word.count-and-total" and {"count", "total", "firstWeight", "secondWeight"} <= question.keys():
        return "count and weight"
    if shape == "word.two-equations":
        if mixture_rows(item):
            return "mixture weights"
        form = story_template(item)[1]
        if form in {"total and difference", "pair opposite kinds to expose a difference", "equal counts after a donation"}:
            return "sum and difference"
        if form.startswith("container"):
            return "container contents"
        if form in {"percentage donation", "percentage kept and remaining stock"}:
            return "percent allocation"
        if form in {"year-to-year percentage change", "percent change with a difference in total"}:
            return "change in percent"
    if shape == "word.reversed-digits":
        return "reverse digits"
    if shape == "word.two-speeds":
        return "distance and speeds"
    return None


def bridge_row(page):
    """The final row of a step that bridges to the next step's method shown by the side's own fixed Solution."""
    step = EQUATION_AND_STORY_STEPS.get(page["page"], ())
    items = page.get("items", [])
    if len(step) < 3 or len(items) < 2 or equation_and_story_method(items[-1]) != step[2] or not page.get("fixedSolution"):
        return None
    shown = {equation_and_story_method(problem) for problem in solution_problems(page)}
    return items[-1] if step[2] in shown else None


def equation_story_ladder_issue(page):
    practice, review, *bridge = EQUATION_AND_STORY_STEPS[page["page"]]
    actual = [equation_and_story_method(item) for item in page["items"]]
    if review is not None:
        if not actual or actual[0] != review:
            return "The earlier skill must be the first question."
        actual = actual[1:]
    if bridge and len(actual) > 1 and actual[-1] == bridge[0]:
        if not bridge_row(page):
            return f"A final {bridge[0]} row bridges only to a fixed Solution of that method on the same side."
        actual = actual[:-1]
    if not actual or any(method != practice for method in actual):
        return f"Use the prescribed {practice} method on every practice row."
    return None


NAMED_UNKNOWN = "Let x be "
WORKED_EQUATION = re.compile(r"^[0-9x+\-−×÷/(). =,so]+$")


def written_value(text, x):
    """Evaluate one written side in x (numbers, x, + − × ÷ /, brackets, a number before x or a bracket), or None."""
    tokens = re.findall(r"\d+|[x+\-*/()]", text.replace("−", "-").replace("×", "*").replace("÷", "/").replace(" ", ""))
    if "".join(tokens) != text.replace("−", "-").replace("×", "*").replace("÷", "/").replace(" ", "") or not tokens:
        return None
    at = 0

    def factor():
        nonlocal at
        token = tokens[at] if at < len(tokens) else None
        at += 1
        if token == "-":
            return -factor()
        if token == "(":
            value = total()
            if at >= len(tokens) or tokens[at] != ")":
                raise ValueError("unclosed bracket")
            at += 1
            return value
        if token == "x":
            return x
        if token is not None and token.isdigit():
            number = Fraction(int(token))
            return number * factor() if at < len(tokens) and tokens[at] in ("x", "(") else number
        raise ValueError("unexpected token")

    def product():
        nonlocal at
        value = factor()
        while at < len(tokens) and tokens[at] in ("*", "/"):
            operator = tokens[at]
            at += 1
            value = value * factor() if operator == "*" else value / factor()
        return value

    def total():
        nonlocal at
        value = product()
        while at < len(tokens) and tokens[at] in ("+", "-"):
            operator = tokens[at]
            at += 1
            value = value + product() if operator == "+" else value - product()
        return value

    try:
        value = total()
    except (ValueError, ZeroDivisionError):
        return None
    return value if at == len(tokens) else None


def story_solution_issue(page):
    """A story Solution names x with the story's unit and writes one true equation from its givens, ending with x."""
    problems = [problem for problem in solution_problems(page) if problem.get("shape") == "story"]
    if not problems:
        return None
    lines = page.get("solution", [])
    problem = problems[0]
    answer = (problem.get("answer") or [{}])[0]
    try:
        x = Fraction(answer.get("value", ""))
    except (ValueError, ZeroDivisionError):
        return "The story Solution has no numeric answer."
    unit = answer.get("unit", "")
    start = next((i for i, line in enumerate(lines) if line.startswith(NAMED_UNKNOWN)), None)
    if start is None:
        return "The story Solution must name the unknown with 'Let x be ...'."
    named, rest = lines[start], lines[start + 1:]
    while rest and not WORKED_EQUATION.fullmatch(rest[0]):
        named, rest = f"{named} {rest[0]}", rest[1:]
    stems = {unit, unit.rstrip("s"), unit[:-2] if unit.endswith("es") else unit}
    if not unit or not any(re.search(rf"\b{re.escape(stem)}", named) for stem in stems if stem):
        return f"The unknown must be a number of {unit or 'the answer unit'}."
    if not rest or rest[-1] != f"{answer.get('value')} {unit}":
        return "The story Solution must end with the answer and its unit."
    equations = [sides.split(" = ") for line in rest[:-1] for sides in re.split(r", (?:so )?", line)]
    if not equations or any(len(sides) < 2 or not WORKED_EQUATION.fullmatch(" = ".join(sides)) for sides in equations):
        return "Every worked line after the unknown must be an equation."
    for sides in equations:
        values = [written_value(side, x) for side in sides]
        if None in values or len(set(values)) != 1:
            return f"'{' = '.join(sides)}' is not true when x = {answer.get('value')}."
    first = equations[0]
    if "x" not in "".join(first) or len({written_value(side, x + 1) for side in first}) == 1:
        return "The first equation must be an equation in x that only the answer solves."
    givens = {str(slot["value"]) for slot in (problem.get("question") or {}).get("slots", [])}
    written = set(re.findall(r"\d+", " = ".join(first)))
    if not givens <= written:
        return f"The first equation must use the story's givens {sorted(givens, key=int)}."
    last = equations[-1]
    if len(last) != 2 or last[0].strip() != "x" or written_value(last[1], x) != x or "x" in last[1]:
        return "The worked equation must end with x = the answer."
    return None


def monomial_measure_sides(question):
    if "edge" in question:
        return "cube", (question["edge"],) * 3
    if "side" in question:
        return "square", (question["side"],) * 2
    if "height" in question:
        return "prism", tuple(question.get(field) for field in ("length", "width", "height"))
    return "rectangle", tuple(question.get(field) for field in ("length", "width"))


def geometry_story_ladder_issue(page):
    items = page["items"]
    number = page["page"]
    questions = [item.get("question") or {} for item in items]
    actual = tuple((item["shape"], monomial_measure_sides(question)[0] if item["shape"] == "word.monomial-measure"
                    else question.get("form")) for item, question in zip(items, questions))
    if actual != GEOMETRY_STORY_PAGES[number]:
        return "Keep the specified practice form and put the earlier review first on the back."
    if number in (239, 240):
        for item, question in zip(items, questions):
            kind, sides = monomial_measure_sides(question)
            if any(not isinstance(side, int) or side <= 0 for side in sides):
                return "Give every length as a positive multiple of x."
            unit = "square centimetres" if len(sides) == 2 else "cubic centimetres"
            measure = "area" if len(sides) == 2 else "volume"
            if (f"{measure} in {unit} as one monomial" not in item["prompt"] or
                    item["answer"][0]["value"] != f"{prod(sides)}x^{len(sides)}"):
                return "Ask for the area or volume as one monomial and multiply all the written dimensions."
            if kind == "prism" and sides != (2, 2, 3):
                return "Keep the approved rectangular prism dimensions of 2x, 2x and 3x."
    if number in (259, 260):
        for index, (item, question) in enumerate(zip(items, questions)):
            total = question.get("total", "")
            terms = signed_polynomial_terms(total)
            expected = 3 if number == 260 and index > 0 else 2
            if len(terms) != expected or not re.fullmatch(r"[2-9]?x", question.get("divisor", "")):
                return "Give the polynomial total and the direct monomial divisor."
            if (question["form"] in ("rectangle", "rectangle-length")
                    and any(unit not in item["prompt"] for unit in ("square centimetres", " cm"))):
                return "Give the area and one side with units before asking for the other side."
    if number == 320:
        first = questions[0]
        prompt = items[0]["prompt"]
        if not re.search(r"\b\d+ identical strips side by side\. Each runs the full length\.", prompt):
            return "Give the number of identical strips and say that each runs the full length."
        cut = re.fullmatch(r"([2-9]?)x", first.get("divisor", ""))
        count = first.get("strips")
        width = re.fullmatch(r"(\d*)x\+(\d+)", items[0]["answer"][0]["value"])
        area = re.fullmatch(r"(\d*)x\^2\+(\d*)x", first.get("total", ""))
        if not (isinstance(count, int) and count >= 2 and cut and width and area):
            return "Give a common-factor review with the full area and length stated directly."
        multiplier = count * int(cut[1] or 1)
        if (multiplier * int(width[1] or 1), multiplier * int(width[2])) != (int(area[1] or 1), int(area[2] or 1)):
            return "The marked strip width, full length and strip count must reproduce the whole area."
    if number == 339:
        for item, question in zip(items, questions):
            if question.get("presentation") == "square-cutout":
                fit = re.search(r"has side x cm\. A square of side (\d+) cm is cut out\. Assume x is at least (\d+)", item["prompt"])
                if not fit or not 0 < int(fit[1]) < int(fit[2]):
                    return "The written minimum side must keep the square cutout inside the larger square."
    if number in (319, 340, 359):
        practice = items[-1:] if number == 340 else items
        if any("square centimetres" not in item["prompt"] or " cm" not in item["prompt"] for item in practice):
            return "Supply the area and known side with their units in the question."
    return None


ELIMINATION_STEPS = {
    41: "check", 43: "subtract", 45: "negative-subtract", 47: "add",
    49: "choose-y", 51: "subtract-x", 53: "negative-mix", 55: "fractions",
    57: "other-letters", 61: "scale-one", 63: "scale-small", 65: "negative-one",
    67: "scale-both", 69: "mixed-signs", 71: "negative-both",
    73: "choose-letter", 75: "large-scale", 77: "mix-scaling",
}
ELIMINATION_TEACHING_LINES = {
    41: ("Subtract:", "Substitute", "Check"),
    43: ("Subtract:", "Substitute"),
    45: ("Subtract:", "Substitute"),
    47: ("Add:", "Substitute"),
    55: ("Subtract:", "Substitute"),
    61: ("Multiply (2)", "Subtract:", "Substitute"),
    67: ("Multiply (1)", "Multiply (2)", "Subtract:", "Substitute"),
}


def elimination_options(item):
    if item["shape"] != "system.linear":
        return {}
    equations = item["prompt"].replace("−", "-").split(";")
    rows = []
    for equation in equations:
        if not re.fullmatch(r"-?(?:[1-9]\d?)?[a-z](?:[+-](?:[1-9]\d?)?[a-z])+=-?\d+", equation):
            return {}
        terms = re.findall(r"([+-]?)(\d*)([a-z])", equation.split("=")[0])
        if len(terms) != 2 or terms[0][2] == terms[1][2]:
            return {}
        rows.append({letter: (-1 if sign == "-" else 1) * int(number or "1") for sign, number, letter in terms})
    if len(rows) != 2 or len(rows[0]) != 2 or rows[0].keys() != rows[1].keys():
        return {}
    first, second = rows
    return {letter: (abs(second[letter]) // gcd(abs(a), abs(second[letter])),
                     abs(a) // gcd(abs(a), abs(second[letter])),
                     "subtract" if a * second[letter] > 0 else "add")
            for letter, a in first.items()}


def elimination_step_matches(kind, items):
    if not items:
        return False
    methods = [elimination_options(item) for item in items]
    if not all(methods):
        return False
    pairs = [set(option[-1] for option in row.values() if option[:2] == (1, 1)) for row in methods]
    cheapest = [
        {letter: option for letter, option in row.items()
         if sum(option[:2]) == min(sum(other[:2]) for other in row.values())}
        for row in methods
    ]
    levels = [min(sum(multiple > 1 for multiple in option[:2]) for option in row.values()) for row in methods]
    negatives = [any(exact(part["value"]) < 0 for part in item["answer"]) for item in items]
    fractional = any(exact(part["value"]).denominator != 1 for item in items for part in item["answer"])
    negative_coefficients = [re.search(r"-\d*[a-z]", item["prompt"]) is not None for item in items]
    both_operations = set.union(*pairs) == {"subtract", "add"}
    can_remove = lambda letter, operation: all(letter in row and row[letter][:2] == (1, 1) and
                                                row[letter][-1] == operation for row in methods)
    matches = {
        "check": lambda: can_remove("y", "subtract") and all(
            item.get("question", {}).get("guide") == "subtract-y-check" for item in items),
        "subtract": lambda: can_remove("y", "subtract") and all(
            item.get("question", {}).get("guide") == "subtract-y" for item in items),
        "negative-subtract": lambda: can_remove("y", "subtract") and all(negatives),
        "add": lambda: can_remove("y", "add"),
        "choose-y": lambda: all(row.get("y", (0, 0))[:2] == (1, 1) for row in methods)
                            and {row["y"][-1] for row in methods} == {"subtract", "add"},
        "subtract-x": lambda: can_remove("x", "subtract"),
        "negative-mix": lambda: all(negative_coefficients) and both_operations,
        "fractions": lambda: all(pairs) and fractional,
        "other-letters": lambda: all(set(row).isdisjoint({"x", "y"}) for row in methods) and both_operations,
        "scale-one": lambda: set(levels) == {1},
        "scale-small": lambda: set(levels) == {1} and all(any(max(option[:2]) <= 4 and min(option[:2]) == 1
                                  for option in row.values()) for row in cheapest),
        "negative-one": lambda: set(levels) == {1} and all(negatives),
        "scale-both": lambda: set(levels) == {2},
        "mixed-signs": lambda: set(levels) == {2} and all(negative_coefficients),
        "negative-both": lambda: set(levels) == {2} and all(negatives),
        "choose-letter": lambda: set(levels) == {2} and all(len(row) == 1 for row in cheapest) and
                                 set().union(*(set(row) for row in cheapest)) == {"x", "y"},
        "large-scale": lambda: set(levels) == {2} and all(
            any(abs(value) >= 8 for value in algebra_coefficients(item["prompt"])) for item in items),
        "mix-scaling": lambda: set(levels) == {1, 2},
    }
    return matches[kind]()


def elimination_ladder_issue(page):
    number = page["page"]
    practice = page["items"]
    method = ELIMINATION_STEPS[number if number % 2 else number - 1]
    if number % 2 == 0:
        if len(practice) < 2 or "review" not in (practice[0].get("rowId") or ""):
            return "Put the earlier review question first, before the current system method."
        previous = ELIMINATION_STEPS.get(number - 3, method)
        previous = {"choose-y": "add", "negative-mix": "subtract-x",
                    "choose-letter": "scale-both"}.get(previous, previous)
        if not elimination_step_matches(previous, practice[:1]):
            return "The review must use the previous case before the current system method."
        practice = practice[1:]
    if number in (61, 62):
        guided = page["items"][0].get("question", {}).get("guide")
        if guided != "multiply-y":
            return "Show the first multiplier in the guided question."
    if not elimination_step_matches(method, practice):
        return "Use the equation structure, signs, multipliers and method variety specified for this row."
    if number in ELIMINATION_TEACHING_LINES:
        missing = [text for text in ELIMINATION_TEACHING_LINES[number] if not any(
            text in line for line in page["solution"]
        )]
        if missing:
            return "Show each required operation in the worked Solution: " + ", ".join(missing) + "."
    return None


PAIR_TRANSFORMATIONS = {
    81: "rearrange", 83: "rearrange-y", 85: "expand", 87: "one-tenths", 89: "two-decimals-fraction-answer",
    91: "hundredths", 93: "one-fraction", 95: "two-fractions", 97: "rearrange-decimal-fraction-mix",
    101: "clear", 103: "clear-negative", 105: "bracket-both", 107: "fraction-multiple",
    109: "fraction-multiple-and-bracket", 111: "bracket-and-coefficient", 113: "decimal-and-bracket",
    115: "bracket-both", 117: "fraction-form-mix",
    121: "substitute-y", 123: "substitute-x", 125: "isolate-and-substitute", 127: "substitute-negative",
    129: "compare-with-isolated", 131: "compare-after-isolating", 133: "choose-method",
    135: "decimal-and-expand", 137: "choose-method-mix",
}
PAIR_TEACHING_CALCULATIONS = {
    81: ("Collect (1)", "Collect (2)"), 85: ("Expand and collect",), 87: ("by 10 and collect",),
    93: ("by 6 and collect",), 101: ("(1) by 3", "(2) by 4"), 103: ("Multiply (1)", "Multiply (2)"),
    105: ("Multiply (1)", "Multiply (2)"), 107: ("Multiply (1)",), 109: ("Multiply (1)", "Multiply (2)"),
    121: ("Substitute (1) into (2)", "Expand:", "Put x"), 125: ("Isolate", "Substitute in"),
    127: ("Substitute (1) into (2)", "Expand:", "Put x"),
    129: ("Substitute (1) into (2)", "Subtract:", "Both methods give the same values."),
}


def pair_forms(item):
    if item["shape"] != "system.linear":
        return set()
    equations = [line.replace("−", "-") for line in item["prompt"].split(";")]
    if len(equations) != 2 or any(eq.count("=") != 1 for eq in equations):
        return set()
    sides = [eq.split("=") for eq in equations]
    decimal_lengths = [re.findall(r"\.(\d+)[xy]", eq) for eq in equations]
    fraction_sides = sum("/" in part for pair in sides for part in pair)
    equation_fractions = sum("/" in eq for eq in equations)
    divided_bracket = re.compile(r"\([^()]*[xy][^()]*\)/\d+")
    bracket_divisions = sum(bool(divided_bracket.search(part)) for pair in sides for part in pair)
    fractional_coefficient = any(re.search(r"\(\d+/\d+\)[xy]", eq) for eq in equations)
    fractional_multiple = any(re.fullmatch(r"[xy]=\(\d+/\d+\)[xy]", eq) for eq in equations)
    isolated = {left for left, right in sides if left in ("x", "y") and re.search("[xy]", right)}
    expand = any(re.search(r"\d\([^)]*[xy]", eq) for eq in equations)
    answer_values = [exact(value["value"]) for value in item["answer"]]
    forms = set()
    if all(re.search("[xy]", right) for _, right in sides):
        forms.add("rearrange-y" if "y" in isolated else "rearrange")
    if expand:
        forms.add("expand")
    if sum(bool(lengths) for lengths in decimal_lengths) == 1 and all(
            len(value) == 1 for lengths in decimal_lengths for value in lengths):
        forms.add("one-tenths")
    if all(decimal_lengths) and any(value.denominator > 1 for value in answer_values):
        forms.add("two-decimals-fraction-answer")
    if any(len(value) == 2 for lengths in decimal_lengths for value in lengths):
        forms.add("hundredths")
    if fractional_coefficient:
        forms.add("one-fraction" if equation_fractions == 1 else "two-fractions")
    if fraction_sides == 4:
        forms.add("clear")
        if any(value < 0 for value in answer_values):
            forms.add("clear-negative")
        if bracket_divisions == 4:
            forms.add("bracket-both")
    if fractional_multiple:
        forms.add("fraction-multiple-and-bracket" if bracket_divisions else "fraction-multiple")
    if fractional_coefficient and bracket_divisions:
        forms.add("bracket-and-coefficient")
    if any(decimal_lengths) and bracket_divisions:
        forms.add("decimal-and-bracket")
    if expand and any(decimal_lengths):
        forms.add("decimal-and-expand")
    for letter in isolated:
        forms.add("substitute-" + letter)
    if any(re.search(r"-\d*[xy]", right) for left, right in sides if left in isolated):
        forms.add("substitute-negative")
    if isolated:
        forms.add("compare-with-isolated")
    elif (options := elimination_options(item)):
        forms.update(("isolate-and-substitute", "compare-after-isolating") if any(
            1 in option[:2] and re.search(r"(?:^|[+-])[xy](?:[+-]|=)", eq)
            for option in options.values() for eq in equations) else ())
        if any(option[:2] == (1, 1) for option in options.values()):
            forms.add("direct-elimination")
    return forms


def pair_mix_matches(kind, forms, all_forms):
    if kind == "rearrange-decimal-fraction-mix":
        return all_forms.intersection({"expand", "rearrange"}) and all_forms.intersection({"one-tenths", "hundredths"}) and "two-fractions" in all_forms
    if kind == "fraction-form-mix":
        return "bracket-both" in all_forms and "bracket-and-coefficient" in all_forms and all("clear" in row for row in forms)
    if kind == "choose-method":
        return "direct-elimination" in all_forms and all_forms.intersection({"substitute-x", "substitute-y"})
    if kind == "choose-method-mix":
        return "isolate-and-substitute" in all_forms and "direct-elimination" in all_forms
    return all(kind in row for row in forms)


def pair_transformation_issue(page):
    number = page["page"]
    front = number if number % 2 else number - 1
    practice = page["items"]
    review = set()
    if number % 2 == 0:
        if len(practice) < 2 or "review" not in (practice[0].get("rowId") or ""):
            return "Put the easier case before the current system procedure."
        review, practice = pair_forms(practice[0]), practice[1:]
        review_kind = PAIR_TRANSFORMATIONS.get(front - 2, PAIR_TRANSFORMATIONS[front])
        review_kind = {"choose-method": "direct-elimination"}.get(review_kind, review_kind)
        if review_kind not in review:
            return "The first question must review the previous system procedure."
    forms = [pair_forms(item) for item in practice]
    all_forms = set().union(review, *forms)
    method = PAIR_TRANSFORMATIONS[front]
    if number == 118:
        valid = "bracket-both" in review and {"fraction-multiple", "decimal-and-bracket"} <= all_forms
    else:
        valid = bool(forms) and pair_mix_matches(method, forms, all_forms)
    if not valid:
        return "The assigned equations must require the prescribed clearing, collection, substitution or choice."
    if front in (129, 131) and "both methods" not in page["instruction"] and "elimination and substitution" not in page["instruction"]:
        return "Tell students to use both solving methods with the same pair."
    for line in PAIR_TEACHING_CALCULATIONS.get(number, ()):
        if not any(line in text for text in page["solution"]):
            return "Show the actual system operation in the fixed Solution."
    if number == 103 and not any("clear-negative" in pair_forms(item) for item in solution_problems(page)):
        return "Show a negative solution in the worked fraction equations."
    return None


TRIPLE_STEPS = {
    141: "framed", 143: "matched", 145: "one-multiplier", 147: "negative",
    149: "choose-letter", 151: "fractions", 153: "brackets", 155: "larger-and-scale",
    157: "isolated-bracket", 161: "one-two-letter-matching", 163: "negative-short",
    165: "isolated", 167: "substitute-twice", 169: "fraction-short",
    171: "compare-multiples", 173: "mix", 175: "total-frame", 177: "four-methods",
}
TRIPLE_TEACHING_STEPS = {
    141: ("Eliminate z (2", "Eliminate z (3", "Substitute:"),
    145: ("Multiply (1)", "Subtract (1) from (2)", "Subtract (1) from (3)"),
    153: ("Collect (1)", "Collect (2)", "Collect (3)"),
    155: ("Multiply (2) by", "Multiply (3) by", "Subtract (1) from (2)", "Subtract (1) from (3)"),
    157: ("Substitute in (2)", "Substitute in (3)", "giving"),
    161: ("Keep (1)", "Subtract (2) from (3)", "Substitute: z"),
    165: ("Keep (2)", "Substitute in (3)"),
    167: ("Substitute in (2)", "Substitute in (3)"),
    171: ("(1)×2", "(2)×3", "(3)×4", "Put into (2)", "Put both into"),
    175: ("Each letter occurs three times", "Divide by 3"),
    177: ("Add all four", "Subtract each", "Substitute", "Both methods"),
}
TRIPLE_CONTINUATIONS = {
    142: ((141, "framed"), (141, "framed")),
    143: (None, (141, "matched")),
    144: ((141, "framed"), (141, "matched")),
    146: ((141, "matched"), (145, "one-multiplier")),
    152: ((149, "choose-letter"), (151, "fractions")),
    154: ((151, "fractions"), (153, "brackets")),
    156: ((153, "brackets"), (155, "larger-and-scale")),
    158: ((155, "larger-and-scale"), (157, "isolated-bracket")),
    162: ((161, "one-two-letter-matching"), (161, "one-two-letter-matching")),
    168: ((165, "isolated"), (167, "substitute-twice")),
    178: ((175, "total-frame"), (177, "four-methods")),
}


def triple_features(item):
    if item["shape"] != "system.linear":
        return set(), None
    lines = item["prompt"].replace("−", "-").split(";")
    guide = item.get("question", {}).get("guide")
    if len(lines) == 4 and all(len(set(re.findall("[xyzw]", line))) == 3 for line in lines):
        omitted = [{name for name in "xyzw" if name not in line} for line in lines]
        if {next(iter(names)) for names in omitted} != {"x", "y", "z", "w"}:
            return set(), None
        if any(not re.fullmatch(r"[xyzw](?:[+][xyzw]){2}=-?\d+", line) for line in lines):
            return set(), None
        return {"four-methods", "total-frame"} if guide == "four-total" else {"four-methods"}, None
    if len(lines) != 3 or len(set(re.findall("[xyz]", item["prompt"]))) != 3:
        return set(), None
    keys = [exact(part["value"]) for part in item["answer"]]
    forms = {"negative"} if any(key < 0 for key in keys) else set()
    if any(key.denominator > 1 for key in keys):
        forms.add("fractions")
    isolated = next((line for line in lines if re.match(r"^[xyz]=.+[xyz]", line)), None)
    if isolated:
        letter = isolated[0]
        if "(" in isolated:
            forms.add("isolated-bracket")
        elif all(letter in line for line in lines if line != isolated):
            forms.update(("isolated", "substitute-twice"))
        else:
            forms.add("isolated")
    if any(re.search(r"\d\([^)]*[xyz]", line) for line in lines):
        forms.add("brackets")
    if guide == "compare-triples":
        forms.add("compare-multiples")
    if guide == "eliminate-z":
        forms.add("framed")
    matrix = []
    for line in lines:
        if not re.fullmatch(r"-?(?:[1-9]\d?)?[xyz](?:[+-](?:[1-9]\d?)?[xyz])+=-?\d+", line):
            return forms, None
        terms = re.findall(r"([+-]?)(\d*)([xyz])", line.split("=")[0])
        if len({name for _, _, name in terms}) != len(terms):
            return forms, None
        matrix.append({name: (-1 if sign == "-" else 1) * int(value or "1") for sign, value, name in terms})
    factors_by_name = {}
    for name in "xyz":
        values = [abs(row[name]) for row in matrix if name in row]
        if len(values) >= 2:
            factors_by_name[name] = [lcm(*values) // value for value in values]
    matches = {name for name, factors in factors_by_name.items() if factors == [1, 1, 1]}
    if matches:
        forms.add("matched")
    method = None
    if len(matches) == 1:
        forms.add("choose-letter")
        method = next(iter(matches))
    if not matches and any(sum(factor > 1 for factor in factors) == 1 and len(factors) == 3 for factors in factors_by_name.values()):
        forms.add("one-multiplier")
    short = [row for row in matrix if len(row) == 2]
    if len(short) == 1 and all(len(row) in (2, 3) for row in matrix):
        forms.add("short")
        omitted = next(name for name in "xyz" if name not in short[0])
        if factors_by_name[omitted] == [1, 1]:
            forms.add("one-two-letter-matching")
        if "negative" in forms:
            forms.add("negative-short")
        if "fractions" in forms:
            forms.add("fraction-short")
    if all(len(row) == 3 for row in matrix) and max(abs(value) for row in matrix for value in row.values()) >= 8:
        scale_counts = [sum(factor > 1 for factor in factors) for factors in factors_by_name.values()]
        if min(scale_counts) == 2:
            forms.add("larger-and-scale")
    return forms, method


def triple_ladder_issue(page):
    number = page["page"]
    practice = page["items"]
    if number == 170:
        item = practice[0] if len(practice) == 1 else None
        fields = ["before-x", "before-y", "before-z", "after-x", "after-y", "after-z"]
        if (not item or item.get("question", {}).get("guide") != "adjust-triple-both" or
                [part["name"] for part in item["answer"]] != fields or page["solution"]):
            return "Use one original and changed system, six marked fields, and no second worked Solution."
        return None
    front = number if number % 2 else number - 1
    method = TRIPLE_STEPS[front]
    if number % 2 == 0:
        if len(practice) < 2 or "review" not in (practice[0].get("rowId") or ""):
            return "Put the earlier system first."
        previous = TRIPLE_STEPS.get(front - 2, method)
        previous = {"mix": "short", "fraction-short": "fractions"}.get(previous, previous)
        if previous not in triple_features(practice[0])[0]:
            return "The first question must match the earlier system procedure."
        practice = practice[1:]
    features = [triple_features(item) for item in practice]
    forms = [tags for tags, _ in features]
    if number == 176:
        valid = bool(forms) and all("four-methods" in tags and "total-frame" not in tags for tags in forms)
    elif method == "choose-letter":
        valid = len(set(letter for _, letter in features if letter)) > 1
    elif method == "mix":
        tags = set().union(*(forms + ([triple_features(page["items"][0])[0]] if number % 2 == 0 else [])))
        valid = "isolated" in tags and tags.intersection({"short", "compare-multiples"})
    else:
        valid = bool(forms) and all(method in tags for tags in forms)
    if not valid:
        return "Require the stated number of equations, signs, coefficient matching, or solving method."
    if method == "four-methods" and ("subtract" not in page["instruction"].lower() or
                                     not re.search(r"add|total", page["instruction"], re.I)):
        return "Name both the sum and subtraction methods for the four equations."
    if number in (149, 151):
        letters = [triple_features(model)[1] for model in solution_problems(page)]
        if not any(letter and f"Choose {letter} because its coefficients have equal magnitude." in page["solution"]
                   for letter in letters):
            return "Explain why the chosen coefficient lets you eliminate without multiplying."
    if any(not any(re.sub(r"\s+", "", fragment) in re.sub(r"\s+", "", line) for line in page["solution"])
           for fragment in TRIPLE_TEACHING_STEPS.get(number, ())):
        return "Show the named triple or four-variable operation in the fixed Solution."
    return None


def triple_continuation_issue(page, by_face):
    review, practice = TRIPLE_CONTINUATIONS[page["page"]]
    items = page["items"]
    groups = [(review, items[:1]), (practice, items[1:])] if review else [(practice, items)]
    for (source, method), questions in groups:
        model = by_face.get((page["region"], source), {})
        worked = solution_problems(model)
        if (not worked or not model.get("fixedSolution") or "Solution" not in model["solution"]
                or triple_ladder_issue(model) or not any(method in triple_features(item)[0] for item in worked)):
            return f"The fixed Solution on page {source} must demonstrate {method}."
        if not questions or not all(method in triple_features(item)[0] for item in questions):
            return f"Each assigned question must continue the worked procedure on page {source}."
    return None


MONOMIAL_STEPS = {
    221: "multiply different letters", 223: "multiply matching powers", 225: "signed matching powers",
    227: "multiply several letters", 229: "raise a monomial", 231: "scale a power", 233: "fractional powers",
    235: "products with powers", 237: "mix products and powers", 241: "divide only powers",
    243: "divide coefficients and letters", 245: "fraction quotient", 247: "divide fractional coefficients",
    249: "distribute one monomial", 251: "distribute and collect", 253: "collect in two letters",
    255: "divide polynomial terms", 257: "mix expanding and dividing",
}
MONOMIAL_TEACHING_STEPS = {
    221: ("Multiply coefficients", "Keep the different letters"),
    223: ("Multiply coefficients", "Add matching exponents"),
    225: ("Multiply coefficients", "Add matching exponents"),
    227: ("Multiply coefficients", "Add matching exponents"),
    229: ("Coefficients:", "Multiply the exponents"),
    231: ("Coefficients:", "Multiply the exponents"),
    233: ("Coefficients:", "Multiply the exponents"),
    235: ("Coefficients:", "add matching exponents"),
    241: ("Subtract the exponents",),
    243: ("Divide coefficients", "Subtract the exponents"),
    245: ("Divide coefficients", "Subtract the exponents"),
    247: ("Divide coefficients", "Subtract the exponents"),
    249: ("×", "Write the sum"),
    251: ("Distribute:", "Collect and simplify"),
    253: ("Distribute:", "Collect and simplify"),
    255: ("÷",),
}


def monomial_forms(item):
    shape = item["shape"]
    data = item.get("question") or {}
    forms = set()
    if shape == "alg.multiply-monomials":
        product = data.get("product", "")
        terms = re.findall(r"\(([^()]+)\)", product) or product.split("×")
        letters = [set(re.findall("[a-z]", term)) for term in terms]
        if len(letters) >= 2 and all(len(row) == 1 for row in letters):
            if len(set().union(*letters)) == 1:
                forms.add("multiply matching powers")
                if any(term.startswith("-") for term in terms):
                    forms.add("signed matching powers")
            elif len(set().union(*letters)) == len(letters):
                forms.add("multiply different letters")
        if len(letters) >= 2 and all(len(row) >= 2 for row in letters):
            forms.add("multiply several letters")
        forms.add("monomial multiplication")
    elif shape == "alg.power-monomials":
        product = data.get("product", "")
        groups = re.findall(r"\(([^()]+)\)(?:\^([2-5]))?", product)
        if len(groups) == 1 and groups[0][1]:
            if re.match(r"-?\d+\(", product):
                forms.add("scale a power")
            elif "/" in groups[0][0]:
                forms.add("fractional powers")
            else:
                forms.add("raise a monomial")
        if len(groups) > 1 and any(not power for _, power in groups) and any(power for _, power in groups):
            forms.add("products with powers")
        forms.add("monomial power")
    elif shape == "alg.divide-monomials":
        quotient = data.get("quotient", "")
        terms = quotient[1:-1].split(")/(")
        if len(terms) == 2:
            if all(re.fullmatch(r"[a-z](?:\^\d+)?", term) for term in terms) and terms[0][0] == terms[1][0]:
                forms.add("divide only powers")
            if all(re.match(r"-?\d+[a-z]", term) for term in terms):
                forms.add("divide coefficients and letters")
                if item["answer"] and "/" in item["answer"][0]["value"]:
                    forms.add("fraction quotient")
            if all(re.match(r"\(-?\d+/\d+\)[a-z]", term) for term in terms):
                forms.add("divide fractional coefficients")
        forms.add("monomial division")
    elif shape == "poly.distribute-monomial":
        expression = data.get("expression", "")
        if expression.count("(") == 1:
            forms.add("distribute one monomial")
        elif expression.count("(") == 2:
            forms.add("distribute and collect")
            if len(set(re.findall("[a-z]", expression))) == 2:
                forms.add("collect in two letters")
        forms.add("expand")
    elif shape == "poly.divide-monomial":
        forms.add("divide polynomial terms")
    return forms


def monomial_ladder_issue(page):
    number = page["page"]
    front = number if number % 2 else number - 1
    practice = page["items"]
    method = MONOMIAL_STEPS[front]
    if number % 2 == 0:
        if len(practice) < 2 or "review" not in (practice[0].get("rowId") or ""):
            return "Start with the earlier operation before the new practice."
        previous = MONOMIAL_STEPS.get(front - 2, method)
        if previous not in monomial_forms(practice[0]):
            return "Keep the simpler review before practising the stated operation."
        practice = practice[1:]
    forms = [monomial_forms(item) for item in practice]
    tags = set().union(*forms)
    if method == "mix products and powers":
        valid = {"monomial multiplication", "monomial power"} <= tags
    elif method == "mix expanding and dividing":
        if number % 2 == 0:
            tags.update(monomial_forms(page["items"][0]))
        valid = {"monomial division", "expand", "divide polynomial terms"} <= tags
    else:
        valid = bool(forms) and all(method in row for row in forms)
    if not valid:
        return "Use the signs, letters, powers and operations specified for each practice row."
    if method == "divide only powers" and not any(
            part["value"].startswith("1/") for item in practice for part in item["answer"]):
        return "Include a fractional answer when the denominator has the higher exponent."
    if method == "fractional powers" and not any(
            re.search(r"-\d+/", item.get("question", {}).get("product", "")) for item in practice):
        return "Include a negative fractional coefficient."
    if any(not any(fragment in line for line in page["solution"]) for fragment in MONOMIAL_TEACHING_STEPS.get(number, ())):
        return "Show the coefficient or exponent calculation in the fixed Solution."
    return None


POLYNOMIAL_EXPANSION_STEPS = {
    261: "four distinct products", 263: "signed binomials", 265: "collect one-letter binomials",
    267: "small binomial and trinomial", 269: "descending binomial and trinomial",
    271: "binomial coefficient", 273: "two trinomials", 275: "reorder trinomials", 277: "mix products",
    283: "sum with one constant", 285: "square difference", 287: "mixed two-letter squares",
    289: "scaled square", 291: "nested square", 293: "conjugates",
    295: "same-term product", 297: "mix identities",
}


def polynomial_product_degrees(terms):
    return [len(re.findall(r"[a-z]", re.sub(r"([a-z])\^(\d+)", lambda match: match[1] * int(match[2]), term)))
            for term in terms]


def signed_polynomial_terms(text):
    return re.findall(r"[+-]?[^+-]+", text.replace(" ", "").replace("−", "-"))


def polynomial_expansion_forms(item):
    data = item.get("question") or {}
    if item["shape"] == "poly.expand-product":
        product = data.get("product", "")
        groups = [signed_polynomial_terms(group) for group in re.findall(r"\(([^()]+)\)", product)]
        if len(groups) != 2 or any(len(group) not in (2, 3) for group in groups):
            return set()
        terms = tuple(sorted(map(len, groups)))
        forms = {terms}
        if terms == (2, 2):
            if len(set(re.findall("[a-z]", product))) == 1:
                forms.add("collect one-letter binomials")
            elif item["answer"] and len(signed_polynomial_terms(item["answer"][0]["value"])) == 4:
                forms.add("signed binomials" if "-" in product else "four distinct products")
        if terms == (2, 3):
            if all(abs(coefficient) <= 4 for coefficient in algebra_coefficients(product)):
                forms.add("small binomial and trinomial")
            if item["answer"]:
                degrees = polynomial_product_degrees(signed_polynomial_terms(item["answer"][0]["value"]))
                if degrees == sorted(degrees, reverse=True):
                    forms.add("descending binomial and trinomial")
            if any(len(group) == 2 and re.match(r"-?[2-9]x", group[0]) for group in groups):
                forms.add("binomial coefficient")
        if terms == (3, 3):
            degrees = [polynomial_product_degrees(group) for group in groups]
            if any(order != sorted(order, reverse=True) for order in degrees):
                forms.add("reorder trinomials")
            else:
                forms.add("two trinomials")
        return forms
    if item["shape"] != "poly.expand-identity":
        return set()
    expression = data.get("expression", "")
    if re.match(r"-?\d+\(\(", expression):
        return {"nested square"}
    if square := re.fullmatch(r"(-?\d*)\(([^()]+)\)\^2", expression):
        scalar, inner = square.groups()
        terms = signed_polynomial_terms(inner)
        letters = set(re.findall("[a-z]", inner))
        if scalar:
            return {"scaled square"}
        if len(terms) != 2:
            return set()
        forms = {"square difference" if terms[1].startswith("-") else "square sum"}
        if len(letters) == 2 and all(re.search(r"\d[a-z]", term) for term in terms):
            forms.add("mixed two-letter squares")
        if len(letters) == 1 and terms[1].startswith("+") and terms[1][1:].isdigit():
            forms.add("sum with one constant")
        return forms
    product = re.fullmatch(r"\(([^()]+)\)\(([^()]+)\)", expression)
    if not product:
        return set()
    first, second = [signed_polynomial_terms(group) for group in product.groups()]
    if len(first) != 2 or len(second) != 2 or first[0] != second[0]:
        return set()
    if first[1][0] != second[1][0] and first[1][1:] == second[1][1:]:
        return {"conjugates"}
    if first[1][1:].isdigit() and second[1][1:].isdigit():
        return {"same-term product"}
    return set()


EXPANSION_CLIMB_REFERENCE = {267: 261, 268: 261, 273: 267, 274: 267}


def expansion_multiplications(items):
    return [
        next((form[0] * form[1] for form in polynomial_expansion_forms(item) if isinstance(form, tuple)), 0)
        for item in items
    ]


def expansion_climb(page, earlier):
    if not earlier or not earlier["items"]:
        return None
    practice = page["items"] if page["page"] % 2 else page["items"][1:]
    if not practice:
        return None
    return min(expansion_multiplications(practice)), max(expansion_multiplications(earlier["items"]))


def polynomial_expansion_ladder_issue(page):
    number = page["page"]
    front = number if number % 2 else number - 1
    method = POLYNOMIAL_EXPANSION_STEPS[front]
    practice = page["items"]
    review = set()
    if number % 2 == 0:
        if len(practice) < 2 or "review" not in (practice[0].get("rowId") or ""):
            return "Keep the earlier form before the current expansion work."
        review, practice = polynomial_expansion_forms(practice[0]), practice[1:]
        previous = POLYNOMIAL_EXPANSION_STEPS.get(front - 2, "square sum" if front == 283 else method)
        if previous not in review:
            return "The first question must review the earlier form before the new work."
    forms = [polynomial_expansion_forms(item) for item in practice]
    tags = set().union(*forms)
    if method == "mix products":
        valid = {(2, 2), (2, 3), (3, 3)} <= tags
    elif method == "mix identities":
        valid = ({"square sum", "conjugates"} <= tags and bool(tags.intersection({"square difference", "scaled square"}))
                 and ((number == 297 and "nested square" in tags) or (number == 298 and "same-term product" in review)))
    elif method == "mixed two-letter squares":
        valid = {"square sum", "square difference"} <= tags and all(method in row for row in forms)
    else:
        valid = bool(forms) and all(method in row for row in forms)
    if not valid:
        return "Use the exact sizes, signs, term order, or square formula on the assigned practice."
    if number == 261 and sum("by every term" in line for line in page["solution"]) != 2:
        return "Show how each of the two terms makes two products in the fixed Solution."
    return None


FACTORING_STEPS = {
    301: "common factor", 303: "number and letter factor", 305: "three-term common factor",
    307: "common bracket", 309: "complete square", 311: "perfect square", 313: "negative two-letter square",
    315: "common factor then square", 317: "topic factor mix",
    321: "difference of squares", 323: "square coefficient", 325: "two-letter difference",
    327: "monic product and sum", 329: "negative middle", 331: "negative last", 333: "common factor then difference",
    335: "power difference", 337: "difference and trinomial mix",
}
FACTORING_TEACHING_STEPS = {
    311: ("factors match",), 315: ("Take out the common factor", "factors match"),
    321: ("Difference of squares",), 323: ("Difference of squares",), 325: ("Difference of squares",),
    327: ("Product:", "Sum:"), 329: ("Product:", "Sum:"), 331: ("Product:", "Sum:"),
    333: ("Take out the common factor", "Difference of squares"),
}


def factor_method_forms(item):
    shape = item["shape"]
    data = item.get("question") or {}
    if shape == "poly.factor-gcf":
        expression = data.get("expression", "")
        terms = signed_polynomial_terms(expression)
        forms = {"common factor"}
        if len(terms) == 3:
            forms.add("three-term common factor")
        variables = [set(re.findall("[a-z]", term)) for term in terms]
        numbers = [int(re.match(r"[+-]?(\d*)", term)[1] or "1") for term in terms]
        if variables and set.intersection(*variables) and gcd(*numbers) > 1:
            forms.add("number and letter factor")
        return forms
    if shape == "poly.factor-common-bracket" or data.get("method") == "common-bracket":
        return {"common bracket"}
    if square_task_signature(item) is not None:
        return {"complete square"}
    if shape == "poly.factor-power-difference":
        if re.search(r"\^4", data.get("expression", "")) and len(re.findall(r"\(", item["answer"][0]["value"])) >= 3:
            return {"power difference"}
        return set()
    if shape not in ("poly.factor-quadratic", "poly.factor-monic") and data.get("method") != "quadratic":
        return set()
    terms = signed_polynomial_terms(data.get("polynomial", data.get("expression", "")))
    key = item["answer"][0]["value"] if item["answer"] else ""
    forms = set()
    number_of_letters = len(set(re.findall("[a-z]", "".join(terms))))
    common = bool(re.match(r"-?\d*[a-z0-9]+\(", key))
    if re.search(r"\)\^2$", key) and len(terms) == 3:
        forms.add("perfect square")
        if common:
            forms.add("common factor then square")
        if number_of_letters == 2 and "-" in "".join(terms):
            forms.add("negative two-letter square")
    if len(terms) == 2 and sum(term.startswith("-") for term in terms) == 1 and key.count("(") == 2:
        forms.add("difference of squares")
        if common:
            forms.add("common factor then difference")
        if any(re.match(r"[+-]?[2-9]\d*[a-z]", term) for term in terms):
            forms.add("square coefficient")
        if number_of_letters == 2:
            forms.add("two-letter difference")
    if len(terms) == 3 and number_of_letters == 1 and any(re.fullmatch(r"[+]?([a-z])\^2", term) for term in terms):
        if all(not term.startswith("-") for term in terms) and not common:
            forms.add("monic product and sum")
        if (re.search(r"-\d*[a-z]$", terms[1]) and not terms[2].startswith("-")
                and terms[2].lstrip("+").isdigit()):
            forms.add("negative middle")
        if re.fullmatch(r"-\d+", terms[2]) and not terms[0].startswith("-"):
            forms.add("negative last")
    return forms


def factoring_ladder_issue(page):
    number = page["page"]
    front = number if number % 2 else number - 1
    method = FACTORING_STEPS[front]
    practice = page["items"]
    review = set()
    if number % 2 == 0:
        if len(practice) < 2:
            return "Include the earlier review before the current practice."
        previous = FACTORING_STEPS.get(front - 2, method)
        review, practice = factor_method_forms(practice[0]), practice[1:]
        if number not in (310, 312) and "review" not in (page["items"][0].get("rowId") or ""):
            return "Keep the earlier review at question 1."
        if previous not in review:
            return "Start with the previous factoring procedure."
    forms = [factor_method_forms(item) for item in practice]
    tags = set().union(*forms, review)
    if method == "complete square":
        signatures = [square_task_signature(item) for item in practice]
        valid = all(signature is not None for signature in signatures) and {
            signature[0] for signature in signatures if signature
        } == {"constant", "middle", "binomial"}
    elif method == "topic factor mix":
        valid = {"common factor", "common bracket", "perfect square", "common factor then square"} <= tags
    elif method == "difference and trinomial mix":
        required = {"power difference", "monic product and sum", "negative last", "common factor then difference"} if number == 337 else {
            "power difference", "negative middle", "two-letter difference"}
        valid = required <= tags
    else:
        valid = bool(forms) and all(method in row for row in forms)
    if not valid:
        return "Use the prescribed factoring form, sign positions, missing entries, and variety."
    for fragment in FACTORING_TEACHING_STEPS.get(number, ()):
        if not any(fragment in line for line in page["solution"]):
            return "Show the named factoring procedure in the fixed Solution."
    return None


NONMONIC_FACTORING_STEPS = {
    341: "different missing entries", 343: "started prime brackets", 345: "unguided prime",
    347: "several leading factor pairs", 349: "mixed signs", 351: "negative constant",
    353: "two-letter trinomial", 355: "common factor before trinomial", 357: "non-monic mix",
}


def nonmonic_forms(item):
    question = item.get("question") or {}
    method = question.get("method")
    raw = question.get("polynomial", question.get("expression", ""))
    if item["shape"] == "poly.factoring-coefficients":
        if method == "middle":
            return {"missing middle"}
        if method == "prime" and "=(" in raw:
            leading = re.match(r"(\d+)x\^2", raw)
            if leading and int(leading[1]) in (2, 3, 5, 7, 11):
                return {"started prime brackets"}
        if method != "quadratic":
            return set()
    elif item["shape"] != "poly.factor-quadratic":
        return set()
    terms = signed_polynomial_terms(raw)
    if len(terms) != 3:
        return set()
    key = item["answer"][0]["value"] if item["answer"] else ""
    letters = set(re.findall("[a-z]", raw))
    lead = max((int(match[1] or "1") for term in terms
                if (match := re.fullmatch(r"[+-]?(\d*)[a-z]\^[23]", term))), default=0)
    forms = set()
    is_common = bool(re.match(r"-?\d*[0-9a-z]+\(", key))
    if is_common:
        forms.add("common factor before trinomial")
    if len(letters) == 2:
        forms.add("two-letter trinomial")
    elif lead in (2, 3, 5, 7, 11) and not is_common:
        forms.add("unguided prime")
    elif lead in (4, 6, 8, 9, 10, 12) and not is_common:
        forms.add("several leading factor pairs")
        if len(re.findall(r"\([2-9][a-z]", key)) == 2:
            forms.add("split leading factors")
    if any(term.startswith("-") for term in terms) and any(not term.startswith("-") for term in terms):
        forms.add("mixed signs")
    if re.fullmatch(r"-\d+", terms[-1]):
        forms.add("negative constant")
    return forms


def nonmonic_ladder_issue(page):
    number = page["page"]
    front = number if number % 2 else number - 1
    method = NONMONIC_FACTORING_STEPS[front]
    practice = page["items"]
    review = set()
    if number % 2 == 0:
        if len(practice) < 2:
            return "Include the earlier review before the current factoring practice."
        previous = NONMONIC_FACTORING_STEPS.get(front - 2, "missing middle")
        if previous == "different missing entries":
            previous = "started prime brackets"
        review, practice = nonmonic_forms(practice[0]), practice[1:]
        if previous not in review:
            return "Use the earlier factoring procedure on question 1."
    forms = [nonmonic_forms(item) for item in practice]
    tags = set().union(*forms)
    if method == "different missing entries":
        valid = "started prime brackets" in tags and (
            ("missing middle" in tags and factoring_solution_matches(page)) if number == 341 else "missing middle" in review
        )
    elif method == "several leading factor pairs":
        valid = "split leading factors" in tags and all(method in row for row in forms)
    elif method == "mixed signs":
        valid = all(method in row for row in forms) and "negative constant" in tags and any(
            "negative constant" not in row for row in forms
        )
    elif method == "non-monic mix":
        tags.update(review)
        valid = {"unguided prime", "several leading factor pairs", "two-letter trinomial", "common factor before trinomial"} <= tags
    else:
        valid = bool(forms) and all(method in row for row in forms)
    if not valid:
        return "Retain the stated missing entries, leading factor choices, signs or full factoring step."
    return None


BRACKET_FACTORING_STEPS = {
    361: "one squared bracket", 363: "bracket and letter", 365: "simplify after bracket",
    367: "bracket and variable powers", 369: "factor after bracket", 371: "bracket and common number",
    373: "opposite brackets", 375: "common bracket power", 377: "repeated bracket mix",
    381: "square in two-letter bracket", 383: "square in letter-number bracket", 385: "square with letter outside bracket",
    387: "non-square bracket trinomial", 389: "simplify both factors", 391: "difference with a bracket",
    393: "factor another square", 395: "fourth powers", 397: "bracket substitution mix",
}


def bracket_factoring_forms(item):
    shape = item["shape"]
    expression = (item.get("question") or {}).get("expression", "")
    groups = re.findall(r"\(([^()]+)\)(?:\^([234]))?", expression)
    key = item["answer"][0]["value"] if item["answer"] else ""
    forms = set()
    if not groups:
        return forms
    if shape == "poly.factor-common-bracket":
        if len(groups) == 2 and groups[0][0] == groups[1][0]:
            if all(power and int(power) >= 2 for _, power in groups):
                forms.add("common bracket power")
            if [power for _, power in groups] == ["2", ""]:
                forms.add("one squared bracket")
                if re.match(r"x\(", key):
                    forms.add("bracket and letter")
                if re.match(r"[2-9]\d*\(", key):
                    forms.add("bracket and common number")
        if len(groups) == 3 and len({group for group, _ in groups}) == 2:
            forms.add("simplify after bracket")
        if len(groups) == 2 and (opposite := re.fullmatch(r"x-(\d+)", groups[0][0])):
            if groups[1][0] == opposite[1] + "-x":
                forms.add("opposite brackets")
        return forms
    if shape == "poly.factor-bracket-extended":
        if re.search(r"[a-z]\^\d+", expression) and "y" in expression:
            forms.add("bracket and variable powers")
        if "^2" in expression and key.count("(") == 3 and "y" not in expression:
            forms.add("factor after bracket")
        return forms
    if shape == "poly.factor-power-difference" and key.count("(") >= 2:
        if groups[0][1] == "4":
            forms.add("fourth powers")
        if groups[0][1] == "2" and "^2" in groups[0][0] and key.count("(") >= 3:
            forms.add("factor another square")
        return forms
    if shape != "poly.factor-substitution":
        return forms
    bracket, exponent = groups[0]
    if len(groups) == 1 and exponent == "2" and re.fullmatch(r"\([^()]+\)\^2-\d+", expression):
        forms.add("difference with a bracket")
    if len(groups) == 2 and groups[1][0] == bracket:
        if key.endswith(")^2"):
            forms.add("perfect bracket square")
            if len(set(re.findall("[a-z]", bracket))) == 2:
                forms.add("square in two-letter bracket")
                if re.search(r"[a-z]\^2$", expression):
                    forms.add("square with letter outside bracket")
            elif re.search(r"[+-]\d+$", bracket):
                forms.add("square in letter-number bracket")
        else:
            forms.add("non-square bracket trinomial")
            if re.match(r"[2-9]\d*[a-z]", bracket) and key.count("(") >= 1:
                forms.add("simplify both factors")
    return forms


def bracket_factoring_ladder_issue(page):
    number = page["page"]
    front = number if number % 2 else number - 1
    method = BRACKET_FACTORING_STEPS[front]
    practice = page["items"]
    review = set()
    if number % 2 == 0:
        if len(practice) < 2 or "review" not in (practice[0].get("rowId") or ""):
            return "Keep the earlier bracket problem as the first question."
        previous = BRACKET_FACTORING_STEPS.get(front - 2, method)
        review, practice = bracket_factoring_forms(practice[0]), practice[1:]
        if previous not in review:
            return "Use the previous bracket method for the easier review."
    forms = [bracket_factoring_forms(item) for item in practice]
    tags = set().union(*forms, review)
    if method == "repeated bracket mix":
        required = {"bracket and variable powers", "factor after bracket"}
        required.update({"opposite brackets", "bracket and letter"} if number == 377 else {
            "common bracket power", "simplify after bracket"})
        valid = required <= tags
    elif method == "bracket substitution mix":
        valid = {"fourth powers", "factor another square", "perfect bracket square", "non-square bracket trinomial"} <= tags
    else:
        valid = bool(forms) and all(method in row for row in forms)
    if not valid:
        return "Use the prescribed repeated bracket, common power, substitution, or complete factorization."
    return None


STORY_TEACHING_CALCULATIONS = {
    59: ("Add:",), 79: ("Multiply", "Subtract:"), 99: ("Rearrange:", "Add:"),
    119: ("Substitute:",), 139: ("Substitute:",), 159: ("Eliminate",), 179: ("Eliminate",),
}


OLD_PAIRING_SHELL = re.compile(r"\b(?:pairing one of each|pair one of each kind)\b", re.I)


def echo_solution(lines, models=()):
    """A label alone does not turn the result into a teaching step."""
    def math_text(line):
        text = line.translate(RAISED).replace("−", "-").replace("⁄", "/")
        def number(match):
            token = match[0]
            whole, separator, fraction = token.partition(" ")
            value = Fraction(whole) + Fraction(fraction) if separator else Fraction(token)
            return f"[{value.numerator}/{value.denominator}]"
        text = re.sub(r"(?<![\d.])(?:\d+ \d+/[1-9]\d*|\d+/[1-9]\d*|\d*\.\d+|\d+)", number, text)
        return re.sub(r"[\s.,]", "", text)

    def body(line):
        return re.sub(r"^[A-Za-z][^:=]*:\s*", "", line)

    numbered = [i for i, line in enumerate(lines) if re.fullmatch(r"\d+\.", line)]
    if not numbered:
        content = [line for line in lines if line != "Solution"]
        if len(content) > 1 and len(set(map(math_text, content))) == 1:
            return True
        if len(content) >= 2 and math_text(content[-1]) == math_text(content[-2]):
            return True
        if any(model.get("faceKind") == "story" for model in models):
            if len(content) >= 3 and "=" in content[-2] and "=" not in content[-3]:
                result = math_text(content[-2].rsplit("=", 1)[-1])
                if ":" not in content[-2] and not content[-1].startswith("The ") and result == math_text(content[-1]):
                    return True
        return False
    if numbered[0] < 2:
        return False
    headline = math_text(lines[numbered[0] - 1])
    result = headline.rsplit("=", 1)[-1]
    working = [math_text(body(line)) for line in lines[numbered[0]:] if not re.fullmatch(r"\d+\.", line)]
    return (bool(working) and all(line in {headline, result} for line in working)
            or len(working) > 1 and working[-1] == working[-2])


def teaches_fraction_rewriting(instruction):
    return bool(re.search(r"\b(?:reduce|rename|simplify) (?:each |the )?fractions?\b|\bfractions? in simplest form\b", instruction, re.I))


def input_problems(text):
    term = r"(?:\d*[a-z]|\d+)"
    numerator = rf"\(\s*[+−-]?\s*{term}(?:\s*[+−-]\s*{term})*\s*\)"
    fractions = rf"(?<![\w.])({numerator}|{term})\s*[/⁄∕]\s*([1-9]\d*)(?![\d.])"
    return [match[0] for match in re.finditer(fractions, text)
            if gcd(int(match[2]), *(int(a or b or "1") for a, b in re.findall(r"(\d*)[a-z]|(\d+)", match[1]))) > 1]


def aligned_inline_boxes(rows, *, tolerance=2):
    """Check final PDF x-coordinates with optical tolerance in points."""
    if not rows:
        return False
    starts, ends, marks, boxes = zip(*rows)
    return (max(starts) - min(starts) <= tolerance and max(boxes) - min(boxes) <= tolerance
            and all(start < end <= mark < box for start, end, mark, box in rows)
            and 0 <= min(marks) - max(ends) <= 12)


def first_teaching_model_issue(page):
    practice = page["items"]
    models = solution_problems(page)
    if not practice or not models or not page.get("fixedSolution") or "Solution" not in page["solution"]:
        return "The first teaching front needs a fixed worked Solution."
    if page.get("page") in TRIPLE_STEPS:
        method = TRIPLE_STEPS[page["page"]]
        matching_skill = all(method in triple_features(item)[0] for item in (models[0], practice[0]))
    elif page.get("page") in (125, 127, 129):
        named_method = PAIR_TRANSFORMATIONS[page["page"]]
        matching_skill = all(named_method in pair_forms(item) for item in (models[0], practice[0]))
    else:
        matching_skill = skill(models[0]) == skill(practice[0])
    if not matching_skill:
        return "The fixed Solution must work through the first new procedure on this front."
    required_calculation = STORY_TEACHING_CALCULATIONS.get(page.get("page"), ())
    if any(not any(part in line for line in page["solution"]) for part in required_calculation):
        return "Show how the story equations are solved after writing them."
    return None


def relational_ladder_issue(page):
    items = page["items"]
    number = page["page"]
    forms, review = RELATIONAL_STORY_PAGES[number]
    actual = [story_template(item)[1] for item in items if item["shape"] == "word.two-equations"]
    if len(items) != 2 or len(actual) != 2 or set(actual) != forms:
        return "Use both specified story forms for this face."
    if review and actual[0] != review:
        return "Put the earlier case before the practice story."
    after_review = items[-1]["prompt"]
    if number == 60:
        amounts = [value for _, value in quantities(after_review)]
        if len(amounts) != 6 or sum(a == b for a, b in zip(amounts[:2], amounts[3:5])) != 1:
            return "Keep exactly one matched quantity for subtraction."
    if number == 100 and len(re.findall(r"\$\d+\.\d{2}\b", after_review)) != 6:
        return "Give both order totals and the four decimal prices."
    if number == 120 and not re.search(r"^There were \d+[/⁄]\d+ .+ Then \d+ .+ and \d+ .+ arrived, making \d+ in all\.", after_review):
        return "State the original fraction and both changes leading to the new total."
    if number == 139 and "use substitution to solve" not in page["instruction"].lower():
        return "Require substitution on the front."
    if number == 140:
        amounts = [value for _, value in quantities(after_review)]
        if len(amounts) != 6 or amounts[0] * amounts[4] == amounts[1] * amounts[3]:
            return "Give two independent mixtures so either solving method determines both weights."
        if not re.search(r"substitution or (?:remove a letter|eliminat)", page["instruction"], re.I):
            return "Name both solving methods on the back."
    return None


def story(item):
    return item["faceKind"] == "story" or item["shape"].startswith("word.") or item["shape"] == "story"


def skill(item):
    value = item.get("question")
    question = value if isinstance(value, dict) else {}
    if item["shape"] == "word.polynomial-quotient":
        return item["shape"], "divide a polynomial by a monomial"
    if item["shape"] == "word.perimeter":
        return item["shape"], "sum the side lengths"
    if item["shape"] == "system.linear" and re.search(r"[/⁄]\d", item["prompt"]):
        return item["shape"], ("fraction expressions" if re.search(r"=[(a-z]", item["prompt"]) else "fraction totals")
    if item["shape"] == "eq.literal":
        left, _, right = item["prompt"].split(", x", 1)[0].partition("=")
        prompt = left if "x" in left else right
        form = "divide" if re.search(r"[/⁄]\d+", prompt) else "multiply" if re.match(r"\s*\d+", prompt) else "isolate"
        return item["shape"], form
    return (item["shape"], str(question.get("method") or question.get("guide") or question.get("kind") or question.get("form") or ""))


def algebra_coefficients(line, *, includes_prose=False):
    """Yield algebra coefficients, including the fractions of constant monomials."""
    for match in re.finditer(r"(?<![\w./])([−+-]?\d+[/⁄][1-9]\d*)(?![\d./])", line):
        yield exact(match[1])
    for match in COEFFICIENT.finditer(line):
        divisor = int(match[3]) if match[3] else 1
        if (includes_prose and re.search(r"\s+[a-z]", match[0], re.I)
                and not re.match(r"\s*[-=+−*/×÷)]", line[match.end():])):
            continue
        if divisor:
            yield exact(match[1] or match[2]) / divisor
    for match in re.finditer(r"(?<![\d./^])([−+-]?\d+(?:[/⁄.]\d+)?)\s*\([^()]*[a-z]", line):
        yield exact(match[1])
    for match in re.finditer(
        r"(?:\([^()]*[a-z][^()]*\)|(?<![\d.a-z])[a-z]{1,3}(?:\^\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?)\s*[/⁄]\s*(\d+)", line, re.I
    ):
        if int(match[1]):
            yield Fraction(1, int(match[1]))


def stem(item):
    text = re.sub(r"\s+", "", NUMBER.sub("#", item["prompt"].lower().replace("−", "-")))
    if (item["shape"] == "eq.literal" or not item["shape"].startswith(("alg.", "eq.", "poly.", "system."))
            or re.search(r"[a-z]{4,}", text)):
        return text
    letters = {}
    return re.sub(r"[a-z]", lambda match: letters.setdefault(match[0], chr(97 + len(letters))), text)


def numeric_metrics(item, *, include_answer_coefficients=True):
    prompt = item["prompt"]
    keys = item["answer"]
    digits = quantities(prompt)
    written_denominators = []
    for line in (prompt, *item["printed"]):
        written_denominators.extend(int(match[1]) for match in re.finditer(r"(?:[/⁄]|\bdivided by )\s*(\d+)(?![\d.])", line, re.I))
    if story(item):
        question = item.get("question")
        question = question if isinstance(question, dict) else {}
        algebra = [question[field] for field in ("expression", "length", "width", "divisor", "total")
                   if isinstance(question.get(field), str)]
        if isinstance(question.get("sides"), list):
            algebra.extend(question["sides"])
        if item["shape"] == "word.monomial-measure":
            algebra.extend(match[0] for match in re.finditer(r"\d+x\b", prompt))
    else:
        algebra = [prompt, *item["printed"]]
    coefficients = [value for line in algebra for value in algebra_coefficients(line)]
    if item["shape"] == "poly.factoring-coefficients" and include_answer_coefficients:
        method = (item.get("question") or {}).get("method")
        square = square_task_signature(item)
        if keys and (method == "middle" or square and square[0] != "middle") and re.fullmatch(r"-?\d+", keys[0]["value"]):
            coefficients.append(Fraction(keys[0]["value"]))
    if item["shape"] in ("word.two-equations", "word.three-quantities"):
        for row, _ in mixture_rows(item) or []:
            coefficients.extend(Fraction(value) for value in row)
    if item["shape"] == "word.two-speeds":
        coefficients.extend(Fraction(speed) for speed in re.findall(r"\b(\d+) km/h\b", prompt))

    if include_answer_coefficients:
        coefficients.extend(value for part in keys if part["kind"] == "simplified-expression"
                            for value in algebra_coefficients(part["value"]))
    answer_denominators = [
        int(token.replace("⁄", "/").split("/")[-1]) for part in keys if part["kind"] != "place-name"
        for token, _ in quantities(part["value"]) if "/" in token or "⁄" in token
    ]
    common = lcm(*written_denominators)
    if item["shape"].startswith("lcm."):
        common = lcm(*(int(value) for _, value in digits if value.denominator == 1 and value > 0))
    solution_denominators = [exact(part["value"]).denominator for part in keys
                             if item["shape"] in ALGEBRA_ANSWER_SHAPES and part["kind"] in ("fraction", "improper-fraction", "decimal")]
    return {
        "commonDenominator": common,
        "algebraSolutionDenominator": max(solution_denominators, default=1),
        "answerDenominator": max(answer_denominators, default=1),
        "integerCoefficient": max((abs(value.numerator) for value in coefficients if value.denominator == 1), default=0),
        "fractionalCoefficientDenominator": max((value.denominator for value in coefficients), default=1),
        "largestInput": max((abs(value) for _, value in digits), default=Fraction(0)),
        "decimalPlaces": max((len(m[1]) for value in [prompt, *(part["value"] for part in keys)]
                              for m in re.finditer(r"\d+\.(\d+)", value)), default=0),
    }


def extrema(measures):
    return {name: max((metrics[name] for metrics in measures), default=0) for name in SIZE_FIELDS}


def opener_comparison(items, solution):
    observed = extrema([numeric_metrics(item, include_answer_coefficients=False) for item in items])
    if not solution:
        return observed, None, {}
    size = extrema([numeric_metrics(solution, include_answer_coefficients=False)])
    over = {name: (observed[name], size[name]) for name in SIZE_FIELDS if observed[name] > size[name]}
    return observed, size, over


def step_for_item(step, row):
    if step.startswith("Start with "):
        clauses = re.split(r"\.\s*Then(?::|\s+practise)\s+", step, maxsplit=1)
        if len(clauses) == 2:
            if row and "-review-" in row:
                return clauses[0]
            if row and "-practice-" in row:
                return clauses[1]
    return step


def trivial_inputs(item):
    prompt = item["prompt"]
    plain = prompt.replace("−", "-")
    tail = re.search(r"(?<![\d.])(\d+\.\d+)\s*-\s*(0\.\d+)(?![\d.])", plain)
    if tail and (exact(tail[1]) - exact(tail[2])).denominator == 1:
        yield "decimal minus its decimal part", tail[0], "The printed subtraction removes only the decimal part."
    for check, pattern in (("group evaluates to a whole", FRACTION_GROUP),
                           ("right side evaluates to a whole", FRACTION_RIGHT_SIDE)):
        for group in pattern.finditer(prompt):
            a, b = exact(group[1]), exact(group[3])
            result = a + b if group[2] == "+" else a - b
            if result.denominator == 1:
                yield check, group[0], "Keep the fractional working in the problem."
    for token, _ in quantities(prompt):
        if re.fullmatch(r"[−+-]?\d+\.\d*0", token):
            yield "trailing decimal zero", token, "Print the decimal in its simplest written form."
    if item["shape"].startswith("lcm."):
        values = [value for _, value in quantities(prompt) if value.denominator == 1 and value > 0]
        for a, b in combinations(values, 2):
            if max(a, b) % min(a, b) == 0:
                yield "redundant LCM operand", [str(a), str(b)], "One listed number divides the other and adds no constraint."


def answer_in_question(item, part):
    variable = part["name"]
    if not re.fullmatch(r"[a-z]", variable):
        return False
    prompt = item["prompt"].replace("−", "-")
    value = part["value"].replace("−", "-")
    assignment = rf"(?<![\da-z]){variable}\s*=\s*{re.escape(value)}(?![\w/⁄]|\.\d)"
    if re.fullmatch(rf"\s*{assignment}\s*[,;]?\s*(?:{variable}\s*=\s*□)?\s*", prompt):
        return True
    return bool(re.search(assignment + rf"\s*[,;.].*\b(?:what is|find|write)\s+{variable}\b", prompt, re.I))


def story_answer_issues(item):
    prompt = item["prompt"]
    parts = item["answer"]
    if re.search(r"\b(?:write|give)\b[^.?]+\b(?:expression|monomial)\b", prompt, re.I) and (
        len(parts) != 1 or parts[0]["kind"] != "simplified-expression"
    ):
        yield "expression requested", "Use one expression field when the question asks for an expression."
    if re.search(r"\b(?:how many of each|find (?:the )?weight of each kind|how long do they spend at each speed)\b", prompt, re.I) and len(parts) != 2:
        yield "two quantities requested", "Give one field for each quantity named by the question."
    if re.search(r"\btens and ones digits\b", prompt, re.I) and [part["kind"] for part in parts] != ["digit", "digit"]:
        yield "two digits requested", "Give the tens digit and the ones digit separate fields."
    if re.search(r"\b(?:1|one) (?:grams|hours|minutes|centimetres|centimeters|kilometres|kilometers)\b", prompt, re.I):
        yield "singular measure", "Spell a unit in the singular when its amount is one."


def bad_story_counts(item):
    discrete = DISCRETE.pattern
    amount = r"[−+-]?(?:\d+ +\d+[/⁄]\d+|\d+[/⁄]\d+|\d+(?:\.\d+)?)"
    for line in (item["prompt"], *item.get("steps", [])):
        for match in re.finditer(rf"(?<![\d./⁄])({amount})\s+({discrete})", line, re.I):
            if exact(match[1]).denominator != 1:
                yield match[0]


def story_calculation(node, values):
    if "number" in node:
        return [Fraction(node["number"])]
    if "slot" in node:
        return [values[node["slot"]]]
    left = story_calculation(node["left"], values)
    right = story_calculation(node["right"], values)
    a, b = left[-1], right[-1]
    result = {"+": lambda: a + b, "-": lambda: a - b, "×": lambda: a * b, "÷": lambda: a / b}[node["op"]]()
    return [*left, *right, result]


def whole_nonnegative(values):
    return all(value >= 0 and Fraction(value).denominator == 1 for value in values)


def discrete_story_steps(item):
    """Return a result and its basis, with None for a question the check cannot verify."""
    shape, prompt, question = (item[field] for field in ("shape", "prompt", "question"))
    bad = list(bad_story_counts(item))
    if bad:
        return False, f"Nonintegral counts appear in print or working: {', '.join(bad)}."
    if shape in ("story", "word.count-and-total", "word.two-equations", "word.three-quantities", "word.reversed-digits"):
        try:
            marked = [exact(part["value"]) for part in item["answer"]]
        except (KeyError, ValueError, ZeroDivisionError):
            return None, "The numeric answer cannot be read."
    if shape == "story":
        try:
            values = {slot["name"]: Fraction(slot["value"]) for slot in question["slots"]}
            intermediates = story_calculation(question["solver"], values)
            money = question["unit"] == "dollars"
        except (KeyError, TypeError, ValueError, ZeroDivisionError):
            return None, "The story calculation cannot be read."
        if money:
            counts = [value for label, value in values.items() if label not in {"total", "base", "coupon"}]
            valid = whole_nonnegative(counts) and whole_nonnegative(100 * value for value in intermediates)
        else:
            valid = whole_nonnegative(intermediates)
        return valid and marked == [intermediates[-1]], "Apply the story calculation and verify each count or exact cent amount."
    if shape == "word.count-and-total":
        if not all(k in question for k in ("firstWeight", "secondWeight", "count", "total")) or len(marked) != 2:
            return None, "The two weights and total count are needed."
        first, second = marked
        mass = first * question["firstWeight"] + second * question["secondWeight"]
        return whole_nonnegative(marked) and first + second == question["count"] and mass == question["total"], (
            "The whole counts must reproduce both givens.")
    if shape in ("word.two-equations", "word.three-quantities"):
        if mixes := mixture_rows(item):
            return all(whole_nonnegative(row) and len(row) == len(marked) and
                       sum(count * value for count, value in zip(row, marked)) == total for row, total in mixes), (
                "Reconstruct each mixture total with whole item counts.")
        if all(part.get("unit") == "g" for part in item["answer"]):
            if re.search(r"\b(?:used|left)\b", prompt) and len(marked) == 2 and all(value > 0 for value in marked):
                return True, "The container story asks for masses and uses a fraction of a continuous quantity."
            return None, "Recover the printed measured givens."
        if len(marked) != 2 or not whole_nonnegative(marked) or not all(marked):
            return False, "Both original counts must be positive integers."
        percentages = [int(value) for value in re.findall(r"(\d+)%", prompt)]
        if percentages:
            return len(percentages) == 2 and whole_nonnegative(value * rate / 100 for value, rate in zip(marked, percentages)), (
                "The stated percentage change or allocation must give whole counts for both groups.")
        if groups := re.search(r"Divide .+ into (\d+) equal groups", prompt):
            first, second = marked
            return whole_nonnegative([second / int(groups[1])]) and first == second / int(groups[1]), (
                "Each equal group must contain a whole count matching the first quantity.")
        return True, "Both original counts and the stated changes use whole objects."
    if shape == "word.reversed-digits":
        return len(marked) == 2 and all(value in range(1, 10) for value in marked), "Both fields are single nonzero digits."
    if shape == "word.expression":
        changes = question.get("changes")
        return (None if changes is None else all(isinstance(value, int) for value in changes)), (
            "All changes to the symbolic count must be whole numbers.")
    if shape == "word.polynomial-quotient" and question.get("form") in ("sharing", "packing"):
        return "/" not in item["answer"][0]["value"], "For a whole x, the item-count expression needs whole coefficients."
    if shape in {"word.one-equation", "word.sentence-equation", "word.two-speeds", "word.perimeter",
                 "word.polynomial-quotient", "word.polynomial-measure", "word.monomial-measure", "word.factored-measure"}:
        return True, "The requested value is an abstract number, time, dimension, area or volume."
    return None, "No discrete-step source check covers this story shape."


def r3_issues(item, step, metrics):
    step = step_for_item(step, item.get("rowId"))
    if metrics["answerDenominator"] > 60:
        yield "answerDenominator", metrics["answerDenominator"], 60
    for part in item["answer"]:
        for raw, value in quantities(part["value"]):
            if not re.search(r"[/⁄]", raw):
                continue
            rest = value.denominator
            for prime in (2, 3, 5, 7, 11):
                while rest % prime == 0:
                    rest //= prime
            if rest > 1:
                yield "answerDenominatorPrime", value.denominator, 12
    if metrics["decimalPlaces"] > 3 and not re.search(r"thousandths", step, re.I):
        yield "decimalPlaces", metrics["decimalPlaces"], 3
    if item["shape"] in ALGEBRA_ANSWER_SHAPES:
        highest = metrics["algebraSolutionDenominator"]
        if highest > 12:
            yield "algebraSolutionDenominator", highest, 12
        if item["shape"] in SYSTEM_ANSWER_SHAPES and highest > 1 and not FRACTION_ANSWERS.search(step):
            yield "systemSolutionDenominator", highest, 1
    for part in item["answer"]:
        if part["kind"] not in ("fraction", "improper-fraction"):
            continue
        for token, value in quantities(part["value"]):
            if ("/" in token or "⁄" in token) and int(token.replace("⁄", "/").split("/")[-1]) != value.denominator:
                yield "unsimplifiedAnswer", token, str(value)
    if story(item):
        text = item["prompt"] + " " + " ".join(p["value"] for p in item["answer"])
        if re.search(r"\d+\.\d+(?:\.{3}|…)|\d+\.\(\d+\)", text):
            yield "repeatingDecimalStory", text, "an exact whole, mixed, or terminating decimal amount"


def ruled_directions(page):
    number = page["page"]
    expected = RULING_DIRECTIONS.get(number)
    if expected is None:
        return None
    issues = []
    if page["instruction"] != expected:
        issues.append(("ruled page direction", page["instruction"], expected))
    shapes = {item["shape"] for item in page["items"]}
    if number in MIXED_STORY_PAGE_TASKS:
        allowed = MIXED_STORY_PAGE_TASKS[number]
        if shapes != allowed:
            issues.append(("ruled page tasks", sorted(shapes), sorted(allowed)))
        for item in page["items"]:
            shape = item["shape"]
            if shape not in allowed:
                continue
            patterns = MIXED_STORY_TASKS[shape]
            if number == 216 and shape == "word.two-equations":
                patterns = (r"how many of each did the .+ sell last year\?",)
            if not all(re.search(pattern, item["prompt"], re.I) for pattern in patterns):
                issues.append(("question-local direction", item["prompt"], "Name the result and any required equation."))
    else:
        allowed = MIXED_ALGEBRA_TASKS[number]
        if shapes != allowed:
            issues.append(("ruled page tasks", sorted(shapes), sorted(allowed)))
    return issues


def unmatched_directions(page):
    for item in page["items"]:
        shape = item["shape"]
        if shape in LOCAL_TASKS:
            if not re.search(LOCAL_TASKS[shape], item["prompt"], re.I):
                yield item, "The question itself must name the result to write."
        elif shape in PRACTICE_DIRECTIONS:
            direction = page["instruction"]
            if not re.search(PRACTICE_DIRECTIONS[shape], direction, re.I):
                yield item, "The page direction must describe the operation shown."
        else:
            yield item, None


def solution_problems(page):
    if "solutionProblems" in page:
        return page["solutionProblems"]
    return [page["solutionProblem"]] if page.get("solutionProblem") else []


def factoring_solution_matches(page):
    methods = [skill(problem) for problem in solution_problems(page)]
    expected = [("poly.factoring-coefficients", "middle"), ("poly.factoring-coefficients", "prime")]
    return page.get("fixedSolution") is True and "Solution" in page.get("solution", []) and methods == expected


MIXTURE_PAGES = (79, 80, 159, 160, 179, 180)


def mixture_rows(item):
    prompt = item["prompt"]
    question = item.get("question") or {}
    if item["shape"] == "word.two-equations":
        direct = re.fullmatch(r"(\d+) [a-z ]+ and (\d+) of the [a-z ]+ weigh (\d+) g\. "
                              r"(\d+) of the [a-z ]+ and (\d+) [a-z ]+ weigh (\d+) g\. .+", prompt)
        if direct:
            a, b, wa, c, d, wb = map(int, direct.groups())
            return [([a, b], wa), ([c, d], wb)]
        start = r"Mix A has (\d+) [a-z ]+ and (\d+) [a-z ]+\. It weighs (\d+) g\. Mix B has "
        task = r"\. (.+?) (?:Write an equation for each mix\. )?Find the weight of each kind in grams\."
        given = re.fullmatch(start + r"(\d+) of the [a-z ]+ and (\d+) of the [a-z ]+" + task, prompt)
        if not given:
            given = re.fullmatch(start + r"(\d+) and (\d+) respectively" + task, prompt)
        if not given:
            return None
        a, b, wa, c, d = map(int, given.groups()[:5])
        weight = recovered_weight(given[6], "B", wa, [a, b], [c, d])
        return [([a, b], wa), ([c, d], weight)] if weight else None
    if item["shape"] != "word.three-quantities":
        return None
    counts = r"\((\d),(\d),(\d)\)"
    direct = re.fullmatch(r"Read each mix in this order: [a-z ,]+\. Mixes " + counts + ", " + counts + " and " + counts +
                          r" weigh (\d+), (\d+) and (\d+) g, respectively\. Find each item's weight\.", prompt)
    if direct:
        nums = list(map(int, direct.groups()))
        return [(nums[3 * i:3 * i + 3], nums[9 + i]) for i in range(3)]
    alternate = re.fullmatch(r"Count [a-z ,]+ in that order\. Mix A " + counts + r" weighs (\d+) g\. B " +
                             counts + r" weighs (\d+) g\. C uses " + counts + r"\. (.+) Find each item's weight\.", prompt)
    if not alternate:
        return None
    nums = list(map(int, alternate.groups()[:11]))
    totals = [nums[3], nums[7], recovered_weight(alternate[12], "C", nums[3], nums[:3], nums[8:11])]
    measured = [(nums[0:3], totals[0]), (nums[4:7], totals[1]), (nums[8:11], totals[2])]
    return measured if totals[2] and measured == [(trial["amounts"], trial["weight"]) for trial in question.get("trials", [])] else None


def recovered_weight(tail, mix, first, before, after):
    if combined := re.fullmatch(rf"(?:Mixes )?A and {mix} together weigh (\d+) g\.", tail):
        return int(combined[1]) - first if int(combined[1]) > first else None
    if copied := re.fullmatch(rf"Two copies of (?:mix )?{mix} weigh (\d+) g(?: altogether)?\.", tail):
        total = int(copied[1])
        return total // 2 if total > 0 and total % 2 == 0 and max(after) * 2 <= 12 else None
    if changed := re.fullmatch(rf"(?:Mix )?{mix} weighs (\d+) g (more|less) than (?:mix )?A\.", tail):
        weight = first + (1 if changed[2] == "more" else -1) * int(changed[1])
        if sum(a != b for a, b in zip(before, after)) >= 2 and weight > 0:
            return weight
    return None


def mixture_problem(number, item):
    rows = mixture_rows(item)
    if not rows:
        return "Recover each mixture total from the given amounts and comparisons."
    matrix, totals = zip(*rows)
    review = "-review-" in item.get("rowId", "")
    weights = [exact(part["value"]) for part in item["answer"] if part.get("unit") == "g"]
    if len(weights) != len(rows) or any(value.denominator != 1 or not 1 <= value <= 30 for value in weights):
        return "Give one realistic positive whole weight in grams for every kind of item."
    if [sum(coefficient * value for coefficient, value in zip(row, weights)) for row in matrix] != list(totals):
        return "The marked weights must reproduce every stated and recovered total."
    if any(not 0 <= coefficient <= 12 for row in matrix for coefficient in row):
        return "Keep each written algebra coefficient within 12."
    if number in (79, 80):
        (a, b), (c, d) = matrix
        if not min(a, b, c, d) or a == c or b == d or a * d == b * c:
            return "Use independent equations that need scaling before elimination."
        one = max(a, c) % min(a, c) == 0 or max(b, d) % min(b, d) == 0
        if one != (number == 79 or review):
            return "Match the ladder's one-equation or two-equation scaling."
        return None
    (a, b, c), (d, e, f), (g, h, i) = matrix
    if a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) == 0:
        return "Use three independent mixture equations."
    expected_two = number == 180 and not review
    if any(0 in row for row in matrix[:2]) or (0 in matrix[2]) != expected_two:
        return "Use exactly the number of unknowns prescribed for this ladder row."
    if number == 160 and not review and any(len(set(row)) != 3 for row in matrix):
        return "Use distinct coefficients for all three amounts in the practice equations."
    return None


def repeated_book_questions(page, last_seen):
    current_sheet = (page["page"] - 1) // 2
    for index, model in enumerate(solution_problems(page), 1):
        yield from observe_book_question(page, current_sheet, last_seen, model, f"Solution {index}")
    for item in page["items"]:
        yield from observe_book_question(page, current_sheet, last_seen, item, f"Question {item['number']}")


def complete_factoring_book_key(item):
    shape = item["shape"]
    question = item.get("question") or {}
    if shape in ("poly.factor-quadratic", "poly.factor-monic"):
        terms = signed_polynomial_terms(question.get("polynomial", ""))
    elif shape == "poly.factoring-coefficients" and question.get("method") == "quadratic":
        terms = signed_polynomial_terms(question.get("expression", ""))
    else:
        return None
    return ("fully factor", tuple(sorted(term.lstrip("+") for term in terms))) if terms else None


def observe_book_question(page, current_sheet, last_seen, item, label):
    identity = item.get("fixedBookKey")
    if not isinstance(identity, str) or not identity:
        yield "missing", label, None
        return
    key = (page["region"], complete_factoring_book_key(item) or identity)
    previous = last_seen.get(key)
    last_seen[key] = current_sheet, page["page"], label
    if previous and current_sheet - previous[0] < 36:
        yield "repeat", label, previous[1:]


LADDER_FAMILIES = (
    ("early", EARLY_REVIEW_STEPS), ("elimination", ELIMINATION_STEPS), ("pair", PAIR_TRANSFORMATIONS),
    ("triple", TRIPLE_STEPS), ("story-equation", EQUATION_AND_STORY_STEPS), ("monomial", MONOMIAL_STEPS),
    ("expansion", POLYNOMIAL_EXPANSION_STEPS), ("factoring", FACTORING_STEPS),
    ("non-monic", NONMONIC_FACTORING_STEPS), ("bracket", BRACKET_FACTORING_STEPS),
)
STORY_SHEETS = frozenset((*RELATIONAL_STORY_PAGES, *GEOMETRY_STORY_PAGES, *MIXTURE_PAGES))
SQUARE_OF_A_SUM_PAGES = (281, 282)
MIXED_STEPS = frozenset((
    ("early", "mixed terms"), ("early", "mixed fraction equations"), ("elimination", "choose-y"),
    ("elimination", "negative-mix"), ("elimination", "other-letters"), ("elimination", "choose-letter"),
    ("elimination", "mix-scaling"), ("pair", "rearrange-decimal-fraction-mix"), ("pair", "fraction-form-mix"),
    ("pair", "choose-method"), ("pair", "choose-method-mix"), ("triple", "mix"), ("monomial", "mix products and powers"),
    ("monomial", "mix expanding and dividing"), ("expansion", "mix products"), ("expansion", "mix identities"),
    ("factoring", "topic factor mix"), ("factoring", "difference and trinomial mix"), ("non-monic", "non-monic mix"),
    ("bracket", "repeated bracket mix"), ("bracket", "bracket substitution mix"),
))
SMALL_VALUE_STEP = re.compile(r"\bsmall (?:numbers|multipliers|coefficients)\b", re.I)
LARGER_VALUE_STEP = re.compile(r"\b(?:larger|bigger) (?:numbers|coefficients|values)\b", re.I)
STORY_GROUPS = {
    "word.two-equations": "two equations from a story", "word.count-and-total": "two equations from a story",
    "word.three-quantities": "three equations from a story", "word.monomial-measure": "a measure from an expression",
    "word.polynomial-measure": "a measure from an expression", "word.polynomial-quotient": "a measure from an expression",
    "word.factored-measure": "a measure from an expression",
}
COLLECT_PROCEDURES = {
    "fraction terms": "collect fraction coefficients", "inline brackets": "remove brackets after a sign",
    "distribute and collect": "multiply out a bracket", "clear fractions and collect": "clear denominators",
}
PAIR_PROCEDURES = {
    "rearrange": "collect into standard form", "rearrange-y": "collect into standard form",
    "expand": "expand brackets in a system", "one-tenths": "clear decimals in a system",
    "hundredths": "clear decimals in a system", "two-decimals-fraction-answer": "clear decimals in a system",
    "one-fraction": "clear fractions in a system", "two-fractions": "clear fractions in a system",
    "clear": "clear fractions in a system", "clear-negative": "clear fractions in a system",
    "bracket-both": "clear fractions in a system", "bracket-and-coefficient": "clear fractions in a system",
    "fraction-multiple": "clear a fractional multiple", "decimal-and-expand": "clear decimals in a system",
}
FACTOR_PROCEDURES = {
    "common factor": "take out a common factor", "number and letter factor": "take out a common factor",
    "three-term common factor": "take out a common factor", "common bracket": "take out a common bracket",
    "complete square": "complete a square", "perfect square": "factor a perfect square",
    "negative two-letter square": "factor a perfect square", "common factor then square": "factor a perfect square",
    "difference of squares": "factor a difference of squares", "square coefficient": "factor a difference of squares",
    "two-letter difference": "factor a difference of squares", "common factor then difference": "factor a difference of squares",
    "monic product and sum": "factor by product and sum", "negative middle": "factor by product and sum",
    "negative last": "factor by product and sum", "power difference": "factor a difference of fourth powers",
    "missing middle": "find a missing middle coefficient", "started prime brackets": "complete prime factor brackets",
    "unguided prime": "factor a prime leading coefficient", "several leading factor pairs": "try leading factor pairs",
    "two-letter trinomial": "factor a two-letter trinomial", "common factor before trinomial": "take out a common factor",
    "one squared bracket": "take out a common bracket", "bracket and letter": "take out a common bracket",
    "bracket and common number": "take out a common bracket", "common bracket power": "take out a common bracket",
    "simplify after bracket": "simplify after a common bracket", "opposite brackets": "reverse an opposite bracket",
    "bracket and variable powers": "take out a bracket and variable powers", "factor after bracket": "factor again after a bracket",
    "perfect bracket square": "factor a square of a bracket", "non-square bracket trinomial": "factor a bracket trinomial",
    "simplify both factors": "simplify factors of a bracket trinomial", "difference with a bracket": "factor a bracket difference of squares",
    "factor another square": "factor a difference of squares twice", "fourth powers": "factor a difference of fourth powers",
}
GENERIC_MONOMIAL_FORMS = {"monomial multiplication": "multiply different letters", "monomial power": "raise a monomial",
                          "monomial division": "divide only powers", "expand": "distribute one monomial"}
EXPANSION_IDENTITIES = ("square sum", "square difference", "scaled square", "nested square", "conjugates", "same-term product")


def ladder_step(number):
    """Return the method family and the required method of a face's practice rows."""
    if number in STORY_SHEETS:
        return "story", None
    if number in SQUARE_OF_A_SUM_PAGES:
        return "expansion", "square sum"
    for name, steps in LADDER_FAMILIES:
        if number in steps and isinstance(steps[number], tuple):
            return name, steps[number][0]
    front = number if number % 2 else number - 1
    for name, steps in LADDER_FAMILIES:
        if front in steps:
            value = steps[front]
            return name, value[0] if isinstance(value, tuple) else value
    return None, None


def method_tags(family, item):
    """The fine ladder forms a question exhibits, measured from its content."""
    if family == "early":
        return {early_review_method(item)} - {None}
    if family == "story-equation":
        return {equation_and_story_method(item)} - {None}
    if family == "elimination":
        return {kind for kind in ELIMINATION_STEPS.values() if elimination_step_matches(kind, [item])}
    if family == "pair":
        return pair_forms(item)
    if family == "triple":
        return triple_features(item)[0]
    if family == "monomial":
        return monomial_forms(item)
    if family == "expansion":
        tags = {tag for tag in polynomial_expansion_forms(item) if isinstance(tag, str)}
        return tags | ({"square sum"} if square_of_sum_form(item) else set())
    if family == "factoring":
        return factor_method_forms(item)
    if family == "non-monic":
        return nonmonic_forms(item)
    if family == "bracket":
        return bracket_factoring_forms(item)
    if family == "story":
        return {story_template(item)}
    return set()


def square_of_sum_form(item):
    expression = (item.get("question") or {}).get("expression", "")
    square = re.fullmatch(r"\(([^()]+)\)\^2", expression.replace(" ", ""))
    return bool(item["shape"] == "poly.expand-identity" and square and len(signed_polynomial_terms(square[1])) == 2
                and not signed_polynomial_terms(square[1])[1].startswith("-"))


def system_rows(item):
    rows = []
    for equation in item["prompt"].replace("−", "-").replace(" ", "").split(";"):
        if not re.fullmatch(r"-?(?:[1-9]\d?)?[a-z](?:[+-](?:[1-9]\d?)?[a-z])*=-?\d+", equation):
            return None
        terms = re.findall(r"([+-]?)(\d*)([a-z])", equation.split("=")[0])
        if len({name for _, _, name in terms}) != len(terms):
            return None
        rows.append({name: (-1 if sign == "-" else 1) * int(value or "1") for sign, value, name in terms})
    return rows


def elimination_multipliers(rows):
    """The fewest equations that must be multiplied before some letter can be removed."""
    best = None
    for name in sorted(set().union(*rows)):
        values = [abs(row[name]) for row in rows if name in row]
        if len(values) < 2:
            continue
        multiple = lcm(*values)
        best = min(best if best is not None else 99, sum(multiple // value > 1 for value in values))
    return best


def procedures(item, instruction="", story_sheet=False):
    """The written procedures a question requires, named independently of its page."""
    shape = item["shape"]
    prompt = item["prompt"].replace("−", "-")
    question = item.get("question") if isinstance(item.get("question"), dict) else {}
    if shape == "alg.collect-terms":
        return {COLLECT_PROCEDURES.get(early_review_method(item), "collect like terms")}
    if shape == "alg.column-binomial":
        return {"collect in columns"}
    if shape == "word.perimeter":
        return {"perimeter from letter lengths"}
    if shape == "alg.substitute-exact":
        return {"substitute a value in brackets"} | ({"square a substituted value"} if re.search(r"\^2|²", prompt) else set())
    if shape in ("eq.linear-exact", "eq.fraction"):
        equation = question.get("equation", prompt)
        left, _, right = equation.partition("=")
        found = {"solve a linear equation"}
        if re.search(r"[/⁄]", equation):
            found.add("clear fractions in an equation")
        if "x" in left and "x" in right:
            found.add("collect x on one side")
        if re.search(r"\d\s*\(", equation):
            found.add("expand brackets first")
        return found
    if shape == "eq.literal":
        method = equation_and_story_method(item)
        found = {"rearrange a literal equation"}
        if method == "literal divide":
            found.add("clear fractions in an equation")
        if method == "literal two steps":
            found.add("undo two operations")
        return found
    if shape == "word.one-equation":
        return {"number puzzle equation"} | ({"clear fractions in an equation"} if question.get("operation") == "divide" else set())
    if shape == "word.sentence-equation":
        method = equation_and_story_method(item)
        if method == "literal sentence":
            return {"rearrange a literal equation"}
        return {"sentence to equation"} | ({"collect x on one side"} if method == "number on both sides" else set())
    if shape in ("story", "word.expression", "word.reversed-digits", "word.two-speeds"):
        method = equation_and_story_method(item)
        return {"story: " + method} if method else set()
    if shape in STORY_GROUPS:
        method = equation_and_story_method(item) if shape in ("word.two-equations", "word.count-and-total") else None
        return {"story: " + (method if method and not story_sheet else STORY_GROUPS[shape])}
    if shape == "system.linear":
        lines = prompt.replace(" ", "").split(";")
        letters = set(re.findall(r"[a-z]", prompt))
        guide = question.get("guide")
        found = set()
        if guide == "compare-triples":
            found.add("compare scaled systems")
        if len(lines) == 4:
            found.add("add all four equations")
            return found | ({"subtract equations in pairs"} if re.search(r"subtract", instruction, re.I) else set())
        if len(lines) == 3:
            found.add("remove one letter from two pairs")
            if any(re.match(r"^[xyz]=.*[xyz]", line) for line in lines):
                found.add("substitute an isolated letter")
            if any(re.search(r"\d\(", line) for line in lines):
                found.add("collect each equation first")
            if any(len(set(re.findall(r"[xyz]", line))) == 2 for line in lines):
                found.add("keep the shorter equation")
            rows = system_rows(item)
            if rows and elimination_multipliers(rows):
                found.add("multiply before removing a letter")
            return found
        if re.search(r"both methods|elimination and substitution", instruction, re.I):
            found.add("compare both solving methods")
        substitution = re.search(r"substitut|put .+ into|use the equation that already gives", instruction, re.I)
        isolated = any(re.match(r"^[xy]=.*[xy]", line) for line in lines) and not any(
            re.fullmatch(r"[xy]=\(\d+/\d+\)[xy]", line) for line in lines)
        if isolated:
            found.add("substitute an isolated letter" if substitution else "collect into standard form")
        elif substitution and not re.search(r"remove a letter|eliminat", instruction, re.I):
            found.add("isolate a letter, then substitute")
        found.update(PAIR_PROCEDURES[tag] for tag in pair_forms(item) if tag in PAIR_PROCEDURES)
        if "fraction-multiple-and-bracket" in pair_forms(item):
            found.update(("clear a fractional multiple", "clear fractions in a system"))
        if "decimal-and-bracket" in pair_forms(item):
            found.update(("clear decimals in a system", "clear fractions in a system"))
        if "decimal-and-expand" in pair_forms(item):
            found.add("expand brackets in a system")
        rows = system_rows(item)
        if rows and len(rows) == 2 and letters <= set("abcdefghijklmnopqrstuvw") | {"x", "y"}:
            multipliers = elimination_multipliers(rows)
            found.add(("remove a matched letter", "multiply one equation", "multiply both equations")[min(multipliers, 2)]
                      if multipliers is not None else "remove a matched letter")
        return found
    if shape in ("alg.multiply-monomials", "alg.power-monomials", "alg.divide-monomials",
                 "poly.distribute-monomial", "poly.divide-monomial"):
        forms = monomial_forms(item)
        specific = {form for form in forms if form not in GENERIC_MONOMIAL_FORMS}
        return specific or {GENERIC_MONOMIAL_FORMS[form] for form in forms if form in GENERIC_MONOMIAL_FORMS}
    if shape == "poly.expand-product":
        return {"multiply every term by every term"} if polynomial_expansion_forms(item) else set()
    if shape == "poly.expand-identity":
        forms = polynomial_expansion_forms(item) | ({"square sum"} if square_of_sum_form(item) else set())
        return {form for form in forms if form in EXPANSION_IDENTITIES}
    if shape.startswith("poly.factor"):
        specific = factor_method_forms(item)
        if specific & {"perfect square", "difference of squares"}:
            specific -= {"monic product and sum", "negative middle", "negative last"}
        tags = specific | bracket_factoring_forms(item) | (set() if specific else nonmonic_forms(item))
        return {FACTOR_PROCEDURES[tag] for tag in tags if tag in FACTOR_PROCEDURES}
    return set()


def face_procedures(page, item):
    return procedures(item, page.get("instruction", ""), page["page"] in STORY_SHEETS)


def fixed_solution(page):
    return bool(page and (page.get("fixedSolution") or page.get("authoredSolution"))
                and "Solution" in page.get("solution", []) and solution_problems(page))


def step_rows(page):
    """Split a back into its opening review row and the rows practising its own step."""
    items = page["items"]
    if page["side"] == "back" and len(items) > 1:
        return items[:1], items[1:]
    return [], items


def taught_procedures(region, number, by_face):
    """Procedures shown by fixed Solutions on fronts up to this face, with the first page of each."""
    taught = {}
    front = number if number % 2 else number - 1
    for page_number in range(1, front + 1, 2):
        model = by_face.get((region, page_number))
        if not fixed_solution(model):
            continue
        for problem in solution_problems(model):
            for name in face_procedures(model, problem):
                taught.setdefault(name, page_number)
    return taught


def solution_coverage_issue(page, by_face):
    """Every procedure on a face must be shown by a fixed Solution at or before its sheet."""
    number = page["page"]
    taught = taught_procedures(page["region"], number, by_face)
    sources = {}
    for item in page["items"]:
        required = face_procedures(page, item)
        if not required:
            return f"Question {item['number']} ({item['shape']}) has no named procedure.", {}
        for name in sorted(required):
            if name not in taught:
                return f"Question {item['number']} first needs '{name}' without a fixed Solution.", {}
            sources[name] = taught[name]
    front = by_face.get((page["region"], number if number % 2 else number - 1))
    if page["side"] == "front" and fixed_solution(page):
        shown = set().union(*(face_procedures(page, problem) for problem in solution_problems(page)))
        practice = set().union(*(face_procedures(page, item) for item in page["items"]))
        if practice and not shown & practice:
            return "The fixed Solution shows a different procedure from the practice on this side.", {}
    if front is None:
        return "The sheet front is missing.", {}
    return None, sources


def step_practice(region, number, by_face):
    """The practice rows of a ladder step with the face each row is printed on."""
    front = number if number % 2 else number - 1
    rows = []
    for face in (front, front + 1):
        page = by_face.get((region, face))
        if page and ladder_step(face) == ladder_step(number):
            rows.extend((page, item) for item in step_rows(page)[1])
    return rows


def numeric_peak(rows):
    return max((max(numeric_metrics(item)["largestInput"], numeric_metrics(item)["integerCoefficient"])
                for _, item in rows), default=Fraction(0))


def refined_form(family, method, page, item):
    """Forms whose ladder novelty is narrower than their shared classifier tag."""
    prompt = item["prompt"].replace("−", "-").replace(" ", "")
    if (family, method) == ("pair", "bracket-both"):
        return "bracket-both" in pair_forms(item) and bool(re.search(r"\((?=[^()]*x)(?=[^()]*y)[^()]*\)/\d", prompt))
    if (family, method) == ("pair", "bracket-and-coefficient"):
        return any(re.search(r"\([^()]*[xy][^()]*\)/\d", line) and re.search(r"\(\d+/\d+\)[xy]", line)
                   for line in prompt.split(";"))
    if family == "elimination" and method in ("check", "subtract", "add"):
        operation = "add" if method == "add" else "subtract"
        return any(option[:2] == (1, 1) and option[2] == operation for option in elimination_options(item).values())
    if (family, method) == ("pair", "compare-with-isolated"):
        return "compare both solving methods" in face_procedures(page, item)
    return method in method_tags(family, item)


def chosen_letters(items):
    return {triple_features(item)[1] for item in items} - {None}


def progression_issue(page, by_face, ladder_pages):
    """Prove that a face after the opening sheets climbs from the previous step of its topic."""
    number, region = page["page"], page["region"]
    family, method = ladder_step(number)
    if family is None:
        return "No ladder method covers this side.", None
    front = number if number % 2 else number - 1
    if page["side"] == "back" and fixed_solution(page):
        return "The back practises without a worked panel.", None
    bridge = bridge_row(page) if family == "story-equation" else None
    current = [(page, item) for item in step_rows(page)[1] if item is not bridge]
    earlier_front = front - 2
    earlier_page = by_face.get((region, number - 1)) if page["side"] == "back" else None
    if earlier_page and family in ("early", "story-equation") and ladder_step(number - 1) != (family, method):
        earlier = [(earlier_page, item) for item in step_rows(earlier_page)[1]]
        earlier_step = ladder_pages.get(number - 1, {}).get("step", "")
    else:
        earlier = step_practice(region, earlier_front, by_face)
        earlier_step = ladder_pages.get(earlier_front, {}).get("step", "")
    step = current if family in ("early", "story-equation", "story") else step_practice(region, number, by_face)
    if not current or not earlier:
        return "The side or its previous step has no practice rows.", None
    if (family, method) in MIXED_STEPS:
        topic_start = front - (ladder_pages.get(front, {}).get("sheet", 1) - 1) * 2
        shown = {earlier_method for earlier_front_page in range(topic_start, front, 2)
                 if (earlier_method := ladder_step(earlier_front_page)[1])
                 and any(refined_form(family, earlier_method, face, item) for face, item in step)}
        if len(shown) < 2:
            return "A mixed step must combine at least two earlier steps of its topic.", None
        return None, {"kind": "mixed earlier steps", "steps": sorted(shown)}
    if family == "story":
        templates = {story_template(item) for _, item in current}
        before = {story_template(item) for _, item in earlier}
        if not templates - before:
            return "The story side repeats only earlier story forms.", None
        return None, {"kind": "new story form", "forms": sorted("/".join(t) for t in templates - before)}
    now = [refined_form(family, method, face, item) for face, item in current]
    before = [refined_form(family, method, face, item) for face, item in earlier]
    if (family, method) == ("triple", "choose-letter"):
        letters, earlier_letters = chosen_letters(item for _, item in current), chosen_letters(item for _, item in earlier)
        if len(letters) > 1 and len(earlier_letters) <= 1:
            return None, {"kind": "choice of letter varies", "letters": sorted(letters)}
        return "The chosen letter must vary where the step teaches the choice.", None
    if all(now) and not any(before):
        return None, {"kind": "new form", "form": method}
    if all(now) and not all(before):
        return None, {"kind": "form on every row", "form": method, "earlierRows": f"{sum(before)}/{len(before)}"}
    current_procedures = [face_procedures(face, item) for face, item in current]
    new_procedures = set.intersection(*current_procedures) - set().union(*(face_procedures(face, item) for face, item in earlier))
    if all(now) and new_procedures:
        return None, {"kind": "new procedure", "form": method, "procedures": sorted(new_procedures)}
    current_tags = [method_tags(family, item) for _, item in current]
    novel = set.intersection(*current_tags) - set().union(*(method_tags(family, item) for _, item in earlier))
    if not all(now) and novel:
        return None, {"kind": "ruled task", "forms": sorted(map(str, novel))}
    repeat_of = next((page_number for page_number in range(earlier_front, 0, -2)
                      if ladder_step(page_number) == (family, method)), None)
    small_before = SMALL_VALUE_STEP.search(earlier_step)
    if repeat_of is not None or small_before or LARGER_VALUE_STEP.search((ladder_pages.get(number) or {}).get("step", "")):
        reference = step_practice(region, repeat_of, by_face) if repeat_of else earlier
        if all(now) and numeric_peak(step) > numeric_peak(reference):
            return None, {"kind": "larger values", "comparisonPage": repeat_of or earlier_front,
                          "earlier": str(numeric_peak(reference)), "current": str(numeric_peak(step))}
        return "A repeated or larger-value step must use larger values than its earlier practice.", None
    if not all(now):
        return f"Every practice row must show {method}.", None
    return f"The previous step already practises {method} on every row.", None


def report_for(atlas, approvals, ladder, evidence):
    from workbook_level_8_solution import factoring_echoes, rederive_solution

    printed_pages = atlas["pages"]
    pages = [source_spelling_page(p) for p in printed_pages]
    expected = {(region, page) for region in ("CA", "US") for page in range(1, 401)}
    present = {(p["region"], p["page"]) for p in pages}
    problems = collections.defaultdict(list)
    omissions = collections.defaultdict(list)
    populations = collections.Counter()
    bounds = collections.defaultdict(lambda: collections.defaultdict(Fraction))
    exceptions = []
    opener_sizes = []
    progression_rows = []
    coverage_rows = []
    climb_rows = []
    discrete_rows = []
    by_topic = collections.defaultdict(list)
    by_sheet = collections.defaultdict(list)
    ladder_pages = {p["unicaPage"]: p for p in ladder["lines"]}
    titles = approvals["topics"]

    def finding(rule, page, check, current, proposed, reason):
        problems[rule].append({
            "region": page["region"], "page": page["page"], "topic": page["topic"], "check": check,
            "current": current, "proposed": proposed, "reason": reason,
        })

    def needs(rule, page, check, reason):
        omissions[rule].append({
            "region": page["region"], "page": page["page"], "topic": page["topic"], "check": check, "reason": reason,
        })

    omissions["bundle"] = [
        {"check": "required face", "region": region, "page": page, "reason": "The requested atlas face is missing."}
        for region, page in sorted(expected - present)
    ]
    if len(pages) != len(present) or present - expected:
        omissions["bundle"].append({"check": "unique inventory", "reason": "The inventory contains duplicates or out-of-range faces."})
    if set(ladder_pages) != set(range(1, 401)) or len(ladder["lines"]) != 400 or len(titles) != 20:
        omissions["bundle"].append({"check": "level approvals", "reason": "The approved topic map or ladder is incomplete."})
    if atlas.get("trackedDiffSha256"):
        omissions["bundle"].append({"check": "exact head", "reason": "The model came from tracked changes outside its recorded commit."})
    if evidence and (evidence.get("head"), evidence.get("bankSha256")) != (atlas["head"], atlas["bankSha256"]):
        omissions["bundle"].append({"check": "evidence identity", "reason": "Print evidence belongs to a different commit or bank."})
        evidence = {}
    else:
        evidence = evidence or {}
    face_evidence = evidence.get("faces", {})
    seen_skills = collections.defaultdict(set)
    book_questions = {}
    front_by_sheet = {(p["region"], p["sheet"]): p for p in pages if p["side"] == "front"}
    topic_opener = {(p["region"], p["topic"]): p for p in pages
                    if ladder_pages.get(p["page"], {}).get("sheet") == 1 and p["side"] == "front"}
    by_face = {(p["region"], p["page"]): p for p in pages}
    square_sheet_checks = {}
    for region in ("CA", "US"):
        front, back = by_face.get((region, 281)), by_face.get((region, 282))
        if front and back:
            square_sheet_checks[region] = list(square_of_sum_sheet_issues(front, back))
            for rule, check, current, proposed, reason in square_sheet_checks[region]:
                finding(rule, front, check, current, proposed, reason)
    fixed_openers = collections.defaultdict(list)
    for p in pages:
        if ladder_pages.get(p["page"], {}).get("sheet", 0) in (1, 2):
            for index, problem in enumerate(solution_problems(p)):
                fixed_openers[(p["region"], p["topic"], skill(problem))].append((p["page"], index))
    quotient_keys = {}
    for page in sorted(pages, key=lambda p: (p["region"], p["page"])):
        region, number, topic = (page[k] for k in ("region", "page", "topic"))
        items = page["items"]
        if not items or any(not item.get("prompt") or not item.get("answer") for item in items):
            needs("R4", page, "trivialAndSelfAnsweringAudit", "Every question needs a readable prompt and marked answer.")
        by_topic[(region, topic)].append(page)
        by_sheet[page["sheet"]].append(page)
        for kind, label, previous in repeated_book_questions(page, book_questions):
            if kind == "missing":
                needs("R1", page, "fixed book question identity", f"{label} needs the publisher's question key to check book-wide repeats.")
            else:
                finding("R1", page, "question repeated inside a book", [previous, (number, label)], None,
                        "One book can include both occurrences within 36 sheets.")
        populations["items"] += len(items)
        populations["pairs"] += len(items) * (len(items) - 1) // 2
        metadata = ladder_pages.get(number)
        if not metadata or metadata["code"] != topic or metadata["side"] != ("a" if page["side"] == "front" else "b"):
            finding("R2", page, "ladder placement", topic, metadata, "The printed face must follow its approved ladder entry.")
        approved = titles.get(topic, {}).get("title")
        if approved != page["title"]:
            finding("R2", page, "approved title", page["title"], approved, "Use the Unica-approved Level 8 title.")
        proof = face_evidence.get(f"{region}:{number}", {})
        solution = page["solution"]
        for pair in factoring_echoes(page):
            finding("R1", page, "same factoring task", pair, None, "Use distinct factorizations on the same face.")
        for line in rederive_solution(page):
            finding("R2", page, "Solution middle line", line, None, "Re-derive the printed step from the givens.")
        if echo_solution(solution, solution_problems(page)):
            finding("R2", page, "echo Solution", solution, None, "Show a calculation that leads to the answer.")
        for item in (*items, *solution_problems(page)):
            if item["shape"] == "poly.divide-monomial":
                quotient = item["question"]["quotient"]
                numerator = quotient.split(")/(", 1)[0][1:]
                terms = signed_polynomial_terms(numerator)
                coefficients = {int(re.match(r"\d*", term.lstrip("+-"))[0] or 1) for term in terms}
                if len(coefficients) == 1:
                    finding("R1", page, "uniform dividend coefficients", quotient, None, "Vary the coefficients of the dividend.")
                answer = item["answer"][0]["value"]
                letters = {letter: chr(97 + i) for i, letter in enumerate(sorted(set(re.findall(r"[a-z]", answer))))}
                form = re.sub(r"[a-z]", lambda match: letters[match[0]], answer)
                key = (region, topic, form)
                previous = quotient_keys.setdefault(key, (number, quotient))
                if previous[1] != quotient or previous[0] != number:
                    finding("R1", page, "repeated quotient after renaming letters", [previous, (number, quotient)], None,
                            "Use a distinct answer after renaming letters within the topic.")
            if not teaches_fraction_rewriting(page["instruction"]):
                for given in input_problems(item["prompt"]):
                    finding("R3", page, "reducible given fraction", given, None, "Put given fractions in lowest terms.")
            if OLD_PAIRING_SHELL.search(item["prompt"]):
                finding("R5", page, "old pairing shell", item["prompt"], None, "Say which kind pairs with which and which kind is left over.")
        geometry_issue = geometry_story_ladder_issue(page) if number in GEOMETRY_STORY_PAGES and items else None
        teaching_issue = first_teaching_model_issue(page) if number in FIRST_TEACHING_MODELS else None
        equation_story_issue = equation_story_ladder_issue(page) if number in EQUATION_AND_STORY_STEPS else None
        early_review_issue = early_review_ladder_issue(page) if number in EARLY_REVIEW_STEPS else None
        is_elimination = (number if number % 2 else number - 1) in ELIMINATION_STEPS
        elimination_issue = elimination_ladder_issue(page) if is_elimination else None
        is_pair_transformation = (number if number % 2 else number - 1) in PAIR_TRANSFORMATIONS
        pair_issue = pair_transformation_issue(page) if is_pair_transformation else None
        is_triple = (number if number % 2 else number - 1) in TRIPLE_STEPS
        triple_issue = triple_ladder_issue(page) if is_triple else None
        triple_continuation = number in TRIPLE_CONTINUATIONS
        continuation_issue = triple_continuation_issue(page, by_face) if triple_continuation else None
        is_monomial = (number if number % 2 else number - 1) in MONOMIAL_STEPS
        monomial_issue = monomial_ladder_issue(page) if is_monomial else None
        is_expansion = (number if number % 2 else number - 1) in POLYNOMIAL_EXPANSION_STEPS
        expansion_issue = polynomial_expansion_ladder_issue(page) if is_expansion else None
        is_factoring = (number if number % 2 else number - 1) in FACTORING_STEPS
        factoring_issue = factoring_ladder_issue(page) if is_factoring else None
        is_nonmonic = (number if number % 2 else number - 1) in NONMONIC_FACTORING_STEPS
        nonmonic_issue = nonmonic_ladder_issue(page) if is_nonmonic else None
        is_bracket_factoring = (number if number % 2 else number - 1) in BRACKET_FACTORING_STEPS
        bracket_factoring_issue = bracket_factoring_ladder_issue(page) if is_bracket_factoring else None
        if geometry_issue:
            finding("R2", page, "geometry story ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, geometry_issue)
        if teaching_issue:
            finding("R2", page, "first teaching Solution", solution, metadata.get("step") if metadata else None, teaching_issue)
        if equation_story_issue:
            finding("R2", page, "equation or story ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, equation_story_issue)
        if early_review_issue:
            finding("R2", page, "early review ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, early_review_issue)
        if elimination_issue:
            finding("R2", page, "system elimination ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, elimination_issue)
        if pair_issue:
            finding("R2", page, "system transformation ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, pair_issue)
        if triple_issue:
            finding("R2", page, "three- and four-variable ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, triple_issue)
        if continuation_issue:
            finding("R2", page, "worked model for the continued system method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, continuation_issue)
        if monomial_issue:
            finding("R2", page, "monomial and polynomial ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, monomial_issue)
        if expansion_issue:
            finding("R2", page, "binomial and trinomial ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, expansion_issue)
        if factoring_issue:
            finding("R2", page, "factoring ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, factoring_issue)
        if nonmonic_issue:
            finding("R2", page, "non-monic factoring ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, nonmonic_issue)
        if bracket_factoring_issue:
            finding("R2", page, "repeated bracket factoring ladder method", [item["prompt"] for item in items],
                    metadata.get("step") if metadata else None, bracket_factoring_issue)
        relational_issue = relational_ladder_issue(page) if number in RELATIONAL_STORY_PAGES else None
        if relational_issue:
            finding("R2", page, "system story ladder method", [item["prompt"] for item in items], metadata.get("step") if metadata else None,
                    relational_issue)
        coverage_issue, coverage_sources = solution_coverage_issue(page, by_face)
        story_worked_issue = story_solution_issue(page) if fixed_solution(page) else None
        if story_worked_issue:
            finding("R2", page, "worked equation in a named unknown", solution, "Let x be ..., one true equation from the givens, x = answer, answer with unit",
                    story_worked_issue)
        if coverage_issue:
            finding("R2", page, "fixed Solution for each procedure", [item["prompt"] for item in items],
                    "A fixed Solution where the procedure first appears", coverage_issue)
        else:
            coverage_rows.append({"region": region, "page": number, "topic": topic, "sources": coverage_sources,
                                  "earlierTopicSources": sorted(name for name, source in coverage_sources.items()
                                                                if ladder_pages.get(source, {}).get("code") != topic)})
        climb_issue = None
        if metadata and metadata["sheet"] >= 3:
            climb_issue, climb_proof = progression_issue(page, by_face, ladder_pages)
            if climb_issue:
                finding("R3", page, "ladder progression", [item["prompt"] for item in items], metadata.get("step"), climb_issue)
            else:
                bridged = bridge_row(page) if number in EQUATION_AND_STORY_STEPS else None
                climb_rows.append({"region": region, "page": number, "topic": topic, "step": metadata.get("step"), **climb_proof,
                                   **({"bridgeToSolution": equation_and_story_method(bridged)} if bridged else {})})
            if page["side"] == "back" and len(items) > 1:
                exceptions.append({"region": region, "page": number, "topic": topic, "question": items[0]["number"],
                                   "row": items[0].get("rowId"), "allowance": "earlier review row at the top of a back"})
        first = front_by_sheet.get((region, page["sheet"]))
        if number == 341 and not factoring_solution_matches(page):
            finding("R2", page, "worked models for both factoring tasks", solution, "A fixed example for each task",
                    "Show a middle-coefficient expansion and a trinomial with the factor blanks completed.")
        if metadata and metadata["role"] == "example" and "Solution" not in solution:
            finding("R2", page, "approved worked opener", solution, "Solution", "A worked face must show its fixed Solution.")
        numerals = [quantities(item["prompt"]) for item in items]
        repeated = collections.defaultdict(set)
        step = metadata.get("step", "") if metadata else ""
        for index, model in enumerate(solution_problems(page), start=1):
            for check, observed, limit in r3_issues(model, step, numeric_metrics(model)):
                finding("R3", page, "Solution " + check, str(observed), limit,
                        f"Fixed Solution {index} exceeds the Level 8 ruling.")
        face_metrics = [numeric_metrics(item) for item in items]
        for item, measured in zip(items, face_metrics):
            for key, value in measured.items():
                bounds[(region, topic)][key] = max(bounds[(region, topic)][key], value)
            for check, observed, limit in r3_issues(item, step, measured):
                finding("R3", page, check, str(observed), limit, f"Question {item['number']} exceeds the Level 8 ruling.")
            item_step = step_for_item(step, item.get("rowId"))
            if item["shape"] in SYSTEM_ANSWER_SHAPES and FRACTION_ANSWERS.search(item_step):
                denominators = [exact(part["value"]).denominator for part in item["answer"] if part["kind"] == "fraction"]
                if any(value > 1 for value in denominators):
                    exceptions.append({"region": region, "page": number, "topic": topic, "question": item["number"],
                                       "row": item.get("rowId"), "step": item_step, "allowance": "fractional system answers",
                                       "observedDenominators": denominators})
        opener = topic_opener.get((region, topic), {})
        opener_checked = bool(items and metadata and metadata["sheet"] <= 2)
        if metadata and metadata["sheet"] <= 2:
            practice_by_model = collections.defaultdict(list)
            for item in items:
                matches = [key for key in fixed_openers[(region, topic, skill(item))] if key[0] <= number]
                model_key = max(matches) if matches else (opener.get("page"), 0)
                practice_by_model[model_key].append(item)
            for (model_page, model_index), practice in practice_by_model.items():
                models = solution_problems(by_face.get((region, model_page), {}))
                example = models[model_index] if model_index < len(models) else None
                observed, example_size, over = opener_comparison(practice, example)
                opener_sizes.append({
                    "region": region, "topic": topic, "page": number, "sheetOfTopic": metadata["sheet"],
                    "solutionPage": model_page, "solution": example, "questions": [item["number"] for item in practice],
                    "observed": {field: str(value) for field, value in observed.items()},
                    "solutionSize": {field: str(value) for field, value in example_size.items()} if example_size else None,
                })
                if not example:
                    needs("R3", page, "opener Solution inputs", "Identify the actual problem in the fixed topic Solution.")
                if not example or over:
                    opener_checked = False
                for name, (actual, maximum) in over.items():
                    finding("R3", page, "opener " + name, str(actual), str(maximum),
                            f"First and second sheets must stay at or below their Solution on page {model_page}.")
        larger = re.compile(r"\blarger (coefficients|numbers)\b", re.I)
        by_axis = collections.defaultdict(list)
        for item in items:
            if match := larger.search(step_for_item(step, item.get("rowId"))):
                by_axis["integerCoefficient" if match[1].lower() == "coefficients" else "largestInput"].append(item)
        expansion_climb_checked = False
        if number in EXPANSION_CLIMB_REFERENCE:
            earlier_page = EXPANSION_CLIMB_REFERENCE[number]
            comparison = expansion_climb(page, by_face.get((region, earlier_page)))
            if comparison is None:
                needs("R3", page, "term-product progression", "Measure the number of products against the earlier expansion method.")
            else:
                current, earlier = comparison
                progression_rows.append({"region": region, "topic": topic, "page": number, "step": step,
                                         "axis": "termProducts", "comparisonPage": earlier_page,
                                         "earlierMaximum": earlier, "currentMinimum": current})
                expansion_climb_checked = current > earlier > 0
                if not expansion_climb_checked:
                    finding("R3", page, "term-product progression", current, f"> {earlier}",
                            "Every new expression needs more term products than the earlier case.")
        larger_checked = bool(by_axis)
        for axis, practice in by_axis.items():
            tags = {story_template(item) if story(item) else skill(item) for item in practice}
            comparable = collections.defaultdict(list)
            for prior in by_topic[(region, topic)]:
                sheet = ladder_pages.get(prior["page"], {}).get("sheet")
                if sheet is None or metadata is None or sheet >= metadata["sheet"]:
                    continue
                comparable[sheet].extend(numeric_metrics(item)[axis] for item in prior["items"]
                                         if (story_template(item) if story(item) else skill(item)) in tags)
            first_sheet = min((sheet for sheet, values in comparable.items() if values), default=None)
            early = max(comparable[first_sheet]) if first_sheet is not None else None
            current = max(numeric_metrics(item)[axis] for item in practice)
            progression_rows.append({"region": region, "topic": topic, "page": number, "step": step, "axis": axis,
                                     "comparisonSheet": first_sheet, "firstComparableMaximum": str(early) if early is not None else None,
                                     "observed": str(current)})
            if early is None:
                larger_checked = False
                needs("R3", page, "larger-value ladder comparison", "Identify comparable early practice for this larger-value row.")
            elif current <= early:
                larger_checked = False
                finding("R3", page, "larger-value ladder step", str(current), f"> {early}",
                        f"The larger-value row should exceed the range of the same form on sheet {first_sheet}.")
        starts = collections.Counter()
        for item, numbers in zip(items, numerals):
            tag = skill(item)
            if tag not in seen_skills[region]:
                seen_skills[region].add(tag)
                if not first or "Solution" not in first["solution"]:
                    finding("R2", page, "new-skill Solution", item["prompt"], "Fixed Solution on this sheet",
                            f"The model first uses {tag[0]} ({tag[1] or 'base form'}) on this sheet.")
            for token, value in numbers:
                repeated[value].add(token.replace("−", "-").lstrip("+"))
            first_operand = starter(item["prompt"], numbers, item["shape"])
            if first_operand:
                starts[first_operand] += 1
            for part in item["answer"]:
                value = part["value"]
                if value in ("0", "-0", "−0"):
                    finding("R4", page, "zero answer", item["prompt"], None, f"Question {item['number']} has key {value}.")
                if answer_in_question(item, part):
                    finding("R4", page, "answer given", item["prompt"], None, "The equation already assigns the requested variable its key.")
                if re.search(r"\.\d*0\b", value):
                    finding("R4", page, "trailing decimal zero", value, None, "The exact decimal key contains a trailing zero.")
            for check, current, reason in trivial_inputs(item):
                finding("R4", page, check, current, None, reason)
            if story(item):
                populations["stories"] += 1
                discrete, basis = discrete_story_steps(item)
                discrete_rows.append({"region": region, "page": number, "question": item["number"],
                                      "passed": discrete, "basis": basis})
                if discrete is None:
                    needs("R5", page, "eachDiscreteStepIntegral", basis)
                elif not discrete:
                    finding("R5", page, "eachDiscreteStepIntegral", item["prompt"], item["answer"], basis)
                if number in MIXTURE_PAGES and (problem := mixture_problem(number, item)):
                    finding("R5", page, "mixture equations and answer", item["prompt"], None, problem)
                for check, reason in story_answer_issues(item):
                    finding("R5", page, check, item["prompt"], item["answer"], reason)
                for shown in re.finditer(rf"\b(\d+)[/⁄](\d+)\s+({MEASURE})\b", item["prompt"], re.I):
                    if int(shown[2]) and int(shown[1]) >= int(shown[2]):
                        finding("R5", page, "improper measured quantity", shown[0], None, "Use a mixed number or an exact whole or decimal amount.")
                for part in item["answer"]:
                    if not DISCRETE.search(part.get("unit", "")):
                        continue
                    try:
                        count = exact(part["value"])
                    except (ValueError, ZeroDivisionError):
                        count = None
                    if count is None or count.denominator != 1:
                        finding("R5", page, "discrete answer", part, None, "A count of discrete objects must be integral.")
                if re.search(r"\s+,", item["prompt"]):
                    finding("R5", page, "space before comma", item["prompt"], None, "Attach the comma to its preceding word or amount.")
            for line in item["printed"]:
                if HYPHEN_MINUS.search(line):
                    finding("R7", page, "hyphen as minus", line, line.replace("-", "−"), "Print subtraction and negative values with a minus sign.")
                if re.search(r"×\s*x\b|\bx\s*×", line) and proof.get("multiplyGlyph") is not True:
                    needs("R7", page, "multiply sign next to x", "Actual glyph distinction requires a rendered-face check.")
        for (a, left), (b, right) in combinations(zip(items, numerals), 2):
            lhs, rhs = [v for _, v in left], [v for _, v in right]
            same_stem = a["shape"] == b["shape"] and stem(a) == stem(b)
            changed = sum(x != y for x, y in zip(lhs, rhs))
            symbolic = a["shape"] != "eq.literal" and a["shape"].startswith(("alg.", "eq.", "poly.", "system."))
            near = len(lhs) == len(rhs) and (len(lhs) >= 2 and changed == 1 or same_stem and changed == 0 and
                                           (symbolic or len(lhs) >= 2))
            same_equation = literal_equation_key(a)
            factor_key = factoring_polynomial_key(a)
            square_a, square_b = square_task_signature(a), square_task_signature(b)
            if same_equation is not None and same_equation == literal_equation_key(b):
                finding("R1", page, "literal equation repeated across equality directions", [a["prompt"], b["prompt"]], None,
                        f"Questions {a['number']} and {b['number']} give the same two sides of the equality.")
            elif factor_key is not None and factor_key == factoring_polynomial_key(b):
                finding("R1", page, "equivalent polynomial repeated", [a["prompt"], b["prompt"]], None,
                        f"Questions {a['number']} and {b['number']} have the same terms after normalizing order and letter names.")
            elif square_a is not None and square_b is not None:
                if square_a[0] == square_b[0] and (square_a[1] == square_b[1] or square_a[2] == square_b[2]):
                    finding("R1", page, "same or one changed quantity", [a["prompt"], b["prompt"]], None,
                            f"Questions {a['number']} and {b['number']} use the same missing positions with only one change after normalization.")
            elif a["prompt"] == b["prompt"] or near:
                finding("R1", page, "same or one changed quantity", [a["prompt"], b["prompt"]], None,
                        f"Questions {a['number']} and {b['number']} repeat a prompt, share all numbers but one, or repeat a stem with equivalent numbers.")
        for value, tokens in repeated.items():
            if len(tokens) > 1:
                finding("R1", page, "equivalent numeric spelling", sorted(tokens), None, f"The same value {value} repeats in different forms.")
        for value, n in starts.items():
            if n > 2:
                finding("R1", page, "repeated starter", value, None, f"{n} questions share the same first operand or bracket group.")
        decimal_starts = collections.defaultdict(set)
        for numbers in numerals:
            if numbers and "." in numbers[0][0]:
                spelling, value = numbers[0]
                decimal_starts[spelling.split(".")[0]].add(value)
        for whole, values in decimal_starts.items():
            if len(values) > 2:
                finding("R1", page, "decimal counting pattern", sorted(str(x) for x in values), None,
                        f"More than two opening decimals share the whole part {whole}.")
        if progression(numbers[0][1] for numbers in numerals if numbers):
            finding("R1", page, "counting progression", [x[0][0] for x in numerals if x], None, "First quantities step by a constant.")
        templates = collections.Counter(story_template(item) for item in items if story(item))
        for template, n in templates.items():
            if n > 1:
                finding("R1", page, "duplicate story template", template, None, f"This side repeats the same template {n} times.")
        slot_columns = collections.defaultdict(int)
        left_edges = set()
        for item in items:
            if item.get("slot"):
                slot_columns[round(item["slot"]["y"], 2)] += 1
                left_edges.add(round(item["slot"]["x"], 2))
        if len(left_edges) > 1:
            finding("R6", page, "more than one question column", sorted(left_edges), "One left question column",
                    "Question rows must start on one rail.")
        if len(set(slot_columns.values())) > 1 and any(n == 1 for n in slot_columns.values()):
            finding("R6", page, "mixed layout", dict(slot_columns), None, "The side mixes single rows and a grid.")
        if page["instruction"] == PLACEHOLDER and not page.get("note"):
            finding("R7", page, "missing next directions", PLACEHOLDER, None, "The instruction refers to further directions without a note.")
        expected_tasks = {TASKS[item["shape"]] for item in items if item["shape"] in TASKS}
        stated = next((task for task in ("expand", "factor", "solve") if page["instruction"].lower().startswith(task)), None)
        expand_before_eliminate = stated == "expand" and expected_tasks == {"solve"} and re.search(r"\beliminat", page["instruction"], re.I)
        if stated and expected_tasks and stated not in expected_tasks and not expand_before_eliminate:
            finding("R7", page, "instruction contradicts task", page["instruction"], sorted(expected_tasks), "The direction must describe the actual work.")
        for line in [page["instruction"], *solution, *page.get("note", [])]:
            if HYPHEN_MINUS.search(line):
                finding("R7", page, "hyphen as minus outside a question", line, line.replace("-", "−"),
                        "The instructions and worked examples must use the same minus glyph as practice.")
        directions = ruled_directions(page)
        if number in (309, 310) and "use positive m and n." not in page["instruction"].lower():
            finding("R7", page, "positive missing-number directions", page["instruction"], "Use positive m and n.",
                    "State the positive values so the square equation has one pair of answers.")
        if directions is not None:
            for check, current, proposed in directions:
                finding("R7", page, check, current, proposed, "The direction must name the actual assigned work.")
        else:
            for item, reason in unmatched_directions(page):
                if reason is None:
                    needs("R7", page, "actualTask", f"No direction check covers question {item['number']} ({item['shape']}).")
                else:
                    finding("R7", page, "actualTask", [page["instruction"], item["prompt"]], None, reason)
        for rule, required in {
            "R2": ("skillMatchesLadder", "everyNewSkillHasFixedSolution"),
            "R3": ("ladderClimbAndExplicitExceptions",),
            "R5": ("naturalWording", "questionAndAnswerFit", "wrapAndUnits"),
            "R6": ("measuredRows", "measuredEquals", "solutionPadding",
                   *(("boxAlignment",) if page.get("template") == "full-width-math-6-wide-answer" else ()),
                   *(("solutionLines",) if any(e.get("faceKind") == "story" for e in page.get("solutionProblems") or [])
                     and page.get("solutionBox") else ()),
                   *(("storyRowGeometry",) if page.get("template") == STORY_SOLUTION_ROWS else ())),
            "R7": ("minusGlyph", "multiplyGlyph"),
            "R8": ("printedSpelling",),
        }.items():
            if rule == "R5" and not any(story(item) for item in items):
                continue
            for requirement in required:
                result = proof.get(requirement)
                if result is False:
                    finding(rule, page, requirement, proof.get("example", proof.get("details")), None, "The recorded evidence check failed.")
                elif result is not True:
                    if (rule == "R2" and number in (281, 282) and region in square_sheet_checks and
                            not any(issue[0] == "R2" for issue in square_sheet_checks[region])):
                        continue
                    if (rule == "R2" and requirement == "everyNewSkillHasFixedSolution" and not coverage_issue and not teaching_issue
                            and not story_worked_issue):
                        continue
                    if rule == "R3" and requirement == "ladderClimbAndExplicitExceptions" and metadata and metadata["sheet"] >= 3 and not climb_issue:
                        continue
                    if rule == "R2" and requirement == "everyNewSkillHasFixedSolution" and number in FIRST_TEACHING_MODELS and not teaching_issue:
                        continue
                    if rule == "R2" and requirement == "everyNewSkillHasFixedSolution" and triple_continuation and not continuation_issue and not triple_issue:
                        continue
                    if rule == "R3" and requirement == "ladderClimbAndExplicitExceptions" and (opener_checked or larger_checked or expansion_climb_checked):
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and number in GEOMETRY_STORY_PAGES and items and not geometry_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and number in EQUATION_AND_STORY_STEPS and not equation_story_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and number in EARLY_REVIEW_STEPS and not early_review_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_elimination and not elimination_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_pair_transformation and not pair_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_triple and not triple_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_monomial and not monomial_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_expansion and not expansion_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_factoring and not factoring_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_nonmonic and not nonmonic_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and is_bracket_factoring and not bracket_factoring_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and number in RELATIONAL_STORY_PAGES and not relational_issue:
                        continue
                    if rule == "R2" and requirement == "skillMatchesLadder" and number in MIXTURE_PAGES and (
                        items and all(not mixture_problem(number, item) for item in items)
                    ):
                        continue
                    needs(rule, page, requirement, "A matching source or rendered check is required for this face.")

    for pages_in_topic in by_topic.values():
        story_sides = [(p, [i for i in p["items"] if story(i)]) for p in pages_in_topic]
        entries = [(p, i) for p, group in story_sides for i in group]
        if not entries:
            finding("R1", pages_in_topic[0], "topic story variety", [], "Four distinct story templates", "The topic has no story templates to audit.")
            continue
        for inquiry, distinct in (
            ("topic story template variety", {story_template(i) for _, i in entries}),
            ("topic story cast variety", {story_cast(i) for _, i in entries}),
        ):
            required = 4 if inquiry == "topic story template variety" else 2
            if len(distinct) < required:
                finding("R1", entries[0][0], inquiry, [list(x) for x in sorted(distinct)], f"At least {required} distinct entries",
                        f"Only {len(distinct)} different entries occur across this topic.")
        lanes = collections.defaultdict(list)
        for p, item in entries:
            q = quantities(item["prompt"])
            for position, (_, value) in enumerate(q):
                lanes[(story_template(item), position)].append((p, value))
        for (template, position), values in lanes.items():
            if progression(value for _, value in values):
                finding("R1", values[0][0], "topic story amount progression", [str(value) for _, value in values], None,
                        f"Amount {position + 1} of {template[0]} steps by a constant across this topic.")

    for page in sorted(printed_pages, key=lambda p: (p["region"], p["page"])):
        if page["region"] not in R8_EXPECTED:
            needs("R8", page, "regional spelling", "The face names no Canadian or US spelling convention.")
            continue
        if "printedText" not in page:
            needs("R8", page, "printedText", "Capture every printed string on the face to check its spelling.")
        for where, text in regional_texts(page):
            for word, expected in regional_hits(page["region"], text):
                finding("R8", page, f"regional spelling in {where}", word, expected,
                        f"The {page['region']} book must print {expected!r}: {text}")

    for same_sheet in by_sheet.values():
        front = [p for p in same_sheet if p["side"] == "front"]
        if len(front) == 2 and front[0]["solution"] != front[1]["solution"]:
            finding("R2", front[0], "Solution varies by locale", [p["solution"] for p in front], "One fixed Solution",
                    "Both regions should show the same maths on this sheet.")

    def counts(rule):
        found = problems[rule]
        missing = omissions[rule]
        return {"instances": len(found), "uniqueFaces": len({(p["region"], p["page"]) for p in found}),
                "omissions": len(missing), "omittedFaces": len({(p["region"], p["page"]) for p in missing}),
                "examples": found[:5]}

    return {
        "head": atlas["head"], "bankSha256": atlas["bankSha256"], "faceDenominator": 800,
        "observedFaces": len(present), "topicDenominator": 40, "observedTopics": len(by_topic),
        "pairDenominator": populations["pairs"], "itemDenominator": populations["items"], "storyDenominator": populations["stories"],
        "r3ObservedMaxima": [
            {"region": region, "topic": topic, **{key: str(value) for key, value in found.items()}}
            for (region, topic), found in sorted(bounds.items())
        ],
        "r3OpenerSizes": opener_sizes, "r3ProgressionRows": progression_rows, "r3Exceptions": exceptions,
        "r2SolutionCoverage": coverage_rows, "r3LadderClimb": climb_rows,
        "storyDiscreteSteps": discrete_rows,
        "rules": {rule: counts(rule) for rule in RULES}, "findings": dict(problems), "omissions": dict(omissions),
        "passed": not any(problems.values()) and not any(omissions.values()),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("atlas", "approvals", "ladder", "output"):
        parser.add_argument(f"--{flag}", type=Path, required=True)
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    read = lambda path: json.loads(path.read_text())
    report = report_for(read(args.atlas), read(args.approvals), read(args.ladder), read(args.evidence) if args.evidence else None)
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({key: report[key] for key in ("observedFaces", "pairDenominator", "rules", "passed")}, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
