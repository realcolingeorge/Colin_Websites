/* Brain renderer: decodes the packed MNI brain and draws it with a cutting plane (raw WebGL2). */
(function () {
  'use strict';
  const CG = (window.CG = window.CG || {});

  /* ------------------------------------------------------------ decoding */
  function b64bytes(s) {
    const bin = atob(s), n = bin.length, u8 = new Uint8Array(n);
    for (let i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  async function gunzip(u8) {
    const ds = new DecompressionStream('gzip');
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer());
  }
  async function decodeMesh(m, wantNormals) {
    await window.MeshoptDecoder.ready;
    const [vbz, ibz] = await Promise.all([gunzip(b64bytes(m.vb)), gunzip(b64bytes(m.ib))]);
    const vb = new Uint8Array(m.count * 8);
    window.MeshoptDecoder.decodeVertexBuffer(vb, m.count, 8, vbz);
    const ib32 = new Uint32Array(m.indexCount);
    window.MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ib32.buffer), m.indexCount, 4, ibz);
    const s16 = new Int16Array(vb.buffer), n = m.count;
    const pos = new Float32Array(n * 3), ao = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = s16[i * 4] * m.scale; pos[i * 3 + 1] = s16[i * 4 + 1] * m.scale; pos[i * 3 + 2] = s16[i * 4 + 2] * m.scale;
      ao[i] = s16[i * 4 + 3] / 255;
    }
    const idx = n < 65536 ? Uint16Array.from(ib32) : ib32;
    let nrm = null;
    if (wantNormals) {
      nrm = new Float32Array(n * 3);
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const k of [a, b, c]) { nrm[k] += nx; nrm[k + 1] += ny; nrm[k + 2] += nz; }
      }
      for (let i = 0; i < n * 3; i += 3) {
        const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
        nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
      }
    }
    return { pos, ao, idx, nrm, count: n };
  }
  async function decodeVolume(v) {
    const blob = new Blob([b64bytes(v.webp)], { type: 'image/webp' });
    let src;
    try { src = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); }
    catch (e) {
      src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(blob); });
    }
    const W = src.width, H = src.height;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const px = ctx.getImageData(0, 0, W, H).data;
    const [nx, ny, nz] = v.dims;
    const data = new Uint8Array(nx * ny * nz);
    for (let z = 0; z < nz; z++) {
      const r = Math.floor(z / v.cols), c = z % v.cols;
      for (let y = 0; y < ny; y++) {
        let src0 = ((r * ny + y) * W + c * nx) * 4, dst = (z * ny + y) * nx;
        for (let x = 0; x < nx; x++, src0 += 4) data[dst + x] = px[src0];
      }
    }
    return { dims: v.dims, origin: v.origin, spacing: v.spacing, data };
  }
  let loading = null;
  CG.loadBrainData = function () {
    if (loading) return loading;
    const D = window.BRAIN_DATA;
    if (!D) return Promise.reject(new Error('brain-data.js did not load'));
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('This browser is too old for the 3D scan'));
    loading = Promise.all([decodeMesh(D.mesh, true), decodeMesh(D.proxy, false), decodeVolume(D.vol)]).then(([mesh, proxy, vol]) => ({ mesh, proxy, vol, bounds: D.bounds }));
    return loading;
  };

  /* The field the 3D interior is carved from: the scan smoothed a little (its shape) and a lot (soft shading in the cavities). */
  function blurAxis(src, dst, dims, axis, r, w) {
    const [nx, ny, nz] = dims, st = [1, nx, nx * ny][axis], n = dims[axis];
    const A = axis === 0 ? ny : nx, B = axis === 2 ? ny : nz;
    const sa = axis === 0 ? nx : 1, sb = axis === 2 ? nx : nx * ny;
    for (let b = 0; b < B; b++) for (let a = 0; a < A; a++) {
      const o = a * sa + b * sb;
      if (w) { // small kernel
        for (let i = 0; i < n; i++) {
          let v = 0;
          for (let k = -r; k <= r; k++) v += w[k + r] * src[o + Math.min(n - 1, Math.max(0, i + k)) * st];
          dst[o + i * st] = v;
        }
      } else { // running box
        let acc = 0; const d = 2 * r + 1;
        for (let k = -r; k <= r; k++) acc += src[o + Math.min(n - 1, Math.max(0, k)) * st];
        for (let i = 0; i < n; i++) {
          dst[o + i * st] = acc / d;
          acc += src[o + Math.min(n - 1, i + r + 1) * st] - src[o + Math.max(0, i - r) * st];
        }
      }
    }
  }
  function interiorField(vol) {
    if (vol.field) return vol.field;
    const n = vol.data.length, d = vol.dims;
    let a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = vol.data[i] / 255;
    const w = [0.05, 0.25, 0.4, 0.25, 0.05];
    for (let k = 0; k < 3; k++) { blurAxis(a, b, d, k, 2, w); [a, b] = [b, a]; }
    const f = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) f[i * 2] = a[i];
    for (let k = 0; k < 6; k++) { blurAxis(a, b, d, k % 3, 2, null); [a, b] = [b, a]; }
    for (let i = 0; i < n; i++) f[i * 2 + 1] = a[i];
    return (vol.field = f);
  }

  /* volume sampling on the CPU (editor slice views, pin occlusion) */
  CG.volSample = function (vol, p) {
    const [nx, ny, nz] = vol.dims;
    const i = Math.round((p[0] - vol.origin[0]) / vol.spacing), j = Math.round((p[1] - vol.origin[1]) / vol.spacing), k = Math.round((p[2] - vol.origin[2]) / vol.spacing);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return 0;
    return vol.data[(k * ny + j) * nx + i];
  };

  /* ---------------------------------------------------------------- math */
  const M = {
    persp(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
      return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
    },
    lookAt(e, t, u) {
      let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
      let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
      let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
      l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        o[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
      }
      return o;
    },
  };
  CG.M = M;

  const lin = (hex) => CG.hex2rgb(hex).map((v) => Math.pow(v / 255, 2.2));

  /* ------------------------------------------------------------- shaders */
  /* The brain is drawn in three steps so that every pixel is shaded once: MASK finds the nearest surface and notes whether it is
     outside (stencil 0) or the open cut (stencil 2), OUTSIDE shades the first kind, and a CUT shader the second. */
  const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in float aAO;
