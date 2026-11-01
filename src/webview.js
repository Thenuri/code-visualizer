/**
 * Code City 3D — Webview
 * Bundled by Vite → dist/webview.js
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Visualizer } from "./Visualizer.js";
import { Atmosphere } from "./Atmosphere.js";
import { CityEffects } from "./CityEffects.js";
import { buildChapters } from "./Story.js";

// ─── Scene ────────────────────────────────────────────────────────────────────
const container = document.getElementById("canvas-container");
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(60, container.clientWidth / container.clientHeight, 0.1, 2000);
camera.position.set(0, 60, 120);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Sky, stars, ground grid, lights and bloom live in Atmosphere; motion in CityEffects
const atmosphere = new Atmosphere(scene, camera, renderer, container);
const effects = new CityEffects(scene);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.07;
controls.screenSpacePanning = false; controls.minDistance = 3; controls.maxDistance = 1000;
controls.maxPolarAngle = Math.PI / 2.05;
controls.autoRotateSpeed = 0.35;

// ─── Visualizer ───────────────────────────────────────────────────────────────
const visualizer = new Visualizer(scene);
let cityRoot = null;        // THREE.Group returned by the last visualisation
let cityInfo = null;        // { center, radius } of the current city

// ─── Raycasting state ─────────────────────────────────────────────────────────
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2(-9999, -9999);
let mouseX = 0, mouseY = 0, isDragging = false, mouseDownPos = { x:0, y:0 };
let hoverTick = 0;

// ─── Interactive mesh list (rebuilt after each visualize) ─────────────────────
// Only contains solid building/floor meshes — never BackSide outlines or sprites
let clickMeshes = [];

let lineMeshes = [];

function collectClickMeshes() {
  clickMeshes = []; lineMeshes = [];
  scene.traverse(obj => {
    const ud = obj.userData || {};
    // Collect connection lines for hover
    if ((obj.isLine || obj.isLineSegments) &&
        (ud.inheritanceLine || ud.compositionLine || ud.instantiationLine)) {
      lineMeshes.push(obj); return;
    }
    // Polymorphism arcs removed — too confusing visually
    if (!obj.isMesh) return;
    // New spatial elements
    if (ud.compositionModule || ud.compositionAnnex || ud.compositionBadge) { clickMeshes.push(obj); return; }
    if (ud.instantiationChimney) { clickMeshes.push(obj); return; }
    if (ud.inheritancePlinth || ud.inheritanceRidge) { clickMeshes.push(obj); return; }
    if (!ud.node && !ud.isMainFloorMesh && !ud.indicatorType && !ud.isConstructorIndicator && !ud.oopConcept) return;
    if (ud.isOutlineMesh) return;
    if (ud.compositionIndicator) return;
    if (ud.instantiationIndicator) return;
    const mat = obj.material;
    if (mat && !Array.isArray(mat) && mat.side === THREE.BackSide) return;
    clickMeshes.push(obj);
  });
}

// ─── Glow system — uses a separate overlay mesh, never mutates originals ──────
const HOVER_COLOR  = 0x00e5ff;
const SELECT_COLOR = 0xff9f00;

// Pool of glow meshes added to scene when needed
let hoverGlowMeshes  = [];
let selectGlowMeshes = [];

function removeGlowMeshes(arr) {
  arr.forEach(m => {
    if (m.parent) m.parent.remove(m);
    m.geometry.dispose();
    m.material.dispose();
  });
  arr.length = 0;
}

function addGlowOverlay(targetMesh, color, scene) {
  if (!targetMesh.geometry) return null;
  // Create a slightly scaled-up copy with emissive color, rendered on back face
  const geo = targetMesh.geometry.clone();
  const mat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.BackSide,
    transparent: false,
    depthWrite: false,
  });
  const glow = new THREE.Mesh(geo, mat);
  // Attach as a child so the glow follows the mesh if it moves
  glow.scale.setScalar(1.08);
  glow.userData.isGlowOverlay = true;
  glow.userData.fx = true;
  targetMesh.add(glow);
  return glow;
}

function getBuildingMeshes(mesh) {
  // Walk up to the building group
  let cur = mesh;
  while (cur.parent && !cur.userData?.isBuilding) cur = cur.parent;
  const result = [];
  cur.traverse(o => {
    if (!o.isMesh) return;
    const ud = o.userData || {};
    if (ud.isOutlineMesh || ud.isGlowOverlay) return;
    if (ud.inheritanceFamilyRoof || ud.inheritanceFamilyStripe) return;
    if (o.parent?.userData?.scaffolding || ud.windowGlass || ud.windowFrame) return;
    const mat = o.material;
    if (mat && !Array.isArray(mat) && mat.side === THREE.BackSide) return;
    result.push(o);
  });
  return result;
}

let hoveredMesh  = null;
let selectedMesh = null;

function applyHover(mesh) {
  if (mesh === hoveredMesh) return;
  clearHover();
  hoveredMesh = mesh;
  effects.highlight(mesh);
  if (mesh === selectedMesh) return; // already selected, don't double-glow
  getBuildingMeshes(mesh).forEach(m => {
    const g = addGlowOverlay(m, HOVER_COLOR, scene);
    if (g) hoverGlowMeshes.push(g);
  });
}

function clearHover() {
  removeGlowMeshes(hoverGlowMeshes);
  hoveredMesh = null;
  effects.highlight(null);
}

function applySelection(mesh) {
  clearHover();
  if (selectedMesh && selectedMesh !== mesh) {
    removeGlowMeshes(selectGlowMeshes);
  }
  selectedMesh = mesh;
  if (!mesh) return;
  getBuildingMeshes(mesh).forEach(m => {
    const g = addGlowOverlay(m, SELECT_COLOR, scene);
    if (g) selectGlowMeshes.push(g);
  });
}

function clearSelection() {
  removeGlowMeshes(selectGlowMeshes);
  removeGlowMeshes(hoverGlowMeshes);
  selectedMesh = null;
  hoveredMesh  = null;
  closeDetailPanel();
}

// ─── UI refs ──────────────────────────────────────────────────────────────────
const loadingEl   = document.getElementById("loading");
const loadingText = document.getElementById("loading-text");
const errorEl     = document.getElementById("error");
const infoEl      = document.getElementById("info");
const statsEl     = document.getElementById("stats");
const tooltipEl   = document.getElementById("tooltip");
const detailPanel = document.getElementById("detail-panel");
const filterPanel = document.getElementById("filter-panel");
const legendEl    = document.getElementById("legend");

const showLoading = (msg) => { loadingText.textContent=msg||"Building city…"; loadingEl.classList.remove("hidden"); infoEl.classList.add("hidden"); statsEl.classList.add("hidden"); };
const hideLoading = () => loadingEl.classList.add("hidden");
const showError   = (msg) => { errorEl.textContent="⚠ "+msg; errorEl.classList.remove("hidden"); setTimeout(()=>errorEl.classList.add("hidden"),9000); };
const showInfo    = (msg) => { infoEl.querySelector("p").textContent=msg; infoEl.classList.remove("hidden"); };
const updateStats = (metrics,fc) => {
  if (!metrics) return;
  const fx = effects.stats();
  const esc = (t) => String(t).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  statsEl.innerHTML=`<span>📁 Files: <b>${fc}</b></span><span>🏛 Classes: <b>${metrics.classCount}</b></span><span>⚙ Methods: <b>${metrics.methodCount}</b></span><span>🔥 Max Cx: <b>${metrics.maxComplexity}</b></span>`
    + (fx.tallest ? `<span class="stat-extra">🏙 Tallest: <b>${esc(fx.tallest)}</b></span>` : "")
    + (fx.mostComplex && fx.mostComplex !== fx.tallest ? `<span class="stat-extra">🌶 Most complex: <b>${esc(fx.mostComplex)}</b></span>` : "");
  statsEl.classList.remove("hidden");
};

// ─── Tooltip ─────────────────────────────────────────────────────────────────
function showTooltip(x, y, node, ownerName, indicatorType, extra) {
  if (!node && !extra?.isCompositionModule) { hideTooltip(); return; }
  tooltipEl.innerHTML = buildTooltipHTML(node, ownerName, indicatorType, extra);
  tooltipEl.classList.remove("hidden");
  positionTooltip(x, y);
}
function positionTooltip(x, y) {
  const tw=tooltipEl.offsetWidth||240, th=tooltipEl.offsetHeight||80;
  tooltipEl.style.left=Math.min(x+16,window.innerWidth-tw-8)+"px";
  tooltipEl.style.top=Math.min(y+16,window.innerHeight-th-8)+"px";
}
function hideTooltip() { tooltipEl.classList.add("hidden"); }

function buildTooltipHTML(node, ownerName, indicatorType, extra) {
  // Composition annex
  if (extra?.isCompositionModule) {
    const src = extra.ownerName || ownerName || "?";
    const tgt = extra.compositionTarget || "?";
    return `
      <div class="tt-header">◆ <b>Owned unit</b> <span class="type-badge" style="background:#38bdf822;color:#38bdf8;border-color:#38bdf844">HAS-A</span></div>
      <div class="tt-owner"><b>${src}</b> owns a <b>${tgt}</b></div>
      <div class="tt-body">This annex is part of <b>${src}</b> — it keeps a <b>${tgt}</b> as one of its properties (composition). It's not a branch of ${tgt}.</div>
      <div class="tt-hint">Click for full explanation</div>`.trim();
  }

  // Instantiation chimney
  if (extra?.isInstantiationChimney) {
    const src = extra.sourceClass || "?";
    const tgt = extra.targetClass || "?";
    return `
      <div class="tt-header">🏭 <b>Factory chimney</b> <span class="type-badge" style="background:#ff660022;color:#ff6600;border-color:#ff660044">new ${tgt}</span></div>
      <div class="tt-owner"><b>${src}</b> makes new <b>${tgt}</b> objects</div>
      <div class="tt-body">Somewhere inside, <b>${src}</b> calls <code>new ${tgt}()</code>. The smoke is the new objects heading out into the program.</div>
      <div class="tt-hint">Click for full explanation</div>`.trim();
  }

  // Inheritance plinth
  if (extra?.isInheritancePlinth) {
    const root = extra.familyRoot || "?";
    const child = extra.childClass;
    const parent = extra.parentClass;
    const rel = child && parent ? `${child} extends ${parent}` : `${root} family`;
    return `
      <div class="tt-header">🔗 <b>Family business</b> <span class="type-badge" style="background:#a78bfa22;color:#a78bfa;border-color:#a78bfa44">IS-A</span></div>
      <div class="tt-owner">${child && parent ? `<b>${parent}</b> (head office) → <b>${child}</b> (branch)` : rel}</div>
      <div class="tt-body">Everything on this platform is part of the <b>${root}</b> family: head office and its branches. The ridge path runs from head office to branch.</div>
      <div class="tt-hint">Click for full explanation</div>`.trim();
  }

  if (!node) return "";

  // Indicator-specific tooltip
  if (indicatorType) {
    const lesson = getLesson(node, indicatorType);
    const iname = node.name || "?";
    if (indicatorType === "inheritance-stripe" || indicatorType === "inheritance-roof") {
      const familyRoot = extra?.familyRoot;
      const familyLine = familyRoot
        ? `<div class="tt-owner">🔗 Inheritance family: <b style="color:#a78bfa">${familyRoot}</b></div>`
        : `<div class="tt-owner">🔗 Inheritance family: <b style="color:#a78bfa">unknown</b></div>`;
      const memberLine = familyRoot && iname !== familyRoot
        ? `<div class="tt-owner">↳ <b>${iname}</b> extends from <b>${familyRoot}</b></div>`
        : `<div class="tt-owner">↳ <b>${iname}</b> is the root of this family</div>`;
      return `
        ${indicatorStrip(indicatorType, lesson, extra)}
        <div class="tt-header">🏛 <b>${iname}</b></div>
        ${familyLine}
        ${memberLine}
        <div class="tt-hint">Click for full lesson · Ctrl+Click to open file</div>`.trim();
    }
    return `
      ${indicatorStrip(indicatorType, lesson, extra)}
      <div class="tt-header">⚙ <b>${iname}</b></div>
      ${ownerName?`<div class="tt-owner">↳ in <b>${ownerName}</b></div>`:""}
      ${node.lineStart?`<div class="tt-line">L${node.lineStart}–${node.lineEnd||node.lineStart}</div>`:""}
      ${lesson ? `<div class="tt-body">${lesson.analogy}</div>` : ""}
      <div class="tt-hint">Click for full lesson · Ctrl+Click to open file</div>`.trim();
  }

  const concepts = detectOOPConcepts(node, ownerName);
  const badges = concepts.slice(0,3).map(d=>`<span class="oop-badge" style="background:${d.color}22;color:${d.color};border-color:${d.color}44">${d.icon} ${d.label}</span>`).join("");
  const params = (node.parameters||[]).length ? `<div class="tt-params">📥 (${node.parameters.join(", ")||"void"})</div>` : "";
  const cxVal = node.complexity||1;
  const cxLabel = cxVal>10?"very high — many nested branches, hard to test":cxVal>5?"high — consider splitting this method":cxVal>2?"moderate — some branching":"low — simple, linear code";
  const cx = cxVal>1 ? `<div class="tt-cx">Complexity <b style="color:${cxVal>5?"#ef4444":"#f59e0b"}">${cxVal}</b> — ${cxLabel}</div>` : "";
  const lines = node.lineStart ? `<div class="tt-line">L${node.lineStart}–${node.lineEnd||node.lineStart}</div>` : "";
  const owner = ownerName ? `<div class="tt-owner">↳ in <b>${ownerName}</b></div>` : "";
  const inh   = (node.inherits||[]).length ? `<div class="tt-inh">extends <b>${node.inherits.join(", ")}</b></div>` : "";
  const mcount = (node.children||[]).filter(d=>d.type==="method"||d.type==="function").length;
  const methods = mcount>0 ? `<div class="tt-methods">⚙ ${mcount} method${mcount!==1?"s":""}</div>` : "";
  const lesson = getLesson(node, null);
  const snippet = lesson ? `<div class="tt-body tt-story">${lesson.analogy.split(/(?<=\.) /)[0]}</div>` : "";
  return `
    ${typeStrip(node)}
    <div class="tt-header"><b>${node.name||"?"}</b></div>
    ${owner}${lines}${inh}${params}${methods}${cx}
    ${snippet}
    ${badges ? `<div class="tt-concepts">${badges}</div>` : ""}
    <div class="tt-hint">Click for full lesson · Ctrl+Click to open file</div>
  `.trim();
}

// ─── OOP Concept Detection ────────────────────────────────────────────────────
function detectOOPConcepts(node) {
  const c = [], t = node.type;
  if ((node.inherits||[]).length>0) c.push({icon:"🔗",label:"Inheritance",color:"#a78bfa",desc:`Extends ${node.inherits.join(", ")}`});
  if ((node.implements||[]).length>0) c.push({icon:"📋",label:"Interface",color:"#22d3ee",desc:`Implements ${node.implements.join(", ")}`});
  if (t==="abstractClass"||node.isAbstract) c.push({icon:"🔷",label:"Abstract",color:"#818cf8",desc:"Cannot be instantiated directly"});
  if (t==="interface") c.push({icon:"📋",label:"Interface",color:"#22d3ee",desc:"Defines a contract"});
  if (node.overrides) c.push({icon:"🔀",label:"Polymorphism",color:"#34d399",desc:`Overrides ${node.overrides} from parent`});
  if (node.isVirtual||(node.modifiers||[]).includes("virtual")) c.push({icon:"◈",label:"Virtual",color:"#f59e0b",desc:"Can be overridden by subclasses"});
  if (node.isConstructor||t==="constructor") c.push({icon:"🔧",label:"Constructor",color:"#fb923c",desc:"Initialises the object"});
  if (node.access==="private"||(node.modifiers||[]).includes("private")) c.push({icon:"🔒",label:"Encapsulated",color:"#f87171",desc:"Private"});
  else if (node.access==="protected"||(node.modifiers||[]).includes("protected")) c.push({icon:"🛡",label:"Protected",color:"#fb923c",desc:"Subclasses only"});
  if ((node.modifiers||[]).includes("static")) c.push({icon:"⊞",label:"Static",color:"#94a3b8",desc:"Belongs to class, not instances"});
  if ((node.compositions||[]).length>0) c.push({icon:"◆",label:"Composition",color:"#f472b6",desc:`Uses ${node.compositions.map(x=>x.target).join(", ")}`});
  if ((node.complexity||0)>5) c.push({icon:"🔥",label:"High Complexity",color:"#ef4444",desc:`Complexity ${node.complexity}`});
  return c;
}

// ─── Built-in Educational Engine (no API needed) ─────────────────────────────
// One story for every concept — "Code City: a city of companies" (see Story.js).
//   what    = the plain OOP meaning
//   city    = where to look in the 3D city (must match what CodeCityVisualizer draws)
//   analogy = that concept's part of the company story
const EDU = {
  class:{role:"Company · class",icon:"🏛",color:"#3b82f6",
    what:"A CLASS is a blueprint for creating objects. It defines what properties (data) and methods (behaviours) objects of this type will have.",
    city:"The whole BUILDING (blue base). Each floor is one method; the small cubes around the base are its properties. Taller = more methods, wider = more properties.",
    analogy:"Every building is a COMPANY. Its floors are its departments, each doing one job, and the cubes around the base are its equipment and records."},
  abstractClass:{role:"Franchise template · abstract class",icon:"🔷",color:"#8b5cf6",
    what:"An ABSTRACT CLASS cannot be used directly — it must be extended by a subclass. It defines some behaviour and leaves the rest for subclasses to implement.",
    city:"A building with a PURPLE base standing in yellow SCAFFOLDING — it's never finished, never opens. Its see-through floors are the departments each branch must build.",
    analogy:"A FRANCHISE TEMPLATE. Head office writes the rulebook but never opens its own doors — only its branches (subclasses) open for business. That's why you can't create one directly."},
  interface:{role:"Licence · interface",icon:"📋",color:"#06b6d4",
    what:"An INTERFACE defines a contract. Any class that implements it MUST provide all the listed methods — but decides how to implement them.",
    city:"A LICENCE PLAQUE on a stone pedestal (not a building — nobody works there), listing the methods every holder must have. Each class that implements it wears the same plaque by its front door.",
    analogy:"A LICENCE. It lists the departments a company must have to hold it — but says nothing about how each company runs them."},
  method:{role:"Department · method",icon:"⚙",color:"#10b981",
    what:"A METHOD is a behaviour of a class — a named block of code that objects of this class can execute.",
    city:"One FLOOR of the building. Its windows show who may come in: big clear windows = public, frosted glass = protected, no windows = private. Taller floor = more complex code.",
    analogy:"A DEPARTMENT of the company. Calling the method is like walking into that department and asking it to do its job."},
  constructor:{role:"Setup crew · constructor",icon:"🔧",color:"#fb923c",
    what:"A CONSTRUCTOR is a special method that runs automatically when an object is created. It sets up the object's initial state.",
    city:"The floor with the MAGENTA CUBE.",
    analogy:"The OPENING-DAY SETUP CREW. Every time a new object is created, this crew runs first and sets the starting values — then the company opens for business."},
  override:{role:"Renovated department · override",icon:"🔀",color:"#00e5c8",
    what:"OVERRIDING happens when a child class replaces a method inherited from its parent with its own version. This is POLYMORPHISM — same method name, different behaviour.",
    city:"A floor with a bright TEAL FRAME — freshly rebuilt.",
    analogy:"A RENOVATED DEPARTMENT. The branch inherited this department from head office, then rebuilt the inside to work its own way — same name on the door, different work inside."},
  inherited:{role:"From head office · inherited",icon:"⬇",color:"#00aaff",
    what:"An INHERITED method is one this class gets from its parent class without writing it again.",
    city:"A SEE-THROUGH GHOST FLOOR in the family colour, at the bottom of the branch (labelled \"from …\").",
    analogy:"A department that came FREE FROM HEAD OFFICE. The branch didn't build it — it's a see-through copy of head office's department, ready to use because the branch is part of the family business."},
  virtual:{role:"May be renovated · virtual",icon:"◈",color:"#f59e0b",
    what:"A VIRTUAL method has a default implementation in the parent class but explicitly allows subclasses to replace it.",
    city:"The ORANGE DIAMOND on a floor.",
    analogy:"A department with a sign saying \"BRANCHES MAY RENOVATE\". Head office provides a working default, but any branch is allowed to rebuild it."},
  abstract_method:{role:"Scaffolding · abstract method",icon:"◇",color:"#818cf8",
    what:"An ABSTRACT METHOD has no body at all — just a declaration. Any concrete subclass MUST implement it.",
    city:"An EMPTY, SEE-THROUGH floor outlined in yellow — nothing has been built inside yet.",
    analogy:"An EMPTY DEPARTMENT WITH SCAFFOLDING. Head office reserved the space and put the name on the door, but every branch must build the real thing."},
  encapsulation_public:{role:"Open to the public · public",icon:"🌐",color:"#10b981",
    what:"PUBLIC means any code anywhere can call this method. It is part of the class public interface.",
    city:"BIG CLEAR WINDOWS on every side of the floor.",
    analogy:"OPEN TO THE PUBLIC — any visitor (any code) can walk in and use this department."},
  encapsulation_private:{role:"Staff only · private",icon:"🔒",color:"#f87171",
    what:"PRIVATE means only code inside the same class can use this method. It is completely hidden from outside — this is ENCAPSULATION.",
    city:"NO WINDOWS — a closed, solid floor.",
    analogy:"STAFF ONLY — the back office. Only people who work in this company (code inside this class) can go in, so it can be rearranged without upsetting any customer."},
  encapsulation_protected:{role:"Family only · protected",icon:"🛡",color:"#fb923c",
    what:"PROTECTED means the method is hidden from outsiders, but accessible to subclasses. It shares internals with children while hiding them from unrelated code.",
    city:"FROSTED GLASS windows — light gets through, but you can't see in.",
    analogy:"FAMILY BUSINESS ONLY — this company and its branches (subclasses) may go in; outsiders may not."},
  composition:{role:"Owned unit · composition",icon:"◆",color:"#38bdf8",
    what:"COMPOSITION means this class CONTAINS objects of another class as properties. It models a HAS-A relationship.",
    city:"A smaller ANNEX building joined to the main building by a WALKWAY, with a blue diamond on top.",
    analogy:"The company OWNS A UNIT of another kind and keeps it as part of itself — like a car company owning an engine workshop. It's not a branch of that unit; it simply has one."},
  static:{role:"Noticeboard · static",icon:"⊞",color:"#94a3b8",
    what:"A STATIC member belongs to the CLASS itself, not to individual objects. All instances share the same static member.",
    city:"A PURPLE CUBE around the building's base.",
    analogy:"The COMPANY NOTICEBOARD — it belongs to the company itself, not to any one object, so everyone reads the same board."},
};

function getLesson(node, indicatorType) {
  const t=node?.type;
  let key=null;
  if(indicatorType){
    const m={constructor:"constructor",override:"override",virtual:"virtual",abstract:"abstract_method",
      "access-public":"encapsulation_public","access-private":"encapsulation_private","access-protected":"encapsulation_protected",
      "polymorphism-override":"override","polymorphism-virtual":"virtual","polymorphism-abstract":"abstract_method",
      "composition-module":"composition",inherited:"inherited"};
    key = m[indicatorType] || (indicatorType==="encapsulation"?"encapsulation_"+(node?.access||"public"):null);
  } else if(t==="class") key="class";
  else if(t==="abstractClass") key="abstractClass";
  else if(t==="interface") key="interface";
  else if(t==="method"||t==="function"){
    if(node.isConstructor) key="constructor";
    else if(node.overrides) key="override";
    else if(node.isVirtual) key="virtual";
    else if(node.isAbstract) key="abstract_method";
    else key="method";
  }
  return key?EDU[key]:null;
}

// The class whose own code defines this method (used to name the head office of a ghost floor)
function classOwningMethod(method) {
  for (const m of clickMeshes) {
    const n = m.userData?.node;
    if (n && (n.type==="class"||n.type==="abstractClass") && (n.children||[]).includes(method)) return n.name;
  }
  return null;
}

function findClassNode(name) {
  for (const m of clickMeshes) {
    const n = m.userData?.node;
    if (n && (n.type==="class"||n.type==="abstractClass"||n.type==="interface") && n.name===name) return n;
  }
  return null;
}

function buildInheritedMethodsHTML(parentNode, childNode) {
  if (!parentNode) return "";
  // Constructors and private methods are not passed down to subclasses
  const parentMethods = (parentNode.children||[]).filter(c=>(c.type==="method"||c.type==="function") && !c.isConstructor && c.access!=="private");
  if (!parentMethods.length) return "";
  const childOverrides = new Set((childNode?.children||[]).filter(c=>c.overrides||(c.modifiers||[]).includes("override")).map(c=>c.name));
  const rows = parentMethods.map(m=>{
    const isOverridden = childOverrides.has(m.name);
    const icon = methodIcon(m);
    const accessIcon = m.access==="private"?"🔒":m.access==="protected"?"🛡":"🌐";
    const status = isOverridden
      ? `<span style="color:#00e5c8;font-size:11px">↑ overridden by ${childNode?.name||"child"}</span>`
      : `<span style="color:#6b7280;font-size:11px">✓ inherited</span>`;
    return `<div style="display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid #1e293b">
      <span style="font-size:13px">${icon}</span>
      <span style="flex:1;color:#e2e8f0;font-size:13px">${m.name}</span>
      <span style="font-size:11px">${accessIcon}</span>
      ${status}
    </div>`;
  }).join("");
  const label = childNode
    ? `What <b>${childNode.name}</b> gets from <b>${parentNode.name}</b>`
    : `Methods from <b>${parentNode.name}</b>`;
  return `<div class="edu-section"><div class="edu-label">📋 Inherited methods — ${label}</div><div class="edu-body" style="padding:0">${rows}</div></div>`;
}

function getLineLessonHTML(lineType, source, target) {
  const L={
    inheritance:{icon:"🔗",color:"#a78bfa",label:"Family business · inheritance",
      what:`<b>${source}</b> inherits from <b>${target}</b>. The child class (${source}) automatically gets all properties and methods of the parent (${target}), and can add or change its own.`,
      city:`<b>${source}</b> and <b>${target}</b> stand on the SAME PLATFORM and share the same ROOF STYLE, and the child stands on see-through ghost copies of the parent's floors. The coloured RIDGE PATH on the platform runs from parent to child.`,
      analogy:`<b>${target}</b> is the HEAD OFFICE and <b>${source}</b> is one of its BRANCHES. A branch gets head office's departments for free — that's why ${source} <i>is a</i> ${target}.`},
    composition:{icon:"◆",color:"#38bdf8",label:"Owned unit · composition",
      what:`<b>${source}</b> contains an object of type <b>${target}</b> as one of its properties. This is a HAS-A relationship — not IS-A.`,
      city:`The smaller ANNEX joined to <b>${source}</b> by a WALKWAY (blue diamond on top, labelled ${target}).`,
      analogy:`<b>${source}</b> OWNS A <b>${target}</b> UNIT and keeps it as part of itself — like a car company owning an engine workshop. ${source} is not a branch of ${target}; it simply has one.`},
    instantiation:{icon:"✦",color:"#ff6a00",label:"Factory · instantiation",
      what:`A method in <b>${source}</b> creates a new object of type <b>${target}</b> (<code>new ${target}()</code>). This is called instantiation.`,
      city:`The orange CHIMNEY on <b>${source}</b>'s roof, labelled <code>new ${target}()</code>. The rising smoke = new objects being made.`,
      analogy:`<b>${source}</b> is also a FACTORY: it produces brand-new <b>${target}</b> objects and sends them out into the program. One chimney per kind of object it makes.`},
    polymorphism:{icon:"🔀",color:"#00e5c8",label:"Renovated department · polymorphism",
      what:`<b>POLYMORPHISM</b> means "many forms." The method <b>${source?.split(".")[1]||source}</b> exists in BOTH the parent and child class — but each has different code inside. When you call it on any object in this family, the right version runs automatically.`,
      city:`Both buildings have a floor with the same name. The child's floor has the TEAL FRAME — the renovated version. The parent's floor is the original.`,
      analogy:`Ask ANY branch of the family business to do this job: each branch answers in its own way, and the caller never needs to know which branch it's talking to. One name on the door, different work inside.`},
  };
  const l=L[lineType]; if(!l) return null;
  const inheritedSection = lineType==="inheritance"
    ? buildInheritedMethodsHTML(findClassNode(target), findClassNode(source))
    : "";
  return panelShell({
    accent: l.color, role: l.label, title: `${source} → ${target}`,
    story: l.analogy, code: l.what,
    folds: fold("Where to look in the city", l.city) + sectionsToFolds(inheritedSection),
  });
}

// ─── Detail panel layout ─────────────────────────────────────────────────────
// Calm, scannable: role line → name → the story → in code → everything else folded away.
const stripLead = (h) => String(h||"").replace(/^\s*[^\p{L}\p{N}<]+\s*/u, "");

