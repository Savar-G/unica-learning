---
name: qa
description: Use for desktop and mobile walkthroughs of new user-facing features, redesigns and changes to user flows or behaviour in Unica Learning.
---

# Browser walkthrough

Use the available browser to exercise the changed flow with synthetic data. Follow the [local setup](../../../README.md#local-setup). A local URL can still reach production. Confirm the test backend and any email or payment fixtures before signing in or submitting data. If the environment is unsafe, limit the check to safe screens and report what remains unverified.

1. Start the app with `npm run dev` and open the local URL it prints. Use a clean browser session for each viewport. Record the route, starting state and viewport size.
2. On desktop and mobile (for example 1440 × 900 and 390 × 844), enter through the normal UI and complete the changed task. Check the visible result and any state that should survive a reload.
3. Try a relevant failure, such as missing input. Confirm the user can recover without losing work or creating a duplicate. Check for clipped text, horizontal overflow and inaccessible controls. Try keyboard navigation on desktop and touch controls on mobile.
4. Share the steps, expected and observed outcomes, and screenshots or a recording when available. Omit secrets and personal data. Identify any blocked steps and close sessions you started.

Get explicit human approval of the walkthrough before merging. If the flow changes after approval, show the affected steps again.
