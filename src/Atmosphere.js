/**
 * Atmosphere — sky, stars, ground, lighting, bloom and the day/night theme.
 * Everything here is decorative: objects are tagged userData.fx so filters,
 * raycasting and hover logic in webview.js leave them alone.
 */

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export const THEMES = {
  night: {
    skyTop: 0x02030a, skyHorizon: 0x1c1f4f, skyBottom: 0x05060d, glow: 0x6d5dfc,
    sunDir: [-0.45, 0.35, -0.8],
    fog: 0x0b0e22, fogNear: 160, fogFar: 820,
    ground: 0x070a14, groundSpecular: 0x04060c,
    grid: 0x3b6bff, gridOpacity: 0.55,
    ambient: [0x6b7bbf, 0.45], key: [0x9fb4ff, 0.6], fill: [0x8a6cff, 0.22], hemi: [0x2a3a7a, 0x000000, 0.35],
    keyPos: [-80, 140, 60],
    bloom: { strength: 0.75, radius: 0.45, threshold: 0.8 },
    stars: true, windows: true,
  },
  day: {
    skyTop: 0x2f6fd0, skyHorizon: 0xcfe6ff, skyBottom: 0xdfe8f0, glow: 0xfff2c4,
    sunDir: [0.4, 0.55, 0.4],
    fog: 0xcfe0f2, fogNear: 260, fogFar: 1150,
    ground: 0x8e9aab, groundSpecular: 0x111111,
    grid: 0xffffff, gridOpacity: 0.35,
    ambient: [0xffffff, 0.6], key: [0xfff4e0, 1.1], fill: [0x8ab4f8, 0.4], hemi: [0xbfdcff, 0x6b7280, 0.25],
    keyPos: [60, 120, 60],
    bloom: { strength: 0.18, radius: 0.3, threshold: 0.95 },
    stars: false, windows: false,
  },
};

function markFx(obj) { obj.traverse(o => { o.userData.fx = true; }); return obj; }

export class Atmosphere {
  constructor(scene, camera, renderer, container) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.container = container;
    this.mode = "night";
    this.cityCenter = new THREE.Vector3();

    scene.fog = new THREE.Fog(0x000000, 100, 800);

