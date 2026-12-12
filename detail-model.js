// Five local linear regressions, selected by the direction of the contrast.
// Each maps the eight differences from the centre to four subpixel residuals.
export function direction(dx, dy) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax + ay < 8) return 0;
  if (ax > 2 * ay) return 1;
  if (ay > 2 * ax) return 2;
  return dx * dy > 0 ? 3 : 4;
}

export const maxDetail = 512;

export function upscale({width, height, data, clarity = 100}, filters) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= maxDetail) ||
      data.length !== width * height * 4) throw new RangeError('Dimensiune neacceptată');
  const out = new Uint8ClampedArray(width * height * 16);
  const gain = Math.max(0, Math.min(100, clarity)) / 100;
  const stride = 4 * width, row = 2 * stride;
  const luma = i => (data[i] + 2 * data[i + 1] + data[i + 2]) * .25;
  for (let y = 0; y < height; y++) {
    const up = y ? -stride : 0, down = y + 1 < height ? stride : 0;
    for (let x = 0; x < width; x++) {
      const i = stride * y + x * 4, j = row * (2 * y) + x * 8;
      const left = x ? -4 : 0, right = x + 1 < width ? 4 : 0;
      const kernels = filters[direction(luma(i + right) - luma(i + left), luma(i + down) - luma(i + up))];
      for (let channel = 0; channel < 3; channel++) {
        const k = i + channel, centre = data[k];
        const a = data[k + up + left] - centre, b = data[k + up] - centre, c = data[k + up + right] - centre;
        const d = data[k + left] - centre, e = data[k + right] - centre;
        const f = data[k + down + left] - centre, g = data[k + down] - centre, h = data[k + down + right] - centre;
        const min = Math.min(0,a,b,c,d,e,f,g,h), max = Math.max(0,a,b,c,d,e,f,g,h);
        for (let p = 0; p < 4; p++) {
          const w = kernels[p];
          const delta = a*w[0] + b*w[1] + c*w[2] + d*w[3] + e*w[4] + f*w[5] + g*w[6] + h*w[7];
          // At zero use bilinear interpolation alone. At 100 use the model.
          const dx = p & 1 ? right : left, dy = p < 2 ? up : down;
          const linear = (3*data[k+dx] + 3*data[k+dy] + data[k+dx+dy] - 7*centre)/16;
          out[j + channel + (p & 1) * 4 + (p >> 1) * row] =
            centre + linear*(1-gain) + gain*Math.max(min, Math.min(max, delta));
        }
      }
      out[j+3] = out[j+7] = out[j+row+3] = out[j+row+7] = data[i+3];
    }
  }
  return out;
}
