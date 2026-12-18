import type { CheckProblemReason } from "@/lib/reference-record";
import type { PageStatus, RecordDifference, UnnamedTeachingMark } from "./compare";
import type {
  DuplicatePhotoReport,
  RemovedPhotoReport,
  TooSmallPhotoReport,
  UnreadablePhotoReport,
} from "./prepare";
import type { ReaderMeta } from "./read";

export interface FailedPhotoReport {
  slot: "a" | "b";
  photo: string;
  original_name?: string | null;
  status: string;
  reason?: string;
}

export interface DigestMismatchInfo {
  a: string | null;
  b: string | null;
}

export interface KeptHumanCheckedReport {
  source_ref: string;
  in_current_batch: boolean;
  differs_from_reader_a: boolean;
  differs_from_reader_b: boolean;
  diff_count_a: number;
  diff_count_b: number;
  invalid?: boolean;
  check_problems?: CheckProblemReason[];
}

export interface SamePageIdConflict {
  source_ref: string;
  winner_original_name: string | null;
  winner_photo: string | null;
  photo: string | null;
  original_name: string | null;
  photo_sha256: string | null;
  reader_a_source_ref: string | null;
  reader_b_source_ref: string | null;
}

export interface PageAgreement {
  agreed: number;
  compared: number;
  percent: number | null;
}

export type PageResultLabel =
  | "double read"
  | "accepted by the 90% rule"
  | "sent to a person"
  | "checked by a person";

export interface PageSentToPerson {
  source_ref: string;
  agreement_percent: number | null;
  agreed: number;
  compared: number;
  difference_count: number;
  reason: string | null;
}

export interface PageCompareReport {
  source_ref: string;
  photo: string | null;
  original_name: string | null;
  photo_sha256: string | null;
  final_photo_sha256?: string | null;
  status: PageStatus;
  agreement?: PageAgreement;
  result?: PageResultLabel;
  result_reason?: string | null;
  answer_conflicts?: string[];
  reader_answer_conflicts?: string[];
  unproved_answers?: string[];
  printed_conflicts?: string[];
  answer_disagreements?: string[];
  expression_disagreements?: string[];
  only_in_reader: "a" | "b" | null;
  digest_mismatch: DigestMismatchInfo | null;
  differences: RecordDifference[];
  wording?: RecordDifference[];
  once_read: RecordDifference[];
  both_unclear: RecordDifference[];
  one_unclear: RecordDifference[];
  empty_answer?: RecordDifference[];
  needs_person_read: boolean;
  unnamed_teaching_marks: UnnamedTeachingMark[];
  reader_notes: { a: string[]; b: string[] };
  final_record_sha256?: string | null;
  edited_by_person?: boolean;
  check_problems?: CheckProblemReason[];
}

export interface CompareWorkReport {
  reader_a: ReaderMeta | null;
  reader_b: ReaderMeta | null;
  pages: PageCompareReport[];
  pages_sent_to_person?: PageSentToPerson[];
  single_reader_pages: Array<{ source_ref: string; reader: "a" | "b" }>;
  failed_photos: FailedPhotoReport[];
  too_small_photos: TooSmallPhotoReport[];
  could_not_read_photos: UnreadablePhotoReport[];
  kept_human_checked: KeptHumanCheckedReport[];
  removed_stale_pages: string[];
  duplicate_photos: DuplicatePhotoReport[];
  removed_photos: RemovedPhotoReport[];
  same_page_id_conflicts: SamePageIdConflict[];
}