// Turn legacy ".edu-section" blocks (label + body) into collapsible rows
function sectionsToFolds(html) {
  if (!html) return "";
  const box = document.createElement("div"); box.innerHTML = html;
  return [...box.querySelectorAll(".edu-section")].map(sec => {
    const label = stripLead(sec.querySelector(".edu-label")?.textContent || "More");
    const body = sec.querySelector(".edu-body")?.innerHTML || "";
    return fold(label, body);
  }).join("");
}
function fold(label, body, open=false) {
  if (!body) return "";
  return `<details class="dp-fold"${open?" open":""}><summary>${label}</summary><div class="dp-fold-body">${body}</div></details>`;
}
function panelShell({ accent="#818cf8", role="", title="", sub="", story="", code="", folds="", footer="" }) {
  return `
    <div class="dp-head" style="--accent:${accent}">
      <div class="dp-head-row"><div class="dp-role">${role}</div><button class="panel-close" title="Close">✕</button></div>
      <div class="dp-title">${title}</div>
      ${sub?`<div class="dp-sub">${sub}</div>`:""}
    </div>
    <div class="dp-content" style="--accent:${accent}">
      ${story?`<p class="dp-story">${stripLead(story)}</p>`:""}
      ${code?`<div class="dp-label">In code</div><p class="dp-text">${code}</p>`:""}
      ${folds?`<div class="dp-folds">${folds}</div>`:""}
      ${footer}
    </div>`;
}

