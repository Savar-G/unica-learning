import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkAndMarkPage } from "@/lib/reference-kit/check";

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      work: { type: "string" },
      page: { type: "string" },
      "photo-compared": { type: "boolean" },
      "ai-photo-compared": { type: "boolean" },
    },
  });

  if (!values.work || !values.page) {
    throw new Error(
      "Usage: npm run reference:check -- --work <work-folder> --page <source_ref> [--photo-compared | --ai-photo-compared]\n" +
        "Choose the flag that identifies who compared the final record with the photo.",
    );
  }
  if (values["photo-compared"] && values["ai-photo-compared"]) {
    throw new Error("Choose one photo comparison flag.");
  }

  const aiCheck = values["ai-photo-compared"] === true;
  const repoRoot = resolve(process.cwd());
  const result = checkAndMarkPage({
    workDir: values.work,
    page: values.page,
    repoRoot,
    ...(aiCheck ? { aiPhotoCompared: true } : { photoCompared: values["photo-compared"] === true }),
  });

  console.log(aiCheck ? `Recorded the AI photo comparison for ${result.sourceRef}.` : `Marked ${result.sourceRef} as human_checked.`);
  console.log(`Tied to photo: ${result.photoPath}`);
  if (!aiCheck) {
    console.log(`Updated record: ${result.recordPath}`);
    console.log(`Updated view: ${result.viewPath}`);
  }
  for (const note of result.notes) {
    console.log(`  note: ${note}`);
  }
}

await main();
