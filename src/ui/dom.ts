/** Tiny DOM helpers shared by every UI module. No framework: the UI is small and static. */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function add<T extends HTMLElement>(parent: HTMLElement, ...children: (HTMLElement | string)[]): T {
  for (const child of children) parent.append(child);
  return parent as T;
}

export function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Sets text only when it changed, so per-frame HUD updates don't thrash layout. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export function credits(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} cr`;
}

/** Distances: game units are metres. */
export function distance(units: number): string {
  if (units < 1000) return `${Math.round(units)} m`;
  if (units < 100_000) return `${(units / 1000).toFixed(1)} km`;
  return `${Math.round(units / 1000).toLocaleString('en-US')} km`;
}

export function speed(units: number): string {
  if (units < 2000) return `${Math.round(units)} m/s`;
  return `${(units / 1000).toFixed(1)} km/s`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, seconds);
  const minutes = Math.floor(s / 60);
  const rest = s - minutes * 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60 < 10 ? '0' : ''}${s % 60}s`;
}

export function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
