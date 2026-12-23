import type { OceanWorld } from '../core/World';
import type { CreatureCardView, Marker } from '../creatures/CreatureGuide';
import type { CreatureFact } from '../creatures/creatureFacts';
import { getPopulationStats } from '../systems/PopulationSystem';
import { formatHudCount, getHudTotalState } from './hudState';

const SWIM_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e']);

const SWIM_HELP = `<span class="for-keys">Drag to look. W A S D to swim, Shift to rush. E and Q to go up and down. Click an animal to meet it.</span><span class="for-touch">Drag to look. Two fingers to swim. Tap an animal.</span>`;

/**
 * UI Manager for ocean simulator
 * Provides interactive controls and information display
 */
export class UIManager implements CreatureCardView {
  private container: HTMLElement;
  private swimHint: HTMLElement;
  private creatureCard: HTMLElement;
  private creatureMarker: HTMLElement;
  /** Latches once the first entities spawn; until then the HUD shows a loading state. */
  private hasSpawned: boolean = false;
  
  // Callbacks for ocean controls
  private onWindSpeedChange?: (speed: number) => void;
  private onWaveAmplitudeChange?: (amplitude: number) => void;
  private onTimeOfDayChange?: (time: number) => void;
  private onWeatherChange?: (weather: string) => void;
  private onQualityChange?: (quality: string) => void;
  private onToggleLook?: () => 'tropical-clear' | 'inky-cinematic' | 'bioluminescent';
  private onReplayIntro?: () => void;
  private onCapturePhoto?: () => void;

  constructor(parentElement: HTMLElement = document.body) {
    this.injectStyles();
    this.container = this.createContainer();
    parentElement.appendChild(this.container);

    this.swimHint = this.createSwimHint();
    this.creatureCard = this.createCreatureCard();
    this.creatureMarker = document.createElement('div');
    this.creatureMarker.className = 'creature-marker';
    this.creatureMarker.hidden = true;
    this.container.append(
      this.createStatsPanel(),
      this.swimHint,
      this.creatureMarker,
      this.creatureCard,
      this.createActionBar(),
      this.createOceanPanel()
    );

    this.setupEventListeners();
  }