uniform mat4 uVP; out vec3 vPos; out vec3 vNrm; out float vAO; invariant gl_Position;
void main(){ vPos=aPos; vNrm=aNrm; vAO=aAO; gl_Position=uVP*vec4(aPos,1.0); }`;
  /* a rectangle lying in the cutting plane */
  const VS_PLANE = `#version 300 es
uniform mat4 uVP; uniform vec3 uO; uniform vec3 uU; uniform vec3 uV; out vec3 vP;
void main(){ vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vP = uO + uU * q.x + uV * q.y; gl_Position = uVP * vec4(vP, 1.0); }`;

  const GLSL = `#version 300 es
precision highp float; precision highp sampler3D;
uniform vec4 uPlane; uniform vec3 uEye;
uniform sampler3D uVol; uniform sampler3D uField; uniform vec3 uVolMin; uniform vec3 uVolInv; uniform vec3 uVolHalf;
uniform float uRelief;                    // 0 = flat slice
const float L0 = 0.93, L1 = 0.60;
vec3 toS(vec3 c){ return pow(max(c,0.0), vec3(1.0/2.2)); }
vec3 uvw(vec3 p){ return (p - uVolMin) * uVolInv + uVolHalf; }
float shape(vec3 p){ return texture(uField, uvw(p)).r; }
float depthOf(vec3 p){ return uPlane.w - dot(uPlane.xyz, p); }
float level(float d){ return L1 + (L0 - L1) * exp(-max(d, 0.0) / uRelief); }
/* how far below the cut the outer surface starts, so its rim follows the relief */
float rim(vec3 pos, vec3 n, float sd){
  float over = dot(uPlane.xyz, uEye) - uPlane.w;        // how far the eye is above the cut
  if (uRelief <= 0.0 || sd < -5.0 || over <= 0.0) return 0.0;
  float iv = clamp(shape(pos - n * 1.4), L1 + 0.05, L0);
  return clamp(-uRelief * log((iv - L1) / (L0 - L1)), min(1.6 * uRelief, 2.8), 4.0)   // the carved surface always owns the top few mm,
    * smoothstep(0.0, 10.0, over);                      // less and less toward eye level, where the cut closes to a line
}`;
  const FS_MASK = GLSL + `
in vec3 vPos; in vec3 vNrm; in float vAO; out vec4 outColor;
void main(){
  float sd = dot(uPlane.xyz, vPos) - uPlane.w;
  if (sd > 0.0) discard;
  if (gl_FrontFacing && -sd < rim(vPos, normalize(vNrm), sd)) discard;
  outColor = vec4(1.0);
}`;
  const LIGHT = `
uniform vec3 uBase; uniform vec3 uRim; uniform vec4 uStyle; uniform vec3 uKey;
float halfLambert(vec3 n){ float w = clamp(dot(n, uKey) * 0.5 + 0.5, 0.0, 1.0); return w * w; }`;
  const FS_OUTSIDE = GLSL + LIGHT + `
