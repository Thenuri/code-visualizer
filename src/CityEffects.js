/**
 * CityEffects — motion and life layered on top of the city built by CodeCityVisualizer:
 * rise-from-the-ground build animation, lit windows at night, drifting chimney smoke,
 * light pulses along inheritance ridges / composition walkways, and a hover spotlight.
 * Nothing here changes what a building encodes (sizes and colours stay as generated).
 */

import * as THREE from "three";

const RISE_SPREAD = 1.4;   // seconds between the first and last building starting to rise
const RISE_TIME   = 0.9;   // seconds each object takes to rise

const easeOutBack = (k) => { const c = 1.2; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };

function markFx(obj) { obj.traverse(o => { o.userData.fx = true; }); return obj; }

// A handful of random window patterns, shared by all floors (used as emissiveMap)
function makeWindowTextures(count) {
  const out = [];
  for (let n = 0; n < count; n++) {
    const cv = document.createElement("canvas");
    cv.width = 128; cv.height = 32;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#4d4d4d";               // wall: keeps roughly the original glow level
    ctx.fillRect(0, 0, 128, 32);
    const cols = 6, gap = 128 / cols;
    for (let i = 0; i < cols; i++) {
      const lit = Math.random() < 0.7;
      ctx.fillStyle = lit ? (Math.random() < 0.3 ? "#fff3cf" : "#ffffff") : "#1f1f1f";
      ctx.fillRect(i * gap + gap * 0.22, 9, gap * 0.56, 15);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.NoColorSpace;
    out.push(tex);
  }
  return out;
}

export class CityEffects {
  constructor(scene) {
    this.scene = scene;
    this.windowTextures = makeWindowTextures(5);
    this.fxGroup = markFx(new THREE.Group());
    scene.add(this.fxGroup);
    this._buildHoverBeam();
    this.reset();
  }

  reset() {
    this.root = null;
    this.rising = [];
    this.riseStart = 0;
    this.riseEnd = 0;
    this.floors = [];
    this.puffs = [];
    this.rings = [];
    this.pulses.forEach(p => { p.mesh.geometry.dispose(); p.mesh.material.dispose(); this.fxGroup.remove(p.mesh); });
    this.pulses = [];
    this.buildings = [];
    this.highlight(null);
  }

  get isRising() { return this.rising.length > 0; }

  /** Call right after the city has been generated. */
  attach(root, now, { animate = true } = {}) {
    this.reset();
    this.root = root;
    root.updateMatrixWorld(true);

    const box = new THREE.Box3();
    const cityBox = new THREE.Box3().setFromObject(root);
    const center = cityBox.getCenter(new THREE.Vector3());
    const drop = Math.max(cityBox.max.y, 10) + 12;

    root.traverse(o => {
      const ud = o.userData;
      if (ud.isBuilding && ud.node) this.buildings.push(o);
      if (ud.isMainFloorMesh && o.material && !Array.isArray(o.material)) {
        o.userData._origEmissiveIntensity = o.material.emissiveIntensity;
        o.userData._windowTex = this.windowTextures[Math.floor(Math.random() * this.windowTextures.length)];
        this.floors.push(o);
      }
      if (ud.instantiationPuff) { o.userData._seed = Math.random(); this.puffs.push(o); }
      if (ud.instantiationChimney && o.geometry?.type === "TorusGeometry") this.rings.push(o);
      if (ud.inheritanceRidge) this._addPulse(o, "ridge");
      if (ud.compositionWalkway) this._addPulse(o, "walkway");
    });

    // Everything starts below the ground and rises in a ripple from the centre outwards
    if (animate) {
      const items = root.children.map(obj => {
        box.setFromObject(obj);
        const c = box.isEmpty() ? obj.position : box.getCenter(new THREE.Vector3());
        return { obj, baseY: obj.position.y, dist: Math.hypot(c.x - center.x, c.z - center.z) };
      });
      const maxDist = Math.max(1, ...items.map(i => i.dist));
      items.forEach(i => {
        i.delay = (i.dist / maxDist) * RISE_SPREAD;
        i.drop = drop;
        i.obj.position.y = i.baseY - drop;
      });
      this.rising = items;
      this.riseStart = now;
      this.riseEnd = now + RISE_SPREAD + RISE_TIME;
    }
    return { center, radius: cityBox.getSize(new THREE.Vector3()).length() / 2 };
  }

  _addPulse(src, kind) {
    const isRidge = kind === "ridge";
    const color = isRidge ? new THREE.Color(0xc4b5fd) : new THREE.Color(0x7dd3fc);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(isRidge ? 0.32 : 0.26, 12, 8),
      new THREE.MeshBasicMaterial({ color: color.multiplyScalar(1.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    mesh.visible = false;
    this.fxGroup.add(markFx(mesh));
    this.pulses.push({ mesh, src, kind, seed: Math.random() });
  }

  _buildHoverBeam() {
    this.pulses = [];
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(0x00e5ff) }, time: { value: 0 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 color; uniform float time; varying float vY;
        void main(){
          float a = (1.0 - vY) * 0.28 * (0.85 + 0.15 * sin(time * 5.0 + vY * 12.0));
          gl_FragColor = vec4(color * a, a);
        }`,
    });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 40, 1, true), beamMat);
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 64),
      new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.beam.visible = this.ring.visible = false;
    this.fxGroup.add(markFx(this.beam));
    this.fxGroup.add(markFx(this.ring));
    this.hovered = null;
  }

  /** Spotlight the building a mesh belongs to (or clear with null). */
  highlight(mesh) {
    let b = mesh;
    while (b && !b.userData?.isBuilding) b = b.parent;
    if (b === this.hovered) return;
    this.hovered = b || null;
    if (!this.beam) return;
    if (!b) { this.beam.visible = this.ring.visible = false; return; }
    const p = b.getWorldPosition(new THREE.Vector3());
    const r = Math.max(b.userData._width || 5, b.userData._depth || 5) * 0.8;
    const h = (b.userData._totalHeight || 10) + 30;
    this.beam.scale.set(r, h, r);
    this.beam.position.set(p.x, h / 2, p.z);
    this.ring.position.set(p.x, 0.12, p.z);
    this.ring.userData._r = r;
    this.beam.visible = this.ring.visible = true;
  }

  setNight(night) {
    this.night = night;
    this.floors.forEach(f => {
      const m = f.material;
      m.emissiveMap = night ? f.userData._windowTex : null;
      m.emissiveIntensity = night ? 1.0 : f.userData._origEmissiveIntensity;
      m.needsUpdate = true;
    });
  }

  update(now) {
    // Build-up animation
    if (this.rising.length) {
      const e = now - this.riseStart;
      this.rising.forEach(i => {
        const k = Math.min(Math.max((e - i.delay) / RISE_TIME, 0), 1);
        i.obj.position.y = i.baseY - i.drop * (1 - easeOutBack(k));
      });
      if (now >= this.riseEnd) {
        this.rising.forEach(i => { i.obj.position.y = i.baseY; });
        this.rising = [];
      }
      return;
    }

    // Chimney smoke drifts up, grows and fades, then loops
    this.puffs.forEach(p => {
      const ud = p.userData;
      if (ud._baseY === undefined) { ud._baseY = p.position.y; ud._baseOpacity = p.material.opacity; }
      const ph = (now * 0.35 + ud._seed) % 1;
      p.position.y = ud._baseY - 1 + ph * 5;
      p.scale.setScalar(0.7 + ph * 1.8);
      p.material.opacity = 0.6 * Math.sin(ph * Math.PI);
    });
    this.rings.forEach((r, i) => r.scale.setScalar(1 + 0.12 * Math.sin(now * 4 + i)));

    // Light pulses: parent → child along inheritance ridges, back and forth on walkways
    this.pulses.forEach(p => {
      const s = p.src;
      p.mesh.visible = s.visible && s.parent?.visible !== false;
      if (!p.mesh.visible) return;
      if (p.kind === "ridge") {
        const len = s.geometry.parameters.depth;
        const dir = new THREE.Vector3(Math.sin(s.rotation.y), 0, Math.cos(s.rotation.y));
        const k = (now * 0.45 + p.seed) % 1;
        p.mesh.position.copy(s.position).addScaledVector(dir, (k - 0.5) * len);
        p.mesh.position.y = s.position.y + 0.45;
        p.mesh.material.opacity = Math.sin(k * Math.PI);
      } else {
        const len = s.geometry.parameters.width;
        const k = 0.5 - 0.5 * Math.cos((now * 0.9 + p.seed * 6));
        p.mesh.position.copy(s.position);
        p.mesh.position.x += (k - 0.5) * len;
        p.mesh.position.y += 0.35;
        p.mesh.material.opacity = 1;
      }
    });

    // Hover spotlight
    if (this.hovered) {
      this.beam.material.uniforms.time.value = now;
      const ph = (now * 0.8) % 1;
      const r = this.ring.userData._r;
      this.ring.scale.setScalar(r * (1 + ph * 0.8));
      this.ring.material.opacity = 0.9 * (1 - ph);
    }
  }

  /** Quick facts for the HUD. */
  stats() {
    let tallest = null, complex = null;
    this.buildings.forEach(b => {
      if (!tallest || (b.userData._totalHeight || 0) > (tallest.userData._totalHeight || 0)) tallest = b;
      if (!complex || (b.userData.node.complexity || 0) > (complex.userData.node.complexity || 0)) complex = b;
    });
    return {
      buildings: this.buildings.length,
      tallest: tallest?.userData.node.name,
      mostComplex: complex?.userData.node.name,
      mostComplexValue: complex?.userData.node.complexity || 0,
    };
  }
}