  /**
   * Inject the HUD styles. The ocean is the interface: at rest only the name, the animal
   * count, four buttons and Settings show, and everything else opens on request.
   */
  private injectStyles(): void {
    if (document.getElementById('ocean-ui-styles')) return;
    const style = document.createElement('style');
    style.id = 'ocean-ui-styles';
    style.textContent = `
      #ocean-ui {
        --acc: #5fd3e0;
        --ink: #e2eff3;
        --muted: #9fb9c1;
        --line: rgba(130, 190, 205, 0.2);
        --edge: 20px;
        font-size: 13px;
        transition: opacity 0.3s ease, visibility 0.3s;
      }
      #ocean-ui.hidden { opacity: 0; visibility: hidden; }
      #ocean-ui .op {
        position: absolute;
        background: rgba(7, 13, 19, 0.72);
        border: 1px solid var(--line);
        border-radius: 10px;
        color: var(--ink);
        pointer-events: auto;
      }
      #ocean-ui summary {
        display: flex;
        align-items: center;
        gap: 12px;
        min-height: 40px;
        padding: 0 14px;
        cursor: pointer;
        user-select: none;
        list-style: none;
      }
      #ocean-ui summary::-webkit-details-marker { display: none; }
      #ocean-ui summary::after {
        content: "";
        width: 6px; height: 6px;
        margin-left: auto;
        border: solid var(--muted);
        border-width: 0 1.5px 1.5px 0;
        transform: translateY(-2px) rotate(45deg);
      }
      #ocean-ui details[open] > summary::after { transform: translateY(2px) rotate(225deg); }
      #ocean-ui .op-body { padding: 4px 14px 14px; }
      #ocean-ui :is(summary, button, select, a, input):focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }

      #ocean-ui #stats-panel { top: var(--edge); left: var(--edge); }
      #ocean-ui .wordmark { font-weight: 600; color: #fff; }
      #ocean-ui .op-total { color: var(--muted); font-variant-numeric: tabular-nums; }
      #ocean-ui .op-total.loading .n { display: none; }
      #ocean-ui .stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; }
      #ocean-ui .stat-row { display: flex; justify-content: space-between; gap: 12px; }
      #ocean-ui .stat-row .k { color: var(--muted); }
      #ocean-ui .stat-row .v { font-variant-numeric: tabular-nums; }

      #ocean-ui .action-bar { position: absolute; left: var(--edge); bottom: var(--edge); display: flex; gap: 8px; }
      #ocean-ui .action-bar .op-btn { background: rgba(7, 13, 19, 0.72); }
      #ocean-ui .op-btn {
        min-height: 40px;
        padding: 0 14px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid var(--line);
        border-radius: 10px;
        color: var(--ink);
        font: inherit;
        cursor: pointer;
        pointer-events: auto;
        transition: border-color 0.18s ease, background 0.18s ease;
      }
      #ocean-ui .op-btn:hover { border-color: rgba(95, 211, 224, 0.55); background: rgba(20, 52, 62, 0.85); }

      #ocean-ui .swim-hint {
        position: absolute;
        left: 50%;
        bottom: calc(var(--edge) + 56px);
        transform: translateX(-50%);
        margin: 0;
        padding: 9px 16px;
        background: rgba(7, 13, 19, 0.72);
        border-radius: 10px;
        color: var(--ink);
        white-space: nowrap;
        transition: opacity 0.6s ease, visibility 0.6s;
      }
      #ocean-ui .swim-hint.done { opacity: 0; visibility: hidden; }
      #ocean-ui .creature-card {
        position: absolute;
        left: 50%;
        bottom: calc(var(--edge) + 56px);
        transform: translateX(-50%);
        width: max-content;
        max-width: min(360px, calc(100vw - 2 * var(--edge)));
        padding: 12px 16px;
        background: rgba(7, 13, 19, 0.82);
        border-radius: 10px;
        color: var(--ink);
        font-size: 14px;
        line-height: 1.45;
      }
      #ocean-ui .creature-card:empty { visibility: hidden; }
      #ocean-ui .creature-card strong { color: #fff; font-size: 15px; font-weight: 600; }
      #ocean-ui .creature-card p { margin: 2px 0 0; text-wrap: pretty; }
      #ocean-ui .creature-marker {
        position: absolute;
        top: 0;
        left: 0;
        border: 1.5px solid rgba(226, 239, 243, 0.75);
        border-radius: 50%;
      }
      #ocean-ui .for-touch { display: none; }
      @media (pointer: coarse) {
        #ocean-ui .for-touch { display: inline; }
        #ocean-ui .for-keys { display: none; }
      }

      #ocean-ui #ocean-panel { right: var(--edge); bottom: var(--edge); }
      #ocean-ui #ocean-panel[open] { width: min(280px, calc(100vw - 2 * var(--edge))); }
      #ocean-ui #ocean-panel .op-body {
        display: grid;
        gap: 14px;
        max-height: min(70vh, calc(100dvh - 160px));
        overflow-y: auto;
        scrollbar-width: thin;
        scrollbar-color: rgba(130, 190, 205, 0.35) transparent;
      }
      #ocean-ui .op-field > label { display: flex; justify-content: space-between; margin-bottom: 6px; color: var(--muted); }
      #ocean-ui .op-field > label span { color: var(--ink); font-variant-numeric: tabular-nums; }
      #ocean-ui select {
        width: 100%;
        min-height: 36px;
        padding: 0 10px;
        background: #13212a;
        border: 1px solid var(--line);
        border-radius: 8px;
        color: var(--ink);
        font: inherit;
        cursor: pointer;
      }
      #ocean-ui input[type="range"] { display: block; width: 100%; height: 20px; margin: 0; accent-color: var(--acc); cursor: pointer; }
      #ocean-ui .op-buttons { display: grid; gap: 8px; }
      #ocean-ui .op-credits { color: var(--muted); text-underline-offset: 3px; }

      @media (max-width: 720px) {
        #ocean-ui { --edge: 12px; }
        #ocean-ui .action-bar .op-btn { padding: 0 12px; }
        #ocean-ui #ocean-panel { top: var(--edge); bottom: auto; }
        #ocean-ui #ocean-panel[open] { z-index: 1; background: rgba(7, 13, 19, 0.92); }
        #ocean-ui #ocean-panel .op-body { max-height: 45dvh; }
        .lil-gui.lil-root { display: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  private createContainer(): HTMLElement {
    const container = document.createElement('div');
    container.id = 'ocean-ui';
    container.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      color: white;
      z-index: 1000;
    `;
    return container;
  }
  