function buildEduHTML(node, ownerName, indicatorType) {
  const lesson = getLesson(node, indicatorType);
  if (!lesson) return { lesson:null };
  const sp = buildSpecificExplanation(node, ownerName, indicatorType, lesson);
  return { lesson, story: sp.cityDesc, code: calmCaps(sp.thisElement), folds: calmCaps(sectionsToFolds(sp.whySection) + fold("Where to look in the city", lesson.city)) };
}
// Lesson text emphasises terms in CAPITALS; in the panel that reads as shouting
const CAPS_TERMS = /\b(OVERRIDES|OVERRIDING|POLYMORPHISM|PUBLIC|PRIVATE|PROTECTED|VIRTUAL|ABSTRACT METHOD|ABSTRACT|ENCAPSULATION|CONSTRUCTOR|METHOD|CLASS|INTERFACE|COMPOSITION|STATIC|TEAL ARROW POLE|ORANGE DIAMOND|YELLOW SCAFFOLDING FRAME|MAGENTA CUBE|GREEN SPHERE|RED DIAMOND|YELLOW PYRAMID|BLUE STRIP|PURPLE CUBE|PURPLE|CYAN|FLOOR|BUILDING|ANNEX|WALKWAY)\b/g;
const calmCaps = (h) => String(h||"").replace(CAPS_TERMS, m => m.toLowerCase());

