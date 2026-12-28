import './style.css';
import posthog from 'posthog-js';
import { initSentry } from './sentry';
import { OceanSimulator } from './OceanSimulator';
import {
  CreatureModelLoader,
  CREATURE_MODEL_PATHS,
  SCHOOL_FISH_MODEL_PATHS,
} from './creatures/CreatureModelLoader';

// Sunken Atlantis is opt-in and loaded on demand, so the default page stays as it was.
const mode = new URLSearchParams(window.location.search).get('mode')
const isAtlantis = mode === 'atlantis'
// The look lab shows one model at a time. It is a development tool, so it sends no analytics.
const isLab = mode === 'lab'

// Initialize PostHog. Not in Atlantis mode: its URL carries the seed, which must not be sent.
if (import.meta.env.VITE_POSTHOG_KEY && !isAtlantis && !isLab) {
  posthog.init(import.meta.env.VITE_POSTHOG_KEY as string, {
    api_host: (import.meta.env.VITE_POSTHOG_HOST as string) || 'https://us.posthog.com',
    capture_pageview: true,
    capture_pageleave: true,
  });
  // Every app shares one PostHog project, so each event names its app.
  posthog.register({ app: 'ocean-simulator' });
}

// Create canvas element
const canvas = document.createElement('canvas');
canvas.id = 'ocean-canvas';
const mainContent = document.getElementById('main-content');
if (mainContent) {
  mainContent.appendChild(canvas);
} else {
  document.body.appendChild(canvas);
}

// Never trap the user behind the loading card on failure, and never leave a blank canvas.
function showInitError(error: unknown) {
  console.error('Error initializing simulator:', error);
  document.getElementById('loading-screen')?.remove();
  canvas.remove();
  const message = document.createElement('div');
  message.className = 'init-error';
  message.setAttribute('role', 'alert');
  message.textContent =
    'This simulation needs WebGL 2. Try a recent Chrome, Edge, Firefox or Safari.';
  (mainContent ?? document.body).appendChild(message);
}

// The longest the loading card waits for the shaders.
const MAX_PREPARE_MS = 8000;

// Initialize simulator
async function startSimulator() {
  const simulator = new OceanSimulator(canvas);
  (window as unknown as { __sim: OceanSimulator }).__sim = simulator;

  // The loading card stays up and keeps moving while the shaders compile. If that fails or
  // takes too long, the first frame compiles them instead.
  // The first timeout lets the browser draw the card once between building and compiling.
  const compiled = new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
    .then(() => simulator.prepare())
    .catch((error) => console.warn('[startup] shader compile failed', error));
  const prepared = Promise.race([
    compiled,
    new Promise((resolve) => setTimeout(resolve, MAX_PREPARE_MS)),
  ]);

  // The models wait for `compiled`, not `prepared`: a swap disposes materials, and three.js
  // throws from its compileAsync timer if a material it is still waiting for is disposed.
  // On a slow GPU the compile can outlast MAX_PREPARE_MS.
  // Scanned creature models from public/models/. Best-effort: each loaded model replaces
  // that species' procedural body; a failed load leaves it procedural. Never blocks startup.
  CreatureModelLoader.preload(CREATURE_MODEL_PATHS)
    .then(async (models) => {
      await compiled;
      if (models.size > 0) simulator.setCreatureModels(models);
    })
    .catch(() => {
      /* fully procedural fallback */
    });
  CreatureModelLoader.loadTemplates(SCHOOL_FISH_MODEL_PATHS)
    .then(async (templates) => {
      await compiled;
      if (templates.size > 0) simulator.setSchoolFishModels(templates);
    })
    .catch(() => {
      /* procedural school fish */
    });

  await prepared;
  simulator.start();

  // Fade the loading/title card once the scene has painted a couple of frames.
  const dismissLoader = () => {
    const loader = document.getElementById('loading-screen');
    if (!loader) return;
    loader.classList.add('loaded');
    loader.addEventListener('transitionend', () => loader.remove(), { once: true });
    // Safety net in case the transition event never fires.
    setTimeout(() => loader.remove(), 2000);
  };
  requestAnimationFrame(() =>
    requestAnimationFrame(() => setTimeout(dismissLoader, 600))
  );

  // Cleanup on page unload
  window.addEventListener('beforeunload', () => {
    simulator.dispose();
  });
}

if (isAtlantis) {
  import('./atlantis')
    .then(({ startAtlantis }) => startAtlantis(canvas))
    .catch(showInitError);
} else if (isLab) {
  import('./lab')
    .then(({ startLab }) => startLab(canvas))
    .catch(showInitError);
} else {
  startSimulator().catch(showInitError);
}

// Error reporting loads after startup and stays off unless VITE_SENTRY_DSN is set.
window.setTimeout(initSentry, 1500);
