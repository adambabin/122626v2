import { add, button, el, iconButton } from './dom';
import { setIcon } from './icons';

/**
 * Photo mode's screen: nothing over the picture but a small bar along the
 * bottom. The camera itself is moved by dragging and pinching the view; this
 * is only the buttons, and the card that shows the picture just taken.
 */

export interface PhotoHost {
  /** +1 moves the camera in, −1 out. */
  zoom(direction: 1 | -1): void;
  /** Shows or hides the ship. Returns whether it is now shown. */
  toggleShip(): boolean;
  /** Takes the picture; the game answers with present() or failed(). */
  shoot(): void;
  /** Back to flying. */
  close(): void;
  sound(kind: 'click' | 'deny' | 'shutter'): void;
}

export class PhotoScreen {
  private readonly overlay = el('div', 'overlay clear photo');
  private readonly bar = el('div', 'photo-bar');
  private readonly hint = el('div', 'photo-hint', 'Drag to look round · pinch to move in and out');
  private readonly flash = el('div', 'photo-flash');
  private readonly card = el('div', 'photo-card');
  private readonly picture = el('img', 'photo-picture');
  private readonly note = el('p', 'fineprint');
  private readonly keep: HTMLButtonElement;
  private readonly shipButton: HTMLButtonElement;
  private readonly doneButton: HTMLButtonElement;
  private file: File | null = null;
  private url = '';

  constructor(
    parent: HTMLElement,
    private readonly host: PhotoHost,
  ) {
    const click = (action: () => void) => () => {
      this.host.sound('click');
      action();
    };
    this.shipButton = iconButton('photo-button on', 'ship', 'Hide the ship', click(() => {
      const shown = this.host.toggleShip();
      this.shipButton.classList.toggle('on', shown);
      this.shipButton.setAttribute('aria-label', shown ? 'Hide the ship' : 'Show the ship');
    }));
    add(
      this.bar,
      iconButton('photo-button', 'minus', 'Move the camera out', click(() => this.host.zoom(-1))),
      iconButton('photo-button', 'plus', 'Move the camera in', click(() => this.host.zoom(1))),
      this.shipButton,
      iconButton('photo-button shutter', 'camera', 'Take the picture', () => this.host.shoot()),
    );
    this.doneButton = iconButton('corner-button photo-done', 'close', 'Back to flight', click(() => this.host.close()), { instant: true });

    this.picture.alt = 'The picture just taken';
    // Acts when the finger lifts: the share sheet only opens from a completed tap.
    this.keep = iconButton('pill primary', 'share', 'Save or share', () => void this.share(), { text: true });
    const again = button('pill', 'Take another', click(() => this.back()));
    const actions = el('div', 'photo-actions');
    add(actions, this.keep, again);
    add(this.card, this.picture, actions, this.note);
    this.card.hidden = true;

    add(this.overlay, this.hint, this.bar, this.doneButton, this.card, this.flash);
    this.overlay.hidden = true;
    parent.appendChild(this.overlay);
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  /** True while the picture just taken is on show. */
  get reviewing(): boolean {
    return this.open && !this.card.hidden;
  }

  show(): void {
    this.overlay.hidden = false;
    this.shipButton.classList.add('on');
    this.shipButton.setAttribute('aria-label', 'Hide the ship');
    this.review(false);
    // Restart the hint's fade each time the mode opens.
    this.hint.classList.remove('showing');
    void this.hint.offsetWidth;
    this.hint.classList.add('showing');
  }

  hide(): void {
    this.overlay.hidden = true;
    this.forget();
  }

  /**
   * Steps back once: from the picture to the camera. Returns false when
   * there was nothing to step back from, so the caller can leave photo mode.
   */
  back(): boolean {
    if (!this.reviewing) return false;
    this.review(false);
    this.forget();
    return true;
  }

  /** The white blink of a shutter. */
  blink(): void {
    this.flash.classList.remove('go');
    void this.flash.offsetWidth;
    this.flash.classList.add('go');
  }

  /** Shows the picture just taken, with a way to keep it. */
  present(blob: Blob, name: string): void {
    if (!this.open) return;
    this.forget();
    this.file = new File([blob], name, { type: blob.type || 'image/jpeg' });
    this.url = URL.createObjectURL(blob);
    this.picture.src = this.url;
    const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [this.file] });
    setIcon(this.keep, canShare ? 'share' : 'dock');
    this.keep.lastElementChild!.textContent = canShare ? 'Save or share' : 'Download';
    this.keep.setAttribute('aria-label', canShare ? 'Save or share' : 'Download');
    this.note.textContent = canShare ? 'Choose Save Image to put it in Photos. Pressing and holding the picture works too.' : '';
    this.review(true);
  }

  failed(): void {
    this.host.sound('deny');
    if (!this.open) return;
    this.note.textContent = 'The picture could not be taken. Try again.';
  }

  private review(on: boolean): void {
    this.card.hidden = !on;
    this.bar.hidden = on;
    this.hint.hidden = on;
  }

  private async share(): Promise<void> {
    const file = this.file;
    if (!file) return;
    this.host.sound('click');
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      try {
        // Files only: a title or text would be saved as a second item by some apps.
        await navigator.share({ files: [file] });
      } catch (error) {
        // Closing the sheet without choosing is not a failure.
        if ((error as DOMException)?.name !== 'AbortError') this.note.textContent = 'The share sheet would not open. Press and hold the picture to save it.';
      }
      return;
    }
    const link = el('a');
    link.href = this.url;
    link.download = file.name;
    link.click();
    this.note.textContent = `Saved as ${file.name}.`;
  }

  private forget(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
    this.file = null;
    this.picture.removeAttribute('src');
  }
}
