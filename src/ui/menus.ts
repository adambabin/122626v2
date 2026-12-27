import type { QualityLevel } from '../engine/quality';
import type { Settings } from '../systems/save';
import { add, button, clear, el } from './dom';

/**
 * Title screen, pause menu, settings, help and the "ship lost" screen.
 */

export interface MenuHost {
  settings(): Settings;
  /** Called after any setting changes so the game can apply and save it. */
  settingsChanged(): void;
  start(newGame: boolean): void;
  resume(): void;
  quitToTitle(): void;
  openMap(): void;
  respawn(): void;
  /** Must be called from a tap: iOS asks for motion permission here. */
  enableTilt(): Promise<boolean>;
  calibrateTilt(): void;
  eraseSave(): void;
  sound(kind: 'click' | 'deny'): void;
}

const HOW_TO: readonly [string, string][] = [
  ['Left thumb', 'Drag anywhere to steer. Pull down to climb.'],
  ['THR strip', 'Slide to set your speed.'],
  ['FIRE / MSL', 'Lasers, and homing missiles for a locked target.'],
  ['BOOST / BRAKE', 'Afterburner (uses power) and retro-thrust.'],
  ['CRUISE', 'Spool the cruise drive to cross the system. It steers itself to your course.'],
  ['MAP', 'Pick a destination and set a course.'],
  ['DOCK', 'Appears when you are slow and close to a station.'],
  ['TGT / CAM / FA', 'Cycle targets, change view, toggle flight assist.'],
];

export class Menus {
  private readonly title = el('div', 'screen title');
  private readonly overlay = el('div', 'overlay');
  private readonly titleButtons = el('div', 'menu-row');
  private eraseArmed = false;

  constructor(
    parent: HTMLElement,
    private readonly host: MenuHost,
  ) {
    add(this.title, el('h1', 'logo', 'VG18'), el('p', 'tagline', 'Fly the Helion system'), this.titleButtons, el('p', 'fineprint', 'Best with sound on. Add to Home Screen for full-screen play.'));
    this.title.hidden = true;
    this.overlay.hidden = true;
    add(parent, this.title, this.overlay);
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  showTitle(hasSave: boolean): void {
    clear(this.titleButtons);
    const click = (fn: () => void) => () => {
      this.host.sound('click');
      fn();
    };
    if (hasSave) {
      this.titleButtons.appendChild(button('pill primary', 'Continue', click(() => this.host.start(false))));
      this.titleButtons.appendChild(button('pill', 'New Game', click(() => this.confirmNewGame())));
    } else {
      this.titleButtons.appendChild(button('pill primary', 'Launch', click(() => this.host.start(true))));
    }
    this.titleButtons.appendChild(button('pill', 'Settings', click(() => this.showSettings(() => this.close()))));
    this.titleButtons.appendChild(button('pill', 'How to Fly', click(() => this.showHelp(() => this.close()))));
    this.title.hidden = false;
  }

  hideTitle(): void {
    this.title.hidden = true;
  }

  close(): void {
    this.overlay.hidden = true;
    clear(this.overlay);
  }

  private panel(titleText: string, narrow = true): { body: HTMLElement; foot: HTMLElement } {
    clear(this.overlay);
    const panel = el('div', narrow ? 'panel narrow' : 'panel');
    const head = el('div', 'panel-head');
    head.appendChild(el('h2', '', titleText));
    const body = el('div', 'panel-body');
    const foot = el('div', 'panel-foot');
    add(panel, head, body, foot);
    this.overlay.appendChild(panel);
    this.overlay.hidden = false;
    return { body, foot };
  }

  private confirmNewGame(): void {
    const { body, foot } = this.panel('New Game');
    body.appendChild(el('p', '', 'Starting over erases your pilot: credits, ship, upgrades and discoveries.'));
    foot.appendChild(button('pill small', 'Cancel', () => this.close()));
    foot.appendChild(
      button('pill small danger', 'Erase and start', () => {
        this.close();
        this.host.start(true);
      }),
    );
  }

  showPause(): void {
    const { body, foot } = this.panel('Paused');
    const row = el('div', 'menu-row');
    const click = (fn: () => void) => () => {
      this.host.sound('click');
      fn();
    };
    add(
      row,
      button('pill primary', 'Resume', click(() => this.host.resume())),
      button('pill', 'System Map', click(() => this.host.openMap())),
      button('pill', 'Settings', click(() => this.showSettings(() => this.showPause()))),
      button('pill', 'How to Fly', click(() => this.showHelp(() => this.showPause()))),
    );
    body.appendChild(row);
    foot.appendChild(button('pill small', 'Save and quit to title', click(() => this.host.quitToTitle())));
  }

  showHelp(back: () => void): void {
    const { body, foot } = this.panel('How to Fly', false);
    const grid = el('div', 'howto');
    for (const [key, text] of HOW_TO) {
      const row = el('div');
      add(row, el('b', '', key), text);
      grid.appendChild(row);
    }
    body.appendChild(grid);
    body.appendChild(el('p', 'muted', 'Keyboard: WASD / arrows steer, R F throttle, Shift boost, X brake, Space fire, B missile, J cruise, T target, C camera, M map, G dock, V assist.'));
    foot.appendChild(button('pill small primary', 'Got it', back));
  }

  showDeath(lines: readonly string[]): void {
    const { body, foot } = this.panel('Ship Lost');
    body.appendChild(el('p', 'big', 'DESTROYED'));
    for (const line of lines) body.appendChild(el('p', 'muted', line));
    foot.appendChild(button('pill small primary', 'Launch replacement', () => this.host.respawn()));
  }

  showSettings(back: () => void): void {
    const { body, foot } = this.panel('Settings', false);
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

    body.appendChild(el('h3', '', 'Graphics & sound'));
    seg<QualityLevel>('Quality', [['Auto', 'auto'], ['Low', 'low'], ['Med', 'medium'], ['High', 'high']], () => s.quality, (v) => void (s.quality = v));
    body.appendChild(el('p', 'muted', 'Auto adjusts resolution to hold a smooth frame rate. Star and asteroid density change on next launch.'));
    slider('Sound effects', 0, 1, () => s.sfx, (v) => (s.sfx = v));
    slider('Music', 0, 1, () => s.music, (v) => (s.music = v));

    body.appendChild(el('h3', '', 'Pilot data'));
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

    foot.appendChild(button('pill small primary', 'Done', back));
  }
}
