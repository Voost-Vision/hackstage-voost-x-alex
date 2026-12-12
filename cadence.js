import {holdSeconds} from './detector.js';

// Detector requires six observations, separated by five frame intervals.
const requiredIntervals = 6 - 1;
const windowSeconds = 2;

export class Cadence {
  #times = [];

  reset() {
    this.#times.length = 0;
  }

  push(time) {
    const times = this.#times;
    const last = times.at(-1);
    if (Number.isFinite(time) && time >= 0 && time !== last) {
      // Keep sparse samples measurable, but never average across an entire missed hold.
      if (last !== undefined && (time < last || time >= last + holdSeconds)) this.reset();
      times.push(time);
      while (time - times[0] > windowSeconds) times.shift();
    }
    if (times.length < 3) return {hz:null, slow:false};
    const hz = (times.length - 1) / (times.at(-1) - times[0]);
    return {hz, slow:requiredIntervals / hz > holdSeconds + 1e-9};
  }
}
