export const WORKBOOK_DELAY_ON = true;

export const WORKBOOK_DELAY_NOTICE = "We're improving our workbooks right now, so your child's first workbook will arrive in about 2 to 3 weeks. Your free month doesn't start until it arrives. In the meantime, you can see your child's results and report.";

export const workbookDelayNotice = (on: boolean = WORKBOOK_DELAY_ON): string | null => (on ? WORKBOOK_DELAY_NOTICE : null);
