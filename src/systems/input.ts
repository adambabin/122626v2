import { isTall } from '../engine/framing';
import { clamp } from '../engine/rng';
import type { FlightInput } from '../ship/flight';
import { icon, type IconName } from '../ui/icons';
import type { Settings } from './save';
import { PadReader, pickPad, type PadFrame } from './gamepad';
import { hushClicks, typing } from '../ui/dom';
import type { FlareState } from './flares';
import type { ControlId, ControlLayout } from './layout';
import { TapActions } from './onethumb';
import type { TourTarget } from './tour';

/**
 * Player input: on-screen touch controls (the default on iPhone), optional
 * tilt steering, and a keyboard for desktop testing. All three feed the same
 * FlightInput, so the flight model never knows which one is in use.
 */

export type Action = 'flare' | 'missile' | 'target' | 'camera' | 'dock' | 'map' | 'pause' | 'cruise' | 'assist' | 'ship';

const STICK_RADIUS = 58;
/** Controller sticks rest less exactly than a thumb on glass. */
const PAD_DEAD_ZONE = 0.14;
const DEAD_ZONE = 0.07;
const TILT_RANGE = 0.36; // radians of device tilt for full deflection
const TILT_DEAD = 0.035;

/** The speed strip snaps to stop and to full near its ends. */
export function snapThrottle(value: number): number {
  return value < 0.06 ? 0 : value > 0.94 ? 1 : value;
}

/** Dead zone + gentle curve so small thumb movements give fine control. */
export function shapeAxis(value: number, deadZone = DEAD_ZONE): number {
  const magnitude = Math.abs(value);
  if (magnitude <= deadZone) return 0;
  const t = Math.min(1, (magnitude - deadZone) / (1 - deadZone));
  return Math.sign(value) * Math.pow(t, 1.4);
}

/**
 * Tilt angles from a gravity vector in device coordinates. `steer` is the
 * rotation about the screen normal (turning the phone like a wheel); `pitch`
 * is how far the screen leans back from vertical. Working from gravity rather
 * than Euler angles avoids the gimbal flip that DeviceOrientation suffers
 * when a phone is held upright in landscape.
 */
export function tiltAngles(gx: number, gy: number, gz: number): { steer: number; pitch: number } {
  return { steer: Math.atan2(gy, gx), pitch: Math.atan2(-gz, Math.hypot(gx, gy)) };
}

/** Smallest signed difference between two angles. */
export function angleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

interface MotionPermission {
  requestPermission?: () => Promise<'granted' | 'denied' | 'default'>;
}

/** An on-screen control: an icon, optionally with a short caption beside it. */
function button(parent: HTMLElement, className: string, glyph: IconName, aria: string, caption = ''): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `btn ${className}`;
  el.appendChild(icon(glyph));
  if (caption) {
    const text = document.createElement('span');
    text.textContent = caption;
    el.appendChild(text);
  }
  el.setAttribute('aria-label', aria);
  parent.appendChild(el);
  return el;
}

export class Input {
  readonly flight: FlightInput = { pitch: 0, yaw: 0, roll: 0, throttle: 0.6, boost: false, brake: false, assist: true, cruise: false };
  /** Trigger held. */
  fire = false;
  /** True once the player has touched the screen (hides keyboard hints). */
  touchUsed = false;
  tiltActive = false;
  /** The phone is upright: one thumb flies, so buttons are taps and nothing is held. */
  oneThumb = false;
  /** What a tap has left running (a burn, a burst, the brake). */
  readonly taps = new TapActions();

  private readonly root: HTMLDivElement;
  private readonly pending = new Set<Action>();
  private readonly keys = new Set<string>();
  private settings: Settings;

  // Stick
  private readonly stickZone: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private stickPointer = -1;
  private stickX = 0;
  private stickY = 0;
  private originX = 0;
  private originY = 0;

  // Throttle
  private readonly throttleEl: HTMLDivElement;
  private readonly throttleFill: HTMLDivElement;
  private throttlePointer = -1;
  /** The speed setting before the ends are snapped. */
  private throttleRaw = 0.6;

