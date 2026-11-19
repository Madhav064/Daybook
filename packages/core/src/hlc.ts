/**
 * Hybrid logical clock. Stamps look like "0001764412345678-0003-<device>"
 * and sort correctly as plain strings, so "newer edit wins" is just `a > b`.
 * It keeps moving forward even if a device's wall clock is slightly behind.
 */
export class Hlc {
  private last = 0;
  private counter = 0;

  constructor(private readonly deviceId: string) {}

  now(): string {
    const wall = Date.now();
    if (wall > this.last) {
      this.last = wall;
      this.counter = 0;
    } else {
      this.counter++;
    }
    return format(this.last, this.counter, this.deviceId);
  }

  /** Call with every stamp received from another device. */
  observe(stamp: string): void {
    const { ms, counter } = parse(stamp);
    if (ms > this.last) {
      this.last = ms;
      this.counter = counter;
    } else if (ms === this.last && counter > this.counter) {
      this.counter = counter;
    }
  }
}

function format(ms: number, counter: number, device: string): string {
  return `${String(ms).padStart(16, '0')}-${String(counter).padStart(4, '0')}-${device}`;
}

function parse(stamp: string): { ms: number; counter: number } {
  const [ms, counter] = stamp.split('-');
  return { ms: Number(ms), counter: Number(counter) };
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
