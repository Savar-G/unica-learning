/* The confirmation is the end of signup while onboarding is paused. */
export function SignupPause() {
  return (
    <main className="signup-pause" data-look="warm">
      <section aria-labelledby="signup-pause-title">
        <span className="signup-pause-icon" aria-hidden="true" />
        <h1 id="signup-pause-title">Thanks for signing up!</h1>
        <p>We&apos;re revamping our workbooks and will be back in 2 to 3 weeks. We&apos;ll message you as soon as we&apos;re live.</p>
      </section>
    </main>
  );
}
