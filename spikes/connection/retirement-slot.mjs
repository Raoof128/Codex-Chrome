// Private to the isolated retirement experiment. Uncertain upstream failures retain the slot.
export class RetirementSlot {
  #phase = 'ready';

  get phase() {
    return this.#phase;
  }

  async read(send) {
    if (this.#phase !== 'ready') throw new Error('Slot unavailable');
    this.#phase = 'in_flight';
    try {
      const result = await send();
      this.#phase = 'ready';
      return result;
    } catch (error) {
      this.#phase = 'quarantined';
      throw error;
    }
  }

  async retire(confirmExit) {
    if (this.#phase !== 'ready' && this.#phase !== 'quarantined') {
      throw new Error('Retirement unavailable');
    }
    this.#phase = 'retiring';
    try {
      if (await confirmExit() !== true) throw new Error('Exit unconfirmed');
      this.#phase = 'retired';
    } catch (error) {
      this.#phase = 'quarantined';
      throw error;
    }
  }
}
