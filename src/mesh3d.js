// Surface (mesh) 3D view: marching tetrahedra iso-surface on a coarse grid + WebGL shading.
const MAX_DIM_FINE = 96;
const MAX_DIM_COARSE = 76;
const MIN_WINDOW_WIDTH = 1;
const MESH_T0 = 0.48;
const MESH_MR_T0 = 0.22;
const MESH_PRESET_T0 = 0.22;
const COMPONENT_MIN_SHARE = 0.02;
const ROTATE_SENSITIVITY = 0.009;
const MAX_PITCH = 1.45;
const SPIN_SPEED = 0.55;
const REBUILD_DELAY_MS = 240;
const MAX_TRIANGLES = 250000;
// Decimation + smoothing budget for the extracted surface.
const DECIMATE_ABOVE = 130000;
const SMOOTH_PASSES = 2;
const TAUBIN_LAMBDA = 0.5;
const TAUBIN_MU = -0.53;
// Standard 6-tetrahedra cube split (all tets share the 0-7 diagonal, so faces match across cubes).
const TETS = [
  [0, 1, 3, 7],
  [0, 1, 5, 7],
  [0, 2, 3, 7],
  [0, 2, 6, 7],
  [0, 4, 5, 7],
  [0, 4, 6, 7],
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function buildField(volume, maxDim) {
  const factorXY = Math.max(1, Math.ceil(Math.max(volume.cols, volume.rows) / maxDim));
  const binnedXY = Math.max(volume.spacingX, volume.spacingY) * factorXY;
  let factorZ = Math.max(1, Math.round(volume.spacingZ / binnedXY));
  factorZ = Math.max(factorZ, Math.ceil(volume.slices / 90));
  const cols = Math.ceil(volume.cols / factorXY);
  const rows = Math.ceil(volume.rows / factorXY);
  const slices = Math.ceil(volume.slices / factorZ);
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
  // Light 3x3x3 smoothing removes CT noise speckles from the iso-surface.
  const smooth = new Float32Array(data.length);
  for (let z = 0; z < slices; z++) {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let sum = 0;
        let weight = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const zz = z + dz;
          if (zz < 0 || zz >= slices) continue;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= rows) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= cols) continue;
              const w = dx === 0 && dy === 0 && dz === 0 ? 4 : dx === 0 && dy === 0 || dx === 0 && dz === 0 || dy === 0 && dz === 0 ? 2 : 1;
              sum += data[(zz * rows + yy) * cols + xx] * w;
              weight += w;
            }
          }
        }
        smooth[(z * rows + y) * cols + x] = sum / weight;
      }
    }
  }
  data.set(smooth);

  const sx = volume.spacingX * factorXY;
  const sy = volume.spacingY * factorXY;
  const sz = volume.spacingZ * factorZ;
  const grads = new Float32Array(cols * rows * slices * 3);
  for (let z = 0; z < slices; z++) {
    const zp = z > 0 ? z - 1 : z;
    const zn = z < slices - 1 ? z + 1 : z;
    for (let y = 0; y < rows; y++) {
      const yp = y > 0 ? y - 1 : y;
      const yn = y < rows - 1 ? y + 1 : y;
      for (let x = 0; x < cols; x++) {
        const xp = x > 0 ? x - 1 : x;
        const xn = x < cols - 1 ? x + 1 : x;
        const i = (z * rows + y) * cols + x;
        grads[i * 3] = (data[(z * rows + y) * cols + xn] - data[(z * rows + y) * cols + xp]) / (2 * sx);
        grads[i * 3 + 1] = (data[(z * rows + yn) * cols + x] - data[(z * rows + yp) * cols + x]) / (2 * sy);
        grads[i * 3 + 2] = (data[(zn * rows + y) * cols + x] - data[(zp * rows + y) * cols + x]) / (2 * sz);
      }
    }
  }
  return { cols, rows, slices, data, grads, spacingX: sx, spacingY: sy, spacingZ: sz };
}