  // Buttons
  private readonly held = { fire: false, boost: false, brake: false, rollLeft: false, rollRight: false };
  private readonly dockButton: HTMLButtonElement;
  private readonly cruiseButton: HTMLButtonElement;
  private readonly assistButton: HTMLButtonElement;
  private readonly missileButton: HTMLButtonElement;
  private readonly missileCount: HTMLSpanElement;
  private readonly flareButton: HTMLButtonElement;
  private flareShown: FlareState = 'hidden';
  private readonly targetButton: HTMLButtonElement;
  private readonly fireButton: HTMLButtonElement;
  private readonly boostButton: HTMLButtonElement;
  private readonly brakeButton: HTMLButtonElement;
  /** Upright only: says the guns will open up by themselves, and lights while they do. */
  private readonly autoChip: HTMLDivElement;
  private autoShown = '';
  private readonly rollButtons: HTMLButtonElement[] = [];
  /** The controls the pilot can move and resize. */
  private readonly movable = new Map<ControlId, HTMLElement>();
  private arranging = false;
  private readonly hiddenBefore = new Map<HTMLElement, boolean>();
  /** What the controls tour can point at. */
  private readonly shown = new Map<TourTarget, HTMLElement>();
  private touring = false;
  private dockHidden = true;
  private cruiseState = '';
  private missilesShown = -1;

  // Tilt
  private tiltSteer = 0;
  private tiltPitch = 0;
  private baseSteer = 0;
  private basePitch = 0;
  private needCalibration = true;
  private tiltListening = false;

  // Game controller
  private readonly padReader = new PadReader();
  /** True while a controller is being read. */
  padActive = false;

  // Keyboard smoothing
  private keyPitch = 0;
  private keyYaw = 0;
  private keyRoll = 0;

