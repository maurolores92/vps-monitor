// Lightweight Web Audio API synthesizer for subtle NOC alert chimes (no external audio files)

let audioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  if (!audioCtx) {
    audioCtx = new Ctx()
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
) {
  const now = ctx.currentTime + startOffset
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, now)

  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)

  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + duration + 0.02)
}

export function playCriticalAlertTone() {
  const ctx = getAudioContext()
  if (!ctx) return
  try {
    // Subtle dual-pulse futuristic NOC alert motif
    scheduleTone(ctx, 880, 0, 0.16, 0.08, 'triangle')
    scheduleTone(ctx, 660, 0.18, 0.22, 0.09, 'sine')
    scheduleTone(ctx, 987.77, 0.42, 0.28, 0.07, 'sine')
  } catch {
    // Ignore autoplay blocks
  }
}

export function playTelemetryPing() {
  const ctx = getAudioContext()
  if (!ctx) return
  try {
    scheduleTone(ctx, 740, 0, 0.12, 0.06, 'sine')
    scheduleTone(ctx, 1110, 0.11, 0.18, 0.05, 'sine')
  } catch {
    // Ignore autoplay blocks
  }
}
