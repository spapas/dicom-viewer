// WebGL2 GPU ray-marcher for the 3D view (Volume + MIP styles).
// Grid limits are picked adaptively from the GPU texture size, device memory and
// a byte budget; upload failures step down to the next smaller grid.
const GRID_CANDIDATES = [512, 384, 320, 256, 208, 160, 128, 96];
const GRID_PREFERRED_FINE = 512;
const GRID_PREFERRED_COARSE = 256;
const GRID_BUDGET_FINE = 96 * 1024 * 1024;
const GRID_BUDGET_COARSE = 24 * 1024 * 1024;
const BYTES_PER_VOXEL = 2;
const MAX_SLICES = 220;
const ROTATE_SENSITIVITY = 0.009;
const MAX_PITCH = 1.45;
const MIN_WINDOW_WIDTH = 1;
const VOLUME_T0 = 0.36;
const VOLUME_T1 = 0.86;
const VOLUME_OPACITY = 0.5;
// MR has arbitrary signal units and most tissue sits near the window low. Its auto
// volume transfer starts at the window floor (shifted low + T0 = window low), ramps
// earlier, stays translucent and brightens the base mapping.
const MR_VOLUME_LOW_SHIFT = 0.3;
const MR_VOLUME_T0 = 0.3;
const MR_VOLUME_T1 = 0.85;
const MR_VOLUME_OPACITY = 0.06;
const VOLUME_EARLY_EXIT = 0.985;
const STEP_FACTOR_FINE = 0.8;
const STEP_FACTOR_PREVIEW = 1.5;
const MAX_STEPS = 420;
const INTERACTIVE_SCALE = 0.5;
const MIN_FINAL_SCALE = 1.25;
const MAX_RENDER_DPR = 2;
// Anti-aliasing: rotated-grid subpixel offsets + per-sample ray jitter on final frames.
const SAMPLES_FINE = 4;
const SAMPLES_COARSE = 2;
const AA_OFFSETS_4 = [
  [-0.375, -0.125],
  [0.125, -0.375],
  [0.375, 0.125],
  [-0.125, 0.375],
];
const AA_OFFSETS_2 = [
  [-0.25, -0.25],
  [0.25, 0.25],
];
const GOLDEN_RATIO = 0.61803398875;
const ROTATE_STEP_YAW = 0.12;
const SPIN_SPEED = 0.55;
const REFINE_DELAY_MS = 140;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// IEEE-754 float32 -> half float bits.
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function toHalf(value) {
  f32[0] = value;
  const x = u32[0];
  let bits = (x >> 16) & 0x8000;
  let m = (x >> 12) & 0x07ff;
  const e = (x >> 23) & 0xff;
  if (e < 103) {
    return bits;
  }
  if (e > 142) {
    bits |= 0x7c00;
    bits |= e === 255 && (x & 0x007fffff) !== 0 ? 0x200 : 0;
    return bits;
  }
  if (e < 113) {
    m |= 0x0800;
    bits |= (m >> (114 - e)) + ((m >> (113 - e)) & 1);
    return bits;
  }
  bits |= ((e - 112) << 10) | (m >> 1);
  bits += m & 1;
  return bits;
}

function gridDims(volume, maxDim) {
  const factorXY = Math.max(1, Math.ceil(Math.max(volume.cols, volume.rows) / maxDim));
  const binnedXY = Math.max(volume.spacingX, volume.spacingY) * factorXY;
  let factorZ = Math.max(1, Math.round(volume.spacingZ / binnedXY));
  factorZ = Math.max(factorZ, Math.ceil(volume.slices / MAX_SLICES));
  return {
    factorXY,
    factorZ,
    cols: Math.ceil(volume.cols / factorXY),
    rows: Math.ceil(volume.rows / factorXY),
    slices: Math.ceil(volume.slices / factorZ),
  };
}

