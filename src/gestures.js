import * as viewer from './viewer.js';

// One-finger gesture per mode. Pinch (two fingers) always zooms + pans.
export const Mode = Object.freeze({
  SCROLL: 'scroll',
  WINDOW: 'window',
  ZOOM: 'zoom',
  PAN: 'pan',
});

const SLICE_DRAG_DIVISOR = 90; // element height / this = px per slice
const MIN_SLICE_STEP_PX = 4;
const ZOOM_EXP_SENSITIVITY = 0.006;
const WHEEL_STEP_PX = 50;
const WHEEL_LINE_HEIGHT = 33;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function attachGestures(element, initialMode = Mode.SCROLL, target = viewer) {
  let mode = initialMode;
  let enabled = true;
  const pointers = new Map();
  let gesture = null;
  let wheelAccum = 0;

  const sliceStepPx = () => Math.max(MIN_SLICE_STEP_PX, Math.round(element.clientHeight / SLICE_DRAG_DIVISOR));

  // Build a fresh gesture baseline from whatever pointers are currently down.
  function startGesture() {
    const points = [...pointers.values()];
    if (!points.length) {
      gesture = null;
      return;
    }

    if (points.length >= 2) {
      const [a, b] = points;
      gesture = {
        kind: 'pinch',
        startDist: Math.max(1, distance(a, b)),
        startMid: midpoint(a, b),
        camera: target.snapshotCamera(),
      };
      return;
    }

    const p = points[0];
    if (mode === Mode.WINDOW) {
      gesture = { kind: 'window', start: { ...p }, window: target.getWindow() };
    } else if (mode === Mode.SCROLL) {
      gesture = { kind: 'scroll', startY: p.y, steps: 0 };
    } else {
      gesture = { kind: 'transform', start: { ...p }, camera: target.snapshotCamera() };
    }
  }

  function updateScroll(p) {
    const steps = Math.round((gesture.startY - p.y) / sliceStepPx());
    const delta = steps - gesture.steps;
    if (delta !== 0) {
      gesture.steps = steps;
      target.scrollBy(delta);
    }
  }

  function updateWindow(p, el) {
    const dx = p.x - gesture.start.x;
    const dy = p.y - gesture.start.y;
    const { width: w0, level: l0 } = gesture.window;

    // Full-width drag doubles width; full-height drag shifts level by one window.
    const width = w0 * (1 + dx / Math.max(1, el.clientWidth));
    const level = l0 + (dy / Math.max(1, el.clientHeight)) * w0;
    target.setWindow(width, level);
  }

  function updateTransform(p) {
    const dx = p.x - gesture.start.x;
    const dy = p.y - gesture.start.y;

    if (mode === Mode.ZOOM) {
      target.applyCamera(gesture.camera, Math.exp(-dy * ZOOM_EXP_SENSITIVITY), 0, 0);
    } else {
      target.applyCamera(gesture.camera, 1, dx, dy);
    }
  }

  function updatePinch(points) {
    const [a, b] = points;
    const ratio = distance(a, b) / gesture.startDist;
    const mid = midpoint(a, b);
    target.applyCamera(gesture.camera, ratio, mid.x - gesture.startMid.x, mid.y - gesture.startMid.y);
  }

  function onPointerDown(event) {
    if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    // Let buttons/inputs inside the pane (e.g. the compare close button) receive their clicks.
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea, a')) {
      return;
    }
    event.preventDefault();
    element.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    startGesture();
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId) || !gesture) {
      return;
    }
    event.preventDefault();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.values()];

    if (gesture.kind === 'pinch') {
      if (points.length >= 2) {
        updatePinch(points);
      }
      return;
    }
    if (points.length !== 1) {
      return;
    }
    if (gesture.kind === 'scroll') {
      updateScroll(points[0]);
    } else if (gesture.kind === 'window') {
      updateWindow(points[0], element);
    } else {
      updateTransform(points[0]);
    }
  }

  function endPointer(event) {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    pointers.delete(event.pointerId);
    if (pointers.size) {
      startGesture(); // remaining finger continues from the current view
    } else {
      gesture = null;
    }
  }

  // Mouse wheel / trackpad scrolls slices on desktop.
  function onWheel(event) {
    if (!enabled) {
      return;
    }
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * WHEEL_LINE_HEIGHT : event.deltaY;
    wheelAccum += delta;
    const steps = Math.trunc(wheelAccum / WHEEL_STEP_PX);
    if (steps !== 0) {
      wheelAccum -= steps * WHEEL_STEP_PX;
      target.scrollBy(steps);
    }
  }

  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', endPointer);
  element.addEventListener('pointercancel', endPointer);
  element.addEventListener('wheel', onWheel, { passive: false });

  return {
    setMode(next) {
      if (next === mode) {
        return;
      }
      mode = next;
      // Re-baseline an active drag so switching mode mid-touch does not jump.
      if (pointers.size) {
        startGesture();
      }
    },
    getMode: () => mode,
    setEnabled(next) {
      enabled = Boolean(next);
      if (!enabled) {
        pointers.clear();
        gesture = null;
      }
    },
  };
}