in vec3 vPos; in vec3 vNrm; in float vAO; uniform vec3 uEdge; uniform float uEdgeOn; out vec4 outColor;
void main(){
  float sd = dot(uPlane.xyz, vPos) - uPlane.w;
  vec3 n = normalize(vNrm); vec3 v = normalize(uEye - vPos);
  float ao = mix(1.0, vAO, uStyle.z);
  vec3 h = normalize(uKey + v);
  float spec = pow(max(dot(n, h), 0.0), 40.0) * uStyle.y * ao;
  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.5);
  vec3 col = uBase * (0.34 * (0.6 + 0.4 * n.z) + 0.9 * halfLambert(n) * uStyle.w) * ao + vec3(spec) + uRim * fres * uStyle.x * (0.35 + 0.65 * ao);
  float line;
  if (uRelief > 0.0) {                         // a hairline of even width, gone where the surface runs along the cut
    float below = -sd - rim(vPos, n, sd);
    line = (1.0 - smoothstep(0.0, 1.0, max(below, below / max(fwidth(sd) * 2.4, 1e-4)))) * (1.0 - smoothstep(0.72, 0.92, abs(dot(n, uPlane.xyz))));
  } else line = 1.0 - smoothstep(0.0, 1.0, -sd);
  col = mix(col, uEdge, line * uEdgeOn);
  outColor = vec4(toS(col), 1.0);
}`;
  const MRI = `
uniform vec3 uMap0; uniform vec3 uMap1; uniform vec3 uMap2; uniform float uContrast; uniform vec3 uCapOut;
vec3 mri(float iv){
  float x = pow(clamp((iv - 0.118) / 0.882, 0.0, 1.0), 1.35);
  x = clamp((x - 0.5) * uContrast + 0.5, 0.0, 1.0);
  return x < 0.5 ? mix(uMap0, uMap1, x * 2.0) : mix(uMap1, uMap2, x * 2.0 - 1.0);
}`;
  const FS_FLAT = GLSL + MRI + `
in vec3 vP; out vec4 outColor;
void main(){ float iv = texture(uVol, uvw(vP)).r; outColor = vec4(toS(mix(uCapOut, mri(iv), smoothstep(0.05, 0.11, iv))), 1.0); }`;
  /* The scan itself is the surface: each view ray walks on from the cut until it meets tissue. Ventricles, cisterns and sulci open up
     as real cavities, and grey matter sits a little below white matter. solid(p) = scan(p) > level(depth below the cut). */
  const FS_CARVED = GLSL + LIGHT + MRI + `
