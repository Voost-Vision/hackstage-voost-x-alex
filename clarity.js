// Both paths add the same bounded high-frequency component to the display.
// The detector's source canvas is only ever read here.
export function sharpen({width, height, data}, amount, out = new Uint8ClampedArray(data.length)) {
  const stride = width * 4, gain = amount / 100;
  for (let y = 0; y < height; y++) {
    const top = y ? -stride : 0, bottom = y+1 < height ? stride : 0;
    for (let x = 0; x < width; x++) {
      const i = y * stride + x * 4, left = x ? -4 : 0, right = x+1 < width ? 4 : 0;
      for (let c = i; c < i+3; c++) {
        const blur = (data[c+left] + data[c+right] + data[c+top] + data[c+bottom]) * .25;
        out[c] = data[c] + gain * Math.max(-36, Math.min(36, data[c]-blur));
      }
      out[i+3] = data[i+3];
    }
  }
  return out;
}

function graphics() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {antialias:false, depth:false, failIfMajorPerformanceCaveat:true});
  if (!gl) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  if (/swiftshader|llvmpipe|softpipe|software|basic render|warp/i.test(renderer)) return null;
  const program = gl.createProgram();
  function attach(type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
    }`);
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D frame;
    uniform float gain;
    out vec4 colour;
    vec4 readPixel(ivec2 p) {
      return texelFetch(frame, clamp(p, ivec2(0), textureSize(frame,0)-1), 0);
    }
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      vec4 c = readPixel(p);
      vec3 blur = (readPixel(p+ivec2(1,0)) + readPixel(p-ivec2(1,0))
                 + readPixel(p+ivec2(0,1)) + readPixel(p-ivec2(0,1))).rgb * 0.25;
      colour = vec4(c.rgb + gain * clamp(c.rgb-blur, -36.0/255.0, 36.0/255.0), c.a);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const gain = gl.getUniformLocation(program, 'gain');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return (source, ctx, amount) => {
    if (canvas.width !== source.width || canvas.height !== source.height) {
      canvas.width = source.width;
      canvas.height = source.height;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.uniform1f(gain, amount / 100);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL');
    ctx.drawImage(canvas, 0, 0);
    return /nvidia|radeon|amd|intel|apple|adreno|mali|powervr/i.test(renderer)
      ? 'GPU · WebGL 2' : 'WebGL 2 · GPU neconfirmat';
  };
}

export class LiveClarity {
  constructor(create = graphics) {
    this.create = create;
  }
  draw(source, ctx, amount) {
    if (!amount) {
      ctx.drawImage(source, 0, 0);
      return 'Original · filtru oprit';
    }
    try {
      if (this.gpu === undefined) this.gpu = this.create();
      if (this.gpu) return this.gpu(source, ctx, amount);
    } catch { this.gpu = null; }
    const {width,height} = source;
    try {
      const frame = source.getContext('2d').getImageData(0, 0, width, height);
      const image = ctx.createImageData(width, height);
      sharpen(frame, amount, image.data);
      ctx.putImageData(image, 0, 0);
      return 'CPU · filtru live';
    } catch {
      ctx.drawImage(source, 0, 0);
      return 'Original · filtru indisponibil';
    }
  }
}
