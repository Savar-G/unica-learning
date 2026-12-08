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
          <h1 id="signup-pause-title">Thanks for signing up!</h1>
          <p>We&apos;re revamping our workbooks to give your child the best learning we can. We&apos;ll be back in 2 to 3 weeks, and we&apos;ll message you as soon as we&apos;re live.</p>
          {discountSaved && <p className="signup-discount">Your St. Matthew&apos;s discount is saved: 50% off your first month.</p>}
        </section>
      </main>
    </UnicaRoot>
  );
}