  private createStatsPanel(): HTMLElement {
    const panel = document.createElement('details');
    panel.id = 'stats-panel';
    panel.className = 'ocean-panel op';

    const species: Array<[string, string]> = [
      ['fish', 'Fish'], ['shark', 'Sharks'], ['dolphin', 'Dolphins'], ['jellyfish', 'Jellies'],
      ['ray', 'Rays'], ['turtle', 'Turtles'], ['whale', 'Whales'], ['crab', 'Crabs'],
      ['starfish', 'Starfish'], ['urchin', 'Urchins'],
    ];
    const rows = species
      .map(([id, label]) => `<div class="stat-row"><span class="k">${label}</span><span class="v" id="stat-${id}">\u2013</span></div>`)
      .join('');

    panel.innerHTML = `
      <summary>
        <span class="wordmark">OceanSim</span>
        <span class="op-total loading" id="stat-total-wrap">
          <span class="n" id="stat-total">\u2013</span>
          <span class="l" id="stat-total-label">Loading ocean life</span>
        </span>
      </summary>
      <div class="op-body stat-grid">${rows}</div>
    `;

    return panel;
  }
  
  /** One line on how to move. It goes away once the visitor swims, and stays in Settings. */
  private createSwimHint(): HTMLElement {
    const hint = document.createElement('p');
    hint.className = 'swim-hint';
    hint.innerHTML = SWIM_HELP;
    return hint;
  }

  /** The name of a clicked animal and one fact about it. Announced when it changes. */
  private createCreatureCard(): HTMLElement {
    const card = document.createElement('div');
    card.className = 'creature-card';
    card.setAttribute('role', 'status');
    return card;
  }

  public showCreature({ name, fact }: CreatureFact): void {
    const title = document.createElement('strong');
    title.textContent = name;
    const text = document.createElement('p');
    text.textContent = fact;
    this.creatureCard.replaceChildren(title, text);
    this.swimHint.classList.add('done');
    this.removeHintListeners();
  }

  public hideCreature(): void {
    this.creatureCard.replaceChildren();
    this.creatureMarker.hidden = true;
  }

  public placeMarker(marker: Marker | null): void {
    this.creatureMarker.hidden = marker === null;
    if (!marker) return;
    const { style } = this.creatureMarker;
    style.width = style.height = `${marker.size}px`;
    style.transform = `translate(${marker.x}px, ${marker.y}px) translate(-50%, -50%)`;
  }

