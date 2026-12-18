import type { Interest } from "@/lib/learning-style";

export interface InterestWords {
  things: readonly string[];
  places: readonly string[];
}

export const WORKBOOK_INTERESTS = {
  animals: { things: ["animal stickers", "animal cards", "toy animals"], places: ["the wildlife park", "the zoo"] },
  sports: { things: ["balls", "medals", "jerseys"], places: ["the sports park", "the sports camp"] },
  space: { things: ["star stickers", "planet cards", "toy rockets"], places: ["the space museum", "the science park"] },
  cooking: { things: ["spoons", "cups", "cookie cutters"], places: ["the food fair", "the farmers market"] },
  games: { things: ["counters", "tokens", "game cards"], places: ["the games fair", "the games club"] },
  music: { things: ["bells", "shakers", "toy drums"], places: ["the music camp", "the music festival"] },
  art: { things: ["crayons", "pencils", "paint pots"], places: ["the art fair", "the art camp"] },
  nature: { things: ["shells", "pebbles", "pine cones"], places: ["the nature park", "the nature camp"] },
  vehicles: { things: ["toy cars", "toy trains", "toy trucks"], places: ["the train museum", "the transport fair"] },
  building: { things: ["blocks", "toy bricks", "toy wheels"], places: ["the model fair", "the building club"] },
} as const satisfies Partial<Record<Interest, InterestWords>>;

export const INTEREST_THINGS: readonly string[] = [...new Set(Object.values(WORKBOOK_INTERESTS).flatMap((words) => [...words.things]))];
export const INTEREST_PLACES: readonly string[] = [...new Set(Object.values(WORKBOOK_INTERESTS).flatMap((words) => [...words.places]))];
