/**
 * Story — "Code City: a city of companies".
 * One narrative ties every OOP concept to what is already drawn in the city:
 *   class = company · method = department (floor) · property = equipment
 *   inheritance = head office & branches · override = renovated department
 *   interface = licence · abstract class = franchise template
 *   composition = owned annex · instantiation = factory chimney
 *
 * buildChapters() turns the user's own classes into a guided tour.
 */

export const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const b = (t) => `<b>${esc(t)}</b>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (names, max = 3) => {
  const shown = names.slice(0, max).map(n => b(n + "()"));
  const more = names.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` and ${more} more` : "");
};

// "A", "A and B", "A, B and C" (each name bolded)
const names = (arr, max = 3) => {
  const shown = arr.slice(0, max).map(b), more = arr.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};
const an = (name) => (/^[aeiou]/i.test(String(name)) ? "an " : "a ") + b(name);
// Python creates objects with Dog(); most other languages write new Dog()
const isPython = (n) => /\.py$/i.test(n?.fileName || n?.filePath || "");
const isMethod = (c) => c && (c.type === "method" || c.type === "function" || c.type === "constructor");
const methodsOf = (n) => (n?.children || []).filter(isMethod);

/**
 * @param {Object3D[]} buildings  building groups (userData.isBuilding + userData.node)
 * @param {Object3D}   root       the city group (for annexes / chimneys)
 * @returns {{title:string, html:string, target:Object3D|null}[]}
 */
export function buildChapters(buildings, root) {
  const byName = new Map();
  buildings.forEach(g => { if (!byName.has(g.userData.node.name)) byName.set(g.userData.node.name, g); });
  const nodeOf = (g) => g.userData.node;
  // C# lists interfaces alongside the base class in `inherits` — a head office must be a real class
  const isCompany = (name) => byName.has(name) && nodeOf(byName.get(name)).type !== "interface";
  const holdsLicence = (n, licence) => (n.implements || []).includes(licence) || (n.inherits || []).includes(licence);

  const floorOf = (g, method) => {
    let hit = null;
    g.traverse(o => { if (!hit && o.userData?.isMainFloorMesh && (o.userData.node === method || o.userData.node?.name === method.name)) hit = o; });
    return hit;
  };
  const findInCity = (pred) => {
    let hit = null;
    root?.traverse(o => { if (!hit && o.isMesh && pred(o.userData || {}, o)) hit = o; });
    return hit;
  };

  const chapters = [];
  const add = (title, html, target) => chapters.push({ title, html, target });
  const newExpr = (n, name) => (isPython(n) ? `${esc(name)}()` : `new ${esc(name)}()`);
  const parentOf = (n) => (n.inherits || []).find(isCompany) || null;
  const ancestorsOf = (n) => {
    const out = [];
    for (let p = parentOf(n); p && !out.includes(p); p = parentOf(nodeOf(byName.get(p)))) out.push(p);
    return out;
  };
  const branchesOf = (name) => buildings.filter(g => parentOf(nodeOf(g)) === name).map(g => nodeOf(g).name);
  const findMethod = (n, name) => methodsOf(n).find(m => m.name === name && !m.isConstructor);

  // Who owns / makes what (for the factory chapter and the roll call)
  const owns = new Map(), makes = new Map(), chimneys = new Map();
  root?.traverse(o => {
    const ud = o.userData || {};
    if (ud.compositionAnnex && ud.sourceClass && ud.targetClass) {
      if (!owns.has(ud.sourceClass)) owns.set(ud.sourceClass, new Set());
      owns.get(ud.sourceClass).add(ud.targetClass);
    }
    if (ud.instantiationChimney && o.geometry?.type === "CylinderGeometry" && ud.sourceClass && ud.targetClass) {
      if (!makes.has(ud.sourceClass)) makes.set(ud.sourceClass, new Set());
      makes.get(ud.sourceClass).add(ud.targetClass);
      if (!chimneys.has(ud.sourceClass)) chimneys.set(ud.sourceClass, o);
    }
  });

  // ── Welcome ─────────────────────────────────────────────────────────────
  add("Welcome to Code City",
    `Your code has been turned into a city. <b>Every building is a company</b> — one of your classes.
     Each <b>floor is a department</b> — one of its methods. Over the next few stops you'll meet the companies,
     see how they're run, and how they work together.`, null);

  const classes = buildings.filter(g => nodeOf(g).type === "class");
  const pool = classes.length ? classes : buildings;
  const ownDepts = (g) => methodsOf(nodeOf(g)).filter(m => !m.isConstructor).length;

  // ── A company: the one with the most departments of its own ────────────
  const busiest = [...pool].sort((a, b2) => ownDepts(b2) - ownDepts(a) || (b2.userData._totalHeight || 0) - (a.userData._totalHeight || 0))[0];
  if (busiest) {
    const n = nodeOf(busiest);
    const ms = methodsOf(n).filter(m => !m.isConstructor).map(m => m.name);
    const props = (n.members || []).length;
    add(`Meet ${n.name}`,
      `This is ${b(n.name)}, one of the busiest companies in town. It runs <b>${plural(ms.length, "department", "departments")}</b> of its own,
       stacked as floors${ms.length ? ` — like ${list(ms)}` : ""}. Calling a method is like walking into that department and asking it to do its job.
       ${props ? `The small cubes around its base are its <b>equipment and records</b> — its ${plural(props, "property", "properties")}.` : ""}
       <div class="story-tip">Taller building = more departments. Wider building = more equipment.</div>`, busiest);
  }

  // ── Opening day: constructor ───────────────────────────────────────────
  for (const g of pool) {
    const ctor = methodsOf(nodeOf(g)).find(m => m.isConstructor || m.type === "constructor");
    if (!ctor) continue;
    const n = nodeOf(g);
    const params = (ctor.parameters || []).filter(p => p !== "self" && p !== "this");
    add("Opening day",
      `Whenever your program creates a new ${b(n.name)} (<code>${newExpr(n, n.name)}</code>), a <b>setup crew</b> arrives first:
       the floor with the <b style="color:#ff4dff">magenta cube</b>, ${b(ctor.name + "()")}.
       It gets the company ready — ${params.length ? `using what it's handed (${params.map(esc).join(", ")}) to set the starting values.` : "setting its starting values."}
       Only then does the company open for business.`, floorOf(g, ctor) || g);
    break;
  }

  // ── Doors: encapsulation ───────────────────────────────────────────────
  for (const g of pool) {
    const ms = methodsOf(nodeOf(g)).filter(m => !m.isConstructor);
    const priv = ms.find(m => m.access === "private");
    const prot = ms.find(m => m.access === "protected");
    const locked = priv || prot;
    if (!locked) continue;
    const n = nodeOf(g);
    const pub = ms.filter(m => (m.access || "public") === "public").map(m => m.name);
    add("Who's allowed in?",
      `Not every department lets visitors in. At ${b(n.name)}, the floor ${b(locked.name + "()")} is
       ${priv ? `<b style="color:#ef4444">staff only</b> — see how it has <b>no windows</b>? It's a closed back office: only code inside ${b(n.name)} can use it.`
              : `<b style="color:#f59e0b">family only</b> — its windows are <b>frosted</b>: outsiders can't see in, but ${b(n.name)} and its branches can use it.`}
       ${pub.length ? `Floors like ${list(pub, 2)} have <b>big clear windows</b>: they're <b style="color:#22c55e">open to the public</b>.` : ""}
       Keeping the back office private is called <b>encapsulation</b> — the company can rearrange it without upsetting any customer.`,
      floorOf(g, locked) || g);
    break;
  }

  // ── Family business: inheritance ───────────────────────────────────────
  // Start with a direct branch of a top-level head office, so the deeper family comes later
  const branches = buildings.filter(g => nodeOf(g).type !== "interface" && parentOf(nodeOf(g)));
  const child = branches.find(g => ancestorsOf(nodeOf(g)).length === 1) || branches[0];
  if (child) {
    const n = nodeOf(child);
    const parentName = parentOf(n);
    const parent = byName.get(parentName);
    const own = new Set(methodsOf(n).map(m => m.name));
    // Private and empty (abstract) departments aren't handed down as working copies
    const inherited = methodsOf(nodeOf(parent)).filter(m => !m.isConstructor && !m.isAbstract && m.access !== "private" && !own.has(m.name)).map(m => m.name);
    const siblings = branchesOf(parentName).filter(x => x !== n.name);
    add("A family business",
      `${b(parentName)} is a <b>head office</b>, and ${b(n.name)} is one of its <b>branches</b>${siblings.length ? ` (so ${siblings.length === 1 ? "is" : "are"} ${names(siblings)})` : ""}.
       You can tell because they stand on the <b>same platform</b> and wear the <b>same roof style</b>.
       A branch gets head office's departments for free${inherited.length ? ` — ${b(n.name)} never wrote ${list(inherited)}, it inherited ${inherited.length === 1 ? "it" : "them"}. See the <b>see-through ghost floors</b> at the bottom of ${b(n.name)}? Those are the copies` : ""}.
       This is <b>inheritance</b>: ${b(n.name)} <i>is</i> ${an(parentName)}.`, child);
  }

  // ── Franchise template: abstract class ─────────────────────────────────
  const abs = buildings.find(g => nodeOf(g).type === "abstractClass");
  if (abs) {
    const n = nodeOf(abs);
    const empty = methodsOf(n).filter(m => m.isAbstract).map(m => m.name);
    const builders = branchesOf(n.name).filter(x => empty.length && findMethod(nodeOf(byName.get(x)), empty[0]));
    const surprise = child && parentOf(nodeOf(child)) === n.name;
    add("A franchise template",
      `${surprise ? `Look closer at head office: ${b(n.name)} is in <b style="color:#facc15">scaffolding</b>.` : `See the building in <b style="color:#facc15">scaffolding</b>? That's ${b(n.name)}.`}
       It's a <b>franchise template</b> (an abstract class): it's never finished and <b>never opens its own doors</b> — you can't create ${an(n.name)} directly, only one of its branches.
       ${empty.length ? `Floors like ${list(empty)} are <b>empty and see-through</b>: the space is reserved, but every branch must build the real department${builders.length ? ` — and ${names(builders)} ${builders.length === 1 ? "has" : "have"}. Their versions wear a <b style="color:#00e5c8">teal frame</b>: built by the branch itself` : ""}.` : ""}
       ${methodsOf(n).some(m => !m.isAbstract && !m.isConstructor) ? `Its solid floors are finished departments, ready for the branches to inherit.` : ""}`, abs);
  }

  // ── A branch of a branch: multi-level inheritance ──────────────────────
  const grand = branches.find(g => ancestorsOf(nodeOf(g)).length >= 2);
  if (grand) {
    const n = nodeOf(grand);
    const chain = ancestorsOf(n);
    add("A branch of a branch",
      `${b(n.name)} is a branch of ${b(chain[0])} — which is itself a branch of ${chain.slice(1).map(b).join(", which is a branch of ")}.
       So ${b(n.name)} inherits from the <b>whole family line</b>: its ghost floors are labelled with where each one came from.
       ${b(n.name)} <i>is</i> ${an(chain[0])}, and it also <i>is</i> ${an(chain[chain.length - 1])}.`, grand);
  }

  // ── Renovation: override / polymorphism ─────────────────────────────────
  // A true renovation rebuilds a department that already WORKED in head office (not an empty one)
  let reno = null;
  for (const g of branches) {
    const n = nodeOf(g);
    for (const m of methodsOf(n)) {
      if (m.isConstructor) continue;
      const from = ancestorsOf(n).find(a => { const pm = findMethod(nodeOf(byName.get(a)), m.name); return pm && !pm.isAbstract; });
      if (from) { reno = { g, n, m, from }; break; }
    }
    if (reno) break;
  }
  if (reno) {
    const { g, n, m, from } = reno;
    // Everyone in the family who answers this method, each in their own way
    const top = ancestorsOf(n).slice(-1)[0];
    const family = buildings.map(nodeOf).filter(x => x.type !== "interface" && (x.name === top || ancestorsOf(x).includes(top)) && x.type !== "abstractClass" && findMethod(x, m.name) && !findMethod(x, m.name).isAbstract).map(x => x.name);
    add("A renovated department",
      `${b(from)}'s ${b(m.name + "()")} department already worked — but ${b(n.name)} inherited it and <b>rebuilt the inside</b> to work its own way.
       See its <b style="color:#00e5c8">teal frame</b>? That marks a department the branch built itself.
       ${family.length > 1 ? `Now ask any ${b(top)} to ${b(m.name + "()")}: ${names(family, 4)} each answer in their own way, and the caller doesn't need to know which one it's talking to.`
                         : `Ask it to ${b(m.name + "()")} and you get the new version, not head office's.`}
       That's <b>polymorphism</b> — one name on the door, different work inside.`, floorOf(g, m) || g);
  }

  // ── Licence: interface ─────────────────────────────────────────────────
  const intf = buildings.find(g => nodeOf(g).type === "interface");
  if (intf) {
    const n = nodeOf(intf);
    const direct = buildings.filter(g => g !== intf && holdsLicence(nodeOf(g), n.name)).map(g => nodeOf(g).name);
    // Branches of a licence holder hold it too
    const viaFamily = buildings.map(nodeOf).filter(x => !direct.includes(x.name) && x !== n && ancestorsOf(x).some(a => direct.includes(a))).map(x => x.name);
    const req = methodsOf(n).map(m => m.name);
    add("A licence",
      `This plaque isn't a building — nobody works here. ${b(n.name)} is a <b>licence</b> (an interface):
       it lists the departments a company must run to hold it${req.length ? `: ${list(req)}` : ""}.
       ${direct.length ? `${names(direct)} ${direct.length === 1 ? "holds" : "hold"} this licence — look for the <b>matching plaque by ${direct.length === 1 ? "its" : "their"} front door</b>. ${direct.length === 1 ? "It promises" : "They promise"} to run those departments, each in its own way.` : "Any company holding it promises to run those departments, each in its own way."}
       ${viaFamily.length ? `${names(viaFamily)} ${viaFamily.length === 1 ? "holds" : "hold"} it too, through the family.` : ""}
       A company can hold <b>many licences</b> at once.`, intf);
  }

  // ── Owned unit: composition ────────────────────────────────────────────
  const annex = findInCity(ud => ud.compositionAnnex && ud.sourceClass);
  if (annex) {
    const src = annex.userData.sourceClass, tgt = annex.userData.targetClass;
    add("Owning a unit",
      `See the smaller building joined to ${b(src)} by a walkway? That's an <b>annex</b>: ${b(src)} <b>owns</b> ${an(tgt)} and keeps it as part of itself.
       This is <b>composition</b> — ${b(src)} <i>has</i> ${an(tgt)}. It is not a branch of ${b(tgt)}; it simply owns one,
       the way a car company owns an engine workshop.`, annex);
  }

  // ── Factory: instantiation ─────────────────────────────────────────────
  const factory = [...makes.keys()].sort((x, y) => makes.get(y).size - makes.get(x).size)[0];
  if (factory) {
    const products = [...makes.get(factory)];
    const fn = byName.has(factory) ? nodeOf(byName.get(factory)) : null;
    add("The factory",
      `The <b style="color:#ff6a00">chimney${products.length > 1 ? "s" : ""}</b> on ${b(factory)}'s roof mean${products.length > 1 ? "" : "s"} it's also a <b>factory</b>: it builds brand-new
       ${products.slice(0, 4).map(t => `${b(t)} (<code>${newExpr(fn, t)}</code>)`).join(", ").replace(/, (?!.*, )/, " and ")} objects.
       The rising smoke is those new objects heading out into the program — one chimney for each kind it makes.`, chimneys.get(factory));
  }

  // ── Roll call: every company and its part in the story ─────────────────
  const roleOf = (n) => {
    const r = [];
    if (n.type === "interface") r.push("a licence");
    else if (n.type === "abstractClass") r.push("a franchise template");
    const p = parentOf(n);
    if (p) r.push(`a branch of ${b(p)}`);
    const kids = branchesOf(n.name);
    if (kids.length) r.push(`head office of ${names(kids)}`);
    const lic = (n.implements || []).filter(x => byName.has(x));
    if (lic.length) r.push(`holds ${lic.map(b).join(", ")}`);
    const owned = [...(owns.get(n.name) || [])];
    if (owned.length) r.push(`owns ${owned.map(x => an(x)).join(", ")}`);
    // Building the units it owns goes without saying — only list other products
    const made = [...(makes.get(n.name) || [])].filter(x => !owned.includes(x));
    if (made.length) r.push(`makes ${names(made, 4)}`);
    const owner = [...owns.keys()].filter(k => owns.get(k).has(n.name));
    if (owner.length) r.push(`owned by ${names(owner)}`);
    if (!r.length) r.push("an independent company");
    return r.join(" · ");
  };
  const roll = buildings.map(nodeOf);
  if (roll.length > 1) {
    const shown = roll.slice(0, 12);
    add("Who's who",
      `Here's every company in your city and its part in the story:
       <ul class="story-roll">${shown.map(n => `<li>${b(n.name)} — ${roleOf(n)}</li>`).join("")}</ul>
       ${roll.length > shown.length ? `…and ${roll.length - shown.length} more.` : ""}`, null);
  }

  // ── Finale ─────────────────────────────────────────────────────────────
  add("Your turn",
    `That's the city! Every shape you see belongs to this one story.
     <b>Hover</b> anything to hear its part, <b>click</b> for the full lesson, <b>double-click</b> a company to see all of it,
     and <b>Ctrl/Cmd+click</b> to jump to its code. You can replay this tour any time with <b>▶ Story tour</b>.`, null);

  return chapters;
}
