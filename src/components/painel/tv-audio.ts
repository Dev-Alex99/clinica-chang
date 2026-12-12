/*
 * The TV's call announcement: a warm three-note chime, then the patient's name spoken in pt-BR.
 * Both fail silently: a TV browser may block audio until someone touches it, or lack a voice.
 */

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as Window & {
    readonly webkitAudioContext?: new () => AudioContext;
  };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

export function playWarmHarmonicChime(audioCtxRef: { current: AudioContext | null }): void {
  try {
    const AudioCtx = getAudioContextConstructor();
    if (AudioCtx === null) {
      return;
    }

    if (audioCtxRef.current === null) {
      audioCtxRef.current = new AudioCtx();
    }

    const ctx = audioCtxRef.current;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const now = ctx.currentTime;

    const scheduleNote = (
      frequency: number,
      startOffset: number,
      duration: number,
      peakGain: number,
    ): void => {
      const fundamental = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      const harmonicGain = ctx.createGain();

      fundamental.type = "sine";
      fundamental.frequency.setValueAtTime(frequency, now + startOffset);

      harmonic.type = "triangle";
      harmonic.frequency.setValueAtTime(frequency * 2, now + startOffset);

      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(peakGain, now + startOffset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

      harmonicGain.gain.setValueAtTime(0.0001, now + startOffset);
      harmonicGain.gain.linearRampToValueAtTime(peakGain * 0.16, now + startOffset + 0.02);
      harmonicGain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration * 0.6);

      fundamental.connect(gain);
      harmonic.connect(harmonicGain);
      harmonicGain.connect(gain);
      gain.connect(ctx.destination);

      fundamental.start(now + startOffset);
      harmonic.start(now + startOffset);
      fundamental.stop(now + startOffset + duration + 0.03);
      harmonic.stop(now + startOffset + duration + 0.03);
    };

    // Warm 3-note ascending harmonic chime: C5 -> E5 -> G5
    scheduleNote(523.25, 0, 0.55, 0.18);
    scheduleNote(659.25, 0.18, 0.62, 0.2);
    scheduleNote(783.99, 0.36, 0.95, 0.22);
  } catch {
    // Ignore audio errors when browser blocks autoplay before user interaction
  }
}

export function speakPatientCall(patientName: string, roomName: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }

  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(
      `Atenção, ${patientName}, dirija-se ao ${roomName}`,
    );
    utterance.lang = "pt-BR";
    utterance.rate = 0.94;
    utterance.pitch = 1;

    const voices = synth.getVoices();
    const ptBrVoice =
      voices.find((voice) => voice.lang.toLowerCase() === "pt-br") ??
      voices.find((voice) => voice.lang.toLowerCase().startsWith("pt"));

    if (ptBrVoice !== undefined) {
      utterance.voice = ptBrVoice;
    }

    synth.speak(utterance);
  } catch {
    // Ignore speech synthesis failures on unsupported TV browsers
  }
}

/** Stops a call being spoken (voice switched off, page leaving). */
export function cancelSpeech(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore speech cleanup errors
  }
}