function downsample(volume, maxDim) {
  const { factorXY, factorZ, cols, rows, slices } = gridDims(volume, maxDim);
  const data = new Float32Array(cols * rows * slices);
  const src = volume.data;
  const srcCols = volume.cols;
  const srcRows = volume.rows;
  const srcStride = srcCols * srcRows;
  for (let z = 0; z < slices; z++) {
    const z0 = z * factorZ;
    const z1 = Math.min(volume.slices, z0 + factorZ);
    for (let y = 0; y < rows; y++) {
      const y0 = y * factorXY;
      const y1 = Math.min(volume.rows, y0 + factorXY);
      for (let x = 0; x < cols; x++) {
        const x0 = x * factorXY;
        const x1 = Math.min(volume.cols, x0 + factorXY);
        let sum = 0;
        let count = 0;
        let max = -Infinity;
        for (let zz = z0; zz < z1; zz++) {
          const zb = zz * srcStride;
          for (let yy = y0; yy < y1; yy++) {
            const rb = zb + yy * srcCols;
            for (let xx = x0; xx < x1; xx++) {
              const v = src[rb + xx];
              sum += v;
              count++;
              if (v > max) {
                max = v;
              }
            }
          }
        }
        data[(z * rows + y) * cols + x] = max === -Infinity ? 0 : 0.5 * (sum / Math.max(1, count)) + 0.5 * max;
      }
    }
  }
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    half[i] = toHalf(data[i]);
  }
  return {
    cols,
    rows,
    slices,
    half,
    spacingX: volume.spacingX * factorXY,
    spacingY: volume.spacingY * factorXY,
    spacingZ: volume.spacingZ * factorZ,
  };
}

