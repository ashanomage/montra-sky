// The Montra galaxy. Every layer means something:
//   stars ............ holder wallets (size + colour = value held; they twinkle; the richest carry diffraction spikes)
//   spiral arms ...... time: launches sit on four arms from the first (core) to the newest (rim); arm dust is brighter on busy launch days
//   nebulae .......... the big communities, sized by holders; graduated tokens leave a supernova-remnant ring
//   the core ......... MONTRA: a bright bulge around the burn core (a black hole whose accretion disk orbits and flares on buybacks)
//   shooting stars ... live buys / sells / sends; supernovas ... graduations as they happen
// The whole galaxy turns slowly (and holds still while you look at something). Bloom gives the light its glow.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { Chunk, Constellation, Meta } from "../api";

const HASH = /* glsl */ `float h1(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`;

const STAR_VS = /* glsl */ `
  attribute float mag; attribute float flags; attribute float born;
  uniform float uScale, uPx, uCursor, uDim, uSize, uTime;
  varying vec3 vColor; varying float vA; varying float vSpike;
  ${HASH}
  void main() {
    vec3 p = position * uScale;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float shown = born <= uCursor ? 1.0 : 0.0;
    float fresh = 1.0 - clamp((uCursor - born) / 36.0, 0.0, 1.0);   // stars born in the last day and a half flare in the time-lapse
    float m = mag;
    float h = h1(position);
    float tw = 0.78 + 0.22 * sin(uTime * (0.8 + h * 2.6) + h * 40.0);   // twinkle: each star its own rhythm
    float s = (1.0 + m * m * 11.0) * uSize * uPx * (560.0 / max(-mv.z, 1.0));
    s = clamp(s, 1.3 * uPx, 34.0 * uPx) * (1.0 + fresh * 1.5);
    gl_PointSize = shown * s;
    vec3 ice = vec3(0.66, 0.74, 0.90), white = vec3(0.96, 0.95, 0.92), gold = vec3(1.0, 0.78, 0.42);
    vColor = m < 0.45 ? mix(ice, white, m / 0.45) : mix(white, gold, smoothstep(0.45, 0.82, m));
    if (mod(flags, 2.0) >= 1.0) vColor = mix(vColor, vec3(1.0, 0.62, 0.36), 0.5);   // launch creators run warmer
    vA = (0.30 + 0.70 * m) * mix(1.0, tw, 1.0 - m * 0.6) * (1.0 - uDim * 0.82) + fresh * 0.6;
    vSpike = smoothstep(0.66, 0.9, m) * step(9.0 * uPx, s);
  }`;
const STAR_FS = /* glsl */ `
  varying vec3 vColor; varying float vA; varying float vSpike;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q) * 2.0;
    float core = exp(-d * d * 18.0);                 // the hot centre
    float halo = exp(-d * 4.2) * 0.38;               // the glow around it
    float spikes = vSpike * (exp(-abs(q.x) * 90.0) + exp(-abs(q.y) * 90.0)) * (1.0 - d) * 0.55;
    float a = (core + halo + spikes) * smoothstep(1.0, 0.7, d);
    if (a < 0.008) discard;
    gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.55) * a * vA, 1.0);
  }`;

// soft clouds: nebulae, arm dust and the bulge (a camera-facing sprite per particle)
const CLOUD_VS = /* glsl */ `
  attribute float size; attribute vec3 color; attribute float alpha;
  uniform float uPx, uDim, uTime, uCore;
  varying vec3 vC; varying float vAl;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(size * uPx * (600.0 / max(-mv.z, 1.0)), 240.0 * uPx);
    vC = color; vAl = alpha * 0.65 * (1.0 - uDim * 0.85) * smoothstep(20.0, 260.0, -mv.z) * mix(uCore, 1.0, smoothstep(60.0, 320.0, length(position.xz)));
  }`;
const CLOUD_FS = /* glsl */ `
  varying vec3 vC; varying float vAl;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-d * d * 3.2) * smoothstep(1.0, 0.6, d) * vAl;
    if (a < 0.002) discard;
    gl_FragColor = vec4(vC * a, 1.0);
  }`;