function buildSpecificExplanation(node, ownerName, indicatorType, lesson) {
  if (!node) return { thisElement:"Unknown element.", whySection:"", cityDesc:lesson.city, codeDetails:"" };

  const name      = node.name || "?";
  const t         = node.type;
  const mc        = (node.children||[]).filter(c=>c.type==="method"||c.type==="function").length;
  const pc        = (node.members||[]).length;
  const cx        = node.complexity || 1;
  const params    = (node.parameters||[]);
  const inherits  = (node.inherits||[]);
  const impls     = (node.implements||[]);
  const overrides = node.overrides;
  const access    = node.access || "public";
  const lines     = node.lineStart ? `lines ${node.lineStart}–${node.lineEnd||node.lineStart}` : "";
  const inClass   = ownerName ? ` in <b>${ownerName}</b>` : "";
  const inFile    = node.fileName ? ` (${node.fileName})` : "";

  let thisElement = "", whySection = "", cityDesc = "", codeDetails = "";

  // ── CLASS ──────────────────────────────────────────────────────────────────
  if (t === "class") {
    thisElement = `<b>${name}</b> is a class${inClass} that defines a reusable blueprint. It has <b>${mc} method${mc!==1?"s":""}</b> (what it can do) and <b>${pc} propert${pc!==1?"ies":"y"}</b> (what it stores).`;
    if (inherits.length) {
      thisElement += ` It extends <b>${inherits.join(", ")}</b>, which means it inherits all of that class's behaviour and can add its own.`;
      const parentNode = findClassNode(inherits[0]);
      const inheritedHTML = buildInheritedMethodsHTML(parentNode, node);
      whySection = `<div class="edu-section"><div class="edu-label">🔗 Why it inherits</div><div class="edu-body"><b>${name}</b> is a more specialised version of <b>${inherits[0]}</b>. Any code that can use a <b>${inherits[0]}</b> can also use a <b>${name}</b> — this is the Liskov Substitution Principle in action.</div></div>${inheritedHTML}`;
    }
    if (impls.length) {
      thisElement += ` It implements <b>${impls.join(", ")}</b>, committing to provide all the methods those interfaces require.`;
    }
    if (cx > 5) {
      thisElement += ` Its high combined complexity (${cx}) makes it a large, wide building in the city — a refactoring candidate.`;
    }
    cityDesc = `🏢 <b>${name}</b> is a company with <b>${mc} department${mc!==1?"s":""}</b> — one per floor${pc?`, and ${pc} piece${pc!==1?"s":""} of equipment (the cubes around its base)`:""}. ${inherits.length ? `It's a <b>branch</b> of head office <b>${inherits[0]}</b>: it stands on the same family platform and wears the same roof style, and it got head office's departments for free.` : "It's an independent company — no head office above it."}${impls.length?` It holds the <b>${impls.join(", ")}</b> licence${impls.length!==1?"s":""} (the plaque${impls.length!==1?"s":""} by its front door), so it promises to run the departments ${impls.length!==1?"they require":"it requires"}.`:""} ${cx>5?"It's a big, busy company — lots going on inside (high complexity).":""}`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inFile}.</div></div>` : "";
  }

  // ── ABSTRACT CLASS ─────────────────────────────────────────────────────────
  else if (t === "abstractClass") {
    const abstractMethods = (node.children||[]).filter(c=>c.isAbstract||c.type==="abstractMethod");
    thisElement = `<b>${name}</b> is an abstract class${inClass}. It cannot be instantiated directly — you cannot write <code>new ${name}()</code>. It has <b>${mc} method${mc!==1?"s":""}</b> total, of which <b>${abstractMethods.length}</b> are abstract (must be implemented by subclasses).`;
    if (inherits.length) thisElement += ` It extends <b>${inherits[0]}</b>.`;
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why make it abstract?</div><div class="edu-body"><b>${name}</b> defines the shared structure for a group of related classes, but some behaviour is intentionally left incomplete. Subclasses are forced to provide those missing implementations — ensuring every subclass is a complete, working version.</div></div>`;
    cityDesc = `🏗 <b>${name}</b> is a <b>franchise template</b> — that's why it stands in scaffolding: it's never finished and never opens its own doors. You can't create a ${name} directly, only one of its branches.${abstractMethods.length?` ${abstractMethods.length} of its floors ${abstractMethods.length!==1?"are":"is"} still empty and see-through: every branch must build ${abstractMethods.length!==1?"them":"it"} for real.`:""}${mc>abstractMethods.length?` The solid floors are finished departments, ready for branches to inherit.`:""}`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inFile}.</div></div>` : "";
  }

  // ── INTERFACE ──────────────────────────────────────────────────────────────
  else if (t === "interface") {
    thisElement = `<b>${name}</b> is an interface${inClass} — a pure contract with <b>${mc} method signature${mc!==1?"s":""}</b>. Every class that implements <b>${name}</b> is legally required to provide all ${mc} of these methods, but each class can implement them differently.`;
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why use an interface?</div><div class="edu-body">By programming to the <b>${name}</b> interface rather than a specific class, code becomes flexible — you can swap out any implementing class without changing the calling code. This is called "coding to an abstraction".</div></div>`;
    const holders = [];
    clickMeshes.forEach(m => { const h = m.userData?.licencePlate && m.userData.licence === name ? m.userData.holder : null; if (h && !holders.includes(h)) holders.push(h); });
    cityDesc = `🪪 <b>${name}</b> is a <b>licence</b> — that's why it's a plaque, not a building: nobody works here. It lists <b>${mc} department${mc!==1?"s":""}</b> that any company holding it must run, each in its own way.${holders.length?` ${holders.map(h=>`<b>${h}</b>`).join(", ")} ${holders.length===1?"holds":"hold"} it — look for the matching plaque by ${holders.length===1?"its":"their"} front door.`:""}`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inFile}.</div></div>` : "";
  }

  // ── CONSTRUCTOR ────────────────────────────────────────────────────────────
  else if (node.isConstructor || indicatorType === "constructor") {
    const paramStr = params.length ? params.join(", ") : "no parameters";
    thisElement = `<b>${name}</b> is the constructor of <b>${ownerName||"this class"}</b>. It runs automatically when someone writes <code>new ${ownerName||name}(${paramStr})</code> and sets up the initial state of the new object.`;
    if (params.length) {
      thisElement += ` It takes <b>${params.length} parameter${params.length!==1?"s":""}</b>: <i>${params.join(", ")}</i> — these become the object's starting values.`;
    } else {
      thisElement += ` It takes no parameters, so every new ${ownerName||name} object starts with the same default state.`;
    }
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why it exists</div><div class="edu-body">Without a constructor, objects of <b>${ownerName||name}</b> would have undefined or null fields. The constructor guarantees every new object is in a valid, ready-to-use state the moment it is created.</div></div>`;
    cityDesc = `🎀 This is the <b>opening-day setup crew</b> of <b>${ownerName||name}</b>. Every time a new ${ownerName||name} is created, this crew works first — ${params.length?`using what it's handed (${params.join(", ")}) to set the starting values`:"setting the starting values"} — and only then does the company open for business.`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inClass}${inFile}.</div></div>` : "";
  }

  // ── OVERRIDE (POLYMORPHISM) ────────────────────────────────────────────────
  else if (overrides || indicatorType === "override" || indicatorType === "polymorphism-override") {
    const parentMethod = overrides || "the parent method";
    thisElement = `<b>${name}</b> is a method in <b>${ownerName||"this class"}</b> that OVERRIDES <b>${parentMethod}</b> from its parent class. This is POLYMORPHISM — the method name is the same, but the behaviour in <b>${ownerName||"this class"}</b> is different from the parent's version.`;
    if (params.length) thisElement += ` Signature: <code>${name}(${params.join(", ")})</code>.`;
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why override <b>${parentMethod}</b>?</div><div class="edu-body">The parent's version of <b>${parentMethod}</b> is too generic for what <b>${ownerName}</b> needs. By overriding it, <b>${ownerName}</b> provides its own specialised version. When code calls <code>${parentMethod}()</code> on ANY object in this family — parent or child — the right version runs automatically. That is POLYMORPHISM: same method name, different behaviour per class.</div></div>`;
    cityDesc = `🔨 A <b>renovated department</b>. <b>${ownerName||"This branch"}</b> inherited <b>${parentMethod}</b> from head office, then rebuilt the inside to work its own way. Same name on the door, different work inside — so when anyone asks a member of this family to <b>${parentMethod}</b>, each branch answers in its own way. That's polymorphism. Look for the fresh <b>teal frame</b> around this floor.`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Overrides <b>${parentMethod}</b> · Defined at ${lines}${inClass}${inFile}.</div></div>` : "";
  }

  // ── VIRTUAL ────────────────────────────────────────────────────────────────
  else if (node.isVirtual || indicatorType === "virtual" || indicatorType === "polymorphism-virtual") {
    thisElement = `<b>${name}</b> is a VIRTUAL method in <b>${ownerName||"this class"}</b>. It provides a default implementation that subclasses are allowed (but not required) to replace with their own version.`;
    if (params.length) thisElement += ` It takes: <i>${params.join(", ")}</i>.`;
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why mark it virtual?</div><div class="edu-body">Making <b>${name}</b> virtual signals to subclasses: "this behaviour is intentionally overridable". It is the parent's way of designing for extension — offering a sensible default while leaving the door open for specialisation.</div></div>`;
    cityDesc = `🪧 This department has a sign saying <b>"branches may renovate"</b>. <b>${ownerName||"Head office"}</b> provides a working version, but any branch is allowed to rebuild it its own way.`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inClass}${inFile}.</div></div>` : "";
  }

  // ── ABSTRACT METHOD ────────────────────────────────────────────────────────
  else if (node.isAbstract || indicatorType === "abstract" || indicatorType === "polymorphism-abstract") {
    thisElement = `<b>${name}</b> is an ABSTRACT METHOD in <b>${ownerName||"this class"}</b>. It has no body — no code inside. Every non-abstract subclass of <b>${ownerName||"this class"}</b> is forced to provide its own implementation.`;
    if (params.length) thisElement += ` Signature: <code>${name}(${params.join(", ")})</code>.`;
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why leave it empty?</div><div class="edu-body"><b>${ownerName}</b> knows that every subclass MUST have a <b>${name}</b> method, but it cannot predict what each subclass should do. Making it abstract enforces the contract without dictating the implementation.</div></div>`;
    cityDesc = `🏗 An <b>empty floor</b> — see-through, just a yellow outline. <b>${ownerName||"Head office"}</b> reserved the space and put <b>${name}</b> on the door, but nothing is built inside: every branch must build the real department.`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inClass}${inFile}. No body — subclasses must implement.</div></div>` : "";
  }

  // ── ACCESS INDICATORS ──────────────────────────────────────────────────────
  else if (indicatorType && indicatorType.startsWith("access-")) {
    const lvl = indicatorType.replace("access-","");
    const doors = {
      public:`🪟 The <b>${name}</b> department is <b>open to the public</b> — big clear windows, so anyone can see in, and any code can walk in and use it.`,
      private:`🧱 The <b>${name}</b> department is <b>staff only</b> — it has no windows at all. Nobody outside <b>${ownerName||"this company"}</b> can see in or go in. It's the back office.`,
      protected:`🌫 The <b>${name}</b> department is <b>family business only</b> — frosted glass: outsiders can't see in, but <b>${ownerName||"this company"}</b> and its branches may go in.`
    };
    const meanings = {
      public:`<b>${name}</b> is PUBLIC${inClass}. Any code anywhere can call it. It is part of the visible interface of <b>${ownerName||"this class"}</b>.`,
      private:`<b>${name}</b> is PRIVATE${inClass}. Only code inside <b>${ownerName||"this class"}</b> itself can call it. It is a hidden internal detail — this is ENCAPSULATION.`,
      protected:`<b>${name}</b> is PROTECTED${inClass}. Only code inside <b>${ownerName||"this class"}</b> and its subclasses can call it. Hidden from unrelated code.`
    };
    const whys = {
      public:`Making <b>${name}</b> public means it is intentionally part of the class's contract with the outside world.`,
      private:`Hiding <b>${name}</b> as private protects its implementation — callers cannot depend on it, so it can be freely changed or refactored without breaking anything outside the class.`,
      protected:`Marking <b>${name}</b> as protected shares an implementation detail with subclasses that may need it, while still hiding it from unrelated code.`
    };
    thisElement = meanings[lvl] || meanings.public;
    whySection = `<div class="edu-section"><div class="edu-label">🤔 Why this access level?</div><div class="edu-body">${whys[lvl]||whys.public}</div></div>`;
    cityDesc = doors[lvl] || doors.public;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Method <b>${name}</b> at ${lines}${inClass}${inFile}.</div></div>` : "";
  }

  // ── INHERITED (blue edge strip) ───────────────────────────────────────────
  else if (indicatorType === "inherited") {
    const from = classOwningMethod(node);
    thisElement = `<b>${name}</b> is a method that <b>${ownerName||"this class"}</b> inherits from ${from?`<b>${from}</b>`:"its parent class"} — it didn't write it, it gets it automatically.`;
    cityDesc = `👻 A <b>ghost floor</b>: this department came <b>free from head office</b>${from?` (<b>${from}</b>)`:""}. <b>${ownerName||"This branch"}</b> didn't build <b>${name}</b> — it's a see-through copy of head office's department, ready to use because ${ownerName||"it"} is part of the family business.`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inFile}.</div></div>` : "";
  }

  // ── REGULAR METHOD ─────────────────────────────────────────────────────────
  else if (t === "method" || t === "function") {
    const paramStr = params.length ? `(<i>${params.join(", ")}</i>)` : "()";
    const cxNote = cx > 5 ? ` It has a high cyclomatic complexity of <b>${cx}</b> — many conditional branches, a refactoring candidate.`
                 : cx > 2 ? ` It has moderate complexity (${cx}) — some branching logic inside.`
                 : " It is straightforward with low complexity.";
    const accessIcon2 = access==="private"?"🔒 private":access==="protected"?"🛡 protected":"🌐 public";
    const accessNote = ` Access level: <b>${accessIcon2}</b> — ${access==="private"?"only <b>"+ownerName+"</b> can call it":access==="protected"?"<b>"+ownerName+"</b> and its subclasses can call it":"any code anywhere can call it"}.`;
    thisElement = `<b>${name}${paramStr}</b> is a method${inClass}.${cxNote}${accessNote}`;
    const mods = (node.modifiers||[]).filter(m=>m!==access);
    if (mods.length) thisElement += ` Modifiers: <i>${mods.join(", ")}</i>.`;
    whySection = params.length ? `<div class="edu-section"><div class="edu-label">📥 Parameters</div><div class="edu-body">${name} receives: <b>${params.join(", ")}</b>. These are the inputs it needs to do its work.</div></div>` : "";
    const door = access==="private"?"No windows: it's <b>staff only</b>.":access==="protected"?"Frosted glass: it's <b>family business only</b> — this company and its branches.":"Big clear windows: it's <b>open to the public</b>.";
    cityDesc = `🚪 The <b>${name}</b> department of <b>${ownerName||"this company"}</b> — one floor of the building. ${door} ${cx>5?"It's a tall floor: lots of different paths through this department (high complexity).":cx>2?"There's some decision-making inside.":"Its work is simple and focused."}`;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 In your code</div><div class="edu-body">Defined at ${lines}${inClass}${inFile}.</div></div>` : "";
  }

  // ── FALLBACK ───────────────────────────────────────────────────────────────
  else {
    thisElement = `<b>${name}</b> — ${lesson.what}`;
    cityDesc = lesson.analogy;
    codeDetails = lines ? `<div class="edu-section"><div class="edu-label">📄 Location</div><div class="edu-body">${lines}${inClass}${inFile}</div></div>` : "";
  }

  return { thisElement, whySection, cityDesc, codeDetails };
}