const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG_BODY = `#version 300 es
precision highp float;
precision highp sampler3D;
out vec4 outColor;
uniform sampler3D uVol;
uniform vec2 uRes;
uniform vec3 uDims, uSpacing, uCenter, uRight, uUp, uDir, uLight, uLight2;
uniform vec3 uHalfBox, uClipMax;
uniform vec2 uPan, uJitter;
uniform float uWorldPerPix, uLow, uInvWidth, uInvert, uMode, uStep;
uniform float uT0, uT1, uOpacity, uEarlyExit, uRayJitter, uSampleScale, uBaseGamma, uSlab;

// Rays live in a box centered on the origin; the 3D texture expects 0..1 coordinates.
vec3 samplePos(vec3 rel) { return rel / (uDims * uSpacing) + 0.5; }

vec3 gradient(vec3 rel) {
  float h = 0.5 * min(uSpacing.x, min(uSpacing.y, uSpacing.z));
  float gx = texture(uVol, samplePos(rel + vec3(h, 0.0, 0.0))).r - texture(uVol, samplePos(rel - vec3(h, 0.0, 0.0))).r;
  float gy = texture(uVol, samplePos(rel + vec3(0.0, h, 0.0))).r - texture(uVol, samplePos(rel - vec3(0.0, h, 0.0))).r;
  float gz = texture(uVol, samplePos(rel + vec3(0.0, 0.0, h))).r - texture(uVol, samplePos(rel - vec3(0.0, 0.0, h))).r;
  return vec3(gx, gy, gz) / h;
}

void main() {
  vec2 px = gl_FragCoord.xy - 0.5 * uRes + uJitter;
  vec2 p = px * uWorldPerPix + uPan;
  vec3 ro = uRight * p.x + uUp * p.y;

  // Ray/box slab test; uClipMax shortens one axis to clip the volume.
  vec3 invDir = 1.0 / uDir;
  vec3 t0 = (-uHalfBox - ro) * invDir;
  vec3 t1 = (uClipMax - ro) * invDir;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tNear = max(max(tmin.x, tmin.y), tmin.z);
  float tFar = min(min(tmax.x, tmax.y), tmax.z);
  vec3 rgb = vec3(0.0);
  if (tNear <= tFar) {
    if (uMode > 0.5) {
      // MIP: brightest sample along the ray (optionally limited to a central slab).
      float tStart = tNear;
      float tEnd = tFar;
      if (uSlab < 0.999) {
        float tMid = 0.5 * (tNear + tFar);
        float halfSpan = 0.5 * (tFar - tNear) * uSlab;
        tStart = tMid - halfSpan;
        tEnd = tMid + halfSpan;
      }
      float best = -1e20;
      for (float t = tStart + uStep * uRayJitter; t <= tEnd; t += uStep) {
        float v = texture(uVol, samplePos(ro + uDir * t)).r;
        if (v > best) best = v;
      }
      rgb = vec3(clamp((best - uLow) * uInvWidth, 0.0, 1.0) * 255.0);
    } else {
      // Volume: front-to-back compositing with soft opacity ramp, two lights,
      // specular highlight and depth cueing for a clearer sense of depth.
      float threshold = uLow + uT0 / uInvWidth;
      float range = max(1.0, (uT1 - uT0) / uInvWidth);
      float rayLen = max(1e-4, tFar - tNear);
      vec3 keyDir = uLight;
      vec3 fillDir = uLight2;
      vec3 halfVec = normalize(keyDir - uDir);
      vec3 acc = vec3(0.0);
      float accA = 0.0;
      for (float t = tNear + uStep * uRayJitter; t <= tFar; t += uStep) {
        vec3 rel = ro + uDir * t;
        float val = texture(uVol, samplePos(rel)).r;
        if (val >= threshold) {
          float s = clamp((val - threshold) / range, 0.0, 1.0);
          float alpha = s * s * (3.0 - 2.0 * s) * uOpacity;
          vec3 g = gradient(rel);
          vec3 n = -g / max(length(g), 1e-4);
          float key = max(dot(n, keyDir), 0.0);
          float fill = max(dot(n, fillDir), 0.0);
          float spec = pow(max(dot(n, halfVec), 0.0), 24.0) * 0.22;
          // Soft ambient occlusion: probe density toward the key light (cheap self-shadowing).
          float occ = 0.0;
          for (int i = 1; i <= 3; i++) {
            float d = uStep * 1.7 * float(i);
            float sv = texture(uVol, samplePos(rel + keyDir * d)).r;
            occ += clamp((sv - threshold) / range, 0.0, 1.0) * (1.0 - 0.25 * float(i - 1));
          }
          occ = clamp(occ / 2.25, 0.0, 1.0);
          float shade = 0.2 + 0.62 * key * (1.0 - 0.55 * occ) + 0.2 * fill + spec * (1.0 - 0.45 * occ);
          float depth = clamp((t - tNear) / rayLen, 0.0, 1.0);
          float base = pow(clamp((val - uLow) * uInvWidth, 0.0, 1.0), uBaseGamma) * 255.0;
          vec3 tint = mix(vec3(0.92, 0.96, 1.0), vec3(1.0, 0.96, 0.88), smoothstep(0.35, 0.9, base / 255.0));
          float brightness = shade * (1.0 - 0.22 * depth);
          acc += (1.0 - accA) * alpha * base * tint * brightness;
          accA += (1.0 - accA) * alpha;
          if (accA >= uEarlyExit) break;
        }
      }
      rgb = clamp(acc, 0.0, 255.0);
    }
    if (uInvert > 0.5) rgb = 255.0 - rgb;
  }
  outColor = vec4(rgb / 255.0 * uSampleScale, uSampleScale);
}`;