  private createActionBar(): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'action-bar';
    bar.innerHTML = `
      <button id="btn-pause" class="op-btn" type="button">Pause</button>
      <button id="btn-view" class="op-btn" type="button">Next view</button>
      <button id="btn-capture" class="op-btn" type="button">Photo</button>
      <button id="btn-sound" class="op-btn" type="button">Play sound</button>
    `;
    return bar;
  }

  private createOceanPanel(): HTMLElement {
    const panel = document.createElement('details');
    panel.id = 'ocean-panel';
    panel.className = 'ocean-panel op';

    panel.innerHTML = `
      <summary>Settings</summary>
      <div class="op-body">
        <div class="op-field">
          <label for="ocean-time">Time of day <span id="ocean-time-value">12:00</span></label>
          <input type="range" id="ocean-time" min="0" max="1" step="0.01" value="0.5" />
        </div>
        <div class="op-field">
          <label for="ocean-weather">Weather</label>
          <select id="ocean-weather">
            <option value="clear" selected>Clear</option>
            <option value="cloudy">Overcast</option>
            <option value="stormy">Storm</option>
            <option value="sunset">Sunset</option>
          </select>
        </div>
        <div class="op-field">
          <label for="ocean-wind">Wind <span id="ocean-wind-value">25</span></label>
          <input type="range" id="ocean-wind" min="10" max="40" step="1" value="25" />
        </div>
        <div class="op-field">
          <label for="ocean-amplitude">Swell <span id="ocean-amplitude-value">2.0</span></label>
          <input type="range" id="ocean-amplitude" min="0.5" max="4" step="0.1" value="2.0" />
        </div>
        <div class="op-field">
          <label for="ocean-quality">Quality</label>
          <select id="ocean-quality">
            <option value="low">Low (fastest)</option>
            <option value="medium" selected>Medium</option>
            <option value="high">High</option>
            <option value="ultra">Ultra (slowest)</option>
          </select>
        </div>
        <div class="op-buttons">
          <button id="ocean-look-toggle" class="op-btn" type="button">Look: Deep</button>
          <button id="btn-speed" class="op-btn" type="button">Speed: 1&times;</button>
          <button id="ocean-replay-intro" class="op-btn" type="button">Replay intro</button>
        </div>
        <p>${SWIM_HELP}<span class="for-keys"> H hides the interface.</span></p>
        <a class="op-credits" href="credits.html" target="_blank" rel="noopener">3D model credits</a>
      </div>
    `;

    return panel;
  }
  
  private setupEventListeners(): void {
    window.addEventListener('keydown', this.dismissHintOnSwim);
    window.addEventListener('touchstart', this.dismissHintOnSwim);

    // Toggle UI visibility
    document.addEventListener('keydown', (e) => {
      if (e.key === 'h' || e.key === 'H') {
        this.toggleVisibility();
      }
    });
    
    // Ocean controls
    this.setupOceanControls();
  }
  
  private setupOceanControls(): void {
    // Quality preset
    const qualitySelect = document.getElementById('ocean-quality') as HTMLSelectElement;
    if (qualitySelect) {
      qualitySelect.addEventListener('change', () => {
        if (this.onQualityChange) {
          this.onQualityChange(qualitySelect.value);
        }
      });
    }
    
    // Weather
    const weatherSelect = document.getElementById('ocean-weather') as HTMLSelectElement;
    if (weatherSelect) {
      weatherSelect.addEventListener('change', () => {
        if (this.onWeatherChange) {
          this.onWeatherChange(weatherSelect.value);
        }
      });
    }
    
    // Time of day
    const timeSlider = document.getElementById('ocean-time') as HTMLInputElement;
    const timeValue = document.getElementById('ocean-time-value');
    if (timeSlider && timeValue) {
      timeSlider.addEventListener('input', () => {
        const time = parseFloat(timeSlider.value);
        const hours = Math.floor(time * 24);
        const minutes = Math.floor((time * 24 - hours) * 60);
        timeValue.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
        
        if (this.onTimeOfDayChange) {
          this.onTimeOfDayChange(time);
        }
      });
    }
    
    // Wind speed
    const windSlider = document.getElementById('ocean-wind') as HTMLInputElement;
    const windValue = document.getElementById('ocean-wind-value');
    if (windSlider && windValue) {
      windSlider.addEventListener('input', () => {
        const speed = parseFloat(windSlider.value);
        windValue.textContent = speed.toString();
        
        if (this.onWindSpeedChange) {
          this.onWindSpeedChange(speed);
        }
      });
    }
    
    // Wave amplitude
    const amplitudeSlider = document.getElementById('ocean-amplitude') as HTMLInputElement;
    const amplitudeValue = document.getElementById('ocean-amplitude-value');
    if (amplitudeSlider && amplitudeValue) {
      amplitudeSlider.addEventListener('input', () => {
        const amplitude = parseFloat(amplitudeSlider.value);
        amplitudeValue.textContent = amplitude.toFixed(1);
        
        if (this.onWaveAmplitudeChange) {
          this.onWaveAmplitudeChange(amplitude);
        }
      });
    }

    // Look toggle
    const lookToggle = document.getElementById('ocean-look-toggle');
    if (lookToggle) {
      lookToggle.addEventListener('click', () => {
        const next = this.onToggleLook?.();
        const labels: Record<string, string> = {
          'inky-cinematic': 'Look: Deep',
          'bioluminescent': 'Look: Glowing',
          'tropical-clear': 'Look: Tropical',
        };
        if (next) lookToggle.textContent = labels[next];
      });
    }

    // Replay intro flythrough
    const replayIntro = document.getElementById('ocean-replay-intro');
    if (replayIntro) {
      replayIntro.addEventListener('click', () => this.onReplayIntro?.());
    }
  }

  public toggleVisibility(): void {
    this.container.classList.toggle('hidden');
  }

  /** Hide the hint on the first swim key, or on a two-finger touch. */
  private dismissHintOnSwim = (e: KeyboardEvent | TouchEvent): void => {
    if ('touches' in e ? e.touches.length < 2 : !SWIM_KEYS.has(e.key.toLowerCase())) return;
    this.swimHint.classList.add('done');
    this.removeHintListeners();
  };

  private removeHintListeners(): void {
    window.removeEventListener('keydown', this.dismissHintOnSwim);
    window.removeEventListener('touchstart', this.dismissHintOnSwim);
  }
  
  /**
   * Register callback for wind speed changes
   */
  public onWindSpeed(callback: (speed: number) => void): void {
    this.onWindSpeedChange = callback;
  }
  
  /**
   * Register callback for wave amplitude changes
   */
  public onWaveAmplitude(callback: (amplitude: number) => void): void {
    this.onWaveAmplitudeChange = callback;
  }
  
  /**
   * Register callback for time of day changes
   */
  public onTimeOfDay(callback: (time: number) => void): void {
    this.onTimeOfDayChange = callback;
  }
  
  /**
   * Register callback for weather changes
   */
  public onWeather(callback: (weather: string) => void): void {
    this.onWeatherChange = callback;
  }
  
  /**
   * Register callback for quality preset changes
   */
  public onQuality(callback: (quality: string) => void): void {
    this.onQualityChange = callback;
  }

  /** Register the Cinematic⇄Clean look toggle; callback returns the newly-active preset. */
  public onLookToggle(callback: () => 'tropical-clear' | 'inky-cinematic' | 'bioluminescent'): void {
    this.onToggleLook = callback;
  }

  /** Register the replay-intro-flythrough button. */
  public onIntroReplay(callback: () => void): void {
    this.onReplayIntro = callback;
  }
  
  /**
   * Update stats display
   */
  public updateStats(world: OceanWorld): void {
    const stats = getPopulationStats(world);
    
    const updateElement = (id: string, value: number) => {
      const el = document.getElementById(id);
      if (el) el.textContent = formatHudCount(value);
    };

    // Until the first entities exist, show a placeholder rather than a misleading 0.
    const total = getHudTotalState(stats.total, this.hasSpawned);
    if (total.ready && !this.hasSpawned) {
      this.hasSpawned = true;
      document.getElementById('stat-total-wrap')?.classList.remove('loading');
    }
    if (!total.ready) return;
    updateElement('stat-total', stats.total);
    const label = document.getElementById('stat-total-label');
    if (label) label.textContent = total.label;
    updateElement('stat-fish', stats.fish);
    updateElement('stat-shark', stats.shark);
    updateElement('stat-dolphin', stats.dolphin);
    updateElement('stat-jellyfish', stats.jellyfish);
    updateElement('stat-ray', stats.ray);
    updateElement('stat-turtle', stats.turtle);
    updateElement('stat-crab', stats.crab);
    updateElement('stat-starfish', stats.starfish);
    updateElement('stat-urchin', stats.urchin);
    updateElement('stat-whale', stats.whale);
  }
  
  /** Register the capture-photo button. The callback should render and save the canvas. */
  public onCapture(callback: () => void): void {
    this.onCapturePhoto = callback;
    document.getElementById('btn-capture')?.addEventListener('click', () => this.onCapturePhoto?.());
  }

  /** Brief status text on the capture button (also announced via the label). */
  public setCaptureStatus(text: string | null): void {
    const btn = document.getElementById('btn-capture');
    if (!btn) return;
    btn.textContent = text ?? 'Photo';
    (btn as HTMLButtonElement).disabled = text === 'Capturing...';
  }

  /**
   * Hook up pause button
   */
  public onPause(callback: () => void): void {
    const btn = document.getElementById('btn-pause');
    if (btn) {
      btn.addEventListener('click', callback);
    }
  }
  
  /** Register the button that moves the camera to the next composed view. */
  public onNextView(callback: () => void): void {
    document.getElementById('btn-view')?.addEventListener('click', callback);
  }

  /** Register the sound button. The callback turns the sound on or off and returns the new state. */
  public onSoundToggle(callback: () => boolean): void {
    const btn = document.getElementById('btn-sound');
    btn?.addEventListener('click', () => {
      btn.textContent = callback() ? 'Mute' : 'Play sound';
    });
  }

  /**
   * Hook up speed button
   */
  public onSpeedChange(callback: (speed: number) => void): void {
    const btn = document.getElementById('btn-speed');
    if (btn) {
      let currentSpeed = 1;
      const speeds = [1, 2, 4, 0.5];
      let speedIndex = 0;
      
      btn.addEventListener('click', () => {
        speedIndex = (speedIndex + 1) % speeds.length;
        currentSpeed = speeds[speedIndex];
        btn.textContent = `Speed: ${currentSpeed}×`;
        callback(currentSpeed);
      });
    }
  }
  
  /**
   * Update pause button state
   */
  public setPaused(paused: boolean): void {
    const btn = document.getElementById('btn-pause');
    if (btn) {
      btn.textContent = paused ? 'Resume' : 'Pause';
    }
  }
  
  /**
   * Cleanup
   */
  public dispose(): void {
    this.removeHintListeners();
    this.container.remove();
  }
}
