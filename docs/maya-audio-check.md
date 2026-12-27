# Find out why a test call sounds bad

This check tells a dropped microphone from a choppy connection, and both from late sound on speakers, a wired headset or Bluetooth. You paste it into the browser during a test call. It reads counters the browser already keeps. It changes no setting, saves and sends nothing, and is gone when you reload the page.

It shows only the lines below, never sound, words, device names or network addresses. Do not use the browser's own `webrtc-internals` page or share its file: that has all of them.

## Run it

A call uses paid voice credits, so ask Savar first. Use a test family, never a real child. You need Chrome or Edge on a computer. For an Android phone, connect it by USB and open `chrome://inspect` on the computer. An iPhone or iPad needs a Mac.

1. Copy the check on Windows (on a Mac, use `pbcopy` in place of `clip`):

   ```sh
   node scripts/maya-audio-check.mjs | clip
   ```

2. Open the call page. **Before you start the call**, press F12, open Console, paste and press Enter. If the browser refuses, type `allow pasting` first. It says "Ready".
3. Start the call. Count out loud without stopping and run this. It takes 20 seconds:

   ```js
   await audioCheck("speakers", "me")
   ```

4. Ask Maya for a long explanation. Stay silent while she talks and run:

   ```js
   await audioCheck("speakers", "maya")
   ```

5. Hang up and reload. Repeat from step 2 with `"wired"`, then `"bluetooth"`. Connect each headset before the call and check that the computer uses it for both the microphone and the sound.
6. Last, run step 3 again and unplug or switch off the headset halfway. That part should say `unknown`, and later parts should say `ok`. If the microphone stays `dropped`, it did not move to the other device.

## Read it

Each run has four parts of 5 seconds. Trust a result that shows in two parts or more.

| Line | Result | Meaning |
|---|---|---|
| microphone | `dropped` | The browser got no sound, or pure silence while you talked. Check mute, the plug and the chosen microphone. |
| microphone | `soft` | It works, but the sound is very quiet. It cannot tell a soft voice from room noise. |
| sending | `choppy` or `stopped` | Your sound is lost on its way out. This is the connection. |
| receiving | `choppy` | Maya's sound has holes that the browser filled in. This is the connection. |
| playback | `delayed` | Her sound waits 0.3 seconds or more. "Waiting for the line" is the connection. "In the device" is the speaker or headset. |
| playback | `gaps` | The sound arrived, but the device did not play all of it. |
| any | `unknown` | A number is missing, a track restarted, a device changed or too little was said. It is not a pass. One missing report on `sending` is normal. |

## What it cannot show

- **Bluetooth delay after the browser.** The headset can add more than "in the device" says. If all lines are `ok` but Maya sounds late only on Bluetooth, suspect the headset.
- **What a person hears.** `ok` with no sound means the volume or the chosen speaker is wrong.
- **What Maya heard or understood,** and any fault past the first server. A wrong answer with every line `ok` is not a sound problem this check can find.
- **Short faults.** Less than a few seconds can hide in a part.
- **A changed default speaker.** It sees a device come or go, not a switch between two that stay connected.
- **Safari and Firefox.** They were not tried. A number they leave out shows as `unknown`.

The limits (0.3 seconds, 5% lost, 3% filled in) are starting guesses, not measured on real devices.

## Check it without a call

```sh
node --test scripts/maya-audio-check.test.mjs
```

This runs the same pasted text on made-up numbers. It uses no browser, network or microphone.
