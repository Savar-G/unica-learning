// Synthetic questions with one written answer area each. The discriminant has its own two-region scan fixture.
export const upperAlgebraSide = {
  instruction: "Work out each answer.", template: "expressions-1x10",
  rows: [
    { id: "integer-roots", shape: "eq.quadratic", items: 1, limits: { roots: { min: -7, max: 7 } } },
    { id: "fractional-roots", shape: "eq.rational-roots", items: 1, limits: { denominator: { min: 2, max: 9 }, scale: { min: 1, max: 4 } } },
    { id: "cubic-slopes", shape: "function.value", items: 1, limits: { mode: "cubic-derivative", coefficient: { min: 2, max: 9 }, input: { min: 2, max: 9 } } },
    { id: "radical-products", shape: "root.product", items: 1, limits: { factor: { min: 2, max: 9 } } },
    { id: "simplest-roots", shape: "root.simplify", items: 2, limits: { factor: { min: 2, max: 9 } } },
    { id: "imaginary-products", shape: "complex.product", items: 2, limits: { real: { min: 2, max: 9 }, imaginary: { min: 2, max: 9 } } },
    { id: "linear-inequalities", shape: "ineq.linear", items: 2, limits: { boundary: { min: -9, max: 9 } } },
  ],
};