in vec3 vP; uniform float uFine; out vec4 outColor;
void main(){
  vec3 rd = normalize(vP - uEye), p = vP;
  // seen almost edge-on, the plane is crossed well in front of the brain: skip ahead to where the scan begins
  vec3 du = rd * uVolInv; du += vec3(lessThan(abs(du), vec3(1e-7))) * 1e-7;
  vec3 en = (-0.5 * sign(du) - (uvw(vP) - 0.5)) / du;
  float t = max(0.0, max(en.x, max(en.y, en.z)) + 0.01), tp = t, within = 0.0, most = 0.0, tMost = t;
  p = vP + rd * t;
  float g = shape(p) - level(depthOf(p));
  bool hit = g > 0.0;
  if (!hit) for (int i = 0; i < 110; i++) {
    tp = t; t += clamp(-g * 4.2, 0.32, 3.0);
    p = vP + rd * t;
    vec3 c = abs(uvw(p) - 0.5);
    if (max(c.x, max(c.y, c.z)) > 0.5) break;
    float iv = shape(p); g = iv - level(depthOf(p));
    if (g > 0.0) { hit = true; break; }
    if (iv > 0.15) { within += t - tp; if (iv > most) { most = iv; tMost = t; } }
  }
  // no clear tissue: a long way through blurry midline ends on its densest point, a quick pass over the rim shows what is behind
  if (!hit) { if (within < 8.0) { outColor = vec4(0.0); return; } t = tp = tMost; p = vP + rd * t; }
  else if (t > 0.0) {
    float a = tp, b = t;
    for (int i = 0; i < 4; i++) { float m = 0.5 * (a + b); vec3 q = vP + rd * m; if (shape(q) > level(depthOf(q))) b = m; else a = m; }
    t = b; p = vP + rd * t;
  }
  float d = max(depthOf(p), 0.0);
  const vec2 e = vec2(1.0, -1.0) * 0.75;
  vec3 gr = (e.xyy * shape(p + e.xyy) + e.yyx * shape(p + e.yyx) + e.yxy * shape(p + e.yxy) + e.xxx * shape(p + e.xxx)) / (4.0 * e.x * e.x);
  vec3 pn = uPlane.xyz;
  vec3 n = normalize(-gr + pn * ((L0 - L1) / uRelief * exp(-d / uRelief) + 0.004));
  vec3 v = -rd;
  float ao = 1.0, sh = 0.0;
  if (t > 0.0) {
    // how closed-in this spot is, from the scan around it (tissue already cut away does not count)
    float occ = 0.0;
    vec3 ra = vec3(2.0, 5.5, 12.0), wa = vec3(0.38, 0.35, 0.27);
    for (int i = 0; i < 3; i++) { vec3 q = p + n * ra[i]; occ += wa[i] * smoothstep(0.42, 0.74, texture(uField, uvw(q)).g) * smoothstep(-0.5, 1.5, depthOf(q)); }
    ao = mix(1.0, 1.0 - 0.86 * occ, uStyle.z) * mix(1.0, exp(-d / 46.0), 0.8);
    if (uFine > 0.5 && d > 0.6) {
      float s = 1.4;
      for (int i = 0; i < 6; i++) { vec3 q = p + n * 0.8 + uKey * s; float dq = depthOf(q); if (dq < 0.0) break; sh = max(sh, smoothstep(-0.10, 0.10, shape(q) - level(dq))); s *= 1.7; }
    }
  }
  float flatL = 0.34 * (0.6 + 0.4 * pn.z) + 0.9 * halfLambert(pn) * uStyle.w;
  float L = (0.34 * (0.6 + 0.4 * n.z) + 0.9 * halfLambert(n) * uStyle.w * (1.0 - 0.6 * sh)) * ao / flatL;
  // colour: the scan just under the surface, easing into the outside material deeper in
  vec3 mat = mix(mri(texture(uVol, uvw(p - n * mix(0.2, 1.3, smoothstep(2.0, 9.0, d)))).r), uBase * 0.92, 0.6 * smoothstep(2.5, 11.0, d));
  float relief = smoothstep(0.15, 1.5, d);
  vec3 col = mat * L + vec3(pow(max(dot(n, normalize(uKey + v)), 0.0), 36.0) * uStyle.y * ao * (1.0 - sh) * relief)
           + uRim * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.5) * uStyle.x * 0.55 * ao * relief;
  outColor = vec4(toS(col), 1.0);
}`;

  const FS_GHOST = `#version 300 es
