// Placeholder wording for Cedric to approve. Keep SHEET_HELP_NOTICES off until this copy is approved.
export const SHEET_HELP_COPY = {
  title: "[Placeholder] Help with this skill",
  subject: (skill: string) => `[Placeholder] Help with ${skill}`,
  body: (skill: string) => `[Placeholder] This sheet on ${skill} needs more practice. Open a call with Maya, the AI Teaching Assistant.`,
  action: "[Placeholder] Call Maya",
  emailReason: "[Placeholder] You received this because your child has worked on this skill in their Unica Learning workbook.",
} as const;

export const sheetHelpPath = (id: string) => `/account/sheet-help/${id}`;
