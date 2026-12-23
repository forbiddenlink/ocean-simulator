import { fillLoopingBrownNoise, fillReefCrackle, oceanMix } from './oceanMix';

/** Seconds between parameter updates; the ramps hide the steps. */
const UPDATE_INTERVAL = 0.1;
const MASTER_LEVEL = 0.7;
const FADE_SECONDS = 0.4;

interface Graph {
  context: AudioContext;
  master: GainNode;
  bed: GainNode;
  bedFilter: BiquadFilterNode;
  wash: GainNode;
  swim: GainNode;
  swimFilter: BiquadFilterNode;
  reef: GainNode;
  /** Input for whale calls; feeds an echo so they sound far away. */
  distance: GainNode;
}

const between = (min: number, max: number): number => min + Math.random() * (max - min);

/**
 * The sound of the ocean, made in the browser with no audio files: a low rumble, waves near
 * the surface, water rushing past a swimmer, bubbles, a crackling reef and a distant whale.
 * Browsers only allow sound after a click, so nothing is created until it is turned on.
 */
export class OceanSound {
  private graph: Graph | null = null;
  private enabled = false;
  private paused = false;
  private lastUpdate = 0;
  private nextBubbles = 0;
  private nextWhale = 0;
  private suspendTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    document.addEventListener('visibilitychange', this.sync);
  }

  /** Turns the sound on or off and returns the new state. Call it from a click. */
  public toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled && !this.graph) this.graph = this.build();
    this.sync();
    return this.enabled;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.sync();
  }

  /** Follow the swimmer. Cheap to call every frame. */
  public update(swimmer: { x: number; y: number; z: number; speed: number }): void {
    const graph = this.graph;
    if (!graph || !this.isAudible()) return;
    const now = graph.context.currentTime;
    if (now - this.lastUpdate < UPDATE_INTERVAL) return;
    this.lastUpdate = now;

    const mix = oceanMix(swimmer.x, swimmer.y, swimmer.z, swimmer.speed);
    graph.bed.gain.setTargetAtTime(mix.bed * 0.6, now, 0.4);
    graph.bedFilter.frequency.setTargetAtTime(mix.bedCutoff, now, 0.4);
    graph.wash.gain.setTargetAtTime(mix.wash * 0.6, now, 0.4);
    graph.swim.gain.setTargetAtTime(mix.swim * 0.9, now, 0.15);
    graph.swimFilter.frequency.setTargetAtTime(350 + 500 * mix.swim, now, 0.15);
    graph.reef.gain.setTargetAtTime(mix.reef * 0.6, now, 0.4);

    if (now >= this.nextBubbles) {
      this.playBubbles(graph, now);
      this.nextBubbles = now + between(5, 14);
    }
    if (now >= this.nextWhale) {
      this.playWhale(graph, now);
      this.nextWhale = now + between(45, 90);
    }
  }

  public dispose(): void {
    document.removeEventListener('visibilitychange', this.sync);
    clearTimeout(this.suspendTimer);
    void this.graph?.context.close();
    this.graph = null;
  }

  private isAudible(): boolean {
    return this.enabled && !this.paused && !document.hidden;
  }

  /** Fade towards the wanted state, and stop the audio thread once it is silent. */
  private sync = (): void => {
    if (!this.graph) return;
    const { context, master } = this.graph;
    const audible = this.isAudible();
    clearTimeout(this.suspendTimer);
    if (audible) void context.resume();
    master.gain.setTargetAtTime(audible ? MASTER_LEVEL : 0, context.currentTime, FADE_SECONDS / 4);
    if (!audible) {
      this.suspendTimer = setTimeout(() => void context.suspend(), FADE_SECONDS * 1000);
    }
  };

  private build(): Graph {
    const context = new AudioContext();
    const { sampleRate } = context;

    const master = context.createGain();
    master.gain.value = 0;
    const limiter = context.createDynamicsCompressor();
    master.connect(limiter).connect(context.destination);

    const noise = context.createBuffer(2, sampleRate * 8, sampleRate);
    fillLoopingBrownNoise(noise.getChannelData(0));
    fillLoopingBrownNoise(noise.getChannelData(1));
    const crackle = context.createBuffer(2, sampleRate * 7, sampleRate);
    fillReefCrackle(crackle.getChannelData(0), sampleRate);
    fillReefCrackle(crackle.getChannelData(1), sampleRate);

    const layer = (
      buffer: AudioBuffer,
      type: BiquadFilterType,
      frequency: number,
      rate: number
    ): { gain: GainNode; filter: BiquadFilterNode } => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.playbackRate.value = rate;
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(master);
      source.start();
      return { gain, filter };
    };

    const bed = layer(noise, 'lowpass', 220, 1);
    const wash = layer(noise, 'bandpass', 600, 1.7);
    const swim = layer(noise, 'bandpass', 350, 1.3);
    const reef = layer(crackle, 'highpass', 1800, 1);

    // Waves come and go: a slow swell on the wash and a slower one on the rumble.
    const swell = (target: AudioParam, hz: number, depth: number): void => {
      const lfo = context.createOscillator();
      lfo.frequency.value = hz;
      const amount = context.createGain();
      amount.gain.value = depth;
      lfo.connect(amount).connect(target);
      lfo.start();
    };
    swell(wash.filter.frequency, 0.13, 250);
    swell(bed.filter.frequency, 0.05, 40);

    const distance = context.createGain();
    distance.gain.value = 0.1;
    const muffle = context.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 700;
    const echo = context.createDelay(2);
    echo.delayTime.value = 0.7;
    const feedback = context.createGain();
    feedback.gain.value = 0.55;
    distance.connect(muffle).connect(master);
    muffle.connect(echo).connect(feedback).connect(echo);
    echo.connect(master);

    this.nextBubbles = context.currentTime + 2;
    this.nextWhale = context.currentTime + between(10, 20);
    return {
      context,
      master,
      bed: bed.gain,
      bedFilter: bed.filter,
      wash: wash.gain,
      swim: swim.gain,
      swimFilter: swim.filter,
      reef: reef.gain,
      distance,
    };
  }

  /** A short string of bubbles, each a tone that rises as the bubble shrinks. */
  private playBubbles({ context, master }: Graph, now: number): void {
    const pan = context.createStereoPanner();
    pan.pan.value = between(-0.7, 0.7);
    pan.connect(master);
    const count = Math.floor(between(3, 9));
    let at = now;
    for (let i = 0; i < count; i++) {
      at += between(0.04, 0.16);
      const pitch = between(350, 900);
      const tone = context.createOscillator();
      tone.frequency.setValueAtTime(pitch, at);
      tone.frequency.exponentialRampToValueAtTime(pitch * 1.6, at + 0.09);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(between(0.015, 0.05), at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.1);
      tone.connect(gain).connect(pan);
      tone.start(at);
      tone.stop(at + 0.12);
      if (i === count - 1) tone.onended = () => pan.disconnect();
    }
  }

  /** A few long, sliding calls, heard from far off. */
  private playWhale({ context, distance }: Graph, now: number): void {
    const calls = Math.floor(between(2, 5));
    let at = now;
    for (let i = 0; i < calls; i++) {
      const length = between(1.6, 3.4);
      const from = between(130, 320);
      const tone = context.createOscillator();
      tone.type = 'triangle';
      tone.frequency.setValueAtTime(from, at);
      tone.frequency.exponentialRampToValueAtTime(from * between(1.2, 1.8), at + length * 0.4);
      tone.frequency.exponentialRampToValueAtTime(from * between(0.6, 0.9), at + length);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(1, at + length * 0.3);
      gain.gain.linearRampToValueAtTime(0, at + length);
      tone.connect(gain).connect(distance);
      tone.start(at);
      tone.stop(at + length + 0.05);
      at += length + between(0.6, 2);
    }
  }
}