precision highp float;
in vec3 vPos; in vec3 vNrm; in float vAO;
uniform vec4 uPlane; uniform vec3 uEye; uniform vec3 uRim; uniform float uGhost;
out vec4 outColor;
void main(){
  float sd = dot(uPlane.xyz, vPos) - uPlane.w;
  if (sd <= 0.0) discard;
  vec3 n = normalize(vNrm); vec3 v = normalize(uEye - vPos);
  float f = pow(1.0 - abs(dot(n, v)), 2.2);
  float a = (0.035 + 0.75 * f) * uGhost * smoothstep(0.0, 8.0, sd) * (0.55 + 0.45 * vAO);
  vec3 c = pow(uRim, vec3(1.0/2.2));
  outColor = vec4(c * a, a);
}`;

  const VS_LINE = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uVP; void main(){ gl_Position = uVP * vec4(aPos, 1.0); }`;
  const FS_LINE = `#version 300 es
precision mediump float; uniform vec4 uColor; out vec4 outColor; void main(){ outColor = vec4(uColor.rgb * uColor.a, uColor.a); }`;

  function compile(gl, vs, fs) {
    const mk = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  /* --------------------------------------------------------------- views */
  const AXES = {
    axial: { idx: 2, sign: 1, letter: 'z', label: 'Axial', short: 'AX', yaw: 122, pitch: 34 },
    coronal: { idx: 1, sign: 1, letter: 'y', label: 'Coronal', short: 'COR', yaw: 112, pitch: 16 },
    sagittal: { idx: 0, sign: -1, letter: 'x', label: 'Sagittal', short: 'SAG', yaw: 158, pitch: 14 },
  };
  CG.AXES = AXES;

  class BrainView {
    constructor(canvas, data, opts) {
      this.canvas = canvas;
      this.data = data;
      this.opts = Object.assign({ dprCap: 1.75 }, opts);
      const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!this.opts.preserve });
      if (!gl) throw new Error('WebGL 2 is not available');
      this.gl = gl;
      const b = data.bounds;
      this.min = b[0]; this.max = b[1];
      this.target = [0, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2 - 2];
      this.radius = 0.5 * Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]) * 0.7;
      this.axis = 'axial'; this.s = this.axisRange('axial')[0];
      this.yaw = AXES.axial.yaw; this.pitch = AXES.axial.pitch; this.zoom = 1; this.shiftX = 0; this.shiftY = 0;
      this.scale = 1;      // resolution while the brain moves (the site sets it, and lowers it if a device struggles)
      this.fine = true;    // soft shadows inside the cavities
      this.theme = null;
      this._buildGL();
      this._buildProxy();
      this.resized = true;
      if (window.ResizeObserver) new ResizeObserver(() => { this.resized = true; }).observe(canvas); else window.addEventListener('resize', () => { this.resized = true; });
      this.resize();
    }
    _buildGL() {
      const gl = this.gl, m = this.data.mesh, v = this.data.vol;
      this.prog = { mask: compile(gl, VS, FS_MASK), outside: compile(gl, VS, FS_OUTSIDE), flat: compile(gl, VS_PLANE, FS_FLAT), ghost: compile(gl, VS, FS_GHOST), line: compile(gl, VS_LINE, FS_LINE) };
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      const buf = (target, arr) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, arr, gl.STATIC_DRAW); return b; };
      buf(gl.ARRAY_BUFFER, m.pos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      buf(gl.ARRAY_BUFFER, m.nrm); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      buf(gl.ARRAY_BUFFER, m.ao); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
      buf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
      this.indexType = m.idx instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
      this.indexCount = m.idx.length;
      this.emptyVao = gl.createVertexArray();
      // line buffer
      this.lineVao = gl.createVertexArray(); gl.bindVertexArray(this.lineVao);
      this.lineBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, 64 * 3 * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      // volume
      this.tex = this._texture3D(gl.R8, gl.RED, gl.UNSIGNED_BYTE, v.data, 1);
    }
    _texture3D(internal, format, type, data, align) {
      const gl = this.gl, d = this.data.vol.dims, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, align);
      gl.texImage3D(gl.TEXTURE_3D, 0, internal, d[0], d[1], d[2], 0, format, type, data);
      for (const w of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, w, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
      return t;
    }
    /* the carved interior needs a smoothed copy of the scan; if a device can't do it, the flat slice stays */
    _interior() {
      if (this.prog.carved !== undefined) return this.prog.carved;
      try {
        const gl = this.gl;
        this.fieldTex = this._texture3D(gl.RG16F, gl.RG, gl.FLOAT, interiorField(this.data.vol), 4);
        this.data.vol.field = null; // it lives on the graphics card now
        this.prog.carved = compile(gl, VS_PLANE, FS_CARVED);
      } catch (e) { console.warn('3D interior unavailable, showing the flat slice:', e); this.prog.carved = null; }
      return this.prog.carved;
    }
    /* do the slow one-off work while the loader is still up, instead of on the first scroll */
    warm() {
      const s = this.s, i = AXES[this.axis].idx;
      this.s = (this.min[i] + this.max[i]) / 2; this.render(true); this.render(); this.s = s; this.render();
    }
    /* the surface the brain is drawn on: the size of the canvas, with smoothed edges */
    _surface() {
      const gl = this.gl, W = this.canvas.width, H = this.canvas.height, all = (this.surfaces = this.surfaces || []);
      let F = all.find((f) => f.W === W && f.H === H);
      if (F) { all.splice(all.indexOf(F), 1); all.push(F); return F; }
      while (all.length > 1) { const o = all.shift(); gl.deleteFramebuffer(o.fb); o.rb.forEach((r) => gl.deleteRenderbuffer(r)); }   // two sizes stay ready: moving and at rest
      const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), rb = [gl.RGBA8, gl.DEPTH24_STENCIL8].map((q) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, q, W, H); return r; });
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb[0]); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb[1]);
      F = { fb, rb, W, H }; all.push(F);
      return F;
    }
    _buildProxy() {
      const { pos, idx } = this.data.proxy, nt = idx.length / 3;
      const T = new Float32Array(nt * 9);
      for (let t = 0; t < nt; t++) {
        const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3, o = t * 9;
        T[o] = pos[a]; T[o + 1] = pos[a + 1]; T[o + 2] = pos[a + 2];
        T[o + 3] = pos[b] - pos[a]; T[o + 4] = pos[b + 1] - pos[a + 1]; T[o + 5] = pos[b + 2] - pos[a + 2];
        T[o + 6] = pos[c] - pos[a]; T[o + 7] = pos[c + 1] - pos[a + 1]; T[o + 8] = pos[c + 2] - pos[a + 2];
      }
      this.tris = T; this.ntris = nt;
    }
    setTheme(t) {
      this.theme = t;
      const st = CG.BRAIN_STYLES[t.brainStyle] || CG.BRAIN_STYLES.porcelain;
      const map = (CG.SLICE_MAPS[t.sliceMap] || CG.SLICE_MAPS.gray).stops.map((s) => (s === 'ACCENT' ? t.accent : s));
      const dark = t.mode !== 'light';
      this.u = {
        base: lin(t.brainColor), rim: lin(t.accent), edge: lin(t.accent), edgeOn: t.cutEdge ? 1 : 0,
        map: map.map(lin), contrast: t.sliceContrast || 1, capOut: lin(CG.mix(map[0], t.bg, 0.35)),
        style: [st.rim, st.spec, st.ao, st.diffuse], ghost: t.ghost || 0, frame: t.scanFrame,
        line: CG.hex2rgb(t.accent).map((x) => x / 255), lineA: dark ? 1 : 1.25,
        interior: t.interior !== 'flat', relief: 1.7 * (t.interiorRelief == null ? 1 : t.interiorRelief),
      };
    }
    axisRange(axis) {
      const a = AXES[axis], i = a.idx;
      return a.sign > 0 ? [this.max[i] + 3, this.min[i] - 1] : [this.min[i] - 3, this.max[i] + 1];
    }
    plane() {
      const a = AXES[this.axis], n = [0, 0, 0];
      n[a.idx] = a.sign;
      return { n, w: a.sign * this.s };
    }
    resize() {
      if (!this.resized) return false;
      this.resized = false;
      const dpr = Math.min(window.devicePixelRatio || 1, this.opts.dprCap);
      const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
      this.cssW = w; this.cssH = h; this.fullW = w * dpr; this.fullH = h * dpr;
      return true;
    }
    pixels() { this.resize(); return this.fullW * this.fullH; }
    camera() {
      const aspect = this.cssW / this.cssH, fovy = (30 * Math.PI) / 180;
      const hy = fovy / 2, hx = Math.atan(Math.tan(hy) * aspect);
      const dist = (this.radius / Math.sin(Math.min(hx, hy))) / this.zoom;
      const y = (this.yaw * Math.PI) / 180, p = (this.pitch * Math.PI) / 180;
      const t = this.target;
      const eye = [t[0] + dist * Math.cos(p) * Math.cos(y), t[1] + dist * Math.cos(p) * Math.sin(y), t[2] + dist * Math.sin(p)];
      const P = M.persp(fovy, aspect, dist * 0.2, dist * 3);
      P[8] -= this.shiftX; P[9] -= this.shiftY;
      const V = M.lookAt(eye, t, [0, 0, 1]);
      this.eye = eye; this.VP = M.mul(P, V);
      return this.VP;
    }
    /* full = true: full resolution, for when it stands still */
    render(full) {
      if (!this.u) return;
      this.resize();
      const k = full ? 1 : this.scale, W = Math.max(1, Math.round(this.fullW * k)), H = Math.max(1, Math.round(this.fullH * k));
      if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
      this._scene();
    }
    _scene() {
      const gl = this.gl, u = this.u, v = this.data.vol, A = this.prog;
      const VP = this.camera(), pl = this.plane(), F = this._surface(), W = F.W, H = F.H;
      const ax = AXES[this.axis], into = ax.sign > 0 ? this.max[ax.idx] + 2 - this.s : this.s - (this.min[ax.idx] - 2);   // mm cut so far
      const carved = u.interior && u.relief > 0.05 && into > 0 ? this._interior() : null;
      const eyeSide = pl.n[0] * this.eye[0] + pl.n[1] * this.eye[1] + pl.n[2] * this.eye[2] - pl.w;
      const y = ((this.yaw + 28) * Math.PI) / 180, kp = ((this.pitch + 16) * Math.PI) / 180;       // key light: from the camera side, raised and to the left
      const key = [Math.cos(kp) * Math.cos(y), Math.cos(kp) * Math.sin(y), Math.sin(kp)];
      const use = (P) => {
        const q = P.u; gl.useProgram(P.p);
        gl.uniformMatrix4fv(q.uVP, false, VP); gl.uniform4f(q.uPlane, pl.n[0], pl.n[1], pl.n[2], pl.w); gl.uniform3fv(q.uEye, this.eye);
        if (q.uRelief) gl.uniform1f(q.uRelief, carved ? Math.max(0.02, u.relief * Math.min(1, into / 9)) : 0);
        if (q.uVolMin) { gl.uniform3f(q.uVolMin, v.origin[0], v.origin[1], v.origin[2]); gl.uniform3f(q.uVolInv, 1 / (v.dims[0] * v.spacing), 1 / (v.dims[1] * v.spacing), 1 / (v.dims[2] * v.spacing)); gl.uniform3f(q.uVolHalf, 0.5 / v.dims[0], 0.5 / v.dims[1], 0.5 / v.dims[2]); }
        if (q.uVol) gl.uniform1i(q.uVol, 0); if (q.uField) gl.uniform1i(q.uField, 1);
        if (q.uBase) gl.uniform3fv(q.uBase, u.base); if (q.uRim) gl.uniform3fv(q.uRim, u.rim); if (q.uStyle) gl.uniform4fv(q.uStyle, u.style); if (q.uKey) gl.uniform3fv(q.uKey, key);
        if (q.uEdge) { gl.uniform3fv(q.uEdge, u.edge); gl.uniform1f(q.uEdgeOn, u.edgeOn); }
        if (q.uMap0) { gl.uniform3fv(q.uMap0, u.map[0]); gl.uniform3fv(q.uMap1, u.map[1]); gl.uniform3fv(q.uMap2, u.map[2]); gl.uniform1f(q.uContrast, u.contrast); }
        if (q.uCapOut) gl.uniform3fv(q.uCapOut, u.capOut);
        return q;
      };
      const mesh = () => { gl.bindVertexArray(this.vao); gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0); };
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.fieldTex || this.tex);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.tex);
      gl.viewport(0, 0, W, H); gl.depthMask(true); gl.stencilMask(255); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clearStencil(0); gl.enable(gl.DEPTH_TEST); gl.enable(gl.STENCIL_TEST);
      const showsCut = eyeSide > 0 && this._planeCutsBrain(), i = ax.idx, [a, b] = [0, 1, 2].filter((k) => k !== i), pad = Math.max(20, 0.4 * Math.hypot(...this.eye.map((e, k) => e - this.target[k])));   // reaches toward the eye, for near edge-on views
      const O = [0, 0, 0], U = [0, 0, 0], V = [0, 0, 0]; O[i] = this.s; O[a] = this.min[a] - pad; O[b] = this.min[b] - pad; U[a] = this.max[a] - this.min[a] + 2 * pad; V[b] = this.max[b] - this.min[b] + 2 * pad;
      const nearest = () => {       // stencil 2 where the open cut is in front, 0 where the outside is
        gl.depthMask(true); gl.depthFunc(gl.LESS); gl.stencilFunc(gl.ALWAYS, 2, 255); gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.ZERO); gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.REPLACE);
        gl.colorMask(false, false, false, false); use(A.mask); mesh(); gl.colorMask(true, true, true, true); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      };
      const cut = (P) => {          // also leaves the depth of the cutting plane behind, for the ghost and the frame
        gl.stencilFunc(gl.EQUAL, 2, 255); gl.depthFunc(gl.ALWAYS); gl.depthMask(true);
        const q = use(P); gl.uniform3fv(q.uO, O); gl.uniform3fv(q.uU, U); gl.uniform3fv(q.uV, V); if (q.uFine) gl.uniform1f(q.uFine, this.fine ? 1 : 0);
        gl.bindVertexArray(this.emptyVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      gl.bindFramebuffer(gl.FRAMEBUFFER, F.fb); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      nearest();
      gl.stencilFunc(gl.EQUAL, 0, 255); gl.depthFunc(gl.EQUAL); gl.depthMask(false);
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); use(A.outside); mesh(); gl.disable(gl.CULL_FACE);
      if (showsCut) cut(carved || A.flat);
      gl.disable(gl.STENCIL_TEST); gl.depthFunc(gl.LESS); gl.depthMask(false);
      // transparent passes
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      if (u.ghost > 0.001 && this._anyCut()) { gl.enable(gl.CULL_FACE); const q = use(A.ghost); gl.uniform1f(q.uGhost, u.ghost); mesh(); gl.disable(gl.CULL_FACE); }
      if (u.frame && this._planeCutsBrain()) this._drawFrame(VP);
      gl.bindVertexArray(null); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
      // smooth the edges, straight onto the screen
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, F.fb); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.DEPTH_STENCIL_ATTACHMENT]);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.depthMask(true);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    _planeCutsBrain() {
      const a = AXES[this.axis], i = a.idx;
      return this.s < this.max[i] + 2 && this.s > this.min[i] - 0.5;
    }
    _anyCut() {
      const a = AXES[this.axis], i = a.idx;
      return a.sign > 0 ? this.s < this.max[i] + 2 : this.s > this.min[i] - 2;
    }
    _drawFrame(VP) {
      const gl = this.gl, a = AXES[this.axis], i = a.idx;
      const ax = [0, 1, 2].filter((k) => k !== i), pad = 9;
      const lo = ax.map((k) => this.min[k] - pad), hi = ax.map((k) => this.max[k] + pad);
      const pt = (u, v) => { const p = [0, 0, 0]; p[i] = this.s; p[ax[0]] = u; p[ax[1]] = v; return p; };
      const L = (hi[0] - lo[0]) * 0.07;
      const segs = [];
      const corner = (u, v, du, dv) => { segs.push(pt(u, v), pt(u + du * L, v), pt(u, v), pt(u, v + dv * L)); };
      corner(lo[0], lo[1], 1, 1); corner(hi[0], lo[1], -1, 1); corner(hi[0], hi[1], -1, -1); corner(lo[0], hi[1], 1, -1);
      const box = [pt(lo[0], lo[1]), pt(hi[0], lo[1]), pt(hi[0], lo[1]), pt(hi[0], hi[1]), pt(hi[0], hi[1]), pt(lo[0], hi[1]), pt(lo[0], hi[1]), pt(lo[0], lo[1])];
      const arr = new Float32Array([...segs, ...box].flat());
      gl.bindVertexArray(this.lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr);
      const P = this.prog.line; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.uVP, false, VP);
      const c = this.u.line, k = this.u.lineA;
      gl.uniform4f(P.u.uColor, c[0], c[1], c[2], 0.55 * k); gl.drawArrays(gl.LINES, 0, segs.length);
      gl.uniform4f(P.u.uColor, c[0], c[1], c[2], 0.13 * k); gl.drawArrays(gl.LINES, segs.length, box.length);
    }
    /* screen position (CSS px) of an MNI point */
    project(p) {
      const m = this.VP;
      const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
      const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      return { x: (x / w * 0.5 + 0.5) * this.cssW, y: (0.5 - y / w * 0.5) * this.cssH, w };
    }
    /* where a pin sits relative to the cut: 'cut' | 'visible' | 'hidden' | 'ghost' */
    pinState(p) {
      const pl = this.plane(), e = this.eye;
      const sd = pl.n[0] * p[0] + pl.n[1] * p[1] + pl.n[2] * p[2] - pl.w;
      const esd = pl.n[0] * e[0] + pl.n[1] * e[1] + pl.n[2] * e[2] - pl.w;
      if (sd > 2) return 'ghost';
      if (sd > -8 && esd > 0) return 'cut';
      const dx = p[0] - e[0], dy = p[1] - e[1], dz = p[2] - e[2];
      if (esd > 0) {
        const t = esd / (esd - sd);
        const c = [e[0] + dx * t, e[1] + dy * t, e[2] + dz * t];
        if (CG.volSample(this.data.vol, c) > 20) return 'hidden';
      }
      const len = Math.hypot(dx, dy, dz), tmax = 1 - 4 / len;
      const T = this.tris, n = this.ntris;
      for (let k = 0; k < n; k++) {
        const o = k * 9;
        const e1x = T[o + 3], e1y = T[o + 4], e1z = T[o + 5], e2x = T[o + 6], e2y = T[o + 7], e2z = T[o + 8];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-9 && det < 1e-9) continue;
        const inv = 1 / det;
        const sx = e[0] - T[o], sy = e[1] - T[o + 1], sz = e[2] - T[o + 2];
        const uu = (sx * px + sy * py + sz * pz) * inv; if (uu < 0 || uu > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const vv = (dx * qx + dy * qy + dz * qz) * inv; if (vv < 0 || uu + vv > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t <= 0.001 || t >= tmax) continue;
        const hx = e[0] + dx * t, hy = e[1] + dy * t, hz = e[2] + dz * t;
        if (pl.n[0] * hx + pl.n[1] * hy + pl.n[2] * hz - pl.w <= 0) return 'hidden';
      }
      return 'visible';
    }
    signedDist(p) { const pl = this.plane(); return pl.n[0] * p[0] + pl.n[1] * p[1] + pl.n[2] * p[2] - pl.w; }
    onPlane(p) {
      const pl = this.plane(), sd = pl.n[0] * p[0] + pl.n[1] * p[1] + pl.n[2] * p[2] - pl.w;
      if (sd >= 0) return p;
      return [p[0] - pl.n[0] * sd, p[1] - pl.n[1] * sd, p[2] - pl.n[2] * sd];
    }
    snapshot(type, q) { this.render(true); return this.canvas.toDataURL(type || 'image/png', q); }
    destroy() { const ext = this.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
  }
  CG.BrainView = BrainView;
})();
