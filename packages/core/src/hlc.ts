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
