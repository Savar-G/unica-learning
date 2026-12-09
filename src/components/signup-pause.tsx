import Link from "next/link";
import { Logo, UnicaRoot } from "@/ds/basics";

/* The confirmation is the end of signup while onboarding is paused. */
export function SignupPause({ discountSaved = false }: { discountSaved?: boolean }) {
  return (
    <UnicaRoot className="signup-pause">
      <header className="nav">
        <div className="in">
          <Logo href="/" />
          <Link className="support-back" href="/" prefetch={false}>Back to home</Link>
        </div>
      </header>
      <main id="main">
        <section aria-labelledby="signup-pause-title">
          <span className="signup-pause-icon" aria-hidden="true" />
          <h1 id="signup-pause-title">You’re on the waitlist</h1>
          <p>Thanks for signing up. We’ll email you when the free math assessment is ready.</p>
          {discountSaved && <p className="signup-discount">Your St. Matthew&apos;s discount is saved: 50% off your first month.</p>}
        </section>
      </main>
    </UnicaRoot>
  );
}
