import {upscale} from './detail-model.js';
import {filters} from './detail-weights.js';

self.onmessage = ({data: frame}) => {
  const start = performance.now();
  const pixels = upscale(frame, filters);
  self.postMessage({pixels, ms: performance.now() - start}, [pixels.buffer]);
};
