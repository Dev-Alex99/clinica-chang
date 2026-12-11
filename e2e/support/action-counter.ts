/** The part of a Playwright `Locator` the counter drives. */
export interface CountableTarget {
  click(): Promise<void>;
  press(key: string): Promise<void>;
  fill(value: string): Promise<void>;
}

/**
 * Counts the user's actions in a scenario, as the doctor-first success metric defines them:
 * every click and every key press (shortcuts and `Enter` to pick an option) is one action;
 * typing text is not. Clicks are also counted apart (the mouse-route ceiling), and every action
 * is listed in order, so a report shows which steps the count is made of.
 */
export class ActionCounter {
  readonly #log: string[] = [];
  #clicks = 0;

  get count(): number {
    return this.#log.length;
  }

  get clicks(): number {
    return this.#clicks;
  }

  get log(): readonly string[] {
    return [...this.#log];
  }

  async click(target: CountableTarget, label?: string): Promise<void> {
    this.#clicks += 1;
    this.#log.push(label === undefined ? "click" : `click: ${label}`);
    await target.click();
  }

  async press(target: CountableTarget, key: string, label?: string): Promise<void> {
    this.#log.push(label === undefined ? `press: ${key}` : `press: ${key} (${label})`);
    await target.press(key);
  }

  async fill(target: CountableTarget, value: string): Promise<void> {
    await target.fill(value);
  }
}
