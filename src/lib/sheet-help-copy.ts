// Approved on 2026-11-30. The founders own activation of SHEET_HELP_NOTICES.
export const SHEET_HELP_COPY = {
  title: (skill: string) => `Extra help with ${skill}`,
  subject: (child: string, skill: string) => `${child} could use a hand with ${skill}`,
  body: (child: string, skill: string) => `${child} has worked on the ${skill} sheet three times. A short lesson with Maya, our AI Teaching Assistant, can help it click.`,
  action: "Start a lesson with Maya",
  emailReason: (child: string) => `You're receiving this because ${child} is working through their Unica Learning workbook.`,
} as const;

export const sheetHelpPath = (id: string) => `/account/sheet-help/${id}`;
