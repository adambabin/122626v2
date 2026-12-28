import type { QualityLevel } from '../engine/quality';
import { flipLayout } from '../systems/layout';
import type { AimHelp, Settings } from '../systems/save';
import { add, button, clear, el, iconButton, onBackdrop } from './dom';
import type { SchoolView } from '../systems/school';
import { icon, iconText, setIcon, type IconName } from './icons';

/**
 * Title screen, pause sheet, settings, help and the "ship lost" screen.
 *
 * Every sheet closes the same three ways: the close button in its top-right
 * corner, a tap on the dimmed area around it, or Escape on a keyboard. The
 * action a player most likely wants next (Resume, Done) is always the large
 * button nearest the thumbs.
 */

export interface MenuHost {
  settings(): Settings;
  /** Called after any setting changes so the game can apply and save it. */
  settingsChanged(): void;
  start(newGame: boolean): void;
  resume(): void;
  quitToTitle(): void;
  openMap(): void;
  openShip(): void;
  openPhoto(): void;
  respawn(): void;
  /** Must be called from a tap: iOS asks for motion permission here. */
  enableTilt(): Promise<boolean>;
  calibrateTilt(): void;
  /** Opens the screen for moving and resizing the touch controls; `back` is called when the pilot is done. */
  arrangeControls(back: () => void): void;
  eraseSave(): void;
  sound(kind: 'click' | 'deny' | 'test'): void;
  /** True when the device is actually producing sound right now. */
  soundReady(): boolean;
  /** The flight school lesson in hand, or null once the school is over. */
  school(): SchoolView | null;
  skipSchool(): void;
  restartSchool(): void;
  /** Whether the controls tour can be shown from here: only with the flight controls on screen. */
  canTour(): boolean;
  showTour(): void;
}

const HOW_TO: readonly [readonly IconName[], string, string][] = [
  [[], 'Left thumb', 'Drag anywhere on the left to steer. Pull down to climb.'],
  [[], 'Left edge', 'Slide the strip to set your speed.'],
  [['fire', 'missile'], 'Weapons', 'Lasers, and homing missiles for a locked target. The missile and target buttons appear when hostiles are near. When a missile is coming for you a Flare button appears: tap it once it lights up.'],
  [['boost', 'brake'], 'Boost and brake', 'A burst of speed (uses power), and retro-thrust.'],
  [['cruise'], 'Cruise drive', 'Crosses the system. It steers itself to your course.'],
  [['map'], 'Map', 'Pick a destination and set a course.'],
  [['ship'], 'Ship', 'Parts, upgrades and paint, any time.'],
  [['view'], 'View', 'Chase, wide, or the pilot’s seat.'],
  [['dock'], 'Dock', 'Appears when you are slow and close to a station.'],
];

/** The same, for a phone held upright and flown with one thumb. The rest of HOW_TO follows these. */
const HOW_TO_ONE_THUMB: readonly [readonly IconName[], string, string][] = [
  [[], 'One thumb', 'Drag anywhere in the lower half to steer. Pull down to climb.'],
  [[], 'Speed', 'Slide the strip on the edge and leave it where you want it.'],
  [['fire', 'missile'], 'Weapons', 'The guns open up by themselves when your nose is on a hostile. A tap on Fire shoots for two seconds. The missile and target buttons appear when hostiles are near. When a missile is coming for you a Flare button appears: tap it once it lights up.'],
  [['boost', 'brake'], 'Boost and brake', 'A tap on Boost burns for three seconds. A tap on Brake holds until you tap it again.'],
];

interface Sheet {
  body: HTMLElement;
  foot: HTMLElement;
}

interface SheetOptions {
  narrow?: boolean;
  /** One step back: the close button and Escape. Omit for a sheet that must be answered. */
  back?: () => void;
  /** Tap outside. Defaults to `back`. */
  dismiss?: () => void;
}

export class Menus {
  private readonly title = el('div', 'screen title');
  private readonly overlay = el('div', 'overlay');
  private readonly titleButtons = el('div', 'menu-row');
  private readonly titleSound: HTMLButtonElement;
  private eraseArmed = false;
  private backAction: (() => void) | null = null;
  private dismissAction: (() => void) | null = null;
  private soundNote: HTMLElement | null = null;