export type Label = { el: HTMLElement; c: Constellation; v: THREE.Vector3 };
type Trail = { line: THREE.Line; t0: number; dur: number; mat: THREE.ShaderMaterial };

export class Sky {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  galaxy = new THREE.Group();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  composer: EffectComposer | null = null;
  bloom: UnrealBloomPass | null = null;
  meta: Meta | null = null;
  chunks: Chunk[] = [];
  starMat: THREE.ShaderMaterial;
  cloudMat: THREE.ShaderMaterial;
  starGroup = new THREE.Group();
  lines: THREE.LineSegments | null = null;
  reticle: THREE.Mesh;
  core: THREE.Mesh;
  disk: THREE.Points;
  trails: Trail[] = [];
  novas: { mesh: THREE.Mesh; t0: number }[] = [];
  labels: Label[] = [];
  rings: THREE.Mesh[] = [];
  labelLayer: HTMLElement;
  onPick: ((i: number) => void) | null = null;
  onLabel: ((c: Constellation) => void) | null = null;
  private tween: { from: THREE.Vector3; to: THREE.Vector3; tf: THREE.Vector3; tt: THREE.Vector3; t0: number; dur: number } | null = null;
  private clock = new THREE.Timer();
  private raf = 0;
  private mobile: boolean;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private down: { x: number; y: number; t: number } | null = null;
  private lastLabelAt = 0;
  private markLocal: THREE.Vector3 | null = null;
  private inset = { right: 0, bottom: 0 };

