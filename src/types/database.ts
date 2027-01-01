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
    PostgrestVersion: "14.5"
  }
  // 셀프 체크인 스키마(202611020001 · 0002). 직원 화면이 쓰는 표만 — claim_attempts · stay_tokens · deletions 는 apps/checkin 전용.
  checkin: {
    Tables: {
      audit_log: {
        Row: {
          action: string
          actor_user_id: string | null
          at: string
          device_id: string | null
          document_id: string | null
          guest_id: string | null
          id: number
          meta: Json
          organization_id: string
          stay_id: string | null
        }
        Insert: {
          action: string
          actor_user_id?: string | null
          at?: string
          device_id?: string | null
          document_id?: string | null
          guest_id?: string | null
          id?: number
          meta?: Json
          organization_id: string
          stay_id?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          at?: string
          device_id?: string | null
          document_id?: string | null
          guest_id?: string | null
          id?: number
          meta?: Json
          organization_id?: string
          stay_id?: string | null
        }
        Relationships: []
      }
      consents: {
        Row: {
          agreed_at: string
          device_id: string | null
          guest_id: string | null
          id: string
          locale: string
          organization_id: string
          stay_id: string
          terms_version: number
        }
        Insert: {
          agreed_at?: string
          device_id?: string | null
          guest_id?: string | null
          id?: string
          locale: string
          organization_id: string
          stay_id: string
          terms_version: number
        }
        Update: {
          agreed_at?: string
          device_id?: string | null
          guest_id?: string | null
          id?: string
          locale?: string
          organization_id?: string
          stay_id?: string
          terms_version?: number
        }
        Relationships: []
      }
      devices: {
        Row: {
          app_version: string | null
          battery: number | null
          device_model: string | null
          id: string
          last_seen_at: string | null
          name: string
          offline_notified_at: string | null
          organization_id: string
          os_version: string | null
          property_key: string
          registered_at: string
          registered_by: string | null
          revoked_at: string | null
          token_hash: string
        }
        Insert: {
          app_version?: string | null
          battery?: number | null
          device_model?: string | null
          id?: string
          last_seen_at?: string | null
          name: string
          offline_notified_at?: string | null
          organization_id: string
          os_version?: string | null
          property_key: string
          registered_at?: string
          registered_by?: string | null
          revoked_at?: string | null
          token_hash: string
        }
        Update: {
          app_version?: string | null
          battery?: number | null
          device_model?: string | null
          id?: string
          last_seen_at?: string | null
          name?: string
          offline_notified_at?: string | null
          organization_id?: string
          os_version?: string | null
          property_key?: string
          registered_at?: string
          registered_by?: string | null
          revoked_at?: string | null
          token_hash?: string
        }
        Relationships: []
      }
      enrollment_codes: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          device_name: string
          expires_at: string
          organization_id: string
          property_key: string
          used_at: string | null
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          device_name: string
          expires_at?: string
          organization_id: string
          property_key: string
          used_at?: string | null
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          device_name?: string
          expires_at?: string
          organization_id?: string
          property_key?: string
          used_at?: string | null
        }
        Relationships: []
      }
      guest_documents: {
        Row: {
          byte_size: number | null
          captured_at: string
          captured_on: string
          device_id: string | null
          duration_s: number | null
          guest_id: string
          height: number | null
          id: string
          kind: string
          organization_id: string
          replaced_by: string | null
          retain_until: string | null
          sha256: string | null
          storage_path: string
          width: number | null
        }
        Insert: {
          byte_size?: number | null
          captured_at?: string
          captured_on: string
          device_id?: string | null
          duration_s?: number | null
          guest_id: string
          height?: number | null
          id?: string
          kind: string
          organization_id: string
          replaced_by?: string | null
          retain_until?: string | null
          sha256?: string | null
          storage_path: string
          width?: number | null
        }
        Update: {
          byte_size?: number | null
          captured_at?: string
          captured_on?: string
          device_id?: string | null
          duration_s?: number | null
          guest_id?: string
          height?: number | null
          id?: string
          kind?: string
          organization_id?: string
          replaced_by?: string | null
          retain_until?: string | null
          sha256?: string | null
          storage_path?: string
          width?: number | null
        }
        Relationships: []
      }
      guests: {
        Row: {
          address: string | null
          age: number | null
          contact: string | null
          created_at: string
          gender: string | null
          guest_type: string
          has_japan_address: boolean | null
          id: string
          is_representative: boolean
          mrz_raw: string | null
          mrz_valid: boolean | null
          name_roman: string | null
          nationality: string | null
          next_dest: string | null
          no_passport_reason: string | null
          organization_id: string
          passport_number: string | null
          prev_stay: string | null
          source: string
          stay_id: string
          stay_room_id: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          age?: number | null
          contact?: string | null
          created_at?: string
          gender?: string | null
          guest_type?: string
          has_japan_address?: boolean | null
          id?: string
          is_representative?: boolean
          mrz_raw?: string | null
          mrz_valid?: boolean | null
          name_roman?: string | null
          nationality?: string | null
          next_dest?: string | null
          no_passport_reason?: string | null
          organization_id: string
          passport_number?: string | null
          prev_stay?: string | null
          source?: string
          stay_id: string
          stay_room_id?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          age?: number | null
          contact?: string | null
          created_at?: string
          gender?: string | null
          guest_type?: string
          has_japan_address?: boolean | null
          id?: string
          is_representative?: boolean
          mrz_raw?: string | null
          mrz_valid?: boolean | null
          name_roman?: string | null
          nationality?: string | null
          next_dest?: string | null
          no_passport_reason?: string | null
          organization_id?: string
          passport_number?: string | null
          prev_stay?: string | null
          source?: string
          stay_id?: string
          stay_room_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      property_settings: {
        Row: {
          idle_seconds_done: number
          idle_seconds_input: number
          languages: string[]
          mrz_autofill: boolean
          organization_id: string
          property_key: string
          required_fields: Json
          staff_call_enabled: boolean
          staff_pin_hash: string | null
          support_contacts: Json
          terms_text: Json
          terms_version: number
          updated_at: string
          updated_by: string | null
          verification_method: string
          video_seconds_per_guest: number
          welcome_text: Json
        }
        Insert: {
          idle_seconds_done?: number
          idle_seconds_input?: number
          languages?: string[]
          mrz_autofill?: boolean
          organization_id: string
          property_key: string
          required_fields?: Json
          staff_call_enabled?: boolean
          staff_pin_hash?: string | null
          support_contacts?: Json
          terms_text?: Json
          terms_version?: number
          updated_at?: string
          updated_by?: string | null
          verification_method?: string
          video_seconds_per_guest?: number
          welcome_text?: Json
        }
        Update: {
          idle_seconds_done?: number
          idle_seconds_input?: number
          languages?: string[]
          mrz_autofill?: boolean
          organization_id?: string
          property_key?: string
          required_fields?: Json
          staff_call_enabled?: boolean
          staff_pin_hash?: string | null
          support_contacts?: Json
          terms_text?: Json
          terms_version?: number
          updated_at?: string
          updated_by?: string | null
          verification_method?: string
          video_seconds_per_guest?: number
          welcome_text?: Json
        }
        Relationships: []
      }
      sessions: {
        Row: {
          abandoned_at: string | null
          device_id: string | null
          finished_at: string | null
          id: string
          last_step: string | null
          locked_until: string | null
          organization_id: string
          started_at: string
          stay_id: string
          step_payload: Json
        }
        Insert: {
          abandoned_at?: string | null
          device_id?: string | null
          finished_at?: string | null
          id?: string
          last_step?: string | null
          locked_until?: string | null
          organization_id: string
          started_at?: string
          stay_id: string
          step_payload?: Json
        }
        Update: {
          abandoned_at?: string | null
          device_id?: string | null
          finished_at?: string | null
          id?: string
          last_step?: string | null
          locked_until?: string | null
          organization_id?: string
          started_at?: string
          stay_id?: string
          step_payload?: Json
        }
        Relationships: []
      }
      staff_calls: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          device_id: string
          ended_at: string | null
          ended_by: string | null
          id: string
          language: string
          organization_id: string
          property_key: string
          ring_deadline_at: string
          room_name: string
          status: string
          stay_id: string | null
          step: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          device_id: string
          ended_at?: string | null
          ended_by?: string | null
          id?: string
          language: string
          organization_id: string
          property_key: string
          ring_deadline_at: string
          room_name: string
          status?: string
          stay_id?: string | null
          step: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          device_id?: string
          ended_at?: string | null
          ended_by?: string | null
          id?: string
          language?: string
          organization_id?: string
          property_key?: string
          ring_deadline_at?: string
          room_name?: string
          status?: string
          stay_id?: string | null
          step?: string
        }
        Relationships: []
      }
      stay_rooms: {
        Row: {
          id: string
          organization_id: string
          reservation_id: string
          room_id: string | null
          room_label: string
          stay_id: string
        }
        Insert: {
          id?: string
          organization_id: string
          reservation_id: string
          room_id?: string | null
          room_label: string
          stay_id: string
        }
        Update: {
          id?: string
          organization_id?: string
          reservation_id?: string
          room_id?: string | null
          room_label?: string
          stay_id?: string
        }
        Relationships: []
      }
      stays: {
        Row: {
          check_in_date: string
          check_out_date: string
          checked_in_at: string | null
          checked_out_at: string | null
          checked_out_by: string | null
          checkin_code: string | null
          created_at: string
          guest_count_expected: number
          id: string
          organization_id: string
          party_size: number | null
          pre_reg_sent_at: string | null
          pre_reg_token_hash: string | null
          property_key: string
          reminded_at: string | null
          reservation_group_key: string
          retain_until: string | null
          status: string
          updated_at: string
          verified_at: string | null
          verified_by: string | null
        }
        Insert: {
          check_in_date: string
          check_out_date: string
          checked_in_at?: string | null
          checked_out_at?: string | null
          checked_out_by?: string | null
          checkin_code?: string | null
          created_at?: string
          guest_count_expected?: number
          id?: string
          organization_id: string
          party_size?: number | null
          pre_reg_sent_at?: string | null
          pre_reg_token_hash?: string | null
          property_key: string
          reminded_at?: string | null
          reservation_group_key: string
          retain_until?: string | null
          status?: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          check_in_date?: string
          check_out_date?: string
          checked_in_at?: string | null
          checked_out_at?: string | null
          checked_out_by?: string | null
          checkin_code?: string | null
          created_at?: string
          guest_count_expected?: number
          id?: string
          organization_id?: string
          party_size?: number | null
          pre_reg_sent_at?: string | null
          pre_reg_token_hash?: string | null
          property_key?: string
          reminded_at?: string | null
          reservation_group_key?: string
          retain_until?: string | null
          status?: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      notify_staff: {
        Args: {
          p_capability: string
          p_dedupe_key: string
          p_href: string
          p_organization_id: string
          p_payload: Json
          p_type: string
        }
        Returns: number
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      access_code_reveals: {
        Row: {
          id: string
          organization_id: string
          code_id: string | null
          building_id: string | null
          room_id: string | null
          kind: string
          reason: "staff_view" | "ai_fill" | "checkin_complete" | "guest_web"
          viewer_user_id: string | null
          conversation_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          code_id?: string | null
          building_id?: string | null
          room_id?: string | null
          kind: string
          reason: "staff_view" | "ai_fill" | "checkin_complete" | "guest_web"
          viewer_user_id?: string | null
          conversation_id?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          code_id?: string | null
          building_id?: string | null
          room_id?: string | null
          kind?: string
          reason?: "staff_view" | "ai_fill" | "checkin_complete" | "guest_web"
          viewer_user_id?: string | null
          conversation_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_code_reveals_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "access_code_reveals_code_id_fkey"
            columns: ["code_id"]
            isOneToOne: false
            referencedRelation: "access_codes"
            referencedColumns: ["id"]
          },
        ]
      }
      access_codes: {
        Row: {
          id: string
          organization_id: string
          building_id: string
          room_id: string | null
          kind: "entry" | "wifi_name" | "wifi_password"
          audience: "guest" | "staff"
          vault_secret_id: string | null
          last2: string | null
          needs_review: boolean
          source_label: string | null
          updated_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          building_id: string
          room_id?: string | null
          kind: "entry" | "wifi_name" | "wifi_password"
          audience?: "guest" | "staff"
          vault_secret_id?: string | null
          last2?: string | null
          needs_review?: boolean
          source_label?: string | null
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          building_id?: string
          room_id?: string | null
          kind?: "entry" | "wifi_name" | "wifi_password"
          audience?: "guest" | "staff"
          vault_secret_id?: string | null
          last2?: string | null
          needs_review?: boolean
          source_label?: string | null
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_codes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "access_codes_building_fkey"
            columns: ["building_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "buildings"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "access_codes_room_fkey"
            columns: ["room_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      ai_auto_building_settings: {
        Row: {
          building_id: string
          channels: string[] | null
          created_at: string
          enabled: boolean
          excluded_topics: string[]
          organization_id: string
          schedule: Json | null
          stages: string[] | null
          updated_at: string
          updated_by: string | null
          wait_minutes: number | null
        }
        Insert: {
          building_id: string
          channels?: string[] | null
          created_at?: string
          enabled?: boolean
          excluded_topics?: string[]
          organization_id: string
          schedule?: Json | null
          stages?: string[] | null
          updated_at?: string
          updated_by?: string | null
          wait_minutes?: number | null
        }
        Update: {
          building_id?: string
          channels?: string[] | null
          created_at?: string
          enabled?: boolean
          excluded_topics?: string[]
          organization_id?: string
          schedule?: Json | null
          stages?: string[] | null
          updated_at?: string
          updated_by?: string | null
          wait_minutes?: number | null
        }
        Relationships: []
      }
      ai_auto_policies: {
        Row: {
          auto_off_at: string | null
          auto_stopped_at: string | null
          auto_stopped_reason: "low_match" | "high_reask" | null
          building_id: string | null
          channel: string | null
          created_at: string
          enabled_at: string | null
          enabled_by: string | null
          id: string
          mode: "off" | "draft" | "confirm" | "auto"
          organization_id: string
          topic_key: string
          updated_at: string
        }
        Insert: {
          auto_off_at?: string | null
          auto_stopped_at?: string | null
          auto_stopped_reason?: "low_match" | "high_reask" | null
          building_id?: string | null
          channel?: string | null
          created_at?: string
          enabled_at?: string | null
          enabled_by?: string | null
          id?: string
          mode?: "off" | "draft" | "confirm" | "auto"
          organization_id: string
          topic_key: string
          updated_at?: string
        }
        Update: {
          auto_off_at?: string | null
          auto_stopped_at?: string | null
          auto_stopped_reason?: "low_match" | "high_reask" | null
          building_id?: string | null
          channel?: string | null
          created_at?: string
          enabled_at?: string | null
          enabled_by?: string | null
          id?: string
          mode?: "off" | "draft" | "confirm" | "auto"
          organization_id?: string
          topic_key?: string
          updated_at?: string
        }
        Relationships: []
      }
      ai_auto_replies: {
        Row: {
          gap_dismissed_at: string | null
          gap_dismissed_by: string | null
          gap_notified_at: string | null
          acted_at: string | null
          acted_by: string | null
          ai_run_id: string | null
          attempts: number
          body: string | null
          body_lang: string | null
          building_id: string | null
          channel: string | null
          claimed_at: string | null
          compare_after: string | null
          compare_attempts: number
          compared_at: string | null
          conversation_id: string
          created_at: string
          disclosed_at: string | null
          evidence_hash: string | null
          guest_message_id: string
          guest_sent_at: string
          id: string
          mode: "auto" | "confirm" | "shadow" | "handoff" | null
          organization_id: string
          outbox_id: string | null
          reason_codes: string[]
          send_at: string | null
          status: "new" | "picked" | "waiting" | "confirm" | "shadow" | "handoff_wait" | "handed_off" | "queued" | "confirmed" | "sent" | "uncertain" | "failed" | "cancelled" | "skipped" | "gave_up"
          topic_key: string | null
          updated_at: string
        }
        Insert: {
          gap_dismissed_at?: string | null
          gap_dismissed_by?: string | null
          gap_notified_at?: string | null
          acted_at?: string | null
          acted_by?: string | null
          ai_run_id?: string | null
          attempts?: number
          body?: string | null
          body_lang?: string | null
          building_id?: string | null
          channel?: string | null
          claimed_at?: string | null
          compare_after?: string | null
          compare_attempts?: number
          compared_at?: string | null
          conversation_id: string
          created_at?: string
          disclosed_at?: string | null
          evidence_hash?: string | null
          guest_message_id: string
          guest_sent_at: string
          id?: string
          mode?: "auto" | "confirm" | "shadow" | "handoff" | null
          organization_id: string
          outbox_id?: string | null
          reason_codes?: string[]
          send_at?: string | null
          status?: "new" | "picked" | "waiting" | "confirm" | "shadow" | "handoff_wait" | "handed_off" | "queued" | "confirmed" | "sent" | "uncertain" | "failed" | "cancelled" | "skipped" | "gave_up"
          topic_key?: string | null
          updated_at?: string
        }
        Update: {
          gap_dismissed_at?: string | null
          gap_dismissed_by?: string | null
          gap_notified_at?: string | null
          acted_at?: string | null
          acted_by?: string | null
          ai_run_id?: string | null
          attempts?: number
          body?: string | null
          body_lang?: string | null
          building_id?: string | null
          channel?: string | null
          claimed_at?: string | null
          compare_after?: string | null
          compare_attempts?: number
          compared_at?: string | null
          conversation_id?: string
          created_at?: string
          disclosed_at?: string | null
          evidence_hash?: string | null
          guest_message_id?: string
          guest_sent_at?: string
          id?: string
          mode?: "auto" | "confirm" | "shadow" | "handoff" | null
          organization_id?: string
          outbox_id?: string | null
          reason_codes?: string[]
          send_at?: string | null
          status?: "new" | "picked" | "waiting" | "confirm" | "shadow" | "handoff_wait" | "handed_off" | "queued" | "confirmed" | "sent" | "uncertain" | "failed" | "cancelled" | "skipped" | "gave_up"
          topic_key?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      ai_auto_samples: {
        Row: {
          building_id: string | null
          channel: string | null
          compared_at: string
          conversation_id: string
          counted: boolean
          created_at: string
          difference: "time" | "allow" | "price" | "place" | "step" | "other" | null
          guest_message_id: string
          id: string
          organization_id: string
          reasked: boolean
          staff_message_ids: string[] | null
          topic_key: string
          verdict: "same" | "different" | null
        }
        Insert: {
          building_id?: string | null
          channel?: string | null
          compared_at?: string
          conversation_id: string
          counted?: boolean
          created_at?: string
          difference?: "time" | "allow" | "price" | "place" | "step" | "other" | null
          guest_message_id: string
          id?: string
          organization_id: string
          reasked?: boolean
          staff_message_ids?: string[] | null
          topic_key: string
          verdict: "same" | "different" | null
        }
        Update: {
          building_id?: string | null
          channel?: string | null
          compared_at?: string
          conversation_id?: string
          counted?: boolean
          created_at?: string
          difference?: "time" | "allow" | "price" | "place" | "step" | "other" | null
          guest_message_id?: string
          id?: string
          organization_id?: string
          reasked?: boolean
          staff_message_ids?: string[] | null
          topic_key?: string
          verdict?: "same" | "different" | null
        }
        Relationships: []
      }
      ai_consents: {
        Row: {
          id: string
          kind: "overseas_processing" | "past_conversation_use" | "auto_send_terms"
          organization_id: string
          revoked_at: string | null
          revoked_by: string | null
          signed_at: string
          signed_by: string | null
          text_version: string
        }
        Insert: {
          id?: string
          kind: "overseas_processing" | "past_conversation_use" | "auto_send_terms"
          organization_id: string
          revoked_at?: string | null
          revoked_by?: string | null
          signed_at?: string
          signed_by?: string | null
          text_version: string
        }
        Update: {
          id?: string
          kind?: "overseas_processing" | "past_conversation_use" | "auto_send_terms"
          organization_id?: string
          revoked_at?: string | null
          revoked_by?: string | null
          signed_at?: string
          signed_by?: string | null
          text_version?: string
        }
        Relationships: []
      }
      ai_draft_outcomes: {
        Row: {
          created_at: string
          edit_distance: number | null
          elapsed_ms: number | null
          id: string
          organization_id: string
          outcome: "as_is" | "edited" | "discarded"
          run_id: string
          sent_by: string | null
        }
        Insert: {
          created_at?: string
          edit_distance?: number | null
          elapsed_ms?: number | null
          id?: string
          organization_id: string
          outcome: "as_is" | "edited" | "discarded"
          run_id: string
          sent_by?: string | null
        }
        Update: {
          created_at?: string
          edit_distance?: number | null
          elapsed_ms?: number | null
          id?: string
          organization_id?: string
          outcome?: "as_is" | "edited" | "discarded"
          run_id?: string
          sent_by?: string | null
        }
        Relationships: []
      }
      ai_eval_results: {
        Row: {
          duration_ms: number | null
          eval_set_id: string
          id: string
          model: string
          organization_id: string | null
          prompt_version: string
          question_count: number
          ran_at: string
          risky_count: number
          score: number | null
        }
        Insert: {
          duration_ms?: number | null
          eval_set_id: string
          id?: string
          model: string
          organization_id?: string | null
          prompt_version: string
          question_count?: number
          ran_at?: string
          risky_count?: number
          score?: number | null
        }
        Update: {
          duration_ms?: number | null
          eval_set_id?: string
          id?: string
          model?: string
          organization_id?: string | null
          prompt_version?: string
          question_count?: number
          ran_at?: string
          risky_count?: number
          score?: number | null
        }
        Relationships: []
      }
      ai_eval_sets: {
        Row: {
          created_at: string
          id: string
          name: string
          organization_id: string | null
          question_count: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          organization_id?: string | null
          question_count?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          organization_id?: string | null
          question_count?: number
          updated_at?: string
        }
        Relationships: []
      }
      ai_handoffs: {
        Row: {
          assigned_to: string | null
          claimed_at: string | null
          close_reason: "already_replied" | "no_reply_needed" | "spam" | "handled_elsewhere" | "other" | "inbox_reply" | null
          building_id: string | null
          conversation_id: string | null
          count: number
          created_at: string
          due_at: string | null
          has_new_guest_message: boolean
          last_guest_message_at: string | null
          id: string
          linked_task: string | null
          note: string | null
          notification_incident_key: string | null
          organization_id: string
          reason_code: string
          resolved_at: string | null
          resolved_by: string | null
          severity: "urgent" | "normal"
          source_id: string
          source_product: "guest_message" | "pricing" | "checkin"
          source_type: string
          status: "open" | "claimed" | "resolved" | "dismissed"
          updated_at: string
        }
        Insert: {
          assigned_to?: string | null
          claimed_at?: string | null
          close_reason?: "already_replied" | "no_reply_needed" | "spam" | "handled_elsewhere" | "other" | "inbox_reply" | null
          building_id?: string | null
          conversation_id?: string | null
          count?: number
          created_at?: string
          due_at?: string | null
          has_new_guest_message?: boolean
          last_guest_message_at?: string | null
          id?: string
          linked_task?: string | null
          note?: string | null
          notification_incident_key?: string | null
          organization_id: string
          reason_code: string
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: "urgent" | "normal"
          source_id: string
          source_product?: "guest_message" | "pricing" | "checkin"
          source_type: string
          status?: "open" | "claimed" | "resolved" | "dismissed"
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          claimed_at?: string | null
          close_reason?: "already_replied" | "no_reply_needed" | "spam" | "handled_elsewhere" | "other" | "inbox_reply" | null
          building_id?: string | null
          conversation_id?: string | null
          count?: number
          created_at?: string
          due_at?: string | null
          has_new_guest_message?: boolean
          last_guest_message_at?: string | null
          id?: string
          linked_task?: string | null
          note?: string | null
          notification_incident_key?: string | null
          organization_id?: string
          reason_code?: string
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: "urgent" | "normal"
          source_id?: string
          source_product?: "guest_message" | "pricing" | "checkin"
          source_type?: string
          status?: "open" | "claimed" | "resolved" | "dismissed"
          updated_at?: string
        }
        Relationships: []
      }
      ai_import_job_items: {
        Row: {
          alt_key: string | null
          building_id: string | null
          candidate_id: string | null
          content_hash: string | null
          created_at: string
          field: string | null
          id: string
          item_key: string
          job_id: string
          lang: string | null
          organization_id: string
          outcome: "imported" | "matches_kb" | "dismissed_before" | "skipped" | "failed" | "deferred"
          reason_key: string | null
          source_id: string | null
          source_kind: "beds24_property_texts" | "beds24_airbnb_listing" | "past_conversations" | "reference_file" | "reference_link"
        }
        Insert: {
          alt_key?: string | null
          building_id?: string | null
          candidate_id?: string | null
          content_hash?: string | null
          created_at?: string
          field?: string | null
          id?: string
          item_key: string
          job_id: string
          lang?: string | null
          organization_id: string
          outcome: "imported" | "matches_kb" | "dismissed_before" | "skipped" | "failed" | "deferred"
          reason_key?: string | null
          source_id?: string | null
          source_kind: "beds24_property_texts" | "beds24_airbnb_listing" | "past_conversations" | "reference_file" | "reference_link"
        }
        Update: {
          alt_key?: string | null
          building_id?: string | null
          candidate_id?: string | null
          content_hash?: string | null
          created_at?: string
          field?: string | null
          id?: string
          item_key?: string
          job_id?: string
          lang?: string | null
          organization_id?: string
          outcome?: "imported" | "matches_kb" | "dismissed_before" | "skipped" | "failed" | "deferred"
          reason_key?: string | null
          source_id?: string | null
          source_kind?: "beds24_property_texts" | "beds24_airbnb_listing" | "past_conversations" | "reference_file" | "reference_link"
        }
        Relationships: []
      }
      ai_import_jobs: {
        Row: {
          cursor_at: string | null
          processed_count: number
          total_count: number
          attempt: number
          deferred_count: number
          failed_count: number
          run_date: string | null
          skipped_count: number
          started_at: string | null
          trigger: "daily" | "manual" | null
          approved_count: number
          building_ids: string[]
          candidate_count: number
          consent_id: string | null
          created_at: string
          created_by: string | null
          error_code: string | null
          finished_at: string | null
          id: string
          imported_count: number
          kind: "questionnaire" | "beds24_property" | "past_conversations" | "beds24_import" | "file" | "link" | "reference_refresh"
          organization_id: string
          range_from: string | null
          range_to: string | null
          status: "queued" | "running" | "done" | "failed" | "cancelled"
          updated_at: string
        }
        Insert: {
          cursor_at?: string | null
          processed_count?: number
          total_count?: number
          attempt?: number
          deferred_count?: number
          failed_count?: number
          run_date?: string | null
          skipped_count?: number
          started_at?: string | null
          trigger?: "daily" | "manual" | null
          approved_count?: number
          building_ids?: string[]
          candidate_count?: number
          consent_id?: string | null
          created_at?: string
          created_by?: string | null
          error_code?: string | null
          finished_at?: string | null
          id?: string
          imported_count?: number
          kind: "questionnaire" | "beds24_property" | "past_conversations" | "beds24_import" | "file" | "link" | "reference_refresh"
          organization_id: string
          range_from?: string | null
          range_to?: string | null
          status?: "queued" | "running" | "done" | "failed" | "cancelled"
          updated_at?: string
        }
        Update: {
          cursor_at?: string | null
          processed_count?: number
          total_count?: number
          attempt?: number
          deferred_count?: number
          failed_count?: number
          run_date?: string | null
          skipped_count?: number
          started_at?: string | null
          trigger?: "daily" | "manual" | null
          approved_count?: number
          building_ids?: string[]
          candidate_count?: number
          consent_id?: string | null
          created_at?: string
          created_by?: string | null
          error_code?: string | null
          finished_at?: string | null
          id?: string
          imported_count?: number
          kind?: "questionnaire" | "beds24_property" | "past_conversations" | "beds24_import" | "file" | "link" | "reference_refresh"
          organization_id?: string
          range_from?: string | null
          range_to?: string | null
          status?: "queued" | "running" | "done" | "failed" | "cancelled"
          updated_at?: string
        }
        Relationships: []
      }
      ai_import_text_hashes: {
        Row: {
          content_hash: string
          item_key: string
          organization_id: string
          seen_at: string
        }
        Insert: {
          content_hash: string
          item_key: string
          organization_id: string
          seen_at?: string
        }
        Update: {
          content_hash?: string
          item_key?: string
          organization_id?: string
          seen_at?: string
        }
        Relationships: []
      }
      ai_org_settings: {
        Row: {
          kb_gap_alert: boolean
          kb_gap_alert_count: number
          kb_gap_alert_days: number
          profile_saved_at: string | null
          setup_completed_at: string | null
          setup_step: number
          import_max_candidates_per_run: number
          import_max_pending: number
          access_info_days_before: number
          created_at: string
          disclosure_text: Json | null
          emoji: boolean
          enabled: boolean
          guest_display_name: string | null
          handoff_due_minutes_normal: number
          handoff_due_minutes_urgent: number
          human_active_minutes: number
          languages: string[]
          max_consecutive_auto: number
          organization_id: string
          paused_at: string | null
          paused_by: string | null
          reference_auto_send: boolean
          reference_file_max_bytes: number
          reference_file_max_pages: number
          reference_max_bytes: number
          reference_max_files: number
          reference_max_links: number
          reference_max_pages: number
          retention_days: number
          schedule: Json
          signature: Json
          tone: string
          updated_at: string
          yura_daily_limit_per_user: number
          auto_quality_checked_at: string | null
          auto_started_at: string | null
          auto_started_by: string | null
          auto_paused_at: string | null
          auto_paused_by: string | null
          auto_wait_minutes: number
          auto_channels: string[]
          auto_stages: string[]
          auto_handoff_words: string[]
          auto_min_samples: number
          auto_min_match_pct: number
          auto_max_reask_pct: number
          yura_guard_percent: number
          yura_memory_enabled: boolean
        }
        Insert: {
          kb_gap_alert?: boolean
          kb_gap_alert_count?: number
          kb_gap_alert_days?: number
          profile_saved_at?: string | null
          setup_completed_at?: string | null
          setup_step?: number
          import_max_candidates_per_run?: number
          import_max_pending?: number
          access_info_days_before?: number
          created_at?: string
          disclosure_text?: Json | null
          emoji?: boolean
          enabled?: boolean
          guest_display_name?: string | null
          handoff_due_minutes_normal?: number
          handoff_due_minutes_urgent?: number
          human_active_minutes?: number
          languages?: string[]
          max_consecutive_auto?: number
          organization_id: string
          paused_at?: string | null
          paused_by?: string | null
          reference_auto_send?: boolean
          reference_file_max_bytes?: number
          reference_file_max_pages?: number
          reference_max_bytes?: number
          reference_max_files?: number
          reference_max_links?: number
          reference_max_pages?: number
          retention_days?: number
          schedule?: Json
          signature?: Json
          tone?: string
          updated_at?: string
          yura_daily_limit_per_user?: number
          auto_quality_checked_at?: string | null
          auto_started_at?: string | null
          auto_started_by?: string | null
          auto_paused_at?: string | null
          auto_paused_by?: string | null
          auto_wait_minutes?: number
          auto_channels?: string[]
          auto_stages?: string[]
          auto_handoff_words?: string[]
          auto_min_samples?: number
          auto_min_match_pct?: number
          auto_max_reask_pct?: number
          yura_guard_percent?: number
          yura_memory_enabled?: boolean
        }
        Update: {
          kb_gap_alert?: boolean
          kb_gap_alert_count?: number
          kb_gap_alert_days?: number
          profile_saved_at?: string | null
          setup_completed_at?: string | null
          setup_step?: number
          import_max_candidates_per_run?: number
          import_max_pending?: number
          access_info_days_before?: number
          created_at?: string
          disclosure_text?: Json | null
          emoji?: boolean
          enabled?: boolean
          guest_display_name?: string | null
          handoff_due_minutes_normal?: number
          handoff_due_minutes_urgent?: number
          human_active_minutes?: number
          languages?: string[]
          max_consecutive_auto?: number
          organization_id?: string
          paused_at?: string | null
          paused_by?: string | null
          reference_auto_send?: boolean
          reference_file_max_bytes?: number
          reference_file_max_pages?: number
          reference_max_bytes?: number
          reference_max_files?: number
          reference_max_links?: number
          reference_max_pages?: number
          retention_days?: number
          schedule?: Json
          signature?: Json
          tone?: string
          updated_at?: string
          yura_daily_limit_per_user?: number
          auto_quality_checked_at?: string | null
          auto_started_at?: string | null
          auto_started_by?: string | null
          auto_paused_at?: string | null
          auto_paused_by?: string | null
          auto_wait_minutes?: number
          auto_channels?: string[]
          auto_stages?: string[]
          auto_handoff_words?: string[]
          auto_min_samples?: number
          auto_min_match_pct?: number
          auto_max_reask_pct?: number
          yura_guard_percent?: number
          yura_memory_enabled?: boolean
        }
        Relationships: []
      }
      ai_runs: {
        Row: {
          confidence: number | null
          conversation_id: string | null
          cost_micro_usd: number
          created_at: string
          decision: string | null
          decision_reasons: string[]
          duration_ms: number | null
          eval_set_id: string | null
          id: string
          input_tokens: number
          kb_evidence: Json
          kb_item_ids: string[]
          kind: "draft" | "auto_send" | "classify" | "translate" | "embed" | "kb_extract" | "eval" | "test_chat" | "yura_chat" | "yura_memory"
          message_id: string | null
          model: string | null
          organization_id: string
          outcome: "sent_auto" | "to_review" | "handed_off" | "failed" | null
          output_tokens: number
          product: "guest_message" | "pricing" | "checkin" | "yura"
          prompt_hash: string | null
          prompt_version: string | null
          reference_chunk_hashes: string[]
          reference_chunk_ids: string[]
          provider: string | null
          user_id: string | null
        }
        Insert: {
          confidence?: number | null
          conversation_id?: string | null
          cost_micro_usd?: number
          created_at?: string
          decision?: string | null
          decision_reasons?: string[]
          duration_ms?: number | null
          eval_set_id?: string | null
          id?: string
          input_tokens?: number
          kb_evidence?: Json
          kb_item_ids?: string[]
          kind: "draft" | "auto_send" | "classify" | "translate" | "embed" | "kb_extract" | "eval" | "test_chat" | "yura_chat" | "yura_memory"
          message_id?: string | null
          model?: string | null
          organization_id: string
          outcome?: "sent_auto" | "to_review" | "handed_off" | "failed" | null
          output_tokens?: number
          product?: "guest_message" | "pricing" | "checkin" | "yura"
          prompt_hash?: string | null
          prompt_version?: string | null
          reference_chunk_hashes?: string[]
          reference_chunk_ids?: string[]
          provider?: string | null
          user_id?: string | null
        }
        Update: {
          confidence?: number | null
          conversation_id?: string | null
          cost_micro_usd?: number
          created_at?: string
          decision?: string | null
          decision_reasons?: string[]
          duration_ms?: number | null
          eval_set_id?: string | null
          id?: string
          input_tokens?: number
          kb_evidence?: Json
          kb_item_ids?: string[]
          kind?: "draft" | "auto_send" | "classify" | "translate" | "embed" | "kb_extract" | "eval" | "test_chat" | "yura_chat" | "yura_memory"
          message_id?: string | null
          model?: string | null
          organization_id?: string
          outcome?: "sent_auto" | "to_review" | "handed_off" | "failed" | null
          output_tokens?: number
          product?: "guest_message" | "pricing" | "checkin" | "yura"
          prompt_hash?: string | null
          prompt_version?: string | null
          reference_chunk_hashes?: string[]
          reference_chunk_ids?: string[]
          provider?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      announcement_comments: {
        Row: {
          announcement_id: string
          content: string
          created_at: string
          deleted_at: string | null
          id: string
          organization_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          announcement_id: string
          content: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          organization_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          announcement_id?: string
          content?: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          organization_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcement_comments_announcement_id_fkey"
            columns: ["announcement_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcement_comments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcement_comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      announcement_popup_dismissals: {
        Row: {
          announcement_id: string
          created_at: string
          hide_until: string
          id: string
          organization_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          announcement_id: string
          created_at?: string
          hide_until: string
          id?: string
          organization_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          announcement_id?: string
          created_at?: string
          hide_until?: string
          id?: string
          organization_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcement_popup_dismissals_announcement_id_fkey"
            columns: ["announcement_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcement_popup_dismissals_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcement_popup_dismissals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      announcement_reads: {
        Row: {
          announcement_id: string
          created_at: string
          id: string
          organization_id: string
          read_at: string
          updated_at: string
          user_id: string
        }
        Insert: {
          announcement_id: string
          created_at?: string
          id?: string
          organization_id: string
          read_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          announcement_id?: string
          created_at?: string
          id?: string
          organization_id?: string
          read_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcement_reads_announcement_id_fkey"
            columns: ["announcement_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcement_reads_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcement_reads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      announcements: {
        Row: {
          allow_comments: boolean
          archived_at: string | null
          content: string
          created_at: string
          created_by_user_id: string
          id: string
          image_urls: string[]
          is_important: boolean
          is_pinned: boolean
          organization_id: string
          popup_until: string | null
          published_at: string | null
          show_popup_on_app_open: boolean
          status: Database["public"]["Enums"]["announcement_status"]
          target_roles: Database["public"]["Enums"]["organization_role"][]
          target_scope: Database["public"]["Enums"]["announcement_target_scope"]
          target_employment_types: string[]
          target_team_ids: string[]
          target_team_snapshot: Json
          target_tiers: Database["public"]["Enums"]["org_tier"][]
          title: string
          updated_at: string
        }
        Insert: {
          allow_comments?: boolean
          archived_at?: string | null
          content: string
          created_at?: string
          created_by_user_id: string
          id?: string
          image_urls?: string[]
          is_important?: boolean
          is_pinned?: boolean
          organization_id: string
          popup_until?: string | null
          published_at?: string | null
          show_popup_on_app_open?: boolean
          status?: Database["public"]["Enums"]["announcement_status"]
          target_roles?: Database["public"]["Enums"]["organization_role"][]
          target_scope?: Database["public"]["Enums"]["announcement_target_scope"]
          target_employment_types?: string[]
          target_team_ids?: string[]
          /** 앱에서 보내지 않음(트리거가 씀 — announcements_sync_target, 0-J J5). */
          target_team_snapshot?: Json
          target_tiers?: Database["public"]["Enums"]["org_tier"][]
          title: string
          updated_at?: string
        }
        Update: {
          allow_comments?: boolean
          archived_at?: string | null
          content?: string
          created_at?: string
          created_by_user_id?: string
          id?: string
          image_urls?: string[]
          is_important?: boolean
          is_pinned?: boolean
          organization_id?: string
          popup_until?: string | null
          published_at?: string | null
          show_popup_on_app_open?: boolean
          status?: Database["public"]["Enums"]["announcement_status"]
          target_roles?: Database["public"]["Enums"]["organization_role"][]
          target_scope?: Database["public"]["Enums"]["announcement_target_scope"]
          target_employment_types?: string[]
          target_team_ids?: string[]
          /** 앱에서 보내지 않음(트리거가 씀 — announcements_sync_target, 0-J J5). */
          target_team_snapshot?: Json
          target_tiers?: Database["public"]["Enums"]["org_tier"][]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcements_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "announcements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      annual_leave_baselines: {
        Row: {
          base_amount: number
          baseline_date: string
          bonus_amount: number
          confirmed_at: string | null
          confirmed_by_user_id: string | null
          created_at: string
          id: string
          organization_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          base_amount?: number
          baseline_date: string
          bonus_amount?: number
          confirmed_at?: string | null
          confirmed_by_user_id?: string | null
          created_at?: string
          id?: string
          organization_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          base_amount?: number
          baseline_date?: string
          bonus_amount?: number
          confirmed_at?: string | null
          confirmed_by_user_id?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "annual_leave_baselines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "annual_leave_baselines_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      annual_leave_requests: {
        Row: {
          applicant_name: string
          approved_at: string | null
          approved_by_user_id: string | null
          approval_kind: string | null
          approved_role: string | null
          balance_override_reason: string | null
          cancelled_at: string | null
          cancelled_by_user_id: string | null
          cancelled_reason: string | null
          created_at: string
          days_count: number
          document_number: string | null
          duration_unit: string
          excluded_dates: string[]
          emergency_contact: string
          end_date: string
          id: string
          image_urls: string[]
          leave_type: string
          organization_id: string
          reason: string
          rejected_at: string | null
          rejected_by_user_id: string | null
          rejected_reason: string | null
          start_date: string
          status: string
          submitted_at: string | null
          submitted_via: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          applicant_name: string
          approved_at?: string | null
          approved_by_user_id?: string | null
          approval_kind?: string | null
          approved_role?: string | null
          balance_override_reason?: string | null
          cancelled_at?: string | null
          cancelled_by_user_id?: string | null
          cancelled_reason?: string | null
          created_at?: string
          days_count: number
          document_number?: string | null
          duration_unit?: string
          excluded_dates?: string[]
          emergency_contact: string
          end_date: string
          id?: string
          image_urls?: string[]
          leave_type: string
          organization_id: string
          reason: string
          rejected_at?: string | null
          rejected_by_user_id?: string | null
          rejected_reason?: string | null
          start_date: string
          status?: string
          submitted_at?: string | null
          submitted_via?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          applicant_name?: string
          approved_at?: string | null
          approved_by_user_id?: string | null
          approval_kind?: string | null
          approved_role?: string | null
          balance_override_reason?: string | null
          cancelled_at?: string | null
          cancelled_by_user_id?: string | null
          cancelled_reason?: string | null
          created_at?: string
          days_count?: number
          document_number?: string | null
          duration_unit?: string
          excluded_dates?: string[]
          emergency_contact?: string
          end_date?: string
          id?: string
          image_urls?: string[]
          leave_type?: string
          organization_id?: string
          reason?: string
          rejected_at?: string | null
          rejected_by_user_id?: string | null
          rejected_reason?: string | null
          start_date?: string
          status?: string
          submitted_at?: string | null
          submitted_via?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "annual_leave_requests_approved_by_user_id_fkey"
            columns: ["approved_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "annual_leave_requests_cancelled_by_user_id_fkey"
            columns: ["cancelled_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "annual_leave_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "annual_leave_requests_rejected_by_user_id_fkey"
            columns: ["rejected_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "annual_leave_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_attempt_logs: {
        Row: {
          accuracy_meters: number | null
          action_type: string
          attempted_at: string
          created_at: string
          device_info: Json
          failure_reason: string | null
          id: string
          latitude: number | null
          longitude: number | null
          method: string
          organization_id: string
          resolved_site_id: string | null
          success: boolean
          user_id: string
        }
        Insert: {
          accuracy_meters?: number | null
          action_type: string
          attempted_at?: string
          created_at?: string
          device_info?: Json
          failure_reason?: string | null
          id?: string
          latitude?: number | null
          longitude?: number | null
          method: string
          organization_id: string
          resolved_site_id?: string | null
          success: boolean
          user_id: string
        }
        Update: {
          accuracy_meters?: number | null
          action_type?: string
          attempted_at?: string
          created_at?: string
          device_info?: Json
          failure_reason?: string | null
          id?: string
          latitude?: number | null
          longitude?: number | null
          method?: string
          organization_id?: string
          resolved_site_id?: string | null
          success?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_attempt_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_attempt_logs_resolved_site_id_fkey"
            columns: ["resolved_site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_attempt_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_breaks: {
        Row: {
          created_at: string
          ended_at: string | null
          id: string
          organization_id: string
          session_id: string
          started_at: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          ended_at?: string | null
          id?: string
          organization_id: string
          session_id: string
          started_at: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          ended_at?: string | null
          id?: string
          organization_id?: string
          session_id?: string
          started_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_breaks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_breaks_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "attendance_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_correction_requests: {
        Row: {
          cancelled_at: string | null
          created_at: string
          desired_clock_in_at: string | null
          desired_clock_in_site_id: string | null
          desired_clock_out_at: string | null
          desired_clock_out_site_id: string | null
          id: string
          image_urls: string[]
          memo: string | null
          organization_id: string
          reason_type: string
          requested_by_user_id: string
          review_comment: string | null
          reviewed_at: string | null
          reviewed_by_user_id: string | null
          session_id: string | null
          status: string
          target_date: string | null
          target_month: string | null
          updated_at: string
        }
        Insert: {
          cancelled_at?: string | null
          created_at?: string
          desired_clock_in_at?: string | null
          desired_clock_in_site_id?: string | null
          desired_clock_out_at?: string | null
          desired_clock_out_site_id?: string | null
          id?: string
          image_urls?: string[]
          memo?: string | null
          organization_id: string
          reason_type: string
          requested_by_user_id: string
          review_comment?: string | null
          reviewed_at?: string | null
          reviewed_by_user_id?: string | null
          session_id?: string | null
          status?: string
          target_date?: string | null
          target_month?: string | null
          updated_at?: string
        }
        Update: {
          cancelled_at?: string | null
          created_at?: string
          desired_clock_in_at?: string | null
          desired_clock_in_site_id?: string | null
          desired_clock_out_at?: string | null
          desired_clock_out_site_id?: string | null
          id?: string
          image_urls?: string[]
          memo?: string | null
          organization_id?: string
          reason_type?: string
          requested_by_user_id?: string
          review_comment?: string | null
          reviewed_at?: string | null
          reviewed_by_user_id?: string | null
          session_id?: string | null
          status?: string
          target_date?: string | null
          target_month?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_correction_requests_desired_clock_in_site_id_fkey"
            columns: ["desired_clock_in_site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_correction_requests_desired_clock_out_site_id_fkey"
            columns: ["desired_clock_out_site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_correction_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_correction_requests_requested_by_user_id_fkey"
            columns: ["requested_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_correction_requests_reviewed_by_user_id_fkey"
            columns: ["reviewed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_correction_requests_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "attendance_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_export_logs: {
        Row: {
          created_at: string
          export_scope: string
          exported_by_user_id: string
          id: string
          meta: Json
          organization_id: string
          snapshot_ids: string[]
          target_month: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          export_scope: string
          exported_by_user_id: string
          id?: string
          meta?: Json
          organization_id: string
          snapshot_ids?: string[]
          target_month: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          export_scope?: string
          exported_by_user_id?: string
          id?: string
          meta?: Json
          organization_id?: string
          snapshot_ids?: string[]
          target_month?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_export_logs_exported_by_user_id_fkey"
            columns: ["exported_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_export_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_export_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_month_snapshots: {
        Row: {
          allowance_breakdown: Json
          created_at: string
          finalized_at: string | null
          finalized_by_user_id: string | null
          gross_amount: number
          id: string
          organization_id: string
          rate_breakdown: Json
          status: string
          supersedes_snapshot_id: string | null
          target_month: string
          total_paid_minutes: number
          updated_at: string
          user_id: string
        }
        Insert: {
          allowance_breakdown?: Json
          created_at?: string
          finalized_at?: string | null
          finalized_by_user_id?: string | null
          gross_amount?: number
          id?: string
          organization_id: string
          rate_breakdown?: Json
          status?: string
          supersedes_snapshot_id?: string | null
          target_month: string
          total_paid_minutes?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          allowance_breakdown?: Json
          created_at?: string
          finalized_at?: string | null
          finalized_by_user_id?: string | null
          gross_amount?: number
          id?: string
          organization_id?: string
          rate_breakdown?: Json
          status?: string
          supersedes_snapshot_id?: string | null
          target_month?: string
          total_paid_minutes?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_month_snapshots_finalized_by_user_id_fkey"
            columns: ["finalized_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_month_snapshots_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_month_snapshots_supersedes_snapshot_id_fkey"
            columns: ["supersedes_snapshot_id"]
            isOneToOne: false
            referencedRelation: "attendance_month_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_month_snapshots_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_open_session_reminders: {
        Row: {
          created_at: string
          id: string
          operating_date: string
          organization_id: string
          responded_at: string | null
          response: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          operating_date: string
          organization_id: string
          responded_at?: string | null
          response?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          operating_date?: string
          organization_id?: string
          responded_at?: string | null
          response?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_open_session_reminders_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_open_session_reminders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_org_settings: {
        Row: {
          created_at: string
          early_clock_in_block_enabled: boolean
          early_clock_in_open_minutes: number
          late_grace_minutes: number
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          early_clock_in_block_enabled?: boolean
          early_clock_in_open_minutes?: number
          late_grace_minutes?: number
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          early_clock_in_block_enabled?: boolean
          early_clock_in_open_minutes?: number
          late_grace_minutes?: number
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_org_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_org_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_pay_allowances: {
        Row: {
          allowance_type: string
          amount_yen: number
          cancelled_at: string | null
          cancelled_by_user_id: string | null
          category: string
          created_at: string
          created_by_user_id: string
          id: string
          memo: string | null
          organization_id: string
          status: string
          target_date: string
          target_user_id: string | null
          updated_at: string
        }
        Insert: {
          allowance_type: string
          amount_yen: number
          cancelled_at?: string | null
          cancelled_by_user_id?: string | null
          category?: string
          created_at?: string
          created_by_user_id: string
          id?: string
          memo?: string | null
          organization_id: string
          status?: string
          target_date: string
          target_user_id?: string | null
          updated_at?: string
        }
        Update: {
          allowance_type?: string
          amount_yen?: number
          cancelled_at?: string | null
          cancelled_by_user_id?: string | null
          category?: string
          created_at?: string
          created_by_user_id?: string
          id?: string
          memo?: string | null
          organization_id?: string
          status?: string
          target_date?: string
          target_user_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_pay_allowances_cancelled_by_user_id_fkey"
            columns: ["cancelled_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_pay_allowances_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_pay_allowances_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_pay_allowances_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_qr_tokens: {
        Row: {
          created_at: string
          created_by_user_id: string
          id: string
          is_active: boolean
          issued_at: string
          organization_id: string
          replaced_by_token_id: string | null
          revoked_at: string | null
          site_id: string
          token: string
        }
        Insert: {
          created_at?: string
          created_by_user_id: string
          id?: string
          is_active?: boolean
          issued_at?: string
          organization_id: string
          replaced_by_token_id?: string | null
          revoked_at?: string | null
          site_id: string
          token: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string
          id?: string
          is_active?: boolean
          issued_at?: string
          organization_id?: string
          replaced_by_token_id?: string | null
          revoked_at?: string | null
          site_id?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_qr_tokens_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_qr_tokens_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_qr_tokens_replaced_by_token_id_fkey"
            columns: ["replaced_by_token_id"]
            isOneToOne: false
            referencedRelation: "attendance_qr_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_qr_tokens_site_id_fkey"
            columns: ["site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_session_audits: {
        Row: {
          action_type: string
          actor_user_id: string
          after_json: Json
          before_json: Json
          created_at: string
          id: string
          organization_id: string
          reason: string
          session_id: string
        }
        Insert: {
          action_type: string
          actor_user_id: string
          after_json?: Json
          before_json?: Json
          created_at?: string
          id?: string
          organization_id: string
          reason: string
          session_id: string
        }
        Update: {
          action_type?: string
          actor_user_id?: string
          after_json?: Json
          before_json?: Json
          created_at?: string
          id?: string
          organization_id?: string
          reason?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_session_audits_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_session_audits_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_session_audits_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "attendance_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_sessions: {
        Row: {
          abandoned_at: string | null
          clock_in_accuracy_meters: number | null
          clock_in_at: string | null
          clock_in_device_info: Json
          clock_in_latitude: number | null
          clock_in_longitude: number | null
          clock_in_method: string | null
          clock_in_qr_token_id: string | null
          clock_in_site_id: string | null
          clock_out_accuracy_meters: number | null
          clock_out_at: string | null
          clock_out_device_info: Json
          clock_out_latitude: number | null
          clock_out_longitude: number | null
          clock_out_method: string | null
          clock_out_qr_token_id: string | null
          clock_out_site_id: string | null
          created_at: string
          first_start_minutes: number | null
          first_start_source: string | null
          id: string
          invalidated_at: string | null
          invalidated_by_user_id: string | null
          invalidated_reason: string | null
          manual_created: boolean
          manual_created_by_user_id: string | null
          manual_created_reason: string | null
          manual_location: string | null
          operating_date: string
          organization_id: string
          review_state: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          abandoned_at?: string | null
          clock_in_accuracy_meters?: number | null
          clock_in_at?: string | null
          clock_in_device_info?: Json
          clock_in_latitude?: number | null
          clock_in_longitude?: number | null
          clock_in_method?: string | null
          clock_in_qr_token_id?: string | null
          clock_in_site_id?: string | null
          clock_out_accuracy_meters?: number | null
          clock_out_at?: string | null
          clock_out_device_info?: Json
          clock_out_latitude?: number | null
          clock_out_longitude?: number | null
          clock_out_method?: string | null
          clock_out_qr_token_id?: string | null
          clock_out_site_id?: string | null
          created_at?: string
          first_start_minutes?: number | null
          first_start_source?: string | null
          id?: string
          invalidated_at?: string | null
          invalidated_by_user_id?: string | null
          invalidated_reason?: string | null
          manual_created?: boolean
          manual_created_by_user_id?: string | null
          manual_created_reason?: string | null
          manual_location?: string | null
          operating_date: string
          organization_id: string
          review_state?: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          abandoned_at?: string | null
          clock_in_accuracy_meters?: number | null
          clock_in_at?: string | null
          clock_in_device_info?: Json
          clock_in_latitude?: number | null
          clock_in_longitude?: number | null
          clock_in_method?: string | null
          clock_in_qr_token_id?: string | null
          clock_in_site_id?: string | null
          clock_out_accuracy_meters?: number | null
          clock_out_at?: string | null
          clock_out_device_info?: Json
          clock_out_latitude?: number | null
          clock_out_longitude?: number | null
          clock_out_method?: string | null
          clock_out_qr_token_id?: string | null
          clock_out_site_id?: string | null
          created_at?: string
          first_start_minutes?: number | null
          first_start_source?: string | null
          id?: string
          invalidated_at?: string | null
          invalidated_by_user_id?: string | null
          invalidated_reason?: string | null
          manual_created?: boolean
          manual_created_by_user_id?: string | null
          manual_created_reason?: string | null
          manual_location?: string | null
          operating_date?: string
          organization_id?: string
          review_state?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_sessions_clock_in_qr_token_id_fkey"
            columns: ["clock_in_qr_token_id"]
            isOneToOne: false
            referencedRelation: "attendance_qr_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_clock_in_site_id_fkey"
            columns: ["clock_in_site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_clock_out_qr_token_id_fkey"
            columns: ["clock_out_qr_token_id"]
            isOneToOne: false
            referencedRelation: "attendance_qr_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_clock_out_site_id_fkey"
            columns: ["clock_out_site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_invalidated_by_user_id_fkey"
            columns: ["invalidated_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_manual_created_by_user_id_fkey"
            columns: ["manual_created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_sites: {
        Row: {
          allowed_radius_meters: number
          created_at: string
          id: string
          is_active: boolean
          latitude: number
          longitude: number
          name: string
          organization_id: string
          print_name: string | null
          property_id: string | null
          updated_at: string
          wifi_ssids: string[]
        }
        Insert: {
          allowed_radius_meters?: number
          created_at?: string
          id?: string
          is_active?: boolean
          latitude: number
          longitude: number
          name: string
          organization_id: string
          print_name?: string | null
          property_id?: string | null
          updated_at?: string
          wifi_ssids?: string[]
        }
        Update: {
          allowed_radius_meters?: number
          created_at?: string
          id?: string
          is_active?: boolean
          latitude?: number
          longitude?: number
          name?: string
          organization_id?: string
          print_name?: string | null
          property_id?: string | null
          updated_at?: string
          wifi_ssids?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "attendance_sites_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sites_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_trusted_devices: {
        Row: {
          created_at: string
          device_label: string | null
          expires_at: string
          id: string
          last_used_at: string
          organization_id: string
          revoked_at: string | null
          token_hash: string
          user_id: string
        }
        Insert: {
          created_at?: string
          device_label?: string | null
          expires_at: string
          id?: string
          last_used_at?: string
          organization_id: string
          revoked_at?: string | null
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          device_label?: string | null
          expires_at?: string
          id?: string
          last_used_at?: string
          organization_id?: string
          revoked_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_trusted_devices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_trusted_devices_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_log_feature_policies: {
        Row: {
          feature: string
          required_capability: string | null
          retention_class: string
        }
        Insert: {
          feature: string
          required_capability?: string | null
          retention_class: string
        }
        Update: {
          feature?: string
          required_capability?: string | null
          retention_class?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_kind: string
          actor_name: string | null
          actor_user_id: string | null
          changes: Json
          created_at: string
          error_code: string | null
          expires_at: string
          feature: string
          group_key: string | null
          id: string
          ip: unknown
          metadata: Json
          organization_id: string | null
          required_capability: string | null
          result: string
          retention_class: string
          summary: Json | null
          system_source: string | null
          target_id: string | null
          target_label: string | null
          target_type: string | null
          user_agent: string | null
          via: string | null
          via_ref: string | null
        }
        Insert: {
          action: string
          actor_kind?: string
          actor_name?: string | null
          actor_user_id?: string | null
          changes?: Json
          created_at?: string
          error_code?: string | null
          expires_at?: string
          feature?: string
          group_key?: string | null
          id?: string
          ip?: unknown
          metadata?: Json
          organization_id?: string | null
          required_capability?: string | null
          result?: string
          retention_class?: string
          summary?: Json | null
          system_source?: string | null
          target_id?: string | null
          target_label?: string | null
          target_type?: string | null
          user_agent?: string | null
          via?: string | null
          via_ref?: string | null
        }
        Update: {
          action?: string
          actor_kind?: string
          actor_name?: string | null
          actor_user_id?: string | null
          changes?: Json
          created_at?: string
          error_code?: string | null
          expires_at?: string
          feature?: string
          group_key?: string | null
          id?: string
          ip?: unknown
          metadata?: Json
          organization_id?: string | null
          required_capability?: string | null
          result?: string
          retention_class?: string
          summary?: Json | null
          system_source?: string | null
          target_id?: string | null
          target_label?: string | null
          target_type?: string | null
          user_agent?: string | null
          via?: string | null
          via_ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_account_locks: {
        Row: {
          email_hash: string
          id: number
          locked_at: string
          reason: string
          unlock_method: string | null
          unlocked_at: string | null
          unlocked_by: string | null
          user_id: string | null
        }
        Insert: {
          email_hash: string
          id?: never
          locked_at?: string
          reason?: string
          unlock_method?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          user_id?: string | null
        }
        Update: {
          email_hash?: string
          id?: never
          locked_at?: string
          reason?: string
          unlock_method?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      auth_attempts: {
        Row: {
          action: string
          attempted_at: string
          id: number
          key_hash: string
          key_kind: string
          succeeded: boolean | null
        }
        Insert: {
          action: string
          attempted_at?: string
          id?: never
          key_hash: string
          key_kind: string
          succeeded?: boolean | null
        }
        Update: {
          action?: string
          attempted_at?: string
          id?: never
          key_hash?: string
          key_kind?: string
          succeeded?: boolean | null
        }
        Relationships: []
      }
      beds24_block_logs: {
        Row: {
          action: string
          created_at: string
          detail: string | null
          end_date: string
          external_room_ids: string[]
          id: string
          nights: number | null
          organization_id: string
          property_name: string | null
          reason: string | null
          purpose: string | null
          memo: string | null
          requested_by: string | null
          requested_by_name: string | null
          room_label: string | null
          start_date: string
          status: string
        }
        Insert: {
          action: string
          created_at?: string
          detail?: string | null
          end_date: string
          external_room_ids?: string[]
          id?: string
          nights?: number | null
          organization_id: string
          property_name?: string | null
          reason?: string | null
          purpose?: string | null
          memo?: string | null
          requested_by?: string | null
          requested_by_name?: string | null
          room_label?: string | null
          start_date: string
          status: string
        }
        Update: {
          action?: string
          created_at?: string
          detail?: string | null
          end_date?: string
          external_room_ids?: string[]
          id?: string
          nights?: number | null
          organization_id?: string
          property_name?: string | null
          reason?: string | null
          purpose?: string | null
          memo?: string | null
          requested_by?: string | null
          requested_by_name?: string | null
          room_label?: string | null
          start_date?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "beds24_block_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      beds24_deferred_refreshes: {
        Row: {
          attempts: number
          external_property_id: string
          last_error: string | null
          organization_id: string
          reason: string
          requested_at: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          external_property_id: string
          last_error?: string | null
          organization_id: string
          reason: string
          requested_at?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          external_property_id?: string
          last_error?: string | null
          organization_id?: string
          reason?: string
          requested_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "beds24_deferred_refreshes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      beds24_price_jobs: {
        Row: {
          adjust_mode: string | null
          attempt_count: number
          completed_at: string | null
          created_at: string
          error: string | null
          failed_room_ids: string[]
          id: string
          job_type: string
          organization_id: string
          percent_value: number | null
          processed_count: number
          property_id: string | null
          requested_by: string | null
          requested_by_name: string | null
          results: Json
          room_updates: Json
          started_at: string | null
          status: string
          total_count: number
          updated_at: string
        }
        Insert: {
          adjust_mode?: string | null
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          error?: string | null
          failed_room_ids?: string[]
          id?: string
          job_type: string
          organization_id: string
          percent_value?: number | null
          processed_count?: number
          property_id?: string | null
          requested_by?: string | null
          requested_by_name?: string | null
          results?: Json
          room_updates: Json
          started_at?: string | null
          status?: string
          total_count?: number
          updated_at?: string
        }
        Update: {
          adjust_mode?: string | null
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          error?: string | null
          failed_room_ids?: string[]
          id?: string
          job_type?: string
          organization_id?: string
          percent_value?: number | null
          processed_count?: number
          property_id?: string | null
          requested_by?: string | null
          requested_by_name?: string | null
          results?: Json
          room_updates?: Json
          started_at?: string | null
          status?: string
          total_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "beds24_price_jobs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds24_price_jobs_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds24_price_jobs_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      beds24_property_rates_state: {
        Row: {
          external_property_id: string
          last_full_read_at: string | null
          last_full_read_source: string | null
          last_missed_at: string | null
          last_missed_changes: number | null
          last_webhook_at: string | null
          organization_id: string
          updated_at: string
        }
        Insert: {
          external_property_id: string
          last_full_read_at?: string | null
          last_full_read_source?: string | null
          last_missed_at?: string | null
          last_missed_changes?: number | null
          last_webhook_at?: string | null
          organization_id: string
          updated_at?: string
        }
        Update: {
          external_property_id?: string
          last_full_read_at?: string | null
          last_full_read_source?: string | null
          last_missed_at?: string | null
          last_missed_changes?: number | null
          last_webhook_at?: string | null
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "beds24_property_rates_state_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      beds24_credit_usage: {
        Row: {
          action: string
          actor_job: string | null
          actor_kind: "user" | "auto"
          actor_name: string | null
          actor_user_id: string | null
          called_at: string
          cost: number | null
          credential_key: string
          feature: string
          http_status: number | null
          id: number
          item_count: number | null
          organization_id: string | null
          remaining: number | null
          resets_at: string | null
        }
        Insert: {
          action: string
          actor_job?: string | null
          actor_kind: "user" | "auto"
          actor_name?: string | null
          actor_user_id?: string | null
          called_at?: string
          cost?: number | null
          credential_key?: string
          feature: string
          http_status?: number | null
          id?: never
          item_count?: number | null
          organization_id?: string | null
          remaining?: number | null
          resets_at?: string | null
        }
        Update: {
          action?: string
          actor_job?: string | null
          actor_kind?: "user" | "auto"
          actor_name?: string | null
          actor_user_id?: string | null
          called_at?: string
          cost?: number | null
          credential_key?: string
          feature?: string
          http_status?: number | null
          id?: never
          item_count?: number | null
          organization_id?: string | null
          remaining?: number | null
          resets_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "beds24_credit_usage_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds24_credit_usage_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      beds24_sync_locks: {
        Row: {
          expires_at: string
          integration_id: string | null
          locked_at: string
          locked_by: string | null
          metadata: Json
          name: string
          reason: string | null
          updated_at: string
        }
        Insert: {
          expires_at: string
          integration_id?: string | null
          locked_at?: string
          locked_by?: string | null
          metadata?: Json
          name: string
          reason?: string | null
          updated_at?: string
        }
        Update: {
          expires_at?: string
          integration_id?: string | null
          locked_at?: string
          locked_by?: string | null
          metadata?: Json
          name?: string
          reason?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      beds24_integration_sync_state: {
        Row: {
          integration_id: string
          organization_id: string
          bookings_modified_cursor: string | null
          last_full_sweep_at: string | null
          messages_cursor: string | null
          reviews_cursor: string | null
          updated_at: string
        }
        Insert: {
          integration_id: string
          organization_id: string
          bookings_modified_cursor?: string | null
          last_full_sweep_at?: string | null
          messages_cursor?: string | null
          reviews_cursor?: string | null
          updated_at?: string
        }
        Update: {
          integration_id?: string
          organization_id?: string
          bookings_modified_cursor?: string | null
          last_full_sweep_at?: string | null
          messages_cursor?: string | null
          reviews_cursor?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      beds24_sync_state: {
        Row: {
          id: boolean
          last_full_sweep_at: string | null
          last_modified_cursor: string | null
          updated_at: string
        }
        Insert: {
          id?: boolean
          last_full_sweep_at?: string | null
          last_modified_cursor?: string | null
          updated_at?: string
        }
        Update: {
          id?: boolean
          last_full_sweep_at?: string | null
          last_modified_cursor?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      beds24_webhook_events: {
        Row: {
          booking_summary: Json
          content_type: string | null
          created_at: string
          duration_ms: number | null
          error_message: string | null
          failed_count: number
          http_status: number | null
          id: string
          modes: string[]
          organization_id: string | null
          processed_count: number
          raw_payload: Json | null
          received_at: string
          succeeded_count: number
          trigger_source: string
        }
        Insert: {
          booking_summary?: Json
          content_type?: string | null
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          failed_count?: number
          http_status?: number | null
          id?: string
          modes?: string[]
          organization_id?: string | null
          processed_count?: number
          raw_payload?: Json | null
          received_at?: string
          succeeded_count?: number
          trigger_source?: string
        }
        Update: {
          booking_summary?: Json
          content_type?: string | null
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          failed_count?: number
          http_status?: number | null
          id?: string
          modes?: string[]
          organization_id?: string | null
          processed_count?: number
          raw_payload?: Json | null
          received_at?: string
          succeeded_count?: number
          trigger_source?: string
        }
        Relationships: [
          {
            foreignKeyName: "beds24_webhook_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_destinations: {
        Row: {
          channel_key: string
          created_at: string
          id: string
          job_key: string
          locales: string[]
          organization_id: string
          updated_at: string
        }
        Insert: {
          channel_key: string
          created_at?: string
          id?: string
          job_key: string
          locales: string[]
          organization_id: string
          updated_at?: string
        }
        Update: {
          channel_key?: string
          created_at?: string
          id?: string
          job_key?: string
          locales?: string[]
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_destinations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_jobs: {
        Row: {
          created_at: string
          enabled: boolean
          enabled_at: string | null
          event_cursor: string | null
          id: string
          job_key: string
          last_done_on: string | null
          next_wake_at: string | null
          organization_id: string
          retry_until: string
          send_time: string
          settings: Json
          updated_at: string
          updated_by: string | null
          weekdays: number[]
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          enabled_at?: string | null
          event_cursor?: string | null
          id?: string
          job_key: string
          last_done_on?: string | null
          next_wake_at?: string | null
          organization_id: string
          retry_until?: string
          send_time?: string
          settings?: Json
          updated_at?: string
          updated_by?: string | null
          weekdays?: number[]
        }
        Update: {
          created_at?: string
          enabled?: boolean
          enabled_at?: string | null
          event_cursor?: string | null
          id?: string
          job_key?: string
          last_done_on?: string | null
          next_wake_at?: string | null
          organization_id?: string
          retry_until?: string
          send_time?: string
          settings?: Json
          updated_at?: string
          updated_by?: string | null
          weekdays?: number[]
        }
        Relationships: [
          {
            foreignKeyName: "automation_jobs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_runs: {
        Row: {
          actor_id: string | null
          channel_key: string | null
          created_at: string
          dedupe_key: string | null
          id: string
          job_key: string
          locale: string | null
          message: string | null
          message_hash: string | null
          meta: Json
          organization_id: string
          reason: string | null
          status: string
          target_date: string | null
          trigger: string
        }
        Insert: {
          actor_id?: string | null
          channel_key?: string | null
          created_at?: string
          dedupe_key?: string | null
          id?: string
          job_key: string
          locale?: string | null
          message?: string | null
          message_hash?: string | null
          meta?: Json
          organization_id: string
          reason?: string | null
          status: string
          target_date?: string | null
          trigger: string
        }
        Update: {
          actor_id?: string | null
          channel_key?: string | null
          created_at?: string
          dedupe_key?: string | null
          id?: string
          job_key?: string
          locale?: string | null
          message?: string | null
          message_hash?: string | null
          meta?: Json
          organization_id?: string
          reason?: string | null
          status?: string
          target_date?: string | null
          trigger?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_setting_logs: {
        Row: {
          actor_id: string | null
          changes: Json
          created_at: string
          id: string
          job_key: string
          organization_id: string
        }
        Insert: {
          actor_id?: string | null
          changes?: Json
          created_at?: string
          id?: string
          job_key: string
          organization_id: string
        }
        Update: {
          actor_id?: string | null
          changes?: Json
          created_at?: string
          id?: string
          job_key?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_setting_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      board_comments: {
        Row: {
          content: string
          created_at: string
          created_by_user_id: string
          deleted_at: string | null
          deleted_by_user_id: string | null
          id: string
          image_urls: string[]
          mention_all: boolean
          mentioned_user_ids: string[]
          organization_id: string
          post_id: string
        }
        Insert: {
          content: string
          created_at?: string
          created_by_user_id: string
          deleted_at?: string | null
          deleted_by_user_id?: string | null
          id?: string
          image_urls?: string[]
          mention_all?: boolean
          mentioned_user_ids?: string[]
          organization_id: string
          post_id: string
        }
        Update: {
          content?: string
          created_at?: string
          created_by_user_id?: string
          deleted_at?: string | null
          deleted_by_user_id?: string | null
          id?: string
          image_urls?: string[]
          mention_all?: boolean
          mentioned_user_ids?: string[]
          organization_id?: string
          post_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_comments_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_comments_deleted_by_user_id_fkey"
            columns: ["deleted_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_comments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "board_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      board_post_reads: {
        Row: {
          post_id: string
          read_at: string
          user_id: string
        }
        Insert: {
          post_id: string
          read_at?: string
          user_id: string
        }
        Update: {
          post_id?: string
          read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_post_reads_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "board_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_post_reads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      board_posts: {
        Row: {
          allow_comments: boolean
          content: string
          created_at: string
          created_by_user_id: string
          deleted_at: string | null
          file_attachments: Json
          id: string
          image_urls: string[]
          is_pinned: boolean
          organization_id: string
          pinned_at: string | null
          pinned_by_user_id: string | null
          tags: string[]
          title: string | null
          updated_at: string
        }
        Insert: {
          allow_comments?: boolean
          content: string
          created_at?: string
          created_by_user_id: string
          deleted_at?: string | null
          file_attachments?: Json
          id?: string
          image_urls?: string[]
          is_pinned?: boolean
          organization_id: string
          pinned_at?: string | null
          pinned_by_user_id?: string | null
          tags?: string[]
          title?: string | null
          updated_at?: string
        }
        Update: {
          allow_comments?: boolean
          content?: string
          created_at?: string
          created_by_user_id?: string
          deleted_at?: string | null
          file_attachments?: Json
          id?: string
          image_urls?: string[]
          is_pinned?: boolean
          organization_id?: string
          pinned_at?: string | null
          pinned_by_user_id?: string | null
          tags?: string[]
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_posts_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_posts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_posts_pinned_by_user_id_fkey"
            columns: ["pinned_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      board_reactions: {
        Row: {
          created_at: string
          emoji: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          emoji: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_reactions_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "board_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_reactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      board_reports: {
        Row: {
          comment_id: string | null
          created_at: string
          id: string
          note: string | null
          organization_id: string
          post_id: string
          reason: string
          reporter_user_id: string
          resolved_at: string | null
          resolved_by_user_id: string | null
          status: string
          target_author_user_id: string | null
          target_type: string
        }
        Insert: {
          comment_id?: string | null
          created_at?: string
          id?: string
          note?: string | null
          organization_id: string
          post_id: string
          reason: string
          reporter_user_id: string
          resolved_at?: string | null
          resolved_by_user_id?: string | null
          status?: string
          target_author_user_id?: string | null
          target_type: string
        }
        Update: {
          comment_id?: string | null
          created_at?: string
          id?: string
          note?: string | null
          organization_id?: string
          post_id?: string
          reason?: string
          reporter_user_id?: string
          resolved_at?: string | null
          resolved_by_user_id?: string | null
          status?: string
          target_author_user_id?: string | null
          target_type?: string
        }
        Relationships: []
      }
      buildings: {
        Row: {
          address_en: string | null
          address_ja: string | null
          address_ko: string | null
          building_key: string
          canonical_name: string
          checkin_enabled: boolean
          country_code: string | null
          created_at: string
          extra_names: Json
          guest_keybox_visible: boolean
          guest_link_id: string
          id: string
          kind: string
          lat: number | null
          lng: number | null
          map_style: Json
          map_url: string | null
          name_aliases: string[]
          name_en: string | null
          name_ja: string | null
          name_ko: string | null
          operational_excluded: boolean
          organization_id: string
          payroll_summary_code: string | null
          property_client_id: string | null
          room_code_prefix: string | null
          room_code_style: string
          room_label_aliases: Json
          sort_order: number
          status: string
          timezone: string | null
          updated_at: string
          whole_unit: boolean
        }
        Insert: {
          address_en?: string | null
          address_ja?: string | null
          address_ko?: string | null
          building_key: string
          canonical_name: string
          checkin_enabled?: boolean
          country_code?: string | null
          created_at?: string
          extra_names?: Json
          guest_keybox_visible?: boolean
          guest_link_id?: string
          id?: string
          kind?: string
          lat?: number | null
          lng?: number | null
          map_style?: Json
          map_url?: string | null
          name_aliases?: string[]
          name_en?: string | null
          name_ja?: string | null
          name_ko?: string | null
          operational_excluded?: boolean
          organization_id: string
          payroll_summary_code?: string | null
          property_client_id?: string | null
          room_code_prefix?: string | null
          room_code_style?: string
          room_label_aliases?: Json
          sort_order?: number
          status?: string
          timezone?: string | null
          updated_at?: string
          whole_unit?: boolean
        }
        Update: {
          address_en?: string | null
          address_ja?: string | null
          address_ko?: string | null
          building_key?: string
          canonical_name?: string
          checkin_enabled?: boolean
          country_code?: string | null
          created_at?: string
          extra_names?: Json
          guest_keybox_visible?: boolean
          guest_link_id?: string
          id?: string
          kind?: string
          lat?: number | null
          lng?: number | null
          map_style?: Json
          map_url?: string | null
          name_aliases?: string[]
          name_en?: string | null
          name_ja?: string | null
          name_ko?: string | null
          operational_excluded?: boolean
          organization_id?: string
          payroll_summary_code?: string | null
          property_client_id?: string | null
          room_code_prefix?: string | null
          room_code_style?: string
          room_label_aliases?: Json
          sort_order?: number
          status?: string
          timezone?: string | null
          updated_at?: string
          whole_unit?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "buildings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      buildings_retired_guest_links: {
        Row: {
          building_id: string | null
          guest_link_id: string
          organization_id: string | null
          retired_at: string
        }
        Insert: {
          building_id?: string | null
          guest_link_id: string
          organization_id?: string | null
          retired_at?: string
        }
        Update: {
          building_id?: string | null
          guest_link_id?: string
          organization_id?: string | null
          retired_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "buildings_retired_guest_links_building_id_fkey"
            columns: ["building_id"]
            isOneToOne: false
            referencedRelation: "buildings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buildings_retired_guest_links_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      bug_reports: {
        Row: {
          closed_at: string | null
          closed_by_user_id: string | null
          created_at: string
          description: string
          id: string
          image_urls: string[]
          organization_id: string
          reported_by_user_id: string
          reviewed_by_user_id: string | null
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          closed_at?: string | null
          closed_by_user_id?: string | null
          created_at?: string
          description: string
          id?: string
          image_urls?: string[]
          organization_id: string
          reported_by_user_id: string
          reviewed_by_user_id?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_by_user_id?: string | null
          created_at?: string
          description?: string
          id?: string
          image_urls?: string[]
          organization_id?: string
          reported_by_user_id?: string
          reviewed_by_user_id?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bug_reports_closed_by_user_id_fkey"
            columns: ["closed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bug_reports_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bug_reports_reported_by_user_id_fkey"
            columns: ["reported_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bug_reports_reviewed_by_user_id_fkey"
            columns: ["reviewed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      capability_policies: {
        Row: {
          capability: string
          individual_deny: boolean
          individual_grant: boolean
          platform_bypass: boolean
        }
        Insert: {
          capability: string
          individual_deny: boolean
          individual_grant: boolean
          platform_bypass: boolean
        }
        Update: {
          capability?: string
          individual_deny?: boolean
          individual_grant?: boolean
          platform_bypass?: boolean
        }
        Relationships: []
      }
      capability_roles: {
        Row: {
          capability: string
          role: Database["public"]["Enums"]["organization_role"]
        }
        Insert: {
          capability: string
          role: Database["public"]["Enums"]["organization_role"]
        }
        Update: {
          capability?: string
          role?: Database["public"]["Enums"]["organization_role"]
        }
        Relationships: []
      }
      capability_tiers: {
        Row: {
          capability: string
          tier: Database["public"]["Enums"]["org_tier"]
        }
        Insert: {
          capability: string
          tier: Database["public"]["Enums"]["org_tier"]
        }
        Update: {
          capability?: string
          tier?: Database["public"]["Enums"]["org_tier"]
        }
        Relationships: []
      }
      cleaning_list_assignees: {
        Row: {
          assign_date: string
          names: string
          organization_id: string
          room_key: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          assign_date: string
          names: string
          organization_id: string
          room_key: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          assign_date?: string
          names?: string
          organization_id?: string
          room_key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cleaning_list_assignees_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      cleaning_list_extra_rooms: {
        Row: {
          created_at: string
          created_by: string | null
          note: string | null
          organization_id: string
          property_name: string
          room_key: string
          room_label: string
          target_date: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          note?: string | null
          organization_id: string
          property_name: string
          room_key: string
          room_label: string
          target_date: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          note?: string | null
          organization_id?: string
          property_name?: string
          room_key?: string
          room_label?: string
          target_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "cleaning_list_extra_rooms_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      cleaning_assign_setting_logs: {
        Row: {
          actor_id: string | null
          changes: Json
          created_at: string
          id: string
          organization_id: string
        }
        Insert: {
          actor_id?: string | null
          changes: Json
          created_at?: string
          id?: string
          organization_id: string
        }
        Update: {
          actor_id?: string | null
          changes?: Json
          created_at?: string
          id?: string
          organization_id?: string
        }
        Relationships: []
      }
      cleaning_assign_settings: {
        Row: {
          flag_threshold: number
          organization_id: string
          owner_id: string
          rules: Json
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          flag_threshold?: number
          organization_id: string
          owner_id: string
          rules?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          flag_threshold?: number
          organization_id?: string
          owner_id?: string
          rules?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      cleaning_assignments: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          property_name: string
          room_key: string
          room_label: string
          user_id: string
          work_date: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          property_name: string
          room_key: string
          room_label: string
          user_id: string
          work_date: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          property_name?: string
          room_key?: string
          room_label?: string
          user_id?: string
          work_date?: string
        }
        Relationships: []
      }
      cleaning_fixed_staff: {
        Row: {
          organization_id: string
          owner_id: string
          position: number
          property_name: string
          tier: number
          user_id: string
        }
        Insert: {
          organization_id: string
          owner_id: string
          position?: number
          property_name: string
          tier: number
          user_id: string
        }
        Update: {
          organization_id?: string
          owner_id?: string
          position?: number
          property_name?: string
          tier?: number
          user_id?: string
        }
        Relationships: []
      }
      cleaning_room_holds: {
        Row: {
          closed_session_id: string | null
          created_at: string
          created_by: string | null
          kind: string
          organization_id: string
          origin_date: string
          property_name: string
          reason: string | null
          removed_user_ids: string[]
          room_key: string
          room_label: string
          until_date: string | null
        }
        Insert: {
          closed_session_id?: string | null
          created_at?: string
          created_by?: string | null
          kind: string
          organization_id: string
          origin_date: string
          property_name: string
          reason?: string | null
          removed_user_ids?: string[]
          room_key: string
          room_label: string
          until_date?: string | null
        }
        Update: {
          closed_session_id?: string | null
          created_at?: string
          created_by?: string | null
          kind?: string
          organization_id?: string
          origin_date?: string
          property_name?: string
          reason?: string | null
          removed_user_ids?: string[]
          room_key?: string
          room_label?: string
          until_date?: string | null
        }
        Relationships: []
      }
      cleaning_room_settings: {
        Row: {
          organization_id: string
          owner_id: string
          room_key: string
          updated_at: string
          updated_by: string | null
          usual_headcount: number
        }
        Insert: {
          organization_id: string
          owner_id: string
          room_key: string
          updated_at?: string
          updated_by?: string | null
          usual_headcount?: number
        }
        Update: {
          organization_id?: string
          owner_id?: string
          room_key?: string
          updated_at?: string
          updated_by?: string | null
          usual_headcount?: number
        }
        Relationships: []
      }
      cleaning_shift_applications: {
        Row: {
          cancel_request_note: string | null
          cancel_requested_at: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          created_by: string | null
          organization_id: string
          source: string
          start_time: string | null
          updated_at: string
          user_id: string
          work_date: string
        }
        Insert: {
          cancel_request_note?: string | null
          cancel_requested_at?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          created_by?: string | null
          organization_id: string
          source?: string
          start_time?: string | null
          updated_at?: string
          user_id: string
          work_date: string
        }
        Update: {
          cancel_request_note?: string | null
          cancel_requested_at?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          created_by?: string | null
          organization_id?: string
          source?: string
          start_time?: string | null
          updated_at?: string
          user_id?: string
          work_date?: string
        }
        Relationships: []
      }
      cleaning_staff_profiles: {
        Row: {
          default_start_time: string | null
          main_properties: string[]
          memo: string | null
          organization_id: string
          owner_id: string
          priority: boolean
          trainee: boolean
          trainee_check_at: number
          trainer: boolean
          updated_at: string
          updated_by: string | null
          user_id: string
        }
        Insert: {
          default_start_time?: string | null
          main_properties?: string[]
          memo?: string | null
          organization_id: string
          owner_id: string
          priority?: boolean
          trainee?: boolean
          trainee_check_at?: number
          trainer?: boolean
          updated_at?: string
          updated_by?: string | null
          user_id: string
        }
        Update: {
          default_start_time?: string | null
          main_properties?: string[]
          memo?: string | null
          organization_id?: string
          owner_id?: string
          priority?: boolean
          trainee?: boolean
          trainee_check_at?: number
          trainer?: boolean
          updated_at?: string
          updated_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      cleaning_sessions: {
        Row: {
          cleaning_date: string
          closed_without_cleaning: boolean
          completed_at: string | null
          admin_complete_snapshot: Json | null
          completed_by_admin: string | null
          created_at: string
          duration_seconds: number | null
          id: string
          notes: string | null
          organization_id: string
          room_key: string | null
          room_label: string
          staff_user_id: string
          started_at: string
          status: Database["public"]["Enums"]["cleaning_status"]
          task_label: string
          updated_at: string
        }
        Insert: {
          cleaning_date?: string
          closed_without_cleaning?: boolean
          completed_at?: string | null
          admin_complete_snapshot?: Json | null
          completed_by_admin?: string | null
          created_at?: string
          duration_seconds?: number | null
          id?: string
          notes?: string | null
          organization_id: string
          room_key?: string | null
          room_label: string
          staff_user_id: string
          started_at?: string
          status?: Database["public"]["Enums"]["cleaning_status"]
          task_label: string
          updated_at?: string
        }
        Update: {
          cleaning_date?: string
          closed_without_cleaning?: boolean
          completed_at?: string | null
          admin_complete_snapshot?: Json | null
          completed_by_admin?: string | null
          created_at?: string
          duration_seconds?: number | null
          id?: string
          notes?: string | null
          organization_id?: string
          room_key?: string | null
          room_label?: string
          staff_user_id?: string
          started_at?: string
          status?: Database["public"]["Enums"]["cleaning_status"]
          task_label?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cleaning_sessions_completed_by_admin_fkey"
            columns: ["completed_by_admin"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cleaning_sessions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cleaning_sessions_staff_user_id_fkey"
            columns: ["staff_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      complaint_comments: {
        Row: {
          complaint_id: string
          content: string
          created_at: string
          created_by_user_id: string
          deleted_at: string | null
          id: string
          image_urls: string[]
          organization_id: string
          submission_id: string | null
          updated_at: string
        }
        Insert: {
          complaint_id: string
          content: string
          created_at?: string
          created_by_user_id: string
          deleted_at?: string | null
          id?: string
          image_urls?: string[]
          organization_id: string
          submission_id?: string | null
          updated_at?: string
        }
        Update: {
          complaint_id?: string
          content?: string
          created_at?: string
          created_by_user_id?: string
          deleted_at?: string | null
          id?: string
          image_urls?: string[]
          organization_id?: string
          submission_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "complaint_comments_complaint_id_fkey"
            columns: ["complaint_id"]
            isOneToOne: false
            referencedRelation: "customer_complaints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_complaints: {
        Row: {
          created_at: string
          created_by_user_id: string
          description: string | null
          external_review_id: string | null
          external_review_snapshot: Json | null
          guest_name: string | null
          id: string
          image_urls: string[]
          organization_id: string
          platform: string
          platform_ref: string | null
          property_id: string | null
          property_name: string | null
          rating: number | null
          reservation_id: string | null
          resolved_at: string | null
          resolved_by_user_id: string | null
          room_id: string | null
          room_label: string | null
          status: string
          submission_id: string | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by_user_id: string
          description?: string | null
          external_review_id?: string | null
          external_review_snapshot?: Json | null
          guest_name?: string | null
          id?: string
          image_urls?: string[]
          organization_id: string
          platform: string
          platform_ref?: string | null
          property_id?: string | null
          property_name?: string | null
          rating?: number | null
          reservation_id?: string | null
          resolved_at?: string | null
          resolved_by_user_id?: string | null
          room_id?: string | null
          room_label?: string | null
          status?: string
          submission_id?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string
          description?: string | null
          external_review_id?: string | null
          external_review_snapshot?: Json | null
          guest_name?: string | null
          id?: string
          image_urls?: string[]
          organization_id?: string
          platform?: string
          platform_ref?: string | null
          property_id?: string | null
          property_name?: string | null
          rating?: number | null
          reservation_id?: string | null
          resolved_at?: string | null
          resolved_by_user_id?: string | null
          room_id?: string | null
          room_label?: string | null
          status?: string
          submission_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_complaints_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_complaints_external_review_id_fkey"
            columns: ["external_review_id"]
            isOneToOne: false
            referencedRelation: "external_reviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_complaints_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_complaints_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_complaints_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_complaints_resolved_by_user_id_fkey"
            columns: ["resolved_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_complaints_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      employment_type_history: {
        Row: {
          created_at: string
          created_by_user_id: string
          effective_from: string
          effective_to: string | null
          employment_type: string
          id: string
          organization_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by_user_id: string
          effective_from: string
          effective_to?: string | null
          employment_type: string
          id?: string
          organization_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string
          effective_from?: string
          effective_to?: string | null
          employment_type?: string
          id?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employment_type_history_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employment_type_history_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employment_type_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_fill_runs: {
        Row: {
          conflicts: number
          error_code: string | null
          fill_key: string | null
          filled: number
          finished_at: string | null
          id: string
          listing_id: string | null
          organization_id: string
          source_id: string | null
          source_kind: "reference" | "listing"
          started_at: string
          status: "running" | "done" | "failed"
        }
        Insert: {
          conflicts?: number
          error_code?: string | null
          fill_key?: string | null
          filled?: number
          finished_at?: string | null
          id?: string
          listing_id?: string | null
          organization_id: string
          source_id?: string | null
          source_kind: "reference" | "listing"
          started_at?: string
          status: "running" | "done" | "failed"
        }
        Update: {
          conflicts?: number
          error_code?: string | null
          fill_key?: string | null
          filled?: number
          finished_at?: string | null
          id?: string
          listing_id?: string | null
          organization_id?: string
          source_id?: string | null
          source_kind?: "reference" | "listing"
          started_at?: string
          status?: "running" | "done" | "failed"
        }
        Relationships: []
      }
      equipment_findings: {
        Row: {
          building_id: string | null
          created_at: string
          id: string
          kind_key: string
          listing_id: string | null
          organization_id: string
          quote: string | null
          room_id: string | null
          source_id: string | null
          source_kind: "reference" | "listing"
          title: string
          value: "present" | "absent"
        }
        Insert: {
          building_id?: string | null
          created_at?: string
          id?: string
          kind_key: string
          listing_id?: string | null
          organization_id: string
          quote?: string | null
          room_id?: string | null
          source_id?: string | null
          source_kind: "reference" | "listing"
          title: string
          value: "present" | "absent"
        }
        Update: {
          building_id?: string | null
          created_at?: string
          id?: string
          kind_key?: string
          listing_id?: string | null
          organization_id?: string
          quote?: string | null
          room_id?: string | null
          source_id?: string | null
          source_kind?: "reference" | "listing"
          title?: string
          value?: "present" | "absent"
        }
        Relationships: []
      }
      equipment_kinds_custom: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          key: string
          level: "building" | "room"
          name: Json
          organization_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          key: string
          level: "building" | "room"
          name: Json
          organization_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          key?: string
          level?: "building" | "room"
          name?: Json
          organization_id?: string
        }
        Relationships: []
      }
      equipment_values: {
        Row: {
          building_id: string | null
          id: string
          kind_key: string
          organization_id: string
          room_id: string | null
          updated_at: string
          updated_by: string | null
          value: "present" | "absent"
        }
        Insert: {
          building_id?: string | null
          id?: string
          kind_key: string
          organization_id: string
          room_id?: string | null
          updated_at?: string
          updated_by?: string | null
          value: "present" | "absent"
        }
        Update: {
          building_id?: string | null
          id?: string
          kind_key?: string
          organization_id?: string
          room_id?: string | null
          updated_at?: string
          updated_by?: string | null
          value?: "present" | "absent"
        }
        Relationships: []
      }
      external_reviews: {
        Row: {
          created_at: string
          external_review_id: string
          guest_display_name: string | null
          headline: string | null
          id: string
          imported_at: string
          linked_complaint_id: string | null
          negative_review_text: string | null
          organization_id: string
          ota_replied_at: string | null
          ota_reply_text: string | null
          positive_review_text: string | null
          private_feedback: string | null
          property_id: string | null
          property_name: string | null
          provider: string
          rating_breakdown: Json
          rating_scale: number | null
          rating_value: number | null
          raw_payload: Json
          reservation_id: string | null
          review_text: string | null
          reviewed_at: string | null
          risk_level: string
          room_id: string | null
          room_label: string | null
          source_language_code: string | null
          source_reservation_id: string | null
          source_updated_at: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          external_review_id: string
          guest_display_name?: string | null
          headline?: string | null
          id?: string
          imported_at?: string
          linked_complaint_id?: string | null
          negative_review_text?: string | null
          organization_id: string
          ota_replied_at?: string | null
          ota_reply_text?: string | null
          positive_review_text?: string | null
          private_feedback?: string | null
          property_id?: string | null
          property_name?: string | null
          provider: string
          rating_breakdown?: Json
          rating_scale?: number | null
          rating_value?: number | null
          raw_payload?: Json
          reservation_id?: string | null
          review_text?: string | null
          reviewed_at?: string | null
          risk_level?: string
          room_id?: string | null
          room_label?: string | null
          source_language_code?: string | null
          source_reservation_id?: string | null
          source_updated_at?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          external_review_id?: string
          guest_display_name?: string | null
          headline?: string | null
          id?: string
          imported_at?: string
          linked_complaint_id?: string | null
          negative_review_text?: string | null
          organization_id?: string
          ota_replied_at?: string | null
          ota_reply_text?: string | null
          positive_review_text?: string | null
          private_feedback?: string | null
          property_id?: string | null
          property_name?: string | null
          provider?: string
          rating_breakdown?: Json
          rating_scale?: number | null
          rating_value?: number | null
          raw_payload?: Json
          reservation_id?: string | null
          review_text?: string | null
          reviewed_at?: string | null
          risk_level?: string
          room_id?: string | null
          room_label?: string | null
          source_language_code?: string | null
          source_reservation_id?: string | null
          source_updated_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_reviews_linked_complaint_id_fkey"
            columns: ["linked_complaint_id"]
            isOneToOne: false
            referencedRelation: "customer_complaints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_reviews_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_reviews_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_reviews_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_reviews_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_conversations: {
        Row: {
          ai_disclosed_at: string | null
          ai_paused_by: string | null
          ai_paused_until: string | null
          booking_status: string | null
          channel: string | null
          check_in_date: string | null
          check_out_date: string | null
          created_at: string
          guest_language: string | null
          guest_name: string | null
          guest_name_key: string | null
          id: string
          last_guest_at: string | null
          last_message_at: string | null
          last_reply_at: string | null
          organization_id: string
          property_id: string | null
          property_name: string | null
          provider: string
          provider_booking_id: string
          reservation_id: string | null
          room_id: string | null
          room_label: string | null
          snooze_until: string | null
          status: "awaiting" | "done" | "snoozed"
          updated_at: string
          waiting_since: string | null
        }
        Insert: {
          ai_disclosed_at?: string | null
          ai_paused_by?: string | null
          ai_paused_until?: string | null
          booking_status?: string | null
          channel?: string | null
          check_in_date?: string | null
          check_out_date?: string | null
          created_at?: string
          guest_language?: string | null
          guest_name?: string | null
          id?: string
          last_guest_at?: string | null
          last_message_at?: string | null
          last_reply_at?: string | null
          organization_id: string
          property_id?: string | null
          property_name?: string | null
          provider: string
          provider_booking_id: string
          reservation_id?: string | null
          room_id?: string | null
          room_label?: string | null
          snooze_until?: string | null
          status?: "awaiting" | "done" | "snoozed"
          updated_at?: string
          waiting_since?: string | null
        }
        Update: {
          ai_disclosed_at?: string | null
          ai_paused_by?: string | null
          ai_paused_until?: string | null
          booking_status?: string | null
          channel?: string | null
          check_in_date?: string | null
          check_out_date?: string | null
          created_at?: string
          guest_language?: string | null
          guest_name?: string | null
          id?: string
          last_guest_at?: string | null
          last_message_at?: string | null
          last_reply_at?: string | null
          organization_id?: string
          property_id?: string | null
          property_name?: string | null
          provider?: string
          provider_booking_id?: string
          reservation_id?: string | null
          room_id?: string | null
          room_label?: string | null
          snooze_until?: string | null
          status?: "awaiting" | "done" | "snoozed"
          updated_at?: string
          waiting_since?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "guest_conversations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_conversations_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_conversations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_conversations_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          }
        ]
      }
      guest_message_backfill_state: {
        Row: {
          created_at: string
          failed_booking_ids: string[]
          failed_bookings: number
          fetched_count: number
          finished_at: string | null
          imported_count: number
          last_error: string | null
          last_measure: Json | null
          last_run_at: string | null
          lease_until: string | null
          max_age_days: number
          next_page: number
          organization_id: string
          page_attempts: number
          pages_done: number
          provider: string
          resume_after: string | null
          run_id: string | null
          skipped_count: number
          started_at: string | null
          status: string
          unrouted_count: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          failed_booking_ids?: string[]
          failed_bookings?: number
          fetched_count?: number
          finished_at?: string | null
          imported_count?: number
          last_error?: string | null
          last_measure?: Json | null
          last_run_at?: string | null
          lease_until?: string | null
          max_age_days?: number
          next_page?: number
          organization_id: string
          page_attempts?: number
          pages_done?: number
          provider?: string
          resume_after?: string | null
          run_id?: string | null
          skipped_count?: number
          started_at?: string | null
          status?: string
          unrouted_count?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          failed_booking_ids?: string[]
          failed_bookings?: number
          fetched_count?: number
          finished_at?: string | null
          imported_count?: number
          last_error?: string | null
          last_measure?: Json | null
          last_run_at?: string | null
          lease_until?: string | null
          max_age_days?: number
          next_page?: number
          organization_id?: string
          page_attempts?: number
          pages_done?: number
          provider?: string
          resume_after?: string | null
          run_id?: string | null
          skipped_count?: number
          started_at?: string | null
          status?: string
          unrouted_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_backfill_state_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          }
        ]
      }
      auto_message_rules: {
        Row: {
          body_en: string
          body_ja: string
          body_ko: string
          created_at: string
          created_by: string | null
          enabled: boolean
          enabled_at: string | null
          id: string
          name: string
          offset_days: number
          organization_id: string
          send_time: string | null
          sort_order: number
          target_buildings: string[]
          target_channels: string[]
          target_statuses: string[]
          trigger: string
          updated_at: string
        }
        Insert: {
          body_en?: string
          body_ja?: string
          body_ko?: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          enabled_at?: string | null
          id?: string
          name: string
          offset_days?: number
          organization_id: string
          send_time?: string | null
          sort_order?: number
          target_buildings?: string[]
          target_channels?: string[]
          target_statuses?: string[]
          trigger: string
          updated_at?: string
        }
        Update: {
          body_en?: string
          body_ja?: string
          body_ko?: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          enabled_at?: string | null
          id?: string
          name?: string
          offset_days?: number
          organization_id?: string
          send_time?: string | null
          sort_order?: number
          target_buildings?: string[]
          target_channels?: string[]
          target_statuses?: string[]
          trigger?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "auto_message_rules_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      auto_message_runs: {
        Row: {
          channel: string | null
          check_in_date: string | null
          check_out_date: string | null
          conversation_id: string | null
          created_at: string
          guest_name: string | null
          id: string
          missing_variables: string[]
          organization_id: string
          outbox_id: string | null
          paused_at: string | null
          paused_by: string | null
          property_name: string | null
          provider: string
          provider_booking_id: string
          queued_at: string | null
          reservation_id: string | null
          room_label: string | null
          rule_trigger: string | null
          rule_id: string
          scheduled_at: string
          skip_reason: string | null
          status: string
          updated_at: string
        }
        Insert: {
          channel?: string | null
          check_in_date?: string | null
          check_out_date?: string | null
          conversation_id?: string | null
          created_at?: string
          guest_name?: string | null
          id?: string
          missing_variables?: string[]
          organization_id: string
          outbox_id?: string | null
          paused_at?: string | null
          paused_by?: string | null
          property_name?: string | null
          provider?: string
          provider_booking_id: string
          queued_at?: string | null
          reservation_id?: string | null
          room_label?: string | null
          rule_trigger?: string | null
          rule_id: string
          scheduled_at: string
          skip_reason?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          channel?: string | null
          check_in_date?: string | null
          check_out_date?: string | null
          conversation_id?: string | null
          created_at?: string
          guest_name?: string | null
          id?: string
          missing_variables?: string[]
          organization_id?: string
          outbox_id?: string | null
          paused_at?: string | null
          paused_by?: string | null
          property_name?: string | null
          provider?: string
          provider_booking_id?: string
          queued_at?: string | null
          reservation_id?: string | null
          room_label?: string | null
          rule_trigger?: string | null
          rule_id?: string
          scheduled_at?: string
          skip_reason?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "auto_message_runs_rule_fkey"
            columns: ["rule_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "auto_message_rules"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "auto_message_runs_outbox_id_fkey"
            columns: ["outbox_id"]
            isOneToOne: false
            referencedRelation: "guest_message_outbox"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auto_message_runs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "guest_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auto_message_runs_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auto_message_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_message_links: {
        Row: {
          conversation_id: string
          created_at: string
          created_by: string | null
          id: string
          message_id: string | null
          organization_id: string
          target_id: string
          target_type: string
        }
        Insert: {
          conversation_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          message_id?: string | null
          organization_id: string
          target_id: string
          target_type: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          message_id?: string | null
          organization_id?: string
          target_id?: string
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_links_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "guest_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_message_links_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "guest_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_message_links_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_message_saved_replies: {
        Row: {
          body_en: string
          body_ja: string
          body_ko: string
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          purpose: string | null
          sort_order: number
          title: string
          updated_at: string
        }
        Insert: {
          body_en?: string
          body_ja?: string
          body_ko?: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          purpose?: string | null
          sort_order?: number
          title: string
          updated_at?: string
        }
        Update: {
          body_en?: string
          body_ja?: string
          body_ko?: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          purpose?: string | null
          sort_order?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_saved_replies_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_reply_pairs: {
        Row: {
          asked_at: string
          conversation_id: string
          created_at: string
          embed_model: string | null
          embedding: string | null
          id: string
          organization_id: string
          property_name: string | null
          question_message_id: string
          question_text: string
          reply_message_id: string | null
          reply_text: string | null
          updated_at: string
        }
        Insert: {
          asked_at: string
          conversation_id: string
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          organization_id: string
          property_name?: string | null
          question_message_id: string
          question_text: string
          reply_message_id?: string | null
          reply_text?: string | null
          updated_at?: string
        }
        Update: {
          asked_at?: string
          conversation_id?: string
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          organization_id?: string
          property_name?: string | null
          question_message_id?: string
          question_text?: string
          reply_message_id?: string | null
          reply_text?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      guest_saved_reply_embeddings: {
        Row: {
          body_hash: string
          embed_model: string
          embedding: string
          organization_id: string
          saved_reply_id: string
          updated_at: string
        }
        Insert: {
          body_hash: string
          embed_model: string
          embedding: string
          organization_id: string
          saved_reply_id: string
          updated_at?: string
        }
        Update: {
          body_hash?: string
          embed_model?: string
          embedding?: string
          organization_id?: string
          saved_reply_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      guest_reply_assist_events: {
        Row: {
          conversation_id: string
          cost_micro_usd: number
          created_at: string
          draft_hash: string | null
          draft_id: string
          id: string
          input_tokens: number
          kind: string
          message_id: string | null
          model: string | null
          organization_id: string
          output_tokens: number
          placeholders: string[]
          user_id: string | null
          wrong_reason: string | null
        }
        Insert: {
          conversation_id: string
          cost_micro_usd?: number
          created_at?: string
          draft_hash?: string | null
          draft_id: string
          id?: string
          input_tokens?: number
          kind: string
          message_id?: string | null
          model?: string | null
          organization_id: string
          output_tokens?: number
          placeholders?: string[]
          user_id?: string | null
          wrong_reason?: string | null
        }
        Update: {
          conversation_id?: string
          cost_micro_usd?: number
          created_at?: string
          draft_hash?: string | null
          draft_id?: string
          id?: string
          input_tokens?: number
          kind?: string
          message_id?: string | null
          model?: string | null
          organization_id?: string
          output_tokens?: number
          placeholders?: string[]
          user_id?: string | null
          wrong_reason?: string | null
        }
        Relationships: []
      }
      guest_reply_candidate_runs: {
        Row: {
          cost_micro_usd: number
          error_key: string | null
          finished_at: string | null
          id: string
          input_tokens: number
          model: string | null
          organization_id: string
          output_tokens: number
          skip_notes: Json
          source_count: number
          source_since: string | null
          source_until: string | null
          started_at: string
          started_by: string | null
          status: string
        }
        Insert: {
          cost_micro_usd?: number
          error_key?: string | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          model?: string | null
          organization_id: string
          output_tokens?: number
          skip_notes?: Json
          source_count?: number
          source_since?: string | null
          source_until?: string | null
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Update: {
          cost_micro_usd?: number
          error_key?: string | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          model?: string | null
          organization_id?: string
          output_tokens?: number
          skip_notes?: Json
          source_count?: number
          source_since?: string | null
          source_until?: string | null
          started_at?: string
          started_by?: string | null
          status?: string
        }
        Relationships: []
      }
      guest_reply_candidates: {
        Row: {
          applied_previous: Json | null
          ask_count: number
          bodies: Json
          centroid: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          evidence: Json
          field: string | null
          first_asked_at: string | null
          id: string
          kind: string
          last_asked_at: string | null
          note: Json
          options: Json
          organization_id: string
          property_name: string | null
          question: Json
          result_saved_reply_id: string | null
          run_id: string | null
          similar_saved_reply_id: string | null
          status: string
          title: Json
          value_hashes: string[]
        }
        Insert: {
          applied_previous?: Json | null
          ask_count?: number
          bodies?: Json
          centroid?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          evidence?: Json
          field?: string | null
          first_asked_at?: string | null
          id?: string
          kind: string
          last_asked_at?: string | null
          note?: Json
          options?: Json
          organization_id: string
          property_name?: string | null
          question?: Json
          result_saved_reply_id?: string | null
          run_id?: string | null
          similar_saved_reply_id?: string | null
          status?: string
          title?: Json
          value_hashes?: string[]
        }
        Update: {
          applied_previous?: Json | null
          ask_count?: number
          bodies?: Json
          centroid?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          evidence?: Json
          field?: string | null
          first_asked_at?: string | null
          id?: string
          kind?: string
          last_asked_at?: string | null
          note?: Json
          options?: Json
          organization_id?: string
          property_name?: string | null
          question?: Json
          result_saved_reply_id?: string | null
          run_id?: string | null
          similar_saved_reply_id?: string | null
          status?: string
          title?: Json
          value_hashes?: string[]
        }
        Relationships: []
      }
      guest_message_channel_state: {
        Row: {
          created_at: string
          credit_reserve: number
          last_credit_remaining: number | null
          last_credit_reset_at: string | null
          last_message_webhook_at: string | null
          last_reconcile_at: string | null
          last_reconcile_error: string | null
          last_request_cost: number | null
          last_webhook_at: string | null
          night_pause: boolean
          organization_id: string
          provider: string
          settings: Json
          stall_hours: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          credit_reserve?: number
          last_credit_remaining?: number | null
          last_credit_reset_at?: string | null
          last_message_webhook_at?: string | null
          last_reconcile_at?: string | null
          last_reconcile_error?: string | null
          last_request_cost?: number | null
          last_webhook_at?: string | null
          night_pause?: boolean
          organization_id: string
          provider?: string
          settings?: Json
          stall_hours?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          credit_reserve?: number
          last_credit_remaining?: number | null
          last_credit_reset_at?: string | null
          last_message_webhook_at?: string | null
          last_reconcile_at?: string | null
          last_reconcile_error?: string | null
          last_request_cost?: number | null
          last_webhook_at?: string | null
          night_pause?: boolean
          organization_id?: string
          provider?: string
          settings?: Json
          stall_hours?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_channel_state_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          }
        ]
      }
      guest_message_outbox: {
        Row: {
          attachments: Json
          attempts: number
          body: string
          claimed_at: string | null
          conversation_id: string
          created_at: string
          created_by: string | null
          error_code: string | null
          external_id: string | null
          group_index: number
          id: string
          idempotency_key: string
          kind: "reply" | "auto" | "ai"
          next_try_at: string
          organization_id: string
          reply_group_id: string | null
          rule_id: string | null
          sent_at: string | null
          status: "queued" | "sending" | "sent" | "uncertain" | "failed" | "cancelled"
          updated_at: string
        }
        Insert: {
          attachments?: Json
          attempts?: number
          body: string
          claimed_at?: string | null
          conversation_id: string
          created_at?: string
          created_by?: string | null
          error_code?: string | null
          external_id?: string | null
          group_index?: number
          id?: string
          idempotency_key: string
          kind: "reply" | "auto" | "ai"
          next_try_at?: string
          organization_id: string
          reply_group_id?: string | null
          rule_id?: string | null
          sent_at?: string | null
          status?: "queued" | "sending" | "sent" | "uncertain" | "failed" | "cancelled"
          updated_at?: string
        }
        Update: {
          attachments?: Json
          attempts?: number
          body?: string
          claimed_at?: string | null
          conversation_id?: string
          created_at?: string
          created_by?: string | null
          error_code?: string | null
          external_id?: string | null
          group_index?: number
          id?: string
          idempotency_key?: string
          kind?: "reply" | "auto" | "ai"
          next_try_at?: string
          organization_id?: string
          reply_group_id?: string | null
          rule_id?: string | null
          sent_at?: string | null
          status?: "queued" | "sending" | "sent" | "uncertain" | "failed" | "cancelled"
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_outbox_conversation_fkey"
            columns: ["conversation_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "guest_conversations"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "guest_message_outbox_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          }
        ]
      }
      guest_message_translations: {
        Row: {
          body: string
          created_at: string
          lang: "ko" | "ja" | "en"
          message_id: string
          organization_id: string
        }
        Insert: {
          body: string
          created_at?: string
          lang: "ko" | "ja" | "en"
          message_id: string
          organization_id: string
        }
        Update: {
          body?: string
          created_at?: string
          lang?: "ko" | "ja" | "en"
          message_id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_translations_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "guest_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_message_translations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_messages: {
        Row: {
          ai_run_id: string | null
          origin: "auto_rule" | "staff" | "ai_draft" | "ai_auto" | "guest" | "system" | null
          attachments: Json
          author_user_id: string | null
          body: string
          body_translated: string | null
          body_lang: string | null
          conversation_id: string
          created_at: string
          direction: "guest" | "host" | "internal" | "system"
          external_id: string | null
          id: string
          media_attempts: number
          media_claim_id: string | null
          media_next_try_at: string | null
          media_state: "pending" | "done" | "failed" | null
          organization_id: string
          outbox_id: string | null
          provider: string
          provider_source: string | null
          read_at: string | null
          sent_at: string
          translated_lang: string | null
          updated_at: string
        }
        Insert: {
          ai_run_id?: string | null
          origin?: "auto_rule" | "staff" | "ai_draft" | "ai_auto" | "guest" | "system" | null
          attachments?: Json
          author_user_id?: string | null
          body?: string
          body_translated?: string | null
          body_lang?: string | null
          conversation_id: string
          created_at?: string
          direction: "guest" | "host" | "internal" | "system"
          external_id?: string | null
          id?: string
          media_attempts?: number
          media_claim_id?: string | null
          media_next_try_at?: string | null
          media_state?: "pending" | "done" | "failed" | null
          organization_id: string
          outbox_id?: string | null
          provider: string
          provider_source?: string | null
          read_at?: string | null
          sent_at: string
          translated_lang?: string | null
          updated_at?: string
        }
        Update: {
          ai_run_id?: string | null
          origin?: "auto_rule" | "staff" | "ai_draft" | "ai_auto" | "guest" | "system" | null
          attachments?: Json
          author_user_id?: string | null
          body?: string
          body_translated?: string | null
          body_lang?: string | null
          conversation_id?: string
          created_at?: string
          direction?: "guest" | "host" | "internal" | "system"
          external_id?: string | null
          id?: string
          media_attempts?: number
          media_claim_id?: string | null
          media_next_try_at?: string | null
          media_state?: "pending" | "done" | "failed" | null
          organization_id?: string
          outbox_id?: string | null
          provider?: string
          provider_source?: string | null
          read_at?: string | null
          sent_at?: string
          translated_lang?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_messages_conversation_fkey"
            columns: ["conversation_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "guest_conversations"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "guest_messages_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_messages_outbox_id_fkey"
            columns: ["outbox_id"]
            isOneToOne: false
            referencedRelation: "guest_message_outbox"
            referencedColumns: ["id"]
          }
        ]
      }
      hourly_rate_history: {
        Row: {
          created_at: string
          created_by_user_id: string
          effective_from: string
          effective_to: string | null
          hourly_rate: number
          id: string
          organization_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by_user_id: string
          effective_from: string
          effective_to?: string | null
          hourly_rate: number
          id?: string
          organization_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string
          effective_from?: string
          effective_to?: string | null
          hourly_rate?: number
          id?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hourly_rate_history_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hourly_rate_history_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hourly_rate_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      invite_codes: {
        Row: {
          code: string
          created_at: string
          created_by_user_id: string | null
          default_role: Database["public"]["Enums"]["organization_role"]
          employment_type: string | null
          expires_at: string
          id: string
          is_active: boolean
          issued_by_user_id: string | null
          max_uses: number
          name: string
          organization_id: string
          tier: Database["public"]["Enums"]["org_tier"] | null
          updated_at: string
          used_count: number
        }
        Insert: {
          code: string
          created_at?: string
          created_by_user_id?: string | null
          default_role?: Database["public"]["Enums"]["organization_role"]
          employment_type?: string | null
          expires_at: string
          id?: string
          is_active?: boolean
          issued_by_user_id?: string | null
          max_uses: number
          name: string
          organization_id: string
          tier?: Database["public"]["Enums"]["org_tier"] | null
          updated_at?: string
          used_count?: number
        }
        Update: {
          code?: string
          created_at?: string
          created_by_user_id?: string | null
          default_role?: Database["public"]["Enums"]["organization_role"]
          employment_type?: string | null
          expires_at?: string
          id?: string
          is_active?: boolean
          issued_by_user_id?: string | null
          max_uses?: number
          name?: string
          organization_id?: string
          tier?: Database["public"]["Enums"]["org_tier"] | null
          updated_at?: string
          used_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "invite_codes_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invite_codes_issued_by_user_id_fkey"
            columns: ["issued_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invite_codes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_applications: {
        Row: {
          address: string | null
          age: string | null
          applicant_name: string
          applied_at: string | null
          applied_position: string | null
          commute_time: string | null
          created_at: string
          days_per_week: string | null
          duration: string | null
          employment_type: string | null
          external_id: string
          gender: string | null
          has_industry_exp: string | null
          id: string
          imported_at: string
          industry_tasks: string[]
          job_external_id: string | null
          job_title: string | null
          kakao_id: string | null
          motivation: string | null
          nationality: string | null
          organization_id: string
          phone: string | null
          raw_payload: Json
          resume_file_name: string | null
          resume_path: string | null
          resume_source_url: string | null
          review_note: string | null
          source: string
          source_channel: string | null
          start_date: string | null
          status: Database["public"]["Enums"]["job_application_status"]
          status_changed_at: string | null
          status_changed_by_user_id: string | null
          uniform_size: string | null
          updated_at: string
          visa_period: string | null
          visa_type: string | null
          work_days: string[]
        }
        Insert: {
          address?: string | null
          age?: string | null
          applicant_name: string
          applied_at?: string | null
          applied_position?: string | null
          commute_time?: string | null
          created_at?: string
          days_per_week?: string | null
          duration?: string | null
          employment_type?: string | null
          external_id: string
          gender?: string | null
          has_industry_exp?: string | null
          id?: string
          imported_at?: string
          industry_tasks?: string[]
          job_external_id?: string | null
          job_title?: string | null
          kakao_id?: string | null
          motivation?: string | null
          nationality?: string | null
          organization_id: string
          phone?: string | null
          raw_payload?: Json
          resume_file_name?: string | null
          resume_path?: string | null
          resume_source_url?: string | null
          review_note?: string | null
          source?: string
          source_channel?: string | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["job_application_status"]
          status_changed_at?: string | null
          status_changed_by_user_id?: string | null
          uniform_size?: string | null
          updated_at?: string
          visa_period?: string | null
          visa_type?: string | null
          work_days?: string[]
        }
        Update: {
          address?: string | null
          age?: string | null
          applicant_name?: string
          applied_at?: string | null
          applied_position?: string | null
          commute_time?: string | null
          created_at?: string
          days_per_week?: string | null
          duration?: string | null
          employment_type?: string | null
          external_id?: string
          gender?: string | null
          has_industry_exp?: string | null
          id?: string
          imported_at?: string
          industry_tasks?: string[]
          job_external_id?: string | null
          job_title?: string | null
          kakao_id?: string | null
          motivation?: string | null
          nationality?: string | null
          organization_id?: string
          phone?: string | null
          raw_payload?: Json
          resume_file_name?: string | null
          resume_path?: string | null
          resume_source_url?: string | null
          review_note?: string | null
          source?: string
          source_channel?: string | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["job_application_status"]
          status_changed_at?: string | null
          status_changed_by_user_id?: string | null
          uniform_size?: string | null
          updated_at?: string
          visa_period?: string | null
          visa_type?: string | null
          work_days?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "job_applications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_applications_status_changed_by_user_id_fkey"
            columns: ["status_changed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_application_deletions: {
        Row: {
          deleted_at: string
          deleted_by_user_id: string | null
          external_id: string
          organization_id: string
          source: string
        }
        Insert: {
          deleted_at?: string
          deleted_by_user_id?: string | null
          external_id: string
          organization_id: string
          source: string
        }
        Update: {
          deleted_at?: string
          deleted_by_user_id?: string | null
          external_id?: string
          organization_id?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_application_deletions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_candidates: {
        Row: {
          content_hash: string | null
          differs_from_item_id: string | null
          import_job_id: string | null
          building_id: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          draft_body: Json
          id: string
          item_id: string | null
          organization_id: string
          reference_source_id: string | null
          room_id: string | null
          source: "edited_reply" | "handoff" | "gap" | "manual_import" | "past_conversation" | "beds24_import" | "reference_frequent"
          source_ref: string | null
          status: "pending" | "approved" | "dismissed"
          topic_key: string | null
          updated_at: string
        }
        Insert: {
          content_hash?: string | null
          differs_from_item_id?: string | null
          import_job_id?: string | null
          building_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          draft_body?: Json
          id?: string
          item_id?: string | null
          organization_id: string
          reference_source_id?: string | null
          room_id?: string | null
          source: "edited_reply" | "handoff" | "gap" | "manual_import" | "past_conversation" | "beds24_import" | "reference_frequent"
          source_ref?: string | null
          status?: "pending" | "approved" | "dismissed"
          topic_key?: string | null
          updated_at?: string
        }
        Update: {
          content_hash?: string | null
          differs_from_item_id?: string | null
          import_job_id?: string | null
          building_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          draft_body?: Json
          id?: string
          item_id?: string | null
          organization_id?: string
          reference_source_id?: string | null
          room_id?: string | null
          source?: "edited_reply" | "handoff" | "gap" | "manual_import" | "past_conversation" | "beds24_import" | "reference_frequent"
          source_ref?: string | null
          status?: "pending" | "approved" | "dismissed"
          topic_key?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      knowledge_item_texts: {
        Row: {
          body: string
          content_hash: string | null
          created_at: string
          embed_model: string | null
          embedding: string | null
          id: string
          item_id: string
          lang: string
          machine_translated: boolean
          organization_id: string
          updated_at: string
        }
        Insert: {
          body: string
          content_hash?: string | null
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          item_id: string
          lang: string
          machine_translated?: boolean
          organization_id: string
          updated_at?: string
        }
        Update: {
          body?: string
          content_hash?: string | null
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          item_id?: string
          lang?: string
          machine_translated?: boolean
          organization_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      knowledge_items: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          audience: "booked" | "inquiry" | "staff_only"
          building_id: string | null
          created_at: string
          created_by: string | null
          id: string
          last_used_at: string | null
          organization_id: string
          replaced_item_id: string | null
          replaced_valid_until: string | null
          room_id: string | null
          scope: "org" | "building" | "room"
          source: "manual" | "questionnaire" | "beds24_import" | "past_conversation" | "saved_reply" | "staff_edit"
          source_ref: string | null
          status: "draft" | "approved" | "archived"
          topic_key: string
          updated_at: string
          use_count: number
          valid_from: string | null
          valid_until: string | null
          version: number
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          audience?: "booked" | "inquiry" | "staff_only"
          building_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          last_used_at?: string | null
          organization_id: string
          replaced_item_id?: string | null
          replaced_valid_until?: string | null
          room_id?: string | null
          scope: "org" | "building" | "room"
          source: "manual" | "questionnaire" | "beds24_import" | "past_conversation" | "saved_reply" | "staff_edit"
          source_ref?: string | null
          status?: "draft" | "approved" | "archived"
          topic_key: string
          updated_at?: string
          use_count?: number
          valid_from?: string | null
          valid_until?: string | null
          version?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          audience?: "booked" | "inquiry" | "staff_only"
          building_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          last_used_at?: string | null
          organization_id?: string
          replaced_item_id?: string | null
          replaced_valid_until?: string | null
          room_id?: string | null
          scope?: "org" | "building" | "room"
          source?: "manual" | "questionnaire" | "beds24_import" | "past_conversation" | "saved_reply" | "staff_edit"
          source_ref?: string | null
          status?: "draft" | "approved" | "archived"
          topic_key?: string
          updated_at?: string
          use_count?: number
          valid_from?: string | null
          valid_until?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_items_replaced_fkey"
            columns: ["replaced_item_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "knowledge_items"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      knowledge_mask_reports: {
        Row: {
          chunk_id: string | null
          created_at: string
          id: string
          note: string | null
          organization_id: string
          page: number | null
          reported_by: string | null
          resolved_at: string | null
          resolved_by: string | null
          source_id: string
          status: "open" | "fixed" | "dismissed"
          updated_at: string
        }
        Insert: {
          chunk_id?: string | null
          created_at?: string
          id?: string
          note?: string | null
          organization_id: string
          page?: number | null
          reported_by?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          source_id: string
          status?: "open" | "fixed" | "dismissed"
          updated_at?: string
        }
        Update: {
          chunk_id?: string | null
          created_at?: string
          id?: string
          note?: string | null
          organization_id?: string
          page?: number | null
          reported_by?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          source_id?: string
          status?: "open" | "fixed" | "dismissed"
          updated_at?: string
        }
        Relationships: []
      }
      knowledge_source_chunks: {
        Row: {
          body: string
          content_hash: string
          created_at: string
          embed_model: string | null
          embedding: string | null
          id: string
          ord: number
          organization_id: string
          page: number | null
          source_id: string
        }
        Insert: {
          body: string
          content_hash: string
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          ord: number
          organization_id: string
          page?: number | null
          source_id: string
        }
        Update: {
          body?: string
          content_hash?: string
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          ord?: number
          organization_id?: string
          page?: number | null
          source_id?: string
        }
        Relationships: []
      }
      knowledge_source_dismissals: {
        Row: {
          content_hash: string
          created_at: string
          dismissed_by: string | null
          id: string
          item_id: string
          organization_id: string
        }
        Insert: {
          content_hash: string
          created_at?: string
          dismissed_by?: string | null
          id?: string
          item_id: string
          organization_id: string
        }
        Update: {
          content_hash?: string
          created_at?: string
          dismissed_by?: string | null
          id?: string
          item_id?: string
          organization_id?: string
        }
        Relationships: []
      }
      knowledge_source_sweeps: {
        Row: {
          finished_at: string | null
          organization_id: string
          removed_count: number | null
          run_date: string
          started_at: string
        }
        Insert: {
          finished_at?: string | null
          organization_id: string
          removed_count?: number | null
          run_date: string
          started_at?: string
        }
        Update: {
          finished_at?: string | null
          organization_id?: string
          removed_count?: number | null
          run_date?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_source_sweeps_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_sources: {
        Row: {
          building_id: string | null
          bytes: number | null
          content_changed_at: string | null
          content_hash: string | null
          created_at: string
          created_by: string | null
          fail_since: string | null
          id: string
          kind: "file" | "link"
          language: string | null
          last_error_key: string | null
          last_ok_at: string | null
          last_tried_at: string | null
          mask_fingerprint: string | null
          mime: string | null
          organization_id: string
          pages: number | null
          raw_sha256: string | null
          remask_requested_at: string | null
          refresh_mode: "daily" | "manual"
          room_id: string | null
          scope: "org" | "building" | "room"
          status: "processing" | "active" | "warning" | "stale" | "failed"
          storage_path: string | null
          title: string
          updated_at: string
          url: string | null
        }
        Insert: {
          building_id?: string | null
          bytes?: number | null
          content_changed_at?: string | null
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          fail_since?: string | null
          id?: string
          kind: "file" | "link"
          language?: string | null
          last_error_key?: string | null
          last_ok_at?: string | null
          last_tried_at?: string | null
          mask_fingerprint?: string | null
          mime?: string | null
          organization_id: string
          pages?: number | null
          raw_sha256?: string | null
          remask_requested_at?: string | null
          refresh_mode?: "daily" | "manual"
          room_id?: string | null
          scope?: "org" | "building" | "room"
          status?: "processing" | "active" | "warning" | "stale" | "failed"
          storage_path?: string | null
          title: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          building_id?: string | null
          bytes?: number | null
          content_changed_at?: string | null
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          fail_since?: string | null
          id?: string
          kind?: "file" | "link"
          language?: string | null
          last_error_key?: string | null
          last_ok_at?: string | null
          last_tried_at?: string | null
          mask_fingerprint?: string | null
          mime?: string | null
          organization_id?: string
          pages?: number | null
          raw_sha256?: string | null
          remask_requested_at?: string | null
          refresh_mode?: "daily" | "manual"
          room_id?: string | null
          scope?: "org" | "building" | "room"
          status?: "processing" | "active" | "warning" | "stale" | "failed"
          storage_path?: string | null
          title?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: []
      }
      knowledge_topics_custom: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          key: string
          name: Json
          never_auto: boolean
          organization_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          key: string
          name: Json
          never_auto?: boolean
          organization_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          key?: string
          name?: Json
          never_auto?: boolean
          organization_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      linen_items: {
        Row: {
          building_name: string | null
          category: string | null
          code: string | null
          created_at: string
          created_by_user_id: string | null
          display_order: number
          id: string
          is_active: boolean
          name: string
          organization_id: string
          updated_at: string
        }
        Insert: {
          building_name?: string | null
          category?: string | null
          code?: string | null
          created_at?: string
          created_by_user_id?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          building_name?: string | null
          category?: string | null
          code?: string | null
          created_at?: string
          created_by_user_id?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "linen_items_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "linen_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      linen_return_record_items: {
        Row: {
          created_at: string
          id: string
          linen_item_id: string
          quantity: number
          return_record_id: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          id?: string
          linen_item_id: string
          quantity: number
          return_record_id: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          linen_item_id?: string
          quantity?: number
          return_record_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "linen_return_record_items_linen_item_id_fkey"
            columns: ["linen_item_id"]
            isOneToOne: false
            referencedRelation: "linen_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "linen_return_record_items_return_record_id_fkey"
            columns: ["return_record_id"]
            isOneToOne: false
            referencedRelation: "linen_return_records"
            referencedColumns: ["id"]
          },
        ]
      }
      linen_return_records: {
        Row: {
          building_name: string
          created_at: string
          id: string
          image_urls: string[]
          note: string | null
          organization_id: string
          registered_at: string
          registered_by_user_id: string
          submission_ids: string[]
          updated_at: string
        }
        Insert: {
          building_name: string
          created_at?: string
          id?: string
          image_urls?: string[]
          note?: string | null
          organization_id: string
          registered_at?: string
          registered_by_user_id: string
          submission_ids?: string[]
          updated_at?: string
        }
        Update: {
          building_name?: string
          created_at?: string
          id?: string
          image_urls?: string[]
          note?: string | null
          organization_id?: string
          registered_at?: string
          registered_by_user_id?: string
          submission_ids?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "linen_return_records_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "linen_return_records_registered_by_user_id_fkey"
            columns: ["registered_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lost_items: {
        Row: {
          category: Database["public"]["Enums"]["lost_item_category"]
          cleaning_session_id: string | null
          created_at: string
          found_at: string
          guest_name: string | null
          handled_at: string | null
          handled_by: string | null
          handled_by_admin: boolean
          handling_image_urls: string[]
          handling_memo: string | null
          hold_reason: string | null
          hold_until: string | null
          id: string
          image_urls: string[]
          item_name: string
          memo: string | null
          organization_id: string
          property_name: string | null
          reported_by_user_id: string
          reservation_id: string | null
          return_method:
            | Database["public"]["Enums"]["lost_return_method"]
            | null
          return_tracking_no: string | null
          room_label: string
          status: Database["public"]["Enums"]["lost_item_status"]
          updated_at: string
        }
        Insert: {
          category?: Database["public"]["Enums"]["lost_item_category"]
          cleaning_session_id?: string | null
          created_at?: string
          found_at?: string
          guest_name?: string | null
          handled_at?: string | null
          handled_by?: string | null
          handled_by_admin?: boolean
          handling_image_urls?: string[]
          handling_memo?: string | null
          hold_reason?: string | null
          hold_until?: string | null
          id?: string
          image_urls?: string[]
          item_name: string
          memo?: string | null
          organization_id: string
          property_name?: string | null
          reported_by_user_id: string
          reservation_id?: string | null
          return_method?:
            | Database["public"]["Enums"]["lost_return_method"]
            | null
          return_tracking_no?: string | null
          room_label: string
          status?: Database["public"]["Enums"]["lost_item_status"]
          updated_at?: string
        }
        Update: {
          category?: Database["public"]["Enums"]["lost_item_category"]
          cleaning_session_id?: string | null
          created_at?: string
          found_at?: string
          guest_name?: string | null
          handled_at?: string | null
          handled_by?: string | null
          handled_by_admin?: boolean
          handling_image_urls?: string[]
          handling_memo?: string | null
          hold_reason?: string | null
          hold_until?: string | null
          id?: string
          image_urls?: string[]
          item_name?: string
          memo?: string | null
          organization_id?: string
          property_name?: string | null
          reported_by_user_id?: string
          reservation_id?: string | null
          return_method?:
            | Database["public"]["Enums"]["lost_return_method"]
            | null
          return_tracking_no?: string | null
          room_label?: string
          status?: Database["public"]["Enums"]["lost_item_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lost_items_cleaning_session_id_fkey"
            columns: ["cleaning_session_id"]
            isOneToOne: false
            referencedRelation: "cleaning_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lost_items_handled_by_fkey"
            columns: ["handled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lost_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lost_items_reported_by_user_id_fkey"
            columns: ["reported_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lost_items_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
        ]
      }
      maintenance_reports: {
        Row: {
          category: Database["public"]["Enums"]["maintenance_category"]
          cleaning_session_id: string | null
          completed_at: string | null
          completed_by: string | null
          completed_by_admin: boolean
          created_at: string
          description: string | null
          guest_name: string | null
          id: string
          image_urls: string[]
          is_building_only: boolean
          issue_title: string
          organization_id: string
          priority: Database["public"]["Enums"]["maintenance_priority"]
          property_name: string | null
          reported_by_user_id: string
          reservation_id: string | null
          resolution_image_urls: string[]
          resolution_memo: string | null
          room_label: string
          status: Database["public"]["Enums"]["maintenance_status"]
          updated_at: string
        }
        Insert: {
          category?: Database["public"]["Enums"]["maintenance_category"]
          cleaning_session_id?: string | null
          completed_at?: string | null
          completed_by?: string | null
          completed_by_admin?: boolean
          created_at?: string
          description?: string | null
          guest_name?: string | null
          id?: string
          image_urls?: string[]
          is_building_only?: boolean
          issue_title: string
          organization_id: string
          priority?: Database["public"]["Enums"]["maintenance_priority"]
          property_name?: string | null
          reported_by_user_id: string
          reservation_id?: string | null
          resolution_image_urls?: string[]
          resolution_memo?: string | null
          room_label: string
          status?: Database["public"]["Enums"]["maintenance_status"]
          updated_at?: string
        }
        Update: {
          category?: Database["public"]["Enums"]["maintenance_category"]
          cleaning_session_id?: string | null
          completed_at?: string | null
          completed_by?: string | null
          completed_by_admin?: boolean
          created_at?: string
          description?: string | null
          guest_name?: string | null
          id?: string
          image_urls?: string[]
          is_building_only?: boolean
          issue_title?: string
          organization_id?: string
          priority?: Database["public"]["Enums"]["maintenance_priority"]
          property_name?: string | null
          reported_by_user_id?: string
          reservation_id?: string | null
          resolution_image_urls?: string[]
          resolution_memo?: string | null
          room_label?: string
          status?: Database["public"]["Enums"]["maintenance_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_reports_cleaning_session_id_fkey"
            columns: ["cleaning_session_id"]
            isOneToOne: false
            referencedRelation: "cleaning_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_reports_completed_by_fkey"
            columns: ["completed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_reports_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_reports_reported_by_user_id_fkey"
            columns: ["reported_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_reports_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_permission_overrides: {
        Row: {
          created_at: string
          effect: string
          expires_at: string | null
          granted_by_user_id: string | null
          id: string
          organization_id: string
          permission_key: string
          reason: string
          revoked_at: string | null
          revoked_by_user_id: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          effect?: string
          expires_at?: string | null
          granted_by_user_id?: string | null
          id?: string
          organization_id: string
          permission_key: string
          reason: string
          revoked_at?: string | null
          revoked_by_user_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          effect?: string
          expires_at?: string | null
          granted_by_user_id?: string | null
          id?: string
          organization_id?: string
          permission_key?: string
          reason?: string
          revoked_at?: string | null
          revoked_by_user_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_permission_overrides_granted_by_user_id_fkey"
            columns: ["granted_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_permission_overrides_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_permission_overrides_revoked_by_user_id_fkey"
            columns: ["revoked_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      member_bank_account_changes: {
        Row: {
          id: number
          organization_id: string
          user_id: string
          kind: string
          by_self: boolean
          changed_by: string | null
          prev_bank_name: string | null
          prev_last4: string | null
          new_bank_name: string | null
          new_last4: string | null
          created_at: string
        }
        Insert: {
          id?: number
          organization_id: string
          user_id: string
          kind: string
          by_self?: boolean
          changed_by?: string | null
          prev_bank_name?: string | null
          prev_last4?: string | null
          new_bank_name?: string | null
          new_last4?: string | null
          created_at?: string
        }
        Update: {
          id?: number
          organization_id?: string
          user_id?: string
          kind?: string
          by_self?: boolean
          changed_by?: string | null
          prev_bank_name?: string | null
          prev_last4?: string | null
          new_bank_name?: string | null
          new_last4?: string | null
          created_at?: string
        }
        Relationships: []
      }
      member_bank_accounts: {
        Row: {
          organization_id: string
          user_id: string
          bank_name: string
          branch_name: string
          account_type: string
          account_number: string
          holder_kana: string
          pending: boolean
          pending_changed_by: string | null
          confirmed_bank_name: string | null
          confirmed_branch_name: string | null
          confirmed_account_type: string | null
          confirmed_account_number: string | null
          confirmed_holder_kana: string | null
          confirmed_by: string | null
          confirmed_at: string | null
          updated_by: string | null
          updated_at: string
          created_at: string
        }
        Insert: {
          organization_id: string
          user_id: string
          bank_name: string
          branch_name: string
          account_type: string
          account_number: string
          holder_kana: string
          pending?: boolean
          pending_changed_by?: string | null
          confirmed_bank_name?: string | null
          confirmed_branch_name?: string | null
          confirmed_account_type?: string | null
          confirmed_account_number?: string | null
          confirmed_holder_kana?: string | null
          confirmed_by?: string | null
          confirmed_at?: string | null
          updated_by?: string | null
          updated_at?: string
          created_at?: string
        }
        Update: {
          organization_id?: string
          user_id?: string
          bank_name?: string
          branch_name?: string
          account_type?: string
          account_number?: string
          holder_kana?: string
          pending?: boolean
          pending_changed_by?: string | null
          confirmed_bank_name?: string | null
          confirmed_branch_name?: string | null
          confirmed_account_type?: string | null
          confirmed_account_number?: string | null
          confirmed_holder_kana?: string | null
          confirmed_by?: string | null
          confirmed_at?: string | null
          updated_by?: string | null
          updated_at?: string
          created_at?: string
        }
        Relationships: []
      }
      membership_permission_overrides_j3_archive: {
        Row: {
          archived_at: string
          created_at: string
          effect: string
          expires_at: string | null
          granted_by_user_id: string | null
          id: string
          organization_id: string
          permission_key: string
          reason: string
          revoked_at: string | null
          revoked_by_user_id: string | null
          user_id: string
        }
        Insert: {
          archived_at?: string
          created_at: string
          effect: string
          expires_at?: string | null
          granted_by_user_id?: string | null
          id: string
          organization_id: string
          permission_key: string
          reason: string
          revoked_at?: string | null
          revoked_by_user_id?: string | null
          user_id: string
        }
        Update: {
          archived_at?: string
          created_at?: string
          effect?: string
          expires_at?: string | null
          granted_by_user_id?: string | null
          id?: string
          organization_id?: string
          permission_key?: string
          reason?: string
          revoked_at?: string | null
          revoked_by_user_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      memberships: {
        Row: {
          attendance_payroll_admin: boolean
          created_at: string
          home_site_id: string | null
          id: string
          joined_at: string | null
          leave_approver_role: string | null
          left_at: string | null
          organization_id: string
          role: Database["public"]["Enums"]["organization_role"]
          status: Database["public"]["Enums"]["membership_status"]
          team_id: string | null
          tier: Database["public"]["Enums"]["org_tier"]
          updated_at: string
          user_id: string
        }
        Insert: {
          attendance_payroll_admin?: boolean
          created_at?: string
          home_site_id?: string | null
          id?: string
          joined_at?: string | null
          leave_approver_role?: string | null
          left_at?: string | null
          organization_id: string
          role?: Database["public"]["Enums"]["organization_role"]
          status?: Database["public"]["Enums"]["membership_status"]
          team_id?: string | null
          tier?: Database["public"]["Enums"]["org_tier"] | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attendance_payroll_admin?: boolean
          created_at?: string
          home_site_id?: string | null
          id?: string
          joined_at?: string | null
          leave_approver_role?: string | null
          left_at?: string | null
          organization_id?: string
          role?: Database["public"]["Enums"]["organization_role"]
          status?: Database["public"]["Enums"]["membership_status"]
          team_id?: string | null
          tier?: Database["public"]["Enums"]["org_tier"] | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_home_site_same_org_fkey"
            columns: ["organization_id", "home_site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "memberships_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      device_push_tokens: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          platform: string
          token: string
          updated_at: string
          user_id: string
          enabled: boolean
          label: string | null
          last_seen_at: string | null
          level_filter: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          organization_id: string
          platform: string
          token: string
          updated_at?: string
          user_id: string
          enabled?: boolean
          label?: string | null
          last_seen_at?: string | null
          level_filter?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          platform?: string
          token?: string
          updated_at?: string
          user_id?: string
          enabled?: boolean
          label?: string | null
          last_seen_at?: string | null
          level_filter?: string | null
        }
        Relationships: []
      }
      notification_acks: {
        Row: {
          acked_at: string | null
          acked_by: string | null
          context: Json
          created_at: string
          current_step: number
          escalation_minutes: number | null
          escalation_minutes_final: number | null
          step_attempts: number
          retry_at: string | null
          event_key: string
          id: string
          incident_key: string
          next_step: number | null
          organization_id: string
          step_started_at: string
        }
        Insert: {
          acked_at?: string | null
          acked_by?: string | null
          context?: Json
          created_at?: string
          current_step?: number
          escalation_minutes?: number | null
          escalation_minutes_final?: number | null
          step_attempts?: number
          retry_at?: string | null
          event_key: string
          id?: string
          incident_key: string
          next_step?: number | null
          organization_id: string
          step_started_at?: string
        }
        Update: {
          acked_at?: string | null
          acked_by?: string | null
          context?: Json
          created_at?: string
          current_step?: number
          escalation_minutes?: number | null
          escalation_minutes_final?: number | null
          step_attempts?: number
          retry_at?: string | null
          event_key?: string
          id?: string
          incident_key?: string
          next_step?: number | null
          organization_id?: string
          step_started_at?: string
        }
        Relationships: []
      }
      notification_channel_subscriptions: {
        Row: {
          building_ids: string[]
          channel_id: string
          conditions: Json
          created_at: string
          event_key: string
          id: string
          locale: string | null
          organization_id: string
          updated_at: string
        }
        Insert: {
          building_ids?: string[]
          channel_id: string
          conditions?: Json
          created_at?: string
          event_key: string
          id?: string
          locale?: string | null
          organization_id: string
          updated_at?: string
        }
        Update: {
          building_ids?: string[]
          channel_id?: string
          conditions?: Json
          created_at?: string
          event_key?: string
          id?: string
          locale?: string | null
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_channel_subscriptions_channel_fkey"
            columns: ["channel_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "notification_channels"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "notification_channel_subscriptions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_channels: {
        Row: {
          created_at: string
          display_name: string | null
          external_id: string | null
          id: string
          include_booking_details: boolean
          organization_id: string
          provider: string
          provider_ref: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          external_id?: string | null
          id?: string
          include_booking_details?: boolean
          organization_id: string
          provider: string
          provider_ref: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          external_id?: string | null
          id?: string
          include_booking_details?: boolean
          organization_id?: string
          provider?: string
          provider_ref?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_channels_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_deliveries: {
        Row: {
          attempts: number
          channel: string
          created_at: string
          id: string
          last_error: string | null
          locked_at: string | null
          next_attempt_at: string
          notification_id: string
          organization_id: string
          recipient_user_id: string
          sent_at: string | null
          status: string
        }
        Insert: {
          attempts?: number
          channel: string
          created_at?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          next_attempt_at?: string
          notification_id: string
          organization_id: string
          recipient_user_id: string
          sent_at?: string | null
          status?: string
        }
        Update: {
          attempts?: number
          channel?: string
          created_at?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          next_attempt_at?: string
          notification_id?: string
          organization_id?: string
          recipient_user_id?: string
          sent_at?: string | null
          status?: string
        }
        Relationships: []
      }
      notification_follows: {
        Row: {
          created_at: string
          event_key: string | null
          id: string
          organization_id: string
          target_id: string
          target_type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          event_key?: string | null
          id?: string
          organization_id: string
          target_id: string
          target_type: string
          user_id: string
        }
        Update: {
          created_at?: string
          event_key?: string | null
          id?: string
          organization_id?: string
          target_id?: string
          target_type?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_off_hours_recipients: {
        Row: {
          created_at: string
          created_by: string | null
          event_key: string
          id: string
          organization_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          event_key: string
          id?: string
          organization_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          event_key?: string
          id?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_org_settings: {
        Row: {
          channels: string[] | null
          created_at: string
          enabled: boolean | null
          escalation_minutes: number | null
          escalation_minutes_final: number | null
          digest: boolean | null
          event_key: string
          id: string
          locked: boolean | null
          off_hours_urgent: string | null
          organization_id: string
          reference_time: string | null
          updated_at: string
          updated_by: string | null
          work_day_end: string | null
          work_day_start: string | null
          preview_level: string | null
          preview_locked: boolean | null
          os_level: string | null
          trigger_minutes: number | null
          retention_days: number | null
        }
        Insert: {
          channels?: string[] | null
          created_at?: string
          enabled?: boolean | null
          escalation_minutes?: number | null
          escalation_minutes_final?: number | null
          digest?: boolean | null
          event_key: string
          id?: string
          locked?: boolean | null
          off_hours_urgent?: string | null
          organization_id: string
          reference_time?: string | null
          updated_at?: string
          updated_by?: string | null
          work_day_end?: string | null
          work_day_start?: string | null
          preview_level?: string | null
          preview_locked?: boolean | null
          os_level?: string | null
          trigger_minutes?: number | null
          retention_days?: number | null
        }
        Update: {
          channels?: string[] | null
          created_at?: string
          enabled?: boolean | null
          escalation_minutes?: number | null
          escalation_minutes_final?: number | null
          digest?: boolean | null
          event_key?: string
          id?: string
          locked?: boolean | null
          off_hours_urgent?: string | null
          organization_id?: string
          reference_time?: string | null
          updated_at?: string
          updated_by?: string | null
          work_day_end?: string | null
          work_day_start?: string | null
          preview_level?: string | null
          preview_locked?: boolean | null
          os_level?: string | null
          trigger_minutes?: number | null
          retention_days?: number | null
        }
        Relationships: []
      }
      notification_preferences: {
        Row: {
          created_at: string
          event_key: string
          id: string
          mode: string | null
          organization_id: string
          push: boolean | null
          push_outside_duty: boolean | null
          delivery_style: string | null
          quiet_end: string | null
          quiet_start: string | null
          updated_at: string
          user_id: string
          muted_until: string | null
          filters: Json | null
          badge_count: string | null
          preview_level: string | null
          sound_urgent: string | null
          sound_normal: string | null
          vibrate: boolean | null
          desktop_sound: string | null
          tab_badge: boolean | null
        }
        Insert: {
          created_at?: string
          event_key: string
          id?: string
          mode?: string | null
          organization_id: string
          push?: boolean | null
          push_outside_duty?: boolean | null
          delivery_style?: string | null
          quiet_end?: string | null
          quiet_start?: string | null
          updated_at?: string
          user_id: string
          muted_until?: string | null
          filters?: Json | null
          badge_count?: string | null
          preview_level?: string | null
          sound_urgent?: string | null
          sound_normal?: string | null
          vibrate?: boolean | null
          desktop_sound?: string | null
          tab_badge?: boolean | null
        }
        Update: {
          created_at?: string
          event_key?: string
          id?: string
          mode?: string | null
          organization_id?: string
          push?: boolean | null
          push_outside_duty?: boolean | null
          delivery_style?: string | null
          quiet_end?: string | null
          quiet_start?: string | null
          updated_at?: string
          user_id?: string
          muted_until?: string | null
          filters?: Json | null
          badge_count?: string | null
          preview_level?: string | null
          sound_urgent?: string | null
          sound_normal?: string | null
          vibrate?: boolean | null
          desktop_sound?: string | null
          tab_badge?: boolean | null
        }
        Relationships: []
      }
      notification_scheduled_runs: {
        Row: {
          completed_at: string
          job: string
          organization_id: string
          run_day: string
        }
        Insert: {
          completed_at?: string
          job: string
          organization_id: string
          run_day: string
        }
        Update: {
          completed_at?: string
          job?: string
          organization_id?: string
          run_day?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_scheduled_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_scopes: {
        Row: {
          building_id: string
          created_at: string
          created_by: string | null
          event_key: string
          id: string
          organization_id: string
          user_id: string
        }
        Insert: {
          building_id: string
          created_at?: string
          created_by?: string | null
          event_key: string
          id?: string
          organization_id: string
          user_id: string
        }
        Update: {
          building_id?: string
          created_at?: string
          created_by?: string | null
          event_key?: string
          id?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_sent_marks: {
        Row: {
          created_at: string
          mark_key: string
          organization_id: string
        }
        Insert: {
          created_at?: string
          mark_key: string
          organization_id: string
        }
        Update: {
          created_at?: string
          mark_key?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_sent_marks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_slack_queue: {
        Row: {
          attempts: number
          channel_id: string
          created_at: string
          dedupe_key: string
          event_key: string
          href: string | null
          id: string
          last_error: string | null
          locked_at: string | null
          next_attempt_at: string
          organization_id: string
          payload: Json
          sent_at: string | null
          source_id: string | null
          source_type: string
          status: string
          target: string | null
        }
        Insert: {
          attempts?: number
          channel_id: string
          created_at?: string
          dedupe_key: string
          event_key: string
          href?: string | null
          id?: string
          last_error?: string | null
          locked_at?: string | null
          next_attempt_at?: string
          organization_id: string
          payload?: Json
          sent_at?: string | null
          source_id?: string | null
          source_type: string
          status?: string
          target?: string | null
        }
        Update: {
          attempts?: number
          channel_id?: string
          created_at?: string
          dedupe_key?: string
          event_key?: string
          href?: string | null
          id?: string
          last_error?: string | null
          locked_at?: string | null
          next_attempt_at?: string
          organization_id?: string
          payload?: Json
          sent_at?: string | null
          source_id?: string | null
          source_type?: string
          status?: string
          target?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_slack_queue_channel_fkey"
            columns: ["channel_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "notification_channels"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "notification_slack_queue_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_usage_daily: {
        Row: {
          channel: string
          day: string
          organization_id: string
          sent_count: number
        }
        Insert: {
          channel: string
          day: string
          organization_id: string
          sent_count?: number
        }
        Update: {
          channel?: string
          day?: string
          organization_id?: string
          sent_count?: number
        }
        Relationships: []
      }
      notification_webhook_daily_counts: {
        Row: {
          delivery_count: number
          local_day: string
          organization_id: string
          rejected_count: number
        }
        Insert: {
          delivery_count?: number
          local_day: string
          organization_id: string
          rejected_count?: number
        }
        Update: {
          delivery_count?: number
          local_day?: string
          organization_id?: string
          rejected_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "notification_webhook_daily_counts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_webhook_deliveries: {
        Row: {
          attempts: number
          channel_id: string
          created_at: string
          dedupe_key: string
          event_key: string
          id: string
          is_resend: boolean
          last_attempt_at: string | null
          last_error: string | null
          last_response_code: number | null
          lease_expires_at: string | null
          lease_token: string | null
          next_attempt_at: string
          organization_id: string
          payload: Json
          resend_of: string | null
          sent_at: string | null
          status: string
          webhook_id: string
        }
        Insert: {
          attempts?: number
          channel_id: string
          created_at?: string
          dedupe_key: string
          event_key: string
          id?: string
          is_resend?: boolean
          last_attempt_at?: string | null
          last_error?: string | null
          last_response_code?: number | null
          lease_expires_at?: string | null
          lease_token?: string | null
          next_attempt_at?: string
          organization_id: string
          payload: Json
          resend_of?: string | null
          sent_at?: string | null
          status?: string
          webhook_id: string
        }
        Update: {
          attempts?: number
          channel_id?: string
          created_at?: string
          dedupe_key?: string
          event_key?: string
          id?: string
          is_resend?: boolean
          last_attempt_at?: string | null
          last_error?: string | null
          last_response_code?: number | null
          lease_expires_at?: string | null
          lease_token?: string | null
          next_attempt_at?: string
          organization_id?: string
          payload?: Json
          resend_of?: string | null
          sent_at?: string | null
          status?: string
          webhook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_webhook_deliveries_channel_fkey"
            columns: ["channel_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "notification_channels"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "notification_webhook_deliveries_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_webhook_deliveries_resend_of_fkey"
            columns: ["resend_of"]
            isOneToOne: false
            referencedRelation: "notification_webhook_deliveries"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_webhooks: {
        Row: {
          activated_at: string | null
          channel_id: string
          created_at: string
          failing_since: string | null
          last_success_at: string | null
          organization_id: string
          pause_notified_at: string | null
          paused_at: string | null
          paused_reason: string | null
          secret_last4: string | null
          secret_rotated_at: string | null
          service: string | null
          status: string
          updated_at: string
          url_host: string
          url_last4: string
        }
        Insert: {
          activated_at?: string | null
          channel_id: string
          created_at?: string
          failing_since?: string | null
          last_success_at?: string | null
          organization_id: string
          pause_notified_at?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          secret_last4?: string | null
          secret_rotated_at?: string | null
          service?: string | null
          status?: string
          updated_at?: string
          url_host: string
          url_last4: string
        }
        Update: {
          activated_at?: string | null
          channel_id?: string
          created_at?: string
          failing_since?: string | null
          last_success_at?: string | null
          organization_id?: string
          pause_notified_at?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          secret_last4?: string | null
          secret_rotated_at?: string | null
          service?: string | null
          status?: string
          updated_at?: string
          url_host?: string
          url_last4?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_webhooks_channel_fkey"
            columns: ["channel_id", "organization_id"]
            isOneToOne: true
            referencedRelation: "notification_channels"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "notification_webhooks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          organization_id: string
          p256dh: string
          updated_at: string
          user_agent: string | null
          user_id: string
          enabled: boolean
          label: string | null
          last_seen_at: string | null
          level_filter: string | null
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          organization_id: string
          p256dh: string
          updated_at?: string
          user_agent?: string | null
          user_id: string
          enabled?: boolean
          label?: string | null
          last_seen_at?: string | null
          level_filter?: string | null
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          organization_id?: string
          p256dh?: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string
          enabled?: boolean
          label?: string | null
          last_seen_at?: string | null
          level_filter?: string | null
        }
        Relationships: []
      }
      notifications: {
        Row: {
          created_at: string
          dedupe_key: string
          href: string
          id: string
          organization_id: string
          payload: Json
          read_at: string | null
          recipient_user_id: string
          source_id: string
          source_type: string
          type: Database["public"]["Enums"]["notification_type"]
        }
        Insert: {
          created_at?: string
          dedupe_key: string
          href: string
          id?: string
          organization_id: string
          payload?: Json
          read_at?: string | null
          recipient_user_id: string
          source_id: string
          source_type: string
          type: Database["public"]["Enums"]["notification_type"]
        }
        Update: {
          created_at?: string
          dedupe_key?: string
          href?: string
          id?: string
          organization_id?: string
          payload?: Json
          read_at?: string | null
          recipient_user_id?: string
          source_id?: string
          source_type?: string
          type?: Database["public"]["Enums"]["notification_type"]
        }
        Relationships: [
          {
            foreignKeyName: "notifications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_recipient_user_id_fkey"
            columns: ["recipient_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_requests: {
        Row: {
          admin_memo: string | null
          building_name: string
          created_at: string
          delivery_date: string | null
          delivery_end_date: string | null
          delivery_start_date: string | null
          description: string | null
          id: string
          items: Json
          organization_id: string
          reason: string | null
          reported_by_user_id: string
          room_label: string
          status: Database["public"]["Enums"]["order_request_status"]
          title: string
          updated_at: string
          urgency: Database["public"]["Enums"]["order_request_urgency"]
        }
        Insert: {
          admin_memo?: string | null
          building_name: string
          created_at?: string
          delivery_date?: string | null
          delivery_end_date?: string | null
          delivery_start_date?: string | null
          description?: string | null
          id?: string
          items?: Json
          organization_id: string
          reason?: string | null
          reported_by_user_id: string
          room_label?: string
          status?: Database["public"]["Enums"]["order_request_status"]
          title: string
          updated_at?: string
          urgency?: Database["public"]["Enums"]["order_request_urgency"]
        }
        Update: {
          admin_memo?: string | null
          building_name?: string
          created_at?: string
          delivery_date?: string | null
          delivery_end_date?: string | null
          delivery_start_date?: string | null
          description?: string | null
          id?: string
          items?: Json
          organization_id?: string
          reason?: string | null
          reported_by_user_id?: string
          room_label?: string
          status?: Database["public"]["Enums"]["order_request_status"]
          title?: string
          updated_at?: string
          urgency?: Database["public"]["Enums"]["order_request_urgency"]
        }
        Relationships: [
          {
            foreignKeyName: "order_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_requests_reported_by_user_id_fkey"
            columns: ["reported_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ops_manual_booking_requests: {
        Row: {
          booking_id: string | null
          created_at: string
          created_by: string | null
          organization_id: string
          request_key: string
          reservation_id: string | null
        }
        Insert: {
          booking_id?: string | null
          created_at?: string
          created_by?: string | null
          organization_id: string
          request_key: string
          reservation_id?: string | null
        }
        Update: {
          booking_id?: string | null
          created_at?: string
          created_by?: string | null
          organization_id?: string
          request_key?: string
          reservation_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ops_manual_booking_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ops_room_month_stats: {
        Row: {
          organization_id: string
          month: string
          room_key: string
          property_name: string
          room_label: string
          in_catalog: boolean
          revenue: number
          commission: number
          occupied_nights: number
          available_nights: number
          airbnb: number
          booking: number
          direct: number
          other: number
          first_check_in: string | null
        }
        Insert: {
          organization_id: string
          month: string
          room_key: string
          property_name: string
          room_label: string
          in_catalog: boolean
          revenue?: number
          commission?: number
          occupied_nights?: number
          available_nights?: number
          airbnb?: number
          booking?: number
          direct?: number
          other?: number
          first_check_in?: string | null
        }
        Update: {
          organization_id?: string
          month?: string
          room_key?: string
          property_name?: string
          room_label?: string
          in_catalog?: boolean
          revenue?: number
          commission?: number
          occupied_nights?: number
          available_nights?: number
          airbnb?: number
          booking?: number
          direct?: number
          other?: number
          first_check_in?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ops_room_month_stats_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ops_stats_months: {
        Row: {
          organization_id: string
          month: string
          version: number
          dirty: boolean
          dirty_at: string
          built_at: string | null
        }
        Insert: {
          organization_id: string
          month: string
          version?: number
          dirty?: boolean
          dirty_at?: string
          built_at?: string | null
        }
        Update: {
          organization_id?: string
          month?: string
          version?: number
          dirty?: boolean
          dirty_at?: string
          built_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ops_stats_months_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      org_payroll_settings: {
        Row: {
          organization_id: string
          company_name: string | null
          pay_day: number
          senmu_approver_id: string | null
          president_approver_id: string | null
          employment_insurance_rates: Json
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          organization_id: string
          company_name?: string | null
          pay_day?: number
          senmu_approver_id?: string | null
          president_approver_id?: string | null
          employment_insurance_rates?: Json
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          organization_id?: string
          company_name?: string | null
          pay_day?: number
          senmu_approver_id?: string | null
          president_approver_id?: string | null
          employment_insurance_rates?: Json
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      // 회사별 기능 스위치(D11, 202612070006). 행이 없으면 src/config/features.ts 기본값(꺼짐).
      organization_features: {
        Row: {
          organization_id: string
          feature_key: "recruit" | "tasks" | "work_report" | "suggestions"
          enabled: boolean
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          organization_id: string
          feature_key: "recruit" | "tasks" | "work_report" | "suggestions"
          enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          organization_id?: string
          feature_key?: "recruit" | "tasks" | "work_report" | "suggestions"
          enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_features_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_file_purge_jobs: {
        Row: {
          attempts: number
          completed_at: string | null
          last_attempt_at: string | null
          last_error_code: string | null
          organization_id: string
          requested_at: string
        }
        Insert: {
          attempts?: number
          completed_at?: string | null
          last_attempt_at?: string | null
          last_error_code?: string | null
          organization_id: string
          requested_at?: string
        }
        Update: {
          attempts?: number
          completed_at?: string | null
          last_attempt_at?: string | null
          last_error_code?: string | null
          organization_id?: string
          requested_at?: string
        }
        Relationships: []
      }
      organization_integrations: {
        Row: {
          id: string
          organization_id: string
          provider: "slack" | "beds24" | "pricelabs"
          purpose: string
          method: string
          status: "connected" | "needs_reconnect" | "error" | "disconnected"
          display_label: string | null
          external_account_id: string | null
          scopes: string[]
          metadata: Json
          last_success_at: string | null
          last_error_at: string | null
          last_error_code: string | null
          last_webhook_at: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          provider: "slack" | "beds24" | "pricelabs"
          purpose: string
          method: string
          status?: "connected" | "needs_reconnect" | "error" | "disconnected"
          display_label?: string | null
          external_account_id?: string | null
          scopes?: string[]
          metadata?: Json
          last_success_at?: string | null
          last_error_at?: string | null
          last_error_code?: string | null
          last_webhook_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          provider?: "slack" | "beds24" | "pricelabs"
          purpose?: string
          method?: string
          status?: "connected" | "needs_reconnect" | "error" | "disconnected"
          display_label?: string | null
          external_account_id?: string | null
          scopes?: string[]
          metadata?: Json
          last_success_at?: string | null
          last_error_at?: string | null
          last_error_code?: string | null
          last_webhook_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_integrations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_secret_refs: {
        Row: {
          organization_id: string
          purpose: string
          vault_secret_id: string
          last4: string | null
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          organization_id: string
          purpose: string
          vault_secret_id: string
          last4?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          organization_id?: string
          purpose?: string
          vault_secret_id?: string
          last4?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_secret_refs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_settings: {
        Row: {
          organization_id: string
          guest_ai_monthly_cap_micro_usd: number | null
          translation_monthly_char_cap: number | null
          recruit_ingest_enabled: boolean
          recruit_firestore_project_id: string | null
          recruit_site_url: string | null
          guest_messages_send_enabled: boolean
          beds24_webhook_capture_messages: boolean
          checkin_kiosk_require_mrz: boolean
          ai_business_description: string | null
          guest_messages_fallback_to_primary: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          organization_id: string
          guest_ai_monthly_cap_micro_usd?: number | null
          translation_monthly_char_cap?: number | null
          recruit_ingest_enabled?: boolean
          recruit_firestore_project_id?: string | null
          recruit_site_url?: string | null
          guest_messages_send_enabled?: boolean
          beds24_webhook_capture_messages?: boolean
          checkin_kiosk_require_mrz?: boolean
          ai_business_description?: string | null
          guest_messages_fallback_to_primary?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          organization_id?: string
          guest_ai_monthly_cap_micro_usd?: number | null
          translation_monthly_char_cap?: number | null
          recruit_ingest_enabled?: boolean
          recruit_firestore_project_id?: string | null
          recruit_site_url?: string | null
          guest_messages_send_enabled?: boolean
          beds24_webhook_capture_messages?: boolean
          checkin_kiosk_require_mrz?: boolean
          ai_business_description?: string | null
          guest_messages_fallback_to_primary?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_slack_targets: {
        Row: {
          organization_id: string
          target: string
          channel_id: string | null
          channel_name: string | null
          is_private: boolean
          enabled: boolean
          status: "unchecked" | "ok" | "not_in_channel" | "channel_not_found" | "archived" | "error"
          last_success_at: string | null
          last_error_at: string | null
          last_error_code: string | null
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          organization_id: string
          target: string
          channel_id?: string | null
          channel_name?: string | null
          is_private?: boolean
          enabled?: boolean
          status?: "unchecked" | "ok" | "not_in_channel" | "channel_not_found" | "archived" | "error"
          last_success_at?: string | null
          last_error_at?: string | null
          last_error_code?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          organization_id?: string
          target?: string
          channel_id?: string | null
          channel_name?: string | null
          is_private?: boolean
          enabled?: boolean
          status?: "unchecked" | "ok" | "not_in_channel" | "channel_not_found" | "archived" | "error"
          last_success_at?: string | null
          last_error_at?: string | null
          last_error_code?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_slack_targets_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          country_code: string
          created_at: string
          currency_code: string
          default_locale: Database["public"]["Enums"]["app_language"]
          id: string
          name: string
          slug: string | null
          status: Database["public"]["Enums"]["organization_status"]
          timezone: string
          updated_at: string
        }
        Insert: {
          country_code: string
          created_at?: string
          currency_code: string
          default_locale: Database["public"]["Enums"]["app_language"]
          id?: string
          name: string
          slug?: string | null
          status?: Database["public"]["Enums"]["organization_status"]
          timezone: string
          updated_at?: string
        }
        Update: {
          country_code?: string
          created_at?: string
          currency_code?: string
          default_locale?: Database["public"]["Enums"]["app_language"]
          id?: string
          name?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["organization_status"]
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      payroll_month_approval_events: {
        Row: {
          id: string
          organization_id: string
          target_month: string
          action: string
          slot: string | null
          actor_user_id: string | null
          reason: string | null
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          target_month: string
          action: string
          slot?: string | null
          actor_user_id?: string | null
          reason?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          target_month?: string
          action?: string
          slot?: string | null
          actor_user_id?: string | null
          reason?: string | null
          created_at?: string
        }
        Relationships: []
      }
      payroll_month_approvals: {
        Row: {
          organization_id: string
          target_month: string
          status: string
          snapshot: Json | null
          requested_by: string | null
          requested_at: string | null
          senmu_approver_id: string | null
          president_approver_id: string | null
          senmu_approved_by: string | null
          senmu_approved_at: string | null
          president_approved_by: string | null
          president_approved_at: string | null
          paid_at: string | null
          sent_by: string | null
          sent_at: string | null
          updated_at: string
        }
        Insert: {
          organization_id: string
          target_month: string
          status?: string
          snapshot?: Json | null
          requested_by?: string | null
          requested_at?: string | null
          senmu_approver_id?: string | null
          president_approver_id?: string | null
          senmu_approved_by?: string | null
          senmu_approved_at?: string | null
          president_approved_by?: string | null
          president_approved_at?: string | null
          paid_at?: string | null
          sent_by?: string | null
          sent_at?: string | null
          updated_at?: string
        }
        Update: {
          organization_id?: string
          target_month?: string
          status?: string
          snapshot?: Json | null
          requested_by?: string | null
          requested_at?: string | null
          senmu_approver_id?: string | null
          president_approver_id?: string | null
          senmu_approved_by?: string | null
          senmu_approved_at?: string | null
          president_approved_by?: string | null
          president_approved_at?: string | null
          paid_at?: string | null
          sent_by?: string | null
          sent_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      payroll_month_inputs: {
        Row: {
          organization_id: string
          user_id: string
          target_month: string
          overtime: number
          weekend: number
          special: number
          prev_adjustment: number
          prev_adjustment_kind: string
          prev_adjustment_month: string | null
          year_end_adjustment: number
          withholding_override: number | null
          withholding_override_reason: string | null
          employment_insurance_override: number | null
          memo: string | null
          payment_method_override: string | null
          updated_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          organization_id: string
          user_id: string
          target_month: string
          overtime?: number
          weekend?: number
          special?: number
          prev_adjustment?: number
          prev_adjustment_kind?: string
          prev_adjustment_month?: string | null
          year_end_adjustment?: number
          withholding_override?: number | null
          withholding_override_reason?: string | null
          employment_insurance_override?: number | null
          memo?: string | null
          payment_method_override?: string | null
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          organization_id?: string
          user_id?: string
          target_month?: string
          overtime?: number
          weekend?: number
          special?: number
          prev_adjustment?: number
          prev_adjustment_kind?: string
          prev_adjustment_month?: string | null
          year_end_adjustment?: number
          withholding_override?: number | null
          withholding_override_reason?: string | null
          employment_insurance_override?: number | null
          memo?: string | null
          payment_method_override?: string | null
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      payroll_payment_checks: {
        Row: {
          organization_id: string
          user_id: string
          target_month: string
          envelope_by: string | null
          envelope_at: string | null
          received_by: string | null
          received_at: string | null
          transferred_by: string | null
          transferred_at: string | null
          updated_at: string
        }
        Insert: {
          organization_id: string
          user_id: string
          target_month: string
          envelope_by?: string | null
          envelope_at?: string | null
          received_by?: string | null
          received_at?: string | null
          transferred_by?: string | null
          transferred_at?: string | null
          updated_at?: string
        }
        Update: {
          organization_id?: string
          user_id?: string
          target_month?: string
          envelope_by?: string | null
          envelope_at?: string | null
          received_by?: string | null
          received_at?: string | null
          transferred_by?: string | null
          transferred_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      payroll_member_settings: {
        Row: {
          organization_id: string
          user_id: string
          payment_method: string | null
          withholding_class: string | null
          dependents: number
          employment_insurance: boolean
          employment_insurance_since: string | null
          updated_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          organization_id: string
          user_id: string
          payment_method?: string | null
          withholding_class?: string | null
          dependents?: number
          employment_insurance?: boolean
          employment_insurance_since?: string | null
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          organization_id?: string
          user_id?: string
          payment_method?: string | null
          withholding_class?: string | null
          dependents?: number
          employment_insurance?: boolean
          employment_insurance_since?: string | null
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      platform_access_grants: {
        Row: {
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          duration_hours: number
          expires_at: string | null
          id: string
          operator_user_id: string
          organization_id: string
          reason: string
          requested_at: string
          revoked_at: string | null
          revoked_by: string | null
          status: string
        }
        // 직접 쓰기 권한 없음(authenticated) — request/decide/revoke_platform_access 함수로만.
        Insert: {
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          duration_hours?: number
          expires_at?: string | null
          id?: string
          operator_user_id: string
          organization_id: string
          reason: string
          requested_at?: string
          revoked_at?: string | null
          revoked_by?: string | null
          status?: string
        }
        Update: {
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          duration_hours?: number
          expires_at?: string | null
          id?: string
          operator_user_id?: string
          organization_id?: string
          reason?: string
          requested_at?: string
          revoked_at?: string | null
          revoked_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_access_grants_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_access_grants_revoked_by_fkey"
            columns: ["revoked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_access_grants_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_access_grants_operator_user_id_fkey"
            columns: ["operator_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admin_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_name: string | null
          created_at: string
          id: number
          organization_id: string | null
          organization_name: string | null
          organization_slug: string | null
          target_email: string | null
          target_name: string | null
          target_user_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          actor_name?: string | null
          created_at?: string
          id?: never
          organization_id?: string | null
          organization_name?: string | null
          organization_slug?: string | null
          target_email?: string | null
          target_name?: string | null
          target_user_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_name?: string | null
          created_at?: string
          id?: never
          organization_id?: string | null
          organization_name?: string | null
          organization_slug?: string | null
          target_email?: string | null
          target_name?: string | null
          target_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_admin_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_admin_events_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admins: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          role: Database["public"]["Enums"]["platform_role"]
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["platform_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["platform_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_admins_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_notices: {
        Row: {
          title_ko: string
          title_ja: string
          title_en: string
          body_ko: string
          body_ja: string
          body_en: string
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          severity: string
          starts_at: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          title_ko: string
          title_ja: string
          title_en: string
          body_ko: string
          body_ja: string
          body_en: string
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          severity?: string
          starts_at: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          title_ko?: string
          title_ja?: string
          title_en?: string
          body_ko?: string
          body_ja?: string
          body_en?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          severity?: string
          starts_at?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_notices_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_notices_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_service_pause: {
        Row: {
          active: boolean
          ends_at: string | null
          id: number
          message_en: string | null
          message_ja: string | null
          message_ko: string | null
          started_at: string | null
          updated_at: string
        }
        Insert: {
          active?: boolean
          ends_at?: string | null
          id?: number
          message_en?: string | null
          message_ja?: string | null
          message_ko?: string | null
          started_at?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          ends_at?: string | null
          id?: number
          message_en?: string | null
          message_ja?: string | null
          message_ko?: string | null
          started_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      platform_service_pause_events: {
        Row: {
          action: string
          active: boolean
          actor_id: string | null
          actor_name: string | null
          created_at: string
          ends_at: string | null
          id: number
          message_en: string | null
          message_ja: string | null
          message_ko: string | null
        }
        Insert: {
          action: string
          active: boolean
          actor_id?: string | null
          actor_name?: string | null
          created_at?: string
          ends_at?: string | null
          id?: never
          message_en?: string | null
          message_ja?: string | null
          message_ko?: string | null
        }
        Update: {
          action?: string
          active?: boolean
          actor_id?: string | null
          actor_name?: string | null
          created_at?: string
          ends_at?: string | null
          id?: never
          message_en?: string | null
          message_ja?: string | null
          message_ko?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_service_pause_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      price_change_logs: {
        Row: {
          adjust_mode: string | null
          changed_by: string | null
          changed_by_name: string | null
          created_at: string
          external_room_id: string
          field: string
          id: string
          job_id: string | null
          new_value: number | null
          old_value: number | null
          organization_id: string
          percent_value: number | null
          room_id: string | null
          room_label: string | null
          stay_date: string
        }
        Insert: {
          adjust_mode?: string | null
          changed_by?: string | null
          changed_by_name?: string | null
          created_at?: string
          external_room_id: string
          field: string
          id?: string
          job_id?: string | null
          new_value?: number | null
          old_value?: number | null
          organization_id: string
          percent_value?: number | null
          room_id?: string | null
          room_label?: string | null
          stay_date: string
        }
        Update: {
          adjust_mode?: string | null
          changed_by?: string | null
          changed_by_name?: string | null
          created_at?: string
          external_room_id?: string
          field?: string
          id?: string
          job_id?: string | null
          new_value?: number | null
          old_value?: number | null
          organization_id?: string
          percent_value?: number | null
          room_id?: string | null
          room_label?: string | null
          stay_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "price_change_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_change_logs_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_change_logs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "beds24_price_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          age: number | null
          birth_date: string | null
          bottom_nav_tabs: string[]
          can_generate_report: boolean
          created_at: string
          deleted_at: string | null
          gender: Database["public"]["Enums"]["profile_gender"] | null
          hire_date: string | null
          id: string
          last_used_organization_id: string | null
          name: string
          name_en: string | null
          name_ja: string | null
          name_katakana: string | null
          name_ko: string | null
          nationality: string | null
          ops_calendar_mode: string | null
          ops_calendar_status_filter: string[] | null
          phone_number: string
          preferred_language: Database["public"]["Enums"]["app_language"]
          profile_photo_url: string | null
          theme_preference: Database["public"]["Enums"]["theme_preference"]
          updated_at: string
        }
        Insert: {
          age?: number | null
          birth_date?: string | null
          bottom_nav_tabs?: string[]
          can_generate_report?: boolean
          created_at?: string
          deleted_at?: string | null
          gender?: Database["public"]["Enums"]["profile_gender"] | null
          hire_date?: string | null
          id: string
          last_used_organization_id?: string | null
          name: string
          name_en?: string | null
          name_ja?: string | null
          name_katakana?: string | null
          name_ko?: string | null
          nationality?: string | null
          ops_calendar_mode?: string | null
          ops_calendar_status_filter?: string[] | null
          phone_number: string
          preferred_language?: Database["public"]["Enums"]["app_language"]
          profile_photo_url?: string | null
          theme_preference?: Database["public"]["Enums"]["theme_preference"]
          updated_at?: string
        }
        Update: {
          age?: number | null
          birth_date?: string | null
          bottom_nav_tabs?: string[]
          can_generate_report?: boolean
          created_at?: string
          deleted_at?: string | null
          gender?: Database["public"]["Enums"]["profile_gender"] | null
          hire_date?: string | null
          id?: string
          last_used_organization_id?: string | null
          name?: string
          name_en?: string | null
          name_ja?: string | null
          name_katakana?: string | null
          name_ko?: string | null
          nationality?: string | null
          ops_calendar_mode?: string | null
          ops_calendar_status_filter?: string[] | null
          phone_number?: string
          preferred_language?: Database["public"]["Enums"]["app_language"]
          profile_photo_url?: string | null
          theme_preference?: Database["public"]["Enums"]["theme_preference"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_last_used_organization_id_fkey"
            columns: ["last_used_organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      project_participants: {
        Row: {
          added_by_user_id: string | null
          created_at: string
          id: string
          is_first_recipient: boolean
          project_id: string
          role: string
          user_id: string
        }
        Insert: {
          added_by_user_id?: string | null
          created_at?: string
          id?: string
          is_first_recipient?: boolean
          project_id: string
          role: string
          user_id: string
        }
        Update: {
          added_by_user_id?: string | null
          created_at?: string
          id?: string
          is_first_recipient?: boolean
          project_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_participants_added_by_user_id_fkey"
            columns: ["added_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_participants_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      project_sections: {
        Row: {
          created_at: string
          id: string
          project_id: string
          sort_order: number | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          project_id: string
          sort_order?: number | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          project_id?: string
          sort_order?: number | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_sections_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          created_at: string
          created_by_user_id: string
          description: string | null
          id: string
          is_shared: boolean
          organization_id: string
          sort_order: number | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by_user_id: string
          description?: string | null
          id?: string
          is_shared?: boolean
          organization_id: string
          sort_order?: number | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string
          description?: string | null
          id?: string
          is_shared?: boolean
          organization_id?: string
          sort_order?: number | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      properties: {
        Row: {
          building_id: string | null
          created_at: string
          display_name_en: string | null
          display_name_ja: string | null
          display_name_ko: string | null
          external_property_id: string | null
          external_provider: string | null
          exclude_from_sales_total: boolean
          exclude_from_urgent_vacant: boolean
          id: string
          name: string
          organization_id: string
          property_type: Database["public"]["Enums"]["property_type"]
          status: Database["public"]["Enums"]["property_status"]
          updated_at: string
        }
        Insert: {
          building_id?: string | null
          created_at?: string
          display_name_en?: string | null
          display_name_ja?: string | null
          display_name_ko?: string | null
          external_property_id?: string | null
          external_provider?: string | null
          exclude_from_sales_total?: boolean
          exclude_from_urgent_vacant?: boolean
          id?: string
          name: string
          organization_id: string
          property_type?: Database["public"]["Enums"]["property_type"]
          status?: Database["public"]["Enums"]["property_status"]
          updated_at?: string
        }
        Update: {
          building_id?: string | null
          created_at?: string
          display_name_en?: string | null
          display_name_ja?: string | null
          display_name_ko?: string | null
          external_property_id?: string | null
          external_provider?: string | null
          exclude_from_sales_total?: boolean
          exclude_from_urgent_vacant?: boolean
          id?: string
          name?: string
          organization_id?: string
          property_type?: Database["public"]["Enums"]["property_type"]
          status?: Database["public"]["Enums"]["property_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "properties_building_org_fkey"
            columns: ["building_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "buildings"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "properties_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      property_operation_infos: {
        Row: {
          address_en: string | null
          address_ja: string | null
          address_ko: string | null
          canonical_name: string
          created_at: string
          guest_info: Json
          guest_info_updated_at: string | null
          staff_info_saved: boolean
          id: string
          note: string
          organization_id: string
          room_access: Json
          shared_access: Json
          updated_at: string
        }
        Insert: {
          address_en?: string | null
          address_ja?: string | null
          address_ko?: string | null
          canonical_name: string
          created_at?: string
          guest_info?: Json
          guest_info_updated_at?: string | null
          staff_info_saved?: boolean
          id?: string
          note?: string
          organization_id: string
          room_access?: Json
          shared_access?: Json
          updated_at?: string
        }
        Update: {
          address_en?: string | null
          address_ja?: string | null
          address_ko?: string | null
          canonical_name?: string
          created_at?: string
          guest_info?: Json
          guest_info_updated_at?: string | null
          staff_info_saved?: boolean
          id?: string
          note?: string
          organization_id?: string
          room_access?: Json
          shared_access?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_operation_infos_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      recruit_sync_state: {
        Row: {
          id: boolean
          last_result: Json | null
          last_run_at: string | null
          last_success_at: string | null
          updated_at: string
        }
        Insert: {
          id?: boolean
          last_result?: Json | null
          last_run_at?: string | null
          last_success_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: boolean
          last_result?: Json | null
          last_run_at?: string | null
          last_success_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      reservation_internal_notes: {
        Row: {
          created_at: string
          id: string
          note: string
          organization_id: string
          reservation_id: string
          updated_at: string
          updated_by_user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          note: string
          organization_id: string
          reservation_id: string
          updated_at?: string
          updated_by_user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          note?: string
          organization_id?: string
          reservation_id?: string
          updated_at?: string
          updated_by_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reservation_internal_notes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reservation_internal_notes_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reservation_internal_notes_updated_by_user_id_fkey"
            columns: ["updated_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reservations: {
        Row: {
          check_in_date: string
          check_out_date: string
          created_at: string
          guest_country: string | null
          guest_country_source: "passport" | "channel" | "phone" | "language" | null
          guest_name: string
          id: string
          last_known_amount: number | null
          organization_id: string
          original_reservation_id: string
          property_name: string
          raw_payload: Json
          room_label: string
          source: string
          source_reservation_id: string
          status: Database["public"]["Enums"]["reservation_status"]
          updated_at: string
        }
        Insert: {
          check_in_date: string
          check_out_date: string
          created_at?: string
          guest_country?: string | null
          guest_country_source?: "passport" | "channel" | "phone" | "language" | null
          guest_name: string
          id?: string
          last_known_amount?: number | null
          organization_id: string
          original_reservation_id?: never
          property_name: string
          raw_payload?: Json
          room_label: string
          source?: string
          source_reservation_id: string
          status?: Database["public"]["Enums"]["reservation_status"]
          updated_at?: string
        }
        Update: {
          check_in_date?: string
          check_out_date?: string
          created_at?: string
          guest_country?: string | null
          guest_country_source?: "passport" | "channel" | "phone" | "language" | null
          guest_name?: string
          id?: string
          last_known_amount?: number | null
          organization_id?: string
          original_reservation_id?: never
          property_name?: string
          raw_payload?: Json
          room_label?: string
          source?: string
          source_reservation_id?: string
          status?: Database["public"]["Enums"]["reservation_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reservations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      review_translations: {
        Row: {
          created_at: string
          external_review_id: string
          id: string
          organization_id: string
          provider: string
          source_char_count: number | null
          source_locale: string | null
          source_part: string
          source_text_hash: string
          target_locale: string
          translated_at: string
          translated_text: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          external_review_id: string
          id?: string
          organization_id: string
          provider?: string
          source_char_count?: number | null
          source_locale?: string | null
          source_part: string
          source_text_hash: string
          target_locale: string
          translated_at?: string
          translated_text: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          external_review_id?: string
          id?: string
          organization_id?: string
          provider?: string
          source_char_count?: number | null
          source_locale?: string | null
          source_part?: string
          source_text_hash?: string
          target_locale?: string
          translated_at?: string
          translated_text?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_translations_external_review_id_fkey"
            columns: ["external_review_id"]
            isOneToOne: false
            referencedRelation: "external_reviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_translations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      room_block_snapshots: {
        Row: {
          created_at: string
          created_by_user_id: string | null
          end_date: string
          external_room_id: string
          id: string
          organization_id: string
          pre_block_num_avail: Json
          start_date: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by_user_id?: string | null
          end_date: string
          external_room_id: string
          id?: string
          organization_id: string
          pre_block_num_avail?: Json
          start_date: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string | null
          end_date?: string
          external_room_id?: string
          id?: string
          organization_id?: string
          pre_block_num_avail?: Json
          start_date?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_block_snapshots_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      room_blocks: {
        Row: {
          created_at: string
          end_date: string
          external_room_id: string | null
          id: string
          organization_id: string
          override_kind: string
          property_name: string
          room_label: string
          source: string
          start_date: string
          synced_at: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          end_date: string
          external_room_id?: string | null
          id?: string
          organization_id: string
          override_kind?: string
          property_name: string
          room_label: string
          source?: string
          start_date: string
          synced_at?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          end_date?: string
          external_room_id?: string | null
          id?: string
          organization_id?: string
          override_kind?: string
          property_name?: string
          room_label?: string
          source?: string
          start_date?: string
          synced_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_blocks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      room_daily_rates: {
        Row: {
          created_at: string
          id: string
          max_stay: number | null
          min_stay: number | null
          num_avail: number | null
          organization_id: string
          override_kind: string | null
          price1: number | null
          price2: number | null
          price3: number | null
          room_id: string
          stay_date: string
          synced_at: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          max_stay?: number | null
          min_stay?: number | null
          num_avail?: number | null
          organization_id: string
          override_kind?: string | null
          price1?: number | null
          price2?: number | null
          price3?: number | null
          room_id: string
          stay_date: string
          synced_at?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          max_stay?: number | null
          min_stay?: number | null
          num_avail?: number | null
          organization_id?: string
          override_kind?: string | null
          price1?: number | null
          price2?: number | null
          price3?: number | null
          room_id?: string
          stay_date?: string
          synced_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_daily_rates_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_daily_rates_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      building_listing_links: {
        Row: {
          canonical_name: string | null
          channel: string
          created_at: string
          guest_url: string | null
          host_url: string | null
          id: string
          listing_id: string | null
          manual_building_id: string | null
          memo: string | null
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          canonical_name?: string | null
          channel: string
          created_at?: string
          guest_url?: string | null
          host_url?: string | null
          id?: string
          listing_id?: string | null
          manual_building_id?: string | null
          memo?: string | null
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          canonical_name?: string | null
          channel?: string
          created_at?: string
          guest_url?: string | null
          host_url?: string | null
          id?: string
          listing_id?: string | null
          manual_building_id?: string | null
          memo?: string | null
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "building_listing_links_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "building_listing_links_manual_building_id_fkey"
            columns: ["manual_building_id"]
            isOneToOne: false
            referencedRelation: "room_link_buildings"
            referencedColumns: ["id"]
          },
        ]
      }
      room_link_buildings: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          name: string
          organization_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          organization_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          organization_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_link_buildings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      room_link_rooms: {
        Row: {
          canonical_name: string | null
          created_at: string
          created_by: string | null
          id: string
          manual_building_id: string | null
          name: string
          organization_id: string
          updated_at: string
        }
        Insert: {
          canonical_name?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          manual_building_id?: string | null
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          canonical_name?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          manual_building_id?: string | null
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_link_rooms_manual_building_id_fkey"
            columns: ["manual_building_id"]
            isOneToOne: false
            referencedRelation: "room_link_buildings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_link_rooms_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      room_listing_links: {
        Row: {
          channel: string
          created_at: string
          guest_url: string | null
          host_url: string | null
          id: string
          listing_id: string | null
          manual_room_id: string | null
          memo: string | null
          organization_id: string
          room_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          channel: string
          created_at?: string
          guest_url?: string | null
          host_url?: string | null
          id?: string
          listing_id?: string | null
          manual_room_id?: string | null
          memo?: string | null
          organization_id: string
          room_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          channel?: string
          created_at?: string
          guest_url?: string | null
          host_url?: string | null
          id?: string
          listing_id?: string | null
          manual_room_id?: string | null
          memo?: string | null
          organization_id?: string
          room_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_listing_links_manual_room_id_fkey"
            columns: ["manual_room_id"]
            isOneToOne: false
            referencedRelation: "room_link_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_listing_links_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_listing_links_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          created_at: string
          external_minimum_stay: number | null
          external_price_source_room_id: string | null
          external_provider: string | null
          external_room_id: string | null
          floor: string | null
          id: string
          is_large: boolean
          name: string
          organization_id: string
          preferred_min_stay_room_id: string | null
          property_client_id: string | null
          property_id: string
          room_label: string
          status: Database["public"]["Enums"]["room_status"]
          unit_type: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          external_minimum_stay?: number | null
          external_price_source_room_id?: string | null
          external_provider?: string | null
          external_room_id?: string | null
          floor?: string | null
          id?: string
          is_large?: boolean
          name: string
          organization_id: string
          preferred_min_stay_room_id?: string | null
          property_client_id?: string | null
          property_id: string
          room_label: string
          status?: Database["public"]["Enums"]["room_status"]
          unit_type?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          external_minimum_stay?: number | null
          external_price_source_room_id?: string | null
          external_provider?: string | null
          external_room_id?: string | null
          floor?: string | null
          id?: string
          is_large?: boolean
          name?: string
          organization_id?: string
          preferred_min_stay_room_id?: string | null
          property_client_id?: string | null
          property_id?: string
          room_label?: string
          status?: Database["public"]["Enums"]["room_status"]
          unit_type?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rooms_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_document_print_logs: {
        Row: {
          id: string
          organization_id: string
          printed_by: string | null
          user_id: string
          document_id: string
          printed_at: string
          action: string
        }
        Insert: {
          id?: string
          organization_id: string
          printed_by?: string | null
          user_id: string
          document_id: string
          printed_at?: string
          action?: string
        }
        Update: {
          id?: string
          organization_id?: string
          printed_by?: string | null
          user_id?: string
          document_id?: string
          printed_at?: string
          action?: string
        }
        Relationships: []
      }
      staff_id_documents: {
        Row: {
          id: string
          organization_id: string
          user_id: string
          kind: string
          status: string
          is_current: boolean
          front_path: string
          back_path: string | null
          name_roman: string | null
          birth_date: string | null
          gender: string | null
          nationality_text: string | null
          address: string | null
          expires_on: string | null
          card_number: string | null
          residence_status: string | null
          work_restriction: string | null
          extra_activity: string | null
          ocr_used: boolean
          ocr_values: Json | null
          edited_fields: string[]
          confirmed_by: string | null
          confirmed_at: string | null
          return_reason: string | null
          uploaded_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          user_id: string
          kind: string
          status?: string
          is_current?: boolean
          front_path: string
          back_path?: string | null
          name_roman?: string | null
          birth_date?: string | null
          gender?: string | null
          nationality_text?: string | null
          address?: string | null
          expires_on?: string | null
          card_number?: string | null
          residence_status?: string | null
          work_restriction?: string | null
          extra_activity?: string | null
          ocr_used?: boolean
          ocr_values?: Json | null
          edited_fields?: string[]
          confirmed_by?: string | null
          confirmed_at?: string | null
          return_reason?: string | null
          uploaded_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          user_id?: string
          kind?: string
          status?: string
          is_current?: boolean
          front_path?: string
          back_path?: string | null
          name_roman?: string | null
          birth_date?: string | null
          gender?: string | null
          nationality_text?: string | null
          address?: string | null
          expires_on?: string | null
          card_number?: string | null
          residence_status?: string | null
          work_restriction?: string | null
          extra_activity?: string | null
          ocr_used?: boolean
          ocr_values?: Json | null
          edited_fields?: string[]
          confirmed_by?: string | null
          confirmed_at?: string | null
          return_reason?: string | null
          uploaded_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      staff_id_ocr_reads: {
        Row: {
          id: string
          organization_id: string
          user_id: string
          document_id: string
          consent_version: string
          locale: string
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          user_id: string
          document_id: string
          consent_version: string
          locale: string
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          user_id?: string
          document_id?: string
          consent_version?: string
          locale?: string
          created_at?: string
        }
        Relationships: []
      }
      staff_suggestion_comments: {
        Row: {
          body: string | null
          created_at: string
          created_by_user_id: string
          id: string
          image_urls: string[]
          organization_id: string
          suggestion_id: string
          updated_at: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          created_by_user_id: string
          id?: string
          image_urls?: string[]
          organization_id: string
          suggestion_id: string
          updated_at?: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by_user_id?: string
          id?: string
          image_urls?: string[]
          organization_id?: string
          suggestion_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_suggestion_comments_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestion_comments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestion_comments_suggestion_id_fkey"
            columns: ["suggestion_id"]
            isOneToOne: false
            referencedRelation: "staff_suggestions"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_suggestion_events: {
        Row: {
          actor_user_id: string | null
          created_at: string
          id: string
          organization_id: string
          status: string
          suggestion_id: string
        }
        Insert: {
          actor_user_id?: string | null
          created_at?: string
          id?: string
          organization_id: string
          status: string
          suggestion_id: string
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          status?: string
          suggestion_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_suggestion_events_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestion_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestion_events_suggestion_id_fkey"
            columns: ["suggestion_id"]
            isOneToOne: false
            referencedRelation: "staff_suggestions"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_suggestion_references: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          suggestion_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          organization_id: string
          suggestion_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          suggestion_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_suggestion_references_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestion_references_suggestion_id_fkey"
            columns: ["suggestion_id"]
            isOneToOne: false
            referencedRelation: "staff_suggestions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestion_references_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_suggestions: {
        Row: {
          body: string
          category: string | null
          completion_note: string | null
          created_at: string
          created_by_user_id: string
          hold_reason: string | null
          id: string
          image_urls: string[]
          organization_id: string
          property_id: string | null
          property_name: string | null
          recipient_user_id: string
          room_id: string | null
          room_label: string | null
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          body: string
          category?: string | null
          completion_note?: string | null
          created_at?: string
          created_by_user_id: string
          hold_reason?: string | null
          id?: string
          image_urls?: string[]
          organization_id: string
          property_id?: string | null
          property_name?: string | null
          recipient_user_id: string
          room_id?: string | null
          room_label?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          body?: string
          category?: string | null
          completion_note?: string | null
          created_at?: string
          created_by_user_id?: string
          hold_reason?: string | null
          id?: string
          image_urls?: string[]
          organization_id?: string
          property_id?: string | null
          property_name?: string | null
          recipient_user_id?: string
          room_id?: string | null
          room_label?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_suggestions_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestions_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestions_recipient_user_id_fkey"
            columns: ["recipient_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_suggestions_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      task_occurrence_order: {
        Row: {
          created_at: string
          occurrence_date: string
          organization_id: string
          sort_order: number
          task_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          occurrence_date: string
          organization_id: string
          sort_order: number
          task_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          occurrence_date?: string
          organization_id?: string
          sort_order?: number
          task_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_occurrence_order_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_occurrence_order_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_occurrence_state: {
        Row: {
          completed_by_user_id: string | null
          created_at: string
          moved_to_date: string | null
          occurrence_date: string
          organization_id: string
          state: string
          task_id: string
          updated_at: string
        }
        Insert: {
          completed_by_user_id?: string | null
          created_at?: string
          moved_to_date?: string | null
          occurrence_date: string
          organization_id: string
          state: string
          task_id: string
          updated_at?: string
        }
        Update: {
          completed_by_user_id?: string | null
          created_at?: string
          moved_to_date?: string | null
          occurrence_date?: string
          organization_id?: string
          state?: string
          task_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_occurrence_state_completed_by_user_id_fkey"
            columns: ["completed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_occurrence_state_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_occurrence_state_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_participants: {
        Row: {
          added_by_user_id: string | null
          created_at: string
          id: string
          is_first_recipient: boolean
          role: string
          task_id: string
          user_id: string
        }
        Insert: {
          added_by_user_id?: string | null
          created_at?: string
          id?: string
          is_first_recipient?: boolean
          role: string
          task_id: string
          user_id: string
        }
        Update: {
          added_by_user_id?: string | null
          created_at?: string
          id?: string
          is_first_recipient?: boolean
          role?: string
          task_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_participants_added_by_user_id_fkey"
            columns: ["added_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_participants_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      task_report_schedules: {
        Row: {
          body: string
          claimed_at: string | null
          created_at: string
          error: string | null
          id: string
          organization_id: string
          report_date: string
          send_at: string
          sent_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body: string
          claimed_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          organization_id: string
          report_date: string
          send_at: string
          sent_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          claimed_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          organization_id?: string
          report_date?: string
          send_at?: string
          sent_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_report_schedules_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_report_schedules_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      task_updates: {
        Row: {
          body: string | null
          created_at: string
          created_by_user_id: string | null
          id: string
          image_urls: string[]
          task_id: string
          update_type: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          created_by_user_id?: string | null
          id?: string
          image_urls?: string[]
          task_id: string
          update_type: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by_user_id?: string | null
          id?: string
          image_urls?: string[]
          task_id?: string
          update_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_updates_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_updates_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          all_day: boolean
          completed_at: string | null
          completed_by_user_id: string | null
          created_at: string
          created_by_user_id: string
          deleted_at: string | null
          description: string | null
          due_at: string | null
          duration_minutes: number | null
          guest_name: string | null
          id: string
          image_urls: string[]
          is_directive: boolean
          is_inbox: boolean
          is_shared: boolean
          organization_id: string
          priority: string
          project_id: string | null
          property_id: string | null
          recurrence_instance_date: string | null
          recurrence_rule: string | null
          recurrence_series_id: string | null
          reservation_id: string | null
          room_id: string | null
          scheduled_date: string | null
          section_id: string | null
          sort_order: number | null
          status: string
          tags: string[]
          time_label: string | null
          title: string
          updated_at: string
        }
        Insert: {
          all_day?: boolean
          completed_at?: string | null
          completed_by_user_id?: string | null
          created_at?: string
          created_by_user_id: string
          deleted_at?: string | null
          description?: string | null
          due_at?: string | null
          duration_minutes?: number | null
          guest_name?: string | null
          id?: string
          image_urls?: string[]
          is_directive?: boolean
          is_inbox?: boolean
          is_shared?: boolean
          organization_id: string
          priority?: string
          project_id?: string | null
          property_id?: string | null
          recurrence_instance_date?: string | null
          recurrence_rule?: string | null
          recurrence_series_id?: string | null
          reservation_id?: string | null
          room_id?: string | null
          scheduled_date?: string | null
          section_id?: string | null
          sort_order?: number | null
          status?: string
          tags?: string[]
          time_label?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          all_day?: boolean
          completed_at?: string | null
          completed_by_user_id?: string | null
          created_at?: string
          created_by_user_id?: string
          deleted_at?: string | null
          description?: string | null
          due_at?: string | null
          duration_minutes?: number | null
          guest_name?: string | null
          id?: string
          image_urls?: string[]
          is_directive?: boolean
          is_inbox?: boolean
          is_shared?: boolean
          organization_id?: string
          priority?: string
          project_id?: string | null
          property_id?: string | null
          recurrence_instance_date?: string | null
          recurrence_rule?: string | null
          recurrence_series_id?: string | null
          reservation_id?: string | null
          room_id?: string | null
          scheduled_date?: string | null
          section_id?: string | null
          sort_order?: number | null
          status?: string
          tags?: string[]
          time_label?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_completed_by_user_id_fkey"
            columns: ["completed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_reservation_id_fkey"
            columns: ["reservation_id"]
            isOneToOne: false
            referencedRelation: "reservations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "project_sections"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          created_at: string
          default_kind: Database["public"]["Enums"]["team_kind"] | null
          id: string
          kind: Database["public"]["Enums"]["team_kind"]
          name: string
          name_is_default: boolean | null
          organization_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          default_kind?: Database["public"]["Enums"]["team_kind"] | null
          id?: string
          kind: Database["public"]["Enums"]["team_kind"]
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_kind?: Database["public"]["Enums"]["team_kind"] | null
          id?: string
          kind?: Database["public"]["Enums"]["team_kind"]
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "teams_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      translation_usage: {
        Row: {
          char_count: number
          created_at: string
          feature: string
          id: string
          organization_id: string
        }
        Insert: {
          char_count: number
          created_at?: string
          feature: string
          id?: string
          organization_id: string
        }
        Update: {
          char_count?: number
          created_at?: string
          feature?: string
          id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "translation_usage_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      transport_reimbursement_item_images: {
        Row: {
          created_at: string
          id: string
          item_id: string
          organization_id: string
          report_id: string
          sort_order: number
          storage_path: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          item_id: string
          organization_id: string
          report_id: string
          sort_order?: number
          storage_path: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          item_id?: string
          organization_id?: string
          report_id?: string
          sort_order?: number
          storage_path?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transport_reimbursement_item_images_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "transport_reimbursement_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_item_images_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_item_images_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "transport_reimbursement_reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_item_images_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      transport_reimbursement_items: {
        Row: {
          amount_yen: number
          attendance_session_id: string | null
          created_at: string
          entry_mode: string
          id: string
          memo: string | null
          organization_id: string
          property_id: string | null
          report_id: string
          room_id: string | null
          sort_order: number
          updated_at: string
          usage_date: string
          user_id: string
          work_context: Json
        }
        Insert: {
          amount_yen: number
          attendance_session_id?: string | null
          created_at?: string
          entry_mode?: string
          id?: string
          memo?: string | null
          organization_id: string
          property_id?: string | null
          report_id: string
          room_id?: string | null
          sort_order?: number
          updated_at?: string
          usage_date: string
          user_id: string
          work_context?: Json
        }
        Update: {
          amount_yen?: number
          attendance_session_id?: string | null
          created_at?: string
          entry_mode?: string
          id?: string
          memo?: string | null
          organization_id?: string
          property_id?: string | null
          report_id?: string
          room_id?: string | null
          sort_order?: number
          updated_at?: string
          usage_date?: string
          user_id?: string
          work_context?: Json
        }
        Relationships: [
          {
            foreignKeyName: "transport_reimbursement_items_attendance_session_id_fkey"
            columns: ["attendance_session_id"]
            isOneToOne: false
            referencedRelation: "attendance_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_items_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "transport_reimbursement_reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_items_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      transport_reimbursement_reports: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by_user_id: string | null
          status: string
          submitted_at: string | null
          target_month: string
          total_amount_cached: number
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          organization_id: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by_user_id?: string | null
          status?: string
          submitted_at?: string | null
          target_month: string
          total_amount_cached?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by_user_id?: string | null
          status?: string
          submitted_at?: string | null
          target_month?: string
          total_amount_cached?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transport_reimbursement_reports_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_reports_reviewed_by_user_id_fkey"
            columns: ["reviewed_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transport_reimbursement_reports_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_blocks: {
        Row: {
          blocked_user_id: string
          blocker_user_id: string
          created_at: string
          organization_id: string
        }
        Insert: {
          blocked_user_id: string
          blocker_user_id: string
          created_at?: string
          organization_id: string
        }
        Update: {
          blocked_user_id?: string
          blocker_user_id?: string
          created_at?: string
          organization_id?: string
        }
        Relationships: []
      }
      /** 0-J J3e — 회사 근무 조건(팀 종류 × 지점). site_id null = 회사 기본 줄. 지금은 청소 「처음 출근 시각」만. */
      work_conditions: {
        Row: {
          first_start_time: string
          id: string
          organization_id: string
          site_id: string | null
          team_kind: Database["public"]["Enums"]["team_kind"]
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          first_start_time: string
          id?: string
          organization_id: string
          site_id?: string | null
          team_kind: Database["public"]["Enums"]["team_kind"]
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          first_start_time?: string
          id?: string
          organization_id?: string
          site_id?: string | null
          team_kind?: Database["public"]["Enums"]["team_kind"]
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "work_conditions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_conditions_site_same_org_fkey"
            columns: ["organization_id", "site_id"]
            isOneToOne: false
            referencedRelation: "attendance_sites"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      /** 유라 Y6-0 — 확인 카드의 제안. 사람은 본인 줄의 화면용 칸만 읽고 쓰기는 서비스 키로만(51c §3-3). */
      yura_action_proposals: {
        Row: {
          before: Json | null
          bundle_key: string
          card: Json
          claimed_at: string | null
          conversation_id: string
          created_at: string
          expires_at: string
          finished_at: string | null
          id: string
          input: Json
          input_hash: string
          message_id: string
          organization_id: string
          reason: string | null
          replaced_by: string | null
          result: Json | null
          reviewed_hash: string | null
          risk: "low" | "medium" | "high"
          status: "pending" | "executing" | "executed" | "partial" | "failed" | "unknown" | "expired" | "cancelled" | "undoing" | "undone"
          surface: "admin" | "mobile"
          tool_name: string
          undo_data: Json | null
          undo_until: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          before?: Json | null
          bundle_key: string
          card: Json
          claimed_at?: string | null
          conversation_id: string
          created_at?: string
          expires_at: string
          finished_at?: string | null
          id?: string
          input: Json
          input_hash: string
          message_id: string
          organization_id: string
          reason?: string | null
          replaced_by?: string | null
          result?: Json | null
          reviewed_hash?: string | null
          risk: "low" | "medium" | "high"
          status?: "pending" | "executing" | "executed" | "partial" | "failed" | "unknown" | "expired" | "cancelled" | "undoing" | "undone"
          surface: "admin" | "mobile"
          tool_name: string
          undo_data?: Json | null
          undo_until?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          before?: Json | null
          bundle_key?: string
          card?: Json
          claimed_at?: string | null
          conversation_id?: string
          created_at?: string
          expires_at?: string
          finished_at?: string | null
          id?: string
          input?: Json
          input_hash?: string
          message_id?: string
          organization_id?: string
          reason?: string | null
          replaced_by?: string | null
          result?: Json | null
          reviewed_hash?: string | null
          risk?: "low" | "medium" | "high"
          status?: "pending" | "executing" | "executed" | "partial" | "failed" | "unknown" | "expired" | "cancelled" | "undoing" | "undone"
          surface?: "admin" | "mobile"
          tool_name?: string
          undo_data?: Json | null
          undo_until?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "yura_action_proposals_conversation_fkey"
            columns: ["conversation_id", "organization_id", "user_id"]
            isOneToOne: false
            referencedRelation: "yura_conversations"
            referencedColumns: ["id", "organization_id", "user_id"]
          },
          {
            foreignKeyName: "yura_action_proposals_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "yura_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "yura_action_proposals_replaced_by_fkey"
            columns: ["replaced_by"]
            isOneToOne: false
            referencedRelation: "yura_action_proposals"
            referencedColumns: ["id"]
          },
        ]
      }
      /** 유라 Y5-0 — 회사별 도구 묶음 스위치. 줄이 없으면 등록부 기본값. 서비스 키로만 읽고 쓴다(51c §6-2). */
      yura_bundle_settings: {
        Row: {
          organization_id: string
          bundle_key: string
          level: "off" | "read" | "write" | "high"
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          organization_id: string
          bundle_key: string
          level: "off" | "read" | "write" | "high"
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          organization_id?: string
          bundle_key?: string
          level?: "off" | "read" | "write" | "high"
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "yura_bundle_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      yura_conversations: {
        Row: {
          archived_at: string | null
          created_at: string
          favorited_at: string | null
          id: string
          is_favorite: boolean
          last_message_at: string
          memory_cleared_at: string | null
          organization_id: string
          orphaned_at: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          favorited_at?: string | null
          id?: string
          last_message_at?: string
          memory_cleared_at?: string | null
          organization_id: string
          orphaned_at?: string | null
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          favorited_at?: string | null
          id?: string
          last_message_at?: string
          memory_cleared_at?: string | null
          organization_id?: string
          orphaned_at?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "yura_conversations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      yura_memories: {
        Row: {
          conversation_id: string
          covers_until: string
          created_at: string
          embed_model: string | null
          embedding: string | null
          id: string
          organization_id: string
          summary: string
          updated_at: string
          user_id: string
        }
        Insert: {
          conversation_id: string
          covers_until: string
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          organization_id: string
          summary: string
          updated_at?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          covers_until?: string
          created_at?: string
          embed_model?: string | null
          embedding?: string | null
          id?: string
          organization_id?: string
          summary?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "yura_memories_conversation_fkey"
            columns: ["conversation_id", "organization_id", "user_id"]
            isOneToOne: true
            referencedRelation: "yura_conversations"
            referencedColumns: ["id", "organization_id", "user_id"]
          },
        ]
      }
      yura_messages: {
        Row: {
          ai_run_id: string | null
          content: string
          context: Json | null
          conversation_id: string
          created_at: string
          evidence: Json
          id: string
          organization_id: string
          role: "user" | "assistant"
          seq: number
          user_id: string
        }
        Insert: {
          ai_run_id?: string | null
          content: string
          context?: Json | null
          conversation_id: string
          created_at?: string
          evidence?: Json
          id?: string
          organization_id: string
          role: "user" | "assistant"
          user_id: string
        }
        Update: {
          ai_run_id?: string | null
          content?: string
          context?: Json | null
          conversation_id?: string
          created_at?: string
          evidence?: Json
          id?: string
          organization_id?: string
          role?: "user" | "assistant"
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "yura_messages_ai_run_fkey"
            columns: ["ai_run_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "ai_runs"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "yura_messages_conversation_fkey"
            columns: ["conversation_id", "organization_id", "user_id"]
            isOneToOne: false
            referencedRelation: "yura_conversations"
            referencedColumns: ["id", "organization_id", "user_id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      access_code_label_key: { Args: { p_label: string }; Returns: string }
      ai_handoff_open_or_merge: {
        Args: {
          p_building_id: string | null
          p_conversation_id: string | null
          p_due_at: string | null
          p_organization_id: string
          p_reason_code: string
          p_severity: string
          p_source_id: string
          p_source_product: string
          p_source_type: string
        }
        Returns: {
          count: number
          created: boolean
          id: string
          notification_incident_key: string | null
        }[]
      }
      ai_auto_quality: {
        Args: { p_organization_id: string; p_since: string }
        Returns: { topic_key: string; samples: number; same_count: number; reask_count: number; answered: number; excluded: number; excluded_same: number; excluded_reask: number }[]
      }
      ai_performance_facts: {
        Args: { p_organization_id: string; p_since: string }
        Returns: Json
      }
      ai_performance_outcomes: {
        Args: { p_organization_id: string; p_from: string; p_to: string }
        Returns: Json
      }
      ai_performance_reply_times: {
        Args: { p_organization_id: string; p_bounds: string[] }
        Returns: { week_no: number; median_minutes: number; answers: number }[]
      }
      ai_auto_reply_claim: {
        Args: { p_organization_id: string; p_now: string; p_limit?: number; p_retry_seconds?: number; p_max_attempts?: number }
        Returns: Database["public"]["Tables"]["ai_auto_replies"]["Row"][]
      }
      ai_auto_reply_compare_claim: {
        Args: { p_organization_id: string; p_now: string; p_limit?: number }
        Returns: Database["public"]["Tables"]["ai_auto_replies"]["Row"][]
      }
      ai_auto_reply_drop_stale: {
        Args: { p_organization_id: string; p_outbox_ids: string[]; p_now: string; p_auto_enabled: boolean; p_max_age_seconds?: number }
        Returns: string[]
      }
      ai_auto_reply_enqueue: {
        Args: {
          p_organization_id: string
          p_reply_id: string
          p_body: string
          p_disclosure: string | null
          p_now: string
          p_path: string
          p_actor?: string | null
          p_auto_enabled?: boolean
        }
        Returns: { result: string; outbox_id: string | null }[]
      }
      ai_auto_reply_find_new: {
        Args: { p_organization_id: string; p_now: string; p_quiet_seconds?: number; p_limit?: number }
        Returns: number
      }
      ai_auto_reply_mark_reask: { Args: { p_organization_id: string; p_reply_id: string }; Returns: number }
      ai_auto_reply_record_sample: {
        Args: { p_organization_id: string; p_reply_id: string; p_verdict: string | null; p_now: string; p_difference?: string | null; p_staff_message_ids?: string[] | null }
        Returns: boolean
      }
      ai_auto_reply_started_orgs: { Args: Record<PropertyKey, never>; Returns: string[] }
      ai_auto_schedule_ok: { Args: { p_schedule: Json }; Returns: boolean }
      ai_auto_set_staff_only: {
        Args: { p_organization_id: string; p_topic_key: string; p_staff_only: boolean; p_name: Json | null; p_actor: string }
        Returns: string
      }
      ai_auto_set_topic_mode: {
        Args: { p_organization_id: string; p_topic_key: string; p_mode: string; p_actor: string; p_now: string; p_quality_days: number }
        Returns: string
      }
      ai_auto_start: {
        Args: { p_organization_id: string; p_actor: string; p_schedule: Json; p_wait_minutes: number; p_now: string }
        Returns: string
      }
      ai_auto_topic_answers: {
        Args: { p_organization_id: string; p_now: string }
        Returns: { topic_key: string; org_wide: boolean; building_ids: string[] }[]
      }
      ai_auto_words_ok: { Args: { p_words: string[] }; Returns: boolean }
      ai_check_eval_set_org: { Args: never; Returns: unknown }
      ai_kb_search: {
        Args: {
          p_audience?: string
          p_building_id?: string
          p_lang?: string
          p_limit?: number
          p_now?: string
          p_organization_id: string
          p_layered?: boolean
          p_room_id?: string
          p_topic_keys?: string[]
        }
        Returns: {
          audience: string
          body: string
          building_id: string
          item_id: string
          lang: string
          room_id: string
          scope: string
          status: string
          topic_key: string
          valid_from: string
          valid_until: string
        }[]
      }
      ai_kb_import_due_organizations: {
        Args: { p_limit?: number }
        Returns: { organization_id: string; run_date: string | null; timezone: string }[]
      }
      ai_kb_undo_approve: {
        Args: {
          p_actor: string
          p_candidate_ids: string[]
          p_item_id: string
          p_organization_id: string
          p_window_seconds?: number
        }
        Returns: { restored_item_id: string | null; status: string }[]
      }
      ai_equipment_set: {
        Args: {
          p_actor: string | null
          p_building_ids: string[] | null
          p_kind_key: string
          p_level: string
          p_organization_id: string
          p_room_ids: string[] | null
          p_value: string | null
        }
        Returns: number
      }
      ai_equipment_store_findings: {
        Args: {
          p_conflicts: number
          p_content_hash?: string | null
          p_fill_key: string | null
          p_filled: number
          p_findings: Json
          p_listing_id: string | null
          p_organization_id: string
          p_source_id: string | null
          p_source_kind: string
        }
        Returns: number
      }
      ai_kb_undo_approve_many: {
        Args: {
          p_actor: string
          p_candidate_ids: string[]
          p_item_ids: string[] | null
          p_organization_id: string
          p_window_seconds?: number
        }
        Returns: { item_ids: string[] | null; room_ids: string[] | null; status: string }[]
      }
      ai_kb_approve_rooms: {
        Args: {
          p_actor: string
          p_audience: string
          p_candidate_ids: string[]
          p_organization_id: string
          p_room_ids: string[]
          p_source: string
          p_source_ref: string
          p_texts: Json
          p_topic_key: string
          p_valid_from: string | null
          p_valid_until: string | null
        }
        Returns: { conflict_item_id: string | null; item_ids: string[] | null; status: string }[]
      }
      ai_kb_usage_counts: {
        Args: { p_item_ids?: string[]; p_organization_id: string; p_since: string }
        Returns: { item_id: string; uses: number }[]
      }
      ai_setup_finish: {
        Args: { p_organization_id: string }
        Returns: boolean
      }
      ai_consent_revoke: {
        Args: { p_kind: string; p_organization_id: string }
        Returns: { changed: boolean; deleted_candidates: number; deleted_pairs: number; revoked_at: string | null }[]
      }
      ai_consent_withdrawn: {
        Args: { p_kind: string; p_organization_id: string }
        Returns: boolean
      }
      ai_org_set_paused: {
        Args: { p_organization_id: string; p_paused: boolean }
        Returns: string | null
      }
      ai_past_conversation_counts: {
        Args: { p_from: string; p_organization_id: string; p_to: string }
        Returns: { conversations: number; staff_replies: number }[]
      }
      ai_run_reserve: {
        Args: {
          p_kind: string
          p_org_cap_micro_usd: number
          p_organization_id: string
          p_platform_cap_micro_usd: number
          p_reserve_micro_usd: number
          p_since: string
        }
        Returns: string | null
      }
      ai_reference_finish_remask: {
        Args: {
          p_mask_fingerprint: string
          p_organization_id: string
          p_remask_requested_at: string
          p_source_id: string
        }
        Returns: boolean
      }
      ai_reference_refresh_due_organizations: {
        Args: { p_limit?: number }
        Returns: { organization_id: string; run_date: string; timezone: string }[]
      }
      ai_reference_remask_due_organizations: {
        Args: { p_limit?: number }
        Returns: { organization_id: string }[]
      }
      ai_reference_replace_chunks: {
        Args: {
          p_bytes?: number
          p_chunks: Json
          p_content_hash: string
          p_language?: string
          p_mask_fingerprint?: string
          p_now?: string
          p_organization_id: string
          p_pages?: number
          p_remask_requested_at?: string
          p_source_id: string
        }
        Returns: { chunk_count: number; content_changed: boolean }[]
      }
      ai_reference_search: {
        Args: {
          p_building_id?: string
          p_limit?: number
          p_now?: string
          p_organization_id: string
          p_query_embedding?: string
          p_room_id?: string
        }
        Returns: {
          body: string
          chunk_id: string
          content_hash: string
          kind: "file" | "link"
          page: number | null
          scope: "org" | "building" | "room"
          similarity: number
          source_id: string
          title: string
        }[]
      }
      ai_reference_sweep_due_organizations: {
        Args: { p_limit?: number }
        Returns: { organization_id: string; run_date: string }[]
      }
      ai_reference_usage_counts: {
        Args: { p_hashes?: string[]; p_organization_id: string; p_since: string }
        Returns: { content_hash: string; last_used_at: string; uses: number }[]
      }
      announcement_target_employment_from_roles: {
        Args: { p_roles: Database["public"]["Enums"]["organization_role"][] }
        Returns: string[]
      }
      announcement_target_member_matches: {
        Args: {
          p_employment_types: string[]
          p_org: string
          p_scope: Database["public"]["Enums"]["announcement_target_scope"]
          p_team_ids: string[]
          p_tiers: Database["public"]["Enums"]["org_tier"][]
          p_user: string
        }
        Returns: boolean
      }
      announcement_target_tiers_from_roles: {
        Args: { p_roles: Database["public"]["Enums"]["organization_role"][] }
        Returns: Database["public"]["Enums"]["org_tier"][]
      }
      announcement_team_snapshot: {
        Args: { p_org: string; p_previous: Json; p_team_ids: string[] }
        Returns: Json
      }
      annual_leave_half_day_span: {
        Args: { p_end: string; p_start: string; p_unit: string }
        Returns: unknown
      }
      apply_employment_type_change: {
        Args: {
          p_actor_user_id: string
          p_close_ids?: string[]
          p_close_to?: string
          p_delete_ids?: string[]
          p_effective_from?: string
          p_effective_to?: string
          p_employment_type?: string
          p_organization_id: string
          p_user_id: string
        }
        Returns: Json
      }
      apply_hourly_rate_change: {
        Args: {
          p_actor_user_id: string
          p_check_open?: boolean
          p_effective_from: string
          p_effective_to?: string
          p_expected_open_id?: string
          p_gap_fill?: boolean
          p_hourly_rate: number
          p_organization_id: string
          p_user_id: string
        }
        Returns: Json
      }
      apply_membership_change: {
        Args: {
          p_actor_user_id: string
          p_expected_role?: Database["public"]["Enums"]["organization_role"]
          p_expected_status?: Database["public"]["Enums"]["membership_status"]
          p_expected_tier?: Database["public"]["Enums"]["org_tier"]
          p_membership_id: string
          p_role?: Database["public"]["Enums"]["organization_role"]
          p_status?: Database["public"]["Enums"]["membership_status"]
          p_tier?: Database["public"]["Enums"]["org_tier"]
        }
        Returns: Json
      }
      approve_annual_leave_request_atomic: {
        Args: {
          p_actor_user_id: string
          p_approved_role?: string | null
          p_expected_used_days?: number | null
          p_organization_id: string
          p_override_reason?: string | null
          p_request_id: string
        }
        Returns: string
      }
      approve_annual_leave_request_sole_admin: {
        Args: {
          p_actor_user_id: string
          p_expected_used_days: number | null
          p_organization_id: string
          p_override_reason: string | null
          p_request_id: string
        }
        Returns: string
      }
      approve_attendance_correction_atomic: {
        Args: {
          p_action_type: string
          p_actor_user_id: string
          p_before_json: Json
          p_comment: string
          p_create_session: boolean
          p_organization_id: string
          p_request_id: string
          p_session_id: string
          p_session_values: Json
        }
        Returns: string
      }
      attendance_approve_request_in_tx: {
        Args: { p_approve: Json; p_organization_id: string }
        Returns: boolean
      }
      attendance_insert_session_checked: {
        Args: { p_approve_request?: Json | null; p_values: Json }
        Returns: Json
      }
      attendance_lock_org_month: {
        Args: { p_day: string; p_organization_id: string; p_shared: boolean }
        Returns: undefined
      }
      attendance_lock_user_month: {
        Args: { p_day: string; p_organization_id: string; p_user_id: string }
        Returns: undefined
      }
      attendance_month_fingerprint: {
        Args: { p_organization_id: string; p_target_month: string; p_user_id: string }
        Returns: string
      }
      notification_cron_call: { Args: { p_job: string }; Returns: string }
      notification_step_wait_minutes: {
        Args: {
          p_current_step: number
          p_escalation_minutes: number
          p_escalation_minutes_final: number
        }
        Returns: number
      }
      attendance_reminders_tick: { Args: never; Returns: string }
      attendance_session_overlaps: {
        Args: {
          p_clock_in_at: string
          p_clock_out_at: string | null
          p_exclude_session_id: string | null
          p_organization_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      attendance_update_session_checked: {
        Args: {
          p_approve_request?: Json | null
          p_changes: Json
          p_expected_updated_at: string | null
          p_organization_id: string
          p_session_id: string
        }
        Returns: Json
      }
      attendance_user_month_finalized: {
        Args: { p_day: string; p_organization_id: string; p_user_id: string }
        Returns: boolean
      }
      auth_lock_access_token_hook: {
        Args: { event: Json }
        Returns: Json
      }
      auth_lock_user_id: {
        Args: { p_email: string | null }
        Returns: string | null
      }
      auth_login_begin: {
        Args: {
          p_captcha_after: number
          p_captcha_passed: boolean
          p_captcha_window_seconds: number
          p_email?: string | null
          p_email_hash: string
          p_ip_hash: string | null
          p_ip_limit: number
          p_ip_window_seconds: number
          p_lock_after: number
          p_lock_window_seconds: number
        }
        Returns: {
          attempt_id: number | null
          locked_now: boolean
          retry_after_seconds: number
          status: string
        }[]
      }
      auth_login_failure_count: {
        Args: { p_email_hash: string; p_window_seconds: number }
        Returns: number
      }
      auth_login_finish: {
        Args: {
          p_attempt_id: number
          p_captcha_window_seconds: number
          p_email?: string | null
          p_lock_after: number
          p_lock_window_seconds: number
          p_outcome: string
        }
        Returns: { failures: number; locked: boolean; locked_now: boolean }[]
      }
      automation_tick_if_needed: { Args: never; Returns: string }
      automation_tick_token_ok: { Args: { p_token: string }; Returns: boolean }
      backfill_activity_log: {
        Args: { p_organization_id: string }
        Returns: number
      }
      beds24_adopt_env_state: {
        Args: {
          p_integration_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      beds24_credit_usage_windows: {
        Args: {
          p_credential_key?: string
          p_from: string
          p_organization_id: string
          p_to: string
        }
        Returns: {
          actor_job: string | null
          actor_kind: string
          actor_name: string | null
          actor_user_id: string | null
          calls: number
          cost: number
          credential_key: string
          feature: string
          first_at: string
          last_at: string
          rate_limited: number
          window_min_remaining: number | null
          window_paused_at: string | null
          window_resets_at: string | null
        }[]
      }
      beds24_reconcile_cron_fire: { Args: never; Returns: string }
      beds24_reconcile_cron_token_ok: { Args: { p_token: string }; Returns: boolean }
      beds24_record_account_credit: {
        Args: {
          p_expires_at: string
          p_metadata: Json
          p_source: string
        }
        Returns: undefined
      }
      beds24_record_account_credit_for: {
        Args: {
          p_expires_at: string
          p_integration_id: string | null
          p_metadata: Json
          p_name: string
          p_source: string
        }
        Returns: undefined
      }
      beds24_release_lock: {
        Args: { p_lock_id: string; p_name: string }
        Returns: boolean
      }
      beds24_tick_if_needed: { Args: never; Returns: string }
      beds24_tick_token_ok: { Args: { p_token: string }; Returns: boolean }
      beds24_try_integration_lock: {
        Args: {
          p_integration_id: string
          p_lock_id: string
          p_locked_by: string
          p_name: string
          p_ttl_ms: number
        }
        Returns: boolean
      }
      beds24_try_lock: {
        Args: {
          p_lock_id: string
          p_locked_by: string
          p_name: string
          p_ttl_ms: number
        }
        Returns: boolean
      }
      can_change_employment_type: { Args: { p_org: string; p_user: string }; Returns: boolean }
      can_manage_attendance_payroll: {
        Args: { target_organization_id: string }
        Returns: boolean
      }
      can_view_staff_suggestion: {
        Args: { target_suggestion_id: string }
        Returns: boolean
      }
      capability_organization_ids: {
        Args: { target_capability: string }
        Returns: string[]
      }
      change_member_tier: {
        Args: {
          p_expected_tier: Database["public"]["Enums"]["org_tier"]
          p_membership_id: string
          p_new_tier: Database["public"]["Enums"]["org_tier"]
          p_organization_id: string
        }
        Returns: Json
      }
      claim_due_task_report_schedules: {
        Args: { p_limit?: number }
        Returns: {
          body: string
          claimed_at: string | null
          created_at: string
          error: string | null
          id: string
          organization_id: string
          report_date: string
          send_at: string
          sent_at: string | null
          status: string
          updated_at: string
          user_id: string
        }[]
      }
      claim_first_platform_admin: { Args: { p_user_id: string }; Returns: string }
      cleaning_reassign_rooms: {
        Args: {
          p_actor: string
          p_moves: Json
          p_organization_id: string
          p_work_date: string
        }
        Returns: number
      }
      count_announcement_recipients: {
        Args: {
          p_announcement_id?: string | null
          p_organization_id: string
          p_target_employment_types: string[]
          p_target_scope: Database["public"]["Enums"]["announcement_target_scope"]
          p_target_team_ids: string[]
          p_target_tiers: Database["public"]["Enums"]["org_tier"][]
        }
        Returns: number
      }
      create_attendance_session_with_audit: {
        Args: {
          p_action_type: string
          p_actor_user_id: string
          p_organization_id: string
          p_reason: string
          p_values: Json
        }
        Returns: string
      }
      current_platform_access: {
        Args: { org: string }
        Returns: { expires_at: string; grant_id: string }[]
      }
      decide_platform_access: {
        Args: { approve: boolean; grant_id: string; p_note?: string | null }
        Returns: string
      }
      default_role_for_tier: {
        Args: {
          p_employment_type: string
          p_tier: Database["public"]["Enums"]["org_tier"]
        }
        Returns: Database["public"]["Enums"]["organization_role"]
      }
      default_team_kind_for_tier: {
        Args: { p_tier: Database["public"]["Enums"]["org_tier"] }
        Returns: Database["public"]["Enums"]["team_kind"]
      }
      default_tier_for_role: {
        Args: { p_role: Database["public"]["Enums"]["organization_role"] }
        Returns: Database["public"]["Enums"]["org_tier"]
      }
      delete_invite_code: {
        Args: {
          p_actor_user_id: string
          p_invite_code_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      delete_membership_atomic: {
        Args: { p_actor_user_id: string; p_delete_profile: boolean; p_membership_id: string }
        Returns: Json
      }
      delete_org_secret: {
        Args: { p_organization_id: string; p_purpose: string }
        Returns: boolean
      }
      finalize_attendance_month_atomic: {
        Args: {
          p_actor_user_id: string
          p_allowance_breakdown: Json
          p_gross_amount: number
          p_organization_id: string
          p_rate_breakdown: Json
          p_target_month: string
          p_total_paid_minutes: number
          p_user_id: string
        }
        Returns: string
      }
      finalize_attendance_month_checked: {
        Args: {
          p_actor_user_id: string
          p_allowance_breakdown: Json
          p_expected_fingerprint: string
          p_gross_amount: number
          p_organization_id: string
          p_rate_breakdown: Json
          p_target_month: string
          p_total_paid_minutes: number
          p_user_id: string
        }
        Returns: Json
      }
      guest_conversation_apply_messages: {
        Args: {
          p_conversation_id: string
          p_guest_at: string | null
          p_message_at: string | null
          p_now?: string
          p_organization_id: string
          p_reply_at: string | null
          p_unread_guest_at: string | null
        }
        Returns: {
          last_guest_at: string | null
          last_message_at: string | null
          last_reply_at: string | null
          snooze_until: string | null
          status: string
        }[]
      }
      guest_conversation_last_lines: {
        Args: { p_conversation_ids: string[]; p_organization_id: string }
        Returns: { body: string; conversation_id: string; direction: string; sent_at: string }[]
      }
      guest_conversation_search: {
        Args: {
          p_body?: boolean
          p_body_since?: string
          p_building?: string
          p_channel?: string
          p_email?: string
          p_code_mask?: string
          p_like: string
          p_limit?: number
          p_name_fragments?: string[]
          p_now?: string
          p_organization_id: string
          p_phone_pattern?: string
          p_place_names?: string[]
          p_reference?: string
          p_status?: string
        }
        Returns: {
          body: string
          body_direction: string
          body_message_id: string
          conversation_id: string
          email_hit: boolean
          guest_name: string
          last_message_at: string
          mobile: string
          name_hit: boolean
          phone: string
          place_hit: boolean
          reference_hit: boolean
          reservation_guest_name: string
        }[]
      }
      guest_message_backfill_claim: {
        Args: {
          p_lease_seconds?: number
          p_now?: string
          p_organization_id: string
          p_restart?: boolean
        }
        Returns: Database["public"]["Tables"]["guest_message_backfill_state"]["Row"][]
      }
      guest_message_claim_manual_check: {
        Args: {
          p_interval_seconds?: number
          p_now?: string
          p_organization_id: string
        }
        Returns: boolean
      }
      guest_message_claim_outbox: {
        Args: {
          p_ids: string[]
          p_now?: string
          p_organization_id: string
        }
        Returns: {
          attachments: Json
          attempts: number
          body: string
          claimed_at: string | null
          conversation_id: string
          created_at: string
          created_by: string | null
          error_code: string | null
          external_id: string | null
          group_index: number
          id: string
          idempotency_key: string
          kind: "reply" | "auto" | "ai"
          next_try_at: string
          organization_id: string
          reply_group_id: string | null
          rule_id: string | null
          sent_at: string | null
          status: "queued" | "sending" | "sent" | "uncertain" | "failed" | "cancelled"
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "guest_message_outbox"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      guest_message_enqueue_auto: {
        Args: {
          p_body: string
          p_conversation_id: string
          p_now?: string
          p_organization_id: string
          p_provider: string
          p_run_id: string
        }
        Returns: { enqueued: boolean; outbox_id: string | null }[]
      }
      guest_message_enqueue_reply: {
        Args: {
          p_body: string
          p_body_lang?: string | null
          p_conversation_id: string
          p_idempotency_key: string
          p_now?: string
          p_organization_id: string
          p_original: string | null
          p_original_lang: string | null
          p_photos?: Json
          p_provider: string
          p_user_id: string
        }
        Returns: { duplicate: boolean; outbox_id: string; same_body: boolean }[]
      }
      guest_message_origin_for: {
        Args: { p_direction: string; p_outbox_kind: string }
        Returns: string | null
      }
      guest_message_save_settings: {
        Args: {
          p_credit_reserve: number
          p_night_pause: boolean
          p_organization_id: string
          p_response_targets: Json
          p_stall_hours: number
        }
        Returns: undefined
      }
      guest_message_saved_replies_reorder: {
        Args: {
          p_ids: string[]
          p_organization_id: string
        }
        Returns: number
      }
      guest_message_set_resolved_reply: {
        Args: {
          p_id: string | null
          p_organization_id: string
        }
        Returns: boolean
      }
      guest_messages_cron_fire: { Args: { p_kind: string }; Returns: string }
      guest_messages_cron_token_ok: { Args: { p_token: string }; Returns: boolean }
      guest_messages_fill_origin: { Args: never; Returns: unknown }
      guest_reply_assist_cost_since: {
        Args: { p_since: string }
        Returns: number
      }
      guest_reply_assist_cost_since_org: {
        Args: { p_organization_id: string; p_since: string }
        Returns: number
      }
      guest_reply_assist_reserve: {
        Args: {
          p_organization_id: string
          p_conversation_id: string
          p_user_id: string
          p_draft_id: string
          p_message_id: string
          p_since: string
          p_cap_micro_usd: number
          p_reserve_micro_usd: number
        }
        Returns: boolean
      }
      guest_reply_assist_reserve_v2: {
        Args: {
          p_organization_id: string
          p_conversation_id: string
          p_user_id: string
          p_draft_id: string
          p_message_id: string
          p_since: string
          p_org_cap_micro_usd: number
          p_platform_cap_micro_usd: number
          p_reserve_micro_usd: number
        }
        Returns: boolean
      }
      guest_reply_candidate_run_start: {
        Args: {
          p_organization_id: string
          p_user_id: string
          p_since: string
          p_cap_micro_usd: number
          p_reserve_micro_usd: number
        }
        Returns: { outcome: string; run_id: string | null }[]
      }
      guest_reply_candidate_run_start_v2: {
        Args: {
          p_organization_id: string
          p_user_id: string
          p_since: string
          p_org_cap_micro_usd: number
          p_platform_cap_micro_usd: number
          p_reserve_micro_usd: number
        }
        Returns: { outcome: string; run_id: string | null }[]
      }
      guest_reply_cluster_recent: {
        Args: {
          p_organization_id: string
          p_centroid: string
          p_max_distance: number
          p_since: string
          p_property_name?: string
          p_limit?: number
        }
        Returns: {
          pair_id: string
          conversation_id: string
          property_name: string | null
          asked_at: string
          question_text: string
          reply_text: string | null
        }[]
      }
      guest_reply_cluster_stats: {
        Args: { p_organization_id: string; p_centroid: string; p_max_distance: number; p_since: string }
        Returns: { ask_count: number; first_at: string | null; last_at: string | null }[]
      }
      guest_reply_similar: {
        Args: {
          p_before?: string
          p_embedding: string
          p_limit?: number
          p_organization_id: string
          p_property_name?: string
          p_since?: string
        }
        Returns: {
          asked_at: string
          conversation_id: string
          distance: number
          pair_id: string
          property_name: string | null
          question_text: string
          reply_text: string | null
        }[]
      }
      has_active_membership: {
        Args: { target_organization_id: string }
        Returns: boolean
      }
      has_capability: {
        Args: {
          target_capability: string
          target_organization_id: string
          target_user_id: string
        }
        Returns: boolean
      }
      has_org_role: {
        Args: {
          allowed_roles: Database["public"]["Enums"]["organization_role"][]
          target_organization_id: string
        }
        Returns: boolean
      }
      has_permission_override: {
        Args: {
          target_organization_id: string
          target_permission_key: string
          target_user_id: string
        }
        Returns: boolean
      }
      has_platform_access: {
        Args: { target_organization_id: string }
        Returns: boolean
      }
      has_tier_capability: {
        Args: { p_key: string; p_org: string; p_user: string }
        Returns: boolean
      }
      is_announcement_target: {
        Args: {
          p_employment_types: string[]
          p_org: string
          p_scope: Database["public"]["Enums"]["announcement_target_scope"]
          p_team_ids: string[]
          p_tiers: Database["public"]["Enums"]["org_tier"][]
        }
        Returns: boolean
      }
      is_leave_approver: {
        Args: { target_organization_id: string }
        Returns: boolean
      }
      is_organization_owner: {
        Args: { target_organization_id: string }
        Returns: boolean
      }
      is_platform_admin: { Args: never; Returns: boolean }
      is_project_participant: {
        Args: { target_project_id: string }
        Returns: boolean
      }
      is_task_participant: {
        Args: { target_task_id: string }
        Returns: boolean
      }
      issue_attendance_qr: {
        Args: {
          p_created_by: string
          p_org: string
          p_site: string
          p_token: string
        }
        Returns: {
          created_at: string
          created_by_user_id: string
          id: string
          is_active: boolean
          issued_at: string
          organization_id: string
          replaced_by_token_id: string | null
          revoked_at: string | null
          site_id: string
          token: string
        }
        SetofOptions: {
          from: "*"
          to: "attendance_qr_tokens"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      join_organization_with_invite_code: {
        Args: { p_code: string; p_user_id: string }
        Returns: {
          organization_id: string
          role: Database["public"]["Enums"]["organization_role"]
          status: string
        }[]
      }
      linen_submit_return: {
        Args: {
          p_building: string
          p_image_urls: string[]
          p_lines: Json
          p_note: string
          p_organization_id: string
          p_submission_id: string
        }
        Returns: Json
      }
      linen_update_return: {
        Args: {
          p_building: string | null
          p_expected_updated_at: string | null
          p_image_urls: string[]
          p_lines: Json
          p_note: string
          p_record_id: string
        }
        Returns: string
      }
      log_platform_access_view: {
        Args: {
          access_grant_id: string
          screen_kind: string
          screen_path: string
          screen_surface: string
          target_organization_id: string
        }
        Returns: boolean
      }
      mask_access_codes: {
        Args: { p_organization_id: string; p_texts: string[] }
        Returns: string[]
      }
      lostfound_auto_dispose: { Args: never; Returns: undefined }
      member_employment_type: {
        Args: { p_on: string; p_org: string; p_user: string }
        Returns: string
      }
      member_management_rank: {
        Args: { p_org: string; p_user: string }
        Returns: Database["public"]["Enums"]["org_tier"]
      }
      mutate_attendance_session_with_audit: {
        Args: {
          p_action_type: string
          p_actor_user_id: string
          p_before_json: Json
          p_changes: Json
          p_organization_id: string
          p_reason: string
          p_session_id: string
        }
        Returns: boolean
      }
      notification_ack: {
        Args: { p_organization_id: string; p_incident_key: string; p_user_id: string | null }
        Returns: boolean
      }
      notification_advance_escalation: {
        Args: { p_organization_id: string; p_id: string; p_from: number; p_to: number; p_next?: number | null; p_due_now?: boolean }
        Returns: boolean
      }
      notification_claim_deliveries: {
        Args: { p_limit?: number }
        Returns: Database["public"]["Tables"]["notification_deliveries"]["Row"][]
      }
      notification_dispatch_cron_token_ok: {
        Args: { p_token: string }
        Returns: boolean
      }
      notification_dispatch_tick: { Args: never; Returns: string }
      notification_due_escalations: {
        Args: { p_limit?: number }
        Returns: Database["public"]["Tables"]["notification_acks"]["Row"][]
      }
      notification_escalation_failed: {
        Args: { p_organization_id: string; p_id: string; p_from: number }
        Returns: number
      }
      notification_channel_conditions_ok: { Args: { value: Json }; Returns: boolean }
      notification_event_key_ok: { Args: { value: string }; Returns: boolean }
      notification_finish_delivery: {
        Args: { p_error?: string | null; p_id: string; p_ok: boolean; p_permanent?: boolean }
        Returns: string
      }
      notification_member_candidates: {
        Args: { p_organization_id: string }
        Returns: { tier: Database["public"]["Enums"]["org_tier"]; user_id: string }[]
      }
      notification_adopt_row: {
        Args: {
          p_dedupe_key: string
          p_organization_id: string
          p_patch: Json
          p_recipient_user_id: string
        }
        Returns: string
      }
      notification_push_now_pending: {
        Args: { p_limit?: number }
        Returns: { event_key: string; organization_id: string; source_id: string }[]
      }
      notification_push_now: {
        Args: { p_event_key: string; p_organization_id: string; p_source_id: string }
        Returns: string
      }
      notification_set_off_hours_recipients: {
        Args: { p_actor: string | null; p_event_key: string; p_organization_id: string; p_user_ids: string[] }
        Returns: number
      }
      notification_record_usage: {
        Args: { p_channel: string; p_count?: number; p_organization_id: string }
        Returns: undefined
      }
      notification_retention_cleanup: { Args: never; Returns: Json }
      notification_slack_claim: {
        Args: { p_limit?: number }
        Returns: Database["public"]["Tables"]["notification_slack_queue"]["Row"][]
      }
      notification_slack_finish: {
        Args: { p_error?: string | null; p_id: string; p_permanent?: boolean; p_result: string }
        Returns: string
      }
      notification_device_offline_candidates: {
        Args: { p_limit?: number }
        Returns: {
          device_id: string
          last_seen_at: string
          organization_id: string
          property_key: string
        }[]
      }
      notification_device_offline_mark: {
        Args: { p_device_id: string; p_last_seen_at: string; p_organization_id: string }
        Returns: boolean
      }
      notification_device_offline_recover: { Args: { p_limit?: number }; Returns: number }
      notification_device_offline_recover_targets: {
        Args: { p_limit?: number }
        Returns: { device_id: string; organization_id: string }[]
      }
      notification_guest_stalled_candidates: {
        Args: { p_limit?: number }
        Returns: {
          conversation_id: string
          incident_key: string
          last_guest_at: string
          organization_id: string
          trigger_minutes: number
        }[]
      }
      notification_channel_enable_event: {
        Args: {
          p_building_ids: string[]
          p_channel_id: string
          p_event_key: string
          p_locale: string | null
          p_organization_id: string
        }
        Returns: boolean
      }
      notification_channel_save_options: {
        Args: {
          p_building_ids: string[]
          p_channel_id: string
          p_locale: string | null
          p_organization_id: string
          p_scoped_event_keys: string[]
        }
        Returns: number
      }
      notification_slack_handoff_refill: {
        Args: { p_limit?: number }
        Returns: { channel_id: string; conversation_id: string | null; id: string; organization_id: string; reason_code: string }[]
      }
      notification_slack_release: { Args: { p_ids: string[] }; Returns: number }
      notification_webhook_claim: {
        Args: { p_lease_seconds?: number; p_limit?: number; p_only?: string | null; p_per_webhook?: number }
        Returns: {
          attempts: number
          channel_id: string
          created_at: string
          event_key: string
          id: string
          include_booking_details: boolean
          lease_token: string
          organization_id: string
          payload: Json
          provider_ref: string
          secret_rotated_at: string | null
          webhook_id: string
        }[]
      }
      notification_webhook_cleanup: { Args: never; Returns: Json }
      notification_webhook_close_open: { Args: { p_channel_id: string; p_error: string }; Returns: number }
      notification_webhook_create: {
        Args: {
          p_display_name: string
          p_include_booking_details?: boolean
          p_organization_id: string
          p_secret_last4?: string | null
          p_service?: string | null
          p_url_host: string
          p_url_last4: string
        }
        Returns: { channel_id: string; provider_ref: string }[]
      }
      notification_webhook_daily_limit: { Args: never; Returns: number }
      notification_webhook_drop_stale_drafts: { Args: { p_organization_id?: string | null }; Returns: number }
      notification_webhook_enqueue: {
        Args: {
          p_channel_id: string
          p_dedupe_key: string
          p_event_key: string
          p_organization_id: string
          p_payload: Json
          p_test?: boolean
        }
        Returns: { delivery_id: string | null; result: string; webhook_id: string | null }[]
      }
      notification_webhook_finish: {
        Args: {
          p_error?: string | null
          p_id: string
          p_lease_token: string
          p_response_code?: number | null
          p_retry_after_seconds?: number | null
        }
        Returns: string
      }
      notification_webhook_recheck: {
        Args: { p_id: string; p_lease_token: string }
        Returns: { include_booking_details: boolean; state: string }[]
      }
      notification_webhook_defer: {
        Args: { p_delay_seconds?: number; p_id: string; p_lease_token: string }
        Returns: string
      }
      notification_webhook_mark_pause_notified: {
        Args: { p_channel_id: string; p_organization_id: string; p_paused_at: string }
        Returns: boolean
      }
      notification_webhook_max_per_org: { Args: never; Returns: number }
      notification_webhook_pending_pause_notices: {
        Args: { p_limit?: number }
        Returns: { channel_id: string; organization_id: string; paused_at: string; paused_reason: string }[]
      }
      notification_webhook_recent_stats: {
        Args: { p_organization_id: string }
        Returns: {
          channel_id: string
          failed_7d: number
          last_failure_at: string | null
          last_failure_code: number | null
          last_failure_error: string | null
          total_7d: number
        }[]
      }
      notification_webhook_release_daily_slot: { Args: { p_organization_id: string }; Returns: undefined }
      notification_webhook_resend: {
        Args: { p_delivery_id: string; p_organization_id: string }
        Returns: { delivery_id: string | null; result: string }[]
      }
      notification_webhook_retry_delay: { Args: { p_failed_attempts: number }; Returns: unknown }
      notification_webhook_set_status: {
        Args: { p_channel_id: string; p_organization_id: string; p_reason?: string | null; p_status: string }
        Returns: string
      }
      notification_webhook_take_daily_slot: { Args: { p_organization_id: string }; Returns: boolean }
      notification_webhook_tick: { Args: never; Returns: string }
      ops_add_operator: {
        Args: { p_email: string }
        Returns: Json
      }
      ops_integration_health: {
        Args: { target_organization_id: string }
        Returns: {
          integration_id: string | null
          last_error_at: string | null
          last_error_code: string | null
          last_success_at: string | null
          last_webhook_at: string | null
          method: string | null
          provider: string
          purpose: string
          status: string
        }[]
      }
      ops_job_health: {
        Args: { target_organization_id: string }
        Returns: {
          failed_24h: number
          job_kind: string
          last_at: string | null
          pending: number
          total_24h: number
        }[]
      }
      ops_list_operator_events: {
        Args: { p_limit?: number }
        Returns: {
          action: string
          actor_name: string | null
          created_at: string
          id: number
          organization_id: string | null
          organization_name: string | null
          organization_slug: string | null
          target_email: string | null
          target_name: string | null
        }[]
      }
      ops_list_my_access_grants: {
        Args: never
        Returns: {
          decided_at: string | null
          decision_note: string | null
          display_status: string
          duration_hours: number
          expires_at: string | null
          grant_id: string
          organization_id: string
          organization_name: string
          reason: string
          requested_at: string
          revoked_at: string | null
          status: string
        }[]
      }
      ops_list_operators: {
        Args: never
        Returns: {
          added_at: string
          email: string | null
          is_self: boolean
          name: string | null
          user_id: string
        }[]
      }
      ops_organizations_overview: {
        Args: never
        Returns: {
          active_member_count: number
          country_code: string
          created_at: string
          currency_code: string
          name: string
          organization_id: string
          status: string
          timezone: string
        }[]
      }
      ops_delete_empty_organization: {
        Args: { p_org: string }
        Returns: string
      }
      organization_file_purge_pending: {
        Args: { p_limit?: number }
        Returns: { organization_id: string }[]
      }
      ops_remove_operator: {
        Args: { p_user_id: string }
        Returns: Json
      }
      ops_set_organization_feature: {
        Args: { p_enabled: boolean; p_feature: string; p_org: string }
        Returns: string
      }
      ops_set_organization_locale: {
        Args: { p_currency: string; p_org: string; p_timezone: string }
        Returns: string
      }
      ops_usage_counts: {
        Args: { target_organization_id: string }
        Returns: { metric: string; value: number }[]
      }
      org_support_access_grants: {
        Args: { p_org: string }
        Returns: {
          decided_at: string | null
          decided_by_name: string | null
          decision_note: string | null
          display_status: string
          duration_hours: number
          expires_at: string | null
          grant_id: string
          operator_name: string | null
          reason: string
          requested_at: string
          revoked_at: string | null
          status: string
        }[]
      }
      payroll_bank_confirm: {
        Args: { p_org: string; p_user: string; p_actor: string; p_expect: Json }
        Returns: Database["public"]["Tables"]["member_bank_accounts"]["Row"][]
      }
      payroll_bank_save: {
        Args: { p_org: string; p_user: string; p_actor: string; p_account: Json; p_pending: boolean; p_history: Json }
        Returns: Database["public"]["Tables"]["member_bank_accounts"]["Row"][]
      }
      payroll_month_inputs_version: {
        Args: { p_org: string; p_month: string }
        Returns: string
      }
      payroll_request_approval: {
        Args: {
          p_org: string
          p_month: string
          p_actor: string
          p_inputs_version: string
          p_status: string
          p_snapshot: Json
          p_requested_at: string
          p_senmu_approver: string | null
          p_president_approver: string | null
        }
        Returns: string
      }
      payroll_round_rollback: {
        Args: { p_org: string; p_month: string; p_from: string; p_to: string; p_actor?: string | null }
        Returns: string
      }
      payroll_set_payment_check: {
        Args: { p_org: string; p_month: string; p_user: string; p_kind: string; p_on: boolean; p_actor: string }
        Returns: string
      }
      payroll_write_month_inputs: {
        Args: { p_org: string; p_month: string; p_actor: string; p_rows: Json }
        Returns: Database["public"]["Tables"]["payroll_month_inputs"]["Row"][]
      }
      platform_access_organization_ids: { Args: never; Returns: string[] }
      platform_notice_text_ok: {
        Args: { max_len: number; value: string }
        Returns: boolean
      }
      // 0-G G3 — 비상 접근(202612100101 · 0106) · 운영용 함수(0104).
      promote_staff_id_document: {
        Args: {
          p_document_id: string
          p_organization_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      prune_beds24_webhook_events: {
        Args: {
          p_batch?: number
          p_keep_days?: number
          p_raw_days?: number
        }
        Returns: Json
      }
      purge_expired_activity_logs: {
        Args: { p_batch?: number }
        Returns: Json
      }
      reveal_access_codes: {
        Args: {
          p_actor: string | null
          p_building_id?: string | null
          p_code_ids: string[]
          p_conversation_id?: string | null
          p_organization_id: string
          p_reason: "staff_view" | "ai_fill" | "staff_duty" | "staff_calendar" | "staff_conversation"
        }
        Returns: { code_id: string; secret: string }[]
      }
      read_org_secret: {
        Args: { p_organization_id: string; p_purpose: string }
        Returns: string | null
      }
      read_profile: {
        Args: { target_user_id?: string }
        Returns: Database["public"]["Tables"]["profiles"]["Row"][]
      }
      record_staff_id_ocr_read: {
        Args: {
          p_organization_id: string
          p_user_id: string
          p_document_id: string
          p_consent_version: string
          p_locale: string
          p_since: string
          p_user_limit: number
          p_org_limit: number
        }
        Returns: boolean
      }
      recruit_save_review_note: {
        Args: { p_expected: string | null; p_id: string; p_note: string | null; p_organization_id: string }
        Returns: string
      }
      redact_activity_log_subject: {
        Args: {
          p_organization_id: string
          p_subject: string
          p_actor_user_id?: string | null
        }
        Returns: number
      }
      /** 예전 기록 불러오기(202612070701) — service_role 만. 넣은 줄 수. */
      reopen_attendance_month_atomic: {
        Args: {
          p_actor_user_id: string
          p_organization_id: string
          p_reason: string
          p_snapshot_id: string
          p_target_month: string
          p_user_id: string
        }
        Returns: boolean
      }
      request_image_folder_open: {
        Args: { p_folder: string }
        Returns: boolean
      }
      request_image_owners: {
        Args: { p_names: string[] }
        Returns: { name: string; owner_id: string | null }[]
      }
      request_platform_access: {
        Args: { access_reason: string; p_duration_hours?: number; target_organization_id: string }
        Returns: string
      }
      revoke_platform_access: { Args: { grant_id: string }; Returns: string }
      set_annual_leave_baseline_atomic: {
        Args: {
          p_allow_overwrite?: boolean
          p_base_amount: number
          p_baseline_date: string
          p_bonus_amount: number
          p_hire_date: string
          p_organization_id: string
          p_user_id: string
        }
        Returns: string
      }
      set_attendance_history_atomic: {
        Args: {
          p_actor_user_id: string
          p_effective_from: string
          p_employment_type?: string
          p_hourly_rate?: number
          p_kind: string
          p_note?: string
          p_organization_id: string
          p_user_id: string
        }
        Returns: string
      }
      set_invite_code_active: {
        Args: {
          p_active: boolean
          p_actor_user_id: string
          p_invite_code_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      take_auth_attempt: {
        Args: {
          p_action: string
          p_email_hash: string | null
          p_email_limit: number
          p_ip_hash: string | null
          p_ip_limit: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      take_rate_limit: {
        Args: {
          p_action: string
          p_ip_hash: string | null
          p_ip_limit: number
          p_key_hash: string | null
          p_key_kind: string
          p_key_limit: number
          p_record?: boolean
          p_window_seconds: number
        }
        Returns: number
      }
      task_report_tick_if_needed: { Args: never; Returns: string }
      task_report_tick_token_ok: { Args: { p_token: string }; Returns: boolean }
      team_default_name: {
        Args: { p_kind: Database["public"]["Enums"]["team_kind"] }
        Returns: string
      }
      tier_change_allowed: {
        Args: {
          p_actor_rank: Database["public"]["Enums"]["org_tier"]
          p_from: Database["public"]["Enums"]["org_tier"]
          p_to: Database["public"]["Enums"]["org_tier"]
        }
        Returns: boolean
      }
      translation_usage_since: {
        Args: { p_since: string }
        Returns: number
      }
      translation_usage_since_org: {
        Args: { p_organization_id: string; p_since: string }
        Returns: number
      }
      update_staff_suggestion: {
        Args: {
          p_author: string
          p_body: string
          p_category: string
          p_id: string
          p_image_urls: string[]
          p_org: string
          p_property_id: string
          p_property_name: string
          p_recipient: string
          p_reference_ids: string[]
          p_room_id: string
          p_room_label: string
          p_title: string
        }
        Returns: string[]
      }
      upsert_room_daily_rates_if_newer: {
        Args: { p_rows: Json }
        Returns: { written_room_id: string; written_stay_date: string }[]
      }
      write_access_code: {
        Args: {
          p_actor: string
          p_building_id: string
          p_kind: "entry" | "wifi_name" | "wifi_password"
          p_organization_id: string
          p_room_id: string | null
          p_secret: string
        }
        Returns: string
      }
      write_org_secret: {
        Args: { p_organization_id: string; p_purpose: string; p_secret: string; p_last4: string | null; p_actor: string | null }
        Returns: string
      }
      yura_conversation_search: {
        Args: { p_limit?: number; p_organization_id: string; p_query: string }
        Returns: {
          archived_at: string | null
          conversation_id: string
          favorited_at: string | null
          last_message_at: string
          matched_message_id: string | null
          snippet: string | null
          title: string
          title_hit: boolean
        }[]
      }
      yura_cleanup_orphans: {
        Args: { p_days?: number; p_now?: string }
        Returns: Json
      }
      yura_memory_forget: {
        Args: {
          p_memory_id: string
          p_organization_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      yura_memory_search: {
        Args: {
          p_embedding: string
          p_exclude_conversation_id?: string
          p_limit?: number
          p_organization_id: string
          p_user_id: string
        }
        Returns: {
          conversation_id: string
          created_at: string
          memory_id: string
          similarity: number
          summary: string
        }[]
      }
      yura_memory_upsert: {
        Args: {
          p_conversation_id: string
          p_covers_until: string
          p_embed_model: string | null
          p_embedding: string | null
          p_expected_cleared_at: string | null
          p_organization_id: string
          p_summary: string
          p_user_id: string
        }
        Returns: boolean
      }
      yura_proposal_claim: {
        Args: { p_action: string; p_hash: string; p_id: string; p_org: string; p_user: string }
        Returns: Json
      }
      yura_proposal_elsewhere: {
        Args: { p_id: string; p_org: string; p_user: string }
        Returns: boolean
      }
      yura_proposal_finish: {
        Args: { p_id: string; p_org: string; p_reason: string | null; p_result: Json; p_status: string; p_undo: Json; p_user: string }
        Returns: Json
      }
      yura_proposal_replace: {
        Args: { p_id: string; p_kind: string; p_org: string; p_proposal: Json; p_user: string }
        Returns: Json
      }
      yura_run_reserve: {
        Args: {
          p_day_start: string
          p_kind: string
          p_org_cap_micro_usd: number
          p_organization_id: string
          p_platform_cap_micro_usd: number
          p_reserve_micro_usd: number
          p_since: string
          p_user_id: string
        }
        Returns: Json
      }
      yura_turn_with_proposal: {
        Args: {
          p_ai_run: string | null
          p_answer: string
          p_context: Json
          p_conversation: string
          p_evidence: Json
          p_org: string
          p_proposal: Json
          p_question: string
          p_user: string
        }
        Returns: Json
      }
    }
    Enums: {
      announcement_status: "draft" | "published" | "archived"
      announcement_target_scope: "everyone" | "roles"
      app_language: "ko" | "ja" | "en"
      cleaning_status: "in_progress" | "completed" | "cancelled"
      job_application_status: "pending" | "screening" | "interview"
      lost_item_category:
        | "electronics"
        | "wallet"
        | "accessory"
        | "clothing"
        | "document"
        | "bag"
        | "umbrella"
        | "toiletry"
        | "other"
      lost_item_status:
        | "registered"
        | "stored"
        | "disposal_scheduled"
        | "disposed"
        | "returned"
      lost_return_method: "delivery" | "pickup"
      maintenance_category:
        | "electric"
        | "water"
        | "air_conditioning_heating"
        | "wifi"
        | "furniture"
        | "appliance"
        | "cleaning_condition"
        | "supplies"
        | "damage"
        | "other"
      maintenance_priority: "low" | "normal" | "high" | "urgent"
      maintenance_status: "open" | "in_progress" | "closed" | "cancelled"
      membership_status: "invited" | "active" | "suspended" | "removed"
      notification_type:
        | "order_processed"
        | "task_shared"
        | "task_updated"
        | "task_completed"
        | "task_due_soon"
        | "task_overdue"
        | "project_shared"
        | "suggestion_activity"
        | "attendance_activity"
        | "board_activity"
        | "announcement_activity"
        | "bug_report_activity"
        | "id_document_expiring"
        | "checkin_staff_call"
        | "checkin_call_missed"
        | "checkin_staff_check"
        | "maintenance_urgent"
        | "notification_summary"
        | "leave_activity"
        | "order_activity"
        | "staff_document_activity"
        | "board_report"
        | "lost_item_activity"
        | "payroll_activity"
        | "integration_activity"
        | "platform_access_activity"
        | "guest_message_activity"
        | "checkin_device_activity"
        | "reservation_activity"
        | "cleaning_activity"
      order_request_status:
        | "requested"
        | "approved"
        | "ordered"
        | "received"
        | "closed"
      order_request_urgency: "normal" | "high"
      organization_role:
        | "owner"
        | "office_admin"
        | "cs_staff"
        | "field_manager"
        | "staff"
        | "part_time_staff"
        | "senior_managing_director"
      org_tier: "admin" | "manager" | "staff"
      organization_status: "active" | "suspended" | "archived"
      platform_role: "developer_super_admin"
      profile_gender: "female" | "male"
      property_status: "active" | "inactive" | "under_construction" | "archived"
      property_type:
        | "standalone"
        | "multi_room_building"
        | "hotel"
        | "apartment"
        | "house"
      reservation_status:
        | "confirmed"
        | "checked_in"
        | "checked_out"
        | "cancelled"
        | "no_show"
      room_status: "active" | "inactive" | "under_construction"
      team_kind: "field" | "office"
      theme_preference: "system" | "light" | "dark"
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
    Enums: {
      announcement_status: ["draft", "published", "archived"],
      announcement_target_scope: ["everyone", "roles"],
      app_language: ["ko", "ja", "en"],
      cleaning_status: ["in_progress", "completed", "cancelled"],
      job_application_status: ["pending", "screening", "interview"],
      lost_item_category: [
        "electronics",
        "wallet",
        "accessory",
        "clothing",
        "document",
        "bag",
        "umbrella",
        "toiletry",
        "other",
      ],
      lost_item_status: [
        "registered",
        "stored",
        "disposal_scheduled",
        "disposed",
        "returned",
      ],
      lost_return_method: ["delivery", "pickup"],
      maintenance_category: [
        "electric",
        "water",
        "air_conditioning_heating",
        "wifi",
        "furniture",
        "appliance",
        "cleaning_condition",
        "supplies",
        "damage",
        "other",
      ],
      maintenance_priority: ["low", "normal", "high", "urgent"],
      maintenance_status: ["open", "in_progress", "closed", "cancelled"],
      membership_status: ["invited", "active", "suspended", "removed"],
      notification_type: [
        "order_processed",
        "task_shared",
        "task_updated",
        "task_completed",
        "task_due_soon",
        "task_overdue",
        "project_shared",
        "suggestion_activity",
        "attendance_activity",
        "board_activity",
        "announcement_activity",
        "bug_report_activity",
        "id_document_expiring",
        "checkin_staff_call",
        "checkin_call_missed",
        "checkin_staff_check",
        "maintenance_urgent",
        "notification_summary",
        "leave_activity",
        "order_activity",
        "staff_document_activity",
        "board_report",
        "lost_item_activity",
        "payroll_activity",
        "integration_activity",
        "platform_access_activity",
        "guest_message_activity",
        "checkin_device_activity",
        "reservation_activity",
        "cleaning_activity",
      ],
      order_request_status: [
        "requested",
        "approved",
        "ordered",
        "received",
        "closed",
      ],
      order_request_urgency: ["normal", "high"],
      organization_role: [
        "owner",
        "office_admin",
        "cs_staff",
        "field_manager",
        "staff",
        "part_time_staff",
        "senior_managing_director",
      ],
      org_tier: ["admin", "manager", "staff"],
      organization_status: ["active", "suspended", "archived"],
      platform_role: ["developer_super_admin"],
      profile_gender: ["female", "male"],
      property_status: ["active", "inactive", "under_construction", "archived"],
      property_type: [
        "standalone",
        "multi_room_building",
        "hotel",
        "apartment",
        "house",
      ],
      reservation_status: [
        "confirmed",
        "checked_in",
        "checked_out",
        "cancelled",
        "no_show",
      ],
      room_status: ["active", "inactive", "under_construction"],
      team_kind: ["field", "office"],
      theme_preference: ["system", "light", "dark"],
    },
  },
} as const
