export const PHOTO_CHECK_POLL_MS = 1_000;
export const PHOTO_CHECK_WAIT_MS = 6_000;

export type PhotoProblem = "blurry" | "glare" | "shadow" | "faint";
export const PHOTO_PROBLEMS: readonly PhotoProblem[] = ["blurry", "glare", "shadow", "faint"];

export const PHOTO_PROBLEM_TEXT: Readonly<Record<PhotoProblem, string>> = {
  blurry: "The photo is blurry. Hold the phone still and take it again.",
  glare: "There is a bright light on the page. Move away from the light and take it again.",
  shadow: "A shadow covers some answers. Take it again in even light.",
  faint: "Some writing is hard to see. Take it again closer to the page.",
};

export type PhotoCheckView = { state: "pending" } | { state: "done"; problem: PhotoProblem | null } | { state: "unknown" } | null;