// ─── Detail Panel ─────────────────────────────────────────────────────────────
function openDetailPanel(nodeOrLine, ownerName, lineInfo, ninfo) {
  hideTooltip();
  // Relationship panels: inheritance link / owned annex / factory chimney / family platform
  let rel = null;
  if (lineInfo) rel = [lineInfo.lineType, lineInfo.source, lineInfo.target];
  else if (ninfo?.isCompositionModule) rel = ["composition", ninfo.ownerName || "this class", ninfo.compositionTarget || "another class"];
  else if (ninfo?.isInstantiationChimney) rel = ["instantiation", ninfo.sourceClass || "this class", ninfo.targetClass || "another class"];
  else if (ninfo?.isInheritancePlinth) {
    const root = ninfo.familyRoot || "a base class";
    rel = ["inheritance", ninfo.childClass || root, ninfo.parentClass || root];
  }
  if (rel) {
    detailPanel.innerHTML = getLineLessonHTML(...rel) || panelShell({ title: `${rel[1]} → ${rel[2]}`, story: "No lesson available." });
    detailPanel.classList.remove("hidden");
    detailPanel.scrollTop = 0;
    detailPanel.querySelector(".panel-close").addEventListener("click", ()=>{ closeDetailPanel(); clearSelection(); });
    return;
  }

  const node = nodeOrLine;
  if (!node) { closeDetailPanel(); return; }

  // Resolve indicatorType from ninfo if available
  const indicatorType = ninfo?.indicatorType || null;
  detailPanel.innerHTML = buildDetailHTML(node, ownerName, indicatorType);
  detailPanel.classList.remove("hidden");
  detailPanel.scrollTop = 0;

  detailPanel.querySelectorAll(".method-row[data-name]").forEach(row => {
    row.addEventListener("click", () => focusMeshByName(row.dataset.name, node.name));
  });

  detailPanel.querySelector(".btn-open-file")?.addEventListener("click", () => {
    if (node && !node.filePath && ownerName) {
      scene.traverse(obj => {
        if (obj.userData?.isBuilding && obj.userData.node?.name === ownerName) {
          if (obj.userData.node?.filePath) node.filePath = obj.userData.node.filePath;
          if (obj.userData.node?.fileName) node.fileName = obj.userData.node.fileName;
        }
      });
    }
    openInEditor(node);
  });

  detailPanel.querySelector(".panel-close").addEventListener("click", () => { closeDetailPanel(); clearSelection(); });
}
function closeDetailPanel() { detailPanel.classList.add("hidden"); }

function buildDetailHTML(node, ownerName, indicatorType) {
  const edu = buildEduHTML(node, ownerName, indicatorType||null);
  const lesson = edu.lesson;
  const methods = (node.children||[]).filter(c=>c.type==="method"||c.type==="function");
  const props   = (node.members||[]).filter(m=>["property","attribute","field","constant","static"].includes(m.type));
  const isType  = ["class","abstractClass","interface"].includes(node.type);

  const where = [
    ownerName ? `in <b>${ownerName}</b>` : "",
    node.fileName || "",
    node.lineStart ? `line ${node.lineStart}${node.lineEnd && node.lineEnd!==node.lineStart ? `–${node.lineEnd}` : ""}` : "",
  ].filter(Boolean).join(" · ");

  // Lists for companies: departments (fly to floor) and equipment
  let folds = edu.folds || "";
  if (isType && methods.length) {
    folds += fold(`Departments <span class="dp-count">${methods.length}</span>`, `<div class="dp-list">${methods.map(m=>{
      const acc = m.access || "public";
      return `<div class="method-row dp-row" data-name="${m.name}" title="Fly to this floor">
        <span class="dp-dot dp-${acc}"></span><span class="dp-row-name">${m.name}()</span>
        <span class="dp-row-meta">${m.isConstructor?"setup crew":m.overrides?"renovated":m.isAbstract?"scaffolding":acc}</span></div>`;
    }).join("")}</div>`);
  }
  if (isType && props.length) {
    folds += fold(`Equipment <span class="dp-count">${props.length}</span>`, `<div class="dp-list">${props.map(p=>`
      <div class="dp-row"><span class="dp-dot dp-${p.access||"public"}"></span><span class="dp-row-name">${p.name}</span>
      ${p.dataType?`<span class="dp-row-meta">${p.dataType}</span>`:""}</div>`).join("")}</div>`);
  }
  if (isType && (node.implements||[]).length) {
    folds += fold("Licences it holds", node.implements.map(i=>`<b>${i}</b>`).join(", "));
  }
  if (!lesson && !folds) folds = fold("Details", detectOOPConcepts(node).map(c=>c.label).join(" · ") || "—", true);

  const footer = node.fileName ? `<button class="btn-open-file dp-open">Open in editor <span>${node.lineStart?`· line ${node.lineStart}`:""}</span></button>` : "";
  return panelShell({
    accent: lesson?.color || "#818cf8",
    role: lesson?.role || (node.type||"").toUpperCase(),
    title: `${node.name||"?"}${node.type==="method"||node.type==="function"?"()":""}`,
    sub: where, story: edu.story || "", code: edu.code || "", folds, footer,
  });
}


// ─── Filter Panel ─────────────────────────────────────────────────────────────
const FILTERS = {
  classes:{label:"Classes",icon:"🏛",active:true}, abstractClass:{label:"Abstract",icon:"🔷",active:true},
  interfaces:{label:"Interfaces",icon:"📋",active:true}, methods:{label:"Methods",icon:"⚙",active:true},
  inheritance:{label:"Inheritance",icon:"🔗",active:true}, composition:{label:"Composition",icon:"◆",active:true},
  instantiation:{label:"Instantiation",icon:"✦",active:true}, polymorphism:{label:"Polymorphism",icon:"🔀",active:true},
  highComplexity:{label:"High Cx",icon:"🔥",active:false},
};
function buildFilterPanel() {
  filterPanel.innerHTML=`<div class="fp-title">Filter OOP Concepts</div><div class="fp-grid">
    ${Object.entries(FILTERS).map(([k,f])=>`<button class="fp-btn ${f.active?"active":""}" data-filter="${k}">${f.icon} ${f.label}</button>`).join("")}
  </div><div class="fp-actions"><button class="fp-all">All On</button><button class="fp-none">All Off</button></div>`;
  filterPanel.querySelectorAll(".fp-btn").forEach(btn=>{
    btn.addEventListener("click",()=>{const k=btn.dataset.filter;FILTERS[k].active=!FILTERS[k].active;btn.classList.toggle("active",FILTERS[k].active);applyFilters();});
  });
  filterPanel.querySelector(".fp-all").addEventListener("click",()=>{Object.keys(FILTERS).forEach(k=>FILTERS[k].active=true);filterPanel.querySelectorAll(".fp-btn").forEach(b=>b.classList.add("active"));applyFilters();});
  filterPanel.querySelector(".fp-none").addEventListener("click",()=>{Object.keys(FILTERS).forEach(k=>FILTERS[k].active=false);filterPanel.querySelectorAll(".fp-btn").forEach(b=>b.classList.remove("active"));applyFilters();});
}
function applyFilters() {
  scene.traverse(obj=>{
    if (!obj.userData || obj.userData.fx) return;
    const ud=obj.userData; let vis=true;
    if (ud.isBuilding&&ud.node){const t=ud.node.type;if(t==="abstractClass"&&!FILTERS.abstractClass.active)vis=false;else if(t==="interface"&&!FILTERS.interfaces.active)vis=false;else if(t==="class"&&!FILTERS.classes.active)vis=false;}
    if (ud.isFloorGroup&&!FILTERS.methods.active) vis=false;
    if ((ud.compositionModule||ud.compositionAnnex||ud.compositionWalkway)&&!FILTERS.composition.active) vis=false;
    if (ud.licencePlate&&!FILTERS.interfaces.active) vis=false;
    if (ud.inheritedFloorGroup&&(!FILTERS.inheritance.active||!FILTERS.methods.active)) vis=false;
    if ((ud.instantiationChimney||ud.instantiationPuff)&&!FILTERS.instantiation.active) vis=false;
    if ((ud.inheritancePlinth||ud.inheritanceRidge||ud.inheritanceFamilyStripe||ud.inheritanceFamilyRoof)&&!FILTERS.inheritance.active) vis=false;
    if ((ud.inheritanceMethodMarker||ud.renovationTrim||ud.indicatorType==='override'||ud.indicatorType==='polymorphism-virtual'||ud.indicatorType==='polymorphism-abstract')&&!FILTERS.polymorphism.active) vis=false;
    if (obj.visible!==vis) obj.visible=vis;
  });
}