// Vertex-cluster decimation aligned to the voxel grid: each voxel cell collapses to
// one averaged vertex and degenerate triangles are dropped.
function clusterMesh(positions, indices, spacing) {
  const count = positions.length / 3;
  const cells = new Map();
  const remap = new Uint32Array(count);
  const sums = [];
  const sizes = [];
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const key = `${Math.floor(x / spacing[0])},${Math.floor(y / spacing[1])},${Math.floor(z / spacing[2])}`;
    let id = cells.get(key);
    if (id === undefined) {
      id = sizes.length;
      cells.set(key, id);
      sums.push(0, 0, 0);
      sizes.push(0);
    }
    sums[id * 3] += x;
    sums[id * 3 + 1] += y;
    sums[id * 3 + 2] += z;
    sizes[id] += 1;
    remap[i] = id;
  }
  const newPositions = new Float32Array(sizes.length * 3);
  for (let id = 0; id < sizes.length; id++) {
    newPositions[id * 3] = sums[id * 3] / sizes[id];
    newPositions[id * 3 + 1] = sums[id * 3 + 1] / sizes[id];
    newPositions[id * 3 + 2] = sums[id * 3 + 2] / sizes[id];
  }
  const newIndices = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]];
    const b = remap[indices[t + 1]];
    const c = remap[indices[t + 2]];
    if (a === b || b === c || a === c) {
      continue;
    }
    newIndices.push(a, b, c);
  }
  return { positions: newPositions, indices: new Uint32Array(newIndices) };
}

// Drop tiny disconnected surface islands (air noise in MR) using union-find on triangles.
function filterSmallComponents(positions, indices, minShare) {
  const n = positions.length / 3;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    parent[i] = i;
  }
  const find = (x) => {
    let root = x;
    while (parent[root] !== root) {
      root = parent[root];
    }
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[rb] = ra;
    }
  };
  for (let t = 0; t < indices.length; t += 3) {
    union(indices[t], indices[t + 1]);
    union(indices[t + 1], indices[t + 2]);
  }
  const counts = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const root = find(indices[t]);
    counts.set(root, (counts.get(root) ?? 0) + 1);
  }
  let maxCount = 0;
  for (const count of counts.values()) {
    if (count > maxCount) {
      maxCount = count;
    }
  }
  const minTris = Math.max(12, Math.floor(maxCount * minShare));
  const kept = [];
  for (let t = 0; t < indices.length; t += 3) {
    if ((counts.get(find(indices[t])) ?? 0) >= minTris) {
      kept.push(indices[t], indices[t + 1], indices[t + 2]);
    }
  }
  return new Uint32Array(kept);
}