  constructor(parent: HTMLElement, settings: Settings) {
    this.settings = settings;
    this.flight.assist = settings.assist;
    const root = document.createElement('div');
    root.className = 'controls';
    parent.appendChild(root);
    this.root = root;

    // --- Steering stick: appears wherever the left thumb lands -------------
    this.stickZone = document.createElement('div');
    this.stickZone.className = 'stick-zone';
    this.stickBase = document.createElement('div');
    this.stickBase.className = 'stick-base';
    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'stick-knob';
    this.stickBase.appendChild(this.stickKnob);
    this.stickZone.appendChild(this.stickBase);
    root.appendChild(this.stickZone);
    this.bindStick();

    // --- Throttle strip ----------------------------------------------------
    this.throttleEl = document.createElement('div');
    this.throttleEl.className = 'throttle';
    this.throttleEl.setAttribute('aria-label', 'Throttle');
    this.throttleFill = document.createElement('div');
    this.throttleFill.className = 'throttle-fill';
    this.throttleEl.appendChild(this.throttleFill);
    const throttleMark = document.createElement('i');
    this.throttleEl.appendChild(throttleMark);
    root.appendChild(this.throttleEl);
    this.bindThrottle();

    // --- Action buttons ----------------------------------------------------
    const fire = button(root, 'btn-fire', 'fire', 'Fire lasers');
    const boost = button(root, 'btn-boost', 'boost', 'Boost');
    const brake = button(root, 'btn-brake', 'brake', 'Brake');
    this.hold(fire, 'fire', () => this.taps.tapFire());
    this.hold(boost, 'boost', () => this.taps.tapBoost());
    this.hold(brake, 'brake', () => this.taps.tapBrake());
    this.fireButton = fire;
    this.boostButton = boost;
    this.brakeButton = brake;
    this.autoChip = document.createElement('div');
    this.autoChip.className = 'auto-chip combat-only';
    this.autoChip.append(document.createElement('i'), document.createTextNode('Auto-fire'));
    root.appendChild(this.autoChip);
    // Weapons controls only appear when there is something to shoot at.
    this.missileButton = button(root, 'btn-missile combat-only', 'missile', 'Launch missile');
    this.missileCount = document.createElement('span');
    this.missileCount.className = 'count';
    this.missileButton.appendChild(this.missileCount);
    this.tap(this.missileButton, 'missile');
    // Only on screen while a missile is in the air; it lights when a flare would work.
    this.flareButton = button(root, 'btn-flare flare-hidden', 'flare', 'Flare', 'Flare');
    this.flareButton.hidden = true;
    this.tap(this.flareButton, 'flare');
    this.targetButton = button(root, 'btn-target combat-only', 'target', 'Next target');
    this.tap(this.targetButton, 'target');
    this.cruiseButton = button(root, 'btn-cruise', 'cruise', 'Cruise drive');
    this.tap(this.cruiseButton, 'cruise');
    this.dockButton = button(root, 'btn-dock', 'dock', 'Dock', 'Dock');
    this.tap(this.dockButton, 'dock');
    this.dockButton.hidden = true;

    const top = document.createElement('div');
    top.className = 'top-buttons';
    root.appendChild(top);
    this.assistButton = button(top, 'btn-small full-only', 'assist', 'Flight assist');
    this.tap(this.assistButton, 'assist');
    const corner: [TourTarget, IconName, string, Action, string][] = [
      ['ship', 'ship', 'Ship and upgrades', 'ship', ''],
      ['view', 'view', 'Change view', 'camera', ''],
      ['map', 'map', 'System map', 'map', ''],
      ['pause', 'pause', 'Pause', 'pause', ' btn-pause'],
    ];
    for (const [target, glyph, name, action, extra] of corner) {
      const el = button(top, `btn-small${extra}`, glyph, name);
      this.tap(el, action);
      this.shown.set(target, el);
    }

    const rollLeft = button(root, 'btn-roll btn-roll-left', 'rollLeft', 'Roll left');
    const rollRight = button(root, 'btn-roll btn-roll-right', 'rollRight', 'Roll right');
    this.hold(rollLeft, 'rollLeft');
    this.hold(rollRight, 'rollRight');
    this.rollButtons.push(rollLeft, rollRight);

    const movable: [ControlId, HTMLElement][] = [
      ['fire', fire], ['boost', boost], ['brake', brake], ['missile', this.missileButton], ['flare', this.flareButton], ['target', this.targetButton],
      ['cruise', this.cruiseButton], ['dock', this.dockButton], ['rollLeft', rollLeft], ['rollRight', rollRight], ['throttle', this.throttleEl],
    ];
    for (const [id, el] of movable) this.movable.set(id, el);
    // The stick rests, faint, where a thumb would fall: that is what the tour points at.
    this.shown.set('stick', this.stickBase);
    for (const id of ['throttle', 'fire', 'boost', 'brake', 'cruise', 'dock'] as const) this.shown.set(id, this.movable.get(id)!);
    // Shifts are kept as a share of the screen: work them out again when it changes shape.
    window.addEventListener('resize', () => {
      this.shapeChanged();
      this.applyLayout(this.settings.layout);
    });
    this.shapeChanged();

    this.bindKeyboard();
    this.applySettings(settings);
    this.setThrottle(this.flight.throttle);
  }

  // -------------------------------------------------------------------------
  // Touch plumbing
  // -------------------------------------------------------------------------

  /** Wide screen or upright: an upright phone is flown with one thumb. */
  private shapeChanged(): void {
    const tall = isTall(window.innerWidth, window.innerHeight);
    if (tall === this.oneThumb) return;
    this.oneThumb = tall;
    this.taps.clear();
    for (const key of Object.keys(this.held) as (keyof Input['held'])[]) this.held[key] = false;
  }