// ─── Legend ───────────────────────────────────────────────────────────────────
function buildLegend() {
  const sw = (bg, extra="") => `<span class="legend-swatch" style="background:${bg};${extra}"></span>`;
  legendEl.innerHTML=`
    <div class="legend-title">🗺 The story <button class="legend-toggle-btn" id="legend-toggle">Hide</button></div>
    <div class="legend-items" id="legend-items">
      <div class="legend-row legend-lead">Code City is a <b>city of companies</b>. Every shape is part of that one story.</div>

      <div class="legend-section">① Companies — your classes</div>
      <div class="legend-row">${sw("#3b82f6")} Blue base = a company <span class="legend-oop">class</span></div>
      <div class="legend-row">${sw("#8b5cf6","outline:2px dashed #facc15;outline-offset:1px")} In scaffolding = franchise template <span class="legend-oop">abstract class</span></div>
      <div class="legend-row">${sw("#0b1220","border:2px solid #cbd5e1")} Plaque on a pedestal = a licence <span class="legend-oop">interface</span></div>
      <div class="legend-row">${sw("#0b1220","border:2px solid #cbd5e1;transform:scale(.7)")} Same plaque by a door = holds it <span class="legend-oop">implements</span></div>
      <div class="legend-row legend-note">Taller = more departments · wider = more equipment</div>

      <div class="legend-section">② Departments — one floor per method</div>
      <div class="legend-row legend-note">The windows show who may come in:</div>
      <div class="legend-row">${sw("#9fd8ff","border:2px solid #2b2f38")} Big clear windows = anyone <span class="legend-oop">public</span></div>
      <div class="legend-row">${sw("#e8eef6","border:2px solid #2b2f38;opacity:.6")} Frosted glass = family only <span class="legend-oop">protected</span></div>
      <div class="legend-row">${sw("#374151","border:1px solid #555")} No windows = staff only <span class="legend-oop">private</span></div>
      <div class="legend-row">${sw("transparent","border:2px solid #facc15")} See-through floor = empty, must be built <span class="legend-oop">abstract</span></div>
      <div class="legend-row">${sw("#ff00ff")} Magenta cube = setup crew <span class="legend-oop">constructor</span></div>

      <div class="legend-section">③ Family business — head office &amp; branches</div>
      <div class="legend-row">${sw("linear-gradient(135deg,#f59e0b,#10b981,#a78bfa)")} Same roof + platform = one family <span class="legend-oop">inheritance</span></div>
      <div class="legend-row">${sw("rgba(96,165,250,.35)","border:1px solid #60a5fa")} Ghost floor at the bottom = free from head office <span class="legend-oop">inherited</span></div>
      <div class="legend-row">${sw("transparent","border:2px solid #00e5c8")} Teal frame = renovated <span class="legend-oop">override</span></div>
      <div class="legend-row">${sw("#ff8800","transform:rotate(45deg) scale(.8)")} Orange diamond = may renovate <span class="legend-oop">virtual</span></div>

      <div class="legend-section">④ Equipment — cubes round the base</div>
      <div class="legend-row">${sw("#00ff88")} Green = equipment / records <span class="legend-oop">property</span></div>
      <div class="legend-row">${sw("#ff6600")} Orange = never changes <span class="legend-oop">constant</span></div>
      <div class="legend-row">${sw("#9932cc")} Purple = company noticeboard <span class="legend-oop">static</span></div>

      <div class="legend-section">⑤ How companies work together</div>
      <div class="legend-row">${sw("#1a6fbf")} Annex + walkway = owns a unit <span class="legend-oop">composition</span></div>
      <div class="legend-row">${sw("#ff4400","border-radius:50%")} Chimney + smoke = factory <span class="legend-oop">new X()</span></div>

      <div class="legend-section">⑥ Explore</div>
      <div class="legend-row">▶ Story tour — a guided walk through your code</div>
      <div class="legend-row">Hover = its part of the story · Click = full lesson</div>
      <div class="legend-row">Double-click = whole company · Ctrl/Cmd+Click = open code</div>
    </div>`;
  document.getElementById("legend-toggle").addEventListener("click",e=>{
    const el=document.getElementById("legend-items");
    el.classList.toggle("hidden");
    e.target.textContent=el.classList.contains("hidden")?"Show":"Hide";
  });
}
// ─── Open in editor ───────────────────────────────────────────────────────────
function openInEditor(node) {
  if (!node) return;
  // Prefer absolute path (filePath) over basename (fileName)
  const file = node.filePath || node.fileName || node.path || null;
  if (!file) {
    console.warn("Code City: no file path on node", node.name, "— cannot open editor");
    return;
  }
  const line = node.lineStart || 1;
  console.log("Code City: opening", file, "line", line);
  try {
    if (_vscodeApi) _vscodeApi.postMessage({ command:"openFile", file, line });
  } catch(e) { console.warn("Code City openFile:", e); }
}

// ─── Focus mesh by name ───────────────────────────────────────────────────────
function focusMeshByName(methodName, className) {
  let target=null;
  scene.traverse(obj=>{
    if(target||!obj.isMesh) return;
    const ud=obj.userData;
    if(ud.node?.name===methodName&&ud.ownerClassName===className) target=obj;
  });
  if (!target) return;
  applySelection(target);
  flyTo(target);
}

// ─── Camera ───────────────────────────────────────────────────────────────────
function flyTo(mesh) {
  const box=new THREE.Box3().setFromObject(mesh);
  const center=box.getCenter(new THREE.Vector3());
  const size=box.getSize(new THREE.Vector3());
  const dist=Math.max(size.length()*3.5,14);
  animateCam(camera.position.clone(),controls.target.clone(),
    new THREE.Vector3(center.x+dist*.55,center.y+dist*.45,center.z+dist*.55),center);
}
function fitCamera(intro) {
  if(!cityInfo) return;
  const {center,radius}=cityInfo;
  const dist=Math.max(radius*1.6,30);
  const end=new THREE.Vector3(center.x+dist*.65,center.y+dist*.55,center.z+dist*.65);
  if(intro){
    // Swoop in from high above, swinging round a quarter turn on the way
    camera.position.set(center.x-dist*1.6,dist*2.4,center.z+dist*1.2);
    controls.target.copy(center);
    animateCam(camera.position.clone(),center.clone(),end,center,2600,true);
  } else {
    animateCam(camera.position.clone(),controls.target.clone(),end,center);
  }
}
let camAnimId=0, camAnimating=false;
function animateCam(sp,st,ep,et,duration=850,arc=false) {
  const id=++camAnimId; const t0=performance.now();
  controls.autoRotate=false; camAnimating=true;
  const pos=new THREE.Vector3();
  const tick=()=>{
    if(id!==camAnimId) return; // superseded by a newer camera move
    const u=Math.min((performance.now()-t0)/duration,1);const k=u<.5?4*u**3:1-(-2*u+2)**3/2;
    controls.target.lerpVectors(st,et,k);
    pos.lerpVectors(sp,ep,k);
    if(arc){ // orbit around the target while descending
      const a=(1-k)*Math.PI*0.5;
      pos.sub(controls.target).applyAxisAngle(new THREE.Vector3(0,1,0),a).add(controls.target);
    }
    camera.position.copy(pos);controls.update();
    if(u<1) requestAnimationFrame(tick); else camAnimating=false;};
  requestAnimationFrame(tick);
}

// ─── Node info from mesh ──────────────────────────────────────────────────────
function getNodeInfo(mesh) {
  const ud = mesh.userData || {};

  // Composition annex / module / badge / walkway
  if (ud.compositionModule || ud.compositionAnnex || ud.compositionBadge || ud.compositionWalkway) {
    return {
      node: ud.node || null,
      ownerName: ud.sourceClass || ud.ownerClassName || null,
      indicatorType: "composition-module",
      compositionTarget: ud.targetClass || null,
      isCompositionModule: true,
    };
  }

  // Instantiation chimney
  if (ud.instantiationChimney) {
    return {
      node: ud.node || null,
      ownerName: ud.sourceClass || ud.ownerClassName || null,
      indicatorType: "instantiation-chimney",
      isInstantiationChimney: true,
      sourceClass: ud.sourceClass || null,
      targetClass: ud.targetClass || null,
    };
  }

  // Inheritance plinth / ridge
  if (ud.inheritancePlinth || ud.inheritanceRidge) {
    return {
      node: null,
      ownerName: null,
      indicatorType: "inheritance-plinth",
      isInheritancePlinth: true,
      familyRoot: ud.familyRoot || null,
      childClass: ud.childClass || null,
      parentClass: ud.parentClass || null,
    };
  }

  // Roof / stripe — show family membership tooltip
  if (ud.inheritanceFamilyRoof || ud.inheritanceFamilyStripe || ud.indicatorType === "inheritance-roof" || ud.indicatorType === "inheritance-stripe") {
    return {
      node: ud.node || null,
      ownerName: null,
      indicatorType: ud.inheritanceFamilyRoof || ud.indicatorType === "inheritance-roof" ? "inheritance-roof" : "inheritance-stripe",
      familyRoot: ud.familyRoot || null,
      roofShape: ud.roofShape || null,
    };
  }

  // A licence plate by a holder's front door → that licence's lesson
  if (ud.licencePlate) {
    return { node: findClassNode(ud.licence) || ud.node || null, ownerName: null };
  }

  // A see-through ghost floor: a department this branch inherited from head office
  if (ud.inheritedFloor) {
    return { node: ud.node, ownerName: ud.ownerClassName || null, indicatorType: "inherited", parentClassName: ud.parentClassName };
  }

  // Blue (inherited) / orange (overridden) strips on a floor's edge
  if (ud.inheritanceMethodMarker && ud.node) {
    return { node: ud.node, ownerName: ud.ownerClassName || null, indicatorType: ud.markerType === "override" ? "override" : "inherited" };
  }

  // Floor indicator meshes (access sphere, override arrow, virtual octahedron, abstract frame, constructor cube)
  if (ud.indicatorType || ud.isConstructorIndicator || ud.oopConcept) {
    return {
      node: ud.node || null,
      ownerName: ud.ownerClassName || null,
      indicatorType: ud.indicatorType || (ud.isConstructorIndicator ? "constructor" : null) || (ud.oopConcept || null),
    };
  }

  // Method floor
  if (ud.node && (ud.node.type === "method" || ud.node.type === "function"))
    return { node: ud.node, ownerName: ud.ownerClassName || null };

  // Property / field / constant / static member cube around the base
  if (ud.node && (ud.node.type === "property" || ud.node.type === "attribute" || ud.node.type === "field" || ud.node.type === "constant" || ud.node.type === "static")) {
    let ownerName = ud.ownerClassName || null;
    if (!ownerName) {
      let cur = mesh.parent;
      while (cur) { if (cur.userData?.isBuilding && cur.userData.node) { ownerName = cur.userData.node.name; break; } cur = cur.parent; }
    }
    return { node: ud.node, ownerName };
  }

  // Walk up to building (base block or unknown mesh)
  let cur = mesh;
  while (cur) {
    if (cur.userData?.isBuilding && cur.userData.node)
      return { node: cur.userData.node, ownerName: null };
    cur = cur.parent;
  }

  if (ud.node) return { node: ud.node, ownerName: ud.ownerClassName || null };
  return { node: null, ownerName: null };
}

// ─── Mouse events ─────────────────────────────────────────────────────────────
renderer.domElement.addEventListener("mousemove",e=>{
  mouseX=e.clientX; mouseY=e.clientY;
  const r=renderer.domElement.getBoundingClientRect();
  mouse.x=((e.clientX-r.left)/r.width)*2-1;
  mouse.y=-((e.clientY-r.top)/r.height)*2+1;
  if(Math.abs(mouseX-mouseDownPos.x)>4||Math.abs(mouseY-mouseDownPos.y)>4) isDragging=true;
});
renderer.domElement.addEventListener("mousedown",e=>{mouseDownPos={x:e.clientX,y:e.clientY};isDragging=false;});

renderer.domElement.addEventListener("click",e=>{
  if(isDragging) return;
  raycaster.setFromCamera(mouse,camera);
  // Check lines first
  if(lineMeshes.length){
    raycaster.params.Line={threshold:1.2};
    const lhits=raycaster.intersectObjects(lineMeshes,false);
    if(lhits.length){
      const ud=lhits[0].object.userData;
      const li=ud.inheritanceLine?{lineType:"inheritance",source:ud.childClass,target:ud.parentClass}
              :ud.compositionLine?{lineType:"composition",source:ud.sourceClass,target:ud.targetClass}
              :ud.instantiationLine?{lineType:"instantiation",source:ud.sourceMethod,target:ud.targetClass}:null;
      if(li){openDetailPanel(null,null,li);return;}
    }
  }
  const hits=raycaster.intersectObjects(clickMeshes,false);
  if(!hits.length){clearSelection();hideTooltip();return;}
  const mesh=hits[0].object;
  const ninfo=getNodeInfo(mesh);
  const {node,ownerName}=ninfo;
  if(e.ctrlKey||e.metaKey){
    if (node && (!node.filePath && !node.fileName)) {
      let cur = mesh;
      while (cur) {
        if (cur.userData?.isBuilding && cur.userData.node?.filePath) {
          node.filePath = cur.userData.node.filePath;
          node.fileName = cur.userData.node.fileName;
          break;
        }
        cur = cur.parent;
      }
    }
    openInEditor(node);
    return;
  }
  applySelection(mesh);
  openDetailPanel(node, ownerName, null, ninfo);
  flyTo(mesh);
});

// Double-click a building → frame the whole building and show the company's panel
renderer.domElement.addEventListener("dblclick", () => {
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(clickMeshes, false);
  if (!hits.length) return;
  let cur = hits[0].object;
  while (cur && !cur.userData?.isBuilding) cur = cur.parent;
  if (!cur?.userData.node) return;
  openDetailPanel(cur.userData.node, null, null, { indicatorType: null });
  flyTo(cur);
});