  constructor(
    parent: HTMLElement,
    private readonly host: MenuHost,
  ) {
    this.titleSound = iconButton('corner-button', 'sound', 'Sound', () => this.toggleMute());
    add(this.title, el('h1', 'logo', 'VG18'), el('p', 'tagline', 'Fly the Helion system'), this.titleButtons, el('p', 'fineprint', 'Add to Home Screen for full-screen play.'), this.titleSound);
    this.title.hidden = true;
    this.overlay.hidden = true;
    add(parent, this.title, this.overlay);
    onBackdrop(this.overlay, () => this.dismissAction?.());
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  /** Closes or steps back from the sheet on top. Returns false when there was nothing to close. */
  back(): boolean {
    if (!this.open || !this.backAction) return false;
    this.backAction();
    return true;
  }

  /** Keeps the sound indicators honest when audio starts, stops or is muted. */
  soundChanged(): void {
    const muted = this.host.settings().muted;
    setIcon(this.titleSound, muted ? 'mute' : 'sound');
    this.titleSound.classList.toggle('off', muted);
    this.titleSound.setAttribute('aria-label', muted ? 'Sound is muted' : 'Sound is on');
    if (this.soundNote) this.soundNote.textContent = this.soundStatus();
  }

  private soundStatus(): string {
    if (this.host.settings().muted) return 'Muted.';
    if (!this.host.soundReady()) return 'Your phone has not started the sound yet. Tap Test.';
    return 'Sound is on. If Test is silent, turn the volume up with the side buttons.';
  }

  private toggleMute(): void {
    const s = this.host.settings();
    s.muted = !s.muted;
    this.host.settingsChanged();
    this.host.sound('click');
    this.soundChanged();
  }

  private click(fn: () => void): () => void {
    return () => {
      this.host.sound('click');
      fn();
    };
  }

  showTitle(hasSave: boolean): void {
    clear(this.titleButtons);
    const toTitle = () => this.close();
    if (hasSave) {
      this.titleButtons.appendChild(button('pill primary', 'Continue', this.click(() => this.host.start(false))));
      this.titleButtons.appendChild(button('pill', 'New Game', this.click(() => this.confirmNewGame())));
    } else {
      this.titleButtons.appendChild(button('pill primary', 'Launch', this.click(() => this.host.start(true))));
    }
    this.titleButtons.appendChild(button('pill', 'Settings', this.click(() => this.showSettings(toTitle))));
    this.titleButtons.appendChild(button('pill', 'How to Fly', this.click(() => this.showHelp(toTitle))));
    this.title.hidden = false;
    this.soundChanged();
  }

  hideTitle(): void {
    this.title.hidden = true;
  }

  close(): void {
    this.overlay.hidden = true;
    this.backAction = null;
    this.dismissAction = null;
    this.soundNote = null;
    clear(this.overlay);
  }

  private sheet(titleText: string, options: SheetOptions = {}): Sheet {
    clear(this.overlay);
    this.soundNote = null;
    this.backAction = options.back ?? null;
    this.dismissAction = options.dismiss ?? options.back ?? null;
    const panel = el('div', options.narrow === false ? 'panel' : 'panel narrow');
    const head = el('div', 'panel-head');
    const back = options.back;
    const dismiss = options.dismiss ?? back;
    // One step into the pause menu there are two ways out, and both are always
    // in the header: the arrow goes back a step, the cross goes back to flying.
    if (back && dismiss !== back) head.appendChild(iconButton('tool', 'back', 'Back', this.click(back), { instant: true }));
    head.appendChild(el('h2', '', titleText));
    if (dismiss) head.appendChild(iconButton('close', 'close', 'Close', this.click(dismiss), { instant: true }));
    const body = el('div', 'panel-body');
    const foot = el('div', 'panel-foot');
    add(panel, head, body, foot);
    this.overlay.appendChild(panel);
    this.overlay.hidden = false;
    return { body, foot };
  }

  private confirmNewGame(): void {
    const cancel = () => this.close();
    const { body, foot } = this.sheet('New Game', { back: cancel });
    body.appendChild(el('p', '', 'Starting over erases your pilot: credits, ship, upgrades and discoveries.'));
    foot.appendChild(button('pill', 'Cancel', this.click(cancel)));
    foot.appendChild(
      button('pill danger', 'Erase and start', () => {
        this.close();
        this.host.start(true);
      }),
    );
  }

  showPause(): void {
    const resume = () => this.host.resume();
    const again = () => this.showPause();
    const { body, foot } = this.sheet('Paused', { back: resume });
    const s = this.host.settings();

    const resumeButton = iconButton('pill primary wide', 'play', 'Resume', this.click(resume), { instant: true, text: true });
    body.appendChild(resumeButton);

    const tiles = el('div', 'tiles');
    const tile = (glyph: IconName, label: string, action: () => void) => tiles.appendChild(iconButton('tile', glyph, label, this.click(action), { text: true }));
    tile('map', 'Map', () => this.host.openMap());
    tile('ship', 'Ship', () => this.host.openShip());
    tile('camera', 'Photo', () => this.host.openPhoto());
    tile('settings', 'Settings', () => this.showSettings(again, resume));
    tile('help', 'Help', () => this.showHelp(again, resume));
    body.appendChild(tiles);

    // What to do next, for a pilot still in flight school.
    const school = this.host.school();
    if (school && school.brief) {
      const card = el('div', 'school with-skip');
      const brief = el('div', 'school-brief');
      brief.append(...iconText(school.brief));
      card.append(el('div', 'school-title', `Flight school ${school.progress} \u00b7 ${school.title}`), brief);
      card.appendChild(
        button('pill small', 'Skip school', () => {
          this.host.skipSchool();
          this.host.sound('click');
          again();
        }),
      );
      body.appendChild(card);
    }

    // The two switches players reach for mid-flight, without opening Settings.
    const chips = el('div', 'chips');
    const chip = (glyph: () => IconName, label: () => string, on: () => boolean, flip: () => void) => {
      const node = iconButton('chip', glyph(), label(), () => {
        flip();
        this.host.settingsChanged();
        this.host.sound('click');
        setIcon(node, glyph());
        node.lastElementChild!.textContent = label();
        node.setAttribute('aria-label', label());
        node.classList.toggle('on', on());
        this.soundChanged();
      }, { text: true });
      node.classList.toggle('on', on());
      chips.appendChild(node);
    };
    chip(() => (s.muted ? 'mute' : 'sound'), () => (s.muted ? 'Sound off' : 'Sound on'), () => !s.muted, () => (s.muted = !s.muted));
    chip(() => 'assist', () => (s.assist ? 'Flight assist on' : 'Flight assist off'), () => s.assist, () => (s.assist = !s.assist));
    body.appendChild(chips);

    foot.appendChild(iconButton('pill small quiet', 'exit', 'Save and quit', this.click(() => this.host.quitToTitle()), { text: true }));
  }

  showHelp(back: () => void, dismiss: () => void = back): void {
    const { body, foot } = this.sheet('How to Fly', { narrow: false, back, dismiss });
    const grid = el('div', 'howto');
    const upright = document.documentElement.classList.contains('tall');
    const rows = upright ? [...HOW_TO_ONE_THUMB, ...HOW_TO.slice(HOW_TO_ONE_THUMB.length)] : HOW_TO;
    for (const [glyphs, key, text] of rows) {
      const row = el('div');
      const keyEl = el('b');
      for (const glyph of glyphs) keyEl.appendChild(icon(glyph));
      keyEl.append(key);
      add(row, keyEl, text);
      grid.appendChild(row);
    }
    body.appendChild(grid);
    body.appendChild(el('p', 'muted', upright ? 'Turn the phone on its side to fly with two thumbs.' : 'Hold the phone upright to fly with one thumb.'));
    body.appendChild(el('p', 'muted', 'Every menu closes with the cross in its corner, or by tapping outside it.'));
    body.appendChild(el('p', 'muted', 'Controller: left stick steers, right stick rolls and sets speed, right trigger fires, left trigger brakes, A boost, B missile, X target, Y view, click a stick for a flare, left bumper cruise, right bumper dock, Back map, Start pause or close. Menus are worked by touch.'));
    body.appendChild(el('p', 'muted', 'Keyboard: WASD / arrows steer, R F throttle, Shift boost, X brake, Space fire, B missile, Z flare, J cruise, T target, C view, M map, U ship, G dock, V assist, Esc pause or close.'));
    foot.appendChild(button('pill primary', 'Got it', this.click(back)));
  }

  showDeath(lines: readonly string[]): void {
    const { body, foot } = this.sheet('Ship Lost');
    body.appendChild(el('p', 'big', 'DESTROYED'));
    for (const line of lines) body.appendChild(el('p', 'muted', line));
    foot.appendChild(button('pill primary', 'Launch replacement', () => this.host.respawn()));
  }

  showSettings(back: () => void, dismiss: () => void = back): void {
    const { body, foot } = this.sheet('Settings', { narrow: false, back, dismiss });
    const s = this.host.settings();
    const changed = () => this.host.settingsChanged();
    this.eraseArmed = false;

    const seg = <T extends string | boolean>(label: string, options: readonly [string, T][], get: () => T, set: (value: T) => void | Promise<void>): void => {
      const row = el('div', 'setting');
      row.appendChild(el('span', '', label));
      const group = el('div', 'seg');
      const buttons: HTMLButtonElement[] = [];
      const refresh = () => buttons.forEach((b, i) => b.classList.toggle('on', options[i]![1] === get()));
      for (const [text, value] of options) {
        const b = button('', text, () => {
          this.host.sound('click');
          void Promise.resolve(set(value)).then(() => {
            refresh();
            changed();
            this.soundChanged();
          });
        });
        buttons.push(b);
        group.appendChild(b);
      }
      refresh();
      row.appendChild(group);
      body.appendChild(row);
    };

    const slider = (label: string, min: number, max: number, get: () => number, set: (value: number) => void): void => {
      const row = el('div', 'setting');
      row.appendChild(el('span', '', label));
      const input = el('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = '0.05';
      input.value = String(get());
      input.setAttribute('aria-label', label);
      input.addEventListener('input', () => {
        set(Number(input.value));
        changed();
      });
      row.appendChild(input);
      body.appendChild(row);
    };

    body.appendChild(el('h3', '', 'Screen'));
    seg('Flight display', [['Minimal', 'minimal'], ['Full', 'full']] as const, () => s.hud, (v) => void (s.hud = v));
    body.appendChild(el('p', 'muted', 'Minimal shows a readout only while it matters: gauges when they change, the scope when hostiles are near, your course when one is set. Full keeps everything up.'));

    body.appendChild(el('h3', '', 'Sound'));
    seg('Sound', [['On', false], ['Muted', true]] as const, () => s.muted, (v) => void (s.muted = v));
    const test = el('div', 'setting');
    this.soundNote = el('span', 'muted', this.soundStatus());
    test.appendChild(this.soundNote);
    test.appendChild(
      button('pill small', 'Test', () => {
        this.host.sound('test');
        // The phone may take a moment to start its audio after the tap.
        window.setTimeout(() => this.soundChanged(), 350);
      }),
    );
    body.appendChild(test);
    slider('Sound effects', 0, 1, () => s.sfx, (v) => (s.sfx = v));
    slider('Music', 0, 1, () => s.music, (v) => (s.music = v));
    seg('Ship voice', [['On', true], ['Off', false]] as const, () => s.voice, (v) => void (s.voice = v));
    body.appendChild(el('p', 'muted', 'The ship\u2019s computer says a few words at the moments that matter: shields down, hostiles inbound, cruise engaged. It uses the voice built into your phone.'));

    body.appendChild(el('h3', '', 'Controls'));
    seg(
      'Steering',
      [['Touch', 'touch'], ['Tilt', 'tilt']] as const,
      () => s.control,
      async (value) => {
        if (value === 'tilt' && !(await this.host.enableTilt())) {
          this.host.sound('deny');
          s.control = 'touch';
          tiltNote.textContent = 'Motion access was not granted. Allow Motion & Orientation for this site in Safari settings, then try again.';
          return;
        }
        s.control = value;
        tiltNote.textContent = value === 'tilt' ? 'Hold the phone how you like to play, then tap Recalibrate.' : '';
      },
    );
    const tiltNote = el('p', 'muted');
    body.appendChild(tiltNote);
    const recal = el('div', 'setting');
    recal.appendChild(el('span', '', 'Tilt centre'));
    recal.appendChild(
      button('pill small', 'Recalibrate', () => {
        this.host.sound('click');
        this.host.calibrateTilt();
      }),
    );
    body.appendChild(recal);
    seg('Invert pitch', [['Off', false], ['On', true]] as const, () => s.invertY, (v) => void (s.invertY = v));
    slider('Steering sensitivity', 0.5, 1.5, () => s.sensitivity, (v) => (s.sensitivity = v));
    seg('Flight assist', [['On', true], ['Off (Newtonian)', false]] as const, () => s.assist, (v) => void (s.assist = v));
    seg('Roll buttons', [['Hide', false], ['Show', true]] as const, () => s.rollButtons, (v) => void (s.rollButtons = v));
    seg('Layout', [['Right-handed', false], ['Left-handed', true]] as const, () => s.leftHanded, (v) => {
      if (v === s.leftHanded) return;
      s.leftHanded = v;
      // Anything the pilot has moved goes across with the rest.
      s.layout = flipLayout(s.layout);
    });
    body.appendChild(el('p', 'muted', 'Left-handed puts steering and speed under your right thumb, and the weapons under your left.'));
    // Arranging is for the wide screen: upright, the controls stand where one thumb reaches them.
    const arrange = el('div', 'setting wide-only');
    arrange.appendChild(el('span', '', 'Touch controls'));
    arrange.appendChild(
      button('pill small', Object.keys(s.layout).length ? 'Arrange (changed)' : 'Arrange', () => {
        this.host.sound('click');
        this.host.arrangeControls(() => this.showSettings(back, dismiss));
      }),
    );
    body.appendChild(arrange);
    body.appendChild(el('p', 'muted wide-only', 'Drag each button to where your thumbs want it, and make it bigger or smaller.'));
    body.appendChild(el('p', 'muted tall-only', 'Turn the phone on its side to move the buttons about. Upright, they stand where one thumb can reach them.'));
    seg('Auto-fire, phone upright', [['On', true], ['Off', false]] as const, () => s.autoFire, (v) => void (s.autoFire = v));
    body.appendChild(el('p', 'muted', 'With the phone upright you fly with one thumb. On, the guns open up by themselves when your nose is on a hostile. Either way, a tap on Fire shoots for two seconds.'));
    seg<AimHelp>('Aim help', [['Off', 'off'], ['Normal', 'normal'], ['Strong', 'strong']], () => s.aimHelp, (v) => void (s.aimHelp = v));
    body.appendChild(el('p', 'muted', 'Pulls your shots onto a target that is nearly in your sights. Off means every shot goes exactly where the nose points.'));

    body.appendChild(el('h3', '', 'Graphics'));
    seg<QualityLevel>('Quality', [['Auto', 'auto'], ['Low', 'low'], ['Med', 'medium'], ['High', 'high']], () => s.quality, (v) => void (s.quality = v));
    body.appendChild(el('p', 'muted', 'Auto adjusts resolution to hold a smooth frame rate. High adds a soft glow round the sun, engines and weapons fire. Star and asteroid density change on next launch.'));
    seg('Frame rate', [['Smooth', 'full'], ['Battery saver', 'saver']] as const, () => s.frameRate, (v) => void (s.frameRate = v));
    body.appendChild(el('p', 'muted', 'Battery saver draws 30 frames a second: the phone runs cooler and lasts longer, at some cost in smoothness.'));

    body.appendChild(el('h3', '', 'Pilot data'));
    const school = el('div', 'setting');
    school.appendChild(el('span', '', 'Flight school'));
    const schoolButton = button('pill small', 'Start again', () => {
      this.host.restartSchool();
      this.host.sound('click');
      schoolButton.textContent = 'Started: lesson 1';
    });
    school.appendChild(schoolButton);
    body.appendChild(school);
    if (this.host.canTour()) {
      const tour = el('div', 'setting');
      tour.appendChild(el('span', '', 'Controls tour'));
      tour.appendChild(
        button('pill small', 'Show me', () => {
          this.host.sound('click');
          this.host.showTour();
        }),
      );
      body.appendChild(tour);
    }
    const erase = el('div', 'setting');
    erase.appendChild(el('span', '', 'Erase all progress'));
    const eraseButton = button('pill small danger', 'Erase', () => {
      if (!this.eraseArmed) {
        this.eraseArmed = true;
        eraseButton.textContent = 'Tap again to confirm';
        return;
      }
      this.host.eraseSave();
    });
    erase.appendChild(eraseButton);
    body.appendChild(erase);

    foot.appendChild(button('pill primary', 'Done', this.click(back)));
  }
}