  /** Film mode: no clock of its own; every frame is rendered on demand at a given time (frame-exact capture). */
  film = new URLSearchParams(location.search).has("film");
  private filmMs = 0;
  private nowMs() { return this.film ? this.filmMs : performance.now(); }
  constructor(private canvas: HTMLCanvasElement, labelLayer: HTMLElement) {
    this.mobile = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
    this.labelLayer = labelLayer;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: new URLSearchParams(location.search).has("film") });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.mobile ? 1.5 : 2));
    this.renderer.setClearColor(0x000000, 1);
    this.camera = new THREE.PerspectiveCamera(50, 1, 1, 30000);
    this.camera.position.set(0, 1150, 1550);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, rotateSpeed: 0.5, zoomSpeed: 0.9, minDistance: 6, maxDistance: 5200, enablePan: true, screenSpacePanning: true });
    this.controls.addEventListener("start", () => { this.tween = null; });
    const px = this.renderer.getPixelRatio();
    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 1 }, uPx: { value: px }, uCursor: { value: 1e9 }, uDim: { value: 0 }, uSize: { value: this.mobile ? 1.15 : 1 }, uTime: { value: 0 } },
    });
    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uPx: { value: px }, uDim: { value: 0 }, uTime: { value: 0 }, uCore: { value: 1 } },
    });
    this.scene.add(this.galaxy);
    this.galaxy.add(this.starGroup);
    this.scene.add(this.backdrop());
    // the reticle: a thin brass ring that always faces the camera
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(1, 1.05, 96), new THREE.MeshBasicMaterial({ color: 0xd6b26a, transparent: true, opacity: 0.95, depthTest: false }));
    this.reticle.visible = false; this.reticle.renderOrder = 10;
    this.scene.add(this.reticle);
    // the core: a black hole with a hot photon ring (camera-facing) ...
    this.core = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uPulse: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform float uT, uPulse;
        void main(){ vec2 p = (vUv - 0.5) * 2.0; float r = length(p); float a = atan(p.y, p.x);
          float ring = exp(-pow((r - 0.34) * 22.0, 2.0)) * (0.8 + 0.2 * sin(a * 3.0 + uT * 0.7));
          float halo = exp(-pow((r - 0.34) * 5.0, 2.0)) * 0.25;
          float hole = smoothstep(0.29, 0.33, r);
          vec3 c = vec3(1.0, 0.80, 0.50) * (ring * (1.2 + uPulse * 2.0) + halo) * hole;
          gl_FragColor = vec4(c, 1.0); }`,
    }));
    this.core.scale.setScalar(110);
    this.galaxy.add(this.core);
    // ... ringed by an accretion disk that orbits (inner particles faster) and flares when a buyback lands
    this.disk = this.accretion();
    this.galaxy.add(this.disk);
    this.resize();
    if (!this.reduced || true) this.setupBloom();
    addEventListener("resize", this.resize);
    canvas.addEventListener("pointerdown", this.pd);
    canvas.addEventListener("pointerup", this.pu);
    this.loop();
  }

  private setupBloom() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const scale = this.mobile ? 0.5 : 1;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w * scale, h * scale), 0.62, 0.5, 0.22);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.setSize(w, h);
  }

  /** A faint far field of stars behind everything (not wallets: the universe beyond Montra). */
  private backdrop() {
    const n = this.mobile ? 3000 : 9000;
    const pos = new Float32Array(n * 3), size = new Float32Array(n), color = new Float32Array(n * 3), alpha = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = 14000 + Math.random() * 6000;
      const s = Math.sqrt(1 - u * u);
      pos.set([Math.cos(th) * s * r, u * r * 0.7, Math.sin(th) * s * r], i * 3);
      size[i] = 6 + Math.random() ** 6 * 40;
      const warm = Math.random();
      color.set(warm > 0.8 ? [1, 0.86, 0.7] : [0.72, 0.8, 1], i * 3);
      alpha[i] = 0.18 + Math.random() ** 3 * 0.6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("size", new THREE.BufferAttribute(size, 1));
    g.setAttribute("color", new THREE.BufferAttribute(color, 3));
    g.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));
    const p = new THREE.Points(g, this.cloudMat); p.frustumCulled = false; p.renderOrder = -2;
    return p;
  }

  private accretion() {
    const n = this.mobile ? 2500 : 7000;
    const r0 = new Float32Array(n), ph = new Float32Array(n), y = new Float32Array(n), pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { r0[i] = 40 + Math.pow(Math.random(), 1.8) * 120; ph[i] = Math.random() * Math.PI * 2; y[i] = (Math.random() - 0.5) * 3 * (r0[i] / 60); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("r0", new THREE.BufferAttribute(r0, 1));
    g.setAttribute("ph", new THREE.BufferAttribute(ph, 1));
    g.setAttribute("yy", new THREE.BufferAttribute(y, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uPx: { value: this.renderer.getPixelRatio() }, uPulse: { value: 0 }, uDim: { value: 0 } },
      vertexShader: `attribute float r0, ph, yy; uniform float uT, uPx, uPulse; varying float vH;
        void main(){ float w = 18.0 / pow(r0, 1.5); float a = ph + uT * w * (1.0 + uPulse);
          vec3 p = vec3(cos(a) * r0, yy, sin(a) * r0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          vH = 1.0 - (r0 - 40.0) / 120.0;
          gl_PointSize = clamp((1.2 + vH * 2.0) * uPx * (500.0 / max(-mv.z, 1.0)), 1.0, 8.0 * uPx); }`,
      fragmentShader: `varying float vH; uniform float uPulse, uDim; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 4.0);
          vec3 c = mix(vec3(0.85, 0.45, 0.22), vec3(1.0, 0.9, 0.7), vH); gl_FragColor = vec4(c * a * (0.35 + vH * 0.5) * (1.0 + uPulse * 1.5) * (1.0 - uDim * 0.8), 1.0); }`,
    });
    const p = new THREE.Points(g, m); p.frustumCulled = false;
    return p;
  }

  /** Arm dust, dust lanes, the bulge, and a nebula per big community, all from the star set's own numbers. */
  private buildClouds(meta: Meta) {
    const R = meta.R;
    const days = Object.entries(meta.perDay).sort();
    const maxDay = Math.max(1, ...days.map(([, n]) => n));
    const activity = (u: number) => {
      // launches that day, mapped onto the arm's time axis
      const t = meta.t0 + u * (meta.t1 - meta.t0);
      const d = new Date(t).toISOString().slice(0, 10);
      return Math.sqrt((meta.perDay[d] ?? 0) / maxDay);
    };
    const N = this.mobile ? 9000 : 26000;
    const pos: number[] = [], size: number[] = [], color: number[] = [], alpha: number[] = [];
    const push = (x: number, y: number, z: number, s: number, c: [number, number, number], a: number) => { pos.push(x, y, z); size.push(s); color.push(...c); alpha.push(a); };
    // the arms: the same spiral the server lays launches on
    for (let i = 0; i < N; i++) {
      const u = Math.pow(Math.random(), 0.9);
      const arm = i % 4;
      const r = 90 + Math.pow(u, 0.8) * (R - 120);
      const spread = 0.16 + u * 0.18;
      const th = arm * (Math.PI / 2) + u * Math.PI * 1.6 + (Math.random() - 0.5) * spread * 2;
      const rr = r + (Math.random() - 0.5) * 60;
      const y = (Math.random() - 0.5) * 22 * (1 - u * 0.5);
      const act = activity(u);
      const k = Math.random();
      const c: [number, number, number] = k < 0.55 ? [0.55, 0.42, 0.28] : k < 0.85 ? [0.34, 0.42, 0.58] : [0.62, 0.52, 0.42];
      push(Math.cos(th) * rr, y, Math.sin(th) * rr, 22 + Math.random() * 50, c, (0.005 + act * 0.024) * (1.2 - u * 0.5));
    }
    // the bulge around MONTRA
    for (let i = 0; i < (this.mobile ? 400 : 1200); i++) {
      const r = Math.pow(Math.random(), 1.6) * 260, th = Math.random() * Math.PI * 2;
      push(Math.cos(th) * r, (Math.random() - 0.5) * r * 0.35, Math.sin(th) * r, 50 + Math.random() * 90, [1.0, 0.78, 0.5], 0.02 * (1 - r / 280));
    }
    // a nebula for each big community; graduated ones leave a remnant ring
    const top = meta.constellations.slice(0, this.mobile ? 60 : 140);
    let rings = 0;
    for (const c of top) {
      if (c.c[0] === 0 && c.c[2] === 0) continue;
      const rad = Math.min(150, 8 + Math.sqrt(Math.max(c.h, c.homed)) * 2.2);
      const n = Math.min(40, 6 + Math.round(Math.sqrt(c.h)));
      const tint: [number, number, number] = c.g ? [0.95, 0.72, 0.42] : [0.52, 0.62, 0.78];
      for (let k = 0; k < n; k++) {
        const g = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
        push(c.c[0] + g() * rad, c.c[1] + g() * rad * 0.3, c.c[2] + g() * rad, rad * (0.5 + Math.random() * 0.8), tint, 0.022);
      }
      if (c.g && rings++ < 18) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(rad * 0.97, rad, 128), new THREE.MeshBasicMaterial({ color: 0xe8c48a, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
        ring.position.set(...c.c); ring.rotation.x = -Math.PI / 2 + (Math.random() - 0.5) * 0.6; ring.rotation.y = (Math.random() - 0.5) * 0.6;
        this.galaxy.add(ring); this.rings.push(ring);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("size", new THREE.Float32BufferAttribute(size, 1));
    g.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
    g.setAttribute("alpha", new THREE.Float32BufferAttribute(alpha, 1));
    const clouds = new THREE.Points(g, this.cloudMat);
    clouds.frustumCulled = false; clouds.renderOrder = -1;
    this.galaxy.add(clouds);
    // dust lanes: dark matter in front of the arms' inner edge (normal blending darkens what's behind)
    const dn = this.mobile ? 1500 : 5000;
    const dpos = new Float32Array(dn * 3), dsize = new Float32Array(dn);
    for (let i = 0; i < dn; i++) {
      const u = Math.pow(Math.random(), 0.9), arm = i % 4;
      const r = 90 + Math.pow(u, 0.8) * (R - 120) - 30;
      const th = arm * (Math.PI / 2) + u * Math.PI * 1.6 - 0.12 + (Math.random() - 0.5) * 0.1;
      dpos.set([Math.cos(th) * r, (Math.random() - 0.5) * 8, Math.sin(th) * r], i * 3);
      dsize[i] = 30 + Math.random() * 50;
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(dpos, 3));
    dg.setAttribute("size", new THREE.BufferAttribute(dsize, 1));
    const dm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.NormalBlending, uniforms: { uPx: { value: this.renderer.getPixelRatio() } },
      vertexShader: `attribute float size; uniform float uPx; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = min(size * uPx * (600.0 / max(-mv.z, 1.0)), 300.0 * uPx); }`,
      fragmentShader: `void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 3.0) * smoothstep(1.0, 0.6, d) * 0.22; gl_FragColor = vec4(0.008, 0.006, 0.005, a); }`,
    });
    const dust = new THREE.Points(dg, dm); dust.frustumCulled = false; dust.renderOrder = 0;
    this.galaxy.add(dust);
  }

  setInset(right: number, bottom: number) { this.inset = { right, bottom }; this.resize(); }
  resize = () => {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    if (this.inset.right || this.inset.bottom) this.camera.setViewOffset(w, h, this.inset.right / 2, this.inset.bottom / 2, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  };

  setMeta(meta: Meta) {
    this.meta = meta;
    this.starMat.uniforms.uScale.value = meta.scale * 32767;
    this.buildClouds(meta);
    this.buildLabels();
  }

  addChunk(c: Chunk) {
    this.chunks.push(c);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(c.pos, 3, true));
    g.setAttribute("mag", new THREE.BufferAttribute(c.mag, 1, true));
    g.setAttribute("flags", new THREE.BufferAttribute(c.flags, 1, false));
    g.setAttribute("born", new THREE.BufferAttribute(c.born, 1, false));
    const pts = new THREE.Points(g, this.starMat);
    pts.frustumCulled = false;
    this.starGroup.add(pts);
    if (this.chunks.length === 1) this.buildLines();
  }
  get loaded() { return this.chunks.reduce((s, c) => s + c.n, 0); }

  /** Star i's position in galaxy coordinates (stars are in brightness order across the chunks). */
  starPos(i: number): THREE.Vector3 | null {
    if (!this.meta || i < 0) return null;
    const CH = this.meta.chunks[0];
    const c = this.chunks[Math.floor(i / CH)];
    if (!c) return null;
    const k = i % CH, s = this.meta.scale;
    return new THREE.Vector3(c.pos[k * 3] * s, c.pos[k * 3 + 1] * s, c.pos[k * 3 + 2] * s);
  }
  private world(local: THREE.Vector3) { this.galaxy.updateMatrixWorld(); return this.galaxy.localToWorld(local.clone()); }

  private buildLines() {
    if (!this.meta || this.lines) return;
    const v: number[] = [];
    for (const c of this.meta.constellations.slice(0, 90)) {
      for (let k = 1; k < c.lines.length; k++) {
        const a = this.starPos(c.lines[k - 1]), b = this.starPos(c.lines[k]);
        if (a && b && a.distanceTo(b) < 110) v.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xb8975a, transparent: true, opacity: 0.14, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.galaxy.add(this.lines);
  }

  private buildLabels() {
    if (!this.meta) return;
    this.labelLayer.textContent = "";
    this.labels = this.meta.constellations.slice(0, 120).filter((c) => c.s).map((c) => {
      const el = document.createElement("button");
      el.className = "clabel";
      el.type = "button";
      el.textContent = c.s ?? "";
      el.setAttribute("aria-label", `${c.n ?? c.s}: ${c.h.toLocaleString("en-US")} holders`);
      el.onclick = () => this.onLabel?.(c);
      this.labelLayer.appendChild(el);
      return { el, c, v: new THREE.Vector3(...c.c) };
    });
  }

  private updateLabels() {
    const now = performance.now();
    if (now - this.lastLabelAt < 80) return;
    this.lastLabelAt = now;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const taken: [number, number, number, number][] = [];
    const max = this.mobile ? 12 : 30;
    let shown = 0;
    const cursor = this.starMat.uniforms.uCursor.value as number;
    const dim = (this.starMat.uniforms.uDim.value as number) > 0.5;
    this.galaxy.updateMatrixWorld();
    for (const L of this.labels) {
      const p = this.galaxy.localToWorld(L.v.clone()).project(this.camera);
      const born = this.meta ? (L.c.l - this.meta.t0) / this.meta.hourMs : 0;
      const visible = !dim && p.z < 1 && Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.92 && born <= cursor && shown < max;
      if (!visible) { L.el.style.opacity = "0"; L.el.style.visibility = "hidden"; continue; }
      const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
      const bw = 12 + (L.c.s?.length ?? 4) * 8, bh = 22;
      if (taken.some(([a, b, c2, d]) => x < c2 && x + bw > a && y < d && y + bh > b)) { L.el.style.opacity = "0"; L.el.style.visibility = "hidden"; continue; }
      taken.push([x - 4, y - 4, x + bw + 4, y + bh + 4]);
      shown++;
      L.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      L.el.style.opacity = "1";
      L.el.style.visibility = "visible";
    }
  }

  // ------------------------------------------------------------------ camera (targets are in galaxy coordinates)
  flyTo(local: THREE.Vector3, dist = 60, dur = 2200) {
    const target = this.world(local);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 0.1) dir.set(0, 0.5, 1).normalize();
    dir.y = Math.max(dir.y, 0.25); dir.normalize();
    const to = target.clone().add(dir.multiplyScalar(dist));
    this.tween = { from: this.camera.position.clone(), to, tf: this.controls.target.clone(), tt: target.clone(), t0: performance.now(), dur: this.reduced ? 1 : dur };
  }
  nav() { return { target: this.controls.target, cam: this.camera.position, rot: this.galaxy.rotation.y }; }
  flyToWorldXZ(x: number, z: number) {
    const target = new THREE.Vector3(x, 0, z);
    const to = target.clone().add(new THREE.Vector3(0, 300, 380));
    this.tween = { from: this.camera.position.clone(), to, tf: this.controls.target.clone(), tt: target, t0: performance.now(), dur: this.reduced ? 1 : 1600 };
  }
  overview() { this.mark(null); this.flyTo(new THREE.Vector3(0, 0, 0), 1950, 1800); }
  mark(local: THREE.Vector3 | null, size = 3) {
    this.markLocal = local ? local.clone() : null;
    this.reticle.visible = !!local;
    this.reticle.userData.size = size;
  }

  // ------------------------------------------------------------------ live moments
  shoot(from: THREE.Vector3, to: THREE.Vector3, kind: "buy" | "sell" | "send", strength = 0.5) {
    if (this.reduced || this.trails.length > 40) return;
    const N = 48;
    const mid = from.clone().lerp(to, 0.5); mid.y += from.distanceTo(to) * 0.18;
    const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= N; k++) pts.push(curve.getPoint(k / N));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    g.setAttribute("u", new THREE.Float32BufferAttribute(pts.map((_, k) => k / N), 1));
    const color = kind === "buy" ? new THREE.Color(0xf0c880) : kind === "sell" ? new THREE.Color(0xe08070) : new THREE.Color(0xc6d0e0);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uHead: { value: 0 }, uC: { value: color }, uS: { value: 0.45 + strength * 0.9 } },
      vertexShader: `attribute float u; varying float vU; void main(){ vU = u; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float vU; uniform float uHead, uS; uniform vec3 uC; void main(){ float d = uHead - vU; float a = d < 0.0 ? 0.0 : exp(-d * 9.0); gl_FragColor = vec4(uC * a * uS, 1.0); }`,
    });
    const line = new THREE.Line(g, mat);
    line.frustumCulled = false;
    this.galaxy.add(line);
    this.trails.push({ line, t0: this.nowMs(), dur: 1400 + from.distanceTo(to) * 1.2, mat });
  }
  supernova(local: THREE.Vector3) {
    if (this.reduced) return;
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 96), new THREE.MeshBasicMaterial({ color: 0xf6dca6, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending }));
    mesh.position.copy(this.world(local));
    this.scene.add(mesh);
    this.novas.push({ mesh, t0: this.nowMs() });
  }
  pulseCore() {
    (this.core.material as THREE.ShaderMaterial).uniforms.uPulse.value = 1;
    (this.disk.material as THREE.ShaderMaterial).uniforms.uPulse.value = 1;
  }

  setCursor(hours: number | null) { this.starMat.uniforms.uCursor.value = hours ?? 1e9; if (this.lines) this.lines.visible = hours == null; }
  setDim(on: boolean) {
    this.starMat.uniforms.uDim.value = on ? 1 : 0; this.cloudMat.uniforms.uDim.value = on ? 1 : 0;
    (this.disk.material as THREE.ShaderMaterial).uniforms.uDim.value = on ? 1 : 0;
  }

  // ------------------------------------------------------------------ picking: nearest bright star to the tap
  private pd = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  private pu = (e: PointerEvent) => {
    const d = this.down; this.down = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 600) return;
    const i = this.pick(e.clientX, e.clientY);
    if (i >= 0) this.onPick?.(i);
  };
  pick(cx: number, cy: number): number {
    if (!this.meta) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width, h = rect.height, x0 = cx - rect.left, y0 = cy - rect.top;
    this.camera.updateMatrixWorld(); this.galaxy.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(this.galaxy.matrixWorld).elements;
    const s = this.meta.scale, CH = this.meta.chunks[0];
    const cursor = this.starMat.uniforms.uCursor.value as number;
    const R = this.mobile ? 22 : 12;
    let best = -1, bestScore = Infinity;
    for (let k = 0; k < this.chunks.length; k++) {
      const c = this.chunks[k];
      for (let j = 0; j < c.n; j++) {
        if (c.born[j] > cursor) continue;
        const X = c.pos[j * 3] * s, Y = c.pos[j * 3 + 1] * s, Z = c.pos[j * 3 + 2] * s;
        const W = m[3] * X + m[7] * Y + m[11] * Z + m[15];
        if (W <= 0) continue;
        const px = ((m[0] * X + m[4] * Y + m[8] * Z + m[12]) / W * 0.5 + 0.5) * w;
        const py = (-(m[1] * X + m[5] * Y + m[9] * Z + m[13]) / W * 0.5 + 0.5) * h;
        const dx = px - x0, dy = py - y0;
        if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
        const score = Math.hypot(dx, dy) - (c.mag[j] / 255) * 8;
        if (score < bestScore) { bestScore = score; best = k * CH + j; }
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ frame
  private loop = () => {
    if (this.film) return;
    this.raf = requestAnimationFrame(this.loop);
    this.clock.update();
    this.step(Math.min(0.05, this.clock.getDelta()), performance.now(), this.clock.getElapsed());
  };

  /** Render one film frame: camera, look target, field of view, time in seconds, galaxy turn, time-lapse cursor. */
  filmFrame(o: { pos: number[]; target: number[]; fov: number; t: number; rot?: number; cursor?: number | null; mark?: number[] | null; dim?: number; bloom?: number; core?: number; rings?: boolean; size?: number }) {
    this.cloudMat.uniforms.uCore.value = o.core ?? 1;
    for (const r of this.rings) r.visible = o.rings ?? true;
    this.starMat.uniforms.uSize.value = o.size ?? 1;
    this.filmMs = o.t * 1000;
    this.camera.position.set(o.pos[0], o.pos[1], o.pos[2]);
    this.controls.target.set(o.target[0], o.target[1], o.target[2]);
    this.camera.fov = o.fov; this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.controls.target);
    this.galaxy.rotation.y = o.rot ?? 0;
    this.setCursor(o.cursor ?? null);
    this.mark(o.mark ? new THREE.Vector3(o.mark[0], o.mark[1], o.mark[2]) : null, 2.5);
    this.starMat.uniforms.uDim.value = o.dim ?? 0; this.cloudMat.uniforms.uDim.value = o.dim ?? 0;
    if (this.bloom && o.bloom != null) this.bloom.strength = o.bloom;
    this.tween = null;
    this.step(1 / 30, this.filmMs, o.t, true);
    return this.canvas.toDataURL("image/jpeg", 0.95);
  }

  private step(dt: number, now: number, t: number, filming = false) {
    if (filming) { /* camera set by the caller */ } else if (this.tween) {
      const k = Math.min(1, (now - this.tween.t0) / this.tween.dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, e);
      this.controls.target.lerpVectors(this.tween.tf, this.tween.tt, e);
      if (k >= 1) this.tween = null;
    } else if (!filming && !this.reduced && !this.markLocal) {
      // the galaxy turns (about one turn an hour) unless you're looking at something in it
      this.galaxy.rotation.y += dt * 0.0017;
    }
    if (!filming) this.controls.update();
    this.starMat.uniforms.uTime.value = this.reduced ? 0 : t;
    const cm = this.core.material as THREE.ShaderMaterial, dm = this.disk.material as THREE.ShaderMaterial;
    cm.uniforms.uT.value = t; dm.uniforms.uT.value = this.reduced ? 0 : t;
    cm.uniforms.uPulse.value = Math.max(0, cm.uniforms.uPulse.value - dt * 0.4);
    dm.uniforms.uPulse.value = Math.max(0, dm.uniforms.uPulse.value - dt * 0.4);
    // the photon ring faces the camera
    this.galaxy.updateMatrixWorld();
    this.core.quaternion.copy(this.galaxy.quaternion.clone().invert().multiply(this.camera.quaternion));
    if (this.markLocal) {
      this.reticle.position.copy(this.world(this.markLocal));
      this.reticle.quaternion.copy(this.camera.quaternion);
      const d = this.camera.position.distanceTo(this.reticle.position);
      const breathe = this.reduced ? 1 : 1 + Math.sin(now / 520) * 0.06;
      this.reticle.scale.setScalar(Math.max(this.reticle.userData.size ?? 3, d * 0.035) * breathe);
    }
    for (let k = this.trails.length - 1; k >= 0; k--) {
      const tr = this.trails[k]; const u = (now - tr.t0) / tr.dur;
      tr.mat.uniforms.uHead.value = u * 1.25;
      if (u > 1.6) { this.galaxy.remove(tr.line); tr.line.geometry.dispose(); tr.mat.dispose(); this.trails.splice(k, 1); }
    }
    for (let k = this.novas.length - 1; k >= 0; k--) {
      const n = this.novas[k]; const u = (now - n.t0) / 2600;
      n.mesh.quaternion.copy(this.camera.quaternion);
      n.mesh.scale.setScalar(4 + u * 90);
      (n.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - u);
      if (u >= 1) { this.scene.remove(n.mesh); n.mesh.geometry.dispose(); this.novas.splice(k, 1); }
    }
    this.updateLabels();
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  };

  /** A square crop of the sky around p (galaxy coordinates), drawn top-down on a 2D canvas (the share card). */
  drawCrop(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, p: THREE.Vector3, radius: number) {
    if (!this.meta) return;
    const s = this.meta.scale;
    for (const c of this.chunks) {
      for (let j = 0; j < c.n; j++) {
        const X = c.pos[j * 3] * s - p.x, Z = c.pos[j * 3 + 2] * s - p.z;
        if (Math.abs(X) > radius || Math.abs(Z) > radius) continue;
        const m = c.mag[j] / 255;
        const x = cx + (X / radius) * size / 2, y = cy + (Z / radius) * size / 2;
        const r = 0.5 + m * m * 3.2;
        if (m > 0.5) { const g = ctx.createRadialGradient(x, y, 0, x, y, r * 5); g.addColorStop(0, "rgba(240,200,130,0.35)"); g.addColorStop(1, "rgba(240,200,130,0)"); ctx.fillStyle = g; ctx.fillRect(x - r * 5, y - r * 5, r * 10, r * 10); }
        ctx.globalAlpha = 0.3 + m * 0.7;
        ctx.fillStyle = m > 0.6 ? "#f0cb86" : "#c7d0de";
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    removeEventListener("resize", this.resize);
    this.controls.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