function doHoverRaycast() {
  if(effects.isRising) return;                    // city still building itself
  if(tour.active) return;                         // the tour owns the spotlight
  if(!clickMeshes.length) return;
  raycaster.setFromCamera(mouse,camera);
  // Check lines
  if(lineMeshes.length){
    raycaster.params.Line={threshold:1.0};
    const lhits=raycaster.intersectObjects(lineMeshes,false);
    if(lhits.length){
      const ud=lhits[0].object.userData;
      const li=ud.inheritanceLine?{lineType:"inheritance",source:ud.childClass,target:ud.parentClass}
              :ud.compositionLine?{lineType:"composition",source:ud.sourceClass,target:ud.targetClass}
              :ud.instantiationLine?{lineType:"instantiation",source:ud.sourceMethod,target:ud.targetClass}:null;
      if(li){
        clearHover();
        const lineIcon=li.lineType==="inheritance"?"🔗":li.lineType==="composition"?"◆":li.lineType==="polymorphism"?"🔀":"✦";
        const lineName=li.lineType==="inheritance"?"Inheritance":li.lineType==="composition"?"Composition (HAS-A)":li.lineType==="polymorphism"?"Polymorphism Override":"Instantiation (new object)";
        tooltipEl.innerHTML=`<div class="tt-header">${lineIcon} <b>${lineName}</b></div><div class="tt-body">${li.source||"?"} ➜ ${li.target||"?"}</div><div class="tt-hint">Click for full explanation</div>`;
        tooltipEl.classList.remove("hidden"); positionTooltip(mouseX,mouseY);
        renderer.domElement.style.cursor="pointer"; return;
      }
    }
  }
  const hits=raycaster.intersectObjects(clickMeshes,false);
  if(hits.length){
    const mesh=hits[0].object;
    if(mesh!==hoveredMesh){
      applyHover(mesh);
      renderer.domElement.style.cursor="pointer";
      // The panel is already explaining the selected piece — don't repeat it in a tooltip
      if(mesh===selectedMesh && !detailPanel.classList.contains("hidden")){ hideTooltip(); return; }
      const ninfo=getNodeInfo(mesh);
      showTooltip(mouseX,mouseY,ninfo.node,ninfo.ownerName,ninfo.indicatorType,ninfo);
    } else if(!tooltipEl.classList.contains("hidden")) { positionTooltip(mouseX,mouseY); }
  } else {
    if(hoveredMesh){clearHover();hideTooltip();renderer.domElement.style.cursor="default";}
    else{tooltipEl.classList.add("hidden");}
  }
}

// ─── Messages ─────────────────────────────────────────────────────────────────

function runViz(files){
  showLoading(`Building city… (${files.length} files)`);
  setTimeout(()=>{
    try{
      if(tour.active) tour.stop();
      visualizer.clear(); clickMeshes=[];
      removeGlowMeshes(hoverGlowMeshes); removeGlowMeshes(selectGlowMeshes);
      hoveredMesh=null; selectedMesh=null;
      const result=visualizer.visualizeFiles(files,{viewMode:"city",layoutMode:"grouped"});
      if(result.success){
        showInfo(`🌆 ${files.length} file${files.length!==1?"s":""} — entire workspace`);
        cityRoot=result.visualization;
        cityInfo=cityRoot?effects.attach(cityRoot,clock.getElapsedTime()):null;
        if(cityInfo) atmosphere.setCityBounds(cityInfo.center,cityInfo.radius);
        effects.setNight(atmosphere.mode==="night");
        updateStats(result.metrics,result.filesProcessed);
        collectClickMeshes(); applyFilters(); fitCamera(firstCity); firstCity=false;
        minimap.fit();
        lastInteraction=clock.getElapsedTime();
        tour.offer();
      } else { showError(result.error||"Visualization failed"); showInfo("No OOP structures found."); }
    } catch(err){ console.error("Code City viz error:",err); showError(err.message); }
    finally{ hideLoading(); }
  },50);
}

// Message handler removed — files now embedded in HTML directly

// ─── Resize ───────────────────────────────────────────────────────────────────
window.addEventListener("resize",()=>{
  camera.aspect=container.clientWidth/container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth,container.clientHeight);
  atmosphere.resize(container.clientWidth,container.clientHeight);
  tour.relayout();
});

// ─── Day / night + auto-orbit controls ───────────────────────────────────────
const clock = new THREE.Clock();
let firstCity = true;
const store = {
  get(k,d){ try{ const v=localStorage.getItem("codecity."+k); return v===null?d:v; }catch(e){ return d; } },
  set(k,v){ try{ localStorage.setItem("codecity."+k,v); }catch(e){} },
};
let autoOrbitEnabled = store.get("autoOrbit","1")==="1";
let lastInteraction = 0;
const IDLE_ORBIT_AFTER = 10; // seconds without input before the camera starts drifting

const sceneControls = document.createElement("div");
sceneControls.id = "scene-controls";
sceneControls.innerHTML = `
  <button id="btn-theme" title="Toggle day / night"></button>
  <button id="btn-orbit" title="Slowly orbit when idle"></button>
  <button id="btn-home" title="Fly back to the whole city">⌂ Overview</button>
  <button id="btn-tour" class="btn-tour" title="A guided walk through your code">▶ Story tour</button>`;
document.getElementById("container").appendChild(sceneControls);
const btnTheme = document.getElementById("btn-theme");
const btnOrbit = document.getElementById("btn-orbit");

function setTheme(mode){
  atmosphere.setTheme(mode);
  effects.setNight(mode==="night");
  document.body.dataset.scene = mode;
  btnTheme.textContent = mode==="night" ? "☀ Day" : "🌙 Night";
  store.set("theme",mode);
}
function setAutoOrbit(on){
  autoOrbitEnabled = on;
  if(!on) controls.autoRotate=false;
  btnOrbit.textContent = on ? "⟳ Orbit: on" : "⟳ Orbit: off";
  btnOrbit.classList.toggle("active",on);
  store.set("autoOrbit",on?"1":"0");
}
btnTheme.addEventListener("click",()=>setTheme(atmosphere.mode==="night"?"day":"night"));
btnOrbit.addEventListener("click",()=>setAutoOrbit(!autoOrbitEnabled));
document.getElementById("btn-home").addEventListener("click",()=>{ clearSelection(); fitCamera(false); });
setTheme(store.get("theme","night"));
setAutoOrbit(autoOrbitEnabled);

const markInteraction=()=>{ lastInteraction=clock.getElapsedTime(); controls.autoRotate=false; };
["pointerdown","wheel","keydown"].forEach(ev=>renderer.domElement.addEventListener(ev,markInteraction,{passive:true}));
window.addEventListener("keydown",markInteraction);

// ─── Minimap (top-down view of the whole city, click to jump) ────────────────
const minimap = (() => {
  const SIZE = 150;
  const el = document.createElement("div");
  el.id = "minimap";
  el.innerHTML = `<div class="mm-title">Map</div><div class="mm-view"></div>`;
  document.getElementById("container").appendChild(el);
  const view = el.querySelector(".mm-view");
  const cam = new THREE.OrthographicCamera(-1,1,1,-1,1,2000);
  cam.up.set(0,0,-1);
  let half = 50;
  function fit(){
    if(!cityInfo){ el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    half = Math.max(cityInfo.radius*1.05, 20);
    cam.left=-half; cam.right=half; cam.top=half; cam.bottom=-half;
    cam.position.set(cityInfo.center.x, 800, cityInfo.center.z);
    cam.lookAt(cityInfo.center.x, 0, cityInfo.center.z);
    cam.updateProjectionMatrix();
  }
  function toWorld(px,py){
    return new THREE.Vector3(cam.position.x+(px/SIZE*2-1)*half, 0, cam.position.z+(py/SIZE*2-1)*half);
  }
  view.addEventListener("click",e=>{
    const r=view.getBoundingClientRect();
    const tgt=toWorld(e.clientX-r.left,e.clientY-r.top);
    const offset=camera.position.clone().sub(controls.target);
    markInteraction();
    animateCam(camera.position.clone(),controls.target.clone(),tgt.clone().add(offset),tgt);
  });
  function render(){
    if(!cityInfo || el.classList.contains("hidden")) return;
    const r=view.getBoundingClientRect(), c=renderer.domElement.getBoundingClientRect();
    const x=r.left-c.left, y=c.bottom-r.bottom;
    const fog=scene.fog, sky=atmosphere.skyGroup.visible, beam=effects.fxGroup.visible;
    scene.fog=null; atmosphere.skyGroup.visible=false; effects.fxGroup.visible=false;
    renderer.setScissorTest(true);
    renderer.setScissor(x,y,r.width,r.height);
    renderer.setViewport(x,y,r.width,r.height);
    renderer.render(scene,cam);
    renderer.setScissorTest(false);
    renderer.setViewport(0,0,c.width,c.height);
    scene.fog=fog; atmosphere.skyGroup.visible=sky; effects.fxGroup.visible=beam;
    // Camera marker: dot for where you're looking, line towards the camera
    const tx=(controls.target.x-cam.position.x)/half, tz=(controls.target.z-cam.position.z)/half;
    const d=camera.position.clone().sub(controls.target);
    el.style.setProperty("--mx",((tx+1)/2*100)+"%");
    el.style.setProperty("--my",((tz+1)/2*100)+"%");
    el.style.setProperty("--ang",Math.atan2(-d.x,d.z)+"rad");
  }
  el.classList.add("hidden");
  return { fit, render };
})();

// ─── Story tour (chapters generated from the user's own classes — Story.js) ──
const tour = (() => {
  const card = document.createElement("div");
  card.id = "story-card";
  card.className = "hidden";
  document.getElementById("container").appendChild(card);

  const invite = document.createElement("button");
  invite.id = "story-invite";
  invite.className = "hidden";
  invite.innerHTML = `<span>New here?</span> <b>▶ Take the story tour</b> <i title="Dismiss">✕</i>`;
  document.getElementById("container").appendChild(invite);

  let chapters = [], idx = 0, collapsed = false;
  const api = { active: false };

  // Shift the picture up so the scene's centre sits in the open space above the card
  function applyViewOffset() {
    const W = container.clientWidth, H = container.clientHeight;
    const cover = api.active ? card.offsetHeight + 62 : 0;   // card height + its bottom margin
    const shift = Math.round(Math.min(cover, H * 0.6) / 2);
    if (shift > 0) camera.setViewOffset(W, H, 0, shift, W, H); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    return { H, free: Math.max(H - cover - 90, 120) };      // 90 ≈ top controls
  }
  // Fit the subject into that free space, whatever shape the panel is
  function frame(obj) {
    const { H, free } = applyViewOffset();
    const sphere = new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
    // A single floor / annex / chimney is shown with some of its surroundings for context
    const r = obj.isMesh ? Math.max(sphere.radius * 2.4, 9) : Math.max(sphere.radius, 2.5);
    const vfov = THREE.MathUtils.degToRad(camera.fov);
    const fitV = 2 * Math.atan(Math.tan(vfov / 2) * free / H);
    const fitH = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
    const dist = Math.min(r / Math.sin(Math.min(fitV, fitH) / 2) * 1.08, controls.maxDistance * 0.9);
    // Keep the current compass direction, look down at ~27°
    const dir = camera.position.clone().sub(controls.target).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 1);
    dir.normalize();
    const elev = 0.47;
    const pos = sphere.center.clone().addScaledVector(dir, dist * Math.cos(elev));
    pos.y = sphere.center.y + dist * Math.sin(elev);
    animateCam(camera.position.clone(), controls.target.clone(), pos, sphere.center.clone(), 1100);
  }


  function show() {
    const c = chapters[idx];
    card.innerHTML = `
      <div class="sc-head"><span class="sc-step">Chapter ${idx + 1} of ${chapters.length}</span><span class="sc-tools"><button class="sc-min" title="${collapsed ? "Show text" : "Hide text to see more"}">${collapsed ? "▴" : "▾"}</button><button class="sc-close" title="End tour (Esc)">✕</button></span></div>
      <div class="sc-title">${c.title}</div>
      <div class="sc-body">${c.html}</div>
      <div class="sc-nav">
        <button class="sc-prev" ${idx === 0 ? "disabled" : ""}>◀ Back</button>
        <div class="sc-dots">${chapters.map((_, i) => `<span class="${i === idx ? "on" : ""}"></span>`).join("")}</div>
        <button class="sc-next">${idx === chapters.length - 1 ? "Finish ✓" : "Next ▶"}</button>
      </div>`;
    card.classList.toggle("collapsed", collapsed);
    card.querySelector(".sc-close").onclick = () => api.stop();
    card.querySelector(".sc-min").onclick = () => { collapsed = !collapsed; show(); };
    card.querySelector(".sc-prev").onclick = () => api.go(-1);
    card.querySelector(".sc-next").onclick = () => idx === chapters.length - 1 ? api.stop() : api.go(1);

    // Point at this chapter's building / floor, or pull back to the whole city
    removeGlowMeshes(selectGlowMeshes); selectedMesh = null;
    if (c.target) {
      // Glow just this floor / annex / chimney so the eye lands on the right spot
      if (c.target.isMesh) { const g = addGlowOverlay(c.target, SELECT_COLOR, scene); if (g) selectGlowMeshes.push(g); }
      effects.highlight(c.target);
      frame(c.target);
    } else {
      effects.highlight(null);
      frame(cityRoot);
    }
  }

  api.start = () => {
    if (!cityRoot) return;
    chapters = buildChapters(effects.buildings, cityRoot);
    if (!chapters.length) return;
    idx = 0; api.active = true;
    document.body.classList.add("touring");
    clearHover(); hideTooltip(); closeDetailPanel();
    controls.autoRotate = false;
    invite.classList.add("hidden");
    store.set("toured", "1");
    card.classList.remove("hidden");
    show();
  };
  api.go = (d) => {
    const n = Math.min(Math.max(idx + d, 0), chapters.length - 1);
    if (n !== idx) { idx = n; show(); }
  };
  api.stop = () => {
    if (!api.active) return;
    api.active = false;
    document.body.classList.remove("touring");
    card.classList.add("hidden");
    applyViewOffset();
    effects.highlight(null);
    clearSelection();
    lastInteraction = clock.getElapsedTime();
  };
  api.relayout = () => { if (api.active) applyViewOffset(); };
  // Invite first-time viewers once the city has finished rising
  api.offer = () => {
    if (store.get("toured", "0") === "1") return;
    setTimeout(() => { if (!api.active && cityRoot) invite.classList.remove("hidden"); }, 3200);
  };

  invite.addEventListener("click", (e) => {
    if (e.target.tagName === "I") { invite.classList.add("hidden"); store.set("toured", "1"); return; }
    api.start();
  });
  return api;
})();
document.getElementById("btn-tour").addEventListener("click", () => tour.active ? tour.stop() : tour.start());

