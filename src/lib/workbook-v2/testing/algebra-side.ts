// Synthetic algebra practice shared by the engine and publish conformance books.
export const algebraSide = {
  "instruction": "Work out each answer.",
  "template": "expressions-1x10",
  "rows": [
    {"id": "expression-values", "shape": "alg.substitute", "items": 1, "limits": {"input": {"min": -9, "max": 9}, "coefficient": {"min": 2, "max": 9}}},
    {"id": "sums-below-0", "shape": "int.signed", "items": 1, "limits": {"operation": "add", "size": {"min": 1, "max": 12}, "negativeFirst": "only", "negativeSecond": "only", "negativeResult": "allowed"}},
    {"id": "algebra-signed-difference", "shape": "int.signed", "items": 1, "limits": {"operation": "subtract", "size": {"min": 1, "max": 12}, "negativeFirst": "allowed", "negativeSecond": "only", "negativeResult": "allowed"}},
    {"id": "products", "shape": "int.signed", "items": 1, "limits": {"operation": "multiply", "size": {"min": 2, "max": 9}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "allowed"}},
    {"id": "quotients", "shape": "int.signed", "items": 1, "limits": {"operation": "divide", "size": {"min": 2, "max": 9}, "negativeFirst": "allowed", "negativeSecond": "allowed", "negativeResult": "only"}},
    {"id": "linear-equation", "shape": "eq.linear", "items": 1, "limits": {"solution": {"min": -9, "max": 9}, "coefficient": {"min": 2, "max": 9}}},
    {"id": "equation-pair", "shape": "sys2.solve", "items": 1, "limits": {"x": {"min": -9, "max": 9}, "y": {"min": -9, "max": 9}}},
    {"id": "expansion", "shape": "alg.polynomial", "items": 2, "limits": {"first": {"min": 2, "max": 4}, "second": {"min": 2, "max": 4}, "operation": "polynomials"}},
    {"id": "factor", "shape": "alg.polynomial", "items": 1, "limits": {"first": {"min": 2, "max": 4}, "second": {"min": 2, "max": 4}, "operation": "factor"}}
  ]
};
