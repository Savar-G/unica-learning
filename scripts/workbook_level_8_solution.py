"""Exact algebra for the Level 8 print gate."""

import ast
import re
from fractions import Fraction

_POWERS = "⁰¹²³⁴⁵⁶⁷⁸⁹"
_MATH = r"[a-z0-9.()%+−–\-×·÷*/^\s]"
_MIXED = re.compile(r"(?<![\d.])(\d+)\s+(\d+)\s*/\s*(\d+)")


def math_source(text):
    text = re.sub(f"[{_POWERS}]+", lambda m: "^" + "".join(str(_POWERS.index(c)) for c in m[0]), text)
    text = text.translate(str.maketrans("−–×·÷⁄∕", "--**///"))
    text = _MIXED.sub(lambda m: f"({int(m[1]) * int(m[3]) + int(m[2])}/{m[3]})", text)
    text = re.sub(r"(\d+(?:\.\d+)?)%\s*(?:of\s+)?", r"(\1/100)", text)
    text = re.sub(r"\s+", "", text).replace("^", "**")
    return re.sub(r"(?<=[0-9a-z)])(?=[a-z(])|(?<=\))(?=\d)", "*", text)


def times(a, b):
    result = {}
    for x, left in a.items():
        for y, right in b.items():
            key = tuple(sorted(x + y))
            result[key] = result.get(key, 0) + left * right
    return {key: value for key, value in result.items() if value}


def plus(a, b, sign=1):
    return {key: c for key in a.keys() | b.keys() if (c := a.get(key, 0) + sign * b.get(key, 0))}


def power(poly, exponent):
    result = {(): Fraction(1)}
    for _ in range(exponent):
        result = times(result, poly)
    return result


def rational_expression(text, substitutions=None):
    """Return the numerator and denominator polynomials, with exact coefficients."""
    source = math_source(text)
    if not source or not re.fullmatch(r"[a-z0-9.+*/()-]+", source):
        raise ValueError("Unsupported expression")
    substitutions = substitutions or {}
    one = {(): Fraction(1)}

    def visit(node):
        match node:
            case ast.Constant(value=value) if type(value) in (int, float):
                return {(): Fraction(ast.get_source_segment(source, node))}, one
            case ast.Name(id=letter) if len(letter) == 1:
                return substitutions.get(letter, ({(letter,): Fraction(1)}, one))
            case ast.UnaryOp(op=operator, operand=child) if isinstance(operator, (ast.UAdd, ast.USub)):
                a, b = visit(child)
                return ({key: -value for key, value in a.items()} if isinstance(operator, ast.USub) else a), b
            case ast.BinOp(left=left, op=operator, right=right):
                a, b = visit(left)
                c, d = visit(right)
                if isinstance(operator, (ast.Add, ast.Sub)):
                    return plus(times(a, d), times(b, c), -1 if isinstance(operator, ast.Sub) else 1), times(b, d)
                if isinstance(operator, ast.Mult):
                    return times(a, c), times(b, d)
                if isinstance(operator, ast.Div) and any(c.values()):
                    return times(a, d), times(b, c)
                if isinstance(operator, ast.Pow) and isinstance(right, ast.Constant) and type(right.value) is int and 0 <= right.value <= 12:
                    return power(a, right.value), power(b, right.value)
        raise ValueError("Unsupported expression")

    return visit(ast.parse(source, mode="eval").body)


def equal(left, right):
    a, b = left
    c, d = right
    return times(a, d) == times(b, c)


def equation_segments(line):
    """Yield equality chains, leaving labels and sentence copy outside the maths."""
    line = line.replace("⁄", "/").replace("∕", "/")
    line = re.sub(r"(?:^|(?<=;))\s*\(\d+\)\s*(?=[a-z0-9(−-])", " ", line)
    line = re.sub(r"(?<=[^\d])\.(?=\s|$)|(?<=\d)\.(?!\d)", ";", line)
    line = re.sub(r"\s+into (?:the first equation|\(\d+\))", "", line)
    line = re.sub(r" {3,}(?=[a-z]\s*=)|\b(?:so|and|giving|then|to get)\b|[,;:]", "|", line)
    for segment in line.split("|"):
        if "=" not in segment:
            continue
        parts = segment.split("=")
        match = re.search(rf"({_MATH}+)$", parts[0], re.I)
        parts[0] = match[1] if match else ""
        parts[-1] = re.match(rf"{_MATH}*", parts[-1], re.I)[0]
        clean = []
        for part in parts:
            part = part.strip()
            part = re.sub(r"^(?:[a-z]{2,}\s+)+", "", part, flags=re.I)
            part = re.sub(r"(?:\s+[a-z]{2,})+$", "", part, flags=re.I)
            part = re.sub(r"\s+\(\d+\)$", "", part) if re.search(r"\d\s+\(\d+\)$", part) else part
            clean.append(part)
        yield clean


