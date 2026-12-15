// The join RPC stores lowercased, trimmed email addresses. Pick the latest eligible grade for each address.
export async function pendingTestOpenRecipients(db) {
  const { rows } = await db.query(`
    select distinct on (email) email, grade
      from public.assessment_waitlist as waitlist
      where grade in (7, 8)
        and not exists (
          select 1 from public.assessment_waitlist_open_email_claims
          where recipient_hash = encode(sha256(convert_to(waitlist.email, 'UTF8')), 'hex')
        )
      order by email, created_at desc, grade desc
  `);
  return rows;
}

export function testOpenLedger(db) {
  return {
    async claim({ email, grade }) {
      // Recheck still on the list at claim time. The unique key serializes claims across overlapping runs.
      const { rows } = await db.query(`
        insert into public.assessment_waitlist_open_email_claims (recipient_hash)
          select encode(sha256(convert_to(email, 'UTF8')), 'hex')
          from public.assessment_waitlist where email = $1 and grade = $2 and grade in (7, 8)
        on conflict do nothing returning recipient_hash
      `, [email, grade]);
      return rows[0]?.recipient_hash ?? null;
    },
    async sent(hash, providerId) {
      await db.query(`update public.assessment_waitlist_open_email_claims set provider_email_id = $2 where recipient_hash = $1`, [hash, providerId]);
    },
    async refused(hash) {
      await db.query(`delete from public.assessment_waitlist_open_email_claims where recipient_hash = $1`, [hash]);
    },
    async unknown() {
      // Keep the claim. A timeout or process exit may still have delivered the email.
    },
  };
}
