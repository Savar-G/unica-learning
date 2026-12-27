export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      ad_visit_steps: {
        Row: {
          step: string
          stepped_at: string
          visit_id: string
        }
        ComputedFields: never
        Insert: {
          step: string
          stepped_at?: string
          visit_id: string
        }
        Update: {
          step?: string
          stepped_at?: string
          visit_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_visit_steps_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "ad_visits"
            referencedColumns: ["visit_id"]
          },
        ]
      }
      ad_visits: {
        Row: {
          has_fbclid: boolean
          has_gclid: boolean
          id: number
          utm_campaign: string | null
          utm_content: string | null
          utm_medium: string | null
          utm_source: string | null
          visit_id: string
          visited_at: string
        }
        ComputedFields: never
        Insert: {
          has_fbclid?: boolean
          has_gclid?: boolean
          id?: never
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          visit_id: string
          visited_at?: string
        }
        Update: {
          has_fbclid?: boolean
          has_gclid?: boolean
          id?: never
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          visit_id?: string
          visited_at?: string
        }
        Relationships: []
      }
      admin_users: {
        Row: {
          created_at: string
          email: string
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_cost_history_completions: {
        Row: {
          completed_at: string
          export_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string
          export_id: string
        }
        Update: {
          completed_at?: string
          export_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_cost_history_completions_export_id_fkey"
            columns: ["export_id"]
            isOneToOne: true
            referencedRelation: "ai_cost_history_manifests"
            referencedColumns: ["export_id"]
          },
        ]
      }
      ai_cost_history_manifests: {
        Row: {
          export_id: string
          manifest: NonNullable<Json>
          registered_at: string
        }
        ComputedFields: never
        Insert: {
          export_id: string
          manifest: NonNullable<Json>
          registered_at?: string
        }
        Update: {
          export_id?: string
          manifest?: NonNullable<Json>
          registered_at?: string
        }
        Relationships: []
      }
      ai_cost_history_rows: {
        Row: {
          cost_usd: number | null
          evidence: NonNullable<Json>
          export_id: string
          generation_id: string | null
          row_number: number
          source_row_number: number | null
        }
        ComputedFields: never
        Insert: {
          cost_usd?: never
          evidence: NonNullable<Json>
          export_id: string
          generation_id?: never
          row_number?: never
          source_row_number?: never
        }
        Update: {
          cost_usd?: never
          evidence?: NonNullable<Json>
          export_id?: string
          generation_id?: never
          row_number?: never
          source_row_number?: never
        }
        Relationships: [
          {
            foreignKeyName: "ai_cost_history_rows_export_id_fkey"
            columns: ["export_id"]
            isOneToOne: false
            referencedRelation: "ai_cost_history_manifests"
            referencedColumns: ["export_id"]
          },
        ]
      }
      ai_usage_events: {
        Row: {
          calls: number
          child_id: string | null
          cost_basis: string
          cost_usd: number | null
          created_at: string
          feature: string
          generation_id: string | null
          id: number
          imported_at: string | null
          input_tokens: number | null
          key_alias: string
          key_id: string | null
          model: string
          output_tokens: number | null
          parent_id: string | null
          provider: string
          receipt_id: string | null
          run_id: string | null
          source_id: string | null
          source_kind: string | null
          usage_context: string
        }
        ComputedFields: never
        Insert: {
          calls?: number
          child_id?: string | null
          cost_basis?: string
          cost_usd?: number | null
          created_at?: string
          feature: string
          generation_id?: string | null
          id?: never
          imported_at?: string | null
          input_tokens?: number | null
          key_alias?: string
          key_id?: string | null
          model: string
          output_tokens?: number | null
          parent_id?: string | null
          provider: string
          receipt_id?: string | null
          run_id?: string | null
          source_id?: string | null
          source_kind?: string | null
          usage_context?: string
        }
        Update: {
          calls?: number
          child_id?: string | null
          cost_basis?: string
          cost_usd?: number | null
          created_at?: string
          feature?: string
          generation_id?: string | null
          id?: never
          imported_at?: string | null
          input_tokens?: number | null
          key_alias?: string
          key_id?: string | null
          model?: string
          output_tokens?: number | null
          parent_id?: string | null
          provider?: string
          receipt_id?: string | null
          run_id?: string | null
          source_id?: string | null
          source_kind?: string | null
          usage_context?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_events_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "ai_usage_events_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      anonymous_test_links: {
        Row: {
          assessment_id: string
          copy_id: string
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          copy_id: string
        }
        Update: {
          assessment_id?: string
          copy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "anonymous_test_links_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: true
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "anonymous_test_links_copy_id_fkey"
            columns: ["copy_id"]
            isOneToOne: true
            referencedRelation: "anonymous_tests"
            referencedColumns: ["id"]
          },
        ]
      }
      anonymous_tests: {
        Row: {
          copy: NonNullable<Json>
          copy_version: number
          grade: number
          id: string
          province: string
          test_family: boolean
          test_month: string
        }
        ComputedFields: never
        Insert: {
          copy: NonNullable<Json>
          copy_version: number
          grade: number
          id?: string
          province: string
          test_family: boolean
          test_month: string
        }
        Update: {
          copy?: NonNullable<Json>
          copy_version?: number
          grade?: number
          id?: string
          province?: string
          test_family?: boolean
          test_month?: string
        }
        Relationships: []
      }
      answers: {
        Row: {
          answer_changes: Json | null
          answered_at: string | null
          assessment_id: string
          away_count: number | null
          away_ms: number | null
          correct: boolean
          created_at: string
          id: string
          misconception: string | null
          position: number
          question_id: string
          read_aloud_at_ms: number[] | null
          read_aloud_count: number | null
          response: string
          shown_at: string | null
          strokes_path: string | null
          template_id: string
          time_ms: number
          values: NonNullable<Json>
          work_path: string | null
          work_required: boolean
          work_text: string | null
        }
        ComputedFields: never
        Insert: {
          answer_changes?: Json | null
          answered_at?: string | null
          assessment_id: string
          away_count?: number | null
          away_ms?: number | null
          correct: boolean
          created_at?: string
          id?: string
          misconception?: string | null
          position: number
          question_id: string
          read_aloud_at_ms?: number[] | null
          read_aloud_count?: number | null
          response: string
          shown_at?: string | null
          strokes_path?: string | null
          template_id: string
          time_ms: number
          values: NonNullable<Json>
          work_path?: string | null
          work_required?: boolean
          work_text?: string | null
        }
        Update: {
          answer_changes?: Json | null
          answered_at?: string | null
          assessment_id?: string
          away_count?: number | null
          away_ms?: number | null
          correct?: boolean
          created_at?: string
          id?: string
          misconception?: string | null
          position?: number
          question_id?: string
          read_aloud_at_ms?: number[] | null
          read_aloud_count?: number | null
          response?: string
          shown_at?: string | null
          strokes_path?: string | null
          template_id?: string
          time_ms?: number
          values?: NonNullable<Json>
          work_path?: string | null
          work_required?: boolean
          work_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "answers_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
        ]
      }
      assessment_facts: {
        Row: {
          assessment_id: string
          created_at: string
          started_at: string
          test: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          created_at?: string
          started_at: string
          test: NonNullable<Json>
        }
        Update: {
          assessment_id?: string
          created_at?: string
          started_at?: string
          test?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "assessment_facts_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: true
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
        ]
      }
      assessment_v2_answers: {
        Row: {
          answered_at: string
          attempt_id: string
          away_count: number
          away_ms: number
          boxes: NonNullable<Json>
          id: string
          level_id: string
          position: number
          question_id: string
          right: boolean
          time_ms: number
          topic_id: string
        }
        ComputedFields: never
        Insert: {
          answered_at?: string
          attempt_id: string
          away_count?: number
          away_ms?: number
          boxes: NonNullable<Json>
          id?: string
          level_id: string
          position: number
          question_id: string
          right: boolean
          time_ms: number
          topic_id: string
        }
        Update: {
          answered_at?: string
          attempt_id?: string
          away_count?: number
          away_ms?: number
          boxes?: NonNullable<Json>
          id?: string
          level_id?: string
          position?: number
          question_id?: string
          right?: boolean
          time_ms?: number
          topic_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assessment_v2_answers_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "assessment_v2_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      assessment_v2_attempts: {
        Row: {
          access_token_hash: string
          child_id: string | null
          claimed_at: string | null
          committed_start: boolean | null
          completed_at: string | null
          created_child_on_claim: boolean | null
          facts: Json | null
          flags: Json | null
          grade: number
          id: string
          ladder_versions: NonNullable<Json>
          last_answer_at: string | null
          parent_id: string | null
          report_only: boolean
          result: Json | null
          results_email_attempts: number
          results_email_claimed_at: string | null
          results_email_id: string | null
          results_email_retry_at: string | null
          results_email_started_at: string | null
          resume_email_count: number
          resume_until: string
          retake_of: string | null
          rules: NonNullable<Json>
          rules_version: string
          rushed_seen_at: string | null
          seed: number
          start_decided_at: string | null
          start_outcome: string | null
          started_at: string
          status: string
          team_notified_at: string | null
          workbook_1_plan: Json | null
          workbook_1_plan_claimed_at: string | null
          report_checkout_placement: boolean | null
          report_checkout_start: {
            level_id: string
            sheet_id: string
            snapshot_hash: string
          } | null
        }
        ComputedFields: "report_checkout_placement" | "report_checkout_start"
        Insert: {
          access_token_hash: string
          child_id?: string | null
          claimed_at?: string | null
          committed_start?: boolean | null
          completed_at?: string | null
          created_child_on_claim?: boolean | null
          facts?: Json | null
          flags?: Json | null
          grade: number
          id?: string
          ladder_versions: NonNullable<Json>
          last_answer_at?: string | null
          parent_id?: string | null
          report_only?: boolean
          result?: Json | null
          results_email_attempts?: number
          results_email_claimed_at?: string | null
          results_email_id?: string | null
          results_email_retry_at?: string | null
          results_email_started_at?: string | null
          resume_email_count?: number
          resume_until: string
          retake_of?: string | null
          rules: NonNullable<Json>
          rules_version: string
          rushed_seen_at?: string | null
          seed: number
          start_decided_at?: string | null
          start_outcome?: string | null
          started_at?: string
          status?: string
          team_notified_at?: string | null
          workbook_1_plan?: Json | null
          workbook_1_plan_claimed_at?: string | null
        }
        Update: {
          access_token_hash?: string
          child_id?: string | null
          claimed_at?: string | null
          committed_start?: boolean | null
          completed_at?: string | null
          created_child_on_claim?: boolean | null
          facts?: Json | null
          flags?: Json | null
          grade?: number
          id?: string
          ladder_versions?: NonNullable<Json>
          last_answer_at?: string | null
          parent_id?: string | null
          report_only?: boolean
          result?: Json | null
          results_email_attempts?: number
          results_email_claimed_at?: string | null
          results_email_id?: string | null
          results_email_retry_at?: string | null
          results_email_started_at?: string | null
          resume_email_count?: number
          resume_until?: string
          retake_of?: string | null
          rules?: NonNullable<Json>
          rules_version?: string
          rushed_seen_at?: string | null
          seed?: number
          start_decided_at?: string | null
          start_outcome?: string | null
          started_at?: string
          status?: string
          team_notified_at?: string | null
          workbook_1_plan?: Json | null
          workbook_1_plan_claimed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assessment_v2_attempts_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "assessment_v2_attempts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assessment_v2_attempts_retake_of_fkey"
            columns: ["retake_of"]
            isOneToOne: false
            referencedRelation: "assessment_v2_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      assessment_v2_pending_claims: {
        Row: {
          attempt_id: string
          closed_at: string | null
          country: string | null
          created_at: string
          email: string | null
          first_name: string | null
          learning_goal: string | null
          link_expires_at: string
          link_token_hash: string
          math_feeling: string | null
          math_help: string | null
          province: string | null
          send_count: number
          subdivision: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          closed_at?: string | null
          country?: string | null
          created_at?: string
          email?: string | null
          first_name?: string | null
          learning_goal?: string | null
          link_expires_at: string
          link_token_hash: string
          math_feeling?: string | null
          math_help?: string | null
          province?: string | null
          send_count?: number
          subdivision?: string | null
          updated_at?: string
        }
        Update: {
          attempt_id?: string
          closed_at?: string | null
          country?: string | null
          created_at?: string
          email?: string | null
          first_name?: string | null
          learning_goal?: string | null
          link_expires_at?: string
          link_token_hash?: string
          math_feeling?: string | null
          math_help?: string | null
          province?: string | null
          send_count?: number
          subdivision?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assessment_v2_pending_claims_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: true
            referencedRelation: "assessment_v2_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      assessment_v2_report_sends: {
        Row: {
          id: number
          sent_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          sent_at?: string
        }
        Update: {
          id?: number
          sent_at?: string
        }
        Relationships: []
      }
      assessment_v2_resume_sends: {
        Row: {
          claimed_at: string
          id: number
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          id?: number
        }
        Update: {
          claimed_at?: string
          id?: number
        }
        Relationships: []
      }
      assessment_v2_timing_benchmarks: {
        Row: {
          active_ms: number | null
          attempt_id: string | null
          created_at: string
          device: string | null
          duration_ms: number
          grade: number | null
          id: string
          level_id: string | null
          measured_at: string
          measured_by: string
          question_count: number | null
          run_tag: string | null
          source: string
        }
        ComputedFields: never
        Insert: {
          active_ms?: number | null
          attempt_id?: string | null
          created_at?: string
          device?: string | null
          duration_ms: number
          grade?: number | null
          id?: string
          level_id?: string | null
          measured_at?: string
          measured_by: string
          question_count?: number | null
          run_tag?: string | null
          source: string
        }
        Update: {
          active_ms?: number | null
          attempt_id?: string | null
          created_at?: string
          device?: string | null
          duration_ms?: number
          grade?: number | null
          id?: string
          level_id?: string | null
          measured_at?: string
          measured_by?: string
          question_count?: number | null
          run_tag?: string | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "assessment_v2_timing_benchmarks_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "assessment_v2_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      assessment_waitlist: {
        Row: {
          created_at: string
          email: string
          grade: number
          promo_code: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          grade: number
          promo_code?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          grade?: number
          promo_code?: string | null
        }
        Relationships: []
      }
      assessment_waitlist_open_email_claims: {
        Row: {
          claimed_at: string
          provider_email_id: string | null
          recipient_hash: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          provider_email_id?: string | null
          recipient_hash: string
        }
        Update: {
          claimed_at?: string
          provider_email_id?: string | null
          recipient_hash?: string
        }
        Relationships: []
      }
      assessments: {
        Row: {
          break_ended_at: string | null
          break_ms: number | null
          break_skipped: boolean | null
          break_started_at: string | null
          child_id: string
          completed_at: string | null
          created_at: string
          device: Json | null
          grade: number
          help: string | null
          id: string
          last_answer_at: string | null
          parent_id: string
          placement: Json | null
          province: string
          resume_until: string
          route: string | null
          seed: number
          stage3_route: string | null
          started_at: string
          status: string
          test: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          break_ended_at?: string | null
          break_ms?: number | null
          break_skipped?: boolean | null
          break_started_at?: string | null
          child_id: string
          completed_at?: string | null
          created_at?: string
          device?: Json | null
          grade: number
          help?: string | null
          id?: string
          last_answer_at?: string | null
          parent_id: string
          placement?: Json | null
          province: string
          resume_until?: string
          route?: string | null
          seed: number
          stage3_route?: string | null
          started_at?: string
          status?: string
          test: NonNullable<Json>
        }
        Update: {
          break_ended_at?: string | null
          break_ms?: number | null
          break_skipped?: boolean | null
          break_started_at?: string | null
          child_id?: string
          completed_at?: string | null
          created_at?: string
          device?: Json | null
          grade?: number
          help?: string | null
          id?: string
          last_answer_at?: string | null
          parent_id?: string
          placement?: Json | null
          province?: string
          resume_until?: string
          route?: string | null
          seed?: number
          stage3_route?: string | null
          started_at?: string
          status?: string
          test?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "assessments_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assessments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_curriculum_missing_sheets: {
        Row: {
          level: string
          sheet_code: string
          status: string
          updated_at: string
          updated_by: string | null
          updated_by_email: string
        }
        ComputedFields: never
        Insert: {
          level: string
          sheet_code: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string
        }
        Update: {
          level?: string
          sheet_code?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string
        }
        Relationships: []
      }
      bank_curriculum_signoffs: {
        Row: {
          approved: boolean
          founder: string
          level: string
          note: string
          scope: string
          topic_number: number
          updated_at: string
          updated_by: string | null
          updated_by_email: string
        }
        ComputedFields: never
        Insert: {
          approved?: boolean
          founder: string
          level: string
          note?: string
          scope: string
          topic_number: number
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string
        }
        Update: {
          approved?: boolean
          founder?: string
          level?: string
          note?: string
          scope?: string
          topic_number?: number
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string
        }
        Relationships: []
      }
      bank_level_audit: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          at: string
          detail: NonNullable<Json>
          id: number
          level_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          at?: string
          detail?: NonNullable<Json>
          id?: never
          level_id: string
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          at?: string
          detail?: NonNullable<Json>
          id?: never
          level_id?: string
        }
        Relationships: []
      }
      bank_levels: {
        Row: {
          basis: Json | null
          config: NonNullable<Json>
          created_at: string
          default_region: string | null
          display_name: string
          id: string
          position: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          basis?: Json | null
          config?: NonNullable<Json>
          created_at?: string
          default_region?: string | null
          display_name: string
          id: string
          position: number
          status?: string
          updated_at?: string
        }
        Update: {
          basis?: Json | null
          config?: NonNullable<Json>
          created_at?: string
          default_region?: string | null
          display_name?: string
          id?: string
          position?: number
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      bank_questions: {
        Row: {
          basis: Json | null
          created_at: string
          difficulty: number
          id: string
          level_id: string
          phrasings: NonNullable<Json>
          position: number
          regions: string[] | null
          revision: number
          scenario_kind: string
          slots: NonNullable<Json>
          solver: NonNullable<Json>
          status: string
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          basis?: Json | null
          created_at?: string
          difficulty: number
          id: string
          level_id: string
          phrasings: NonNullable<Json>
          position: number
          regions?: string[] | null
          revision?: number
          scenario_kind: string
          slots: NonNullable<Json>
          solver: NonNullable<Json>
          status?: string
          unit: string
          updated_at?: string
        }
        Update: {
          basis?: Json | null
          created_at?: string
          difficulty?: number
          id?: string
          level_id?: string
          phrasings?: NonNullable<Json>
          position?: number
          regions?: string[] | null
          revision?: number
          scenario_kind?: string
          slots?: NonNullable<Json>
          solver?: NonNullable<Json>
          status?: string
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_questions_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_reference_images: {
        Row: {
          created_at: string
          id: string
          kind: string
          note: string | null
          path: string | null
          source_ref: string
          transcript: Json | null
          transcript_status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          note?: string | null
          path?: string | null
          source_ref: string
          transcript?: Json | null
          transcript_status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          note?: string | null
          path?: string | null
          source_ref?: string
          transcript?: Json | null
          transcript_status?: string
          updated_at?: string
        }
        Relationships: []
      }
      bank_reference_topic_methods: {
        Row: {
          created_at: string
          digest: string
          id: string
          level: string
          record: NonNullable<Json>
          source: string
          status: string
          topic_number: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          digest: string
          id?: string
          level: string
          record: NonNullable<Json>
          source: string
          status?: string
          topic_number: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          digest?: string
          id?: string
          level?: string
          record?: NonNullable<Json>
          source?: string
          status?: string
          topic_number?: number
          updated_at?: string
        }
        Relationships: []
      }
      bank_region_packs: {
        Row: {
          basis: Json | null
          clock_format: string | null
          coins: NonNullable<Json>
          created_at: string
          date_format: string | null
          grade_names: Json | null
          id: string
          level_id: string
          position: number
          revision: number
          spelling: NonNullable<Json>
          status: string
          units: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          basis?: Json | null
          clock_format?: string | null
          coins: NonNullable<Json>
          created_at?: string
          date_format?: string | null
          grade_names?: Json | null
          id: string
          level_id: string
          position: number
          revision?: number
          spelling: NonNullable<Json>
          status?: string
          units: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          basis?: Json | null
          clock_format?: string | null
          coins?: NonNullable<Json>
          created_at?: string
          date_format?: string | null
          grade_names?: Json | null
          id?: string
          level_id?: string
          position?: number
          revision?: number
          spelling?: NonNullable<Json>
          status?: string
          units?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_region_packs_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_reviews: {
        Row: {
          comment: string | null
          created_at: string
          decision: string
          id: number
          item_key: string
          item_kind: string
          level_id: string
          reviewer: string
          revision: number
        }
        ComputedFields: never
        Insert: {
          comment?: string | null
          created_at?: string
          decision: string
          id?: never
          item_key: string
          item_kind: string
          level_id: string
          reviewer: string
          revision: number
        }
        Update: {
          comment?: string | null
          created_at?: string
          decision?: string
          id?: never
          item_key?: string
          item_kind?: string
          level_id?: string
          reviewer?: string
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "bank_reviews_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_scenarios: {
        Row: {
          basis: Json | null
          content: NonNullable<Json>
          created_at: string
          id: string
          interest: string
          kind: string
          level_band: string | null
          level_id: string
          position: number
          revision: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          basis?: Json | null
          content: NonNullable<Json>
          created_at?: string
          id: string
          interest: string
          kind: string
          level_band?: string | null
          level_id: string
          position: number
          revision?: number
          status?: string
          updated_at?: string
        }
        Update: {
          basis?: Json | null
          content?: NonNullable<Json>
          created_at?: string
          id?: string
          interest?: string
          kind?: string
          level_band?: string | null
          level_id?: string
          position?: number
          revision?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_scenarios_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_sheet_comment_resolutions: {
        Row: {
          comment_id: number
          resolved_at: string
          resolved_by: string
        }
        ComputedFields: never
        Insert: {
          comment_id: number
          resolved_at?: string
          resolved_by: string
        }
        Update: {
          comment_id?: number
          resolved_at?: string
          resolved_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_sheet_comment_resolutions_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: true
            referencedRelation: "bank_sheet_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_sheet_comments: {
        Row: {
          author: string
          body: string
          created_at: string
          id: number
          level_id: string
          revision: number
          seed: number | null
          sheet_id: string
          side: string | null
        }
        ComputedFields: never
        Insert: {
          author: string
          body: string
          created_at?: string
          id?: never
          level_id: string
          revision: number
          seed?: number | null
          sheet_id: string
          side?: string | null
        }
        Update: {
          author?: string
          body?: string
          created_at?: string
          id?: never
          level_id?: string
          revision?: number
          seed?: number | null
          sheet_id?: string
          side?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bank_sheet_comments_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_sheet_comments_sheet_id_fkey"
            columns: ["sheet_id"]
            isOneToOne: false
            referencedRelation: "bank_sheets"
            referencedColumns: ["sheet_id"]
          },
        ]
      }
      bank_sheet_decisions: {
        Row: {
          comment: string | null
          created_at: string
          decision: string
          id: number
          inputs_hash: string
          level_id: string
          level_version: string
          request_key: string
          review_id: number | null
          reviewer: string
          revision: number
          sheet_id: string
        }
        ComputedFields: never
        Insert: {
          comment?: string | null
          created_at?: string
          decision: string
          id?: never
          inputs_hash: string
          level_id: string
          level_version: string
          request_key: string
          review_id?: number | null
          reviewer: string
          revision: number
          sheet_id: string
        }
        Update: {
          comment?: string | null
          created_at?: string
          decision?: string
          id?: never
          inputs_hash?: string
          level_id?: string
          level_version?: string
          request_key?: string
          review_id?: number | null
          reviewer?: string
          revision?: number
          sheet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_sheet_decisions_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_sheet_decisions_review_id_fkey"
            columns: ["review_id"]
            isOneToOne: true
            referencedRelation: "bank_reviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_sheet_decisions_sheet_id_fkey"
            columns: ["sheet_id"]
            isOneToOne: false
            referencedRelation: "bank_sheets"
            referencedColumns: ["sheet_id"]
          },
        ]
      }
      bank_sheets: {
        Row: {
          basis: NonNullable<Json>
          content: NonNullable<Json>
          created_at: string
          first_page: number
          kind: string
          level_id: string
          position: number
          revision: number
          sheet_id: string
          status: string
          topic_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          basis?: NonNullable<Json>
          content: NonNullable<Json>
          created_at?: string
          first_page: number
          kind: string
          level_id: string
          position: number
          revision?: number
          sheet_id: string
          status?: string
          topic_id: string
          updated_at?: string
        }
        Update: {
          basis?: NonNullable<Json>
          content?: NonNullable<Json>
          created_at?: string
          first_page?: number
          kind?: string
          level_id?: string
          position?: number
          revision?: number
          sheet_id?: string
          status?: string
          topic_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_sheets_level_id_topic_id_fkey"
            columns: ["level_id", "topic_id"]
            isOneToOne: false
            referencedRelation: "bank_topics"
            referencedColumns: ["level_id", "id"]
          },
        ]
      }
      bank_snapshot_items: {
        Row: {
          content: NonNullable<Json>
          hash: string
          key: string
          kind: string
          position: number
          snapshot_id: string
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          hash: string
          key: string
          kind: string
          position: number
          snapshot_id: string
        }
        Update: {
          content?: NonNullable<Json>
          hash?: string
          key?: string
          kind?: string
          position?: number
          snapshot_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_snapshot_items_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "bank_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_snapshots: {
        Row: {
          content_hash: string
          frozen_at: string
          frozen_by: string
          id: string
          item_count: number
          level_id: string
          manifest_hash: string
          min_engine_version: string
          name: string
          scope: string
          version: number
        }
        ComputedFields: never
        Insert: {
          content_hash: string
          frozen_at?: string
          frozen_by: string
          id?: string
          item_count: number
          level_id: string
          manifest_hash: string
          min_engine_version: string
          name: string
          scope?: string
          version: number
        }
        Update: {
          content_hash?: string
          frozen_at?: string
          frozen_by?: string
          id?: string
          item_count?: number
          level_id?: string
          manifest_hash?: string
          min_engine_version?: string
          name?: string
          scope?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "bank_snapshots_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_topics: {
        Row: {
          basis: Json | null
          child_title: string | null
          code: string
          created_at: string
          id: string
          level_id: string
          position: number
          standards_tags: string[]
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          basis?: Json | null
          child_title?: string | null
          code: string
          created_at?: string
          id: string
          level_id: string
          position: number
          standards_tags?: string[]
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          basis?: Json | null
          child_title?: string | null
          code?: string
          created_at?: string
          id?: string
          level_id?: string
          position?: number
          standards_tags?: string[]
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_topics_level_id_fkey"
            columns: ["level_id"]
            isOneToOne: false
            referencedRelation: "bank_levels"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_family_links: {
        Row: {
          hold_id: string
          parent_id: string
          signup_id: number
        }
        ComputedFields: never
        Insert: {
          hold_id?: string
          parent_id: string
          signup_id: number
        }
        Update: {
          hold_id?: string
          parent_id?: string
          signup_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "booking_family_links_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_family_links_signup_id_fkey"
            columns: ["signup_id"]
            isOneToOne: false
            referencedRelation: "signups"
            referencedColumns: ["id"]
          },
        ]
      }
      budget_categories: {
        Row: {
          created_at: string
          id: string
          kind: string
          name: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          name: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      budget_entries: {
        Row: {
          amount: number
          amount_cad: number | null
          category_id: string
          created_at: string
          created_by: string | null
          currency: string
          deleted_at: string | null
          description: string
          entry_date: string
          id: string
          kind: string
          notes: string | null
          paid_by: string | null
          party: string | null
          savar_share_pct: number
          split_settled: boolean
          updated_at: string
          updated_by: string | null
          usd_to_cad: number | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          amount_cad?: never
          category_id: string
          created_at?: string
          created_by?: string | null
          currency: string
          deleted_at?: string | null
          description: string
          entry_date: string
          id?: string
          kind: string
          notes?: string | null
          paid_by?: string | null
          party?: string | null
          savar_share_pct?: number
          split_settled?: boolean
          updated_at?: string
          updated_by?: string | null
          usd_to_cad?: number | null
        }
        Update: {
          amount?: number
          amount_cad?: never
          category_id?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          description?: string
          entry_date?: string
          id?: string
          kind?: string
          notes?: string | null
          paid_by?: string | null
          party?: string | null
          savar_share_pct?: number
          split_settled?: boolean
          updated_at?: string
          updated_by?: string | null
          usd_to_cad?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "budget_entries_category_fkey"
            columns: ["category_id", "kind"]
            isOneToOne: false
            referencedRelation: "budget_categories"
            referencedColumns: ["id", "kind"]
          },
        ]
      }
      budget_entry_changes: {
        Row: {
          action: string
          after: Json | null
          before: Json | null
          changed_at: string
          changed_by: string | null
          entry_id: string
          id: number
        }
        ComputedFields: never
        Insert: {
          action: string
          after?: Json | null
          before?: Json | null
          changed_at?: string
          changed_by?: string | null
          entry_id: string
          id?: never
        }
        Update: {
          action?: string
          after?: Json | null
          before?: Json | null
          changed_at?: string
          changed_by?: string | null
          entry_id?: string
          id?: never
        }
        Relationships: [
          {
            foreignKeyName: "budget_entry_changes_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "budget_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      budget_settings: {
        Row: {
          id: boolean
          updated_at: string
          updated_by: string | null
          usd_to_cad: number
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          updated_at?: string
          updated_by?: string | null
          usd_to_cad: number
        }
        Update: {
          id?: boolean
          updated_at?: string
          updated_by?: string | null
          usd_to_cad?: number
        }
        Relationships: []
      }
      card_setup_alerts: {
        Row: {
          card_setup_id: string
          checkout_session_id: string
          child_id: string
          created_at: string
          detail: string | null
          id: string
          parent_id: string
          reason: string
          resolved_at: string | null
          resolved_by: string | null
          setup_intent_id: string | null
          v2_attempt_id: string | null
        }
        ComputedFields: never
        Insert: {
          card_setup_id: string
          checkout_session_id: string
          child_id: string
          created_at?: string
          detail?: string | null
          id?: string
          parent_id: string
          reason: string
          resolved_at?: string | null
          resolved_by?: string | null
          setup_intent_id?: string | null
          v2_attempt_id?: string | null
        }
        Update: {
          card_setup_id?: string
          checkout_session_id?: string
          child_id?: string
          created_at?: string
          detail?: string | null
          id?: string
          parent_id?: string
          reason?: string
          resolved_at?: string | null
          resolved_by?: string | null
          setup_intent_id?: string | null
          v2_attempt_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_setup_alerts_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_setup_alerts_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_setup_alerts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      card_setups: {
        Row: {
          card_saved_at: string | null
          card_saved_session: string | null
          checkout_version: string | null
          child_id: string
          created_at: string
          currency: string
          id: string
          parent_id: string
          plan: string
          price: number
          report_id: string | null
          stripe_customer_id: string | null
          updated_at: string
          workbook_email_checked_at: string | null
          workbook_welcome_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          card_saved_at?: string | null
          card_saved_session?: string | null
          checkout_version?: string | null
          child_id: string
          created_at?: string
          currency?: string
          id?: string
          parent_id: string
          plan: string
          price: number
          report_id?: string | null
          stripe_customer_id?: string | null
          updated_at?: string
          workbook_email_checked_at?: string | null
          workbook_welcome_enabled?: boolean
        }
        Update: {
          card_saved_at?: string | null
          card_saved_session?: string | null
          checkout_version?: string | null
          child_id?: string
          created_at?: string
          currency?: string
          id?: string
          parent_id?: string
          plan?: string
          price?: number
          report_id?: string | null
          stripe_customer_id?: string | null
          updated_at?: string
          workbook_email_checked_at?: string | null
          workbook_welcome_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "card_setups_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: true
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_setups_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_setups_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      child_bank_state: {
        Row: {
          child_id: string
          created_at: string
          level_id: string
          level_test_state: string
          pages_request: string
          parent_id: string
          start_sheet_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          level_id: string
          level_test_state?: string
          pages_request?: string
          parent_id: string
          start_sheet_id?: string | null
          updated_at?: string
        }
        Update: {
          child_id?: string
          created_at?: string
          level_id?: string
          level_test_state?: string
          pages_request?: string
          parent_id?: string
          start_sheet_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_bank_state_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_bank_state_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_card_updates: {
        Row: {
          applied_at: string | null
          child_id: string
          lock_expires_at: string | null
          lock_token: string | null
          needs_repair: boolean
          parent_id: string
          payment_method_id: string | null
          pending_plan_at: string | null
          pending_plan_card: string | null
          pending_plan_key: string | null
          reconciled_at: string | null
          session_created_at: string | null
          session_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          child_id: string
          lock_expires_at?: string | null
          lock_token?: string | null
          needs_repair?: boolean
          parent_id: string
          payment_method_id?: string | null
          pending_plan_at?: string | null
          pending_plan_card?: string | null
          pending_plan_key?: string | null
          reconciled_at?: string | null
          session_created_at?: string | null
          session_id?: string | null
          updated_at?: string
        }
        Update: {
          applied_at?: string | null
          child_id?: string
          lock_expires_at?: string | null
          lock_token?: string | null
          needs_repair?: boolean
          parent_id?: string
          payment_method_id?: string | null
          pending_plan_at?: string | null
          pending_plan_card?: string | null
          pending_plan_key?: string | null
          reconciled_at?: string | null
          session_created_at?: string | null
          session_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_card_updates_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_card_updates_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_deleted_folders: {
        Row: {
          bucket: string
          parent_id: string
          prefix: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          parent_id: string
          prefix: string
        }
        Update: {
          bucket?: string
          parent_id?: string
          prefix?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_deleted_folders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_deletions: {
        Row: {
          child_id: string
          folders: NonNullable<Json>
          lease_token: string | null
          lease_until: string | null
          parent_id: string
          requested_at: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          folders?: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          parent_id: string
          requested_at?: string
        }
        Update: {
          child_id?: string
          folders?: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          parent_id?: string
          requested_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_deletions_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_deletions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_free_months: {
        Row: {
          child_id: string
          opened_at: string
          parent_id: string
          session_id: string | null
          shown: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          opened_at: string
          parent_id: string
          session_id?: string | null
          shown: string
        }
        Update: {
          child_id?: string
          opened_at?: string
          parent_id?: string
          session_id?: string | null
          shown?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_free_months_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: true
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "child_free_months_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_plan_controls: {
        Row: {
          cancelled: boolean
          child_id: string
          parent_id: string
          revision: string | null
        }
        ComputedFields: never
        Insert: {
          cancelled?: boolean
          child_id: string
          parent_id: string
          revision?: string | null
        }
        Update: {
          cancelled?: boolean
          child_id?: string
          parent_id?: string
          revision?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "child_plan_controls_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: true
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "child_plan_controls_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_plan_controls_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_plan_prices: {
        Row: {
          child_id: string
          confirmed: boolean
          monthly_cents: number
          parent_id: string
          released: boolean
          start_key: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          confirmed?: boolean
          monthly_cents: number
          parent_id: string
          released?: boolean
          start_key: string
        }
        Update: {
          child_id?: string
          confirmed?: boolean
          monthly_cents?: number
          parent_id?: string
          released?: boolean
          start_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_plan_prices_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_plan_states: {
        Row: {
          child_id: string
          ending_free: boolean
          ends_at: string | null
          event_at: string | null
          event_id: string | null
          kind: string
          monthly_cents: number | null
          next_charge_at: string | null
          parent_id: string
          read_at: string
          read_order: number | null
          read_tried_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          ending_free?: boolean
          ends_at?: string | null
          event_at?: string | null
          event_id?: string | null
          kind: string
          monthly_cents?: number | null
          next_charge_at?: string | null
          parent_id: string
          read_at: string
          read_order?: number | null
          read_tried_at?: string | null
          updated_at?: string
        }
        Update: {
          child_id?: string
          ending_free?: boolean
          ends_at?: string | null
          event_at?: string | null
          event_id?: string | null
          kind?: string
          monthly_cents?: number | null
          next_charge_at?: string | null
          parent_id?: string
          read_at?: string
          read_order?: number | null
          read_tried_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_plan_states_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_plan_states_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_profiles: {
        Row: {
          assessment_id: string | null
          build_token: string
          built_at: string
          child_id: string
          created_at: string
          parent_id: string
          profile: NonNullable<Json>
          revision: number
          schema_version: number
        }
        ComputedFields: never
        Insert: {
          assessment_id?: string | null
          build_token?: string
          built_at?: string
          child_id: string
          created_at?: string
          parent_id: string
          profile: NonNullable<Json>
          revision: number
          schema_version: number
        }
        Update: {
          assessment_id?: string | null
          build_token?: string
          built_at?: string
          child_id?: string
          created_at?: string
          parent_id?: string
          profile?: NonNullable<Json>
          revision?: number
          schema_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "child_profiles_assessment_id_child_id_fkey"
            columns: ["assessment_id", "child_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id", "child_id"]
          },
          {
            foreignKeyName: "child_profiles_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_profiles_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      child_sheet_results: {
        Row: {
          attempt: number
          child_id: string
          created_at: string
          id: string
          items_scored: number
          items_total: number
          marks_version: number
          mistakes: number
          parent_id: string
          printed_revision: string
          result: string
          sheet_id: string
          updated_at: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          attempt: number
          child_id: string
          created_at?: string
          id?: string
          items_scored: number
          items_total: number
          marks_version: number
          mistakes: number
          parent_id: string
          printed_revision: string
          result: string
          sheet_id: string
          updated_at?: string
          workbook_id: string
        }
        Update: {
          attempt?: number
          child_id?: string
          created_at?: string
          id?: string
          items_scored?: number
          items_total?: number
          marks_version?: number
          mistakes?: number
          parent_id?: string
          printed_revision?: string
          result?: string
          sheet_id?: string
          updated_at?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "child_sheet_results_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "child_sheet_results_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "child_sheet_results_sheet_fkey"
            columns: ["workbook_id", "sheet_id", "attempt"]
            isOneToOne: false
            referencedRelation: "workbook_sheets"
            referencedColumns: ["workbook_id", "sheet_id", "attempt"]
          },
          {
            foreignKeyName: "child_sheet_results_workbook_child_fkey"
            columns: ["workbook_id", "child_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "child_id"]
          },
          {
            foreignKeyName: "child_sheet_results_workbook_fkey"
            columns: ["workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id"]
          },
        ]
      }
      children: {
        Row: {
          country: string | null
          created_at: string
          first_name: string
          former_names: string[]
          grade: number
          id: string
          interests: string[] | null
          learning_goal: string | null
          learning_note: string | null
          learning_styles: string[] | null
          learning_updated_at: string | null
          math_feeling: string | null
          math_help: string | null
          next_pace_book: number | null
          next_pace_choice: string | null
          parent_id: string
          province: string
          subdivision: string | null
          weekly_time: string | null
        }
        ComputedFields: never
        Insert: {
          country?: string | null
          created_at?: string
          first_name: string
          former_names?: string[]
          grade: number
          id?: string
          interests?: string[] | null
          learning_goal?: string | null
          learning_note?: string | null
          learning_styles?: string[] | null
          learning_updated_at?: string | null
          math_feeling?: string | null
          math_help?: string | null
          next_pace_book?: number | null
          next_pace_choice?: string | null
          parent_id: string
          province: string
          subdivision?: string | null
          weekly_time?: string | null
        }
        Update: {
          country?: string | null
          created_at?: string
          first_name?: string
          former_names?: string[]
          grade?: number
          id?: string
          interests?: string[] | null
          learning_goal?: string | null
          learning_note?: string | null
          learning_styles?: string[] | null
          learning_updated_at?: string | null
          math_feeling?: string | null
          math_help?: string | null
          next_pace_book?: number | null
          next_pace_choice?: string | null
          parent_id?: string
          province?: string
          subdivision?: string | null
          weekly_time?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "children_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_message_claims: {
        Row: {
          created_at: string
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
        }
        Update: {
          created_at?: string
          id?: string
        }
        Relationships: []
      }
      customer_activity: {
        Row: {
          actor_id: string
          child_id: string | null
          created_at: string
          event: string
          id: string
          note: string | null
          page: string | null
          parent_id: string
          request_id: string
          workbook_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          child_id?: string | null
          created_at?: string
          event: string
          id?: string
          note?: string | null
          page?: string | null
          parent_id: string
          request_id: string
          workbook_id?: string | null
        }
        Update: {
          actor_id?: string
          child_id?: string | null
          created_at?: string
          event?: string
          id?: string
          note?: string | null
          page?: string | null
          parent_id?: string
          request_id?: string
          workbook_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_activity_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_activity_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_activity_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_activity_coverage: {
        Row: {
          available_at: string
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          available_at?: string
          singleton?: boolean
        }
        Update: {
          available_at?: string
          singleton?: boolean
        }
        Relationships: []
      }
      customer_alert_epoch: {
        Row: {
          installed_at: string
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          installed_at?: string
          singleton?: boolean
        }
        Update: {
          installed_at?: string
          singleton?: boolean
        }
        Relationships: []
      }
      customer_alerts: {
        Row: {
          at: string
          child_id: string | null
          claimed_at: string | null
          created_at: string
          detail: NonNullable<Json>
          key: string
          kind: string
          parent_id: string | null
          sent_at: string | null
        }
        ComputedFields: never
        Insert: {
          at: string
          child_id?: string | null
          claimed_at?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          key: string
          kind: string
          parent_id?: string | null
          sent_at?: string | null
        }
        Update: {
          at?: string
          child_id?: string | null
          claimed_at?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          key?: string
          kind?: string
          parent_id?: string | null
          sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_alerts_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_alerts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      email_copies: {
        Row: {
          attachments: Json | null
          created_at: string
          email_id: string | null
          email_log_id: string | null
          from_address: string | null
          html_body: string | null
          id: string
          outcome: string
          parent_id: string
          reply_to: string | null
          report_email: string | null
          report_id: string | null
          subject: string
          text_body: string
          to_address: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attachments?: Json | null
          created_at?: string
          email_id?: string | null
          email_log_id?: string | null
          from_address?: string | null
          html_body?: string | null
          id?: string
          outcome: string
          parent_id: string
          reply_to?: string | null
          report_email?: string | null
          report_id?: string | null
          subject: string
          text_body: string
          to_address: string
          updated_at?: string
        }
        Update: {
          attachments?: Json | null
          created_at?: string
          email_id?: string | null
          email_log_id?: string | null
          from_address?: string | null
          html_body?: string | null
          id?: string
          outcome?: string
          parent_id?: string
          reply_to?: string | null
          report_email?: string | null
          report_id?: string | null
          subject?: string
          text_body?: string
          to_address?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_copies_email_log_id_fkey"
            columns: ["email_log_id"]
            isOneToOne: true
            referencedRelation: "email_log"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_copies_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_copies_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      email_events: {
        Row: {
          detail: string | null
          email_id: string
          id: string
          occurred_at: string
          received_at: string
          type: string
          webhook_id: string
        }
        ComputedFields: never
        Insert: {
          detail?: string | null
          email_id: string
          id?: string
          occurred_at: string
          received_at?: string
          type: string
          webhook_id: string
        }
        Update: {
          detail?: string | null
          email_id?: string
          id?: string
          occurred_at?: string
          received_at?: string
          type?: string
          webhook_id?: string
        }
        Relationships: []
      }
      email_log: {
        Row: {
          assessment_id: string | null
          attempts: number
          call_ids: string[] | null
          child_id: string | null
          clicks: number
          copy_child_ids: string[] | null
          copy_redacted: boolean
          created_at: string
          day: string | null
          email_id: string | null
          error: string | null
          first_clicked_at: string | null
          id: string
          kind: string
          last_clicked_at: string | null
          parent_id: string
          sent_at: string | null
          status: string | null
          summary_month: string | null
          unsubscribe_hash: string | null
          week_start: string | null
          email_copy_child_scope: string[] | null
        }
        ComputedFields: "email_copy_child_scope"
        Insert: {
          assessment_id?: string | null
          attempts?: number
          call_ids?: string[] | null
          child_id?: string | null
          clicks?: number
          copy_child_ids?: string[] | null
          copy_redacted?: boolean
          created_at?: string
          day?: string | null
          email_id?: string | null
          error?: string | null
          first_clicked_at?: string | null
          id?: string
          kind: string
          last_clicked_at?: string | null
          parent_id: string
          sent_at?: string | null
          status?: string | null
          summary_month?: string | null
          unsubscribe_hash?: string | null
          week_start?: string | null
        }
        Update: {
          assessment_id?: string | null
          attempts?: number
          call_ids?: string[] | null
          child_id?: string | null
          clicks?: number
          copy_child_ids?: string[] | null
          copy_redacted?: boolean
          created_at?: string
          day?: string | null
          email_id?: string | null
          error?: string | null
          first_clicked_at?: string | null
          id?: string
          kind?: string
          last_clicked_at?: string | null
          parent_id?: string
          sent_at?: string | null
          status?: string | null
          summary_month?: string | null
          unsubscribe_hash?: string | null
          week_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_log_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_log_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_log_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      email_sends: {
        Row: {
          child_id: string | null
          created_at: string
          email_id: string | null
          error: string | null
          from_address: string | null
          html_body: string | null
          id: string
          kind: string
          outcome: string
          parent_id: string | null
          reply_to: string | null
          subject: string | null
          text_body: string | null
          to_address: string | null
        }
        ComputedFields: never
        Insert: {
          child_id?: string | null
          created_at?: string
          email_id?: string | null
          error?: string | null
          from_address?: string | null
          html_body?: string | null
          id?: string
          kind: string
          outcome: string
          parent_id?: string | null
          reply_to?: string | null
          subject?: string | null
          text_body?: string | null
          to_address?: string | null
        }
        Update: {
          child_id?: string | null
          created_at?: string
          email_id?: string | null
          error?: string | null
          from_address?: string | null
          html_body?: string | null
          id?: string
          kind?: string
          outcome?: string
          parent_id?: string | null
          reply_to?: string | null
          subject?: string | null
          text_body?: string | null
          to_address?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_sends_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_sends_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      fact_answers: {
        Row: {
          assessment_id: string
          at_ms: number
          browser_ms: number | null
          correct: boolean
          created_at: string
          fact_id: string
          id: string
          position: number
          response: string
          server_ms: number | null
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          at_ms: number
          browser_ms?: number | null
          correct: boolean
          created_at?: string
          fact_id: string
          id?: string
          position: number
          response: string
          server_ms?: number | null
        }
        Update: {
          assessment_id?: string
          at_ms?: number
          browser_ms?: number | null
          correct?: boolean
          created_at?: string
          fact_id?: string
          id?: string
          position?: number
          response?: string
          server_ms?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "fact_answers_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessment_facts"
            referencedColumns: ["assessment_id"]
          },
        ]
      }
      family_card_operations: {
        Row: {
          id: string
          parent_id: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          parent_id: string
          started_at?: string
        }
        Update: {
          id?: string
          parent_id?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_card_operations_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      family_delete_attempts: {
        Row: {
          failed_attempts: number
          locked_until: string | null
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          failed_attempts?: number
          locked_until?: string | null
          parent_id: string
        }
        Update: {
          failed_attempts?: number
          locked_until?: string | null
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_delete_attempts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      family_delete_codes: {
        Row: {
          code_hash: string | null
          expires_at: string | null
          parent_id: string
          send_times: string[]
        }
        ComputedFields: never
        Insert: {
          code_hash?: string | null
          expires_at?: string | null
          parent_id: string
          send_times?: string[]
        }
        Update: {
          code_hash?: string | null
          expires_at?: string | null
          parent_id?: string
          send_times?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "family_delete_codes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      family_delete_holds: {
        Row: {
          lease_token: string
          lease_until: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          lease_token: string
          lease_until: string
          parent_id: string
        }
        Update: {
          lease_token?: string
          lease_until?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_delete_holds_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      family_deletion_schedule: {
        Row: {
          last_parent: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          last_parent?: string | null
          singleton?: boolean
        }
        Update: {
          last_parent?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      family_deletions: {
        Row: {
          lease_token: string | null
          lease_until: string | null
          parent_id: string
          phase: string
          plans_stopped_at: string | null
          reason: string
          requested_at: string
        }
        ComputedFields: never
        Insert: {
          lease_token?: string | null
          lease_until?: string | null
          parent_id: string
          phase?: string
          plans_stopped_at?: string | null
          reason: string
          requested_at?: string
        }
        Update: {
          lease_token?: string | null
          lease_until?: string | null
          parent_id?: string
          phase?: string
          plans_stopped_at?: string | null
          reason?: string
          requested_at?: string
        }
        Relationships: []
      }
      family_finish_claims: {
        Row: {
          claim: string
          claimed_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          claim: string
          claimed_at?: string
          user_id: string
        }
        Update: {
          claim?: string
          claimed_at?: string
          user_id?: string
        }
        Relationships: []
      }
      family_payment_operations: {
        Row: {
          customer_id: string
          kind: string
          object_id: string
          origin_token: string
          outcome: string | null
          parent_id: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          customer_id: string
          kind: string
          object_id: string
          origin_token: string
          outcome?: string | null
          parent_id: string
          started_at?: string
        }
        Update: {
          customer_id?: string
          kind?: string
          object_id?: string
          origin_token?: string
          outcome?: string | null
          parent_id?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_payment_operations_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "family_deletions"
            referencedColumns: ["parent_id"]
          },
        ]
      }
      family_payment_progress: {
        Row: {
          after_id: string | null
          customer_id: string
          done: boolean
          head_id: string | null
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          after_id?: string | null
          customer_id: string
          done?: boolean
          head_id?: string | null
          parent_id: string
        }
        Update: {
          after_id?: string | null
          customer_id?: string
          done?: boolean
          head_id?: string | null
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_payment_progress_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "family_deletions"
            referencedColumns: ["parent_id"]
          },
        ]
      }
      family_first_starts: {
        Row: {
          parent_id: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          parent_id: string
          started_at: string
        }
        Update: {
          parent_id?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_first_starts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      family_free_months: {
        Row: {
          granted_at: string
          granted_by: string | null
          id: string
          parent_id: string
          promised_at: string | null
          revoked_at: string | null
          revoked_by: string | null
          source: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          id?: string
          parent_id: string
          promised_at?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          source: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          id?: string
          parent_id?: string
          promised_at?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_free_months_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      family_plan_windows: {
        Row: {
          confirmed: boolean
          ends_at: string | null
          first_child_id: string
          parent_id: string
          released: boolean
          start_key: string
          started_at: string | null
        }
        ComputedFields: never
        Insert: {
          confirmed?: boolean
          ends_at?: string | null
          first_child_id: string
          parent_id: string
          released?: boolean
          start_key: string
          started_at?: string | null
        }
        Update: {
          confirmed?: boolean
          ends_at?: string | null
          first_child_id?: string
          parent_id?: string
          released?: boolean
          start_key?: string
          started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "family_plan_windows_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback: {
        Row: {
          child_id: string | null
          created_at: string
          id: string
          parent_id: string
          product: string
          request_id: string
          source: string
          status: string
          text: string
        }
        ComputedFields: never
        Insert: {
          child_id?: string | null
          created_at?: string
          id?: string
          parent_id: string
          product: string
          request_id: string
          source: string
          status?: string
          text: string
        }
        Update: {
          child_id?: string | null
          created_at?: string
          id?: string
          parent_id?: string
          product?: string
          request_id?: string
          source?: string
          status?: string
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "feedback_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      flyer_batches: {
        Row: {
          code: string
          delivered: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          delivered?: number
          updated_at?: string
        }
        Update: {
          code?: string
          delivered?: number
          updated_at?: string
        }
        Relationships: []
      }
      flyer_scans: {
        Row: {
          code: string
          id: number
          scanned_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          id?: never
          scanned_at?: string
        }
        Update: {
          code?: string
          id?: never
          scanned_at?: string
        }
        Relationships: []
      }
      learner_profiles: {
        Row: {
          assessment_id: string
          built_at: string
          child_id: string
          created_at: string
          id: string
          parent_id: string
          profile: NonNullable<Json>
          schema_version: number
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          built_at?: string
          child_id: string
          created_at?: string
          id?: string
          parent_id: string
          profile: NonNullable<Json>
          schema_version: number
        }
        Update: {
          assessment_id?: string
          built_at?: string
          child_id?: string
          created_at?: string
          id?: string
          parent_id?: string
          profile?: NonNullable<Json>
          schema_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "learner_profiles_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: true
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learner_profiles_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learner_profiles_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_events: {
        Row: {
          assessment_id: string | null
          assessment_question_id: string | null
          assistance: string | null
          child_id: string
          created_at: string
          evidence_id: string | null
          evidence_kind: string | null
          generated_question: string | null
          hints: number
          id: string
          idempotency_key: string
          mistake: string | null
          observations: Json | null
          occurred_at: string
          parent_id: string
          question_source: string
          related_event_id: string | null
          result: string
          skill_standard: string
          skills: string[]
          source: string
          stuck_step: string | null
          time_ms: number | null
          workbook_id: string | null
          workbook_page: number | null
          workbook_question: number | null
        }
        ComputedFields: never
        Insert: {
          assessment_id?: string | null
          assessment_question_id?: string | null
          assistance?: string | null
          child_id: string
          created_at?: string
          evidence_id?: string | null
          evidence_kind?: string | null
          generated_question?: string | null
          hints?: number
          id?: string
          idempotency_key: string
          mistake?: string | null
          observations?: Json | null
          occurred_at: string
          parent_id: string
          question_source: string
          related_event_id?: string | null
          result: string
          skill_standard: string
          skills?: string[]
          source: string
          stuck_step?: string | null
          time_ms?: number | null
          workbook_id?: string | null
          workbook_page?: number | null
          workbook_question?: number | null
        }
        Update: {
          assessment_id?: string | null
          assessment_question_id?: string | null
          assistance?: string | null
          child_id?: string
          created_at?: string
          evidence_id?: string | null
          evidence_kind?: string | null
          generated_question?: string | null
          hints?: number
          id?: string
          idempotency_key?: string
          mistake?: string | null
          observations?: Json | null
          occurred_at?: string
          parent_id?: string
          question_source?: string
          related_event_id?: string | null
          result?: string
          skill_standard?: string
          skills?: string[]
          source?: string
          stuck_step?: string | null
          time_ms?: number | null
          workbook_id?: string | null
          workbook_page?: number | null
          workbook_question?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_events_assessment_id_child_id_fkey"
            columns: ["assessment_id", "child_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id", "child_id"]
          },
          {
            foreignKeyName: "learning_events_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_events_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "learning_events_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_events_related_event_fkey"
            columns: ["related_event_id", "child_id"]
            isOneToOne: false
            referencedRelation: "learning_events"
            referencedColumns: ["id", "child_id"]
          },
          {
            foreignKeyName: "learning_events_workbook_fkey"
            columns: ["workbook_id", "child_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "child_id"]
          },
        ]
      }
      marks_ready_notices: {
        Row: {
          child_id: string
          created_at: string
          email_due_at: string
          email_first_attempt_at: string | null
          email_state: string
          id: string
          parent_id: string
          provider_email_id: string | null
          ready_at: string | null
          sent_from: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          email_due_at?: string
          email_first_attempt_at?: string | null
          email_state?: string
          id?: string
          parent_id: string
          provider_email_id?: string | null
          ready_at?: string | null
          sent_from: string
        }
        Update: {
          child_id?: string
          created_at?: string
          email_due_at?: string
          email_first_attempt_at?: string | null
          email_state?: string
          id?: string
          parent_id?: string
          provider_email_id?: string | null
          ready_at?: string | null
          sent_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "marks_ready_notices_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "marks_ready_notices_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_call_alerts: {
        Row: {
          call_id: string
          claimed_at: string
          created_at: string
          email_id: string | null
          error: string | null
          id: string
          level: string
          parent_id: string
          status: string
          subject: string | null
          text_body: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          call_id: string
          claimed_at: string
          created_at?: string
          email_id?: string | null
          error?: string | null
          id?: string
          level: string
          parent_id: string
          status: string
          subject?: string | null
          text_body?: string | null
          updated_at?: string
        }
        Update: {
          call_id?: string
          claimed_at?: string
          created_at?: string
          email_id?: string | null
          error?: string | null
          id?: string
          level?: string
          parent_id?: string
          status?: string
          subject?: string | null
          text_body?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_call_alerts_call_fkey"
            columns: ["call_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "maya_calls"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_call_alerts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_call_connections: {
        Row: {
          at: string
          call_id: string
          child_id: string
          id: number
          kind: string
          parent_id: string
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          at: string
          call_id: string
          child_id: string
          id?: never
          kind: string
          parent_id: string
          recorded_at?: string
        }
        Update: {
          at?: string
          call_id?: string
          child_id?: string
          id?: never
          kind?: string
          parent_id?: string
          recorded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_call_connections_call_fkey"
            columns: ["call_id", "parent_id", "child_id"]
            isOneToOne: false
            referencedRelation: "maya_calls"
            referencedColumns: ["id", "parent_id", "child_id"]
          },
          {
            foreignKeyName: "maya_call_connections_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_call_connections_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_call_ink_events: {
        Row: {
          call_id: string
          child_id: string
          event: NonNullable<Json>
          parent_id: string
          received_at: string
          seq: number
        }
        ComputedFields: never
        Insert: {
          call_id: string
          child_id: string
          event: NonNullable<Json>
          parent_id: string
          received_at?: string
          seq: number
        }
        Update: {
          call_id?: string
          child_id?: string
          event?: NonNullable<Json>
          parent_id?: string
          received_at?: string
          seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "maya_call_ink_events_call_fkey"
            columns: ["call_id", "parent_id", "child_id"]
            isOneToOne: false
            referencedRelation: "maya_calls"
            referencedColumns: ["id", "parent_id", "child_id"]
          },
          {
            foreignKeyName: "maya_call_ink_events_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_call_ink_events_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_call_notes: {
        Row: {
          call_ended_at: string
          call_id: string
          child_id: string
          created_at: string
          facts: NonNullable<Json>
          model: string | null
          note_version: number
          parent_id: string
          prompt_version: string | null
          sentences: NonNullable<Json>
          transcript: NonNullable<Json>
          warm: string | null
          writer: string
        }
        ComputedFields: never
        Insert: {
          call_ended_at: string
          call_id: string
          child_id: string
          created_at?: string
          facts: NonNullable<Json>
          model?: string | null
          note_version?: number
          parent_id: string
          prompt_version?: string | null
          sentences: NonNullable<Json>
          transcript: NonNullable<Json>
          warm?: string | null
          writer: string
        }
        Update: {
          call_ended_at?: string
          call_id?: string
          child_id?: string
          created_at?: string
          facts?: NonNullable<Json>
          model?: string | null
          note_version?: number
          parent_id?: string
          prompt_version?: string | null
          sentences?: NonNullable<Json>
          transcript?: NonNullable<Json>
          warm?: string | null
          writer?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_call_notes_call_id_fkey"
            columns: ["call_id"]
            isOneToOne: true
            referencedRelation: "maya_calls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maya_call_notes_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_call_notes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_call_sweep_cursors: {
        Row: {
          at: string | null
          call_id: string | null
          kind: string
          until_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          at?: string | null
          call_id?: string | null
          kind: string
          until_at?: string | null
          updated_at?: string
        }
        Update: {
          at?: string | null
          call_id?: string | null
          kind?: string
          until_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      maya_calls: {
        Row: {
          assessment_id: string | null
          assessment_question_id: string | null
          assistance: string | null
          board_history: Json | null
          call_seconds: number | null
          channel: string | null
          child_id: string
          child_ink: Json | null
          child_ink_at: string | null
          child_turns: number | null
          connected_seconds: number | null
          counts_minutes: boolean
          created_at: string
          ended_at: string | null
          fallbacks: number | null
          flag: string | null
          flagged_at: string | null
          highest_hint: number | null
          id: string
          kind: string
          late_words: Json | null
          learning_event_id: string | null
          live: Json | null
          maya_turns: number | null
          mishearing_confirmations: number | null
          mishearing_corrections: number | null
          mode: string
          model: string
          note_pending: Json | null
          outcome_reason: string | null
          package_hash: string
          package_id: string
          paper_status: string | null
          parent_id: string
          profile_rebuilt_at: string | null
          prompt_version: string
          question_source: string
          question_text: string | null
          record_version: number
          revision: number
          safety_flag: boolean
          safety_severity: string | null
          speech_to_text: string | null
          started_at: string | null
          started_by: string | null
          status: string
          trace: Json | null
          understanding: string | null
          updated_at: string
          versions: NonNullable<Json>
          voice: string | null
          workbook_id: string | null
          workbook_page: number | null
          workbook_question: number | null
        }
        ComputedFields: never
        Insert: {
          assessment_id?: string | null
          assessment_question_id?: string | null
          assistance?: string | null
          board_history?: Json | null
          call_seconds?: number | null
          channel?: never
          child_id: string
          child_ink?: Json | null
          child_ink_at?: string | null
          child_turns?: number | null
          connected_seconds?: number | null
          counts_minutes?: boolean
          created_at?: string
          ended_at?: string | null
          fallbacks?: number | null
          flag?: string | null
          flagged_at?: string | null
          highest_hint?: number | null
          id: string
          kind: string
          late_words?: Json | null
          learning_event_id?: string | null
          live?: Json | null
          maya_turns?: number | null
          mishearing_confirmations?: number | null
          mishearing_corrections?: number | null
          mode?: string
          model: string
          note_pending?: Json | null
          outcome_reason?: string | null
          package_hash: string
          package_id: string
          paper_status?: string | null
          parent_id: string
          profile_rebuilt_at?: string | null
          prompt_version: string
          question_source: string
          question_text?: string | null
          record_version?: number
          revision?: number
          safety_flag?: boolean
          safety_severity?: string | null
          speech_to_text?: string | null
          started_at?: string | null
          started_by?: string | null
          status?: string
          trace?: Json | null
          understanding?: string | null
          updated_at?: string
          versions: NonNullable<Json>
          voice?: string | null
          workbook_id?: string | null
          workbook_page?: number | null
          workbook_question?: number | null
        }
        Update: {
          assessment_id?: string | null
          assessment_question_id?: string | null
          assistance?: string | null
          board_history?: Json | null
          call_seconds?: number | null
          channel?: never
          child_id?: string
          child_ink?: Json | null
          child_ink_at?: string | null
          child_turns?: number | null
          connected_seconds?: number | null
          counts_minutes?: boolean
          created_at?: string
          ended_at?: string | null
          fallbacks?: number | null
          flag?: string | null
          flagged_at?: string | null
          highest_hint?: number | null
          id?: string
          kind?: string
          late_words?: Json | null
          learning_event_id?: string | null
          live?: Json | null
          maya_turns?: number | null
          mishearing_confirmations?: number | null
          mishearing_corrections?: number | null
          mode?: string
          model?: string
          note_pending?: Json | null
          outcome_reason?: string | null
          package_hash?: string
          package_id?: string
          paper_status?: string | null
          parent_id?: string
          profile_rebuilt_at?: string | null
          prompt_version?: string
          question_source?: string
          question_text?: string | null
          record_version?: number
          revision?: number
          safety_flag?: boolean
          safety_severity?: string | null
          speech_to_text?: string | null
          started_at?: string | null
          started_by?: string | null
          status?: string
          trace?: Json | null
          understanding?: string | null
          updated_at?: string
          versions?: NonNullable<Json>
          voice?: string | null
          workbook_id?: string | null
          workbook_page?: number | null
          workbook_question?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "maya_calls_assessment_fkey"
            columns: ["assessment_id", "child_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id", "child_id"]
          },
          {
            foreignKeyName: "maya_calls_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_calls_learning_event_id_fkey"
            columns: ["learning_event_id"]
            isOneToOne: false
            referencedRelation: "learning_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maya_calls_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_chat_families: {
        Row: {
          added_at: string
          added_by: string
          parent_id: string
          rehearsal: boolean
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string
          parent_id: string
          rehearsal?: boolean
        }
        Update: {
          added_at?: string
          added_by?: string
          parent_id?: string
          rehearsal?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "maya_chat_families_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_chat_messages: {
        Row: {
          board_fates: Json | null
          body: string | null
          call_id: string
          child_id: string
          claim_revision: number
          fingerprint: string
          id: string
          input_revision: number
          lease_until: string
          parent_id: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          board_fates?: Json | null
          body?: string | null
          call_id: string
          child_id: string
          claim_revision: number
          fingerprint: string
          id: string
          input_revision: number
          lease_until: string
          parent_id: string
          received_at?: string
        }
        Update: {
          board_fates?: Json | null
          body?: string | null
          call_id?: string
          child_id?: string
          claim_revision?: number
          fingerprint?: string
          id?: string
          input_revision?: number
          lease_until?: string
          parent_id?: string
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_chat_messages_call_id_fkey"
            columns: ["call_id"]
            isOneToOne: false
            referencedRelation: "maya_calls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maya_chat_messages_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_chat_messages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_demo_children: {
        Row: {
          child_id: string
          created_at: string
          made_by: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          made_by?: string
          parent_id: string
        }
        Update: {
          child_id?: string
          created_at?: string
          made_by?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_demo_children_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_demo_children_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_minute_grants: {
        Row: {
          call_id: string
          child_id: string | null
          created_at: string
          granted_seconds: number
          kind: string
          parent_id: string
          period: string
          period_start: string | null
          settled_at: string | null
          used_seconds: number | null
        }
        ComputedFields: never
        Insert: {
          call_id: string
          child_id?: string | null
          created_at?: string
          granted_seconds: number
          kind: string
          parent_id: string
          period: string
          period_start?: string | null
          settled_at?: string | null
          used_seconds?: number | null
        }
        Update: {
          call_id?: string
          child_id?: string | null
          created_at?: string
          granted_seconds?: number
          kind?: string
          parent_id?: string
          period?: string
          period_start?: string | null
          settled_at?: string | null
          used_seconds?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "maya_minute_grants_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_minute_grants_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_notice_acceptances: {
        Row: {
          accepted_at: string
          accepted_by: string | null
          basis: string
          carried_at: string | null
          notice_version: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_at: string
          accepted_by?: string | null
          basis?: string
          carried_at?: string | null
          notice_version: string
          parent_id: string
        }
        Update: {
          accepted_at?: string
          accepted_by?: string | null
          basis?: string
          carried_at?: string | null
          notice_version?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_notice_acceptances_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_notice_checkouts: {
        Row: {
          notice_version: string
          session_id: string
          shown_at: string
        }
        ComputedFields: never
        Insert: {
          notice_version: string
          session_id: string
          shown_at?: string
        }
        Update: {
          notice_version?: string
          session_id?: string
          shown_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_notice_checkouts_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: true
            referencedRelation: "plan_checkout_terms"
            referencedColumns: ["session_id"]
          },
        ]
      }
      maya_notice_restarts: {
        Row: {
          card_setup_id: string
          generation: number
          id: string
          notice_version: string
          parent_id: string
          pressed_at: string | null
          shown_at: string
        }
        ComputedFields: never
        Insert: {
          card_setup_id: string
          generation: number
          id?: string
          notice_version: string
          parent_id: string
          pressed_at?: string | null
          shown_at?: string
        }
        Update: {
          card_setup_id?: string
          generation?: number
          id?: string
          notice_version?: string
          parent_id?: string
          pressed_at?: string | null
          shown_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_notice_restarts_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maya_notice_restarts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_notice_withdrawals: {
        Row: {
          parent_id: string
          withdrawn_at: string
        }
        ComputedFields: never
        Insert: {
          parent_id: string
          withdrawn_at?: string
        }
        Update: {
          parent_id?: string
          withdrawn_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_notice_withdrawals_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_spend: {
        Row: {
          call_id: string | null
          charge: string
          child_id: string | null
          cost_micros: number | null
          created_at: string
          id: string
          month: string
          parent_id: string | null
          reserved_micros: number
          settled_at: string | null
          uncertain: boolean
          week: string | null
          what: string
        }
        ComputedFields: never
        Insert: {
          call_id?: string | null
          charge: string
          child_id?: string | null
          cost_micros?: number | null
          created_at?: string
          id: string
          month: string
          parent_id?: string | null
          reserved_micros: number
          settled_at?: string | null
          uncertain?: boolean
          week?: string | null
          what: string
        }
        Update: {
          call_id?: string | null
          charge?: string
          child_id?: string | null
          cost_micros?: number | null
          created_at?: string
          id?: string
          month?: string
          parent_id?: string | null
          reserved_micros?: number
          settled_at?: string | null
          uncertain?: boolean
          week?: string | null
          what?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_spend_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_spend_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      maya_spend_alerts: {
        Row: {
          claimed_at: string
          month: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          month: string
        }
        Update: {
          claimed_at?: string
          month?: string
        }
        Relationships: []
      }
      maya_stream_probe_calls: {
        Row: {
          assessment_id: string | null
          assessment_question_id: string | null
          assistance: string | null
          board_history: Json | null
          call_seconds: number | null
          channel: string | null
          child_id: string
          child_ink: Json | null
          child_ink_at: string | null
          child_turns: number | null
          connected_seconds: number | null
          counts_minutes: boolean
          created_at: string
          ended_at: string | null
          fallbacks: number | null
          flag: string | null
          flagged_at: string | null
          highest_hint: number | null
          id: string
          kind: string
          learning_event_id: string | null
          live: Json | null
          maya_turns: number | null
          mishearing_confirmations: number | null
          mishearing_corrections: number | null
          mode: string
          model: string
          note_pending: Json | null
          outcome_reason: string | null
          package_hash: string
          package_id: string
          paper_status: string | null
          parent_id: string
          profile_rebuilt_at: string | null
          prompt_version: string
          question_source: string
          question_text: string | null
          record_version: number
          revision: number
          safety_flag: boolean
          safety_severity: string | null
          speech_to_text: string | null
          started_at: string | null
          started_by: string | null
          status: string
          trace: Json | null
          understanding: string | null
          updated_at: string
          versions: NonNullable<Json>
          voice: string | null
          workbook_id: string | null
          workbook_page: number | null
          workbook_question: number | null
        }
        ComputedFields: never
        Insert: {
          assessment_id?: string | null
          assessment_question_id?: string | null
          assistance?: string | null
          board_history?: Json | null
          call_seconds?: number | null
          channel?: string | null
          child_id: string
          child_ink?: Json | null
          child_ink_at?: string | null
          child_turns?: number | null
          connected_seconds?: number | null
          counts_minutes?: boolean
          created_at?: string
          ended_at?: string | null
          fallbacks?: number | null
          flag?: string | null
          flagged_at?: string | null
          highest_hint?: number | null
          id: string
          kind: string
          learning_event_id?: string | null
          live?: Json | null
          maya_turns?: number | null
          mishearing_confirmations?: number | null
          mishearing_corrections?: number | null
          mode?: string
          model: string
          note_pending?: Json | null
          outcome_reason?: string | null
          package_hash: string
          package_id: string
          paper_status?: string | null
          parent_id: string
          profile_rebuilt_at?: string | null
          prompt_version: string
          question_source: string
          question_text?: string | null
          record_version?: number
          revision?: number
          safety_flag?: boolean
          safety_severity?: string | null
          speech_to_text?: string | null
          started_at?: string | null
          started_by?: string | null
          status?: string
          trace?: Json | null
          understanding?: string | null
          updated_at?: string
          versions: NonNullable<Json>
          voice?: string | null
          workbook_id?: string | null
          workbook_page?: number | null
          workbook_question?: number | null
        }
        Update: {
          assessment_id?: string | null
          assessment_question_id?: string | null
          assistance?: string | null
          board_history?: Json | null
          call_seconds?: number | null
          channel?: string | null
          child_id?: string
          child_ink?: Json | null
          child_ink_at?: string | null
          child_turns?: number | null
          connected_seconds?: number | null
          counts_minutes?: boolean
          created_at?: string
          ended_at?: string | null
          fallbacks?: number | null
          flag?: string | null
          flagged_at?: string | null
          highest_hint?: number | null
          id?: string
          kind?: string
          learning_event_id?: string | null
          live?: Json | null
          maya_turns?: number | null
          mishearing_confirmations?: number | null
          mishearing_corrections?: number | null
          mode?: string
          model?: string
          note_pending?: Json | null
          outcome_reason?: string | null
          package_hash?: string
          package_id?: string
          paper_status?: string | null
          parent_id?: string
          profile_rebuilt_at?: string | null
          prompt_version?: string
          question_source?: string
          question_text?: string | null
          record_version?: number
          revision?: number
          safety_flag?: boolean
          safety_severity?: string | null
          speech_to_text?: string | null
          started_at?: string | null
          started_by?: string | null
          status?: string
          trace?: Json | null
          understanding?: string | null
          updated_at?: string
          versions?: NonNullable<Json>
          voice?: string | null
          workbook_id?: string | null
          workbook_page?: number | null
          workbook_question?: number | null
        }
        Relationships: []
      }
      maya_wording_history: {
        Row: {
          child_id: string
          heard: NonNullable<Json>
          parent_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          heard?: NonNullable<Json>
          parent_id: string
          updated_at?: string
        }
        Update: {
          child_id?: string
          heard?: NonNullable<Json>
          parent_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maya_wording_history_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "maya_wording_history_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      monthly_summary_renders: {
        Row: {
          created_at: string
          id: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          parent_id: string
        }
        Update: {
          created_at?: string
          id?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "monthly_summary_renders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      next_book_snapshots: {
        Row: {
          actor_email: string | null
          actor_id: string | null
          child_id: string
          consumed_ledger: Json | null
          created_at: string
          delivery_audit_id: number | null
          draft_id: string | null
          frozen_at: string | null
          held_at: string | null
          held_for_later: Json | null
          held_reason: string | null
          history_fence: Json | null
          id: string
          number: number
          parent_id: string
          pending_items: Json | null
          plan_hash: string | null
          plan_input: Json | null
          planner_consumed: Json | null
          planner_held: Json | null
          prepare_from: string
          printed_revision: string
          progress_history: Json | null
          progress_snapshot: Json | null
          receipt_ids: string[]
          revision: number
          run_id: string | null
          scope: Json | null
          snapshot_hash: string | null
          sources: Json | null
          trigger_at: string
          trigger_id: string | null
          trigger_reason: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          actor_email?: string | null
          actor_id?: string | null
          child_id: string
          consumed_ledger?: Json | null
          created_at?: string
          delivery_audit_id?: number | null
          draft_id?: string | null
          frozen_at?: string | null
          held_at?: string | null
          held_for_later?: Json | null
          held_reason?: string | null
          history_fence?: Json | null
          id?: string
          number: number
          parent_id: string
          pending_items?: Json | null
          plan_hash?: string | null
          plan_input?: Json | null
          planner_consumed?: Json | null
          planner_held?: Json | null
          prepare_from: string
          printed_revision: string
          progress_history?: Json | null
          progress_snapshot?: Json | null
          receipt_ids: string[]
          revision: number
          run_id?: string | null
          scope?: Json | null
          snapshot_hash?: string | null
          sources?: Json | null
          trigger_at: string
          trigger_id?: string | null
          trigger_reason: string
          workbook_id: string
        }
        Update: {
          actor_email?: string | null
          actor_id?: string | null
          child_id?: string
          consumed_ledger?: Json | null
          created_at?: string
          delivery_audit_id?: number | null
          draft_id?: string | null
          frozen_at?: string | null
          held_at?: string | null
          held_for_later?: Json | null
          held_reason?: string | null
          history_fence?: Json | null
          id?: string
          number?: number
          parent_id?: string
          pending_items?: Json | null
          plan_hash?: string | null
          plan_input?: Json | null
          planner_consumed?: Json | null
          planner_held?: Json | null
          prepare_from?: string
          printed_revision?: string
          progress_history?: Json | null
          progress_snapshot?: Json | null
          receipt_ids?: string[]
          revision?: number
          run_id?: string | null
          scope?: Json | null
          snapshot_hash?: string | null
          sources?: Json | null
          trigger_at?: string
          trigger_id?: string | null
          trigger_reason?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "next_book_snapshots_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "next_book_snapshots_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "next_book_snapshots_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "next_book_snapshots_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "next_book_snapshots_trigger_id_fkey"
            columns: ["trigger_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_trigger_claims"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "next_book_snapshots_workbook_id_parent_id_child_id_number_fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      openrouter_provider_receipts: {
        Row: {
          api_key_id: string | null
          cost_usd: number | null
          generation_id: string
          input_cost_usd: number | null
          input_tokens: number | null
          model: string
          occurred_at: string
          output_cost_usd: number | null
          output_tokens: number | null
          received_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          api_key_id?: string | null
          cost_usd?: number | null
          generation_id: string
          input_cost_usd?: number | null
          input_tokens?: number | null
          model: string
          occurred_at: string
          output_cost_usd?: number | null
          output_tokens?: number | null
          received_at?: string
          workspace_id: string
        }
        Update: {
          api_key_id?: string | null
          cost_usd?: number | null
          generation_id?: string
          input_cost_usd?: number | null
          input_tokens?: number | null
          model?: string
          occurred_at?: string
          output_cost_usd?: number | null
          output_tokens?: number | null
          received_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      parent_explanation_dispatches: {
        Row: {
          child_id: string
          context: string
          id: string
          item_id: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          context: string
          id: string
          item_id: string
          parent_id: string
        }
        Update: {
          child_id?: string
          context?: string
          id?: string
          item_id?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "parent_explanation_dispatches_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "parent_explanation_dispatches_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "parent_explanation_spend"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "parent_explanation_dispatches_item_id_context_fkey"
            columns: ["item_id", "context"]
            isOneToOne: false
            referencedRelation: "parent_explanations"
            referencedColumns: ["item_id", "context"]
          },
          {
            foreignKeyName: "parent_explanation_dispatches_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      parent_explanation_prices: {
        Row: {
          approved_metadata: Json | null
          check_error: string | null
          enabled: boolean
          evidence: string | null
          last_checked_at: string | null
          last_observed_metadata: Json | null
          max_input_bytes: number
          max_tokens: number
          maximum_micros: number | null
          model: string
          protocol: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          approved_metadata?: Json | null
          check_error?: string | null
          enabled?: boolean
          evidence?: string | null
          last_checked_at?: string | null
          last_observed_metadata?: Json | null
          max_input_bytes?: number
          max_tokens?: number
          maximum_micros?: number | null
          model: string
          protocol?: string
          verified_at?: string | null
        }
        Update: {
          approved_metadata?: Json | null
          check_error?: string | null
          enabled?: boolean
          evidence?: string | null
          last_checked_at?: string | null
          last_observed_metadata?: Json | null
          max_input_bytes?: number
          max_tokens?: number
          maximum_micros?: number | null
          model?: string
          protocol?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      parent_explanation_spend: {
        Row: {
          charged_micros: number | null
          created_at: string
          id: string
          model: string
          period: string
          reserved_micros: number
          settled_at: string | null
        }
        ComputedFields: never
        Insert: {
          charged_micros?: number | null
          created_at?: string
          id?: string
          model: string
          period: string
          reserved_micros: number
          settled_at?: string | null
        }
        Update: {
          charged_micros?: number | null
          created_at?: string
          id?: string
          model?: string
          period?: string
          reserved_micros?: number
          settled_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "parent_explanation_spend_model_fkey"
            columns: ["model"]
            isOneToOne: false
            referencedRelation: "parent_explanation_prices"
            referencedColumns: ["model"]
          },
        ]
      }
      parent_explanations: {
        Row: {
          child_id: string
          context: string
          explanation: Json | null
          item_id: string
          lease_token: string
          lease_until: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          context: string
          explanation?: Json | null
          item_id: string
          lease_token: string
          lease_until: string
          parent_id: string
        }
        Update: {
          child_id?: string
          context?: string
          explanation?: Json | null
          item_id?: string
          lease_token?: string
          lease_until?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "parent_explanations_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "parent_explanations_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "scan_marking_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "parent_explanations_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      parent_pins: {
        Row: {
          created_at: string
          failed_attempts: number
          locked_until: string | null
          parent_id: string
          pin_hash: string
          reset_failed_attempts: number
          reset_locked_until: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          failed_attempts?: number
          locked_until?: string | null
          parent_id: string
          pin_hash: string
          reset_failed_attempts?: number
          reset_locked_until?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          failed_attempts?: number
          locked_until?: string | null
          parent_id?: string
          pin_hash?: string
          reset_failed_attempts?: number
          reset_locked_until?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "parent_pins_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      parents: {
        Row: {
          created_at: string
          deletion_requested_at: string | null
          email: string
          id: string
          name: string
          phone: string | null
          postal: string | null
          source: NonNullable<Json>
          time_zone: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deletion_requested_at?: string | null
          email: string
          id: string
          name: string
          phone?: string | null
          postal?: string | null
          source?: NonNullable<Json>
          time_zone?: string | null
        }
        Update: {
          created_at?: string
          deletion_requested_at?: string | null
          email?: string
          id?: string
          name?: string
          phone?: string | null
          postal?: string | null
          source?: NonNullable<Json>
          time_zone?: string | null
        }
        Relationships: []
      }
      plan_cancel_alerts: {
        Row: {
          claimed_at: string
          operation_id: string
          state: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          operation_id: string
          state: string
        }
        Update: {
          claimed_at?: string
          operation_id?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_cancel_alerts_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: true
            referencedRelation: "plan_control_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_checkout_terms: {
        Row: {
          card_setup_id: string
          created_at: string
          currency: string
          ends_at: string | null
          monthly_cents: number
          plan_window: string
          session_id: string
        }
        ComputedFields: never
        Insert: {
          card_setup_id: string
          created_at?: string
          currency?: string
          ends_at?: string | null
          monthly_cents: number
          plan_window: string
          session_id: string
        }
        Update: {
          card_setup_id?: string
          created_at?: string
          currency?: string
          ends_at?: string | null
          monthly_cents?: number
          plan_window?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_checkout_terms_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_control_operations: {
        Row: {
          allowance_year: number | null
          card_setup_id: string
          child_id: string
          created_at: string
          deletion_closed_at: string | null
          finished_at: string | null
          id: string
          kind: string
          mailing_retired_at: string | null
          parent_id: string
          quote: NonNullable<Json>
          state: string
          target_number: number | null
          token: string
          weeks: number
        }
        ComputedFields: never
        Insert: {
          allowance_year?: number | null
          card_setup_id: string
          child_id: string
          created_at?: string
          deletion_closed_at?: string | null
          finished_at?: string | null
          id?: string
          kind: string
          mailing_retired_at?: string | null
          parent_id: string
          quote?: NonNullable<Json>
          state?: string
          target_number?: number | null
          token: string
          weeks?: number
        }
        Update: {
          allowance_year?: number | null
          card_setup_id?: string
          child_id?: string
          created_at?: string
          deletion_closed_at?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          mailing_retired_at?: string | null
          parent_id?: string
          quote?: NonNullable<Json>
          state?: string
          target_number?: number | null
          token?: string
          weeks?: number
        }
        Relationships: [
          {
            foreignKeyName: "plan_control_operations_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_control_operations_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_control_operations_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "plan_control_operations_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_starts: {
        Row: {
          before_agreements: boolean
          card_setup_id: string
          claim: string | null
          claimed_at: string | null
          email_attempts: number
          email_claim_token: string | null
          email_claimed_at: string | null
          email_error: string | null
          email_html: string | null
          email_noted_at: string | null
          email_provider_id: string | null
          email_send_status: string | null
          email_sent_at: string | null
          email_state: string
          email_subject: string | null
          email_text: string | null
          email_to: string | null
          ended_by: string | null
          family_terms: boolean
          finished_at: string | null
          first_charge_at: string | null
          generation: number
          monthly_cents: number | null
          notice_agreed_at: string | null
          notice_shown_at: string | null
          notice_version: string | null
          parent_id: string
          payment_method_id: string
          purpose: string
          read_tried_at: string | null
          sent_claim: string | null
          start_key: string
          started_at: string
          state: string
          subscription_id: string | null
          team_alert_at: string | null
          team_alert_email_id: string | null
          team_alert_error: string | null
          team_alert_state: string | null
          trial_end: string | null
        }
        ComputedFields: never
        Insert: {
          before_agreements?: boolean
          card_setup_id: string
          claim?: string | null
          claimed_at?: string | null
          email_attempts?: number
          email_claim_token?: string | null
          email_claimed_at?: string | null
          email_error?: string | null
          email_html?: string | null
          email_noted_at?: string | null
          email_provider_id?: string | null
          email_send_status?: string | null
          email_sent_at?: string | null
          email_state?: string
          email_subject?: string | null
          email_text?: string | null
          email_to?: string | null
          ended_by?: string | null
          family_terms?: boolean
          finished_at?: string | null
          first_charge_at?: string | null
          generation: number
          monthly_cents?: number | null
          notice_agreed_at?: string | null
          notice_shown_at?: string | null
          notice_version?: string | null
          parent_id: string
          payment_method_id: string
          purpose?: string
          read_tried_at?: string | null
          sent_claim?: string | null
          start_key: string
          started_at?: string
          state?: string
          subscription_id?: string | null
          team_alert_at?: string | null
          team_alert_email_id?: string | null
          team_alert_error?: string | null
          team_alert_state?: string | null
          trial_end?: string | null
        }
        Update: {
          before_agreements?: boolean
          card_setup_id?: string
          claim?: string | null
          claimed_at?: string | null
          email_attempts?: number
          email_claim_token?: string | null
          email_claimed_at?: string | null
          email_error?: string | null
          email_html?: string | null
          email_noted_at?: string | null
          email_provider_id?: string | null
          email_send_status?: string | null
          email_sent_at?: string | null
          email_state?: string
          email_subject?: string | null
          email_text?: string | null
          email_to?: string | null
          ended_by?: string | null
          family_terms?: boolean
          finished_at?: string | null
          first_charge_at?: string | null
          generation?: number
          monthly_cents?: number | null
          notice_agreed_at?: string | null
          notice_shown_at?: string | null
          notice_version?: string | null
          parent_id?: string
          payment_method_id?: string
          purpose?: string
          read_tried_at?: string | null
          sent_claim?: string | null
          start_key?: string
          started_at?: string
          state?: string
          subscription_id?: string | null
          team_alert_at?: string | null
          team_alert_email_id?: string | null
          team_alert_error?: string | null
          team_alert_state?: string | null
          trial_end?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "plan_starts_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_starts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      problems: {
        Row: {
          affects: string | null
          alerted_at: string | null
          area: string
          cause: string | null
          fingerprint: string | null
          first_seen_at: string
          fix: string | null
          fix_url: string | null
          fixed_at: string | null
          held: number
          id: string
          last_seen_at: string
          looked_at: string | null
          owner_id: string | null
          reopened_at: string | null
          reported_by: string | null
          seen: number
          source: string
          status: string
          title: string
          what: string | null
        }
        ComputedFields: never
        Insert: {
          affects?: string | null
          alerted_at?: string | null
          area: string
          cause?: string | null
          fingerprint?: string | null
          first_seen_at?: string
          fix?: string | null
          fix_url?: string | null
          fixed_at?: string | null
          held?: number
          id?: string
          last_seen_at?: string
          looked_at?: string | null
          owner_id?: string | null
          reopened_at?: string | null
          reported_by?: string | null
          seen?: number
          source: string
          status?: string
          title: string
          what?: string | null
        }
        Update: {
          affects?: string | null
          alerted_at?: string | null
          area?: string
          cause?: string | null
          fingerprint?: string | null
          first_seen_at?: string
          fix?: string | null
          fix_url?: string | null
          fixed_at?: string | null
          held?: number
          id?: string
          last_seen_at?: string
          looked_at?: string | null
          owner_id?: string | null
          reopened_at?: string | null
          reported_by?: string | null
          seen?: number
          source?: string
          status?: string
          title?: string
          what?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "problems_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "admin_users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "problems_reported_by_fkey"
            columns: ["reported_by"]
            isOneToOne: false
            referencedRelation: "admin_users"
            referencedColumns: ["user_id"]
          },
        ]
      }
      question_shows: {
        Row: {
          assessment_id: string
          created_at: string
          position: number
          question_id: string
          shown_at: string
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          created_at?: string
          position: number
          question_id: string
          shown_at: string
        }
        Update: {
          assessment_id?: string
          created_at?: string
          position?: number
          question_id?: string
          shown_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_shows_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_accounts: {
        Row: {
          applied_at: number | null
          attempts: string[]
          code: string | null
          first_actual: boolean
          first_invoice: string | null
          first_paid_at: number | null
          first_payment_at: number | null
          had_paid: boolean
          history_blocked: boolean
          history_complete: boolean
          id: string
          parent_id: string | null
          referrer: string | null
          risk_checked_at: string
          signup_start_key: string | null
        }
        ComputedFields: never
        Insert: {
          applied_at?: number | null
          attempts?: string[]
          code?: string | null
          first_actual?: boolean
          first_invoice?: string | null
          first_paid_at?: number | null
          first_payment_at?: number | null
          had_paid?: boolean
          history_blocked?: boolean
          history_complete?: boolean
          id?: string
          parent_id?: string | null
          referrer?: string | null
          risk_checked_at?: string
          signup_start_key?: string | null
        }
        Update: {
          applied_at?: number | null
          attempts?: string[]
          code?: string | null
          first_actual?: boolean
          first_invoice?: string | null
          first_paid_at?: number | null
          first_payment_at?: number | null
          had_paid?: boolean
          history_blocked?: boolean
          history_complete?: boolean
          id?: string
          parent_id?: string | null
          referrer?: string | null
          risk_checked_at?: string
          signup_start_key?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_accounts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_accounts_referrer_fkey"
            columns: ["referrer"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_corrections: {
        Row: {
          account_id: string
          actor: string | null
          after_id: string
          applied_at: string | null
          before_id: string | null
          created_at: string
          id: string
          preview: NonNullable<Json>
          reason: string
          revision: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          account_id: string
          actor?: string | null
          after_id: string
          applied_at?: string | null
          before_id?: string | null
          created_at?: string
          id?: string
          preview: NonNullable<Json>
          reason: string
          revision: NonNullable<Json>
        }
        Update: {
          account_id?: string
          actor?: string | null
          after_id?: string
          applied_at?: string | null
          before_id?: string | null
          created_at?: string
          id?: string
          preview?: NonNullable<Json>
          reason?: string
          revision?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "referral_corrections_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_corrections_after_id_fkey"
            columns: ["after_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_corrections_before_id_fkey"
            columns: ["before_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_customers: {
        Row: {
          account_id: string
          checked_at: string
          child_id: string | null
          customer: string
          tried_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          checked_at?: string
          child_id?: string | null
          customer: string
          tried_at?: string
        }
        Update: {
          account_id?: string
          checked_at?: string
          child_id?: string | null
          customer?: string
          tried_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_customers_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_customers_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_entitlements: {
        Row: {
          child_id: string | null
          id: string
          reward_id: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          child_id?: string | null
          id?: string
          reward_id: string
          used_at?: string | null
        }
        Update: {
          child_id?: string | null
          id?: string
          reward_id?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_entitlements_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_entitlements_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "referral_rewards"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_invoice_risk: {
        Row: {
          account_id: string
          invoice: string
          read_order: number
          risk: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          invoice: string
          read_order: number
          risk: string
        }
        Update: {
          account_id?: string
          invoice?: string
          read_order?: number
          risk?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_invoice_risk_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_operations: {
        Row: {
          cents: number
          checked_at: string
          child_id: string | null
          coupon: string
          created_at: string
          customer: string | null
          entitlement_id: string
          id: string
          invoice: string | null
          parent_id: string | null
          product: string
          start_key: string | null
          state: string
          subscription: string | null
          referral_operation_json: Json | null
        }
        ComputedFields: "referral_operation_json"
        Insert: {
          cents: number
          checked_at?: string
          child_id?: string | null
          coupon: string
          created_at?: string
          customer?: string | null
          entitlement_id: string
          id?: string
          invoice?: string | null
          parent_id?: string | null
          product: string
          start_key?: string | null
          state?: string
          subscription?: string | null
        }
        Update: {
          cents?: number
          checked_at?: string
          child_id?: string | null
          coupon?: string
          created_at?: string
          customer?: string | null
          entitlement_id?: string
          id?: string
          invoice?: string | null
          parent_id?: string | null
          product?: string
          start_key?: string | null
          state?: string
          subscription?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_operations_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_operations_entitlement_id_fkey"
            columns: ["entitlement_id"]
            isOneToOne: false
            referencedRelation: "referral_entitlements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_operations_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_rewards: {
        Row: {
          account_id: string
          email_copy: Json | null
          email_id: string | null
          email_state: string | null
          email_to: string | null
          email_token: string | null
          email_tried_at: string
          id: string
          kind: string
          position: number
          revoked_invoice: string | null
          risk: string
          risk_revision: number
          source_id: string
          started_at: string | null
        }
        ComputedFields: never
        Insert: {
          account_id: string
          email_copy?: Json | null
          email_id?: string | null
          email_state?: string | null
          email_to?: string | null
          email_token?: string | null
          email_tried_at?: string
          id?: string
          kind: string
          position?: never
          revoked_invoice?: string | null
          risk?: string
          risk_revision?: number
          source_id: string
          started_at?: string | null
        }
        Update: {
          account_id?: string
          email_copy?: Json | null
          email_id?: string | null
          email_state?: string | null
          email_to?: string | null
          email_token?: string | null
          email_tried_at?: string
          id?: string
          kind?: string
          position?: never
          revoked_invoice?: string | null
          risk?: string
          risk_revision?: number
          source_id?: string
          started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_rewards_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_rewards_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "referral_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_start_choices: {
        Row: {
          cents: number
          customer: string
          operation_id: string | null
          parent_id: string | null
          start_key: string
        }
        ComputedFields: never
        Insert: {
          cents: number
          customer: string
          operation_id?: string | null
          parent_id?: string | null
          start_key: string
        }
        Update: {
          cents?: number
          customer?: string
          operation_id?: string | null
          parent_id?: string | null
          start_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_start_choices_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "referral_operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_start_choices_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      report_call_bookings: {
        Row: {
          booking_hash: string
          report_key: string
        }
        ComputedFields: never
        Insert: {
          booking_hash: string
          report_key: string
        }
        Update: {
          booking_hash?: string
          report_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_call_bookings_report_key_fkey"
            columns: ["report_key"]
            isOneToOne: false
            referencedRelation: "report_event_keys"
            referencedColumns: ["report_key"]
          },
        ]
      }
      report_checkout_acceptance: {
        Row: {
          accepted_at: string
          attempt_id: string
          card_setup_id: string
          child_id: string
          finalized_at: string | null
          id: string
          payment_method_id: string
          plan_inputs_hash: string
          report_key: string
          session_id: string
          voided_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          attempt_id: string
          card_setup_id: string
          child_id: string
          finalized_at?: string | null
          id?: string
          payment_method_id: string
          plan_inputs_hash: string
          report_key: string
          session_id: string
          voided_at?: string | null
        }
        Update: {
          accepted_at?: string
          attempt_id?: string
          card_setup_id?: string
          child_id?: string
          finalized_at?: string | null
          id?: string
          payment_method_id?: string
          plan_inputs_hash?: string
          report_key?: string
          session_id?: string
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "report_checkout_acceptance_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_checkout_acceptance_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_checkout_acceptance_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: true
            referencedRelation: "report_checkout_sessions"
            referencedColumns: ["session_id"]
          },
        ]
      }
      report_checkout_sessions: {
        Row: {
          card_setup_id: string
          created_at: string
          refused_payment_method_id: string | null
          report_key: string
          session_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          card_setup_id: string
          created_at?: string
          refused_payment_method_id?: string | null
          report_key: string
          session_id: string
          version: string
        }
        Update: {
          card_setup_id?: string
          created_at?: string
          refused_payment_method_id?: string | null
          report_key?: string
          session_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_checkout_sessions_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
        ]
      }
      report_event_keys: {
        Row: {
          attempt_id: string
          report_key: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          report_key?: string
        }
        Update: {
          attempt_id?: string
          report_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_event_keys_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: true
            referencedRelation: "assessment_v2_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      report_events: {
        Row: {
          created_at: string
          event: string
          id: number
          modifiers: string[]
          report_key: string
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event: string
          id?: never
          modifiers: string[]
          report_key: string
          status: string
        }
        Update: {
          created_at?: string
          event?: string
          id?: never
          modifiers?: string[]
          report_key?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_events_report_key_fkey"
            columns: ["report_key"]
            isOneToOne: false
            referencedRelation: "report_event_keys"
            referencedColumns: ["report_key"]
          },
        ]
      }
      report_retries: {
        Row: {
          alert_email_id: string | null
          alert_error: string | null
          assessment_id: string
          attempts: number
          created_at: string
          gave_up_at: string | null
          last_attempt_at: string | null
          last_email: boolean | null
          next_at: string
        }
        ComputedFields: never
        Insert: {
          alert_email_id?: string | null
          alert_error?: string | null
          assessment_id: string
          attempts?: number
          created_at?: string
          gave_up_at?: string | null
          last_attempt_at?: string | null
          last_email?: boolean | null
          next_at?: string
        }
        Update: {
          alert_email_id?: string | null
          alert_error?: string | null
          assessment_id?: string
          attempts?: number
          created_at?: string
          gave_up_at?: string | null
          last_attempt_at?: string | null
          last_email?: boolean | null
          next_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_retries_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: true
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
        ]
      }
      report_workbook_preview_admissions: {
        Row: {
          attempt_id: string
          id: string
          parent_id: string
          queued_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          id?: string
          parent_id: string
          queued_at?: string
        }
        Update: {
          attempt_id?: string
          id?: string
          parent_id?: string
          queued_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_workbook_preview_admissions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      report_workbook_previews: {
        Row: {
          attempt_id: string
          child_id: string
          claimed_at: string | null
          failed_at: string | null
          id: string
          images: Json | null
          input_key: string
          parent_id: string
          queued_at: string
          superseded_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          child_id: string
          claimed_at?: string | null
          failed_at?: string | null
          id?: string
          images?: Json | null
          input_key: string
          parent_id: string
          queued_at?: string
          superseded_at?: string | null
        }
        Update: {
          attempt_id?: string
          child_id?: string
          claimed_at?: string | null
          failed_at?: string | null
          id?: string
          images?: Json | null
          input_key?: string
          parent_id?: string
          queued_at?: string
          superseded_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "report_workbook_previews_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "assessment_v2_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_workbook_previews_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
        ]
      }
      reports: {
        Row: {
          alert_error: string | null
          alerted_at: string | null
          assessment_id: string
          child_id: string
          created_at: string
          email_clicks: number
          email_error: string | null
          email_first_clicked_at: string | null
          email_id: string | null
          email_last_clicked_at: string | null
          emailed_at: string | null
          id: string
          minutes: number
          model: NonNullable<Json>
          parent_id: string
          questions: number
          unsubscribe_hash: string | null
        }
        ComputedFields: never
        Insert: {
          alert_error?: string | null
          alerted_at?: string | null
          assessment_id: string
          child_id: string
          created_at?: string
          email_clicks?: number
          email_error?: string | null
          email_first_clicked_at?: string | null
          email_id?: string | null
          email_last_clicked_at?: string | null
          emailed_at?: string | null
          id?: string
          minutes: number
          model: NonNullable<Json>
          parent_id: string
          questions: number
          unsubscribe_hash?: string | null
        }
        Update: {
          alert_error?: string | null
          alerted_at?: string | null
          assessment_id?: string
          child_id?: string
          created_at?: string
          email_clicks?: number
          email_error?: string | null
          email_first_clicked_at?: string | null
          email_id?: string | null
          email_last_clicked_at?: string | null
          emailed_at?: string | null
          id?: string
          minutes?: number
          model?: NonNullable<Json>
          parent_id?: string
          questions?: number
          unsubscribe_hash?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: true
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_calibrations: {
        Row: {
          attempts: number
          created_at: string
          finished_at: string | null
          lease_token: string
          lease_until: string
          parent_id: string
          photo_id: string
          printed_revision: string
          result: Json | null
          state: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          finished_at?: string | null
          lease_token: string
          lease_until: string
          parent_id: string
          photo_id: string
          printed_revision: string
          result?: Json | null
          state: string
        }
        Update: {
          attempts?: number
          created_at?: string
          finished_at?: string | null
          lease_token?: string
          lease_until?: string
          parent_id?: string
          photo_id?: string
          printed_revision?: string
          result?: Json | null
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_calibration_photo"
            columns: ["photo_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "scan_photos"
            referencedColumns: ["id", "parent_id"]
          },
        ]
      }
      scan_limits: {
        Row: {
          active_jobs: number
          concurrent_uploads: number
          decoded_pixels: number
          family_bytes: number
          input_bytes: number
          output_bytes: number
          per_day: number
          per_ten_minutes: number
          queued_jobs: number
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          active_jobs?: number
          concurrent_uploads?: number
          decoded_pixels?: number
          family_bytes?: number
          input_bytes?: number
          output_bytes?: number
          per_day?: number
          per_ten_minutes?: number
          queued_jobs?: number
          singleton?: boolean
        }
        Update: {
          active_jobs?: number
          concurrent_uploads?: number
          decoded_pixels?: number
          family_bytes?: number
          input_bytes?: number
          output_bytes?: number
          per_day?: number
          per_ten_minutes?: number
          queued_jobs?: number
          singleton?: boolean
        }
        Relationships: []
      }
      scan_link_emails: {
        Row: {
          child_id: string
          created_at: string
          email_id: string | null
          error: string | null
          id: string
          parent_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          email_id?: string | null
          error?: string | null
          id?: string
          parent_id: string
          status?: string
        }
        Update: {
          child_id?: string
          created_at?: string
          email_id?: string | null
          error?: string | null
          id?: string
          parent_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_link_emails_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_link_emails_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_look_alike_index_runs: {
        Row: {
          printed_revision: string
          retry_after: string | null
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          printed_revision: string
          retry_after?: string | null
          workbook_id: string
        }
        Update: {
          printed_revision?: string
          retry_after?: string | null
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_look_alike_index_runs_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_manual_reviews: {
        Row: {
          dismissed_at: string | null
          dismissed_by: string | null
          mark_after_placement: boolean
          parent_id: string
          photo_id: string
          placed_at: string | null
          placed_by: string | null
          requested_at: string | null
          retake_hint: string | null
          until_at: string
        }
        ComputedFields: never
        Insert: {
          dismissed_at?: string | null
          dismissed_by?: string | null
          mark_after_placement?: boolean
          parent_id: string
          photo_id: string
          placed_at?: string | null
          placed_by?: string | null
          requested_at?: string | null
          retake_hint?: string | null
          until_at: string
        }
        Update: {
          dismissed_at?: string | null
          dismissed_by?: string | null
          mark_after_placement?: boolean
          parent_id?: string
          photo_id?: string
          placed_at?: string | null
          placed_by?: string | null
          requested_at?: string | null
          retake_hint?: string | null
          until_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_manual_reviews_photo_id_parent_id_fkey"
            columns: ["photo_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "scan_photos"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_manual_reviews_retake_hint_fkey"
            columns: ["retake_hint"]
            isOneToOne: false
            referencedRelation: "scan_photos"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_mark_changes: {
        Row: {
          actor: string
          admin_id: string | null
          changed_at: string
          child_id: string
          current: NonNullable<Json>
          from_version: number
          id: number
          item_id: string
          parent_id: string
          previous: NonNullable<Json>
          to_version: number
        }
        ComputedFields: never
        Insert: {
          actor?: string
          admin_id?: string | null
          changed_at?: string
          child_id: string
          current: NonNullable<Json>
          from_version: number
          id?: never
          item_id: string
          parent_id: string
          previous: NonNullable<Json>
          to_version: number
        }
        Update: {
          actor?: string
          admin_id?: string | null
          changed_at?: string
          child_id?: string
          current?: NonNullable<Json>
          from_version?: number
          id?: never
          item_id?: string
          parent_id?: string
          previous?: NonNullable<Json>
          to_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "scan_mark_changes_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_mark_changes_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "scan_marking_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_mark_changes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_marking_cursor: {
        Row: {
          after_id: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          after_id?: string | null
          singleton?: boolean
        }
        Update: {
          after_id?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      scan_marking_dispatches: {
        Row: {
          attempt: number
          child_id: string
          clean_failure: string | null
          id: string
          parent_id: string
          photo_id: string
        }
        ComputedFields: never
        Insert: {
          attempt: number
          child_id: string
          clean_failure?: string | null
          id: string
          parent_id: string
          photo_id: string
        }
        Update: {
          attempt?: number
          child_id?: string
          clean_failure?: string | null
          id?: string
          parent_id?: string
          photo_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_dispatches_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_marking_dispatches_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "scan_marking_spend"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_marking_dispatches_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_marking_dispatches_photo_id_fkey"
            columns: ["photo_id"]
            isOneToOne: false
            referencedRelation: "scan_marking_jobs"
            referencedColumns: ["photo_id"]
          },
        ]
      }
      scan_marking_evaluation_attempts: {
        Row: {
          attempt_hash: string
          dispatch_id: string
          endpoint: string
          evidence_hash: string
          pixels: number
          run_hash: string
        }
        ComputedFields: never
        Insert: {
          attempt_hash: string
          dispatch_id: string
          endpoint: string
          evidence_hash: string
          pixels: number
          run_hash: string
        }
        Update: {
          attempt_hash?: string
          dispatch_id?: string
          endpoint?: string
          evidence_hash?: string
          pixels?: number
          run_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_evaluation_attempts_dispatch_id_fkey"
            columns: ["dispatch_id"]
            isOneToOne: true
            referencedRelation: "scan_marking_spend"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_marking_evaluation_attempts_run_hash_fkey"
            columns: ["run_hash"]
            isOneToOne: false
            referencedRelation: "scan_marking_evaluations"
            referencedColumns: ["run_hash"]
          },
        ]
      }
      scan_marking_evaluation_deferrals: {
        Row: {
          attempt_hash: string
          dispatch_id: string
          policy: string
          received_at_ms: number
          recorded_at: string
          response: NonNullable<Json>
          run_hash: string
        }
        ComputedFields: never
        Insert: {
          attempt_hash: string
          dispatch_id: string
          policy: string
          received_at_ms: number
          recorded_at?: string
          response: NonNullable<Json>
          run_hash: string
        }
        Update: {
          attempt_hash?: string
          dispatch_id?: string
          policy?: string
          received_at_ms?: number
          recorded_at?: string
          response?: NonNullable<Json>
          run_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_evaluation_deferrals_attempt_hash_fkey"
            columns: ["attempt_hash"]
            isOneToOne: true
            referencedRelation: "scan_marking_evaluation_attempts"
            referencedColumns: ["attempt_hash"]
          },
          {
            foreignKeyName: "scan_marking_evaluation_deferrals_dispatch_id_fkey"
            columns: ["dispatch_id"]
            isOneToOne: true
            referencedRelation: "scan_marking_evaluation_attempts"
            referencedColumns: ["dispatch_id"]
          },
          {
            foreignKeyName: "scan_marking_evaluation_deferrals_run_hash_fkey"
            columns: ["run_hash"]
            isOneToOne: false
            referencedRelation: "scan_marking_evaluations"
            referencedColumns: ["run_hash"]
          },
        ]
      }
      scan_marking_evaluation_prices: {
        Row: {
          enabled: boolean
          endpoint: string
          evidence: string
          evidence_hash: string
          max_pixels: number
          maximum_micros: number
          model: string
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          endpoint: string
          evidence: string
          evidence_hash: string
          max_pixels: number
          maximum_micros: number
          model: string
          verified_at: string
        }
        Update: {
          enabled?: boolean
          endpoint?: string
          evidence?: string
          evidence_hash?: string
          max_pixels?: number
          maximum_micros?: number
          model?: string
          verified_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_evaluation_prices_model_fkey"
            columns: ["model"]
            isOneToOne: false
            referencedRelation: "scan_marking_prices"
            referencedColumns: ["model"]
          },
        ]
      }
      scan_marking_evaluation_resolutions: {
        Row: {
          actor: string
          amount_micros: number
          attempt_hash: string
          dispatch_id: string
          endpoint: string
          evidence: NonNullable<Json>
          evidence_hash: string
          maximum_micros: number
          model: string
          outcome: string
          period: string
          pixels: number
          recorded_at: string
          reserved_micros: number
          run_hash: string
          run_maximum_micros: number
        }
        ComputedFields: never
        Insert: {
          actor: string
          amount_micros: number
          attempt_hash: string
          dispatch_id: string
          endpoint: string
          evidence: NonNullable<Json>
          evidence_hash: string
          maximum_micros: number
          model: string
          outcome: string
          period: string
          pixels: number
          recorded_at?: string
          reserved_micros: number
          run_hash: string
          run_maximum_micros: number
        }
        Update: {
          actor?: string
          amount_micros?: number
          attempt_hash?: string
          dispatch_id?: string
          endpoint?: string
          evidence?: NonNullable<Json>
          evidence_hash?: string
          maximum_micros?: number
          model?: string
          outcome?: string
          period?: string
          pixels?: number
          recorded_at?: string
          reserved_micros?: number
          run_hash?: string
          run_maximum_micros?: number
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_evaluation_resol_model_endpoint_evidence_hash_fkey"
            columns: ["model", "endpoint", "evidence_hash"]
            isOneToOne: false
            referencedRelation: "scan_marking_evaluation_prices"
            referencedColumns: ["model", "endpoint", "evidence_hash"]
          },
          {
            foreignKeyName: "scan_marking_evaluation_resolutions_attempt_hash_fkey"
            columns: ["attempt_hash"]
            isOneToOne: true
            referencedRelation: "scan_marking_evaluation_attempts"
            referencedColumns: ["attempt_hash"]
          },
          {
            foreignKeyName: "scan_marking_evaluation_resolutions_dispatch_id_fkey"
            columns: ["dispatch_id"]
            isOneToOne: true
            referencedRelation: "scan_marking_evaluation_attempts"
            referencedColumns: ["dispatch_id"]
          },
          {
            foreignKeyName: "scan_marking_evaluation_resolutions_run_hash_fkey"
            columns: ["run_hash"]
            isOneToOne: false
            referencedRelation: "scan_marking_evaluations"
            referencedColumns: ["run_hash"]
          },
        ]
      }
      scan_marking_evaluations: {
        Row: {
          maximum_micros: number
          run_hash: string
        }
        ComputedFields: never
        Insert: {
          maximum_micros: number
          run_hash: string
        }
        Update: {
          maximum_micros?: number
          run_hash?: string
        }
        Relationships: []
      }
      scan_marking_items: {
        Row: {
          child_id: string
          event_id: string | null
          evidence_at: string
          expected: NonNullable<Json>
          id: string
          item_id: string
          model: string | null
          observation: NonNullable<Json>
          original_event: Json | null
          owner_photo: string | null
          page_id: string
          parent_id: string
          printed_revision: string
          prompt: string | null
          result_version: number
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          event_id?: string | null
          evidence_at?: string
          expected: NonNullable<Json>
          id?: string
          item_id: string
          model?: string | null
          observation: NonNullable<Json>
          original_event?: Json | null
          owner_photo?: string | null
          page_id: string
          parent_id: string
          printed_revision: string
          prompt?: string | null
          result_version?: number
          workbook_id: string
        }
        Update: {
          child_id?: string
          event_id?: string | null
          evidence_at?: string
          expected?: NonNullable<Json>
          id?: string
          item_id?: string
          model?: string | null
          observation?: NonNullable<Json>
          original_event?: Json | null
          owner_photo?: string | null
          page_id?: string
          parent_id?: string
          printed_revision?: string
          prompt?: string | null
          result_version?: number
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_items_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_marking_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "learning_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_marking_items_page_id_workbook_id_parent_id_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "scan_marking_items_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_marking_jobs: {
        Row: {
          blocked_reason: string | null
          child_id: string
          created_at: string
          deferrals: number
          dispatches: number
          escalation: Json | null
          extraction: Json | null
          frame_hash: string
          item_versions: NonNullable<Json>
          lease_token: string | null
          lease_until: string | null
          model: string | null
          page_id: string
          parent_id: string
          pending_time_log: Json | null
          photo_id: string
          printed_revision: string
          prompt: string | null
          state: string
          time_log_retry_at: string | null
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          blocked_reason?: string | null
          child_id: string
          created_at?: string
          deferrals?: number
          dispatches?: number
          escalation?: Json | null
          extraction?: Json | null
          frame_hash: string
          item_versions?: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          model?: string | null
          page_id: string
          parent_id: string
          pending_time_log?: Json | null
          photo_id: string
          printed_revision: string
          prompt?: string | null
          state?: string
          time_log_retry_at?: string | null
          workbook_id: string
        }
        Update: {
          blocked_reason?: string | null
          child_id?: string
          created_at?: string
          deferrals?: number
          dispatches?: number
          escalation?: Json | null
          extraction?: Json | null
          frame_hash?: string
          item_versions?: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          model?: string | null
          page_id?: string
          parent_id?: string
          pending_time_log?: Json | null
          photo_id?: string
          printed_revision?: string
          prompt?: string | null
          state?: string
          time_log_retry_at?: string | null
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_jobs_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_marking_jobs_page_id_workbook_id_parent_id_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "scan_marking_jobs_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_marking_jobs_photo_id_fkey"
            columns: ["photo_id"]
            isOneToOne: true
            referencedRelation: "scan_photos"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_marking_prices: {
        Row: {
          enabled: boolean
          evidence: string | null
          max_pixels: number
          max_tokens: number
          maximum_micros: number | null
          model: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          evidence?: string | null
          max_pixels?: number
          max_tokens?: number
          maximum_micros?: number | null
          model: string
          verified_at?: string | null
        }
        Update: {
          enabled?: boolean
          evidence?: string | null
          max_pixels?: number
          max_tokens?: number
          maximum_micros?: number | null
          model?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      scan_marking_queue_cursor: {
        Row: {
          after_id: string | null
          after_sent_at: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          after_id?: string | null
          after_sent_at?: string | null
          singleton?: boolean
        }
        Update: {
          after_id?: string | null
          after_sent_at?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      scan_marking_revisions: {
        Row: {
          child_id: string
          parent_id: string
          profile_revision: number
          revision: number
          sheet_results_revision: number
        }
        ComputedFields: never
        Insert: {
          child_id: string
          parent_id: string
          profile_revision?: number
          revision?: number
          sheet_results_revision?: number
        }
        Update: {
          child_id?: string
          parent_id?: string
          profile_revision?: number
          revision?: number
          sheet_results_revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_revisions_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_marking_revisions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_marking_spend: {
        Row: {
          charged_micros: number | null
          created_at: string
          credit_retry_at: string | null
          id: string
          model: string
          period: string
          reserved_micros: number
          settled_at: string | null
        }
        ComputedFields: never
        Insert: {
          charged_micros?: number | null
          created_at?: string
          credit_retry_at?: string | null
          id?: string
          model: string
          period: string
          reserved_micros: number
          settled_at?: string | null
        }
        Update: {
          charged_micros?: number | null
          created_at?: string
          credit_retry_at?: string | null
          id?: string
          model?: string
          period?: string
          reserved_micros?: number
          settled_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scan_marking_spend_model_fkey"
            columns: ["model"]
            isOneToOne: false
            referencedRelation: "scan_marking_prices"
            referencedColumns: ["model"]
          },
        ]
      }
      scan_page_look_alikes: {
        Row: {
          comparison_key: string
          look_alike_ids: string[]
          page_id: string
          printed_revision: string
        }
        ComputedFields: never
        Insert: {
          comparison_key: string
          look_alike_ids: string[]
          page_id: string
          printed_revision: string
        }
        Update: {
          comparison_key?: string
          look_alike_ids?: string[]
          page_id?: string
          printed_revision?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_page_look_alikes_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: true
            referencedRelation: "workbook_pages"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_photo_notices: {
        Row: {
          acknowledged_at: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string
          parent_id: string
        }
        Update: {
          acknowledged_at?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_photo_notices_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_photos: {
        Row: {
          child_id: string
          created_at: string
          expires_at: string
          height: number | null
          id: string
          lease_until: string
          page_id: string | null
          parent_id: string
          photo_check: Json | null
          printed_revision: string | null
          reject_reason: string | null
          reserved_bytes: number
          retake_of: string | null
          send_after: string | null
          send_undone_at: string | null
          sent_at: string | null
          state: string
          stored_bytes: number
          terminal_at: string | null
          timeout_refunds: number
          width: number | null
          workbook_id: string | null
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          expires_at?: string
          height?: number | null
          id: string
          lease_until?: string
          page_id?: string | null
          parent_id: string
          photo_check?: Json | null
          printed_revision?: string | null
          reject_reason?: string | null
          reserved_bytes: number
          retake_of?: string | null
          send_after?: string | null
          send_undone_at?: string | null
          sent_at?: string | null
          state?: string
          stored_bytes?: number
          terminal_at?: string | null
          timeout_refunds?: number
          width?: number | null
          workbook_id?: string | null
        }
        Update: {
          child_id?: string
          created_at?: string
          expires_at?: string
          height?: number | null
          id?: string
          lease_until?: string
          page_id?: string | null
          parent_id?: string
          photo_check?: Json | null
          printed_revision?: string | null
          reject_reason?: string | null
          reserved_bytes?: number
          retake_of?: string | null
          send_after?: string | null
          send_undone_at?: string | null
          sent_at?: string | null
          state?: string
          stored_bytes?: number
          terminal_at?: string | null
          timeout_refunds?: number
          width?: number | null
          workbook_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scan_child_family"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "scan_page_family"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "scan_photos_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_team_email_days: {
        Row: {
          claimed_at: string
          day: string
          email_id: string | null
          error: string | null
          state: string
          updated_at: string
          waiting: number
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          day: string
          email_id?: string | null
          error?: string | null
          state?: string
          updated_at?: string
          waiting: number
        }
        Update: {
          claimed_at?: string
          day?: string
          email_id?: string | null
          error?: string | null
          state?: string
          updated_at?: string
          waiting?: number
        }
        Relationships: []
      }
      scan_time_log_queue_cursor: {
        Row: {
          after_photo_id: string | null
          after_retry_at: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          after_photo_id?: string | null
          after_retry_at?: string | null
          singleton?: boolean
        }
        Update: {
          after_photo_id?: string | null
          after_retry_at?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      sheet_help_notices: {
        Row: {
          child_id: string
          created_at: string
          email_due_at: string
          email_first_attempt_at: string | null
          email_state: string
          id: string
          page_number: number
          parent_id: string
          provider_email_id: string | null
          question_number: number
          sheet_id: string
          skill: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          email_due_at?: string
          email_first_attempt_at?: string | null
          email_state?: string
          id?: string
          page_number: number
          parent_id: string
          provider_email_id?: string | null
          question_number: number
          sheet_id: string
          skill: string
          workbook_id: string
        }
        Update: {
          child_id?: string
          created_at?: string
          email_due_at?: string
          email_first_attempt_at?: string | null
          email_state?: string
          id?: string
          page_number?: number
          parent_id?: string
          provider_email_id?: string | null
          question_number?: number
          sheet_id?: string
          skill?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sheet_help_notices_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "sheet_help_notices_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sheet_help_notices_workbook_id_child_id_fkey"
            columns: ["workbook_id", "child_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "child_id"]
          },
        ]
      }
      sign_in_links: {
        Row: {
          child_id: string
          created_at: string
          expires_at: string
          id: string
          parent_id: string
          token_hash: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          expires_at: string
          id?: string
          parent_id: string
          token_hash: string
          used_at?: string | null
        }
        Update: {
          child_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          parent_id?: string
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sign_in_links_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sign_in_links_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      signup_heard: {
        Row: {
          channel: string
          created_at: string
          detail: string | null
          id: number
          ref: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          created_at?: string
          detail?: string | null
          id?: never
          ref: string
        }
        Update: {
          channel?: string
          created_at?: string
          detail?: string | null
          id?: never
          ref?: string
        }
        Relationships: [
          {
            foreignKeyName: "signup_heard_ref_fkey"
            columns: ["ref"]
            isOneToOne: false
            referencedRelation: "signups"
            referencedColumns: ["ref"]
          },
        ]
      }
      signups: {
        Row: {
          age: number | null
          booking_customer_id: string | null
          booking_state: string | null
          created_at: string
          curriculum: string | null
          email: string
          grade: number | null
          id: number
          name: string
          plan: string
          postal: string
          price: number
          ref: string | null
          source: NonNullable<Json>
          status: string
          subject: string
        }
        ComputedFields: never
        Insert: {
          age?: number | null
          booking_customer_id?: string | null
          booking_state?: string | null
          created_at?: string
          curriculum?: string | null
          email: string
          grade?: number | null
          id?: never
          name: string
          plan: string
          postal: string
          price: number
          ref?: string | null
          source?: NonNullable<Json>
          status: string
          subject: string
        }
        Update: {
          age?: number | null
          booking_customer_id?: string | null
          booking_state?: string | null
          created_at?: string
          curriculum?: string | null
          email?: string
          grade?: number | null
          id?: never
          name?: string
          plan?: string
          postal?: string
          price?: number
          ref?: string | null
          source?: NonNullable<Json>
          status?: string
          subject?: string
        }
        Relationships: []
      }
      site_hits: {
        Row: {
          browser: string | null
          country: string | null
          device: string | null
          hit_at: string
          id: number
          is_landing: boolean
          path: string
          referrer_host: string | null
          region: string | null
          utm_campaign: string | null
          utm_medium: string | null
          utm_source: string | null
          visit_id: string
        }
        ComputedFields: never
        Insert: {
          browser?: string | null
          country?: string | null
          device?: string | null
          hit_at?: string
          id?: never
          is_landing?: boolean
          path: string
          referrer_host?: string | null
          region?: string | null
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          visit_id: string
        }
        Update: {
          browser?: string | null
          country?: string | null
          device?: string | null
          hit_at?: string
          id?: never
          is_landing?: boolean
          path?: string
          referrer_host?: string | null
          region?: string | null
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          visit_id?: string
        }
        Relationships: []
      }
      skill_state_history: {
        Row: {
          changed_at: string
          child_id: string
          evidence_at: string | null
          evidence_source: string
          id: number
          parent_id: string
          reason: string
          standard: string
          state: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          child_id: string
          evidence_at?: string | null
          evidence_source: string
          id?: never
          parent_id: string
          reason: string
          standard: string
          state: string
        }
        Update: {
          changed_at?: string
          child_id?: string
          evidence_at?: string | null
          evidence_source?: string
          id?: never
          parent_id?: string
          reason?: string
          standard?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "skill_state_history_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "skill_state_history_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      social_accounts: {
        Row: {
          account_id: string
          name: string
          platform: string
          read_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          name: string
          platform: string
          read_at: string
        }
        Update: {
          account_id?: string
          name?: string
          platform?: string
          read_at?: string
        }
        Relationships: []
      }
      social_audience_snapshots: {
        Row: {
          dimension: string
          label: string
          platform: string
          read_at: string
          unit: string
          value: number
        }
        ComputedFields: never
        Insert: {
          dimension: string
          label: string
          platform: string
          read_at: string
          unit: string
          value: number
        }
        Update: {
          dimension?: string
          label?: string
          platform?: string
          read_at?: string
          unit?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "social_audience_snapshots_platform_fkey"
            columns: ["platform"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["platform"]
          },
        ]
      }
      social_daily_snapshots: {
        Row: {
          day: string
          followers: number | null
          followers_gained: number | null
          interactions: number | null
          link_clicks: number | null
          platform: string
          profile_visits: number | null
          raw: NonNullable<Json>
          reach: number | null
          read_at: string
          views: number | null
        }
        ComputedFields: never
        Insert: {
          day: string
          followers?: number | null
          followers_gained?: number | null
          interactions?: number | null
          link_clicks?: number | null
          platform: string
          profile_visits?: number | null
          raw: NonNullable<Json>
          reach?: number | null
          read_at: string
          views?: number | null
        }
        Update: {
          day?: string
          followers?: number | null
          followers_gained?: number | null
          interactions?: number | null
          link_clicks?: number | null
          platform?: string
          profile_visits?: number | null
          raw?: NonNullable<Json>
          reach?: number | null
          read_at?: string
          views?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "social_daily_snapshots_platform_fkey"
            columns: ["platform"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["platform"]
          },
        ]
      }
      social_post_snapshots: {
        Row: {
          comments: number | null
          follows: number | null
          likes: number | null
          platform: string
          post_id: string
          raw: NonNullable<Json>
          reach: number | null
          read_at: string
          saves: number | null
          shares: number | null
          views: number | null
          watch_percent: number | null
          watch_seconds: number | null
        }
        ComputedFields: never
        Insert: {
          comments?: number | null
          follows?: number | null
          likes?: number | null
          platform: string
          post_id: string
          raw: NonNullable<Json>
          reach?: number | null
          read_at: string
          saves?: number | null
          shares?: number | null
          views?: number | null
          watch_percent?: number | null
          watch_seconds?: number | null
        }
        Update: {
          comments?: number | null
          follows?: number | null
          likes?: number | null
          platform?: string
          post_id?: string
          raw?: NonNullable<Json>
          reach?: number | null
          read_at?: string
          saves?: number | null
          shares?: number | null
          views?: number | null
          watch_percent?: number | null
          watch_seconds?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "social_post_snapshots_platform_post_id_fkey"
            columns: ["platform", "post_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["platform", "post_id"]
          },
        ]
      }
      social_posts: {
        Row: {
          caption: string
          format: string
          permalink: string
          platform: string
          post_id: string
          published_at: string
          utm_campaign: string | null
          utm_content: string | null
        }
        ComputedFields: never
        Insert: {
          caption: string
          format: string
          permalink: string
          platform: string
          post_id: string
          published_at: string
          utm_campaign?: string | null
          utm_content?: string | null
        }
        Update: {
          caption?: string
          format?: string
          permalink?: string
          platform?: string
          post_id?: string
          published_at?: string
          utm_campaign?: string | null
          utm_content?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_posts_platform_fkey"
            columns: ["platform"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["platform"]
          },
        ]
      }
      social_refresh_results: {
        Row: {
          message: string | null
          platform: string
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          message?: string | null
          platform: string
          started_at: string
          status: string
        }
        Update: {
          message?: string | null
          platform?: string
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_refresh_results_started_at_fkey"
            columns: ["started_at"]
            isOneToOne: false
            referencedRelation: "social_refreshes"
            referencedColumns: ["started_at"]
          },
        ]
      }
      social_refreshes: {
        Row: {
          started_at: string
        }
        ComputedFields: never
        Insert: {
          started_at: string
        }
        Update: {
          started_at?: string
        }
        Relationships: []
      }
      social_tiktok_tokens: {
        Row: {
          access_expires_at: string
          access_token: string
          business_id: string
          refresh_token: string
        }
        ComputedFields: never
        Insert: {
          access_expires_at: string
          access_token: string
          business_id: string
          refresh_token: string
        }
        Update: {
          access_expires_at?: string
          access_token?: string
          business_id?: string
          refresh_token?: string
        }
        Relationships: []
      }
      team_digest_days: {
        Row: {
          claimed_at: string
          day: string
          email_id: string | null
          error: string | null
          state: string
          updated_at: string
          weekly: boolean
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          day: string
          email_id?: string | null
          error?: string | null
          state?: string
          updated_at?: string
          weekly?: boolean
        }
        Update: {
          claimed_at?: string
          day?: string
          email_id?: string | null
          error?: string | null
          state?: string
          updated_at?: string
          weekly?: boolean
        }
        Relationships: []
      }
      test_accounts: {
        Row: {
          marked_at: string
          marked_by: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          marked_at?: string
          marked_by?: string
          parent_id: string
        }
        Update: {
          marked_at?: string
          marked_by?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "test_accounts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      waitlist_joins: {
        Row: {
          child_id: string
          created_at: string
          id: string
          parent_id: string
          province: string
          report_id: string | null
          v2_attempt_id: string | null
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          id?: string
          parent_id: string
          province: string
          report_id?: string | null
          v2_attempt_id?: string | null
        }
        Update: {
          child_id?: string
          created_at?: string
          id?: string
          parent_id?: string
          province?: string
          report_id?: string | null
          v2_attempt_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_joins_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: true
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_joins_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_joins_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      work_reviews: {
        Row: {
          assessment_id: string
          comment: string
          confidence: string
          created_at: string
          error_type: string
          id: string
          kind: string
          model: string
          parent_id: string
          question_id: string
          score: number
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          comment: string
          confidence: string
          created_at?: string
          error_type: string
          id?: string
          kind: string
          model: string
          parent_id: string
          question_id: string
          score: number
        }
        Update: {
          assessment_id?: string
          comment?: string
          confidence?: string
          created_at?: string
          error_type?: string
          id?: string
          kind?: string
          model?: string
          parent_id?: string
          question_id?: string
          score?: number
        }
        Relationships: [
          {
            foreignKeyName: "work_reviews_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: false
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_reviews_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_audit: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          at: string
          child_id: string
          detail: NonNullable<Json>
          draft_id: string | null
          id: number
          parent_id: string
          run_id: string | null
          workbook_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          at?: string
          child_id: string
          detail?: NonNullable<Json>
          draft_id?: string | null
          id?: never
          parent_id: string
          run_id?: string | null
          workbook_id?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          at?: string
          child_id?: string
          detail?: NonNullable<Json>
          draft_id?: string | null
          id?: never
          parent_id?: string
          run_id?: string | null
          workbook_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workbook_audit_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_audit_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_audit_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_audit_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_audit_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_book1_baseline_pending: {
        Row: {
          child_id: string
          created_at: string
          draft_id: string
          parent_id: string
          reason: string
          revision: number
          run_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          draft_id: string
          parent_id: string
          reason: string
          revision: number
          run_id: string
        }
        Update: {
          child_id?: string
          created_at?: string
          draft_id?: string
          parent_id?: string
          reason?: string
          revision?: number
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_book1_baseline_pending_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_pending_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_pending_draft_id_revision_fkey"
            columns: ["draft_id", "revision"]
            isOneToOne: true
            referencedRelation: "workbook_draft_revisions"
            referencedColumns: ["draft_id", "revision"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_pending_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_pending_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_book1_baseline_tries: {
        Row: {
          child_id: string
          draft_id: string
          last_tried_at: string
          parent_id: string
          revision: number
          tries: number
        }
        ComputedFields: never
        Insert: {
          child_id: string
          draft_id: string
          last_tried_at?: string
          parent_id: string
          revision: number
          tries?: number
        }
        Update: {
          child_id?: string
          draft_id?: string
          last_tried_at?: string
          parent_id?: string
          revision?: number
          tries?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_book1_baseline_tries_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_tries_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_tries_draft_id_revision_fkey"
            columns: ["draft_id", "revision"]
            isOneToOne: true
            referencedRelation: "workbook_draft_revisions"
            referencedColumns: ["draft_id", "revision"]
          },
          {
            foreignKeyName: "workbook_book1_baseline_tries_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_book1_baselines: {
        Row: {
          actor_id: string
          boundary_at: string
          child_id: string
          created_at: string
          db_content_hash: string
          db_frame_hash: string
          db_rendering_hash: string
          draft_id: string
          draft_revision: number
          engine: string
          id: string
          initial_activity: NonNullable<Json>
          parent_id: string
          payload: string
          payload_hash: string
          plan_input_hash: string
          planning_kind: string
          print_hash: string
          printed_revision: string
          run_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          boundary_at?: string
          child_id: string
          created_at?: string
          db_content_hash: string
          db_frame_hash: string
          db_rendering_hash: string
          draft_id: string
          draft_revision: number
          engine: string
          id: string
          initial_activity: NonNullable<Json>
          parent_id: string
          payload: string
          payload_hash: string
          plan_input_hash: string
          planning_kind: string
          print_hash: string
          printed_revision: string
          run_id: string
        }
        Update: {
          actor_id?: string
          boundary_at?: string
          child_id?: string
          created_at?: string
          db_content_hash?: string
          db_frame_hash?: string
          db_rendering_hash?: string
          draft_id?: string
          draft_revision?: number
          engine?: string
          id?: string
          initial_activity?: NonNullable<Json>
          parent_id?: string
          payload?: string
          payload_hash?: string
          plan_input_hash?: string
          planning_kind?: string
          print_hash?: string
          printed_revision?: string
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_book1_baselines_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_book1_baselines_draft_id_draft_revision_fkey"
            columns: ["draft_id", "draft_revision"]
            isOneToOne: true
            referencedRelation: "workbook_draft_revisions"
            referencedColumns: ["draft_id", "revision"]
          },
          {
            foreignKeyName: "workbook_book1_baselines_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_book1_baselines_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_book1_baselines_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_comments: {
        Row: {
          actor_email: string
          actor_id: string
          after_value: Json | null
          batch_id: string | null
          before_value: Json | null
          child_id: string
          client_request_key: string | null
          created_at: string
          draft_id: string
          error: string | null
          id: string
          item: Json | null
          note: string
          page_number: number
          parent_id: string
          question_number: number | null
          request_key: string | null
          result_note: string | null
          revision: number
          route: string
          status: string
          x: number
          y: number
        }
        ComputedFields: never
        Insert: {
          actor_email: string
          actor_id: string
          after_value?: Json | null
          batch_id?: string | null
          before_value?: Json | null
          child_id: string
          client_request_key?: string | null
          created_at?: string
          draft_id: string
          error?: string | null
          id?: string
          item?: Json | null
          note: string
          page_number: number
          parent_id: string
          question_number?: number | null
          request_key?: string | null
          result_note?: string | null
          revision: number
          route?: string
          status?: string
          x: number
          y: number
        }
        Update: {
          actor_email?: string
          actor_id?: string
          after_value?: Json | null
          batch_id?: string | null
          before_value?: Json | null
          child_id?: string
          client_request_key?: string | null
          created_at?: string
          draft_id?: string
          error?: string | null
          id?: string
          item?: Json | null
          note?: string
          page_number?: number
          parent_id?: string
          question_number?: number | null
          request_key?: string | null
          result_note?: string | null
          revision?: number
          route?: string
          status?: string
          x?: number
          y?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_comments_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "workbook_edits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_comments_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_comments_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_delivery_corrections: {
        Row: {
          actor_id: string
          audit_id: number
          child_id: string
          delivered_at: string
          id: string
          local_time: string
          number: number
          parent_id: string
          previous_audit_id: number
          previous_delivered_at: string
          reason: string
          recorded_at: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          audit_id: number
          child_id: string
          delivered_at: string
          id: string
          local_time: string
          number: number
          parent_id: string
          previous_audit_id: number
          previous_delivered_at: string
          reason: string
          recorded_at?: string
          workbook_id: string
        }
        Update: {
          actor_id?: string
          audit_id?: number
          child_id?: string
          delivered_at?: string
          id?: string
          local_time?: string
          number?: number
          parent_id?: string
          previous_audit_id?: number
          previous_delivered_at?: string
          reason?: string
          recorded_at?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_delivery_corrections_audit_id_fkey"
            columns: ["audit_id"]
            isOneToOne: true
            referencedRelation: "workbook_audit"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_delivery_corrections_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_delivery_corrections_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_delivery_corrections_previous_audit_id_fkey"
            columns: ["previous_audit_id"]
            isOneToOne: false
            referencedRelation: "workbook_audit"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_delivery_corrections_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: false
            referencedRelation: "workbook_delivery_receipts"
            referencedColumns: ["workbook_id"]
          },
          {
            foreignKeyName: "workbook_delivery_corrections_workbook_id_parent_id_child__fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      workbook_delivery_receipts: {
        Row: {
          actor_id: string
          audit_id: number
          child_id: string
          delivered_at: string
          local_time: string
          number: number
          parent_id: string
          recorded_at: string
          time_zone: string
          workbook_id: string
          zone_override: boolean
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          audit_id: number
          child_id: string
          delivered_at: string
          local_time: string
          number: number
          parent_id: string
          recorded_at?: string
          time_zone: string
          workbook_id: string
          zone_override: boolean
        }
        Update: {
          actor_id?: string
          audit_id?: number
          child_id?: string
          delivered_at?: string
          local_time?: string
          number?: number
          parent_id?: string
          recorded_at?: string
          time_zone?: string
          workbook_id?: string
          zone_override?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "workbook_delivery_receipts_audit_id_fkey"
            columns: ["audit_id"]
            isOneToOne: true
            referencedRelation: "workbook_audit"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_delivery_receipts_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_delivery_receipts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_delivery_receipts_workbook_id_parent_id_child_id__fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      workbook_draft_revisions: {
        Row: {
          by_email: string | null
          by_user: string | null
          child_id: string
          content: Json | null
          created_at: string
          draft_id: string
          kind: string
          note: string | null
          parent_id: string
          render_problems: NonNullable<Json>
          rendering: Json | null
          revision: number
        }
        ComputedFields: never
        Insert: {
          by_email?: string | null
          by_user?: string | null
          child_id: string
          content?: Json | null
          created_at?: string
          draft_id: string
          kind: string
          note?: string | null
          parent_id: string
          render_problems?: NonNullable<Json>
          rendering?: Json | null
          revision: number
        }
        Update: {
          by_email?: string | null
          by_user?: string | null
          child_id?: string
          content?: Json | null
          created_at?: string
          draft_id?: string
          kind?: string
          note?: string | null
          parent_id?: string
          render_problems?: NonNullable<Json>
          rendering?: Json | null
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_draft_revisions_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_draft_revisions_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_draft_revisions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_drafts: {
        Row: {
          child_id: string
          created_at: string
          draft: NonNullable<Json>
          failed: number
          failed_pages: number
          id: string
          levels: number[]
          model: string
          not_checked: number
          number: number
          pages: number
          parent_id: string
          profile_build: string | null
          questions: number
          schema_version: number
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          draft: NonNullable<Json>
          failed: number
          failed_pages: number
          id: string
          levels: number[]
          model: string
          not_checked: number
          number: number
          pages: number
          parent_id: string
          profile_build?: string | null
          questions: number
          schema_version: number
        }
        Update: {
          child_id?: string
          created_at?: string
          draft?: NonNullable<Json>
          failed?: number
          failed_pages?: number
          id?: string
          levels?: number[]
          model?: string
          not_checked?: number
          number?: number
          pages?: number
          parent_id?: string
          profile_build?: string | null
          questions?: number
          schema_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_drafts_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_drafts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_edit_calls: {
        Row: {
          attempt: number
          batch_id: string
          completed_at: string | null
          dispatched_at: string
          kind: string
          lease: string
          page_number: number
          question_id: string
          request_hash: string
          result: Json | null
        }
        ComputedFields: never
        Insert: {
          attempt: number
          batch_id: string
          completed_at?: string | null
          dispatched_at?: string
          kind: string
          lease: string
          page_number: number
          question_id: string
          request_hash: string
          result?: Json | null
        }
        Update: {
          attempt?: number
          batch_id?: string
          completed_at?: string | null
          dispatched_at?: string
          kind?: string
          lease?: string
          page_number?: number
          question_id?: string
          request_hash?: string
          result?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "workbook_edit_calls_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "workbook_edits"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_edits: {
        Row: {
          action: string
          actor_email: string
          actor_id: string
          after_page: Json | null
          base_revision: number
          before_page: Json | null
          checkpoints: NonNullable<Json>
          child_id: string
          created_at: string
          draft_id: string
          edit_kind: string
          error: string | null
          finished_at: string | null
          frame: Json | null
          heartbeat_at: string
          id: string
          item: Json | null
          layout_plan: Json | null
          lease: string | null
          note: string
          page_number: number
          parent_id: string
          question_number: number | null
          revision: number | null
          runner: string
          status: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email: string
          actor_id: string
          after_page?: Json | null
          base_revision: number
          before_page?: Json | null
          checkpoints?: NonNullable<Json>
          child_id: string
          created_at?: string
          draft_id: string
          edit_kind?: string
          error?: string | null
          finished_at?: string | null
          frame?: Json | null
          heartbeat_at?: string
          id?: string
          item?: Json | null
          layout_plan?: Json | null
          lease?: string | null
          note: string
          page_number: number
          parent_id: string
          question_number?: number | null
          revision?: number | null
          runner: string
          status?: string
        }
        Update: {
          action?: string
          actor_email?: string
          actor_id?: string
          after_page?: Json | null
          base_revision?: number
          before_page?: Json | null
          checkpoints?: NonNullable<Json>
          child_id?: string
          created_at?: string
          draft_id?: string
          edit_kind?: string
          error?: string | null
          finished_at?: string | null
          frame?: Json | null
          heartbeat_at?: string
          id?: string
          item?: Json | null
          layout_plan?: Json | null
          lease?: string | null
          note?: string
          page_number?: number
          parent_id?: string
          question_number?: number | null
          revision?: number | null
          runner?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_edits_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_edits_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_edits_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_emails: {
        Row: {
          attempts: number
          card_setup_id: string
          child_id: string
          claim_token: string | null
          claimed_at: string | null
          created_at: string
          delivery: NonNullable<Json>
          email_id: string | null
          error: string | null
          html_body: string | null
          id: string
          kind: string
          parent_id: string
          sent_at: string | null
          status: string
          subject: string | null
          text_body: string | null
          to_address: string | null
          updated_at: string
          workbook_number: number
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          card_setup_id: string
          child_id: string
          claim_token?: string | null
          claimed_at?: string | null
          created_at?: string
          delivery?: NonNullable<Json>
          email_id?: string | null
          error?: string | null
          html_body?: string | null
          id?: string
          kind: string
          parent_id: string
          sent_at?: string | null
          status?: string
          subject?: string | null
          text_body?: string | null
          to_address?: string | null
          updated_at?: string
          workbook_number: number
        }
        Update: {
          attempts?: number
          card_setup_id?: string
          child_id?: string
          claim_token?: string | null
          claimed_at?: string | null
          created_at?: string
          delivery?: NonNullable<Json>
          email_id?: string | null
          error?: string | null
          html_body?: string | null
          id?: string
          kind?: string
          parent_id?: string
          sent_at?: string | null
          status?: string
          subject?: string | null
          text_body?: string | null
          to_address?: string | null
          updated_at?: string
          workbook_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_emails_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_emails_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_emails_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_first_pages: {
        Row: {
          ai_calls: NonNullable<Json>
          assessment_id: string
          attempts: number
          calls: NonNullable<Json>
          child_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decided_by_email: string | null
          decision: string | null
          error: string | null
          errors: NonNullable<Json>
          finished_at: string | null
          frame: Json | null
          heartbeat_at: string | null
          id: string
          kept_at: string | null
          kept_by: string | null
          lease: string | null
          max_attempts: number
          pages: NonNullable<Json>
          parent_id: string
          queued_by: string
          ready_at: string | null
          result: Json | null
          runner: string
          slot_attempts: NonNullable<Json>
          solves: NonNullable<Json>
          status: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          ai_calls?: NonNullable<Json>
          assessment_id: string
          attempts?: number
          calls?: NonNullable<Json>
          child_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_by_email?: string | null
          decision?: string | null
          error?: string | null
          errors?: NonNullable<Json>
          finished_at?: string | null
          frame?: Json | null
          heartbeat_at?: string | null
          id?: string
          kept_at?: string | null
          kept_by?: string | null
          lease?: string | null
          max_attempts?: number
          pages?: NonNullable<Json>
          parent_id: string
          queued_by: string
          ready_at?: string | null
          result?: Json | null
          runner?: string
          slot_attempts?: NonNullable<Json>
          solves?: NonNullable<Json>
          status?: string
          workbook_id?: string
        }
        Update: {
          ai_calls?: NonNullable<Json>
          assessment_id?: string
          attempts?: number
          calls?: NonNullable<Json>
          child_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_by_email?: string | null
          decision?: string | null
          error?: string | null
          errors?: NonNullable<Json>
          finished_at?: string | null
          frame?: Json | null
          heartbeat_at?: string | null
          id?: string
          kept_at?: string | null
          kept_by?: string | null
          lease?: string | null
          max_attempts?: number
          pages?: NonNullable<Json>
          parent_id?: string
          queued_by?: string
          ready_at?: string | null
          result?: Json | null
          runner?: string
          slot_attempts?: NonNullable<Json>
          solves?: NonNullable<Json>
          status?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_first_pages_assessment_id_fkey"
            columns: ["assessment_id"]
            isOneToOne: true
            referencedRelation: "assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_first_pages_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_first_pages_kept_by_fkey"
            columns: ["kept_by"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_first_pages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_instructions: {
        Row: {
          child_id: string
          instructions: NonNullable<Json>
          parent_id: string
          schema_version: number
          updated_at: string
          updated_by: string | null
          updated_by_email: string | null
        }
        ComputedFields: never
        Insert: {
          child_id: string
          instructions: NonNullable<Json>
          parent_id: string
          schema_version?: number
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string | null
        }
        Update: {
          child_id?: string
          instructions?: NonNullable<Json>
          parent_id?: string
          schema_version?: number
          updated_at?: string
          updated_by?: string | null
          updated_by_email?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workbook_instructions_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_instructions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_item_answers: {
        Row: {
          accepted_forms: NonNullable<Json>
          answer_kind: string
          answer_value: string
          attempt: number
          child_id: string
          created_at: string
          difficulty: number
          engine_version: string
          id: string
          item_hash: string
          item_id: string
          page_id: string
          page_number: number
          params: NonNullable<Json>
          parent_id: string
          parts: NonNullable<Json>
          phrasing_id: string | null
          printed_revision: string
          prompt: string
          question_id: string | null
          question_number: number
          row_id: string
          scenario_id: string | null
          shape: string
          shape_version: number
          sheet_id: string
          snapshot_id: string
          unit: string | null
          workbook_id: string
          worked_steps: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          accepted_forms?: NonNullable<Json>
          answer_kind: string
          answer_value: string
          attempt: number
          child_id: string
          created_at?: string
          difficulty: number
          engine_version: string
          id?: string
          item_hash: string
          item_id: string
          page_id: string
          page_number: number
          params: NonNullable<Json>
          parent_id: string
          parts: NonNullable<Json>
          phrasing_id?: string | null
          printed_revision: string
          prompt: string
          question_id?: string | null
          question_number: number
          row_id: string
          scenario_id?: string | null
          shape: string
          shape_version: number
          sheet_id: string
          snapshot_id: string
          unit?: string | null
          workbook_id: string
          worked_steps: NonNullable<Json>
        }
        Update: {
          accepted_forms?: NonNullable<Json>
          answer_kind?: string
          answer_value?: string
          attempt?: number
          child_id?: string
          created_at?: string
          difficulty?: number
          engine_version?: string
          id?: string
          item_hash?: string
          item_id?: string
          page_id?: string
          page_number?: number
          params?: NonNullable<Json>
          parent_id?: string
          parts?: NonNullable<Json>
          phrasing_id?: string | null
          printed_revision?: string
          prompt?: string
          question_id?: string | null
          question_number?: number
          row_id?: string
          scenario_id?: string | null
          shape?: string
          shape_version?: number
          sheet_id?: string
          snapshot_id?: string
          unit?: string | null
          workbook_id?: string
          worked_steps?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "workbook_item_answers_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_item_answers_page_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_item_answers_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_item_answers_workbook_child_fkey"
            columns: ["workbook_id", "child_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "child_id"]
          },
        ]
      }
      workbook_job_alerts: {
        Row: {
          child_id: string
          job_id: string
          job_type: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          job_id: string
          job_type: string
          reason: string
        }
        Update: {
          child_id?: string
          job_id?: string
          job_type?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_job_alerts_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_pages: {
        Row: {
          created_at: string
          day_label: string | null
          id: string
          image_height: number | null
          image_path: string | null
          image_width: number | null
          page_number: number
          page_type: string
          parent_id: string
          print_contract: Json | null
          qr_token: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          day_label?: string | null
          id?: string
          image_height?: number | null
          image_path?: string | null
          image_width?: number | null
          page_number: number
          page_type: string
          parent_id: string
          print_contract?: Json | null
          qr_token: string
          workbook_id: string
        }
        Update: {
          created_at?: string
          day_label?: string | null
          id?: string
          image_height?: number | null
          image_path?: string | null
          image_width?: number | null
          page_number?: number
          page_type?: string
          parent_id?: string
          print_contract?: Json | null
          qr_token?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_pages_workbook_fkey"
            columns: ["workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id"]
          },
        ]
      }
      workbook_plan_previews: {
        Row: {
          actor_id: string
          child_id: string
          created_at: string
          cutoff: string
          engine: string
          id: string
          number: number
          parent_id: string
          payload: string
          payload_hash: string
          printed_revision: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          child_id: string
          created_at?: string
          cutoff: string
          engine: string
          id: string
          number: number
          parent_id: string
          payload: string
          payload_hash: string
          printed_revision: string
          workbook_id: string
        }
        Update: {
          actor_id?: string
          child_id?: string
          created_at?: string
          cutoff?: string
          engine?: string
          id?: string
          number?: number
          parent_id?: string
          payload?: string
          payload_hash?: string
          printed_revision?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_plan_previews_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_plan_previews_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_plan_previews_workbook_id_parent_id_child_id_numb_fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      workbook_questions: {
        Row: {
          box_height: number
          box_width: number
          box_x: number
          box_y: number
          created_at: string
          id: string
          package: NonNullable<Json>
          page_id: string
          parent_id: string
          question_key: string
          question_number: number
          regions: Json | null
          schema_version: number
          teaching: Json | null
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          box_height: number
          box_width: number
          box_x: number
          box_y: number
          created_at?: string
          id?: string
          package: NonNullable<Json>
          page_id: string
          parent_id: string
          question_key: string
          question_number: number
          regions?: Json | null
          schema_version: number
          teaching?: Json | null
          workbook_id: string
        }
        Update: {
          box_height?: number
          box_width?: number
          box_x?: number
          box_y?: number
          created_at?: string
          id?: string
          package?: NonNullable<Json>
          page_id?: string
          parent_id?: string
          question_key?: string
          question_number?: number
          regions?: Json | null
          schema_version?: number
          teaching?: Json | null
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_questions_page_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
        ]
      }
      workbook_restart_requests: {
        Row: {
          card_setup_id: string
          child_id: string
          generation: number
          parent_id: string
          requested_at: string
          run_id: string | null
        }
        ComputedFields: never
        Insert: {
          card_setup_id: string
          child_id: string
          generation: number
          parent_id: string
          requested_at?: string
          run_id?: string | null
        }
        Update: {
          card_setup_id?: string
          child_id?: string
          generation?: number
          parent_id?: string
          requested_at?: string
          run_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workbook_restart_requests_card_setup_id_fkey"
            columns: ["card_setup_id"]
            isOneToOne: false
            referencedRelation: "card_setups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_restart_requests_card_setup_id_generation_fkey"
            columns: ["card_setup_id", "generation"]
            isOneToOne: true
            referencedRelation: "plan_starts"
            referencedColumns: ["card_setup_id", "generation"]
          },
          {
            foreignKeyName: "workbook_restart_requests_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_restart_requests_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_restart_requests_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_restart_requests_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_ai_calls: {
        Row: {
          call_id: string | null
          child_id: string
          created_at: string
          id: number
          kind: string
          model: string
          ms: number
          note: string | null
          outcome: string
          parent_id: string
          provider: string
          requests: number | null
          run_id: string
          usd: number | null
        }
        ComputedFields: never
        Insert: {
          call_id?: string | null
          child_id: string
          created_at?: string
          id?: never
          kind: string
          model: string
          ms: number
          note?: string | null
          outcome: string
          parent_id: string
          provider: string
          requests?: number | null
          run_id: string
          usd?: number | null
        }
        Update: {
          call_id?: string | null
          child_id?: string
          created_at?: string
          id?: never
          kind?: string
          model?: string
          ms?: number
          note?: string | null
          outcome?: string
          parent_id?: string
          provider?: string
          requests?: number | null
          run_id?: string
          usd?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_ai_calls_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_ai_calls_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_ai_calls_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_attempts: {
        Row: {
          attempts: number
          child_id: string
          page: number
          parent_id: string
          run_id: string
          slot: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts: number
          child_id: string
          page: number
          parent_id: string
          run_id: string
          slot: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          child_id?: string
          page?: number
          parent_id?: string
          run_id?: string
          slot?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_attempts_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_attempts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_attempts_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_calls: {
        Row: {
          call: NonNullable<Json>
          child_id: string
          created_at: string
          page: number
          parent_id: string
          run_id: string
          seq: number
        }
        ComputedFields: never
        Insert: {
          call: NonNullable<Json>
          child_id: string
          created_at?: string
          page: number
          parent_id: string
          run_id: string
          seq: number
        }
        Update: {
          call?: NonNullable<Json>
          child_id?: string
          created_at?: string
          page?: number
          parent_id?: string
          run_id?: string
          seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_calls_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_calls_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_calls_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_frames: {
        Row: {
          child_id: string
          created_at: string
          frame: NonNullable<Json>
          parent_id: string
          run_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          frame: NonNullable<Json>
          parent_id: string
          run_id: string
        }
        Update: {
          child_id?: string
          created_at?: string
          frame?: NonNullable<Json>
          parent_id?: string
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_frames_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_frames_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_frames_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: true
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_gates: {
        Row: {
          call_key: string
          child_id: string
          created_at: string
          flags: string[]
          id: number
          model: string
          outcome: string
          parent_id: string
          probabilities: NonNullable<Json>
          question_id: string
          reason: string | null
          run_id: string
          threshold_version: number
        }
        ComputedFields: never
        Insert: {
          call_key: string
          child_id: string
          created_at?: string
          flags: string[]
          id?: never
          model: string
          outcome: string
          parent_id: string
          probabilities: NonNullable<Json>
          question_id: string
          reason?: string | null
          run_id: string
          threshold_version: number
        }
        Update: {
          call_key?: string
          child_id?: string
          created_at?: string
          flags?: string[]
          id?: never
          model?: string
          outcome?: string
          parent_id?: string
          probabilities?: NonNullable<Json>
          question_id?: string
          reason?: string | null
          run_id?: string
          threshold_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_gates_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_gates_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_gates_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_pages: {
        Row: {
          child_id: string
          created_at: string
          number: number
          page: NonNullable<Json>
          parent_id: string
          run_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          number: number
          page: NonNullable<Json>
          parent_id: string
          run_id: string
        }
        Update: {
          child_id?: string
          created_at?: string
          number?: number
          page?: NonNullable<Json>
          parent_id?: string
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_pages_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_pages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_pages_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_run_solves: {
        Row: {
          call_key: string | null
          child_id: string
          created_at: string
          id: number
          log: NonNullable<Json>
          model: string
          ms: number
          parent_id: string
          question_id: string
          run_id: string
          usd: number | null
          verdict: string
        }
        ComputedFields: never
        Insert: {
          call_key?: string | null
          child_id: string
          created_at?: string
          id?: never
          log: NonNullable<Json>
          model: string
          ms: number
          parent_id: string
          question_id: string
          run_id: string
          usd?: number | null
          verdict: string
        }
        Update: {
          call_key?: string | null
          child_id?: string
          created_at?: string
          id?: never
          log?: NonNullable<Json>
          model?: string
          ms?: number
          parent_id?: string
          question_id?: string
          run_id?: string
          usd?: number | null
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_run_solves_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_run_solves_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_run_solves_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_runs: {
        Row: {
          ai_off: NonNullable<Json>
          attempts: number
          child_id: string
          created_at: string
          done_pages: number | null
          draft_id: string | null
          draft_key: string
          error: string | null
          errors: NonNullable<Json>
          finished_at: string | null
          heartbeat_at: string | null
          id: string
          lease: string | null
          max_attempts: number
          number: number
          parent_id: string
          resumes: number
          runner: string
          snapshot_id: string | null
          started_at: string | null
          started_by: string | null
          started_by_email: string | null
          status: string
          step: string | null
          stopped_by_email: string | null
          total_pages: number | null
        }
        ComputedFields: never
        Insert: {
          ai_off?: NonNullable<Json>
          attempts?: number
          child_id: string
          created_at?: string
          done_pages?: number | null
          draft_id?: string | null
          draft_key?: string
          error?: string | null
          errors?: NonNullable<Json>
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          lease?: string | null
          max_attempts: number
          number: number
          parent_id: string
          resumes?: number
          runner?: string
          snapshot_id?: string | null
          started_at?: string | null
          started_by?: string | null
          started_by_email?: string | null
          status?: string
          step?: string | null
          stopped_by_email?: string | null
          total_pages?: number | null
        }
        Update: {
          ai_off?: NonNullable<Json>
          attempts?: number
          child_id?: string
          created_at?: string
          done_pages?: number | null
          draft_id?: string | null
          draft_key?: string
          error?: string | null
          errors?: NonNullable<Json>
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          lease?: string | null
          max_attempts?: number
          number?: number
          parent_id?: string
          resumes?: number
          runner?: string
          snapshot_id?: string | null
          started_at?: string | null
          started_by?: string | null
          started_by_email?: string | null
          status?: string
          step?: string | null
          stopped_by_email?: string | null
          total_pages?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "workbook_runs_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_runs_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "workbook_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_runs_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_runs_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "next_book_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_backstop_holds: {
        Row: {
          backstop_at: string
          child_id: string
          delivered_at: string
          delivery_audit_id: number
          held_at: string
          parent_id: string
          printed_revision: string
          reason: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          backstop_at: string
          child_id: string
          delivered_at: string
          delivery_audit_id: number
          held_at?: string
          parent_id: string
          printed_revision: string
          reason?: string
          workbook_id: string
        }
        Update: {
          backstop_at?: string
          child_id?: string
          delivered_at?: string
          delivery_audit_id?: number
          held_at?: string
          parent_id?: string
          printed_revision?: string
          reason?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_backstop_holds_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_backstop_holds_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_backstop_holds_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: false
            referencedRelation: "workbook_delivery_receipts"
            referencedColumns: ["workbook_id"]
          },
        ]
      }
      workbook_scan_clock_requests: {
        Row: {
          child_id: string
          delivered_at: string
          delivery_audit_id: number
          delivery_correction_id: string | null
          number: number
          parent_id: string
          printed_revision: string
          requested_at: string
          time_zone: string
          workbook_id: string
          zone_override: boolean
        }
        ComputedFields: never
        Insert: {
          child_id: string
          delivered_at: string
          delivery_audit_id: number
          delivery_correction_id?: string | null
          number: number
          parent_id: string
          printed_revision: string
          requested_at?: string
          time_zone: string
          workbook_id: string
          zone_override: boolean
        }
        Update: {
          child_id?: string
          delivered_at?: string
          delivery_audit_id?: number
          delivery_correction_id?: string | null
          number?: number
          parent_id?: string
          printed_revision?: string
          requested_at?: string
          time_zone?: string
          workbook_id?: string
          zone_override?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_clock_requests_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_clock_requests_delivery_audit_id_fkey"
            columns: ["delivery_audit_id"]
            isOneToOne: true
            referencedRelation: "workbook_audit"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_clock_requests_delivery_correction_id_fkey"
            columns: ["delivery_correction_id"]
            isOneToOne: false
            referencedRelation: "workbook_delivery_corrections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_clock_requests_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_clock_requests_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: false
            referencedRelation: "workbook_delivery_receipts"
            referencedColumns: ["workbook_id"]
          },
          {
            foreignKeyName: "workbook_scan_clock_requests_workbook_id_parent_id_child_i_fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      workbook_scan_delivery_calendars: {
        Row: {
          backstop_at: string
          child_id: string
          clock_version: string
          delivery_audit_id: number
          parent_id: string
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          backstop_at: string
          child_id: string
          clock_version: string
          delivery_audit_id: number
          parent_id: string
          recorded_at?: string
        }
        Update: {
          backstop_at?: string
          child_id?: string
          clock_version?: string
          delivery_audit_id?: number
          parent_id?: string
          recorded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_delivery_calendars_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_delivery_calendars_delivery_audit_id_fkey"
            columns: ["delivery_audit_id"]
            isOneToOne: true
            referencedRelation: "workbook_scan_clock_requests"
            referencedColumns: ["delivery_audit_id"]
          },
          {
            foreignKeyName: "workbook_scan_delivery_calendars_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_inactivity_episodes: {
        Row: {
          activity_key: string
          activity_receipt_id: string | null
          anchor_at: string
          calendar_revision: string
          child_id: string
          clock_context: NonNullable<Json>
          clock_version: string
          consumed_at: string | null
          consumed_token: string | null
          created_at: string
          delivery_audit_id: number
          dispatch_count: number
          due_at: string
          id: string
          number: number
          parent_id: string
          printed_revision: string
          refreshed_at: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          activity_key: string
          activity_receipt_id?: string | null
          anchor_at: string
          calendar_revision?: string
          child_id: string
          clock_context: NonNullable<Json>
          clock_version: string
          consumed_at?: string | null
          consumed_token?: string | null
          created_at?: string
          delivery_audit_id: number
          dispatch_count?: number
          due_at: string
          id?: string
          number: number
          parent_id: string
          printed_revision: string
          refreshed_at?: string
          workbook_id: string
        }
        Update: {
          activity_key?: string
          activity_receipt_id?: string | null
          anchor_at?: string
          calendar_revision?: string
          child_id?: string
          clock_context?: NonNullable<Json>
          clock_version?: string
          consumed_at?: string | null
          consumed_token?: string | null
          created_at?: string
          delivery_audit_id?: number
          dispatch_count?: number
          due_at?: string
          id?: string
          number?: number
          parent_id?: string
          printed_revision?: string
          refreshed_at?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_inactivity_epis_workbook_id_parent_id_child__fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
          {
            foreignKeyName: "workbook_scan_inactivity_episodes_activity_receipt_id_fkey"
            columns: ["activity_receipt_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_inactivity_episodes_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_inactivity_episodes_delivery_audit_id_fkey"
            columns: ["delivery_audit_id"]
            isOneToOne: false
            referencedRelation: "workbook_audit"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_inactivity_episodes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_pending_items: {
        Row: {
          child_id: string
          expected: NonNullable<Json>
          item_id: string
          item_row_id: string
          parent_id: string
          receipt_id: string
          result_version: number
        }
        ComputedFields: never
        Insert: {
          child_id: string
          expected: NonNullable<Json>
          item_id: string
          item_row_id: string
          parent_id: string
          receipt_id: string
          result_version: number
        }
        Update: {
          child_id?: string
          expected?: NonNullable<Json>
          item_id?: string
          item_row_id?: string
          parent_id?: string
          receipt_id?: string
          result_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_pending_items_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_pending_items_item_row_id_fkey"
            columns: ["item_row_id"]
            isOneToOne: false
            referencedRelation: "scan_marking_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_pending_items_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_pending_items_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_receipts"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_progress_events: {
        Row: {
          admitted_at: string
          child_id: string
          from_version: number
          id: string
          item_id: string
          item_row_id: string
          page_id: string
          parent_id: string
          printed_revision: string
          reason: string
          receipt_id: string
          to_version: number
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          admitted_at?: string
          child_id: string
          from_version: number
          id?: string
          item_id: string
          item_row_id: string
          page_id: string
          parent_id: string
          printed_revision: string
          reason?: string
          receipt_id: string
          to_version: number
          workbook_id: string
        }
        Update: {
          admitted_at?: string
          child_id?: string
          from_version?: number
          id?: string
          item_id?: string
          item_row_id?: string
          page_id?: string
          parent_id?: string
          printed_revision?: string
          reason?: string
          receipt_id?: string
          to_version?: number
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_progress_events_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_progress_events_item_row_id_fkey"
            columns: ["item_row_id"]
            isOneToOne: false
            referencedRelation: "scan_marking_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_progress_events_page_id_workbook_id_parent_i_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_progress_events_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_progress_events_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_progress_events_receipt_id_item_row_id_fkey"
            columns: ["receipt_id", "item_row_id"]
            isOneToOne: true
            referencedRelation: "workbook_scan_pending_items"
            referencedColumns: ["receipt_id", "item_row_id"]
          },
        ]
      }
      workbook_scan_receipt_epoch: {
        Row: {
          installed_at: string
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          installed_at?: string
          singleton?: boolean
        }
        Update: {
          installed_at?: string
          singleton?: boolean
        }
        Relationships: []
      }
      workbook_scan_receipts: {
        Row: {
          accepted_at: string
          calibration_token: string
          child_id: string
          id: string
          number: number
          page_id: string
          parent_id: string
          photo_revision: string
          printed_revision: string
          status: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          calibration_token: string
          child_id: string
          id?: string
          number: number
          page_id: string
          parent_id: string
          photo_revision: string
          printed_revision: string
          status?: string
          workbook_id: string
        }
        Update: {
          accepted_at?: string
          calibration_token?: string
          child_id?: string
          id?: string
          number?: number
          page_id?: string
          parent_id?: string
          photo_revision?: string
          printed_revision?: string
          status?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_receipts_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_receipts_page_id_workbook_id_parent_id_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_receipts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_receipts_workbook_id_parent_id_child_id_numb_fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      workbook_scan_reminder_attempts: {
        Row: {
          admitted_at: string | null
          attempt: number
          finished_at: string | null
          message_id: string
          parent_id: string
          reserved_at: string
          state: string
          token: string
        }
        ComputedFields: never
        Insert: {
          admitted_at?: string | null
          attempt: number
          finished_at?: string | null
          message_id: string
          parent_id: string
          reserved_at?: string
          state: string
          token: string
        }
        Update: {
          admitted_at?: string | null
          attempt?: number
          finished_at?: string | null
          message_id?: string
          parent_id?: string
          reserved_at?: string
          state?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_reminder_attempts_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_reminder_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_reminder_attempts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_reminder_links: {
        Row: {
          calendar_revision: string
          child_id: string
          episode_id: string
          message_id: string
          parent_id: string
          released: boolean
        }
        ComputedFields: never
        Insert: {
          calendar_revision: string
          child_id: string
          episode_id: string
          message_id: string
          parent_id: string
          released?: boolean
        }
        Update: {
          calendar_revision?: string
          child_id?: string
          episode_id?: string
          message_id?: string
          parent_id?: string
          released?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_reminder_links_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_reminder_links_episode_id_fkey"
            columns: ["episode_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_inactivity_episodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_reminder_links_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "workbook_scan_reminder_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_reminder_links_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_reminder_messages: {
        Row: {
          attempt_count: number
          attempt_token: string
          created_at: string
          email_log_id: string
          id: string
          parent_id: string
          state: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_count: number
          attempt_token: string
          created_at?: string
          email_log_id: string
          id?: string
          parent_id: string
          state: string
          updated_at?: string
        }
        Update: {
          attempt_count?: number
          attempt_token?: string
          created_at?: string
          email_log_id?: string
          id?: string
          parent_id?: string
          state?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_reminder_messages_email_log_id_fkey"
            columns: ["email_log_id"]
            isOneToOne: true
            referencedRelation: "email_log"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_reminder_messages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_reminder_unreachable: {
        Row: {
          email_hash: string
          noted_at: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          email_hash: string
          noted_at?: string
          parent_id: string
        }
        Update: {
          email_hash?: string
          noted_at?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_reminder_unreachable_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_scan_trigger_claims: {
        Row: {
          backstop_at: string | null
          child_id: string
          claimed_at: string
          delivered_at: string
          delivery_audit_id: number
          delivery_correction_id: string | null
          effective_at: string
          id: string
          number: number
          parent_id: string
          printed_revision: string
          reason: string
          receipt_ids: string[]
          time_zone: string
          workbook_id: string
          zone_override: boolean
        }
        ComputedFields: never
        Insert: {
          backstop_at?: string | null
          child_id: string
          claimed_at?: string
          delivered_at: string
          delivery_audit_id: number
          delivery_correction_id?: string | null
          effective_at: string
          id?: string
          number: number
          parent_id: string
          printed_revision: string
          reason: string
          receipt_ids: string[]
          time_zone: string
          workbook_id: string
          zone_override: boolean
        }
        Update: {
          backstop_at?: string | null
          child_id?: string
          claimed_at?: string
          delivered_at?: string
          delivery_audit_id?: number
          delivery_correction_id?: string | null
          effective_at?: string
          id?: string
          number?: number
          parent_id?: string
          printed_revision?: string
          reason?: string
          receipt_ids?: string[]
          time_zone?: string
          workbook_id?: string
          zone_override?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "workbook_scan_trigger_claims_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_scan_trigger_claims_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_scan_trigger_claims_workbook_id_fkey"
            columns: ["workbook_id"]
            isOneToOne: true
            referencedRelation: "workbook_delivery_receipts"
            referencedColumns: ["workbook_id"]
          },
          {
            foreignKeyName: "workbook_scan_trigger_claims_workbook_id_parent_id_child_i_fkey"
            columns: ["workbook_id", "parent_id", "child_id", "number"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id", "child_id", "number"]
          },
        ]
      }
      workbook_second_tries: {
        Row: {
          based_on_version: number
          baseline_id: string
          child_id: string
          engine: string
          evidence_reference: string
          help: string
          id: string
          item_id: string
          item_row_id: string
          page_id: string
          parent_id: string
          printed_revision: string
          recorded_at: string
          result: string
          source: string
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          based_on_version: number
          baseline_id: string
          child_id: string
          engine: string
          evidence_reference: string
          help: string
          id: string
          item_id: string
          item_row_id: string
          page_id: string
          parent_id: string
          printed_revision: string
          recorded_at?: string
          result: string
          source: string
          workbook_id: string
        }
        Update: {
          based_on_version?: number
          baseline_id?: string
          child_id?: string
          engine?: string
          evidence_reference?: string
          help?: string
          id?: string
          item_id?: string
          item_row_id?: string
          page_id?: string
          parent_id?: string
          printed_revision?: string
          recorded_at?: string
          result?: string
          source?: string
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_second_tries_baseline_id_fkey"
            columns: ["baseline_id"]
            isOneToOne: false
            referencedRelation: "workbook_book1_baselines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_second_tries_child_id_parent_id_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_second_tries_item_row_id_fkey"
            columns: ["item_row_id"]
            isOneToOne: false
            referencedRelation: "scan_marking_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_second_tries_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_sheets: {
        Row: {
          attempt: number
          back_page_number: number
          child_id: string
          created_at: string
          day: number
          front_page_number: number
          id: string
          parent_id: string
          queue_reason: string | null
          sheet_id: string
          snapshot_id: string
          starts_day: boolean
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          attempt: number
          back_page_number: number
          child_id: string
          created_at?: string
          day: number
          front_page_number: number
          id?: string
          parent_id: string
          queue_reason?: string | null
          sheet_id: string
          snapshot_id: string
          starts_day: boolean
          workbook_id: string
        }
        Update: {
          attempt?: number
          back_page_number?: number
          child_id?: string
          created_at?: string
          day?: number
          front_page_number?: number
          id?: string
          parent_id?: string
          queue_reason?: string | null
          sheet_id?: string
          snapshot_id?: string
          starts_day?: boolean
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_sheets_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_sheets_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_sheets_workbook_child_fkey"
            columns: ["workbook_id", "child_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "child_id"]
          },
          {
            foreignKeyName: "workbook_sheets_workbook_fkey"
            columns: ["workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "parent_id"]
          },
        ]
      }
      workbook_time_logs: {
        Row: {
          child_id: string
          created_at: string
          day: number
          end_time: string | null
          first_sheet_id: string
          id: string
          minutes: number | null
          page_id: string
          parent_id: string
          reading_state: string
          start_time: string | null
          workbook_id: string
        }
        ComputedFields: never
        Insert: {
          child_id: string
          created_at?: string
          day: number
          end_time?: string | null
          first_sheet_id: string
          id?: string
          minutes?: number | null
          page_id: string
          parent_id: string
          reading_state?: string
          start_time?: string | null
          workbook_id: string
        }
        Update: {
          child_id?: string
          created_at?: string
          day?: number
          end_time?: string | null
          first_sheet_id?: string
          id?: string
          minutes?: number | null
          page_id?: string
          parent_id?: string
          reading_state?: string
          start_time?: string | null
          workbook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_time_logs_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_time_logs_page_fkey"
            columns: ["page_id", "workbook_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "workbook_pages"
            referencedColumns: ["id", "workbook_id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_time_logs_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workbook_time_logs_workbook_child_fkey"
            columns: ["workbook_id", "child_id"]
            isOneToOne: false
            referencedRelation: "workbooks"
            referencedColumns: ["id", "child_id"]
          },
        ]
      }
      workbook_v2_allocations: {
        Row: {
          allocated_at: string
          allocation: NonNullable<Json>
          child_id: string
          created_at: string
          id: string
          input_hash: string
          input_path: string
          parent_id: string
          request_key: string
          workbook_id: string
          workbook_number: number
        }
        ComputedFields: never
        Insert: {
          allocated_at: string
          allocation: NonNullable<Json>
          child_id: string
          created_at?: string
          id?: string
          input_hash: string
          input_path: string
          parent_id: string
          request_key: string
          workbook_id: string
          workbook_number: number
        }
        Update: {
          allocated_at?: string
          allocation?: NonNullable<Json>
          child_id?: string
          created_at?: string
          id?: string
          input_hash?: string
          input_path?: string
          parent_id?: string
          request_key?: string
          workbook_id?: string
          workbook_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "workbook_v2_allocations_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbook_v2_allocations_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_v2_families: {
        Row: {
          added_at: string
          added_by: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string
          parent_id: string
        }
        Update: {
          added_at?: string
          added_by?: string
          parent_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_v2_families_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
      workbook_workers: {
        Row: {
          build: string | null
          id: string
          note: string | null
          primary_ai: string
          run_id: string | null
          seen_at: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          build?: string | null
          id: string
          note?: string | null
          primary_ai?: string
          run_id?: string | null
          seen_at?: string
          started_at?: string
        }
        Update: {
          build?: string | null
          id?: string
          note?: string | null
          primary_ai?: string
          run_id?: string | null
          seen_at?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workbook_workers_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workbook_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workbooks: {
        Row: {
          approved_at: string | null
          bank_snapshot_hash: string | null
          bank_snapshot_id: string | null
          child_id: string
          created_at: string
          engine_version: string | null
          font_hashes: Json | null
          generator: string
          id: string
          input_hash: string | null
          input_path: string | null
          level_name: string | null
          levels: number[]
          number: number
          pages_per_day: number | null
          parent_id: string
          pdf_path: string | null
          pdf_sha256: string | null
          print_manifest: Json | null
          printed_at: string | null
          printed_revision: string | null
          profile_build: string | null
          renderer_version: string | null
          shipped_at: string | null
          status: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          bank_snapshot_hash?: string | null
          bank_snapshot_id?: string | null
          child_id: string
          created_at?: string
          engine_version?: string | null
          font_hashes?: Json | null
          generator?: string
          id: string
          input_hash?: string | null
          input_path?: string | null
          level_name?: string | null
          levels: number[]
          number: number
          pages_per_day?: number | null
          parent_id: string
          pdf_path?: string | null
          pdf_sha256?: string | null
          print_manifest?: Json | null
          printed_at?: string | null
          printed_revision?: string | null
          profile_build?: string | null
          renderer_version?: string | null
          shipped_at?: string | null
          status?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          approved_at?: string | null
          bank_snapshot_hash?: string | null
          bank_snapshot_id?: string | null
          child_id?: string
          created_at?: string
          engine_version?: string | null
          font_hashes?: Json | null
          generator?: string
          id?: string
          input_hash?: string | null
          input_path?: string | null
          level_name?: string | null
          levels?: number[]
          number?: number
          pages_per_day?: number | null
          parent_id?: string
          pdf_path?: string | null
          pdf_sha256?: string | null
          print_manifest?: Json | null
          printed_at?: string | null
          printed_revision?: string | null
          profile_build?: string | null
          renderer_version?: string | null
          shipped_at?: string | null
          status?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workbooks_child_fkey"
            columns: ["child_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "children"
            referencedColumns: ["id", "parent_id"]
          },
          {
            foreignKeyName: "workbooks_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "parents"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      assessment_v2_benchmark_timing_summary: {
        Row: {
          avg_active_ms: number | null
          avg_duration_ms: number | null
          avg_question_count: number | null
          grade: number | null
          latest_measured_at: string | null
          level_id: string | null
          median_duration_ms: number | null
          p90_duration_ms: number | null
          sample_count: number | null
          source: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      assessment_v2_grade_timing_summary: {
        Row: {
          attempt_count: number | null
          avg_active_ms: number | null
          avg_away_ms: number | null
          avg_facts_ms: number | null
          avg_questions_asked: number | null
          avg_wall_ms: number | null
          cohort: string | null
          grade: number | null
          median_active_ms: number | null
          median_wall_ms: number | null
          p90_active_ms: number | null
          p90_wall_ms: number | null
          rushed_excluded_count: number | null
          unclaimed_count: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      customer_activity_history: {
        Row: {
          actor: string | null
          actor_id: string | null
          at: string | null
          child_id: string | null
          href: string | null
          key: string | null
          label: string | null
          note: string | null
          parent_id: string | null
          type: string | null
          workbook_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      customer_meaningful_work: {
        Row: {
          at: string | null
          child_id: string | null
          parent_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      social_latest_audience: {
        Row: {
          dimension: string | null
          label: string | null
          platform: string | null
          read_at: string | null
          unit: string | null
          value: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "social_audience_snapshots_platform_fkey"
            columns: ["platform"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["platform"]
          },
        ]
      }
      social_latest_days: {
        Row: {
          day: string | null
          followers: number | null
          followers_gained: number | null
          interactions: number | null
          link_clicks: number | null
          platform: string | null
          profile_visits: number | null
          raw: Json | null
          reach: number | null
          read_at: string | null
          views: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "social_daily_snapshots_platform_fkey"
            columns: ["platform"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["platform"]
          },
        ]
      }
      social_post_milestone_reads: {
        Row: {
          comments: number | null
          follows: number | null
          likes: number | null
          platform: string | null
          post_id: string | null
          raw: Json | null
          reach: number | null
          read_at: string | null
          saves: number | null
          shares: number | null
          views: number | null
          watch_percent: number | null
          watch_seconds: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "social_post_snapshots_platform_post_id_fkey"
            columns: ["platform", "post_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["platform", "post_id"]
          },
        ]
      }
    }
    Functions: {
      _admit_workbook_scan_receipt: {
        Args: { p_photo: string }
        Returns: string
      }
      _claim_workbook_scan_trigger: {
        Args: { p_at: string; p_book: string }
        Returns: Json
      }
      _lock_workbook_scan_book: {
        Args: { p_book: string }
        Returns: {
          approved_at: string | null
          bank_snapshot_hash: string | null
          bank_snapshot_id: string | null
          child_id: string
          created_at: string
          engine_version: string | null
          font_hashes: Json | null
          generator: string
          id: string
          input_hash: string | null
          input_path: string | null
          level_name: string | null
          levels: number[]
          number: number
          pages_per_day: number | null
          parent_id: string
          pdf_path: string | null
          pdf_sha256: string | null
          print_manifest: Json | null
          printed_at: string | null
          printed_revision: string | null
          profile_build: string | null
          renderer_version: string | null
          shipped_at: string | null
          status: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "workbooks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _lock_workbook_scan_reminder_parent: {
        Args: { p_parent: string }
        Returns: boolean
      }
      _maya_family_window: {
        Args: { p_at: string; p_kind: string; p_parent: string }
        Returns: {
          period: string
          period_start: string
        }[]
      }
      _maya_family_window_for: {
        Args: {
          p_at: string
          p_kind: string
          p_parent: string
          p_use_subdivision: boolean
        }
        Returns: {
          period: string
          period_start: string
        }[]
      }
      _maya_minutes_used:
        | {
            Args: {
              p_child: string
              p_except: string
              p_kind: string
              p_parent: string
              p_period: string
            }
            Returns: number
          }
        | {
            Args: {
              p_child: string
              p_except: string
              p_kind: string
              p_parent: string
              p_period_start: string
            }
            Returns: number
          }
      _maya_normalize_zone: { Args: { p_zone: string }; Returns: string }
      _maya_period_window: {
        Args: { p_at: string; p_kind: string; p_zone: string }
        Returns: {
          period: string
          period_start: string
        }[]
      }
      _maya_spend_counted: {
        Args: { p_child: string; p_month: string; p_week: string }
        Returns: {
          month_micros: number
          week_micros: number
        }[]
      }
      _maya_zone_at: { Args: { p_at: string; p_zone: string }; Returns: string }
      _next_book_consumed_ok: { Args: { x: Json }; Returns: boolean }
      _next_book_count: { Args: { v: Json }; Returns: boolean }
      _next_book_draft_locked: {
        Args: { p_child: string; p_draft: string; p_parent: string }
        Returns: string
      }
      _next_book_held_ok: { Args: { x: Json }; Returns: boolean }
      _next_book_source_problem: {
        Args: { p_book: string; p_revision: string }
        Returns: string
      }
      _workbook_scan_day7: { Args: { p_book: string }; Returns: string[] }
      _workbook_scan_family_clock_context: {
        Args: { p_parent: string }
        Returns: Json
      }
      _workbook_scan_inactivity_identity: {
        Args: { p_at: string; p_book: string }
        Returns: Json
      }
      _workbook_scan_inactivity_recovery: {
        Args: { p_at: string; p_book: string; p_kind: string }
        Returns: boolean
      }
      _workbook_scan_reminder_due_set: {
        Args: { p_at: string; p_message?: string; p_parent: string }
        Returns: Json
      }
      _workbook_scan_reminder_email_hash: {
        Args: { p_email: string }
        Returns: string
      }
      _workbook_scan_reminder_program: {
        Args: { p_at: string; p_child: string; p_parent: string }
        Returns: boolean
      }
      abandon_family_payment_operation: {
        Args: {
          p: string
          resource_id: string
          resource_kind: string
          token: string
        }
        Returns: boolean
      }
      accept_maya_notice: {
        Args: {
          p_accepted_at: string
          p_basis: string
          p_by: string
          p_parent: string
          p_version: string
        }
        Returns: string
      }
      acknowledge_scan_photo_notice: {
        Args: { p_parent: string }
        Returns: boolean
      }
      add_family_child: {
        Args: {
          p_child_id: string
          p_country: string
          p_first_name: string
          p_grade: number
          p_interests: string[]
          p_max_children: number
          p_parent_id: string
          p_province: string
          p_subdivision: string
        }
        Returns: Json
      }
      admin_ai_cost_history: { Args: { p_export_id?: string }; Returns: Json }
      admin_ai_usage: {
        Args: {
          p_cad_per_usd?: number
          p_day_starts?: string[]
          p_from: string
          p_to: string
          p_with_tests?: boolean
        }
        Returns: Json
      }
      admin_ai_usage_v2: {
        Args: {
          p_cad_per_usd?: number
          p_day_starts?: string[]
          p_from: string
          p_to: string
          p_with_tests?: boolean
        }
        Returns: Json
      }
      admin_assessment_v2_attempts: {
        Args: {
          p_from: string
          p_limit: number
          p_to: string
          p_with_tests: boolean
        }
        Returns: {
          active_ms: number
          child_id: string
          child_name: string
          completed_at: string
          grade: number
          id: string
          is_test: boolean
          live_lower: number
          parent_id: string
          parent_name: string
          question_count: number
          report_only: boolean
          result_status: string
          resume_until: string
          rushed: boolean
          start_level_id: string
          start_topic_id: string
          started_at: string
          status: string
          waitlist_at: string
          waitlist_inferred: boolean
          wall_ms: number
        }[]
      }
      admin_assessment_v2_waitlist: {
        Args: {
          p_from: string
          p_limit: number
          p_to: string
          p_with_tests: boolean
        }
        Returns: {
          attempt_id: string
          child_id: string
          child_name: string
          created_at: string
          grade: number
          id: string
          inferred: boolean
          is_test: boolean
          live_lower: number
          parent_id: string
          parent_name: string
          province: string
          result_status: string
          start_level_id: string
          start_topic_id: string
        }[]
      }
      admin_assessments: {
        Args: Record<PropertyKey, never>
        Returns: {
          break_ended_at: string | null
          break_ms: number | null
          break_skipped: boolean | null
          break_started_at: string | null
          child_id: string
          completed_at: string | null
          created_at: string
          device: Json | null
          grade: number
          help: string | null
          id: string
          last_answer_at: string | null
          parent_id: string
          placement: Json | null
          province: string
          resume_until: string
          route: string | null
          seed: number
          stage3_route: string | null
          started_at: string
          status: string
          test: NonNullable<Json>
        }[]
        SetofOptions: {
          from: "*"
          to: "assessments"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_book1_baseline_items: {
        Args: { p_hide?: string[]; p_limit?: number }
        Returns: {
          child_id: string
          child_name: string
          draft_id: string
          kind: string
          parent_id: string
          reason: string
          revision: number
          run_id: string
          tries: number
        }[]
      }
      admin_card_setup_alerts: {
        Args: { p_with_tests?: boolean }
        Returns: {
          alert_at: string
          alert_card: string
          alert_child: string
          alert_detail: string
          alert_id: string
          alert_parent: string
          alert_reason: string
          alert_resolved_at: string
          child_name: string
          parent_name: string
          session_id: string
          setup_intent: string
        }[]
      }
      admin_card_setups: {
        Args: Record<PropertyKey, never>
        Returns: {
          card_saved_at: string | null
          card_saved_session: string | null
          checkout_version: string | null
          child_id: string
          created_at: string
          currency: string
          id: string
          parent_id: string
          plan: string
          price: number
          report_id: string | null
          stripe_customer_id: string | null
          updated_at: string
          workbook_email_checked_at: string | null
          workbook_welcome_enabled: boolean
        }[]
        SetofOptions: {
          from: "*"
          to: "card_setups"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_child_unit_cost: {
        Args: { p_bounds: Json; p_month: string }
        Returns: Json
      }
      admin_child_unit_cost_families: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_children: {
        Args: Record<PropertyKey, never>
        Returns: {
          country: string | null
          created_at: string
          first_name: string
          former_names: string[]
          grade: number
          id: string
          interests: string[] | null
          learning_goal: string | null
          learning_note: string | null
          learning_styles: string[] | null
          learning_updated_at: string | null
          math_feeling: string | null
          math_help: string | null
          next_pace_book: number | null
          next_pace_choice: string | null
          parent_id: string
          province: string
          subdivision: string | null
          weekly_time: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "children"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_customer_book: {
        Args: {
          p_book: string
          p_child?: string
          p_parent?: string
          p_tests?: boolean
        }
        Returns: Json
      }
      admin_customer_children: {
        Args: {
          p_after?: string
          p_attention?: string
          p_book?: string
          p_books_before?: number
          p_child?: string
          p_from?: string
          p_parent?: string
          p_search?: string
          p_tests?: boolean
          p_to?: string
        }
        Returns: Json
      }
      admin_customer_history: {
        Args: {
          p_actor?: string
          p_after_at?: string
          p_after_key?: string
          p_book?: string
          p_child?: string
          p_from?: string
          p_parent?: string
          p_search?: string
          p_tests?: boolean
          p_to?: string
          p_type?: string
        }
        Returns: Json
      }
      admin_customer_metrics: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      admin_families_at_risk_v1: {
        Args: { p_with_tests?: boolean }
        Returns: {
          child_id: string
          child_name: string
          ending_free: boolean
          ends_at: string
          held_at: string
          held_book: number
          held_workbook_id: string
          last_activity_at: string
          last_activity_kind: string
          last_sign_in_at: string
          next_charge_at: string
          parent_id: string
          parent_name: string
          plan_kind: string
          plan_since: string
          test_family: boolean
        }[]
      }
      admin_family_free_month: {
        Args: { p_parent: string }
        Returns: Json
      }
      admin_health_v1: {
        Args: { p_with_tests?: boolean }
        Returns: {
          at: string
          d30: number
          d7: number
          key: string
          n30: number
          n7: number
        }[]
      }
      admin_health_v2: {
        Args: { p_with_tests?: boolean }
        Returns: {
          at: string
          d30: number
          d7: number
          key: string
          n30: number
          n7: number
        }[]
      }
      admin_latest_draft_revisions: {
        Args: { p_drafts: string[] }
        Returns: {
          counts: Json
          draft_id: string
          render_problems: Json
          revision: number
        }[]
      }
      admin_make_bank_level_live: {
        Args: {
          p_by: string
          p_by_email: string
          p_expected: string
          p_level: string
          p_snapshot: string
          p_snapshot_version: number
        }
        Returns: Json
      }
      admin_open_plan_cancels: {
        Args: { p_parent: string }
        Returns: {
          child_name: string
          created_at: string
          id: string
        }[]
      }
      admin_openrouter_provider_receipts: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      admin_parents: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          deletion_requested_at: string | null
          email: string
          id: string
          name: string
          phone: string | null
          postal: string | null
          source: NonNullable<Json>
          time_zone: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "parents"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_problems: {
        Args: Record<PropertyKey, never>
        Returns: {
          affects: string
          area: string
          cause: string
          first_seen_at: string
          fix: string
          fix_url: string
          fixed_at: string
          id: string
          last_seen_at: string
          owner_id: string
          owner_name: string
          reopened_at: string
          reporter_name: string
          seen: number
          source: string
          status: string
          title: string
          what: string
        }[]
      }
      admin_production_books: {
        Args: Record<PropertyKey, never>
        Returns: {
          approved_at: string | null
          bank_snapshot_hash: string | null
          bank_snapshot_id: string | null
          child_id: string
          created_at: string
          engine_version: string | null
          font_hashes: Json | null
          generator: string
          id: string
          input_hash: string | null
          input_path: string | null
          level_name: string | null
          levels: number[]
          number: number
          pages_per_day: number | null
          parent_id: string
          pdf_path: string | null
          pdf_sha256: string | null
          print_manifest: Json | null
          printed_at: string | null
          printed_revision: string | null
          profile_build: string | null
          renderer_version: string | null
          shipped_at: string | null
          status: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "workbooks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_production_runs: {
        Args: Record<PropertyKey, never>
        Returns: {
          ai_off: NonNullable<Json>
          attempts: number
          child_id: string
          created_at: string
          done_pages: number | null
          draft_id: string | null
          draft_key: string
          error: string | null
          errors: NonNullable<Json>
          finished_at: string | null
          heartbeat_at: string | null
          id: string
          lease: string | null
          max_attempts: number
          number: number
          parent_id: string
          resumes: number
          runner: string
          snapshot_id: string | null
          started_at: string | null
          started_by: string | null
          started_by_email: string | null
          status: string
          step: string | null
          stopped_by_email: string | null
          total_pages: number | null
        }[]
        SetofOptions: {
          from: "*"
          to: "workbook_runs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_reconcile_workbook_scan_progress: {
        Args: { p_books: string[] }
        Returns: Json
      }
      admin_report_problem: {
        Args: { p_area: string; p_title: string; p_what?: string }
        Returns: string
      }
      admin_reports: {
        Args: Record<PropertyKey, never>
        Returns: {
          alert_error: string | null
          alerted_at: string | null
          assessment_id: string
          child_id: string
          created_at: string
          email_clicks: number
          email_error: string | null
          email_first_clicked_at: string | null
          email_id: string | null
          email_last_clicked_at: string | null
          emailed_at: string | null
          id: string
          minutes: number
          model: NonNullable<Json>
          parent_id: string
          questions: number
          unsubscribe_hash: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "reports"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_resolve_card_setup_alert: {
        Args: { p_id: string }
        Returns: boolean
      }
      admin_run_activity: {
        Args: { p_runs: string[] }
        Returns: {
          last_call_at: string
          last_solve_at: string
          page_times: string[]
          plan_at: string
          resumed_at: string
          run_id: string
        }[]
      }
      admin_scan_team_queue: {
        Args: { p_limit?: number }
        Returns: {
          book: number
          child_id: string
          child_name: string
          issue: string
          item_id: string
          page_number: number
          parent_id: string
          photo_id: string
          question_number: number
          read_text: string
          test_family: boolean
          total: number
          waiting_since: string
          workbook_id: string
        }[]
      }
      admin_scan_team_queue_v2: {
        Args: { p_limit?: number; p_with_tests?: boolean }
        Returns: {
          book: number
          child_id: string
          child_name: string
          issue: string
          item_id: string
          page_number: number
          parent_id: string
          photo_id: string
          question_number: number
          read_text: string
          real_total: number
          test_family: boolean
          total: number
          waiting_since: string
          workbook_id: string
        }[]
      }
      admin_set_child_start_sheet: {
        Args: {
          p_by: string
          p_by_email: string
          p_child: string
          p_level: string
          p_snapshot_hash: string
          p_start_sheet: string
          p_topic: string
        }
        Returns: Json
      }
      admin_set_family_free_month: {
        Args: { p_on: boolean; p_parent: string }
        Returns: string
      }
      admin_set_maya_chat_family: {
        Args: { p_change: string; p_enabled: boolean; p_parent: string }
        Returns: string
      }
      admin_set_scan_mark: {
        Args: { p_item: string; p_result: string; p_version: number }
        Returns: Json
      }
      admin_set_test_account: {
        Args: { p_parent: string; p_test: boolean }
        Returns: undefined
      }
      admin_set_v2_family: {
        Args: { p_on: boolean; p_parent: string }
        Returns: undefined
      }
      admin_site_traffic: {
        Args: { p_days?: number; p_with_tests?: boolean }
        Returns: Json
      }
      admin_social_attribution: {
        Args: { p_day: string }
        Returns: {
          cards: number
          checks: number
          platform: string
          post_id: string
          signups: number
          visits: number
          week_cards: number
          week_checks: number
          week_signups: number
          week_visits: number
        }[]
      }
      admin_social_email: {
        Args: { p_day: string }
        Returns: {
          clicks: number
          delivered: number
          failed: number
          sent: number
        }[]
      }
      admin_team_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      admin_team_names: {
        Args: Record<PropertyKey, never>
        Returns: {
          name: string
          user_id: string
        }[]
      }
      admin_template_stats: {
        Args: {
          curriculum?: string
          school_grade?: number
          with_tests?: boolean
        }
        Returns: {
          correct: number
          median_ms: number
          shown: number
          template_id: string
          wrong: Json
        }[]
      }
      admin_template_stats_v2: {
        Args: {
          curriculum?: string
          school_grade?: number
          with_tests?: boolean
        }
        Returns: {
          answered: number
          correct: number
          median_ms: number
          shown: number
          template_id: string
          wrong: Json
        }[]
      }
      admin_test_progress: {
        Args: { ids?: string[] }
        Returns: {
          answered: number
          block_lengths: number[]
          blocks_complete: boolean
          blocks_locked: number
          break_ended_at: string
          break_started_at: string
          completed_at: string
          down: number
          facts_answered: number
          facts_started_at: string
          id: string
          last_answer_at: string
          last_shown_at: string
          last_shown_position: number
          next_prompt: string
          resume_until: string
          route: string
          stage1: number
          stage3_down: number
          stage3_route: string
          stage3_up: number
          started_at: string
          status: string
          stay: number
          up: number
        }[]
      }
      admin_test_progress_for: {
        Args: { ids: string[] }
        Returns: {
          answered: number
          block_lengths: number[]
          blocks_complete: boolean
          blocks_locked: number
          break_ended_at: string
          break_started_at: string
          completed_at: string
          down: number
          facts_answered: number
          facts_drawn: number
          facts_started_at: string
          facts_tried: number
          id: string
          last_answer_at: string
          last_shown_at: string
          last_shown_position: number
          next_prompt: string
          resume_until: string
          route: string
          stage1: number
          stage3_down: number
          stage3_route: string
          stage3_up: number
          started_at: string
          status: string
          stay: number
          up: number
        }[]
      }
      admin_update_problem: {
        Args: { p_action: string; p_id: string }
        Returns: boolean
      }
      admin_void_workbook: {
        Args: {
          p_by: string
          p_by_email: string
          p_reason: string
          p_workbook: string
        }
        Returns: Json
      }
      admin_waitlist_joins: {
        Args: Record<PropertyKey, never>
        Returns: {
          child_id: string
          created_at: string
          id: string
          parent_id: string
          province: string
          report_id: string | null
          v2_attempt_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "waitlist_joins"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admit_family_plan_start: {
        Args: {
          p_card: string
          p_generation: number
          p_key: string
          p_monthly_cents: number
          p_payment_method: string
          p_purpose: string
          p_revision?: string
        }
        Returns: Json
      }
      admit_next_book_run: {
        Args: {
          p_by: string
          p_email: string
          p_max_attempts: number
          p_snapshot: string
          p_stale_seconds: number
          p_test_only?: boolean
        }
        Returns: Json
      }
      admit_plan_cancel: {
        Args: { p_card: string; p_parent: string }
        Returns: string
      }
      admit_plan_pause: {
        Args: {
          p_card: string
          p_parent: string
          p_quote: Json
          p_token: string
        }
        Returns: Json
      }
      admit_plan_start: {
        Args: {
          p_card: string
          p_generation: number
          p_key: string
          p_payment_method: string
        }
        Returns: Json
      }
      admit_plan_start_terms: {
        Args: {
          p_card: string
          p_generation: number
          p_key: string
          p_monthly_cents: number
          p_payment_method: string
          p_purpose: string
          p_revision?: string
        }
        Returns: Json
      }
      admit_report_v2_results_email: {
        Args: {
          p_attempt: string
          p_child: string
          p_claimed_at: string
          p_parent: string
          p_retake_available?: boolean
        }
        Returns: string
      }
      admit_scan_photo: {
        Args: {
          p_bytes: number
          p_child: string
          p_id: string
          p_parent: string
        }
        Returns: string
      }
      admit_scan_photo_v2: {
        Args: {
          p_bytes: number
          p_child: string
          p_id: string
          p_parent: string
        }
        Returns: string
      }
      admit_workbook_scan_reminder: {
        Args: { p_attempt: string; p_message: string }
        Returns: Json
      }
      adopt_workbook_first_pages: {
        Args: {
          p_first_pages: string
          p_frame: Json
          p_lease: string
          p_run: string
        }
        Returns: Json
      }
      advance_family_deletion_cursor: {
        Args: { p: string }
        Returns: undefined
      }
      ai_history_row_line: { Args: { j: Json }; Returns: string }
      ai_history_valid_row: { Args: { j: Json }; Returns: boolean }
      allocate_v2_workbook: { Args: { p_allocation: Json }; Returns: Json }
      allocate_v2_workbook_pair: {
        Args: { p_first: Json; p_second: Json }
        Returns: Json
      }
      append_maya_call_connection: {
        Args: { p_call: string; p_kind: string; p_revision: number }
        Returns: string
      }
      append_maya_call_ink: {
        Args: {
          p_after_end_ms: number
          p_child: string
          p_events: Json
          p_from: number
          p_gap_ms: number
          p_id: string
          p_parent: string
        }
        Returns: Json
      }
      apply_level_test_bank_state: {
        Args: {
          p_child: string
          p_level: string
          p_next_level?: string
          p_next_start_sheet?: string
          p_outcome: string
        }
        Returns: Json
      }
      apply_workbook_print_contract: {
        Args: { p_workbook: Json }
        Returns: undefined
      }
      approve_v2_workbook: {
        Args: { p_by: string; p_by_email: string; p_workbook: string }
        Returns: Json
      }
      approve_workbook_draft: {
        Args: {
          p_by: string
          p_by_email: string
          p_draft: string
          p_revision: number
          p_schema_version: number
          p_workbook: Json
        }
        Returns: Json
      }
      assert_child_deletion_lease: {
        Args: { c: string; p: string; token: string }
        Returns: undefined
      }
      assert_child_email_scopes: { Args: { p: string }; Returns: undefined }
      assert_family_writable: { Args: { p: string }; Returns: undefined }
      assert_plan_workbook_allowed: {
        Args: { p_child: string; p_number: number; p_shipping: boolean }
        Returns: undefined
      }
      assessment_acquisition_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          attempts: number
          channel: string
          claim_method: string
          completions: number
          evidence: string
          joins: number
          landing: string
          market: string
          offers: number
          opens: number
          saves: number
          subscriptions: number
        }[]
      }
      assessment_receipt_invoices: { Args: { p_parent: string }; Returns: string[] }
      assessment_revenue_due: {
        Args: { p_parent: string }
        Returns: {
          attempt: string
          customer: string
          observed_at: string
          subscription: string
        }[]
      }
      assessment_revenue_summary: {
        Args: { p_last_month: boolean }
        Returns: {
          channel: string
          evidence: string
          first_payments: number
          landing: string
          net_cents: number
          paying_families: number
        }[]
      }
      assessment_v2_benchmark_timing: {
        Args: { p_benchmark_ids?: string[] }
        Returns: {
          avg_active_ms: number
          avg_duration_ms: number
          avg_question_count: number
          grade: number
          latest_measured_at: string
          level_id: string
          median_duration_ms: number
          p90_duration_ms: number
          sample_count: number
          source: string
        }[]
      }
      assessment_v2_claim_attempt: {
        Args: {
          p_attempt_id: string
          p_country: string
          p_existing_child_id: string
          p_feeling: string
          p_first_name: string
          p_goal: string
          p_help: string
          p_max_children: number
          p_now: string
          p_parent_id: string
          p_province: string
          p_subdivision: string
        }
        Returns: Json
      }
      assessment_v2_claim_by_link: {
        Args: {
          p_existing_child_id?: string
          p_family_cap?: number
          p_link_token_hash: string
          p_max_children: number
          p_now: string
          p_parent_name?: string
          p_user_email: string
          p_user_id: string
        }
        Returns: Json
      }
      assessment_v2_claim_resume_email: {
        Args: {
          p_attempt_id: string
          p_global_max?: number
          p_max_sends?: number
          p_now: string
          p_window_minutes?: number
        }
        Returns: string
      }
      assessment_v2_commit_start: {
        Args: {
          p_attempt_id: string
          p_snapshot_hash: string
          p_start_sheet: string
        }
        Returns: Json
      }
      assessment_v2_drop_pending_claims_for_email: {
        Args: { p_email: string }
        Returns: number
      }
      assessment_v2_expire_if_due: {
        Args: { p_attempt_id: string; p_now: string }
        Returns: boolean
      }
      assessment_v2_grade_timing: {
        Args: { p_attempt_ids?: string[] }
        Returns: {
          attempt_count: number
          avg_active_ms: number
          avg_away_ms: number
          avg_facts_ms: number
          avg_questions_asked: number
          avg_wall_ms: number
          cohort: string
          grade: number
          median_active_ms: number
          median_wall_ms: number
          p90_active_ms: number
          p90_wall_ms: number
          rushed_excluded_count: number
          unclaimed_count: number
        }[]
      }
      assessment_v2_hold_report_email: {
        Args: { p_attempt_id: string; p_child_id: string; p_parent_id: string }
        Returns: string
      }
      assessment_v2_insert_answer: {
        Args: {
          p_answered_at: string
          p_attempt_id: string
          p_away_count: number
          p_away_ms: number
          p_boxes: Json
          p_level_id: string
          p_now: string
          p_position: number
          p_question_id: string
          p_resume_until: string
          p_right: boolean
          p_time_ms: number
          p_topic_id: string
        }
        Returns: string
      }
      assessment_v2_record_report_claim: {
        Args: {
          p_attempt_id: string
          p_country: string
          p_email: string
          p_feeling: string
          p_first_name: string
          p_global_max?: number
          p_goal: string
          p_help: string
          p_link_expires_at: string
          p_link_token_hash: string
          p_max_sends?: number
          p_now: string
          p_province: string
          p_subdivision: string
          p_window_minutes?: number
        }
        Returns: string
      }
      assessment_v2_report_children: {
        Args: { p_parent_id: string }
        Returns: Json
      }
      assessment_v2_report_email: {
        Args: { p_attempt_id: string; p_parent_id: string }
        Returns: string
      }
      assessment_v2_save_report: {
        Args: {
          p_attempt_id: string
          p_country: string
          p_create_new_child: boolean
          p_email: string
          p_existing_child_id: string
          p_feeling: string
          p_finish_claim: string
          p_first_name: string
          p_goal: string
          p_help: string
          p_max_children: number
          p_now: string
          p_parent_id: string
          p_parent_name: string
          p_province: string
          p_subdivision: string
        }
        Returns: Json
      }
      assessment_v2_start_owned_attempt: {
        Args: {
          p_access_token_hash: string
          p_child_id: string
          p_grade: number
          p_ladder_versions: Json
          p_now: string
          p_parent_id: string
          p_resume_until: string
          p_rules: Json
          p_rules_version: string
          p_seed: number
        }
        Returns: Json
      }
      bank_canonical_json: { Args: { p_value: Json }; Returns: string }
      bank_canonical_json_walk: {
        Args: { p_depth: number; p_value: Json }
        Returns: string
      }
      bank_freeze_level: { Args: { p_freeze: Json }; Returns: Json }
      bank_freeze_level_v2: { Args: { p_freeze: Json }; Returns: Json }
      bank_json_key_index: { Args: { p_key: string }; Returns: number }
      bank_json_utf16_sort_key: { Args: { p_key: string }; Returns: string }
      bank_level_place: { Args: { p_name: string }; Returns: number }
      bank_live_items: {
        Args: { p_level_id: string }
        Returns: {
          key: string
          kind: string
          revision: number
        }[]
      }
      bank_write_level: { Args: { p_write: Json }; Returns: Json }
      beat_workbook_worker: {
        Args: {
          p_build: string
          p_id: string
          p_note: string
          p_primary_ai: string
          p_run: string
          p_started: boolean
        }
        Returns: undefined
      }
      begin_ai_cost_history: { Args: { p_manifest: Json }; Returns: undefined }
      begin_booking_signup: { Args: { payload: Json }; Returns: boolean }
      begin_family_card_operation: {
        Args: { p: string; token: string }
        Returns: undefined
      }
      begin_family_delete_code:
        | {
            Args: {
              p_day_seconds: number
              p_hash: string
              p_now: string
              p_parent: string
              p_per_day: number
              p_per_window: number
              p_ttl_seconds: number
              p_window_seconds: number
            }
            Returns: {
              out_retry_at: string
              out_status: string
            }[]
          }
        | {
            Args: {
              p_day_seconds: number
              p_hash: string
              p_parent: string
              p_per_day: number
              p_per_window: number
              p_ttl_seconds: number
              p_window_seconds: number
            }
            Returns: {
              out_retry_at: string
              out_status: string
            }[]
          }
      begin_family_delete_hold: {
        Args: { hold: string; p: string }
        Returns: string
      }
      begin_family_payment_operation: {
        Args: {
          customer: string
          p: string
          resource_id: string
          resource_kind: string
          token: string
        }
        Returns: boolean
      }
      begin_plan_start: {
        Args: { p_card: string; p_key: string; p_payment_method: string }
        Returns: Json
      }
      begin_scan_calibration: {
        Args: {
          p_id: string
          p_lease_seconds?: number
          p_parent: string
          p_token: string
        }
        Returns: Json
      }
      capture_assessment_source: {
        Args: {
          p_attempt: string
          p_channel: string
          p_evidence: string
          p_landing: string
        }
        Returns: boolean
      }
      card_check_rows: {
        Args: {
          p_card?: string
          p_changed_after?: string
          p_customer?: string
          p_limit?: number
        }
        Returns: {
          card_id: string
          customer: string
          needs_repair: boolean
          payment_method_id: string
          session_id: string
          start_alert: string
          start_at: string
          start_card: string
          start_email: string
          start_finished_at: string
          start_first_charge: string
          start_generation: number
          start_key: string
          start_state: string
          start_subscription: string
        }[]
      }
      card_recovery_rows: {
        Args: {
          p_card?: string
          p_changed_after?: string
          p_customer?: string
          p_limit?: number
        }
        Returns: {
          card_id: string
          customer: string
          deletion_queued: boolean
          needs_repair: boolean
          payment_method_id: string
          session_id: string
          start_alert: string
          start_at: string
          start_card: string
          start_email: string
          start_finished_at: string
          start_first_charge: string
          start_generation: number
          start_key: string
          start_state: string
          start_subscription: string
        }[]
      }
      card_update_issued_at: {
        Args: { p_card: string; p_parent: string }
        Returns: string
      }
      card_update_rows: {
        Args: {
          p_card?: string
          p_changed_after?: string
          p_customer?: string
          p_limit?: number
        }
        Returns: {
          card_id: string
          customer: string
          needs_repair: boolean
          payment_method_id: string
          pending_plan_at: string
          pending_plan_card: string
          pending_plan_key: string
          session_id: string
        }[]
      }
      cards_waiting_for_notice: {
        Args: { p_parent: string; p_version: string }
        Returns: string[]
      }
      carry_over_maya_notice: {
        Args: {
          p_apply?: boolean
          p_expect?: number
          p_live?: string
          p_off: Json
        }
        Returns: Json
      }
      change_answer: {
        Args: {
          p_answer_changes: Json
          p_answered_at: string
          p_assessment: string
          p_away_count: number
          p_away_ms: number
          p_correct: boolean
          p_misconception: string
          p_position: number
          p_question_id: string
          p_read_aloud_at_ms: number[]
          p_read_aloud_count: number
          p_response: string
          p_strokes_path: string
          p_time_ms: number
          p_unanswered_from: number
          p_work_changed: boolean
          p_work_path: string
          p_work_text: string
        }
        Returns: Json
      }
      change_answer_keep_drawing: {
        Args: {
          p_answer_changes: Json
          p_answered_at: string
          p_assessment: string
          p_away_count: number
          p_away_ms: number
          p_correct: boolean
          p_misconception: string
          p_position: number
          p_question_id: string
          p_read_aloud_at_ms: number[]
          p_read_aloud_count: number
          p_response: string
          p_time_ms: number
          p_unanswered_from: number
          p_work_text: string
        }
        Returns: Json
      }
      change_scan_photo: {
        Args: { p_action: string; p_id: string; p_parent: string }
        Returns: string
      }
      check_child_deletion: { Args: { c: string; p: string }; Returns: string }
      check_family_payment_lease: {
        Args: { p: string; token: string }
        Returns: undefined
      }
      check_parent_family_deletion: { Args: { p: string }; Returns: string }
      checkpoint_workbook_edit: {
        Args: { p_id: string; p_lease: string; p_page: number; p_result: Json }
        Returns: boolean
      }
      child_copy_sources: {
        Args: { c: string; p: string; token: string }
        Returns: Json
      }
      child_delete_roots: {
        Args: { c: string; p: string }
        Returns: {
          bucket: string
          prefix: string
        }[]
      }
      child_delete_row_child: { Args: { r: Json; t: string }; Returns: string }
      claim_agreed_plan_start: {
        Args: {
          p_card: string
          p_claim: string
          p_free?: boolean
          p_generation: number
          p_key: string
          p_max_cents?: number
          p_monthly_cents: number
          p_notice: string
          p_paid?: boolean
          p_payment_method: string
          p_preview?: string
          p_purpose: string
          p_revision: string
        }
        Returns: Json
      }
      claim_card_update: {
        Args: {
          p_card: string
          p_parent: string
          p_session: string
          p_session_created_at: string
        }
        Returns: string
      }
      claim_child_deletion: {
        Args: { c: string; p: string; token: string }
        Returns: boolean
      }
      claim_contact_message: {
        Args: { p_max: number; p_window_seconds: number }
        Returns: boolean
      }
      claim_customer_alerts: {
        Args: Record<PropertyKey, never>
        Returns: {
          child_name: string
          detail: Json
          key: string
          kind: string
          parent_id: string
          parent_name: string
          test: boolean
        }[]
      }
      claim_family_delete_attempt: {
        Args: {
          p_lock_seconds: number
          p_max: number
          p_now: string
          p_parent: string
        }
        Returns: {
          out_attempts_left: number
          out_locked_until: string
          out_status: string
        }[]
      }
      claim_family_deletion: {
        Args: { p: string; token: string }
        Returns: Json
      }
      claim_family_finish: {
        Args: { p_claim: string; p_user: string }
        Returns: string
      }
      claim_family_retention: {
        Args: { p: string; subscription_ended_at: string; token: string }
        Returns: Json
      }
      claim_maya_chat_message: {
        Args: {
          p_call: string
          p_child: string
          p_end: string
          p_fingerprint: string
          p_id: string
          p_parent: string
          p_revision: number
          p_start: string
        }
        Returns: Json
      }
      claim_maya_spend_alert: { Args: { p_month: string }; Returns: boolean }
      claim_maya_weekly: {
        Args: {
          p_attempts: number
          p_calls: string[]
          p_hash: string
          p_parent: string
          p_retry: string
          p_week: string
        }
        Returns: string
      }
      claim_monthly_summary_render: {
        Args: { p_max: number; p_parent: string; p_window_seconds: number }
        Returns: boolean
      }
      claim_next_book_snapshot: {
        Args: {
          p_actor: string
          p_book: string
          p_email: string
          p_trigger: string
        }
        Returns: Json
      }
      claim_photo_check:
        | {
            Args: {
              p_id: string
              p_parent: string
              p_stale_seconds: number
              p_token: string
            }
            Returns: boolean
          }
        | {
            Args: {
              p_access: string
              p_id: string
              p_parent: string
              p_stale_seconds: number
              p_token: string
            }
            Returns: boolean
          }
      claim_pin_attempt: {
        Args: {
          p_lock_seconds: number
          p_max: number
          p_now: string
          p_parent: string
        }
        Returns: {
          out_attempts_left: number
          out_hash: string
          out_locked_until: string
          out_status: string
        }[]
      }
      claim_pin_reset_attempt: {
        Args: {
          p_lock_seconds: number
          p_max: number
          p_now: string
          p_parent: string
        }
        Returns: {
          out_attempts_left: number
          out_locked_until: string
          out_status: string
        }[]
      }
      claim_plan_cancel_alert: { Args: { p_id: string }; Returns: boolean }
      claim_plan_start: {
        Args: {
          p_card: string
          p_claim: string
          p_free?: boolean
          p_generation: number
          p_key: string
          p_max_cents?: number
          p_monthly_cents: number
          p_paid?: boolean
          p_payment_method: string
          p_purpose: string
          p_revision: string
        }
        Returns: Json
      }
      claim_plan_start_alert: {
        Args: { p_card: string; p_generation: number }
        Returns: boolean
      }
      claim_plan_start_email: {
        Args: {
          p_card: string
          p_generation: number
          p_message: Json
          p_token: string
        }
        Returns: boolean
      }
      claim_report_give_up: {
        Args: {
          p_assessment: string
          p_email_age_s: number
          p_max_attempts: number
          p_min_age_s: number
        }
        Returns: string
      }
      claim_report_retry: {
        Args: {
          p_assessment: string
          p_delays_s: number[]
          p_email_age_s: number
          p_max_attempts: number
          p_min_age_s: number
        }
        Returns: {
          out_attempt: number
          out_email: boolean
        }[]
      }
      claim_report_v2_results_email: {
        Args: { p_attempt: string; p_child: string; p_parent: string }
        Returns: string
      }
      claim_report_workbook_1_plan: {
        Args: {
          p_attempt: string
          p_child: string
          p_parent: string
          p_previous?: Json
        }
        Returns: string
      }
      claim_report_workbook_preview: { Args: { p_id: string }; Returns: string }
      claim_scan_link_email: {
        Args: {
          p_child: string
          p_max: number
          p_parent: string
          p_window_seconds: number
        }
        Returns: string
      }
      claim_scan_look_alike_book: {
        Args: Record<PropertyKey, never>
        Returns: {
          book_id: string
          lease_until: string
          revision: string
        }[]
      }
      claim_social_refresh: { Args: { p_started_at: string }; Returns: boolean }
      claim_workbook_edit: {
        Args: { p_id: string; p_lease: string; p_runner: string }
        Returns: boolean
      }
      claim_workbook_email: {
        Args: {
          p_card_setup_id: string
          p_delivery: Json
          p_kind: string
          p_message: Json
          p_token: string
          p_workbook_number: number
        }
        Returns: {
          claim_token: string
          id: string
        }[]
      }
      claim_workbook_first_pages: {
        Args: {
          p_id: string
          p_lease: string
          p_runner: string
          p_stale_seconds: number
        }
        Returns: boolean
      }
      claim_workbook_job_alerts: {
        Args: Record<PropertyKey, never>
        Returns: {
          job_count: number
          reason: string
        }[]
      }
      claim_workbook_job_alerts_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          job_count: number
          reason: string
          test: boolean
        }[]
      }
      claim_workbook_layout_edit: {
        Args: { p_id: string; p_lease: string }
        Returns: boolean
      }
      claim_workbook_run:
        | { Args: { p_lease: string; p_run: string }; Returns: boolean }
        | {
            Args: { p_lease: string; p_run: string; p_runner: string }
            Returns: boolean
          }
      claim_workbook_scan_reminder: {
        Args: {
          p_episodes: string[]
          p_parent: string
          p_unsubscribe_hash: string
        }
        Returns: Json
      }
      claim_workbook_start_alerts: {
        Args: { p_report_enabled: boolean }
        Returns: Json
      }
      clear_family_delete_attempts: {
        Args: { p_parent: string }
        Returns: undefined
      }
      close_plan_cancel: {
        Args: { p_id: string; p_parent: string; p_state: string }
        Returns: boolean
      }
      commit_scan_retake: {
        Args: {
          p_bytes: number
          p_height: number
          p_id: string
          p_kind: string
          p_old: string
          p_page: string
          p_parent: string
          p_token: string
          p_width: number
        }
        Returns: string
      }
      complete_child_deletion: {
        Args: { c: string; p: string; token: string }
        Returns: boolean
      }
      complete_family_deletion: {
        Args: { p: string; token: string }
        Returns: boolean
      }
      complete_test: {
        Args: {
          p_answers: Json
          p_assessment: string
          p_completed_at: string
          p_help: string
          p_placement: Json
        }
        Returns: string
      }
      complete_test_v2: {
        Args: {
          p_answers: Json
          p_assessment: string
          p_completed_at: string
          p_help: string
          p_placement: Json
        }
        Returns: string
      }
      complete_workbook_edit_call: {
        Args: {
          p_attempt: number
          p_hash: string
          p_id: string
          p_kind: string
          p_lease: string
          p_page: number
          p_question: string
          p_result: Json
        }
        Returns: boolean
      }
      confirm_child_copies: {
        Args: { c: string; p: string; token: string }
        Returns: boolean
      }
      confirm_family_copies: {
        Args: { p: string; token: string }
        Returns: boolean
      }
      confirm_workbook_delivery: {
        Args: {
          p_child: string
          p_delivered: string
          p_local: string
          p_number: number
          p_override: boolean
          p_workbook: string
          p_zone: string
        }
        Returns: Json
      }
      consume_family_delete_code: {
        Args: { p_hash: string; p_parent: string }
        Returns: boolean
      }
      correct_workbook_delivery: {
        Args: {
          p_child: string
          p_delivered: string
          p_expected_audit: number
          p_local: string
          p_number: number
          p_override: boolean
          p_reason: string
          p_request: string
          p_workbook: string
          p_zone: string
        }
        Returns: Json
      }
      count_expired_unclaimed_v2_attempts: {
        Args: { p_cutoff: string }
        Returns: number
      }
      count_workbook_first_pages_attempts: {
        Args: {
          p_id: string
          p_lease: string
          p_max: number
          p_page: number
          p_slots: string[]
        }
        Returns: Json
      }
      count_workbook_run_attempts: {
        Args: {
          p_lease: string
          p_max: number
          p_page: number
          p_run: string
          p_slots: string[]
        }
        Returns: Json
      }
      create_family:
        | {
            Args: {
              p_child_grade: number
              p_child_name: string
              p_child_province: string
              p_email: string
              p_name: string
              p_parent: string
              p_postal: string
              p_source: Json
            }
            Returns: Json
          }
        | {
            Args: {
              p_child_grade: number
              p_child_name: string
              p_child_province: string
              p_email: string
              p_name: string
              p_parent: string
              p_phone: string
              p_postal: string
              p_source: Json
            }
            Returns: Json
          }
        | {
            Args: {
              p_child_grade: number
              p_child_name: string
              p_child_province: string
              p_email: string
              p_interests: string[]
              p_name: string
              p_parent: string
              p_phone: string
              p_postal: string
              p_source: Json
            }
            Returns: Json
          }
      customer_alert_moments: {
        Args: { p_from: string; p_now: string }
        Returns: {
          at: string
          child_id: string
          detail: Json
          key: string
          kind: string
          parent_id: string
        }[]
      }
      decide_family_deletion: {
        Args: { keep_family: boolean; p: string; token: string }
        Returns: boolean
      }
      decide_workbook_first_pages: {
        Args: {
          p_by: string
          p_by_email: string
          p_decision: string
          p_id: string
        }
        Returns: Json
      }
      defer_scan_marking_evaluation: {
        Args: {
          p_attempt: string
          p_id: string
          p_received_at: number
          p_response: Json
          p_run: string
        }
        Returns: boolean
      }
      defer_scan_sends: {
        Args: { p_ids: string[]; p_parent: string; p_seconds: number }
        Returns: number
      }
      delete_expired_unclaimed_v2_attempts: {
        Args: { p_cutoff: string; p_limit?: number }
        Returns: number
      }
      discard_scan_manual_review: {
        Args: { p_id: string; p_parent: string }
        Returns: boolean
      }
      dismiss_scan_manual_review: {
        Args: { p_actor: string; p_id: string }
        Returns: string
      }
      due_plan_cancel_alerts: {
        Args: { p_before: string; p_limit?: number }
        Returns: {
          created_at: string
          id: string
          parent_id: string
        }[]
      }
      due_plan_reads: {
        Args: { p_limit?: number }
        Returns: {
          child_id: string
          customer: string
          event_at: string
          kind: string
          parent_id: string
        }[]
      }
      due_plan_start_reads: {
        Args: { p_limit?: number }
        Returns: {
          child_id: string
          customer: string
          event_at: string
          kind: string
          parent_id: string
        }[]
      }
      due_report_checkouts: {
        Args: { p_limit: number }
        Returns: {
          id: string
          stripe_customer_id: string
        }[]
      }
      due_report_v2_results_emails: {
        Args: Record<PropertyKey, never>
        Returns: {
          attempt_id: string
          child_id: string
          parent_id: string
        }[]
      }
      due_scan_sends: {
        Args: { p_limit: number; p_parent: string }
        Returns: {
          child_id: string
          id: string
          parent_id: string
        }[]
      }
      due_workbook_book1_baselines: {
        Args: { p_limit: number }
        Returns: {
          actor_id: string
          approved_at: string
          child_id: string
          draft_id: string
          parent_id: string
          revision: number
          run_id: string
          tries: number
        }[]
      }
      email_copy_child_scope: {
        Args: {
          l: Omit<
            Database["public"]["Tables"]["email_log"]["Row"],
            Database["public"]["Tables"]["email_log"]["ComputedFields"]
          >
        }
        Returns: string[]
      }
      end_family_card_operation: { Args: { token: string }; Returns: undefined }
      end_family_delete_hold: {
        Args: { hold: string; p: string }
        Returns: undefined
      }
      end_plan_start: {
        Args: { p_card: string; p_key: string }
        Returns: boolean
      }
      end_workbook_first_pages: {
        Args: {
          p_ai_calls: Json
          p_error: string
          p_id: string
          p_lease: string
          p_outcome: string
        }
        Returns: boolean
      }
      exclude_workbook_run_ai: {
        Args: { p_note: string; p_provider: string; p_run: string }
        Returns: boolean
      }
      expire_scan_photos: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      fail_workbook_run: {
        Args: { p_error: string; p_lease: string; p_run: string }
        Returns: boolean
      }
      family_copy_sources: { Args: { p: string }; Returns: Json }
      family_deletion_candidates: {
        Args: { after_id: string; page_size?: number }
        Returns: {
          parent_id: string
        }[]
      }
      family_deletion_cursor: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      family_deletion_start_customers: {
        Args: { p: string }
        Returns: {
          customer: string
        }[]
      }
      family_last_activity: { Args: { p: string }; Returns: string }
      family_plan_begun: {
        Args: { p_parent: string }
        Returns: boolean
      }
      family_plan_offer: {
        Args: { p_agreed_cents: number; p_child: string; p_parent: string }
        Returns: Json
      }
      family_plan_offer_v2: {
        Args: { p_agreed_cents: number; p_child: string; p_parent: string }
        Returns: Json
      }
      family_plan_offer_v3: {
        Args: { p_agreed_cents: number; p_child: string; p_parent: string }
        Returns: Json
      }
      family_plan_price: {
        Args: { p_agreed_cents: number; p_card: string; p_parent: string }
        Returns: number
      }
      family_plan_start_answer: {
        Args: {
          p_admitted: boolean
          p_row: Omit<
            Database["public"]["Tables"]["plan_starts"]["Row"],
            Database["public"]["Tables"]["plan_starts"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      family_plan_start_open: { Args: { p: string }; Returns: boolean }
      family_plan_start_terms: {
        Args: { p_card: string; p_generation: number }
        Returns: Json
      }
      family_retention_candidates: {
        Args: { after_id: string; page_size?: number }
        Returns: {
          cards: Json
          last_activity: string
          parent_id: string
          queued: boolean
        }[]
      }
      family_retention_cards: { Args: { p: string }; Returns: Json }
      family_retention_due: { Args: { p: string }; Returns: boolean }
      family_signup_promo: { Args: { p_parent: string }; Returns: string }
      finalize_ai_cost_history: {
        Args: { p_export_id: string }
        Returns: boolean
      }
      finish_booking_signup: {
        Args: { booking_ref: string; customer: string }
        Returns: boolean
      }
      finish_card_lock: {
        Args: {
          p_card: string
          p_session: string
          p_token: string
          p_wrote: boolean
        }
        Returns: Json
      }
      finish_card_update: {
        Args: { p_card: string; p_parent: string; p_session: string }
        Returns: string
      }
      finish_customer_alerts: { Args: { p_keys: string[] }; Returns: number }
      finish_family_payment_operation: {
        Args: {
          p: string
          resource_id: string
          resource_kind: string
          resource_state: string
          token: string
        }
        Returns: undefined
      }
      finish_family_plan_start: {
        Args: {
          p_card: string
          p_email: boolean
          p_first_charge: string
          p_generation: number
          p_state: string
          p_subscription: string
        }
        Returns: boolean
      }
      finish_photo_check:
        | {
            Args: {
              p_id: string
              p_parent: string
              p_result: Json
              p_token: string
            }
            Returns: boolean
          }
        | {
            Args: {
              p_access: string
              p_id: string
              p_parent: string
              p_result: Json
              p_token: string
            }
            Returns: boolean
          }
      finish_plan_control: {
        Args: { p_id: string; p_state: string }
        Returns: undefined
      }
      finish_plan_start: {
        Args: {
          p_card: string
          p_email: boolean
          p_first_charge: string
          p_generation: number
          p_state: string
          p_subscription: string
        }
        Returns: boolean
      }
      finish_report_workbook_1_plan: {
        Args: {
          p_attempt: string
          p_child: string
          p_claimed_at: string
          p_parent: string
          p_plan?: Json
        }
        Returns: boolean
      }
      finish_scan_calibration: {
        Args: {
          p_bytes: number
          p_id: string
          p_parent: string
          p_result: Json
          p_state: string
          p_token: string
        }
        Returns: string
      }
      finish_scan_photo: {
        Args: { p_bytes: number; p_id: string; p_parent: string }
        Returns: string
      }
      finish_unmatched_scan: {
        Args: {
          p_bytes: number
          p_id: string
          p_parent: string
          p_reason: string
        }
        Returns: boolean
      }
      finish_workbook_edit: {
        Args: {
          p_content: Json
          p_error: string
          p_id: string
          p_lease: string
          p_problems: Json
          p_rendering: Json
        }
        Returns: Json
      }
      finish_workbook_first_pages: {
        Args: {
          p_ai_calls: Json
          p_id: string
          p_lease: string
          p_result: Json
        }
        Returns: boolean
      }
      finish_workbook_layout_edit: {
        Args: {
          p_error: string
          p_id: string
          p_lease: string
          p_rendering: Json
          p_results: Json
        }
        Returns: Json
      }
      finish_workbook_question_edit_checked: {
        Args: {
          p_content: Json
          p_error: string
          p_id: string
          p_lease: string
          p_problems: Json
          p_rendering: Json
        }
        Returns: Json
      }
      finish_workbook_run: {
        Args: {
          p_draft: string
          p_lease: string
          p_render_problems: Json
          p_rendering: Json
          p_run: string
        }
        Returns: boolean
      }
      finish_workbook_scan_reminder: {
        Args: {
          p_attempt: string
          p_email_id?: string
          p_message: string
          p_outcome: string
        }
        Returns: Json
      }
      frame_workbook_edit: {
        Args: { p_frame: Json; p_id: string; p_lease: string }
        Returns: Json
      }
      grant_maya_minutes:
        | {
            Args: {
              p_call: string
              p_call_seconds: number
              p_child: string
              p_kind: string
              p_min_seconds: number
              p_parent: string
              p_period: string
              p_period_seconds: number
            }
            Returns: {
              granted: number
              used_before: number
            }[]
          }
        | {
            Args: {
              p_call: string
              p_call_seconds: number
              p_child: string
              p_kind: string
              p_min_seconds: number
              p_parent: string
              p_period: string
              p_period_seconds: number
              p_period_start: string
            }
            Returns: {
              granted: number
              used_before: number
            }[]
          }
      has_family_free_month: {
        Args: { p_parent: string }
        Returns: boolean
      }
      hold_next_book_snapshot: {
        Args: { p_book: string; p_delivery_audit: number }
        Returns: Json
      }
      hold_scan_photos: {
        Args: { p_ids: string[]; p_parent: string; p_seconds: number }
        Returns: string[]
      }
      identify_scan_photo: {
        Args: {
          p_height: number
          p_id: string
          p_parent: string
          p_token: string
          p_width: number
        }
        Returns: string
      }
      ingest_ai_cost_history_rows: {
        Args: { p_export_id: string; p_rows: Json }
        Returns: undefined
      }
      ingest_openrouter_provider_receipts: {
        Args: { p_rows: Json }
        Returns: undefined
      }
      insert_report_event: {
        Args: {
          p_event: string
          p_key: string
          p_parent: string
          p_time: string
        }
        Returns: boolean
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_v2_family: { Args: { p: string }; Returns: boolean }
      issue_sign_in_link: {
        Args: {
          p_child: string
          p_max: number
          p_parent: string
          p_token_hash: string
          p_ttl_seconds: number
        }
        Returns: string
      }
      join_assessment_waitlist: {
        Args: { p_email: string; p_grade: number; p_promo_code?: string }
        Returns: boolean
      }
      link_booking_family: {
        Args: { pid: string; sid: number }
        Returns: undefined
      }
      list_workbook_scan_clock_requests: {
        Args: { p_limit: number }
        Returns: Json
      }
      list_workbook_scan_recovery_books: {
        Args: { p_after?: string; p_kind: string; p_limit: number }
        Returns: Json
      }
      lock_assessment_block: {
        Args: {
          p_adaptive: Json
          p_answers: Json
          p_assessment: string
          p_expected: number
          p_resume_until: string
        }
        Returns: string
      }
      lock_booking_email: { Args: { mail: string }; Returns: undefined }
      lock_maya_family: { Args: { p: string }; Returns: undefined }
      lock_maya_family_list: { Args: { p: string }; Returns: undefined }
      lock_stage1: {
        Args: { p_answers: Json; p_assessment: string; p_route: string }
        Returns: string
      }
      lock_stage2: {
        Args: {
          p_answers: Json
          p_assessment: string
          p_resume_until: string
          p_stage3_route: string
        }
        Returns: string
      }
      mark_sheet_results_revision: {
        Args: { p_child: string; p_marks_version: number }
        Returns: Json
      }
      mark_workbook: {
        Args: {
          p_by: string
          p_by_email: string
          p_to: string
          p_workbook: string
        }
        Returns: Json
      }
      maya_chat_fates_valid: { Args: { p_fates: Json }; Returns: boolean }
      maya_minutes_used:
        | {
            Args: {
              p_child: string
              p_kind: string
              p_parent: string
              p_period: string
            }
            Returns: number
          }
        | {
            Args: {
              p_child: string
              p_kind: string
              p_parent: string
              p_period_start: string
            }
            Returns: number
          }
      maya_notice_plan_kinds: { Args: { p_parent: string }; Returns: string[] }
      maya_spend_used: {
        Args: { p_child: string; p_month: string; p_week: string }
        Returns: {
          month_micros: number
          week_micros: number
        }[]
      }
      my_family_deletion_state: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      normalized_scan_time_log: { Args: { p_reading: Json }; Returns: Json }
      note_card_checked: { Args: { p_card: string }; Returns: undefined }
      note_plan_cancel_alert: {
        Args: { p_id: string; p_state: string }
        Returns: undefined
      }
      note_plan_read_tried: { Args: { p_child: string }; Returns: undefined }
      note_plan_start_alert: {
        Args: {
          p_card: string
          p_email_id: string
          p_error: string
          p_generation: number
          p_state: string
        }
        Returns: boolean
      }
      note_plan_start_email: {
        Args: { p_card: string; p_generation: number; p_state: string }
        Returns: boolean
      }
      note_plan_start_email_send: {
        Args: {
          p_card: string
          p_email_id: string
          p_error: string
          p_generation: number
          p_status: string
          p_token: string
        }
        Returns: boolean
      }
      note_plan_start_read_tried: {
        Args: { p_child: string }
        Returns: undefined
      }
      note_v2_scan_coverage: {
        Args: { p_notices: string[]; p_workbook: string }
        Returns: Json
      }
      note_workbook_approved_with_new_marks: {
        Args: {
          p_by: string
          p_by_email: string
          p_detail: Json
          p_draft: string
        }
        Returns: Json
      }
      note_workbook_book1_baseline_try: {
        Args: { p_draft: string; p_revision: number }
        Returns: Json
      }
      note_workbook_scan_reminder_unreachable: {
        Args: { p_parent: string }
        Returns: string
      }
      observe_assessment_outcome: {
        Args: { p_attempt: string; p_event: string; p_parent: string }
        Returns: boolean
      }
      open_assessment_report: {
        Args: { p_attempt: string; p_offer: boolean; p_parent: string }
        Returns: boolean
      }
      pacific_day: { Args: { ts: string }; Returns: string }
      pacific_day_start: { Args: { d: string }; Returns: string }
      parent_explanation_command: {
        Args: {
          p_action: string
          p_data?: Json
          p_parent: string
          p_photo: string
          p_token: string
        }
        Returns: Json
      }
      parent_maya_note_sessions: {
        Args: { p_calls: string[] }
        Returns: {
          call_id: string
          channel: string
          started_at: string
        }[]
      }
      parent_reads_workbook: { Args: { p_workbook: string }; Returns: boolean }
      parent_reads_workbook_folder: {
        Args: { p_folder: string }
        Returns: boolean
      }
      pending_family_payment_operations: {
        Args: { after_id: string; p: string; page_size?: number; token: string }
        Returns: {
          customer_id: string
          kind: string
          object_id: string
        }[]
      }
      photo_check_access_open: {
        Args: { p_access: string; p_id: string; p_parent: string }
        Returns: boolean
      }
      photo_check_eligible: { Args: { p_parent: string }; Returns: boolean }
      photo_check_plan_open: {
        Args: { p_id: string; p_parent: string }
        Returns: boolean
      }
      pin_workbook_run_draft_key: {
        Args: { p_by: string; p_by_email: string; p_key: string; p_run: string }
        Returns: Json
      }
      ping: { Args: Record<PropertyKey, never>; Returns: number }
      place_review_on_page: {
        Args: { p_actor: string; p_book: number; p_id: string; p_page: number }
        Returns: {
          already_sent: boolean
          child_id: string
          old_photo_id: string
          parent_id: string
        }[]
      }
      place_scan_manual_review: {
        Args: { p_actor: string; p_id: string }
        Returns: {
          old_photo_id: string
          parent_id: string
        }[]
      }
      plan_control_context: {
        Args: { p_card: string; p_parent: string }
        Returns: Json
      }
      plan_control_operation: {
        Args: { p_card: string; p_parent: string; p_token: string }
        Returns: Json
      }
      plan_control_owner: {
        Args: { p_card: string; p_parent: string }
        Returns: string
      }
      plan_mailing_obligations: {
        Args: { p_child: string; p_number: number }
        Returns: {
          target: number
          weeks: number
        }[]
      }
      plan_mailing_weeks: {
        Args: { p_child: string; p_number: number; p_parent: string }
        Returns: number
      }
      plan_start_answer: {
        Args: {
          p_admitted: boolean
          p_row: Omit<
            Database["public"]["Tables"]["plan_starts"]["Row"],
            Database["public"]["Tables"]["plan_starts"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      plan_start_terms: {
        Args: { p_card: string; p_generation: number }
        Returns: Json
      }
      press_plan_restart: {
        Args: { p_parent: string; p_pressed_at: string; p_preview: string }
        Returns: boolean
      }
      preview_plan_restart: {
        Args: {
          p_card: string
          p_generation: number
          p_parent: string
          p_version: string
        }
        Returns: string
      }
      propose_workbook_scan_inactivity: {
        Args: {
          p_activity: string
          p_anchor: string
          p_book: string
          p_clock_version: string
          p_context: Json
          p_delivery_audit: number
          p_due: string
        }
        Returns: Json
      }
      publish_v2_workbook: { Args: { p_payload: Json }; Returns: Json }
      purge_customer_activity: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      queue_customer_alerts: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      queue_report_workbook_preview: {
        Args: {
          p_attempt: string
          p_child: string
          p_input_key: string
          p_parent: string
          p_plan: Json
        }
        Returns: string
      }
      queue_workbook_edit: {
        Args: {
          p_action: string
          p_by: string
          p_draft: string
          p_email: string
          p_item: Json
          p_note: string
          p_page: number
          p_question: number
          p_revision: number
          p_runner: string
        }
        Returns: Json
      }
      queue_workbook_first_pages: {
        Args: { p_assessment: string; p_by: string; p_runner: string }
        Returns: Json
      }
      queue_workbook_layout_edit: {
        Args: {
          p_by: string
          p_draft: string
          p_email: string
          p_plan: Json
          p_revision: number
        }
        Returns: Json
      }
      read_family_delete_code: {
        Args: { p_parent: string }
        Returns: {
          out_expires_at: string
          out_hash: string
        }[]
      }
      read_family_payment_progress: {
        Args: { customer: string; p: string; token: string }
        Returns: Json
      }
      read_maya_memory: {
        Args: {
          p_child: string
          p_focus?: Json
          p_notice: string
          p_parent: string
          p_version: string
        }
        Returns: Json
      }
      read_report_workbook_preview_page: {
        Args: {
          p_id: string
          p_input_key: string
          p_page: number
          p_parent: string
        }
        Returns: string
      }
      read_workbook_scan_inactivity_context: {
        Args: { p_book: string }
        Returns: Json
      }
      read_workbook_scan_reminder_due: {
        Args: { p_parent: string }
        Returns: Json
      }
      reconcile_family_plan_reservations: {
        Args: { p_parent: string }
        Returns: undefined
      }
      reconcile_scan_cleanup: { Args: { p_id: string }; Returns: boolean }
      reconcile_workbook_scan_progress: {
        Args: { p_books: string[] }
        Returns: Json
      }
      record_card_update: {
        Args: {
          p_card: string
          p_parent: string
          p_payment_method: string
          p_session: string
          p_session_created_at: string
        }
        Returns: Json
      }
      record_customer_activity: {
        Args: {
          p_actor: string
          p_book: string
          p_child: string
          p_event: string
          p_note?: string
          p_page: string
          p_parent: string
          p_request: string
        }
        Returns: string
      }
      record_customer_plan_actor: {
        Args: { p_actor: string; p_card: string; p_generation: number }
        Returns: string
      }
      record_maya_wordings: {
        Args: { p_child: string; p_heard: Json; p_max: number }
        Returns: number
      }
      record_plan_checkout_notice: {
        Args: { p_session: string; p_version: string }
        Returns: undefined
      }
      record_plan_checkout_terms_v2: {
        Args: {
          p_agreed_cents: number
          p_card: string
          p_currency: string
          p_ends_at?: string
          p_monthly_cents: number
          p_session: string
          p_window: string
        }
        Returns: boolean
      }
      record_plan_checkout_terms: {
        Args: {
          p_agreed_cents: number
          p_card: string
          p_ends_at?: string
          p_monthly_cents: number
          p_session: string
          p_window: string
        }
        Returns: boolean
      }
      record_problem: {
        Args: {
          p_area: string
          p_count?: number
          p_fingerprint: string
          p_source: string
          p_title: string
          p_what: string
        }
        Returns: {
          alert: boolean
          problem_id: string
          was_held: number
        }[]
      }
      record_reminder_click: {
        Args: {
          p_assessment: string
          p_child: string
          p_kind: string
          p_parent: string
        }
        Returns: undefined
      }
      record_report_call_booking: {
        Args: { p_booking_hash: string; p_key: string }
        Returns: string
      }
      record_report_card_v1: {
        Args: {
          p_attempt: string
          p_card: string
          p_check_region: boolean
          p_country: string
          p_customer: string
          p_detail: string
          p_offered: boolean
          p_plan: string
          p_price: number
          p_province: string
          p_report_only: boolean
          p_saved_at: string
          p_session: string
          p_setup_intent: string
        }
        Returns: Json
      }
      record_report_checkout: {
        Args: {
          p_card: string
          p_customer: string
          p_metadata: Json
          p_payment_method: string
          p_plan: string
          p_price: number
          p_saved_at: string
          p_session: string
          p_setup_intent?: string
        }
        Returns: Json
      }
      record_report_checkout_failure: {
        Args: { p_key: string; p_parent: string }
        Returns: boolean
      }
      record_report_checkout_with_events: {
        Args: {
          p_card: string
          p_customer: string
          p_metadata: Json
          p_payment_method: string
          p_plan: string
          p_price: number
          p_saved_at: string
          p_session: string
          p_setup_intent?: string
        }
        Returns: Json
      }
      record_report_email_click: {
        Args: { p_parent: string; p_report: string }
        Returns: undefined
      }
      record_report_event: {
        Args: { p_event: string; p_key: string; p_parent: string }
        Returns: boolean
      }
      record_skill_state_changes: {
        Args: {
          p_build: string
          p_child: string
          p_parent: string
          p_states: Json
        }
        Returns: number
      }
      record_workbook_book1_baseline_pending: {
        Args: {
          p_draft: string
          p_reason: string
          p_revision: number
          p_run: string
        }
        Returns: Json
      }
      record_workbook_scan_delivery_calendar: {
        Args: {
          p_backstop: string
          p_book: string
          p_clock_version: string
          p_delivered: string
          p_delivery_audit: number
          p_override: boolean
          p_zone: string
        }
        Returns: Json
      }
      record_workbook_second_try: {
        Args: {
          p_based_on_version: number
          p_baseline: string
          p_evidence_reference: string
          p_help: string
          p_id: string
          p_item_row: string
          p_result: string
        }
        Returns: Json
      }
      record_workbook_start: {
        Args: {
          p_child: string
          p_level: string
          p_level_test_state: string
          p_pages_request: string
          p_parent: string
          p_start_sheet: string
        }
        Returns: string
      }
      recover_maya_chat_message: {
        Args: { p_child: string; p_parent: string }
        Returns: Json
      }
      recover_scan_marking: { Args: { p_limit?: number }; Returns: Json }
      recover_scan_marking_oldest: { Args: { p_limit?: number }; Returns: Json }
      recover_scan_photo: {
        Args: { p_id: string; p_parent: string }
        Returns: string
      }
      recover_scan_time_log: {
        Args: { p_parent: string; p_photo: string }
        Returns: boolean
      }
      recover_scan_time_logs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      redact_child_email_logs: {
        Args: { c: string; p: string }
        Returns: undefined
      }
      referral_account: { Args: { p: string }; Returns: string }
      referral_command: { Args: { p_command: Json }; Returns: Json }
      referral_next_read: { Args: Record<PropertyKey, never>; Returns: number }
      referral_operation_json: {
        Args: {
          o: Omit<
            Database["public"]["Tables"]["referral_operations"]["Row"],
            Database["public"]["Tables"]["referral_operations"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      refresh_scan_marking_evaluation_price: {
        Args: {
          p_details: string
          p_endpoint: string
          p_evidence: string
          p_maximum: number
          p_model: string
          p_previous_evidence: string
        }
        Returns: Json
      }
      refuse_plan_start: {
        Args: {
          p_card: string
          p_claim: string
          p_final?: boolean
          p_generation: number
        }
        Returns: boolean
      }
      register_report_checkout: {
        Args: {
          p_card: string
          p_customer: string
          p_report: string
          p_session: string
          p_version: string
        }
        Returns: Json
      }
      reject_scan_photo: {
        Args: { p_id: string; p_parent: string; p_reason: string }
        Returns: string
      }
      release_card_lock: {
        Args: { p_card: string; p_token: string }
        Returns: boolean
      }
      release_child_deletion: {
        Args: { c: string; p: string; token: string }
        Returns: undefined
      }
      release_family_deletion: {
        Args: { p: string; token: string }
        Returns: undefined
      }
      release_family_finish: {
        Args: { p_claim: string; p_user: string }
        Returns: undefined
      }
      release_plan_start_email: {
        Args: { p_card: string; p_generation: number; p_token: string }
        Returns: boolean
      }
      release_scan_calibration_timeout: {
        Args: { p_id: string; p_parent: string; p_token: string }
        Returns: boolean
      }
      release_scan_holds: {
        Args: { p_ids: string[]; p_parent: string }
        Returns: string[]
      }
      release_scan_photo: {
        Args: { p_id: string; p_parent: string }
        Returns: string
      }
      release_workbook_edit: {
        Args: { p_id: string; p_lease: string }
        Returns: boolean
      }
      release_workbook_scan_reminder: {
        Args: { p_attempt: string; p_message: string }
        Returns: Json
      }
      rename_child: {
        Args: {
          p_child: string
          p_first_name: string
          p_parent: string
          p_stale_seconds: number
        }
        Returns: string
      }
      renew_family_deletion: {
        Args: { p: string; token: string }
        Returns: boolean
      }
      renew_family_deletion_work: {
        Args: { p: string; token: string }
        Returns: boolean
      }
      renew_workbook_first_pages: {
        Args: { p_id: string; p_lease: string }
        Returns: boolean
      }
      renew_workbook_run: {
        Args: { p_lease: string; p_run: string }
        Returns: boolean
      }
      reopen_scan_calibration: {
        Args: {
          p_id: string
          p_lease_seconds?: number
          p_parent: string
          p_sheet_check: number
          p_token: string
        }
        Returns: Json
      }
      reopen_scan_calibration_v2: {
        Args: {
          p_id: string
          p_lease_seconds?: number
          p_parent: string
          p_sheet_check: number
          p_token: string
        }
        Returns: Json
      }
      replace_ready_scan_photo: {
        Args: { p_old: string; p_page: string; p_parent: string }
        Returns: string
      }
      replace_unfinished_scan_photo: {
        Args: {
          p_bytes: number
          p_height: number
          p_id: string
          p_parent: string
          p_token: string
          p_width: number
        }
        Returns: string
      }
      report_card_methods_in_use_v1: {
        Args: { p_customer: string }
        Returns: string[]
      }
      report_checkout_billing: { Args: { p_card: string }; Returns: Json }
      report_checkout_eligible: { Args: { p_child: string }; Returns: boolean }
      report_checkout_latest: {
        Args: { p_child: string; p_parent: string }
        Returns: {
          access_token_hash: string
          child_id: string | null
          claimed_at: string | null
          committed_start: boolean | null
          completed_at: string | null
          created_child_on_claim: boolean | null
          facts: Json | null
          flags: Json | null
          grade: number
          id: string
          ladder_versions: NonNullable<Json>
          last_answer_at: string | null
          parent_id: string | null
          report_only: boolean
          result: Json | null
          results_email_attempts: number
          results_email_claimed_at: string | null
          results_email_id: string | null
          results_email_retry_at: string | null
          results_email_started_at: string | null
          resume_email_count: number
          resume_until: string
          retake_of: string | null
          rules: NonNullable<Json>
          rules_version: string
          rushed_seen_at: string | null
          seed: number
          start_decided_at: string | null
          start_outcome: string | null
          started_at: string
          status: string
          team_notified_at: string | null
          workbook_1_plan: Json | null
          workbook_1_plan_claimed_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "assessment_v2_attempts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      report_checkout_placement: {
        Args: {
          p_attempt: Omit<
            Database["public"]["Tables"]["assessment_v2_attempts"]["Row"],
            Database["public"]["Tables"]["assessment_v2_attempts"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      report_checkout_start: {
        Args: {
          p_attempt: Omit<
            Database["public"]["Tables"]["assessment_v2_attempts"]["Row"],
            Database["public"]["Tables"]["assessment_v2_attempts"]["ComputedFields"]
          >
        }
        Returns: {
          level_id: string
          sheet_id: string
          snapshot_hash: string
        }[]
      }
      report_checkout_status: {
        Args: { p_attempt: string; p_parent: string }
        Returns: Json
      }
      report_event_key_for: {
        Args: { p_attempt: string; p_parent: string }
        Returns: string
      }
      report_retake_status: {
        Args: { p_attempt: string; p_parent: string }
        Returns: Json
      }
      report_retries_due: {
        Args: { p_email_age_s: number; p_limit: number; p_min_age_s: number }
        Returns: {
          out_assessment: string
          out_attempts: number
        }[]
      }
      report_retry_may_email: {
        Args: {
          p_assessment: string
          p_email_age_s: number
          p_min_age_s: number
        }
        Returns: boolean
      }
      report_retry_need: {
        Args: {
          p_assessment: string
          p_at: string
          p_email_age_s: number
          p_min_age_s: number
        }
        Returns: string
      }
      report_v2_results_email_is_due: {
        Args: {
          a: Omit<
            Database["public"]["Tables"]["assessment_v2_attempts"]["Row"],
            Database["public"]["Tables"]["assessment_v2_attempts"]["ComputedFields"]
          >
          at_time: string
        }
        Returns: boolean
      }
      request_child_deletion_held: {
        Args: { c: string; hold: string; p: string }
        Returns: string
      }
      request_family_deletion: {
        Args: { confirmation: string; p: string }
        Returns: string
      }
      request_parent_family_deletion: {
        Args: { check_only?: boolean; p: string }
        Returns: string
      }
      request_parent_family_deletion_held: {
        Args: { hold: string; p: string }
        Returns: string
      }
      request_scan_manual_review: {
        Args: { p_id: string; p_parent: string }
        Returns: boolean
      }
      reseed_workbook_first_pages: {
        Args: {
          p_ai_calls: Json
          p_error: string
          p_id: string
          p_lease: string
        }
        Returns: boolean
      }
      reserve_maya_spend: {
        Args: {
          p_call: string
          p_charge: string
          p_child: string
          p_force: boolean
          p_id: string
          p_micros: number
          p_month: string
          p_parent: string
          p_week: string
          p_week_cap: number
          p_what: string
        }
        Returns: {
          month_micros: number
          ok: boolean
          over: string
        }[]
      }
      reserve_scan_marking_evaluation: {
        Args: {
          p_attempt: string
          p_endpoint: string
          p_evidence: string
          p_maximum: number
          p_model: string
          p_pixels: number
          p_run: string
          p_run_maximum: number
        }
        Returns: Json
      }
      reserve_scan_marking_evaluation_checked: {
        Args: {
          p_attempt: string
          p_endpoint: string
          p_evidence: string
          p_maximum: number
          p_model: string
          p_pixels: number
          p_run: string
          p_run_maximum: number
        }
        Returns: Json
      }
      reserve_scan_marking_physical_evaluation_checked: {
        Args: {
          p_attempt: string
          p_endpoint: string
          p_evidence: string
          p_maximum: number
          p_model: string
          p_pixels: number
          p_run: string
          p_run_maximum: number
        }
        Returns: Json
      }
      reserve_workbook_edit_call: {
        Args: {
          p_hash: string
          p_id: string
          p_kind: string
          p_lease: string
          p_page: number
          p_question: string
        }
        Returns: Json
      }
      resolve_scan_marking_evaluation_full_reservation: {
        Args: {
          p_actor: string
          p_attempt: string
          p_evidence: Json
          p_id: string
          p_run: string
        }
        Returns: boolean
      }
      resume_workbook_run:
        | {
            Args: { p_lease: string; p_run: string; p_stale_seconds: number }
            Returns: boolean
          }
        | {
            Args: {
              p_lease: string
              p_run: string
              p_runner: string
              p_stale_seconds: number
            }
            Returns: boolean
          }
      retain_scan_manual_review: {
        Args: {
          p_bytes: number
          p_height: number
          p_id: string
          p_old: string
          p_page: string
          p_parent: string
          p_token: string
          p_width: number
        }
        Returns: boolean
      }
      retained_scan_manual_reviews: {
        Args: { p_ids: string[] }
        Returns: string[]
      }
      retake_next_book_snapshot: {
        Args: {
          p_actor: string
          p_draft: string
          p_email: string
          p_snapshot: string
        }
        Returns: Json
      }
      retry_workbook_run: {
        Args: { p_error: string; p_lease: string; p_run: string }
        Returns: boolean
      }
      reverify_parent_explanation_price: {
        Args: { p_error?: string; p_metadata: Json }
        Returns: string
      }
      reward_starts_to_settle: { Args: { p_card: string }; Returns: Json }
      route_workbook_run: {
        Args: { p_run: string; p_runner: string; p_stale_seconds: number }
        Returns: string
      }
      save_assessment_receipts: {
        Args: {
          p_attempt: string
          p_observed_at: string
          p_parent: string
          p_receipts: Json
          p_subscription: string
        }
        Returns: boolean
      }
      save_child_plan_state:
        | {
            Args: {
              p_customer: string
              p_ending_free: boolean
              p_ends_at: string
              p_event_at: string
              p_event_id: string
              p_kind: string
              p_monthly_cents: number
              p_next_charge_at: string
              p_read_at: string
            }
            Returns: string
          }
        | {
            Args: {
              p_customer: string
              p_ending_free: boolean
              p_ends_at: string
              p_event_at: string
              p_event_id: string
              p_kind: string
              p_monthly_cents: number
              p_next_charge_at: string
              p_read_order: number
            }
            Returns: string
          }
      save_child_profile_and_skill_changes: {
        Args: {
          p_assessment: string
          p_changes: Json
          p_child: string
          p_expected: string
          p_parent: string
          p_profile: Json
          p_schema_version: number
        }
        Returns: Json
      }
      save_child_profile_and_skill_changes_from_tests: {
        Args: {
          p_assessment: string
          p_changes: Json
          p_child: string
          p_expected: string
          p_parent: string
          p_profile: Json
          p_schema_version: number
          p_tests: string[]
        }
        Returns: Json
      }
      save_curriculum_signoffs: {
        Args: {
          p_actor_email: string
          p_actor_id: string
          p_approved: boolean
          p_expected_updated_at: string
          p_founder: string
          p_level: string
          p_note: string
          p_scope: string
          p_topic_numbers: number[]
        }
        Returns: string
      }
      save_family_payment_progress: {
        Args: {
          after_id: string
          customer: string
          finished: boolean
          head_id: string
          p: string
          token: string
        }
        Returns: undefined
      }
      save_family_test_copy: {
        Args: { p: string; test_copy: Json; test_id: string; token: string }
        Returns: boolean
      }
      save_marked_child_profile: {
        Args: {
          p_assessment: string
          p_changes: Json
          p_child: string
          p_expected: string
          p_marking_revision: number
          p_parent: string
          p_profile: Json
          p_schema_version: number
          p_tests: string[]
        }
        Returns: Json
      }
      save_maya_call_ink: {
        Args: {
          p_after_end_ms: number
          p_child: string
          p_gap_ms: number
          p_id: string
          p_ink: Json
          p_parent: string
        }
        Returns: string
      }
      save_maya_memory: {
        Args: {
          p_action: string
          p_child: string
          p_notice: string
          p_parent: string
          p_preference: string
          p_revision: number
          p_version: string
        }
        Returns: number
      }
      save_next_book_plan: {
        Args: {
          p_consumed: Json
          p_held: Json
          p_plan_hash: string
          p_plan_input: Json
          p_snapshot: string
        }
        Returns: Json
      }
      save_next_book_snapshot: {
        Args: { p_data: Json; p_hash: string; p_id: string }
        Returns: Json
      }
      save_social_pull: {
        Args: {
          p_account_id: string
          p_audience: Json
          p_days: Json
          p_name: string
          p_platform: string
          p_post_reads: Json
          p_posts: Json
          p_read_at: string
        }
        Returns: undefined
      }
      save_workbook_comment: {
        Args: {
          p_by: string
          p_comment: Json
          p_delete?: boolean
          p_draft: string
          p_email: string
          p_revision: number
        }
        Returns: Json
      }
      save_workbook_first_pages_part: {
        Args: {
          p_id: string
          p_key: string
          p_lease: string
          p_part: string
          p_value: Json
        }
        Returns: boolean
      }
      save_workbook_rendering: { Args: { p_rendering: Json }; Returns: Json }
      save_workbook_run_ai_calls: {
        Args: { p_calls: Json; p_run: string }
        Returns: number
      }
      save_workbook_run_ai_calls_v2: {
        Args: { p_calls: Json; p_run: string }
        Returns: number
      }
      save_workbook_run_call: {
        Args: {
          p_call: Json
          p_lease: string
          p_page: number
          p_run: string
          p_seq: number
        }
        Returns: boolean
      }
      save_workbook_run_draft: {
        Args: {
          p_draft: Json
          p_failed: number
          p_failed_pages: number
          p_lease: string
          p_levels: number[]
          p_model: string
          p_not_checked: number
          p_number: number
          p_pages: number
          p_profile_build: string
          p_questions: number
          p_run: string
          p_schema_version: number
        }
        Returns: string
      }
      save_workbook_run_frame: {
        Args: { p_frame: Json; p_lease: string; p_run: string }
        Returns: boolean
      }
      save_workbook_run_gates: {
        Args: { p_lease: string; p_rows: Json; p_run: string }
        Returns: boolean
      }
      save_workbook_run_page: {
        Args: { p_lease: string; p_number: number; p_page: Json; p_run: string }
        Returns: boolean
      }
      save_workbook_run_solves: {
        Args: { p_lease: string; p_logs: Json; p_run: string }
        Returns: boolean
      }
      scan_active_jobs: { Args: { p_parent: string }; Returns: number }
      scan_child_images_live: { Args: { p_child: string }; Returns: boolean }
      scan_manual_review_queue: {
        Args: { p_id?: string; p_with_tests?: boolean }
        Returns: {
          book_number: number
          page_number: number
          parent_id: string
          photo_id: string
          requested_at: string
        }[]
      }
      scan_marking_automatic_command: {
        Args: {
          p_action: string
          p_data?: Json
          p_parent: string
          p_photo: string
          p_token: string
        }
        Returns: Json
      }
      scan_marking_command: {
        Args: {
          p_action: string
          p_data?: Json
          p_parent: string
          p_photo: string
          p_token: string
        }
        Returns: Json
      }
      scan_marking_evaluation_has_generation: {
        Args: { p: Json }
        Returns: boolean
      }
      scan_marking_evaluation_policy: { Args: { p: Json }; Returns: Json }
      scan_marking_saved_command: {
        Args: {
          p_action: string
          p_data?: Json
          p_parent: string
          p_photo: string
          p_token: string
        }
        Returns: Json
      }
      scan_marking_sheet_current: { Args: { p_result: Json }; Returns: boolean }
      scan_photo_is_active: {
        Args: { p_created: string; p_expires: string; p_state: string }
        Returns: boolean
      }
      scan_review_admin_items: {
        Args: { p_with_tests?: boolean }
        Returns: {
          book_number: number
          child_name: string
          created_at: string
          page_number: number
          photo_id: string
          placed: boolean
          reason: string
          requested_at: string
        }[]
      }
      scan_review_offers: {
        Args: { p_child: string; p_parent: string }
        Returns: {
          page_number: number
          photo_id: string
          placed: boolean
          requested: boolean
        }[]
      }
      scan_session_active: {
        Args: { p_session: string; p_user: string }
        Returns: boolean
      }
      scan_team_waiting_count: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      seed_family_plan_history: {
        Args: { p_parent: string }
        Returns: undefined
      }
      send_due_scan_photos: {
        Args: { p_child: string; p_ids: string[]; p_parent: string }
        Returns: string[]
      }
      send_plan_start: {
        Args: {
          p_card: string
          p_claim: string
          p_generation: number
          p_signup?: boolean
        }
        Returns: boolean
      }
      send_scan_photos: {
        Args: { p_child: string; p_ids: string[]; p_parent: string }
        Returns: string[]
      }
      send_scan_photos_receipt: {
        Args: { p_child: string; p_ids: string[]; p_parent: string }
        Returns: {
          newly_sent: string[]
          sent: string[]
        }[]
      }
      send_workbook_comments: {
        Args: {
          p_by: string
          p_draft: string
          p_email: string
          p_revision: number
          p_runner: string
        }
        Returns: Json
      }
      settle_card_update: {
        Args: { p_card: string; p_confirmed: boolean; p_session: string }
        Returns: Json
      }
      settle_maya_spend: {
        Args: { p_cost: number; p_id: string }
        Returns: boolean
      }
      settle_maya_spend_month: {
        Args: { p_cost: number; p_id: string }
        Returns: string
      }
      settle_report_v2_results_email: {
        Args: {
          p_attempt: string
          p_child: string
          p_claimed_at: string
          p_email_id?: string
          p_parent: string
        }
        Returns: boolean
      }
      settle_scan_marking_evaluation: {
        Args: { p_cost: number; p_id: string }
        Returns: boolean
      }
      spend_family_delete_code: {
        Args: { p_hash: string; p_now: string; p_parent: string }
        Returns: boolean
      }
      stage_scan_retake: {
        Args: { p_id: string; p_old: string; p_parent: string }
        Returns: boolean
      }
      stage_unmatched_scan: {
        Args: {
          p_bytes: number
          p_height: number
          p_hint?: string
          p_id: string
          p_parent: string
          p_reason: string
          p_width: number
        }
        Returns: boolean
      }
      start_report_retake: {
        Args: {
          p_access_token_hash: string
          p_attempt: string
          p_ladder_versions: Json
          p_parent: string
          p_rules: Json
          p_rules_version: string
          p_seed: number
        }
        Returns: string
      }
      start_scan_photo: {
        Args: { p_id: string; p_parent: string }
        Returns: string
      }
      start_workbook_run: {
        Args: {
          p_by: string
          p_by_email: string
          p_child: string
          p_max_attempts: number
          p_stale_seconds: number
        }
        Returns: Json
      }
      stop_workbook_run: {
        Args: { p_by: string; p_by_email: string; p_run: string }
        Returns: string
      }
      submit_feedback: {
        Args: {
          p_child: string
          p_parent: string
          p_product: string
          p_request: string
          p_source: string
          p_text: string
        }
        Returns: string
      }
      take_card_lock: {
        Args: {
          p_card: string
          p_parent?: string
          p_payment_method?: string
          p_seconds: number
          p_session?: string
          p_session_created_at?: string
        }
        Returns: Json
      }
      take_maya_chat_message:
        | {
            Args: {
              p_call: string
              p_child: string
              p_end: string
              p_fingerprint: string
              p_id: string
              p_parent: string
              p_revision: number
              p_start: string
              p_text: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_call: string
              p_child: string
              p_end: string
              p_fates: Json
              p_fingerprint: string
              p_id: string
              p_parent: string
              p_revision: number
              p_start: string
              p_text: string
            }
            Returns: Json
          }
      take_plan_read_order: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      team_end_plan_start: {
        Args: { p_admin: string; p_card: string; p_generation: number }
        Returns: boolean
      }
      tell_family_plan_offer: {
        Args: { p_agreed_cents: number; p_child: string; p_parent: string }
        Returns: Json
      }
      tell_family_plan_offer_v2: {
        Args: { p_agreed_cents: number; p_child: string; p_parent: string }
        Returns: Json
      }
      unhold_scan_photos: {
        Args: { p_ids: string[]; p_parent: string }
        Returns: string[]
      }
      update_child_region: {
        Args: {
          p_child_id: string
          p_country: string
          p_parent_id: string
          p_province: string
          p_subdivision: string
        }
        Returns: Json
      }
      use_workbook_run_attempts: {
        Args: {
          p_lease: string
          p_page: number
          p_run: string
          p_slots: string[]
        }
        Returns: boolean
      }
      void_report_checkout: { Args: { p_child: string }; Returns: undefined }
      withdraw_maya_notice: {
        Args: { p_asked?: string; p_parent: string }
        Returns: boolean
      }
      workbook_book1_access: {
        Args: { p_child: string; p_parent: string }
        Returns: boolean
      }
      workbook_book1_baseline_command: {
        Args: {
          p_action: string
          p_actor: string
          p_child: string
          p_draft: string
          p_hash?: string
          p_parent: string
          p_payload?: string
          p_request: string
          p_run: string
        }
        Returns: Json
      }
      workbook_book1_sources: {
        Args: { p_child: string; p_parent: string; p_workbook: string }
        Returns: Json
      }
      workbook_comment_route: {
        Args: { p_note: string; p_page: Json; p_route?: string }
        Returns: string
      }
      workbook_edit_target_value: { Args: { p_value: Json }; Returns: Json }
      workbook_preview_access: {
        Args: {
          p_book: string
          p_child: string
          p_parent: string
          p_revision: string
        }
        Returns: boolean
      }
      workbook_preview_command: {
        Args: {
          p_action: string
          p_actor: string
          p_book: string
          p_child: string
          p_hash?: string
          p_parent: string
          p_payload?: string
          p_request: string
          p_revision: string
        }
        Returns: Json
      }
      workbook_run_held: {
        Args: { p_lease: string; p_run: string }
        Returns: boolean
      }
      workbook_v2_history_version: {
        Args: { p_child: string; p_parent: string }
        Returns: string
      }
      write_child_sheet_results: {
        Args: { p_child: string; p_marks_version: number; p_results: Json }
        Returns: Json
      }
      write_workbook: {
        Args: { p_schema_version: number; p_workbook: Json }
        Returns: Json
      }
      yield_workbook_run: {
        Args: { p_lease: string; p_run: string }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