// ─── Render loop ──────────────────────────────────────────────────────────────
function animate(){
  requestAnimationFrame(animate);
  const now=clock.getElapsedTime();
  if(autoOrbitEnabled && cityInfo && !effects.isRising && !camAnimating && !selectedMesh && !tour.active && now-lastInteraction>IDLE_ORBIT_AFTER) controls.autoRotate=true;
  controls.update();
  effects.update(now);
  atmosphere.update(now);
  if(++hoverTick%3===0) doHoverRaycast();
  atmosphere.render();
  minimap.render();
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function nodeIcon(t){return{class:"🏛",abstractClass:"🔷",interface:"📋",method:"⚙",function:"⚙",property:"▪",attribute:"▪",field:"▪",constructor:"🔧",module:"📦"}[t]||"◆";}
function typeBadge(t){const m={class:["CLASS","#3b82f6"],abstractClass:["ABSTRACT","#8b5cf6"],interface:["INTERFACE","#06b6d4"],method:["METHOD","#10b981"],function:["FUNC","#10b981"],constructor:["CTOR","#f59e0b"],property:["PROP","#6b7280"],attribute:["ATTR","#6b7280"],field:["FIELD","#6b7280"]};const[l,c]=m[t]||["NODE","#6b7280"];return `<span class="type-badge" style="background:${c}22;color:${c};border-color:${c}44">${l}</span>`;}

function typeStrip(node) {
  const MAP = {
    class:         {label:"CLASS",         desc:"A company — its floors are departments (methods)",       icon:"🏛", color:"#3b82f6"},
    abstractClass: {label:"ABSTRACT CLASS",desc:"A franchise template — only its branches open for business", icon:"🔷", color:"#8b5cf6"},
    interface:     {label:"INTERFACE",     desc:"A licence — holders must run all of its departments", icon:"📋", color:"#06b6d4"},
    method:        {label:"METHOD",        desc:"A department — one floor of the company",                  icon:"⚙",  color:"#10b981"},
    function:      {label:"FUNCTION",      desc:"A standalone block of reusable logic",                  icon:"⚙",  color:"#10b981"},
    constructor:   {label:"CONSTRUCTOR",   desc:"The opening-day setup crew — runs when a new object is created", icon:"🔧", color:"#f59e0b"},
    property:      {label:"PROPERTY",      desc:"Equipment / records the company keeps",                   icon:"▪",  color:"#64748b"},
    attribute:     {label:"PROPERTY",      desc:"Equipment / records the company keeps",                   icon:"▪",  color:"#64748b"},
    field:         {label:"FIELD",         desc:"Equipment / records the company keeps",                   icon:"▪",  color:"#64748b"},
  };
  const resolvedType = (node.isAbstract && node.type === "class") ? "abstractClass" : node.type;
  const info = MAP[resolvedType] || {label:(node.type||"NODE").toUpperCase(), desc:"", icon:"◆", color:"#6b7280"};
  let accessBadge = "";
  if ((node.type==="method"||node.type==="function"||node.type==="constructor") && node.access) {
    const ac = {public:"#10b981",protected:"#f59e0b",private:"#ef4444"}[node.access]||"#6b7280";
    const ai = {public:"🌐",protected:"🛡",private:"🔒"}[node.access]||"◆";
    accessBadge = `<span class="ts-access" style="background:${ac}22;color:${ac};border:1px solid ${ac}44">${ai} ${node.access.toUpperCase()}</span>`;
  }
  return `<div class="type-strip" style="border-left:3px solid ${info.color};background:${info.color}18">
    <div class="ts-label" style="color:${info.color}">${info.icon} ${info.label}${accessBadge}</div>
    <div class="ts-desc">${info.desc}</div>
  </div>`;
}

function indicatorStrip(indicatorType, lesson, extra) {
  const MAP = {
    constructor:            {label:"SETUP CREW · CONSTRUCTOR",    desc:"Runs first whenever a new object is created",                icon:"🔧",color:"#f59e0b"},
    override:               {label:"RENOVATED · OVERRIDE",       desc:"Inherited from head office, then rebuilt to work its own way",     icon:"🔀",color:"#00e5c8"},
    "polymorphism-override":{label:"RENOVATED · OVERRIDE",       desc:"Inherited from head office, then rebuilt to work its own way",     icon:"🔀",color:"#00e5c8"},
    virtual:                {label:"MAY RENOVATE · VIRTUAL", desc:"Head office says: branches may rebuild this department", icon:"◈", color:"#f59e0b"},
    "polymorphism-virtual": {label:"MAY RENOVATE · VIRTUAL", desc:"Head office says: branches may rebuild this department", icon:"◈", color:"#f59e0b"},
    abstract:               {label:"SCAFFOLDING · ABSTRACT",desc:"Empty department — every branch MUST build it",  icon:"◇", color:"#8b5cf6"},
    "polymorphism-abstract":{label:"SCAFFOLDING · ABSTRACT",desc:"Empty department — every branch MUST build it",  icon:"◇", color:"#8b5cf6"},
    "access-public":        {label:"OPEN TO THE PUBLIC",    desc:"Public — any code can use this department",                               icon:"🌐",color:"#10b981"},
    "access-protected":     {label:"FAMILY ONLY",           desc:"Protected — this company and its branches only",                icon:"🛡", color:"#f59e0b"},
    "access-private":       {label:"STAFF ONLY",            desc:"Private — only code inside this company",       icon:"🔒",color:"#ef4444"},
    "inheritance-roof":     {label:"INHERITANCE ROOF",      desc:"",                                                               icon:"🏠",color:"#a78bfa"},
    "inheritance-stripe":   {label:"INHERITANCE STRIPE",    desc:"",                                                               icon:"▬", color:"#a78bfa"},
    inherited:              {label:"FROM HEAD OFFICE · INHERITED", desc:"This branch got this department free from its parent class", icon:"⬇", color:"#00aaff"},
  };
  let info = MAP[indicatorType] || {label:indicatorType.toUpperCase(), desc:"", icon:"◆", color:lesson?.color||"#6b7280"};
  // Dynamic description for roof/stripe based on family info
  if (indicatorType === "inheritance-roof" || indicatorType === "inheritance-stripe") {
    const family = extra?.familyRoot ? `the <b>${extra.familyRoot}</b>` : "an";
    const shape  = extra?.roofShape  ? ` (${extra.roofShape} style)` : "";
    info = { ...info, desc:`Part of ${family} family business${shape}. Every building with this roof colour is the head office or one of its branches.` };
  }
  return `<div class="ts-indicator-strip" style="border-left:3px solid ${info.color};background:${info.color}18">
    <div class="ts-indicator-label" style="color:${info.color}">${info.icon} ${info.label}</div>
    <div class="ts-indicator-sub" style="color:#94a3b8">${info.desc}</div>
  </div>`;
}
function methodIcon(m){if(m.isConstructor||m.type==="constructor")return"🔧";if((m.modifiers||[]).includes("abstract")||m.isAbstract)return"◇";if((m.modifiers||[]).includes("override")||m.overrides)return"↑";if((m.modifiers||[]).includes("virtual")||m.isVirtual)return"◈";if((m.modifiers||[]).includes("static"))return"⊞";if(m.access==="private"||(m.modifiers||[]).includes("private"))return"🔒";return"⚙";}
function accessIcon(a){return{private:"🔒",protected:"🛡",public:"🌐"}[a]||"🌐";}

window.addEventListener('keydown', e => {
  if (tour.active) {
    if (e.key === 'Escape') tour.stop();
    else if (e.key === 'ArrowRight') tour.go(1);
    else if (e.key === 'ArrowLeft') tour.go(-1);
  }
});


// ─── Boot ─────────────────────────────────────────────────────────────────────
buildFilterPanel();
buildLegend();

// Acquire VS Code API once — used only for openFile messages
let _vscodeApi = null;
try { _vscodeApi = acquireVsCodeApi(); } catch(e) {}

animate();

// Files are embedded in the HTML as window.__CITY_FILES__ before this script runs.
// Read them synchronously — no postMessage timing issues.
if (window.__CITY_FILES__ && window.__CITY_FILES__.length > 0) {
  const n = window.__CITY_FILES__.length;
  console.log('Code City: ' + n + ' files embedded, building city');
  showLoading('Building city… (' + n + ' file' + (n !== 1 ? 's' : '') + ')');
  setTimeout(function() {
    try { runViz(window.__CITY_FILES__); }
    catch(e) { hideLoading(); showError('Render error: ' + e.message); console.error(e); }
  }, 80);
} else {
  hideLoading();
  showInfo('Press Ctrl+Shift+V to visualize your workspace');
}

// Listen only for error messages
window.addEventListener('message', function(event) {
  var msg = event.data;
  if (msg && msg.command === 'error') { hideLoading(); showError(msg.error || 'Error'); }
});
