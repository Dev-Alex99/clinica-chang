/** The part of a Playwright `Locator` the counter drives. */
export interface CountableTarget {
  click(): Promise<void>;
  press(key: string): Promise<void>;
  fill(value: string): Promise<void>;
}

/**
 * Counts the user's actions in a scenario, as the doctor-first success metric defines them:
 * every click and every key press (shortcuts and `Enter` to pick an option) is one action;
 * typing text is not.
 */
export class ActionCounter {
  #count = 0;

  get count(): number {
    return this.#count;
  }

  async click(target: CountableTarget): Promise<void> {
    this.#count += 1;
    await target.click();
  }

  async press(target: CountableTarget, key: string): Promise<void> {
    this.#count += 1;
    await target.press(key);
  }

  async fill(target: CountableTarget, value: string): Promise<void> {
    await target.fill(value);
  }
}