    this._buildLights();
    this._buildSky();
    this._buildGround();
    this._buildComposer();
  }

  _buildLights() {
    const s = this.scene;
    this.ambient = new THREE.AmbientLight(0xffffff, 0.6);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
    this.key = new THREE.DirectionalLight(0xffffff, 1);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, { near: 1, far: 800, left: -250, right: 250, top: 250, bottom: -250 });
    this.fill = new THREE.DirectionalLight(0xffffff, 0.4);
    this.fill.position.set(-60, 30, -60);
    [this.ambient, this.hemi, this.key, this.fill].forEach(l => s.add(markFx(l)));
  }

  _buildSky() {
    this.skyGroup = new THREE.Group();
    this.skyUniforms = {
      topColor: { value: new THREE.Color() },
      horizonColor: { value: new THREE.Color() },
      bottomColor: { value: new THREE.Color() },
      glowColor: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
    };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        side: THREE.BackSide, depthWrite: false, fog: false,
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 topColor, horizonColor, bottomColor, glowColor, sunDir;
          varying vec3 vDir;
          void main() {
            float h = vDir.y;
            vec3 col = h > 0.0
              ? mix(horizonColor, topColor, pow(h, 0.55))
              : mix(horizonColor, bottomColor, pow(-h, 0.35));
            float g = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
            col += glowColor * (pow(g, 18.0) * 0.9 + pow(g, 3.0) * 0.18);
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    sky.renderOrder = -2;
    this.skyGroup.add(sky);

    // Stars — random points on the upper hemisphere, a few tinted warm/cool
    const N = 1800, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    const c = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const u = Math.random(), v = Math.random() * 0.95 + 0.05;
      const theta = u * Math.PI * 2, y = v, r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(theta) * r * 850, y * 850, Math.sin(theta) * r * 850], i * 3);
      c.setHSL(Math.random() < 0.5 ? 0.6 : 0.1, 0.5, 0.75 + Math.random() * 0.25);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({
      size: 1.7, sizeAttenuation: false, vertexColors: true,
      transparent: true, opacity: 0.9, depthWrite: false, fog: false,
    }));
    this.stars.renderOrder = -1;
    this.skyGroup.add(this.stars);

    this.scene.add(markFx(this.skyGroup));
  }

  _buildGround() {
    this.groundMat = new THREE.MeshPhongMaterial({ color: 0x0d1117, shininess: 90 });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(markFx(this.ground));

    // Neon grid that fades out with distance and has a slow scanning ring
    this.gridUniforms = {
      color: { value: new THREE.Color() },
      opacity: { value: 0.5 },
      center: { value: new THREE.Vector2() },
      radius: { value: 300 },
      time: { value: 0 },
    };
    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      new THREE.ShaderMaterial({
        uniforms: this.gridUniforms,
        transparent: true, depthWrite: false, fog: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          varying vec2 vP;
          void main() {
            vec4 w = modelMatrix * vec4(position, 1.0);
            vP = w.xz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: `
          uniform vec3 color; uniform float opacity, radius, time; uniform vec2 center;
          varying vec2 vP;
          float gridLine(vec2 p, float cell) {
            vec2 q = p / cell;
            vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q);
            return 1.0 - min(min(g.x, g.y), 1.0);
          }
          void main() {
            float d = distance(vP, center);
            float fade = 1.0 - smoothstep(radius * 0.25, radius, d);
            float minor = gridLine(vP, 5.0) * 0.35;
            float major = gridLine(vP, 25.0);
            float ringR = mod(time * 40.0, radius * 1.2);
            float ring = exp(-abs(d - ringR) * 0.25) * 0.35 * (1.0 - ringR / (radius * 1.2));
            float a = (max(minor, major) + ring) * fade * opacity;
            gl_FragColor = vec4(color * a, a);
          }`,
      })
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = 0.04;
    this.grid = grid;
    this.scene.add(markFx(grid));
  }

  _buildComposer() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    // Post-processing skips the canvas's built-in antialiasing, so give the composer its own
    // multisampled target — otherwise thin edges and windows shimmer when seen from afar
    const pr = this.renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.7, 0.45, 0.8);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  setTheme(mode) {
    const t = THEMES[mode] || THEMES.night;
    this.mode = mode;
    const u = this.skyUniforms;
    u.topColor.value.setHex(t.skyTop);
    u.horizonColor.value.setHex(t.skyHorizon);
    u.bottomColor.value.setHex(t.skyBottom);
    u.glowColor.value.setHex(t.glow);
    u.sunDir.value.set(...t.sunDir).normalize();

    this.scene.fog.color.setHex(t.fog);
    this.scene.fog.near = t.fogNear;
    this.scene.fog.far = t.fogFar;
    this.scene.background = new THREE.Color(t.fog);

    this.groundMat.color.setHex(t.ground);
    this.groundMat.specular.setHex(t.groundSpecular);
    this.gridUniforms.color.value.setHex(t.grid);
    this.gridUniforms.opacity.value = t.gridOpacity;

    this.ambient.color.setHex(t.ambient[0]); this.ambient.intensity = t.ambient[1];
    this.key.color.setHex(t.key[0]); this.key.intensity = t.key[1];
    this.key.position.set(...t.keyPos).add(this.cityCenter);
    this.fill.color.setHex(t.fill[0]); this.fill.intensity = t.fill[1];
    this.hemi.color.setHex(t.hemi[0]); this.hemi.groundColor.setHex(t.hemi[1]); this.hemi.intensity = t.hemi[2];

    this.bloom.strength = t.bloom.strength;
    this.bloom.radius = t.bloom.radius;
    this.bloom.threshold = t.bloom.threshold;

    this.stars.visible = t.stars;
    return t;
  }

  /** Grid fade radius follows the city size. */
  setCityBounds(center, radius) {
    this.gridUniforms.center.value.set(center.x, center.z);
    this.gridUniforms.radius.value = Math.max(radius * 2.2, 120);
    // Keep the shadow frustum snug around the city for crisper shadows
    const r = Math.max(radius * 1.3, 60);
    Object.assign(this.key.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    this.cityCenter.copy(center);
    this.key.target.position.copy(center);
    this.key.position.set(...THEMES[this.mode].keyPos).add(center);
    if (!this.key.target.parent) this.scene.add(markFx(this.key.target));
    this.key.shadow.camera.updateProjectionMatrix();
  }

  update(time) {
    this.skyGroup.position.copy(this.camera.position);
    this.gridUniforms.time.value = time;
    if (this.stars.visible) this.stars.material.opacity = 0.8 + Math.sin(time * 1.7) * 0.1;
  }

  render() { this.composer.render(); }

  resize(w, h) {
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
  }
}