  /**
   * A button that works for as long as it is held. With one thumb flying
   * nothing can be held, so there the press is handed to `tapped` instead.
   */
  private hold(el: HTMLElement, key: keyof Input['held'], tapped?: () => void): void {
    const set = (down: boolean) => (event: PointerEvent) => {
      event.preventDefault();
      this.touchUsed = true;
      if (this.oneThumb && tapped) {
        if (down && !this.arranging && !this.touring) tapped();
        return;
      }
      this.held[key] = down;
      el.classList.toggle('down', down);
      if (down) el.setPointerCapture?.(event.pointerId);
    };
    el.addEventListener('pointerdown', set(true));
    el.addEventListener('pointerup', set(false));
    el.addEventListener('pointercancel', set(false));
    el.addEventListener('lostpointercapture', () => {
      if (this.oneThumb && tapped) return;
      this.held[key] = false;
      el.classList.remove('down');
    });
  }

  private tap(el: HTMLElement, action: Action): void {
    el.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      // These open screens (pause, map, ship, dock) under the finger that pressed them.
      hushClicks();
      this.touchUsed = true;
      this.pending.add(action);
      el.classList.add('down');
    });
    const up = () => el.classList.remove('down');
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
  }

  private bindStick(): void {
    const zone = this.stickZone;
    zone.addEventListener('pointerdown', (event) => {
      if (this.stickPointer !== -1) return;
      event.preventDefault();
      this.touchUsed = true;
      this.stickPointer = event.pointerId;
      zone.setPointerCapture?.(event.pointerId);
      const rect = zone.getBoundingClientRect();
      // Keep the whole base on screen even if the thumb lands near an edge.
      this.originX = clamp(event.clientX, rect.left + STICK_RADIUS, rect.right - STICK_RADIUS);
      this.originY = clamp(event.clientY, rect.top + STICK_RADIUS, rect.bottom - STICK_RADIUS);
      this.stickBase.style.transform = `translate3d(${this.originX - rect.left}px, ${this.originY - rect.top}px, 0)`;
      this.stickBase.classList.add('active');
      this.moveStick(event);
    });
    zone.addEventListener('pointermove', (event) => {
      if (event.pointerId === this.stickPointer) this.moveStick(event);
    });
    const release = (event: PointerEvent) => {
      if (event.pointerId !== this.stickPointer) return;
      this.stickPointer = -1;
      this.stickX = 0;
      this.stickY = 0;
      this.stickBase.classList.remove('active');
      this.stickKnob.style.transform = 'translate3d(0,0,0)';
    };
    zone.addEventListener('pointerup', release);
    zone.addEventListener('pointercancel', release);
  }

  private moveStick(event: PointerEvent): void {
    let dx = event.clientX - this.originX;
    let dy = event.clientY - this.originY;
    const length = Math.hypot(dx, dy);
    if (length > STICK_RADIUS) {
      dx *= STICK_RADIUS / length;
      dy *= STICK_RADIUS / length;
    }
    this.stickX = dx / STICK_RADIUS;
    this.stickY = dy / STICK_RADIUS;
    this.stickKnob.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  }

  private bindThrottle(): void {
    const el = this.throttleEl;
    const set = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      this.setThrottle(1 - (event.clientY - rect.top) / rect.height);
    };
    el.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      this.touchUsed = true;
      this.throttlePointer = event.pointerId;
      el.setPointerCapture?.(event.pointerId);
      this.taps.speedSet();
      set(event);
    });
    el.addEventListener('pointermove', (event) => {
      if (event.pointerId === this.throttlePointer) set(event);
    });
    const release = (event: PointerEvent) => {
      if (event.pointerId === this.throttlePointer) this.throttlePointer = -1;
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }

  setThrottle(value: number): void {
    const v = clamp(value, 0, 1);
    this.throttleRaw = v;
    // Snap the ends so "stop" and "full" are easy to hit without looking.
    this.flight.throttle = snapThrottle(v);
    this.throttleFill.style.transform = `scaleY(${this.flight.throttle})`;
  }

  /**
   * Eases the speed setting up or down (keys, controller). It works from the
   * unsnapped value: stepping from the snapped one would never leave either
   * end, because a small step from 0 lands back inside the snap.
   */
  private nudgeThrottle(delta: number): void {
    this.setThrottle(this.throttleRaw + delta);
  }

  private bindKeyboard(): void {
    const taps: Record<string, Action> = { KeyZ: 'flare', KeyB: 'missile', KeyT: 'target', KeyC: 'camera', KeyG: 'dock', KeyM: 'map', Escape: 'pause', KeyP: 'pause', KeyJ: 'cruise', KeyV: 'assist', KeyU: 'ship' };
    window.addEventListener('keydown', (event) => {
      // Letters typed into the ship's name are not flight commands.
      if (typing(event)) return;
      if (event.repeat || event.metaKey || event.ctrlKey) return;
      this.keys.add(event.code);
      const action = taps[event.code];
      if (action) this.pending.add(action);
      if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
    });
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  // -------------------------------------------------------------------------
  // Tilt
  // -------------------------------------------------------------------------

  /**
   * Starts tilt steering. Must be called from a tap: iOS only shows its
   * motion-permission prompt in response to a user gesture.
   */
  async enableTilt(): Promise<boolean> {
    if (typeof DeviceMotionEvent === 'undefined') return false;
    const gate = DeviceMotionEvent as unknown as MotionPermission;
    if (typeof gate.requestPermission === 'function') {
      try {
        if ((await gate.requestPermission()) !== 'granted') return false;
      } catch {
        return false;
      }
    }
    if (!this.tiltListening) {
      this.tiltListening = true;
      window.addEventListener('devicemotion', (event) => {
        const g = event.accelerationIncludingGravity;
        if (!g || g.x === null || g.y === null || g.z === null) return;
        const { steer, pitch } = tiltAngles(g.x, g.y, g.z);
        // Light smoothing: accelerometers are noisy and thumbs shake the phone.
        this.tiltSteer += angleDelta(steer, this.tiltSteer) * 0.25;
        this.tiltPitch += (pitch - this.tiltPitch) * 0.25;
        if (this.needCalibration) {
          this.needCalibration = false;
          this.tiltSteer = steer;
          this.tiltPitch = pitch;
          this.baseSteer = steer;
          this.basePitch = pitch;
        }
        this.tiltActive = true;
      });
    }
    this.calibrateTilt();
    return true;
  }

  /** Takes the way the phone is held right now as "centred". */
  calibrateTilt(): void {
    this.needCalibration = true;
  }

  // -------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------

  applySettings(settings: Settings): void {
    this.settings = settings;
    for (const el of this.rollButtons) el.hidden = !settings.rollButtons;
    this.root.classList.toggle('full', settings.hud === 'full');
    // On the page root, because the flight display has to make room as well as the controls.
    document.documentElement.classList.toggle('lefty', settings.leftHanded);
    this.applyLayout(settings.layout);
  }

  /** Puts each control where the pilot moved it to, at the size they chose. */
  applyLayout(layout: ControlLayout): void {
    const width = this.root.clientWidth || window.innerWidth;
    const height = this.root.clientHeight || window.innerHeight;
    for (const [id, el] of this.movable) {
      // What the pilot arranged was arranged for the wide screen; upright, the controls stand as designed.
      const placement = this.oneThumb ? undefined : layout[id];
      if (!placement) {
        el.style.removeProperty('--dx');
        el.style.removeProperty('--dy');
        el.style.removeProperty('--s');
        continue;
      }
      el.style.setProperty('--dx', `${(placement.x * width).toFixed(1)}px`);
      el.style.setProperty('--dy', `${(placement.y * height).toFixed(1)}px`);
      el.style.setProperty('--s', placement.scale.toFixed(3));
    }
  }

  /** A control that can be arranged, or null while it is switched off (the roll buttons). */
  controlElement(id: ControlId): HTMLElement | null {
    const el = this.movable.get(id) ?? null;
    if (el && (id === 'rollLeft' || id === 'rollRight') && !this.settings.rollButtons) return null;
    return el;
  }

  /**
   * While the controls are being arranged every one of them is on show,
   * whatever the game would have up, and none of them does anything.
   */
  setArranging(on: boolean): void {
    if (on === this.arranging) return;
    this.arranging = on;
    this.root.classList.toggle('arranging', on);
    for (const key of Object.keys(this.held) as (keyof Input['held'])[]) this.held[key] = false;
    this.pending.clear();
    for (const [id, el] of this.movable) {
      if (on) {
        this.hiddenBefore.set(el, Boolean(el.hidden));
        if (this.controlElement(id)) el.hidden = false;
      } else {
        el.hidden = this.hiddenBefore.get(el) ?? el.hidden;
        el.classList.remove('down', 'picked');
      }
    }
    if (!on) this.hiddenBefore.clear();
  }

  /** The control the tour means by a name. */
  tourElement(target: TourTarget): HTMLElement | null {
    return this.shown.get(target) ?? null;
  }

  /**
   * While the controls tour is up the dock button is on show with the rest,
   * so it can be pointed at, and nothing changes under the pilot's eyes.
   */
  setTouring(on: boolean): void {
    if (on === this.touring) return;
    this.touring = on;
    this.root.classList.toggle('touring', on);
    for (const key of Object.keys(this.held) as (keyof Input['held'])[]) this.held[key] = false;
    this.pending.clear();
    if (on) {
      this.dockHidden = Boolean(this.dockButton.hidden);
      this.dockButton.hidden = false;
    } else {
      this.dockButton.hidden = this.dockHidden;
    }
  }

  /** True once, when the action was requested since the last call. */
  consume(action: Action): boolean {
    return this.pending.delete(action);
  }

  clearActions(): void {
    this.pending.clear();
    this.fire = false;
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) {
      this.taps.clear();
      for (const key of Object.keys(this.held) as (keyof Input['held'])[]) this.held[key] = false;
      this.stickPointer = -1;
      this.stickX = 0;
      this.stickY = 0;
      this.stickBase.classList.remove('active');
    }
  }

  /**
   * Reflects game state on the contextual buttons.
   * @param combat hostiles are close enough to fight: show the weapons controls
   * @param cockpit first-person view: keep the bottom-centre buttons clear of the dashboard
   */
  setContext(canDock: boolean, cruise: 'off' | 'charging' | 'on' | 'locked', assist: boolean, missiles: number, combat: boolean, cockpit: boolean): void {
    if (this.arranging || this.touring) return;
    if (this.dockButton.hidden === canDock) this.dockButton.hidden = !canDock;
    if (cruise !== this.cruiseState && !this.cruiseButton.classList.contains('down')) {
      this.cruiseState = cruise;
      this.cruiseButton.className = `btn btn-cruise cruise-${cruise}`;
    }
    this.assistButton.classList.toggle('off', !assist);
    this.root.classList.toggle('combat', combat);
    this.root.classList.toggle('cockpit', cockpit);
    if (missiles !== this.missilesShown) {
      this.missilesShown = missiles;
      this.missileCount.textContent = String(missiles);
      this.missileButton.classList.toggle('empty', missiles === 0);
    }
  }

  /** The flare button: hidden with no missile about, lit when a flare let go now would work. */
  setFlare(state: FlareState): void {
    if (this.arranging) return;
    if (state === this.flareShown) return;
    this.flareShown = state;
    this.flareButton.hidden = state === 'hidden';
    this.flareButton.className = `btn btn-flare flare-${state}`;
  }

  /**
   * The chip that stands in for the fire button when the guns look after themselves.
   * @param armed the pilot has auto-fire switched on
   * @param firing the guns are firing by themselves right now
   */
  setAuto(armed: boolean, firing: boolean): void {
    const state = !armed ? 'off' : firing ? 'firing' : 'armed';
    if (state === this.autoShown) return;
    this.autoShown = state;
    this.autoChip.hidden = !armed;
    this.autoChip.classList.toggle('firing', firing);
  }

  update(dt: number): void {
    const keys = this.keys;
    const key = (code: string) => (keys.has(code) ? 1 : 0);
    const settings = this.settings;

    // Keyboard axes ease in and out so taps give small corrections.
    const ease = Math.min(1, dt * 7);
    this.keyPitch += (key('KeyS') + key('ArrowDown') - key('KeyW') - key('ArrowUp') - this.keyPitch) * ease;
    this.keyYaw += (key('KeyD') + key('ArrowRight') - key('KeyA') - key('ArrowLeft') - this.keyYaw) * ease;
    this.keyRoll += (key('KeyE') - key('KeyQ') - this.keyRoll) * ease;
    if (keys.has('KeyR')) this.nudgeThrottle(dt * 0.7);
    if (keys.has('KeyF')) this.nudgeThrottle(-dt * 0.7);

    // Stick: pulling down raises the nose, like a flight stick. Invert flips it.
    let pitch = shapeAxis(this.stickY) + this.keyPitch;
    let yaw = shapeAxis(this.stickX) + this.keyYaw;

    // A controller adds to whatever the screen and keys are doing; nothing is switched off.
    const pad = this.readPad();
    if (pad.active) {
      pitch += shapeAxis(pad.y, PAD_DEAD_ZONE);
      yaw += shapeAxis(pad.x, PAD_DEAD_ZONE);
      const speed = shapeAxis(pad.throttle, PAD_DEAD_ZONE);
      if (speed !== 0) this.nudgeThrottle(speed * dt * 0.8);
      for (const action of pad.taps) this.pending.add(action);
      if (pad.start) this.pending.add('pause');
    }
    const padRoll = pad.active ? shapeAxis(pad.roll, PAD_DEAD_ZONE) : 0;

    if (settings.control === 'tilt' && this.tiltActive) {
      const steer = angleDelta(this.tiltSteer, this.baseSteer);
      const lean = this.tiltPitch - this.basePitch;
      yaw += shapeAxis(clamp(steer / TILT_RANGE, -1, 1), TILT_DEAD / TILT_RANGE);
      // Leaning the top of the phone toward you pulls the nose up.
      pitch += shapeAxis(clamp(-lean / TILT_RANGE, -1, 1), TILT_DEAD / TILT_RANGE);
    }
    if (settings.invertY) pitch = -pitch;

    const flight = this.flight;
    flight.pitch = clamp(pitch * settings.sensitivity, -1, 1);
    flight.yaw = clamp(yaw * settings.sensitivity, -1, 1);
    flight.roll = clamp(this.keyRoll + padRoll + (this.held.rollRight ? 1 : 0) - (this.held.rollLeft ? 1 : 0), -1, 1);
    // With one thumb a tap leaves these running: see TapActions.
    const taps = this.taps;
    taps.update(dt);
    if (this.oneThumb && !this.arranging && !this.touring) {
      this.boostButton.classList.toggle('down', taps.burn > 0);
      this.fireButton.classList.toggle('down', taps.burst > 0);
      this.brakeButton.classList.toggle('down', taps.braking);
    }
    flight.boost = this.held.boost || taps.burn > 0 || keys.has('ShiftLeft') || keys.has('ShiftRight') || (pad.active && pad.boost);
    flight.brake = this.held.brake || taps.braking || keys.has('KeyX') || (pad.active && pad.brake);
    this.fire = this.held.fire || taps.burst > 0 || keys.has('Space') || (pad.active && pad.fire);
  }

  private readPad(): PadFrame {
    // Some browsers only hand pads out in secure contexts, and old ones not at all.
    const pads = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : null;
    const frame = this.padReader.read(pickPad(pads));
    this.padActive = frame.active;
    return frame;
  }

  /**
   * For when the game is not flying (a menu is up, or the ship is docked):
   * reads the controller and reports whether Start was just pressed, so a
   * menu opened from the pad can be closed from the pad.
   */
  padStart(): boolean {
    return this.readPad().start;
  }

  /** True while the player is actively steering (used to yield the nav assist). */
  get steering(): boolean {
    return Math.abs(this.flight.pitch) > 0.05 || Math.abs(this.flight.yaw) > 0.05;
  }
}
