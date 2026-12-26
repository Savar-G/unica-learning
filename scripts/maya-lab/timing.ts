type Span = { start: number; end: number; voiced: number; queued: number };
type Mark = { at: number; label: string };
type Speaker = "mic" | "maya";

export class LessonPlayout {
  private lastSoundEnd = -Infinity;
  private lead = 0.055;

  schedule(samples: Int16Array, rate: number, arrived: number, next: number) {
    const late = arrived - next;
    const continuous = next > 0 && next - this.lastSoundEnd < 0.012 && late < 0.35;
    const start = late <= -0.003 ? next : arrived + (continuous ? 0.008 : this.lead);
    const pcm = this.prepare(samples, rate, start);
    if (!pcm.length) return;
    const gapMs =
      continuous && late > 0 && pcm.subarray(0, Math.ceil(rate * 0.012)).some((sample) => Math.abs(sample) > 110)
        ? Math.round(late * 1000)
        : 0;
    if (gapMs) this.lead = Math.min(0.1, this.lead + 0.015);
    return { pcm, start, gapMs };
  }

  prepare(samples: Int16Array, rate: number, scheduled: number) {
    const preserve = Math.max(0, Math.round((this.lastSoundEnd + 0.15 - scheduled) * rate));
    let first = 0;
    while (first < samples.length && Math.abs(samples[first]) <= 12) first++;
    if (first === samples.length) return samples.subarray(0, preserve);
    let end = samples.length;
    while (end > first && Math.abs(samples[end - 1]) <= 12) end--;
    const skip = Math.max(0, first - Math.max(preserve, Math.round(rate * 0.01)));
    this.lastSoundEnd = scheduled + (end - skip) / rate;
    return samples.subarray(skip, end + Math.round(rate * 0.15));
  }
}

export class SpeechPriority {
  private speakingMs = 0;
  private quietMs = 0;
  private lowered = false;
  get yielding() {
    return this.lowered;
  }

  frame(samples: Int16Array, rate: number) {
    let power = 0;
    for (const sample of samples) power += sample * sample;
    const ms = (samples.length * 1000) / rate;
    if (power > 450 ** 2 * samples.length) {
      this.speakingMs += ms;
      this.quietMs = 0;
    } else {
      this.quietMs += ms;
      if (this.quietMs >= 60) this.speakingMs = 0;
    }
    const lower = this.lowered ? this.quietMs < 100 : this.speakingMs >= 120;
    if (lower === this.lowered) return;
    this.lowered = lower;
    return lower ? 0 : 1;
  }
}

export function distribution(values: number[]) {
  if (!values.length) return;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    count: sorted.length,
    median: Math.round((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2),
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

export type Match = { end: number; choices: number[] };
export type Interruption = { start: number; stopMs: number; cut: boolean };

export class LessonTiming {
  private mic: Span[] = [];
  private maya: Span[] = [];
  private marks: Mark[] = [];
  private requests: number[] = [];
  private underruns = 0;
  private cuts: number[] = [];
  private suppressedMs = 0;
  suppress(durationMs: number) {
    this.suppressedMs += durationMs;
  }
  cut(at: number, reason = "Stopped queued playback for sustained mic activity") {
    this.cuts.push(at);
    this.mark(at, reason);
    this.maya = this.maya.filter((s) => s.start < at);
    const last = this.maya.at(-1);
    if (last && last.end > at) {
      last.end = at;
      last.voiced = Math.min(last.voiced, at - last.start);
    }
  }

  underrun(at: number, ms: number) {
    this.underruns++;
    this.mark(at, "Playback ran dry between voiced packets · " + ms + " ms late");
  }

  mark(at: number, label: string) {
    this.marks.push({ at, label });
  }

  reasoning(at: number, duration: number) {
    this.requests.push(duration);
    this.mark(at, "Sol completed in " + Math.round(duration) + " ms");
  }

  audio(who: Speaker, pcm: Int16Array, rate: number, start: number, queued = 0) {
    const spans = this[who];
    const width = Math.max(1, Math.round(rate / 100));
    for (let i = 0; i < pcm.length; i += width) {
      const stop = Math.min(i + width, pcm.length);
      let power = 0;
      for (let j = i; j < stop; j++) power += pcm[j] * pcm[j];
      if (power < (stop - i) * (who === "mic" ? 450 : 110) ** 2) continue;
      const at = start + (1000 * i) / rate;
      const end = start + (1000 * stop) / rate;
      const last = spans.at(-1);
      if (last && at - last.end < 350 && (who === "mic" || !this.cuts.some((cut) => cut >= last.end && cut <= at))) {
        last.end = Math.max(last.end, end);
        last.voiced += end - at;
      } else spans.push({ start: at, end, voiced: end - at, queued: queued + at - start });
    }
  }

  report(until: number) {
    const marks = this.marks.slice();
    const gaps: number[] = [];
    const matches: Match[] = [];
    const interruptions: Interruption[] = [];
    const arrival: number[] = [];
    const playback: number[] = [];
    const mic = this.mic.filter((s) => s.voiced >= 60);
    const maya = this.maya.filter((s) => s.voiced >= 60 && s.start < until);
    let overlaps = 0;
    for (const [i, s] of maya.entries()) {
      const previous = maya[i - 1];
      if (previous && s.start - previous.end >= 1200 && !mic.some((m) => m.start < s.start && m.end > previous.end)) {
        marks.push({
          at: previous.end,
          label: Math.round(s.start - previous.end) + " ms between Maya phrases without detected learner speech",
        });
      }
      marks.push({
        at: s.start,
        label:
          "Maya audio · " +
          Math.round(Math.min(s.end, until) - s.start) +
          " ms · " +
          Math.round(s.queued) +
          " ms from packet to playback",
      });
    }
    if (this.maya.some((s) => s.voiced >= 60 && s.end > until))
      marks.push({ at: until, label: "Call ended with Maya speech still queued" });
    for (const [i, turn] of mic.entries()) {
      const end = turn.end;
      const next = mic[i + 1]?.start ?? until;
      const overlap = maya.some((s) => s.start <= end && s.end > end);
      const playing = maya.find((s) => s.start <= turn.start && s.end > turn.start);
      if (playing)
        interruptions.push({
          start: turn.start,
          stopMs: Math.round(Math.min(until, playing.end) - turn.start),
          cut: this.cuts.includes(playing.end),
        });
      const candidates = maya.filter((s) => s.start > end && s.start < next && s.queued <= s.start - end);
      matches.push({ end, choices: candidates.map((s) => Math.round(s.start - end)) });
      const reply = maya.find((s) => s.start > end && s.start < next && s.start - end <= 8000);
      let label = "Mic ended · no clear match";
      if (overlap) {
        overlaps++;
        label = "Mic ended during Maya audio";
      } else if (reply) {
        const gap = Math.round(reply.start - end);
        gaps.push(gap);
        const wait = Math.round(reply.queued);
        label = "Mic ended · " + gap + " ms to Maya audio";
        if (wait > gap) label += " (already queued)";
        else {
          arrival.push(gap - wait);
          playback.push(wait);
          label += " (" + (gap - wait) + " ms to packet + " + wait + " ms to playback)";
        }
      }
      marks.push({ at: end, label });
    }
    const lines = marks.sort((a, b) => a.at - b.at).map((m) => (m.at / 1000).toFixed(2) + "s  " + m.label);
    return {
      matches,
      interruptions,
      suppressedMs: Math.round(this.suppressedMs),
      gaps,
      arrival,
      playback,
      overlaps,
      underruns: this.underruns,
      requests: this.requests.slice(),
      lines,
    };
  }
}