// Taubin (lambda/mu) smoothing: removes staircase facets without shrinking the bone.
function taubinSmooth(positions, indices, passes) {
  const n = positions.length / 3;
  const sum = new Float32Array(n * 3);
  const counts = new Uint32Array(n);
  const factors = [TAUBIN_LAMBDA, TAUBIN_MU];
  for (let pass = 0; pass < passes * 2; pass++) {
    sum.fill(0);
    counts.fill(0);
    for (let t = 0; t < indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = indices[t + e];
        const b = indices[t + ((e + 1) % 3)];
        sum[a * 3] += positions[b * 3];
        sum[a * 3 + 1] += positions[b * 3 + 1];
        sum[a * 3 + 2] += positions[b * 3 + 2];
        counts[a]++;
        sum[b * 3] += positions[a * 3];
        sum[b * 3 + 1] += positions[a * 3 + 1];
        sum[b * 3 + 2] += positions[a * 3 + 2];
        counts[b]++;
      }
    }
    const factor = factors[pass % 2];
    for (let i = 0; i < n; i++) {
      const c = counts[i];
      if (!c) {
        continue;
      }
      const inv = 1 / c;
      positions[i * 3] += factor * (sum[i * 3] * inv - positions[i * 3]);
      positions[i * 3 + 1] += factor * (sum[i * 3 + 1] * inv - positions[i * 3 + 1]);
      positions[i * 3 + 2] += factor * (sum[i * 3 + 2] * inv - positions[i * 3 + 2]);
    }
  }
}

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNormal;
uniform vec3 uRight, uUp, uDir, uHalfBox;
uniform vec2 uScale; // x=zoom/(viewHalf*aspect), y=zoom/viewHalf
uniform vec2 uPanNdc;
uniform float uRadius;
varying vec3 vNormal;
varying vec3 vObjPos;
void main() {
  vObjPos = aPos;
  vec3 rel = aPos - uHalfBox;
  float x = dot(rel, uRight);
  float y = dot(rel, uUp);
  float z = dot(rel, uDir);
  gl_Position = vec4(x * uScale.x + uPanNdc.x, y * uScale.y + uPanNdc.y, 0.5 + 0.45 * (z / uRadius), 1.0);
  vNormal = vec3(dot(aNormal, uRight), dot(aNormal, uUp), dot(aNormal, uDir));
}`;

const FRAG_SRC = `
precision mediump float;
varying vec3 vNormal;
uniform float uBase;
uniform float uInvert;
uniform vec3 uLight;
uniform vec3 uClipNormal;
uniform float uClipOffset;
varying vec3 vObjPos;
void main() {
  if (dot(vObjPos, uClipNormal) > uClipOffset) discard;
  vec3 n = normalize(vNormal);
  float d = max(dot(n, uLight), 0.0);
  float fill = max(dot(n, normalize(vec3(-0.5, -0.2, 0.6))), 0.0) * 0.22;
  float shade = 0.26 + 0.74 * d + fill;
  float c = clamp(uBase * shade, 0.0, 1.0);
  c = mix(c, 1.0 - c, uInvert);
  gl_FragColor = vec4(vec3(c) * vec3(1.0, 0.95, 0.86), 1.0);
}`;

export function createMesh3dView({
  root,
  volume,
  window: initialWindow,
  invert = false,
  initialPreset = null,
  initialClip = null,
  initialProfile = 'ct',
  getMode,
  onWindowChange,
  onSpinChange,
}) {
  const canvas = root.querySelector('canvas');
  const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true, alpha: false });
  if (!gl) {
    return null;
  }
  const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
  const isCt = initialProfile === 'ct';
  const field = buildField(volume, coarse ? MAX_DIM_COARSE : MAX_DIM_FINE);

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'shader');
    }
    return sh;
  }
  const program = gl.createProgram();
  try {
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'link');
    }
  } catch (error) {
    console.warn('Mesh 3D unavailable:', error);
    return null;
  }
  gl.useProgram(program);

  const loc = {
    pos: gl.getAttribLocation(program, 'aPos'),
    normal: gl.getAttribLocation(program, 'aNormal'),
    right: gl.getUniformLocation(program, 'uRight'),
    up: gl.getUniformLocation(program, 'uUp'),
    dir: gl.getUniformLocation(program, 'uDir'),
    scale: gl.getUniformLocation(program, 'uScale'),
    pan: gl.getUniformLocation(program, 'uPanNdc'),
    radius: gl.getUniformLocation(program, 'uRadius'),
    base: gl.getUniformLocation(program, 'uBase'),
    invert: gl.getUniformLocation(program, 'uInvert'),
    light: gl.getUniformLocation(program, 'uLight'),
    clipNormal: gl.getUniformLocation(program, 'uClipNormal'),
    clipOffset: gl.getUniformLocation(program, 'uClipOffset'),
    halfBox: gl.getUniformLocation(program, 'uHalfBox'),
  };
  const posBuf = gl.createBuffer();
  const normBuf = gl.createBuffer();
  let vertexCount = 0;
  let meshData = null;

  const physW = field.cols * field.spacingX;
  const physH = field.rows * field.spacingY;
  const physD = field.slices * field.spacingZ;
  const center = [physW / 2, physH / 2, physD / 2];
  const radius = 0.5 * Math.hypot(physW, physH, physD);

  let windowWidth = initialWindow?.width ?? 400;
  let windowLevel = initialWindow?.level ?? 40;
  let inverted = invert;
  let preset = initialPreset;
  let clipAxis = initialClip?.axis ?? 2;
  let clipCut = initialClip?.cut ?? 0;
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
  let rebuildTimer = 0;
  let destroyed = false;
  let lastThreshold = null;
  let meshSum = [0, 0, 0];
  let meshCount = 0;
  let meshTriangles = 0;

  function thresholdNow() {
    if (preset) {
      return preset.low + MESH_PRESET_T0 * (preset.high - preset.low);
    }
    return windowLevel - windowWidth / 2 + (isCt ? MESH_T0 : MESH_MR_T0) * windowWidth;
  }

  // Trilinear lookup of the precomputed gradient field keeps shading smooth across voxels.
  function gradientNormal(px, py, pz) {
    const fx = clamp(px / field.spacingX - 0.5, 0, field.cols - 1);
    const fy = clamp(py / field.spacingY - 0.5, 0, field.rows - 1);
    const fz = clamp(pz / field.spacingZ - 0.5, 0, field.slices - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const z0 = Math.floor(fz);
    const x1 = Math.min(field.cols - 1, x0 + 1);
    const y1 = Math.min(field.rows - 1, y0 + 1);
    const z1 = Math.min(field.slices - 1, z0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const tz = fz - z0;
    const sample = (x, y, z) => {
      const gi = ((z * field.rows + y) * field.cols + x) * 3;
      return [field.grads[gi], field.grads[gi + 1], field.grads[gi + 2]];
    };
    const lerp = (a, b, t) => a + (b - a) * t;
    const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    const c00 = mix3(sample(x0, y0, z0), sample(x1, y0, z0), tx);
    const c10 = mix3(sample(x0, y1, z0), sample(x1, y1, z0), tx);
    const c01 = mix3(sample(x0, y0, z1), sample(x1, y0, z1), tx);
    const c11 = mix3(sample(x0, y1, z1), sample(x1, y1, z1), tx);
    const c0 = mix3(c00, c10, ty);
    const c1 = mix3(c01, c11, ty);
    const g = mix3(c0, c1, tz);
    const nx = -g[0];
    const ny = -g[1];
    const nz = -g[2];
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) {
      return [0, 0, 1];
    }
    return [nx / len, ny / len, nz / len];
  }

  function extractMesh(threshold) {
    const { cols, rows, slices, data, spacingX: sx, spacingY: sy, spacingZ: sz } = field;
    const total = cols * rows * slices;
    const cube = new Float32Array(8);
    const cubePos = new Float32Array(24);
    const cubeId = new Int32Array(8);
    const vertCache = new Map();
    const rawPos = [];
    const rawIdx = [];
    let triCount = 0;

    // Shared vertices: keyed by the grid edge they sit on, so adjacent tetrahedra weld.
    const edgeVertex = (tet, ka, kb) => {
      const ca = tet[ka];
      const cb = tet[kb];
      const ga = cubeId[ca];
      const gb = cubeId[cb];
      const lo = ga < gb ? ga : gb;
      const hi = ga < gb ? gb : ga;
      const key = lo * total + hi;
      const cached = vertCache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const va = cube[ca];
      const vb = cube[cb];
      const k = Math.abs(vb - va) < 1e-6 ? 0.5 : (threshold - va) / (vb - va);
      const ax = cubePos[ca * 3];
      const ay = cubePos[ca * 3 + 1];
      const az = cubePos[ca * 3 + 2];
      const vi = rawPos.length / 3;
      rawPos.push(
        ax + (cubePos[cb * 3] - ax) * k,
        ay + (cubePos[cb * 3 + 1] - ay) * k,
        az + (cubePos[cb * 3 + 2] - az) * k,
      );
      vertCache.set(key, vi);
      return vi;
    };
    const pushTri = (a, b, c) => {
      rawIdx.push(a, b, c);
      triCount++;
    };

    outer: for (let z = 0; z < slices - 1; z++) {
      for (let y = 0; y < rows - 1; y++) {
        for (let x = 0; x < cols - 1; x++) {
          let anyIn = false;
          let anyOut = false;
          for (let c = 0; c < 8; c++) {
            const cx = x + (c & 1);
            const cy = y + ((c >> 1) & 1);
            const cz = z + ((c >> 2) & 1);
            const v = data[(cz * rows + cy) * cols + cx];
            cube[c] = v;
            cubePos[c * 3] = cx * sx;
            cubePos[c * 3 + 1] = cy * sy;
            cubePos[c * 3 + 2] = cz * sz;
            cubeId[c] = (cz * rows + cy) * cols + cx;
            if (v >= threshold) {
              anyIn = true;
            } else {
              anyOut = true;
            }
          }
          if (!anyIn || !anyOut) {
            continue;
          }
          for (const tet of TETS) {
            let mask = 0;
            for (let k = 0; k < 4; k++) {
              if (cube[tet[k]] >= threshold) {
                mask |= 1 << k;
              }
            }
            if (mask === 0 || mask === 15) {
              continue;
            }
            const inside = [];
            const outside = [];
            for (let k = 0; k < 4; k++) {
              (mask & (1 << k) ? inside : outside).push(k);
            }
            if (inside.length === 1) {
              const i = inside[0];
              pushTri(
                edgeVertex(tet, i, outside[0]),
                edgeVertex(tet, i, outside[1]),
                edgeVertex(tet, i, outside[2]),
              );
            } else if (inside.length === 3) {
              const o = outside[0];
              pushTri(
                edgeVertex(tet, o, inside[0]),
                edgeVertex(tet, o, inside[1]),
                edgeVertex(tet, o, inside[2]),
              );
            } else {
              const [i0, i1] = inside;
              const [o0, o1] = outside;
              const a = edgeVertex(tet, i0, o0);
              const b = edgeVertex(tet, i0, o1);
              const c = edgeVertex(tet, i1, o1);
              const d = edgeVertex(tet, i1, o0);
              pushTri(a, b, c);
              pushTri(a, c, d);
            }
            if (triCount >= MAX_TRIANGLES) {
              break outer;
            }
          }
        }
      }
    }

    let positions = new Float32Array(rawPos);
    let indices = new Uint32Array(rawIdx);
    // Drop air-noise specks before decimating/smoothing so they neither render nor export.
    indices = filterSmallComponents(positions, indices, COMPONENT_MIN_SHARE);
    // Heavy meshes are decimated by voxel-aligned vertex clustering first, then smoothed.
    if (indices.length / 3 > DECIMATE_ABOVE) {
      const clustered = clusterMesh(positions, indices, [sx, sy, sz]);
      positions = clustered.positions;
      indices = clustered.indices;
    }
    taubinSmooth(positions, indices, SMOOTH_PASSES);

    const n = positions.length / 3;
    const normals = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const nr = gradientNormal(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      normals[i * 3] = nr[0];
      normals[i * 3 + 1] = nr[1];
      normals[i * 3 + 2] = nr[2];
    }
    // Orient triangles outward so STL/OBJ exports have consistent face normals.
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t];
      const b = indices[t + 1];
      const c = indices[t + 2];
      const ux = positions[b * 3] - positions[a * 3];
      const uy = positions[b * 3 + 1] - positions[a * 3 + 1];
      const uz = positions[b * 3 + 2] - positions[a * 3 + 2];
      const vx = positions[c * 3] - positions[a * 3];
      const vy = positions[c * 3 + 1] - positions[a * 3 + 1];
      const vz = positions[c * 3 + 2] - positions[a * 3 + 2];
      const fx = uy * vz - uz * vy;
      const fy = uz * vx - ux * vz;
      const fz = ux * vy - uy * vx;
      const gx = normals[a * 3] + normals[b * 3] + normals[c * 3];
      const gy = normals[a * 3 + 1] + normals[b * 3 + 1] + normals[c * 3 + 1];
      const gz = normals[a * 3 + 2] + normals[b * 3 + 2] + normals[c * 3 + 2];
      if (fx * gx + fy * gy + fz * gz < 0) {
        indices[t + 1] = c;
        indices[t + 2] = b;
      }
    }

    // GPU draw is non-indexed (WebGL1 safe); export keeps the compact indexed mesh.
    const vcount = indices.length;
    const flatPos = new Float32Array(vcount * 3);
    const flatNrm = new Float32Array(vcount * 3);
    for (let i = 0; i < vcount; i++) {
      const vi = indices[i];
      flatPos[i * 3] = positions[vi * 3];
      flatPos[i * 3 + 1] = positions[vi * 3 + 1];
      flatPos[i * 3 + 2] = positions[vi * 3 + 2];
      flatNrm[i * 3] = normals[vi * 3];
      flatNrm[i * 3 + 1] = normals[vi * 3 + 1];
      flatNrm[i * 3 + 2] = normals[vi * 3 + 2];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, flatPos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, flatNrm, gl.STATIC_DRAW);
    vertexCount = vcount;
    meshCount = n;
    meshTriangles = vcount / 3;
    meshData = { positions, normals, indices };
    meshSum = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      meshSum[0] += positions[i * 3];
      meshSum[1] += positions[i * 3 + 1];
      meshSum[2] += positions[i * 3 + 2];
    }
    if (n) {
      meshSum = meshSum.map((value) => value / n);
    }
  }

  function scheduleRebuild(immediate) {
    clearTimeout(rebuildTimer);
    rebuildTimer = 0;
    const threshold = thresholdNow();
    const run = () => {
      if (destroyed || threshold === lastThreshold) {
        return;
      }
      lastThreshold = threshold;
      extractMesh(threshold);
      schedule();
    };
    if (immediate) {
      run();
    } else {
      rebuildTimer = setTimeout(run, REBUILD_DELAY_MS);
    }
  }

  function render() {
    if (destroyed) {
      return;
    }
    const cssW = root.clientWidth;
    const cssH = root.clientHeight;
    if (!cssW || !cssH) {
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pixelW = Math.max(2, Math.round(cssW * dpr));
    const pixelH = Math.max(2, Math.round(cssH * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    gl.viewport(0, 0, pixelW, pixelH);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!vertexCount) {
      return;
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.CULL_FACE);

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
    const aspect = cssW / cssH;
    const scaleX = zoom / (viewHalf * aspect);
    const scaleY = zoom / viewHalf;
    const panNdc = [-panU * scaleX, -panV * scaleY];
    const low = preset ? preset.low : windowLevel - windowWidth / 2;
    const span = Math.max(MIN_WINDOW_WIDTH, preset ? preset.high - preset.low : windowWidth);
    const base = clamp(0.55 + ((thresholdNow() - low) / span) * 0.45, 0.3, 1);
    const bounds = [physW, physH, physD];
    const halfBox = [physW / 2, physH / 2, physD / 2];
    const clipNormal = [0, 0, 0];
    clipNormal[clipAxis] = 1;

    gl.useProgram(program);
    gl.uniform3f(loc.right, right[0], right[1], right[2]);
    gl.uniform3f(loc.up, up[0], up[1], up[2]);
    gl.uniform3f(loc.dir, dir[0], dir[1], dir[2]);
    gl.uniform3f(loc.halfBox, halfBox[0], halfBox[1], halfBox[2]);
    gl.uniform2f(loc.scale, scaleX, scaleY);
    gl.uniform2f(loc.pan, panNdc[0], panNdc[1]);
    gl.uniform1f(loc.radius, radius);
    gl.uniform1f(loc.base, base);
    gl.uniform1f(loc.invert, inverted ? 1 : 0);
    gl.uniform3f(loc.light, 0.35, 0.55, -0.75);
    gl.uniform3f(loc.clipNormal, clipNormal[0], clipNormal[1], clipNormal[2]);
    gl.uniform1f(loc.clipOffset, bounds[clipAxis] * (1 - clipCut));

    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(loc.pos);
    gl.vertexAttribPointer(loc.pos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.enableVertexAttribArray(loc.normal);
    gl.vertexAttribPointer(loc.normal, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
  }

  function schedule() {
    if (rafId || destroyed) {
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      render();
    });
  }

  function setWindow(width, level) {
    windowWidth = Math.max(MIN_WINDOW_WIDTH, width);
    windowLevel = level;
    onWindowChange?.(windowWidth, windowLevel);
    scheduleRebuild(false);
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
        schedule();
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
    }
    onSpinChange?.(spin);
  }

  const pointers = new Map();
  let drag = null;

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
      schedule();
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
      setWindow(drag.width * (1 + dx / w), drag.level + (dy / h) * drag.width);
      return;
    }
    yaw = drag.yaw + dx * ROTATE_SENSITIVITY;
    pitch = clamp(drag.pitch + dy * ROTATE_SENSITIVITY, -MAX_PITCH, MAX_PITCH);
    schedule();
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    canvas.releasePointerCapture?.(event.pointerId);
    pointers.delete(event.pointerId);
    if (pointers.size === 0) {
      drag = null;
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
    schedule();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const observer = new ResizeObserver(() => schedule());
  observer.observe(root);

  scheduleRebuild(true);
  onSpinChange?.(false);
  schedule();
  onWindowChange?.(windowWidth, windowLevel);

  return {
    engine: 'mesh',
    getWindow: () => ({ width: windowWidth, level: windowLevel }),
    setWindow,
    getInvert: () => inverted,
    setInvert(value) {
      inverted = Boolean(value);
      schedule();
    },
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
      scheduleRebuild(false);
      schedule();
    },
    setClip(axis, cut) {
      clipAxis = clamp(Math.round(axis), 0, 2);
      clipCut = clamp(cut, 0, 0.95);
      schedule();
    },
    getCanvas: () => canvas,
    getMeshData: () => meshData,
    getMeshInfo: () => ({ vertices: meshCount, triangles: meshTriangles, center: meshSum }),
    render: schedule,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(spinRaf);
      clearTimeout(rebuildTimer);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      const lose = gl.getExtension('WEBGL_lose_context');
      lose?.loseContext();
    },
  };
}
