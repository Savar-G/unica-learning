type Images = typeof import("../checks/images");

export const skipImageChecks = async (original: () => Promise<Images>): Promise<Images> =>
  ({ ...(await original()), pageImageProblems: () => [], checkImages: () => [] });