// Fullscreen copy used to resolve the accumulation buffer to the canvas.
const BLIT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
out vec4 outColor;
void main() {
  outColor = texture(uTex, gl_FragCoord.xy / vec2(textureSize(uTex, 0)));
}`;

function linkProgram(gl, fragmentSource) {
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(`shader: ${gl.getShaderInfoLog(sh)}`);
    }
    return sh;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || 'link failed');
  }
  return program;
}

export function createGpuView({
  root,
  volume,
  window: initialWindow,
  invert = false,
  initialStyle = 'volume',
  initialPreset = null,
  initialClip = null,
  initialProfile = 'ct',
  initialSlab = 1,
  getMode,
  onWindowChange,
  onStyleChange,
  onSpinChange,
}) {
  const canvas = root.querySelector('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: false });
  if (!gl) {
    return null;
  }
  const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
  const isCt = initialProfile === 'ct';
  const preferred = coarse ? GRID_PREFERRED_COARSE : GRID_PREFERRED_FINE;
  const budget = coarse ? GRID_BUDGET_COARSE : GRID_BUDGET_FINE;

  let program;
  let blitProgram;
  try {
    program = linkProgram(gl, FRAG_BODY);
    blitProgram = linkProgram(gl, BLIT_FRAG);
  } catch (error) {
    console.warn('GPU 3D unavailable:', error);
    return null;
  }
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.getExtension('OES_texture_float_linear');
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);

  function uploadVolume(candidate) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.R16F,
      candidate.cols,
      candidate.rows,
      candidate.slices,
      0,
      gl.RED,
      gl.HALF_FLOAT,
      candidate.half,
    );
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(tex);
      return null;
    }
    return tex;
  }

  // Largest grid that fits the GPU texture limit and memory budget; step down on upload errors.
  const maxTex = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) || 0;
  const candidates = GRID_CANDIDATES.filter((maxDim) => {
    if (maxDim > preferred) {
      return false;
    }
    const dims = gridDims(volume, maxDim);
    const voxels = dims.cols * dims.rows * dims.slices;
    return Math.max(dims.cols, dims.rows, dims.slices) <= maxTex && voxels * BYTES_PER_VOXEL <= budget;
  });
  const smallest = GRID_CANDIDATES[GRID_CANDIDATES.length - 1];
  if (!candidates.includes(smallest)) {
    candidates.push(smallest);
  }
  let vol = null;
  let texture = null;
  for (const maxDim of candidates) {
    const candidate = downsample(volume, maxDim);
    const tex = uploadVolume(candidate);
    if (tex) {
      vol = candidate;
      texture = tex;
      break;
    }
    console.warn('GPU 3D: 3D texture upload failed', candidate.cols, candidate.rows, candidate.slices);
  }
  if (!vol) {
    return null;
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const blitLoc = gl.getAttribLocation(blitProgram, 'aPos');
  const blitTex = gl.getUniformLocation(blitProgram, 'uTex');

  const u = {};
  for (const name of ['uVol', 'uRes', 'uDims', 'uSpacing', 'uCenter', 'uRight', 'uUp', 'uDir', 'uLight', 'uLight2', 'uHalfBox', 'uClipMax', 'uPan', 'uJitter', 'uWorldPerPix', 'uLow', 'uInvWidth', 'uInvert', 'uMode', 'uStep', 'uT0', 'uT1', 'uOpacity', 'uEarlyExit', 'uRayJitter', 'uSampleScale', 'uBaseGamma', 'uSlab']) {
    u[name] = gl.getUniformLocation(program, name);
  }

  let windowWidth = initialWindow?.width ?? 400;
  let windowLevel = initialWindow?.level ?? 40;
  let inverted = invert;
  let style = initialStyle === 'mip' ? 'mip' : 'volume';
  let preset = initialPreset;
  let clipAxis = initialClip?.axis ?? 2;
  let clipCut = initialClip?.cut ?? 0;
  let slab = clamp(initialSlab, 0.05, 1);
  let yaw = 0.65;
  let pitch = 0.38;
  let zoom = 1;
  let panU = 0;
  let panV = 0;
  let spin = false;
  let spinSpeed = SPIN_SPEED;
  let spinRaf = 0;
  let lastSpinTs = 0;
  let rafId = 0;
  let refineTimer = 0;
  let previewPending = false;
  let destroyed = false;
  const pointers = new Map();
  let drag = null;
  let accumFbo = null;
  let accumTex = null;
  let accumW = 0;
  let accumH = 0;

  function ensureAccum(w, h) {
    if (accumFbo && accumW === w && accumH === h) {
      return;
    }
    if (accumFbo) {
      gl.deleteFramebuffer(accumFbo);
      gl.deleteTexture(accumTex);
    }
    accumTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, accumTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    accumFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, accumFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, accumTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    accumW = w;
    accumH = h;
  }

  const physW = vol.cols * vol.spacingX;
  const physH = vol.rows * vol.spacingY;
  const physD = vol.slices * vol.spacingZ;
  const radius = 0.5 * Math.hypot(physW, physH, physD);
  const baseStep = Math.min(vol.spacingX, vol.spacingY, vol.spacingZ) * STEP_FACTOR_FINE;
  const maxStep = Math.hypot(physW, physH, physD) / MAX_STEPS;
  const step = Math.max(baseStep, maxStep);
  const finalScale = Math.min(MAX_RENDER_DPR, Math.max(MIN_FINAL_SCALE, window.devicePixelRatio || 1));

  // The canvas renders in device pixels; while dragging or spinning we halve the
  // resolution for smooth interaction, then refine to full quality when idle.
  function draw(preview) {
    if (destroyed) {
      return;
    }
    const cssW = root.clientWidth;
    const cssH = root.clientHeight;
    if (!cssW || !cssH) {
      return;
    }
    const targetScale = preview ? finalScale * INTERACTIVE_SCALE : finalScale;
    const pixelW = Math.max(2, Math.round(cssW * targetScale));
    const pixelH = Math.max(2, Math.round(cssH * targetScale));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    gl.viewport(0, 0, pixelW, pixelH);
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_3D, texture);

    const cp = Math.cos(pitch);
    const dir = [cp * Math.sin(yaw), Math.sin(pitch), cp * Math.cos(yaw)];
    let right = [dir[2], 0, -dir[0]];
    const rl = Math.hypot(right[0], right[1], right[2]);
    right = rl < 1e-5 ? [1, 0, 0] : [right[0] / rl, right[1] / rl, right[2] / rl];
    const up = [
      right[1] * dir[2] - right[2] * dir[1],
      right[2] * dir[0] - right[0] * dir[2],
      right[0] * dir[1] - right[1] * dir[0],
    ];
    const halfU = 0.5 * (Math.abs(right[0]) * physW + Math.abs(right[1]) * physH + Math.abs(right[2]) * physD) * 1.04;
    const halfV = 0.5 * (Math.abs(up[0]) * physW + Math.abs(up[1]) * physH + Math.abs(up[2]) * physD) * 1.04;
    const viewHalf = Math.max(halfU, halfV);
    const minRes = Math.min(pixelW, pixelH);
    const worldPerPix = ((2 * viewHalf) / minRes) / zoom;

    const lx = -dir[0] * 0.78 + up[0] * 0.42 + right[0] * 0.46;
    const ly = -dir[1] * 0.78 + up[1] * 0.42 + right[1] * 0.46;
    const lz = -dir[2] * 0.78 + up[2] * 0.42 + right[2] * 0.46;
    const ll = Math.hypot(lx, ly, lz) || 1;
    const fx = -dir[0] * 0.3 - up[0] * 0.55 - right[0] * 0.55;
    const fy = -dir[1] * 0.3 - up[1] * 0.55 - right[1] * 0.55;
    const fz = -dir[2] * 0.3 - up[2] * 0.55 - right[2] * 0.55;
    const fl = Math.hypot(fx, fy, fz) || 1;

    // Presets bypass W/L with fixed density range and opacity; MR volume shifts the
    // base low down so tissue maps brighter while the threshold stays at the window floor.
    const windowLow = windowLevel - windowWidth / 2;
    const shiftLow = !preset && !isCt && style === 'volume';
    const low = preset ? preset.low : shiftLow ? windowLow - MR_VOLUME_LOW_SHIFT * windowWidth : windowLow;
    const width = Math.max(MIN_WINDOW_WIDTH, preset ? preset.high - preset.low : windowWidth);
    const half = [physW / 2, physH / 2, physD / 2];
    const clipMax = [...half];
    clipMax[clipAxis] = half[clipAxis] * (1 - 2 * clipCut);

    gl.uniform1i(u.uVol, 0);
    gl.uniform2f(u.uRes, pixelW, pixelH);
    gl.uniform3f(u.uDims, vol.cols, vol.rows, vol.slices);
    gl.uniform3f(u.uSpacing, vol.spacingX, vol.spacingY, vol.spacingZ);
    gl.uniform3f(u.uCenter, physW / 2, physH / 2, physD / 2);
    gl.uniform3f(u.uRight, right[0], right[1], right[2]);
    gl.uniform3f(u.uUp, up[0], up[1], up[2]);
    gl.uniform3f(u.uDir, dir[0], dir[1], dir[2]);
    gl.uniform3f(u.uLight, lx / ll, ly / ll, lz / ll);
    gl.uniform3f(u.uLight2, fx / fl, fy / fl, fz / fl);
    gl.uniform3f(u.uHalfBox, half[0], half[1], half[2]);
    gl.uniform3f(u.uClipMax, clipMax[0], clipMax[1], clipMax[2]);
    gl.uniform2f(u.uPan, panU, panV);
    gl.uniform1f(u.uWorldPerPix, worldPerPix);
    gl.uniform1f(u.uLow, low);
    gl.uniform1f(u.uInvWidth, 1 / width);
    gl.uniform1f(u.uInvert, inverted ? 1 : 0);
    gl.uniform1f(u.uMode, style === 'mip' ? 1 : 0);
    gl.uniform1f(u.uStep, preview ? step * STEP_FACTOR_PREVIEW : step);
    gl.uniform1f(u.uT0, preset ? 0 : isCt ? VOLUME_T0 : MR_VOLUME_T0);
    gl.uniform1f(u.uT1, preset ? 1 : isCt ? VOLUME_T1 : MR_VOLUME_T1);
    gl.uniform1f(u.uOpacity, preset?.opacity ?? (isCt ? VOLUME_OPACITY : MR_VOLUME_OPACITY));
    gl.uniform1f(u.uEarlyExit, VOLUME_EARLY_EXIT);
    gl.uniform1f(u.uBaseGamma, preset?.gamma ?? 1);
    gl.uniform1f(u.uSlab, slab);

    const samples = preview ? 1 : (coarse ? SAMPLES_COARSE : SAMPLES_FINE);
    if (samples <= 1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.uniform2f(u.uJitter, 0, 0);
      gl.uniform1f(u.uRayJitter, 0);
      gl.uniform1f(u.uSampleScale, 1);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }

    // Anti-aliasing: accumulate jittered subpixel passes offscreen, then resolve to canvas.
    ensureAccum(pixelW, pixelH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, accumFbo);
    gl.viewport(0, 0, pixelW, pixelH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1f(u.uSampleScale, 1 / samples);
    const offsets = samples >= 4 ? AA_OFFSETS_4 : AA_OFFSETS_2;
    for (let s = 0; s < samples; s++) {
      const offset = offsets[s % offsets.length];
      gl.uniform2f(u.uJitter, offset[0], offset[1]);
      gl.uniform1f(u.uRayJitter, (s * GOLDEN_RATIO) % 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pixelW, pixelH);
    gl.useProgram(blitProgram);
    gl.bindTexture(gl.TEXTURE_2D, accumTex);
    gl.uniform1i(blitTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(blitLoc);
    gl.vertexAttribPointer(blitLoc, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function schedule(preview = false) {
    if (destroyed) {
      return;
    }
    if (preview) {
      previewPending = true;
    }
    if (rafId) {
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const low = previewPending;
      previewPending = false;
      draw(low);
      if (low) {
        armRefine();
      }
    });
  }

  function armRefine() {
    clearTimeout(refineTimer);
    refineTimer = setTimeout(() => {
      refineTimer = 0;
      if (!destroyed && !drag && pointers.size === 0 && !spin) {
        schedule();
      }
    }, REFINE_DELAY_MS);
  }

  function setWindow(width, level, preview = false) {
    windowWidth = Math.max(MIN_WINDOW_WIDTH, width);
    windowLevel = level;
    onWindowChange?.(windowWidth, windowLevel);
    schedule(preview);
  }

  function setStyle(next) {
    const value = next === 'mip' ? 'mip' : 'volume';
    if (value === style) {
      return;
    }
    style = value;
    onStyleChange?.(style);
    schedule();
  }

  function spinLoop(ts) {
    if (!spin || destroyed) {
      spinRaf = 0;
      return;
    }
    if (!drag && pointers.size === 0) {
      const dt = lastSpinTs ? Math.min(0.05, (ts - lastSpinTs) / 1000) : 0.016;
      if (dt > 0) {
        yaw += dt * spinSpeed;
        schedule(true);
      }
    }
    lastSpinTs = ts;
    spinRaf = requestAnimationFrame(spinLoop);
  }

  function setSpin(next, speed = SPIN_SPEED) {
    spin = Boolean(next);
    spinSpeed = speed > 0 ? speed : SPIN_SPEED;
    cancelAnimationFrame(spinRaf);
    spinRaf = 0;
    lastSpinTs = 0;
    if (spin && !destroyed) {
      spinRaf = requestAnimationFrame(spinLoop);
    } else {
      schedule();
    }
    onSpinChange?.(spin);
  }

  function pinchState() {
    const pts = [...pointers.values()];
    if (pts.length < 2) {
      return null;
    }
    const [a, b] = pts;
    return {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    canvas.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      drag = { kind: 'pinch', pinch: pinchState(), zoom, panU, panV };
      return;
    }
    drag = {
      id: event.pointerId,
      kind: getMode?.() === 'window' ? 'window' : 'rotate',
      x: event.clientX,
      y: event.clientY,
      width: windowWidth,
      level: windowLevel,
      yaw,
      pitch,
    };
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    event.preventDefault();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (drag?.kind === 'pinch') {
      const pinch = pinchState();
      if (!pinch) {
        return;
      }
      zoom = clamp(drag.zoom * (pinch.dist / drag.pinch.dist), 0.6, 5);
      const scale = (2 * radius) / Math.max(1, Math.min(root.clientWidth, root.clientHeight)) / drag.zoom;
      panU = drag.panU - (pinch.mid.x - drag.pinch.mid.x) * scale;
      panV = drag.panV + (pinch.mid.y - drag.pinch.mid.y) * scale;
      schedule(true);
      return;
    }
    if (!drag || drag.id !== event.pointerId) {
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (drag.kind === 'window') {
      const w = Math.max(1, root.clientWidth);
      const h = Math.max(1, root.clientHeight);
      setWindow(drag.width * (1 + dx / w), drag.level + (dy / h) * drag.width, true);
      return;
    }
    yaw = drag.yaw + dx * ROTATE_SENSITIVITY;
    pitch = clamp(drag.pitch + dy * ROTATE_SENSITIVITY, -MAX_PITCH, MAX_PITCH);
    schedule(true);
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    canvas.releasePointerCapture?.(event.pointerId);
    pointers.delete(event.pointerId);
    if (pointers.size === 0) {
      const wasDragging = drag !== null;
      drag = null;
      if (wasDragging) {
        schedule();
      }
    } else if (pointers.size === 1) {
      const [id, pt] = [...pointers.entries()][0];
      drag = {
        id,
        kind: getMode?.() === 'window' ? 'window' : 'rotate',
        x: pt.x,
        y: pt.y,
        width: windowWidth,
        level: windowLevel,
        yaw,
        pitch,
      };
    }
  }

  function onWheel(event) {
    event.preventDefault();
    zoom = clamp(zoom * (event.deltaY > 0 ? 0.9 : 1.1), 0.6, 5);
    schedule(true);
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const observer = new ResizeObserver(() => schedule());
  observer.observe(root);

  onStyleChange?.(style);
  onSpinChange?.(false);
  schedule();
  onWindowChange?.(windowWidth, windowLevel);

  return {
    engine: 'gpu',
    getWindow: () => ({ width: windowWidth, level: windowLevel }),
    setWindow,
    getInvert: () => inverted,
    setInvert(value) {
      inverted = Boolean(value);
      schedule();
    },
    getStyle: () => style,
    setStyle,
    toggleStyle: () => setStyle(style === 'volume' ? 'mip' : 'volume'),
    zoomBy(factor) {
      zoom = clamp(zoom * factor, 0.6, 5);
      schedule();
    },
    resetView() {
      zoom = 1;
      panU = 0;
      panV = 0;
      yaw = 0.65;
      pitch = 0.38;
      schedule();
    },
    getSpin: () => spin,
    setSpin,
    toggleSpin: () => setSpin(!spin),
    setPreset(next) {
      preset = next;
      schedule();
    },
    setClip(axis, cut) {
      clipAxis = clamp(Math.round(axis), 0, 2);
      clipCut = clamp(cut, 0, 0.95);
      schedule(true);
    },
    setSlab(fraction) {
      slab = clamp(Number(fraction) || 1, 0.05, 1);
      schedule(true);
    },
    getCanvas: () => canvas,
    render: schedule,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(spinRaf);
      clearTimeout(refineTimer);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      if (accumFbo) {
        gl.deleteFramebuffer(accumFbo);
        gl.deleteTexture(accumTex);
      }
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      gl.deleteProgram(blitProgram);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
