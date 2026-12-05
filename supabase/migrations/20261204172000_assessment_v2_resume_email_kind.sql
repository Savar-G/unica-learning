-- The "email me a link to finish later" email of the new placement test (UNI-317, D-348). The visitor types an email
-- address; the server sends the link once and keeps no address: the send log row of this kind holds only the kind, the
-- time, the outcome and Resend's id (src/lib/email-send-kinds.ts, SECRET_SEND_KINDS). Additive: both checks keep every
-- existing kind and add 'assessment_v2_resume_link'.
alter table public.email_sends drop constraint email_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check check (kind in (
  'signup_welcome', 'phone_welcome', 'sign_in_link', 'family_delete_code', 'child_delete_code', 'waitlist_note',
  'scan_link', 'plan_start', 'referral_reward', 'assessment_v2_resume_link',
  'contact_message', 'waitlist_alert', 'card_link_alert', 'report_failure_alert', 'report_retry_alert',
  'plan_start_alert', 'plan_cancel_alert', 'plan_cancelled_alert', 'family_delete_alert', 'maya_safety_alert',
  'maya_spend_alert', 'scan_team_daily', 'team_digest'
));

-- Secret kinds keep the kind, the time, the family, the outcome and Resend's id only: no address, subject or copy.
alter table public.email_sends drop constraint email_sends_check1;
alter table public.email_sends add constraint email_sends_check1 check (
  kind not in ('sign_in_link', 'phone_welcome', 'family_delete_code', 'child_delete_code', 'contact_message', 'assessment_v2_resume_link')
  or (text_body is null and html_body is null and subject is null and to_address is null and reply_to is null and child_id is null)
);
