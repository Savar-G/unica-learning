# Look for clues when a test call sounds bad

This temporary check shows where to look first: the microphone, the connection or playback. It reads counters the browser already keeps. One counter never proves the cause.

It shows only the lines below, never sound, words, device names or network addresses. Do not use the browser's own `webrtc-internals` page or share its file: that has all of them.

## Where you may use it

- Only in a separate test tab, signed in as a test user, with no other call open. Start the call from that test user's desk only, never from an admin page. Never in a real family's account or a tab you use for anything else.
- Only on a made-up call that Savar approved first. Calls use paid voice credits.
- If the browser warns about pasting or blocks it, stop. Do not get around the warning. Tell Savar the check could not run.

## What it does to the tab

- It wraps one browser function, `RTCPeerConnection.prototype.setLocalDescription`, which every call uses to connect. The wrapper keeps a reference to the call's connection in the tab's memory, then runs the original function with the same input and returns its answer.
- It listens for devices being added or removed, and adds one function, `audioCheck`.
- It has no telemetry. It sends nothing and saves nothing, and the result shows only in the Console. It does not turn off anything the page itself records.
- Reload the tab to remove it all and get the original function back. Always reload when you finish.

## Run it

You need Chrome or Edge on a computer.

1. Copy the check on Windows (on a Mac, use `pbcopy` in place of `clip`):

   ```sh
   node scripts/maya-audio-check.mjs | clip
   ```

2. In the test tab, open the test user's desk. **Before you press "Call Maya"**, press F12, open Console, paste and press Enter. That button opens the microphone check, and the desk may already connect the call behind it. "Ready" only means the check is on. It has not tested anything.

   If you pasted too late, do not trust the result, even if it says "Ready". Press "Not now", or stop the call if it started. Then reload and repeat this step.
3. Press "Call Maya", then "Start the call". Count out loud without stopping and run this. It takes about 20 seconds, or longer if the browser slows the tab down, so keep the tab in front:

   ```js
   await audioCheck("speakers", "me")
   ```

4. Ask Maya for a long explanation. Stay silent while she talks and run:

   ```js
   await audioCheck("speakers", "maya")
   ```

5. Hang up and reload. To compare a headset, connect it before you press "Call Maya" and repeat from step 2 with `"wired"` or `"bluetooth"`. Reload again at the end.

## Read it

Each run has four parts of about 5 seconds. The times shown are the real ones, and each part is judged by its real length. If a part is much longer, run it again with the tab in front. Look for a result that shows in two parts or more, then confirm it another way.

| Line | Result | Meaning |
|---|---|---|
| microphone | `dropped` | The browser got no sound, or pure silence while you talked. The microphone may just be muted. Check that first, then the plug and the chosen microphone. |
| microphone | `soft` | The sound is very quiet. It cannot tell a soft voice from room noise. |
| sending | `choppy` or `stopped` | Some or all of your sound did not get out. The connection is one possible reason. |
| receiving | `choppy` | The browser filled holes in Maya's sound. The connection is one possible reason. |
| playback | `delayed` | Two waits add up to 0.3 seconds or more: before playing ("waiting for the line") and while playing ("in the device"). The second is the browser's own estimate. |
| playback | `gaps` | The browser put filler into 3% or more of what it played. |
| any | `unknown` | A number is missing or cannot be true, a track restarted, more than one track may be active, a device changed or too little was said. It is not a pass. One missing report on `sending` is normal. The next part's loss is then unknown too, but `stopped` can still show. |

## What it cannot show

- **The cause.** Different faults can move the same counter.
- **What reached the headset or a person's ears.** The counters stop inside the browser. `ok` does not mean anyone heard it, and Bluetooth can add delay they never see.
- **What Maya heard or understood,** and any fault past the first server.
- **Short faults.** Less than a few seconds can hide in a part, and more can hide in a longer one.
- **A changed default speaker.** It sees a device come or go, not a switch between two that stay connected.
- **Safari and Firefox.** They were not tried. A number they leave out shows as `unknown`.

The limits (0.3 seconds, 5% lost, 3% filled in, and over 10 seconds of waiting counted as impossible) are starting guesses, not measured on real devices.

## Check it without a call

```sh
node --test scripts/maya-audio-check.test.mjs
```

This runs the same pasted text on made-up numbers. It uses no browser, network or microphone.
