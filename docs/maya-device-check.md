# Check Maya on phones and tablets

**No real phone or tablet has been checked yet.** Fill in the table at the end when one has.

## What runs without a device

```sh
npm run voice:test -- src/device
```

This plays made-up sound through the real worker code for a live call: the microphone, the turn taking, the line that reopens and the lesson. It covers pauses inside a number, soft and far voices, an echoey room, Maya's own echo, a TV, a sibling, cutting in, sound that comes in bursts, lost sound, and a line that breaks or freezes. It uses no network, no paid service and no recording of a child.

**It does not test speech recognition.** Each word is a tone, and a pretend voice service turns the tones it receives into text we wrote. It drops a word when too little of it arrives, but its limits are ours, not GPT-Live's. It also does not test a browser, a microphone, a speaker or the phone's own echo and noise removal.

## What the pretend calls showed

These need an ear on a real device:

- A soft voice may not stop Maya. At a quarter of normal loudness she paused for only 0.2 seconds. At a tenth she did not pause. The words still arrived.
- If a device does not remove her echo, Maya cuts herself off again and again. The child heard about 3 of 8 seconds.
- If "sixty" is lost from "sixty six", the lesson hears "it's six". It gives no credit, and a repeat fixes it. We do not know what Maya would say to the 6.
- A sibling's answer counts as the child's, because nothing tells voices apart.

## Check a real device

A call uses paid voice credits, so ask Savar first. Use a test family, never a real child, and do not record the room.

1. Make the sound files. This uses the computer's own voice on Windows or macOS and saves them in `traces/maya-live/device-clips`, which git ignores:

   ```sh
   node worker/maya-voice/device/make-clips.mjs
   ```

   It is an adult computer voice at a higher pitch, not a child.
2. Put the device flat on a table, 30 cm from the computer's speaker, with its volume at half. Write down the device, its system and the browser.
3. Start a test call on 27 + 39. Play `01-plain.wav` and set the computer's volume so that Maya hears 66. Leave it there for every other file.
4. Start a new call for each file, because Maya remembers a solved question. Wait until she asks for the answer, then play the file. For `09-cut-in.wav`, play it while she is talking. The command prints what to look for in each one.
5. Do these by hand, with your own voice:
   - **Echo:** turn the device to full volume and stay silent while Maya talks. She should finish her sentences.
   - **Bad Wi-Fi:** say "it's sixty six" and turn on flight mode halfway for 5 seconds. Maya should come back and know the answer.
   - **Interruption:** take a phone call or lock the screen for 5 seconds, then go on.
   - **Headphones:** plug them in or take them out during a call. Both sides should still hear each other.
6. Close the call and any admin page. Read the call on its admin page and compare the text with what was played.

**It passes** when Maya never counts a wrong number as the answer, stops within half a second when cut off, and comes back after each break. Play a file that fails twice more and write down how many of the three failed.

| Date | Device and system | Browser | Files that failed | Echo | Bad Wi-Fi | Interruption | Headphones |
|---|---|---|---|---|---|---|---|
| Not run | iPhone | Safari | | | | | |
| Not run | iPad | Safari | | | | | |
| Not run | Android phone | Chrome | | | | | |
| Not run | Android tablet | Chrome | | | | | |