def rederive_solution(page):
    """Check printed equalities and the successive expressions in a substituted factorization."""
    lines = page.get("solution", [])
    models = page.get("solutionProblems", [])
    substitutions = {}
    if len(models) == 1:
        model = models[0]
        for part in model.get("answer", []):
            name = part["name"]
            if name == "answer" and model["shape"] in {"eq.linear-exact", "word.one-equation"}:
                name = "x"
            if len(name) == 1 and name.isalpha():
                try:
                    substitutions[name] = rational_expression(part["value"])
                except (SyntaxError, ValueError, ZeroDivisionError):
                    continue
    headline = None
    symbolic_identity = len(models) == 1 and (
        models[0].get("shape", "").startswith("poly.") and models[0].get("shape") != "poly.factoring-coefficients"
        or models[0].get("shape") in {"alg.collect-terms", "alg.divide-monomials", "alg.power-monomials", "alg.multiply-monomials"}
    )
    main_expression = None
    if symbolic_identity and len(lines) >= 2 and "=" in lines[1]:
        try:
            main_expression = rational_expression(lines[1].split("=", 1)[0])
        except (SyntaxError, ValueError, ZeroDivisionError):
            pass
    product = models[0].get("question", {}).get("product") if len(models) == 1 else None
    factors = re.fullmatch(r"\(([^()]*)\)\(([^()]*)\)", product or "")
    for line in lines:
        substituted = re.fullmatch(r"Let u\s*=\s*([^:]+):\s*(.+)", line)
        if substituted:
            try:
                substitutions["u"] = rational_expression(substituted[1])
                source = models[0]["question"]["expression"]
                headline = rational_expression(source)
            except (SyntaxError, ValueError, ZeroDivisionError, KeyError, IndexError):
                yield line
                continue
        if headline is not None and ":" in line and (substituted or line.startswith(("Factor in u:", "Put ", "Take out "))):
            try:
                parts = line.split(":", 1)[1].rstrip(".").split("=")
                if not all(equal(headline, rational_expression(part, substitutions)) for part in parts):
                    yield line
            except (SyntaxError, ValueError, ZeroDivisionError):
                yield line
            continue

        if main_expression is not None and "=" not in line and re.match(
                r"^(?:Distribute(?: first)?|Multiply|Remove parentheses|Order the terms|"
                r"Collect(?: and simplify| like terms| and factor what remains)?|Write the sum):", line):
            try:
                if not equal(main_expression, rational_expression(line.split(":", 1)[1].rstrip("."))):
                    yield line
            except (SyntaxError, ValueError, ZeroDivisionError):
                yield line
        partial = re.fullmatch(r"Multiply (.+) by every term:\s*(.+)", line)
        if factors and partial:
            try:
                if not equal(rational_expression(f"({partial[1]})({factors[2]})"),
                             rational_expression(partial[2].rstrip("."))):
                    yield line
            except (SyntaxError, ValueError, ZeroDivisionError):
                yield line
        for chain in equation_segments(line):
            try:
                values = [rational_expression(part, substitutions) for part in chain]
            except (SyntaxError, ValueError, ZeroDivisionError):
                continue
            if not all(equal(values[0], rhs) for rhs in values[1:]):
                if substitutions or symbolic_identity or all(not re.search("[a-z]", side) for side in chain):
                    yield line

def factoring_echoes(page):
    """Find a printed factorization that gives away another task on the face."""
    prior = []
    for item in page.get("items", []):
        if item["shape"] != "poly.factoring-coefficients":
            continue
        data = item["question"]
        if data.get("method") not in {"middle", "prime", "quadratic"}:
            continue
        text = data["expression"].split("=", 1)[0]
        value = rational_expression(text)
        for other, polynomial in prior:
            if equal(polynomial, value):
                yield (other, item["number"])
        prior.append((item["number"], value))

    def letters_in_order(text):
        letters = dict.fromkeys(re.findall(r"[a-z]", text))
        return re.sub(r"[a-z]", lambda m: chr(97 + list(letters).index(m[0])), text)

    for model in page.get("solutionProblems", []):
        if model.get("shape") != "poly.factor-quadratic":
            continue
        original = model["question"].get("polynomial", "")
        for item in page.get("items", []):
            practice = item.get("question", {}).get("polynomial")
            if original and practice and letters_in_order(original) == letters_in_order(practice):
                yield ("Solution", item["number"])
