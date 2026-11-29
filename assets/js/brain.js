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
  const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in float aAO;
uniform mat4 uVP; out vec3 vPos; out vec3 vNrm; out float vAO;
void main(){ vPos=aPos; vNrm=aNrm; vAO=aAO; gl_Position=uVP*vec4(aPos,1.0); }`;

  const FS_BRAIN = `#version 300 es
precision highp float; precision highp sampler3D;
in vec3 vPos; in vec3 vNrm; in float vAO;
uniform vec4 uPlane; uniform vec3 uEye; uniform mat4 uVP;
uniform sampler3D uVol; uniform vec3 uVolMin; uniform vec3 uVolInv; uniform vec3 uVolHalf;
uniform vec3 uBase; uniform vec3 uRim; uniform vec3 uEdge; uniform float uEdgeOn;
uniform vec3 uMap0; uniform vec3 uMap1; uniform vec3 uMap2; uniform float uContrast; uniform vec3 uCapOut;
uniform vec4 uStyle; uniform vec3 uKey;
out vec4 outColor;
vec3 toS(vec3 c){ return pow(max(c,0.0), vec3(1.0/2.2)); }
void main(){
  float sd = dot(uPlane.xyz, vPos) - uPlane.w;
  if (sd > 0.0) discard;
  vec3 col;
  if (gl_FrontFacing) {
    vec3 n = normalize(vNrm); vec3 v = normalize(uEye - vPos);
    float w = clamp(dot(n, uKey) * 0.5 + 0.5, 0.0, 1.0);
    float diff = w * w;
    float hemi = 0.6 + 0.4 * n.z;
    float ao = mix(1.0, vAO, uStyle.z);
    vec3 h = normalize(uKey + v);
    float spec = pow(max(dot(n, h), 0.0), 40.0) * uStyle.y * ao;
    float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.5);
    col = uBase * (0.34 * hemi + 0.9 * diff * uStyle.w) * ao + vec3(spec) + uRim * fres * uStyle.x * (0.35 + 0.65 * ao);
    float e = (1.0 - smoothstep(0.0, 1.0, -sd)) * uEdgeOn;
    col = mix(col, uEdge, e);
  } else {
    vec3 rd = normalize(vPos - uEye);
    float dn = dot(uPlane.xyz, rd);
    float t = (uPlane.w - dot(uPlane.xyz, uEye)) / (abs(dn) < 1e-5 ? 1e-5 : dn);
    vec3 p = uEye + rd * max(t, 0.0);
    float iv = texture(uVol, (p - uVolMin) * uVolInv + uVolHalf).r;
    float inside = smoothstep(0.05, 0.11, iv);
    float x = clamp((iv - 0.118) / 0.882, 0.0, 1.0);
    x = pow(x, 1.35);
    x = clamp((x - 0.5) * uContrast + 0.5, 0.0, 1.0);
    vec3 m = x < 0.5 ? mix(uMap0, uMap1, x * 2.0) : mix(uMap1, uMap2, x * 2.0 - 1.0);
    col = mix(uCapOut, m, inside);
  }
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
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!this.opts.preserve });
      if (!gl) throw new Error('WebGL 2 is not available');
      this.gl = gl;
      const b = data.bounds;
      this.min = b[0]; this.max = b[1];
      this.target = [0, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2 - 2];
      this.radius = 0.5 * Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]) * 0.7;
      this.axis = 'axial'; this.s = this.axisRange('axial')[0];
      this.yaw = AXES.axial.yaw; this.pitch = AXES.axial.pitch; this.zoom = 1; this.shiftX = 0; this.shiftY = 0;
      this.theme = null;
      this._buildGL();
      this._buildProxy();
      this.resize();
    }
    _buildGL() {
      const gl = this.gl, m = this.data.mesh, v = this.data.vol;
      this.progBrain = compile(gl, VS, FS_BRAIN);
      this.progGhost = compile(gl, VS, FS_GHOST);
      this.progLine = compile(gl, VS_LINE, FS_LINE);
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      const buf = (target, arr) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, arr, gl.STATIC_DRAW); return b; };
      buf(gl.ARRAY_BUFFER, m.pos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      buf(gl.ARRAY_BUFFER, m.nrm); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      buf(gl.ARRAY_BUFFER, m.ao); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
      buf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
      this.indexType = m.idx instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
      this.indexCount = m.idx.length;
      gl.bindVertexArray(null);
      // line buffer
      this.lineVao = gl.createVertexArray(); gl.bindVertexArray(this.lineVao);
      this.lineBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, 64 * 3 * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      // volume
      this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, this.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, v.dims[0], v.dims[1], v.dims[2], 0, gl.RED, gl.UNSIGNED_BYTE, v.data);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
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
      const dpr = Math.min(window.devicePixelRatio || 1, this.opts.dprCap);
      const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
      this.cssW = w; this.cssH = h;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    }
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
    render() {
      const gl = this.gl, u = this.u;
      if (!u) return;
      this.resize();
      const VP = this.camera(), pl = this.plane(), v = this.data.vol;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      // brain + cap
      let P = this.progBrain; gl.useProgram(P.p);
      gl.uniformMatrix4fv(P.u.uVP, false, VP);
      gl.uniform4f(P.u.uPlane, pl.n[0], pl.n[1], pl.n[2], pl.w);
      gl.uniform3fv(P.u.uEye, this.eye);
      gl.uniform3f(P.u.uVolMin, v.origin[0], v.origin[1], v.origin[2]);
      gl.uniform3f(P.u.uVolInv, 1 / (v.dims[0] * v.spacing), 1 / (v.dims[1] * v.spacing), 1 / (v.dims[2] * v.spacing));
      gl.uniform3f(P.u.uVolHalf, 0.5 / v.dims[0], 0.5 / v.dims[1], 0.5 / v.dims[2]);
      gl.uniform3fv(P.u.uBase, u.base); gl.uniform3fv(P.u.uRim, u.rim); gl.uniform3fv(P.u.uEdge, u.edge);
      gl.uniform1f(P.u.uEdgeOn, u.edgeOn);
      gl.uniform3fv(P.u.uMap0, u.map[0]); gl.uniform3fv(P.u.uMap1, u.map[1]); gl.uniform3fv(P.u.uMap2, u.map[2]);
      gl.uniform1f(P.u.uContrast, u.contrast); gl.uniform3fv(P.u.uCapOut, u.capOut);
      gl.uniform4fv(P.u.uStyle, u.style);
      // key light: from the camera side, raised and to the left
      const y = ((this.yaw + 28) * Math.PI) / 180, kp = ((this.pitch + 16) * Math.PI) / 180;
      gl.uniform3f(P.u.uKey, Math.cos(kp) * Math.cos(y), Math.cos(kp) * Math.sin(y), Math.sin(kp));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.tex); gl.uniform1i(P.u.uVol, 0);
      gl.bindVertexArray(this.vao);
      gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0);
      // transparent passes
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      if (u.ghost > 0.001 && this._anyCut()) {
        P = this.progGhost; gl.useProgram(P.p);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
        gl.uniformMatrix4fv(P.u.uVP, false, VP);
        gl.uniform4f(P.u.uPlane, pl.n[0], pl.n[1], pl.n[2], pl.w);
        gl.uniform3fv(P.u.uEye, this.eye); gl.uniform3fv(P.u.uRim, u.rim); gl.uniform1f(P.u.uGhost, u.ghost);
        gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0);
        gl.disable(gl.CULL_FACE);
      }
      gl.bindVertexArray(null);
      if (u.frame && this._planeCutsBrain()) this._drawFrame(VP);
      gl.depthMask(true);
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
      const P = this.progLine; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.uVP, false, VP);
      const c = this.u.line, k = this.u.lineA;
      gl.uniform4f(P.u.uColor, c[0], c[1], c[2], 0.55 * k); gl.drawArrays(gl.LINES, 0, segs.length);
      gl.uniform4f(P.u.uColor, c[0], c[1], c[2], 0.13 * k); gl.drawArrays(gl.LINES, segs.length, box.length);
      gl.bindVertexArray(null);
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
    snapshot(type, q) { this.render(); return this.canvas.toDataURL(type || 'image/png', q); }
    destroy() { const ext = this.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
  }
  CG.BrainView = BrainView;
})();
