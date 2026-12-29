# Release Maya's voice worker without breaking a lesson

The worker is the program on LiveKit that runs voice calls. Practise these steps with a test family before a release that matters. Get approval before you deploy or change a setting.

## Before

1. Open **Admin > Calls** once and turn on **Show test families**. Calls in progress say **Live**. A call whose worker died can also say **Live** for up to about 30 minutes. Don't leave the page open.
2. If you can, wait until no call is live. A call lasts 10 minutes at most.
3. Run `lk agent status` in the deploy folder and write down the current version and the git commit it was built from. You need them to go back.

## Release

1. Deploy the new worker. The old one should stop taking calls and finish the ones it has. It gets up to 60 minutes, so don't stop it yourself.
2. Start one **new** test call at once. The worker checks its voice settings only when a call arrives. Find the call's id in `lk agent logs` and check that the new version runs it.
3. Check that calls that were already live end normally, not as a technical problem.

## Roll back

| Problem | Do this | What happens to calls in progress |
|---|---|---|
| The live voice is bad | First make sure that `MAYA_STT` on the worker is `inference` or `assemblyai`, with its key and privacy approval. If it is missing or `fake`, the old voice cannot hear the child. Then set `MAYA_VOICE_ENGINE=classic`. Leave `MAYA_TTS=inference`. | They stay on the live voice, even if a new worker picks them up. New calls use the old voice. |
| The new version is bad, paid LiveKit plan | `lk agent rollback`. It puts the earlier version back without a new build. | The bad version should finish the calls it has. |
| The new version is bad, free (Build) plan | `lk agent rollback` is not available. Stage the last good commit with `npm run voice:stage -- --ref <commit>`, then run `lk agent deploy` in the folder it names. Allow time for the build. | The same. |

- After either way back, check the version with `lk agent status`. LiveKit explains both in [Deployment management](https://docs.livekit.io/deploy/agents/managing-deployments/).
- If `MAYA_TTS` is left out or blank, it means `fake`. That is a valid voice service, like `inworld`. With either one, and all other settings valid, a new worker cannot run a call that began on the live voice. It waits 15 seconds. If the call changed in that time, its old worker is still running it, and the new worker leaves it alone. If nothing changed, the new worker ends the call as a technical problem. Words nobody checked are flagged for a person to read, and unchecked math is listed on the call's admin page.
- If a setting is not valid, such as a typing mistake in `MAYA_TTS`, or the chosen service's key, voice id or privacy approval is missing, the worker turns every call away. If a dead worker left words nobody checked and the call has no safety flag yet, it first waits 15 seconds. If nothing has changed the call by then, it flags the call and emails the team, but never ends it. The regular clean-up ends the call, usually 15 to 30 minutes after it began, unless a worker with working settings takes it over first. If the worker cannot read or change the saved call, or never gets it, only the clean-up flags it.
- If the logs say "the speech-to-text or voice is not set up" or "the live voice is not set up", go back or correct the setting at once. Then open **Admin > Calls** and read each call that was live. Don't wait for an email.
- A call that began on the old voice stays on it when you go forward again.
- A version from before this page does not do this: it can move a live call to the old voice and drop its unfinished checks. Wait until no call is live before you go back to one.
- Don't restart a call by hand or edit its record. A new worker with working settings takes over from what was saved, and the old one can then no longer change the lesson. It can still add a safety flag.

## After

Open each call that was live during the release and check:

- The conversation has no gap where the worker changed, and the call ended once.
- A worrying line has a safety flag.
- The call minutes match the real length of the call. If two workers overlapped, LiveKit can bill both for those seconds. The child's minutes count them once.

## What is tested, and what is not

`npm run voice:test` runs the worker's own code with pretend voices and saved data in memory. `release.test.ts` covers a worker that is killed, or still running, while a worker with other or broken settings takes over its call.

Only a real release can show these:

- LiveKit Cloud lets the old version finish its calls, and for how long.
- LiveKit Cloud sends a new worker to a room whose worker died, and how long the child waits.
- New calls go only to the new version, and how a rollback, a redeploy and a settings change treat calls in progress.
- What the child hears when the worker changes.
- What LiveKit and the voice providers bill when two workers overlap.
- An older version reading a call saved by a newer one.
