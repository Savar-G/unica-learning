import { expanded, parabolaRegistration, type Length } from "../parabola-registration";

function vertices(x: number, y: number): Record<string, Length> {
  const choice = [
    ["scaled", "2x^2", 4],
    ["downward", "-x^2", -2],
    ["half", "x^2/2", 1],
  ] as const;
  return Object.fromEntries(choice.map(([mode, term, twice]) => {
    const { polynomial, substitutions } = expanded(x, y, term, twice);
    return [mode, [`Vertex of y=${polynomial}`, substitutions, `(${x}, ${y})`]];
  }));
}

export const parabolaVertexFacts = parabolaRegistration("parabola.vertex", "solution-pair", vertices, "Vertex of y=2x^2+144");
