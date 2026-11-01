/**
 * Code City Visualization
 * Represents code as buildings in a city
 */
import * as THREE from "three";

// Windows show who may enter a department (method) — the story's encapsulation, at a glance:
//   public    → big clear windows on every side: anyone can look in
//   protected → frosted glass: light gets through, but you can't see inside
//   private   → no windows at all: a closed back office
// Shared materials, so day/night can relight every window at once (see CityEffects.setNight).
export const WINDOW_GLASS = {
  public: new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  protected: new THREE.MeshBasicMaterial({ color: 0xe8eef6, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }),
};

// One window (frame + pane) drawn into a small tile that repeats across each wall.
// A mipmapped texture blurs smoothly into a soft glow from far away, where hundreds of
// tiny separate window meshes would flicker and sparkle as the camera moves.
let windowTile = null;
function getWindowTile() {
  if (windowTile) return windowTile;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "#2b2f38";                 // frame (dark — barely tinted by the glass colour)
  g.fillRect(8, 13, 48, 38);
  g.fillStyle = "#ffffff";                 // pane (takes the glass colour: day blue / night warm)
  g.fillRect(11, 16, 42, 32);
  windowTile = new THREE.CanvasTexture(c);
  windowTile.wrapS = windowTile.wrapT = THREE.RepeatWrapping;
  windowTile.colorSpace = THREE.SRGBColorSpace;
  windowTile.anisotropy = 8;
  WINDOW_GLASS.public.map = WINDOW_GLASS.protected.map = windowTile;
  WINDOW_GLASS.public.needsUpdate = WINDOW_GLASS.protected.needsUpdate = true;
  return windowTile;
}

export class CodeCityVisualizer {
  constructor(scene) {
    this.scene = scene;
    this.cityGroup = new THREE.Group();
    this.scene.add(this.cityGroup);
    this.currentAst = null;
    this.classNodeMap = new Map();
    this.inheritanceFamilies = [];
    this.classFamilyMeta = new Map();
    this.familyStyles = new Map();
  }

  getClassNodes(ast) {
    if (!ast || !Array.isArray(ast.children)) return [];
    return ast.children.filter(
      (node) =>
        node.type === "class" ||
        node.type === "abstractClass" ||
        node.type === "interface",
    );
  }

  getParentNames(classNode) {
    if (!classNode) return [];
    const parents = classNode.inherits || classNode.extends || [];
    return Array.isArray(parents) ? parents.filter(Boolean) : [];
  }

  detectInheritanceFamilies(classNodes) {
    this.inheritanceFamilies = [];
    this.classFamilyMeta.clear();
    if (!Array.isArray(classNodes) || classNodes.length === 0) return [];

    const childrenMap = new Map();
    const parentMap = new Map();

    // For partial classes that appear in multiple files, keep the entry that has
    // the most inheritance data so we never lose the "extends X" relationship.
    const bestNode = new Map();
    classNodes.forEach((node) => {
      if (!node.name) return;
      const existing = bestNode.get(node.name);
      const curParents = this.getParentNames(node).length;
      const exParents = existing ? this.getParentNames(existing).length : -1;
      if (!existing || curParents > exParents) bestNode.set(node.name, node);
    });

    bestNode.forEach((node) => {
      if (!childrenMap.has(node.name)) childrenMap.set(node.name, []);
      const directParent = this.getParentNames(node)[0] || null;
      parentMap.set(node.name, directParent);
      if (directParent) {
        if (!childrenMap.has(directParent)) childrenMap.set(directParent, []);
        childrenMap.get(directParent).push(node.name);
      }
    });

    // Use deduplicated names from bestNode — avoids phantom duplicates from partial classes
    const classNames = [...bestNode.keys()];
    const roots = classNames.filter((name) => {
      const parent = parentMap.get(name);
      return !parent || !this.classNodeMap.has(parent);
    });

    const visited = new Set();
    roots.forEach((rootName, familyIndex) => {
      const queue = [{ name: rootName, depth: 0 }];
      const members = [];

      while (queue.length > 0) {
        const current = queue.shift();
        if (!current || visited.has(current.name)) continue;
        visited.add(current.name);

        const children = childrenMap.get(current.name) || [];
        members.push({
          className: current.name,
          depth: current.depth,
          parent: parentMap.get(current.name) || null,
          children,
        });

        children.forEach((childName) => {
          queue.push({ name: childName, depth: current.depth + 1 });
        });
      }

      if (members.length > 0) {
        const family = {
          root: rootName,
          familyId: `${rootName}#${familyIndex}`,
          members,
          maxDepth: Math.max(...members.map((m) => m.depth)),
          familyIndex,
        };
        this.inheritanceFamilies.push(family);
        members.forEach((member) => {
          this.classFamilyMeta.set(member.className, {
            familyId: family.familyId,
            root: family.root,
            depth: member.depth,
            parent: member.parent,
          });
        });
      }
    });

    return this.inheritanceFamilies;
  }

  calculateFamilyDistrictPositions(family, center, orientationAngle = 0) {
    const positions = new Map();
    const byDepth = new Map();
    family.members.forEach((member) => {
      if (!byDepth.has(member.depth)) byDepth.set(member.depth, []);
      byDepth.get(member.depth).push(member);
    });

    const forwardDepthSpacing = 16;
    const branchSpacing = 12;
    const rightX = Math.cos(orientationAngle);
    const rightZ = -Math.sin(orientationAngle);
    const forwardX = Math.sin(orientationAngle);
    const forwardZ = Math.cos(orientationAngle);

    const rootMember = family.members.find((m) => m.depth === 0);
    if (rootMember) {
      // Parent at front/center of district.
      positions.set(
        rootMember.className,
        new THREE.Vector3(center.x - forwardX * 10, 0, center.z - forwardZ * 10),
      );
    }

    for (let depth = 1; depth <= family.maxDepth; depth++) {
      const level = byDepth.get(depth) || [];
      level.forEach((member) => {
        const siblings = level.filter((m) => m.parent === member.parent);
        const siblingIdx = siblings.findIndex((m) => m.className === member.className);
        const spread = siblings.length > 1 ? siblingIdx - (siblings.length - 1) / 2 : 0;
        // For single-child chains, introduce a small zig-zag offset to avoid a rigid straight line.
        const chainOffset =
          siblings.length === 1 ? ((depth % 2 === 0 ? -1 : 1) * 6) : 0;
        const parentPos =
          positions.get(member.parent) ||
          new THREE.Vector3(center.x - forwardX * 10, 0, center.z - forwardZ * 10);
        const sideOffset = spread * branchSpacing + chainOffset;

        positions.set(
          member.className,
          new THREE.Vector3(
            parentPos.x + rightX * sideOffset + forwardX * forwardDepthSpacing,
            0,
            parentPos.z + rightZ * sideOffset + forwardZ * forwardDepthSpacing,
          ),
        );
      });
    }

    return positions;
  }

  getFamilyStyle(familyMeta) {
    if (!familyMeta) return null;
    if (this.familyStyles.has(familyMeta.root)) {
      return this.familyStyles.get(familyMeta.root);
    }

    const hue = ((this.familyStyles.size * 71) + 25) % 360;
    const style = {
      roofType: ["flat", "pyramid", "spire", "dome"][this.familyStyles.size % 4],
      primaryColor: new THREE.Color().setHSL(hue / 360, 0.65, 0.52),
      accentColor: new THREE.Color().setHSL(((hue + 22) % 360) / 360, 0.78, 0.56),
      stripeColor: new THREE.Color().setHSL(((hue + 12) % 360) / 360, 0.62, 0.42),
      _rootName: familyMeta.root,
    };

    this.familyStyles.set(familyMeta.root, style);
    return style;
  }

  getDirectParentClassNode(classNode) {
    const directParentName = this.getParentNames(classNode)[0];
    if (!directParentName) return null;
    return this.classNodeMap.get(directParentName) || null;
  }

  getMethodNames(classNode) {
    if (!classNode || !Array.isArray(classNode.children)) return [];
    return classNode.children
      .filter((child) => child.type === "method" && child.name)
      .map((child) => child.name);
  }

  classifyMethodByInheritance(classNode, methodNode) {
    const parentNode = this.getDirectParentClassNode(classNode);
    if (!parentNode) {
      return {
        markerType: "child",
        parentName: null,
      };
    }

    const parentMethodNames = new Set(this.getMethodNames(parentNode));
    const explicitInheritedFlag =
      methodNode.isInherited === true ||
      methodNode.inheritedFrom === true ||
      methodNode.inheritedFromClass;
    // A constructor always sets up its own company — that's not renovating head office's department
    const isCtor = methodNode.isConstructor || methodNode.type === "constructor";
    const isOverride = !isCtor && (
      parentMethodNames.has(methodNode.name) ||
      !!methodNode.overrides ||
      (Array.isArray(methodNode.modifiers) &&
        methodNode.modifiers.includes("override")));

    if (explicitInheritedFlag && !isOverride) {
      return {
        markerType: "inherited",
        parentName: parentNode.name,
        parentHasMethod: parentMethodNames.has(methodNode.name),
      };
    }

    return {
      markerType: isOverride ? "override" : "child",
      parentName: parentNode.name,
      parentHasMethod: parentMethodNames.has(methodNode.name),
    };
  }

  addFamilyRoof(buildingGroup, width, depth, totalHeight, familyStyle, depthLevel, classNode = null) {
    if (!familyStyle) return;

    const roofColor = familyStyle.accentColor
      .clone()
      .offsetHSL(0, 0, Math.min(0.12, depthLevel * 0.03));
    let roofMesh;

    if (familyStyle.roofType === "pyramid") {
      roofMesh = new THREE.Mesh(
        new THREE.ConeGeometry(Math.max(width, depth) * 0.35, 2.4, 4),
        new THREE.MeshPhongMaterial({
          color: roofColor,
          emissive: roofColor,
          emissiveIntensity: 0.25,
        }),
      );
      roofMesh.rotation.y = Math.PI / 4;
    } else if (familyStyle.roofType === "spire") {
      roofMesh = new THREE.Mesh(
        new THREE.ConeGeometry(Math.max(width, depth) * 0.22, 3.2, 8),
        new THREE.MeshPhongMaterial({
          color: roofColor,
          emissive: roofColor,
          emissiveIntensity: 0.25,
        }),
      );
    } else if (familyStyle.roofType === "dome") {
      roofMesh = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(width, depth) * 0.25, 16, 10),
        new THREE.MeshPhongMaterial({
          color: roofColor,
          emissive: roofColor,
          emissiveIntensity: 0.2,
        }),
      );
      roofMesh.scale.y = 0.65;
    } else {
      roofMesh = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.92, 0.7, depth * 0.92),
        new THREE.MeshPhongMaterial({
          color: roofColor,
          emissive: roofColor,
          emissiveIntensity: 0.2,
        }),
      );
    }

    roofMesh.position.y = totalHeight + 1.1;
    roofMesh.userData.inheritanceFamilyRoof = true;
    roofMesh.userData.indicatorType = "inheritance-roof";
    roofMesh.userData.node = classNode;
    roofMesh.userData.familyRoot = familyStyle._rootName || null;
    roofMesh.userData.roofShape = familyStyle.roofType;
    buildingGroup.add(roofMesh);
  }

  createCity(ast, options) {
    // Clear previous city
    this.clear();
    this.currentAst = ast;
    this.classNodeMap.clear();
    this.familyStyles.clear();

    const { colorScheme = "default", layoutMode = "grouped" } = options;
    this.colorScheme = this.getColorScheme(colorScheme);

    const classNodes = this.getClassNodes(ast);
    // Prefer the node that has inheritance data when the same class name appears twice
    classNodes.forEach((node) => {
      if (!node.name) return;
      const existing = this.classNodeMap.get(node.name);
      const curParents = (node.inherits || []).length;
      const exParents = existing ? (existing.inherits || []).length : -1;
      if (!existing || curParents > exParents) this.classNodeMap.set(node.name, node);
    });
    const families = this.detectInheritanceFamilies(classNodes);

    const estimatedGridSize = this.estimateGridSize(classNodes.length);

    // Create city grid sized to current project footprint.
    this.createGrid(estimatedGridSize);

    if (layoutMode === "compact") {
      this.createCompactUngroupedLayout(ast);
    } else {
      // Place inheritance families first as coherent districts.
      const placedClasses = new Set();
      const familyCount = families.length;
      const familyCols = Math.max(1, Math.ceil(Math.sqrt(Math.max(familyCount, 1))));
      const familyDistrictSpacing =
        familyCount <= 2
          ? 38
          : familyCount <= 4
            ? 48
            : 58;

      families.forEach((family, index) => {
        let centerX;
        let centerZ;

        if (familyCount <= 4) {
          const radius = familyCount === 1 ? 0 : familyCount === 2 ? 24 : 32;
          const angle = (index / familyCount) * Math.PI * 2 - Math.PI / 2;
          centerX = Math.cos(angle) * radius;
          centerZ = Math.sin(angle) * radius;
        } else {
          const row = Math.floor(index / familyCols);
          const col = index % familyCols;
          const totalRows = Math.ceil(familyCount / familyCols);
          centerX = (col - (familyCols - 1) / 2) * familyDistrictSpacing;
          centerZ = (row - (totalRows - 1) / 2) * familyDistrictSpacing;
        }

        const districtSize = Math.max(48, 36 + family.members.length * 8);
        this.createDistrict(
          `Family: ${family.root}`,
          districtSize,
          districtSize,
          centerX,
          centerZ,
        );

        const orientationAngle = (index * 137.5 * Math.PI) / 180;
        const familyPositions = this.calculateFamilyDistrictPositions(
          family,
          new THREE.Vector3(centerX, 0, centerZ),
          orientationAngle,
        );

        family.members.forEach((member) => {
          const classNode = this.classNodeMap.get(member.className);
          const position = familyPositions.get(member.className);
          if (classNode && position) {
            this.createBuilding(classNode, position);
            placedClasses.add(member.className);
          }
        });
      });

      // Organize code into districts (packages/namespaces)
      const remainingAst = {
        ...ast,
        children: (ast.children || []).filter((node) => {
          if (node.type === "function") return true;
          if (
            (node.type === "class" ||
              node.type === "abstractClass" ||
              node.type === "interface") &&
            node.name
          ) {
            return !placedClasses.has(node.name);
          }
          return false;
        }),
      };

      const districts = this.organizeIntoDistricts(remainingAst);

      // Calculate total buildings and arrange in a 2D grid (X and Z axes)
      let totalBuildings = 0;
      districts.forEach((district) => {
        totalBuildings += district.buildings.length;
      });

      const gridSize = 4;
      const buildingSpacing = 16;
      const cols = Math.ceil(Math.sqrt(totalBuildings));
      const rows = Math.ceil(totalBuildings / cols);

      const totalWidth = (cols - 1) * buildingSpacing;
      const totalDepth = (rows - 1) * buildingSpacing;
      const startX = -totalWidth / 2;
      const startZ = -totalDepth / 2;

      let buildingIndex = 0;

      districts.forEach((district) => {
        const districtStartIndex = buildingIndex;
        const districtEndIndex = buildingIndex + district.buildings.length;

        let minRow = Math.floor(districtStartIndex / cols);
        let maxRow = Math.floor((districtEndIndex - 1) / cols);
        let minCol = districtStartIndex % cols;
        let maxCol = (districtEndIndex - 1) % cols;

        if (maxRow > minRow) {
          minCol = 0;
          maxCol = cols - 1;
        }

        const districtWidth =
          (maxCol - minCol + 1) * buildingSpacing + buildingSpacing;
        const districtDepth =
          (maxRow - minRow + 1) * buildingSpacing + buildingSpacing;
        const districtCenterX =
          startX + ((minCol + maxCol) * buildingSpacing) / 2;
        const districtCenterZ =
          startZ + ((minRow + maxRow) * buildingSpacing) / 2;

        this.createDistrict(
          district.name,
          districtWidth,
          districtDepth,
          districtCenterX,
          districtCenterZ,
        );

        district.buildings.forEach((buildingNode) => {
          const row = Math.floor(buildingIndex / cols);
          const col = buildingIndex % cols;

          const x = startX + col * buildingSpacing;
          const z = startZ + row * buildingSpacing;

          const gridAlignedX = Math.round(x / gridSize) * gridSize;
          const gridAlignedZ = Math.round(z / gridSize) * gridSize;

          if (
            buildingNode.type === "class" ||
            buildingNode.type === "abstractClass" ||
            buildingNode.type === "interface"
          ) {
            this.createBuilding(
              buildingNode,
              new THREE.Vector3(gridAlignedX, 0, gridAlignedZ),
            );
          } else if (buildingNode.type === "function") {
            this.createFunctionBuilding(
              buildingNode,
              new THREE.Vector3(gridAlignedX, 0, gridAlignedZ),
            );
          }

          buildingIndex++;
        });
      });
    }

    // Center the city on canvas (both X and Z axes) and align to grid
    const boundingBox = new THREE.Box3().setFromObject(this.cityGroup);
    const centerX = (boundingBox.min.x + boundingBox.max.x) / 2;
    const centerZ = (boundingBox.min.z + boundingBox.max.z) / 2;

    // Target: center around X = 0 and Z = 0 to balance the canvas
    const gridSizeSnap = 4;
    if (Math.abs(centerX) > 0.5) {
      const gridAlignedShiftX =
        Math.round(centerX / gridSizeSnap) * gridSizeSnap;
      this.cityGroup.position.x -= gridAlignedShiftX;
    }

    if (Math.abs(centerZ) > 0.5) {
      const gridAlignedShiftZ =
        Math.round(centerZ / gridSizeSnap) * gridSizeSnap;
      this.cityGroup.position.z -= gridAlignedShiftZ;
    }

    // Add dependency streets/roads
    this.createDependencyStreets(ast);

    // Add inheritance connections
    this.createInheritanceConnections(ast);

    // Add composition connections
    this.createCompositionConnections(ast);

    // Add object instantiation connections
    this.createInstantiationConnections(ast);

    // Add polymorphism connections (method-level relationships)
    this.createPolymorphismConnections(ast);

    return this.cityGroup;
  }

  createCompactUngroupedLayout(ast) {
    const nodes = (ast.children || []).filter(
      (node) =>
        node.type === "class" ||
        node.type === "abstractClass" ||
        node.type === "interface" ||
        node.type === "function",
    );

    if (nodes.length === 0) return;

    const gridSize = 4;
    const buildingSpacing = 12;
    const cols = Math.ceil(Math.sqrt(nodes.length));
    const rows = Math.ceil(nodes.length / cols);

    const totalWidth = (cols - 1) * buildingSpacing;
    const totalDepth = (rows - 1) * buildingSpacing;
    const startX = -totalWidth / 2;
    const startZ = -totalDepth / 2;

    nodes.forEach((node, index) => {
      const row = Math.floor(index / cols);
      const col = index % cols;
      const x = startX + col * buildingSpacing;
      const z = startZ + row * buildingSpacing;

      const gridAlignedX = Math.round(x / gridSize) * gridSize;
      const gridAlignedZ = Math.round(z / gridSize) * gridSize;
      const pos = new THREE.Vector3(gridAlignedX, 0, gridAlignedZ);

      if (
        node.type === "class" ||
        node.type === "abstractClass" ||
        node.type === "interface"
      ) {
        this.createBuilding(node, pos);
      } else if (node.type === "function") {
        this.createFunctionBuilding(node, pos);
      }
    });
  }

  estimateGridSize(totalClasses) {
    const classCount = Math.max(1, totalClasses || 1);
    const base = 55;
    const growth = Math.sqrt(classCount) * 16;
    return Math.max(60, Math.min(180, Math.round(base + growth)));
  }

  createCompositionConnections(_ast) {
    const buildings = [];
    this.cityGroup.children.forEach(child => {
      if (child.userData?.node && ['class','abstractClass'].includes(child.userData.node.type)) {
        buildings.push(child);
      }
    });
    buildings.forEach(building => {
      const classNode = building.userData.node;
      if (!classNode.compositions?.length) return;
      const bw = building.userData._width || 5;
      const bh = building.userData._totalHeight || 10;
      classNode.compositions.forEach((comp, idx) => {
        const tgt = typeof comp === 'string' ? comp : comp.target || 'Part';
        const targetNode = this.classNodeMap.get(tgt);
        const tMethods = targetNode?.children?.filter(c=>c.type==='method').length || 2;
        const aw = Math.max(1.8, Math.min(2.8, 1.2 + tMethods * 0.25));
        const ah = Math.max(2.5, Math.min(bh * 0.55, 2 + tMethods * 0.7));
        const ad = Math.max(1.8, Math.min(2.8, 1.2 + tMethods * 0.25));
        const side = idx % 2 === 0 ? 1 : -1;
        const annexX = building.position.x + side * (bw / 2 + aw / 2 + 0.4);
        const annexZ = building.position.z + (Math.floor(idx / 2) * 2.8);
        const annexColor = 0x1a6fbf;
        const annexMesh = new THREE.Mesh(
          new THREE.BoxGeometry(aw, ah, ad),
          new THREE.MeshPhongMaterial({ color: annexColor, emissive: annexColor, emissiveIntensity: 0.12, shininess: 40, transparent: false, opacity: 1.0 })
        );
        annexMesh.position.set(annexX, ah / 2, annexZ);
        annexMesh.castShadow = true;
        annexMesh.userData.compositionModule = true;
        annexMesh.userData.compositionAnnex = true;
        annexMesh.userData.sourceClass = classNode.name;
        annexMesh.userData.targetClass = tgt;
        annexMesh.userData.ownerClassName = classNode.name;
        annexMesh.userData.node = classNode;
        this.cityGroup.add(annexMesh);
        const walkLen = Math.max(0.3, Math.abs(annexX - building.position.x) - bw / 2 - aw / 2);
        const walkX = building.position.x + side * (bw / 2 + walkLen / 2);
        const walkMesh = new THREE.Mesh(
          new THREE.BoxGeometry(walkLen, 0.22, 0.9),
          new THREE.MeshPhongMaterial({ color: 0x2563a8, emissive: 0x2563a8, emissiveIntensity: 0.1 })
        );
        walkMesh.position.set(walkX, Math.min(ah, bh) * 0.3, annexZ);
        walkMesh.userData.compositionWalkway = true;
        walkMesh.userData.sourceClass = classNode.name;
        walkMesh.userData.targetClass = tgt;
        this.cityGroup.add(walkMesh);
        const badge = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.42),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 2.0 })
        );
        badge.position.set(annexX, ah + 0.75, annexZ);
        badge.userData.compositionModule = true;
        badge.userData.sourceClass = classNode.name;
        badge.userData.targetClass = tgt;
        badge.userData.node = classNode;
        badge.userData.ownerClassName = classNode.name;
        this.cityGroup.add(badge);
        const lbl = this.createLabel(tgt, 0x38bdf8);
        lbl.position.set(annexX, ah + 1.7, annexZ);
        lbl.scale.set(4, 1, 1);
        this.cityGroup.add(lbl);
      });
    });
  }

  createInstantiationConnections(_ast) {
    // INSTANTIATION: glowing FACTORY CHIMNEYS on the roof.
    // Each class a building creates gets its own chimney with a glowing ring + smoke puffs.
    const buildings = [];
    this.cityGroup.traverse(child => {
      if (child.userData?.isBuilding && child.userData.node) buildings.push(child);
    });

    buildings.forEach(building => {
      const classNode = building.userData.node;
      const bw = building.userData._width  || 5;
      const bh = building.userData._totalHeight || 10;
      const instantiated = new Map();
      (classNode.children || []).forEach(method => {
        (method.instantiates || []).forEach(cls => {
          if (cls !== classNode.name) instantiated.set(cls, (instantiated.get(cls)||0)+1);
        });
      });
      if (!instantiated.size) return;

      const entries = Array.from(instantiated.entries());
      entries.forEach(([targetName], idx) => {
        const total  = entries.length;
        const spread = Math.min(bw * 0.7, total * 1.8);
        const offset = total === 1 ? 0 : (idx/(total-1)-0.5)*spread;
        const chimH  = 8.0 + idx * 0.6;
        const cx = building.position.x + offset;
        const cy = building.position.y + bh; // world Y of roof
        const cz = building.position.z;

        const chimMat = new THREE.MeshPhongMaterial({
          color: 0xaa3300, emissive: 0xff4400, emissiveIntensity: 1.0, shininess: 50
        });
        const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.0, chimH, 10), chimMat);
        chimney.position.set(cx, cy + chimH/2, cz);
        chimney.userData.instantiationChimney = true;
        chimney.userData.sourceClass   = classNode.name;
        chimney.userData.targetClass   = targetName;
        chimney.userData.node          = classNode;
        chimney.userData.ownerClassName = classNode.name;
        this.cityGroup.add(chimney);

        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1.1, 0.22, 8, 20),
          new THREE.MeshBasicMaterial({ color: 0xff6600, emissive: 0xff8800, emissiveIntensity: 4.0 })
        );
        ring.position.set(cx, cy + chimH + 0.1, cz);
        ring.rotation.x = Math.PI/2;
        ring.userData.instantiationChimney = true;
        ring.userData.sourceClass   = classNode.name;
        ring.userData.targetClass   = targetName;
        ring.userData.node          = classNode;
        ring.userData.ownerClassName = classNode.name;
        this.cityGroup.add(ring);

        for (let s = 0; s < 3; s++) {
          const puff = new THREE.Mesh(
            new THREE.SphereGeometry(0.35 - s*0.08, 8, 6),
            new THREE.MeshBasicMaterial({ color: 0xff8844, transparent: true, opacity: 0.5 - s*0.14 })
          );
          puff.position.set(cx + (s-1)*0.6, cy + chimH + 1.2 + s*1.8, cz);
          puff.userData.instantiationPuff = true;
          this.cityGroup.add(puff);
        }

        const lbl = this.createLabel('new '+targetName+'()', 0xff6600);
        lbl.position.set(cx, cy + chimH + 9.0, cz);
        lbl.scale.set(7, 1.3, 1);
        this.cityGroup.add(lbl);
      });
    });
  }


  getAccessModifierColor(access) {
    const colors = {
      public: 0x00ff00, // Green - Public
      protected: 0xffff00, // Yellow - Protected
      private: 0xff0000, // Red - Private
      internal: 0x00ffff, // Cyan - Internal
    };
    return colors[access] || 0xffffff;
  }

  organizeIntoDistricts(ast) {
    // Group code elements into districts (packages/namespaces/files)
    // Priority order:
    // 1. Namespace (for C#) - most logical grouping
    // 2. File name (if multiple files uploaded)
    // 3. Common name prefixes (e.g., "User", "UserManager" -> "User" district)
    // 4. Single "Main" district if no clear grouping

    const districts = new Map();

    ast.children.forEach((node) => {
      if (
        node.type === "class" ||
        node.type === "function" ||
        node.type === "abstractClass" ||
        node.type === "interface"
      ) {
        let districtName = "Main";

        // Priority 1: Use namespace if available (C#)
        if (node.namespace) {
          // Use namespace as district name
          districtName = node.namespace;
        }
        // Priority 2: Use file name if multiple files (and no namespace)
        else if (
          node.fileName &&
          ast.children.some((n) => n.fileName && n.fileName !== node.fileName)
        ) {
          // Multiple files detected - use file name as district
          const fileName = node.fileName.replace(/\.[^.]+$/, ""); // Remove extension
          districtName = fileName;
        }
        // Priority 3: Use name prefix (fallback)
        else if (node.name) {
          // Extract prefix from camelCase (e.g., "UserManager" -> "User")
          const camelMatch = node.name.match(/^([A-Z][a-z]+)/);
          if (camelMatch) {
            districtName = camelMatch[1];
          } else {
            // Extract prefix from underscore naming (e.g., "user_service" -> "user")
            const underscoreMatch = node.name.match(/^([a-z]+)_/);
            if (underscoreMatch) {
              districtName =
                underscoreMatch[1].charAt(0).toUpperCase() +
                underscoreMatch[1].slice(1);
            } else {
              // Use first letter as district
              districtName = node.name.charAt(0).toUpperCase() + " Classes";
            }
          }
        }

        if (!districts.has(districtName)) {
          districts.set(districtName, {
            name: districtName,
            buildings: [],
          });
        }

        districts.get(districtName).buildings.push(node);
      }
    });

    // If we have too many small districts, merge some
    const districtArray = Array.from(districts.values());
    if (districtArray.length > 5) {
      // Merge smaller districts into "Other"
      const sorted = districtArray.sort(
        (a, b) => b.buildings.length - a.buildings.length,
      );
      const mainDistricts = sorted.slice(0, 4);
      const otherBuildings = sorted.slice(4).flatMap((d) => d.buildings);

      if (otherBuildings.length > 0) {
        mainDistricts.push({
          name: "Other",
          buildings: otherBuildings,
        });
      }

      return mainDistricts;
    }

    return districtArray;
  }

  createDistrict(name, width, depth, centerX, centerZ) {
    // Create district boundary/area for 2D grid layout
    const districtGroup = new THREE.Group();

    // District boundary (road around district)
    const roadWidth = 0.8;
    const halfWidth = width / 2;
    const halfDepth = depth / 2;

    // Create roads around district
    const roadMaterial = new THREE.MeshPhongMaterial({
      color: 0x444444,
      emissive: 0x222222,
      emissiveIntensity: 0.2,
    });

    // Top road (front)
    const topRoad = new THREE.Mesh(
      new THREE.BoxGeometry(width + roadWidth * 2, 0.1, roadWidth),
      roadMaterial,
    );
    topRoad.position.set(centerX, 0.05, centerZ + halfDepth + roadWidth / 2);
    districtGroup.add(topRoad);

    // Bottom road (back)
    const bottomRoad = new THREE.Mesh(
      new THREE.BoxGeometry(width + roadWidth * 2, 0.1, roadWidth),
      roadMaterial,
    );
    bottomRoad.position.set(centerX, 0.05, centerZ - halfDepth - roadWidth / 2);
    districtGroup.add(bottomRoad);

    // Left road
    const leftRoad = new THREE.Mesh(
      new THREE.BoxGeometry(roadWidth, 0.1, depth),
      roadMaterial,
    );
    leftRoad.position.set(centerX - halfWidth - roadWidth / 2, 0.05, centerZ);
    districtGroup.add(leftRoad);

    // Right road
    const rightRoad = new THREE.Mesh(
      new THREE.BoxGeometry(roadWidth, 0.1, depth),
      roadMaterial,
    );
    rightRoad.position.set(centerX + halfWidth + roadWidth / 2, 0.05, centerZ);
    districtGroup.add(rightRoad);

    // District label (positioned above)
    const label = this.createLabel(name, 0x888888);
    label.position.set(centerX, 3, centerZ + halfDepth + 1);
    label.scale.set(3, 0.8, 1);
    districtGroup.add(label);

    this.cityGroup.add(districtGroup);
  }

  createDependencyStreets(_ast) {
    // Create streets/roads showing dependencies between classes
    const buildings = [];
    const nodeToBuilding = new Map();

    // Collect all buildings and their positions
    this.cityGroup.children.forEach((child) => {
      if (
        child.userData &&
        child.userData.node &&
        (child.userData.node.type === "class" ||
          child.userData.node.type === "function")
      ) {
        const node = child.userData.node;
        const buildingInfo = {
          mesh: child,
          node: node,
          position: child.position.clone(),
        };
        buildings.push(buildingInfo);
        nodeToBuilding.set(node.name, buildingInfo);
      }
    });

    // Find dependencies (classes that use other classes)
    const dependencies = new Set();

    buildings.forEach((building) => {
      const node = building.node;

      // Check for dependencies in methods
      if (node.children) {
        node.children.forEach((method) => {
          if (method.children) {
            method.children.forEach(() => {
              // Check if control structure references another class
              // This is simplified - in a full implementation, would parse method bodies
            });
          }
        });
      }

      // Check inheritance relationships (these are dependencies)
      if (node.inherits && node.inherits.length > 0) {
        node.inherits.forEach((parentName) => {
          const parentBuilding = nodeToBuilding.get(parentName);
          if (parentBuilding && parentBuilding !== building) {
            const key = `${parentName}->${node.name}`;
            if (!dependencies.has(key)) {
              dependencies.add(key);
              this.createStreet(
                parentBuilding.position,
                building.position,
                "inheritance",
              );
            }
          }
        });
      }
    });

    // Create streets connecting buildings in 2D grid (both X and Z axes)
    if (buildings.length > 1) {
      // Sort buildings by position (Z first, then X)
      buildings.sort((a, b) => {
        if (Math.abs(a.position.z - b.position.z) < 1) {
          return a.position.x - b.position.x;
        }
        return a.position.z - b.position.z;
      });

      // Connect adjacent buildings in grid with streets
      for (let i = 0; i < buildings.length - 1; i++) {
        const from = buildings[i];
        const to = buildings[i + 1];

        // Check if buildings are adjacent (same row or same column)
        const deltaX = Math.abs(to.position.x - from.position.x);
        const deltaZ = Math.abs(to.position.z - from.position.z);
        const distance = Math.sqrt(deltaX * deltaX + deltaZ * deltaZ);

        // Connect if adjacent (within spacing + tolerance for 25 unit spacing)
        if (distance < 30) {
          this.createStreet(from.position, to.position, "district");
        }
      }
    }
  }

  getDistrictForBuilding(node) {
    // Determine which district a building belongs to (same logic as organizeIntoDistricts)
    if (node.name) {
      const camelMatch = node.name.match(/^([A-Z][a-z]+)/);
      if (camelMatch) {
        return camelMatch[1];
      }
      const underscoreMatch = node.name.match(/^([a-z]+)_/);
      if (underscoreMatch) {
        return (
          underscoreMatch[1].charAt(0).toUpperCase() +
          underscoreMatch[1].slice(1)
        );
      }
      return node.name.charAt(0).toUpperCase() + " Classes";
    }
    return "Main";
  }

  createStreet(from, to, type = "district") {
    // Create a street/road between two points
    // Types: 'inheritance' (green), 'district' (gray), 'main' (wider, darker)
    const direction = new THREE.Vector3().subVectors(to, from);
    const length = direction.length();
    direction.normalize();

    // Different street widths based on type
    let streetWidth, streetColor, markingColor;
    if (type === "inheritance") {
      streetWidth = 0.3;
      streetColor = 0x00ff00; // Green for inheritance
      markingColor = 0x00cc00;
    } else if (type === "main") {
      streetWidth = 1.0; // Wider main roads
      streetColor = 0x333333; // Darker for main roads
      markingColor = 0xffff00;
    } else {
      streetWidth = 0.5; // Standard district streets
      streetColor = 0x555555;
      markingColor = 0xffff00;
    }

    const streetGeometry = new THREE.BoxGeometry(streetWidth, 0.05, length);
    const streetMaterial = new THREE.MeshPhongMaterial({
      color: streetColor,
      emissive: streetColor,
      emissiveIntensity: type === "inheritance" ? 0.5 : 0.3,
    });
    const street = new THREE.Mesh(streetGeometry, streetMaterial);

    // Position street between buildings
    const midPoint = new THREE.Vector3()
      .addVectors(from, to)
      .multiplyScalar(0.5);
    street.position.copy(midPoint);
    street.position.y = 0.05;

    // Rotate to align with direction
    street.lookAt(to);
    street.rotateX(Math.PI / 2);

    this.cityGroup.add(street);

    // Add street markings (yellow/white lines)
    const markingGeometry = new THREE.BoxGeometry(
      streetWidth * 0.3,
      0.02,
      length * 0.1,
    );
    const markingMaterial = new THREE.MeshBasicMaterial({
      color: markingColor,
      emissive: markingColor,
      emissiveIntensity: 0.5,
    });

    // Add multiple markings along the street
    const numMarkings = type === "main" ? 8 : 5;
    for (let i = 0; i < numMarkings; i++) {
      const marking = new THREE.Mesh(markingGeometry, markingMaterial);
      const t = (i + 1) / (numMarkings + 1);
      marking.position.copy(from.clone().lerp(to, t));
      marking.position.y = 0.08;
      marking.lookAt(to);
      marking.rotateX(Math.PI / 2);
      this.cityGroup.add(marking);
    }
  }

  createBuilding(classNode, position) {
    const buildingGroup = new THREE.Group();
    buildingGroup.position.copy(position);
    buildingGroup.userData.isBuilding = true;
    buildingGroup.userData.node = classNode;
    buildingGroup.userData._width = null; // set after calculation
    buildingGroup.userData._depth = null;
    buildingGroup.userData._totalHeight = null;

    const familyMeta = this.classFamilyMeta.get(classNode.name) || null;
    const familyStyle = this.getFamilyStyle(familyMeta);

    // Calculate building dimensions based on metrics
    const numMethods = classNode.children
      ? classNode.children.filter((c) => c.type === "method").length
      : 0;
    const numAttributes = classNode.members
      ? classNode.members.filter(
          (m) => m.type === "property" || m.type === "attribute",
        ).length
      : 0;
    const complexity = classNode.complexity || 1;
    const lineCount = classNode.lineCount || 1;

    // Building dimensions based on metrics:
    // Height = Complexity + Number of Methods (NOM) + Line Count
    // Width/Depth = Number of Attributes + base size
    const numFloors = numMethods > 0 ? numMethods : 1;
    const baseWidth = 4;
    const baseDepth = 4;
    const width = baseWidth + Math.min(numAttributes * 0.5, 4); // Width based on attributes (max +4)
    const depth = baseDepth + Math.min(numAttributes * 0.5, 4); // Depth based on attributes
    const floorHeight = 3.5; // Base floor height (increased for better visibility)
    const complexityHeight = complexity * 0.3; // Additional height for complexity
    const lineCountHeight = Math.min(lineCount / 10, 5); // Height based on LOC (max +5)
    const totalFloorHeight = floorHeight + complexityHeight + lineCountHeight;
    const baseHeight = 1.5;
    const separatorHeight = 0.5; // Increased separator height for better floor distinction
    // Departments this branch gets free from head office (and head office's head office…):
    // see-through "ghost" floors in the family colour, stacked at the bottom of the branch
    const inheritedFloors = this.getInheritedMethods(classNode);
    const GHOST_H = 3.0;
    const ghostStack = inheritedFloors.length * (GHOST_H + separatorHeight);
    const totalHeight =
      baseHeight +
      ghostStack +
      numFloors * totalFloorHeight +
      (numFloors - 1) * separatorHeight;
    // Store dimensions for composition annex sizing
    buildingGroup.userData._width = width;
    buildingGroup.userData._depth = depth;
    buildingGroup.userData._totalHeight = totalHeight;

    // An interface is a licence, not a company: a plaque on a pedestal listing the departments
    // every holder must run. Each holder wears the same plaque by its front door.
    if (classNode.type === "interface") {
      this.buildLicencePlaque(buildingGroup, classNode, width, depth);
      this.cityGroup.add(buildingGroup);
      return buildingGroup;
    }

    // Type always determines body color so you can read class/abstract/interface at a glance.
    // Family membership is shown via roof shape+color, horizontal stripes, and shared platform —
    // those already use familyStyle independently of the base color below.
    let baseColor;
    if (classNode.type === "abstractClass") {
      baseColor = 0x8b5cf6; // Always purple = Abstract Class
    } else if (classNode.type === "interface") {
      baseColor = 0x06b6d4; // Always cyan = Interface
    } else {
      baseColor = 0x3b82f6; // Always blue = Regular Class
    }
    const baseGeometry = new THREE.BoxGeometry(width, baseHeight, depth);
    const baseMaterial = new THREE.MeshPhongMaterial({
      color: baseColor,
      emissive: baseColor,
      emissiveIntensity: 0.15,
      shininess: 60,
      transparent: false,
      opacity: 1.0,
    });
    const base = new THREE.Mesh(baseGeometry, baseMaterial);
    base.position.y = baseHeight / 2;
    base.userData.node = classNode; // Enable click-to-code for base
    buildingGroup.add(base);

    // Shared family DNA architecture details.
    if (familyStyle) {
      this.addFamilyRoof(
        buildingGroup,
        width,
        depth,
        totalHeight,
        familyStyle,
        familyMeta?.depth || 0,
        classNode,
      );

    }

    // Inherited (ghost) floors first: the branch is built on top of head office's departments
    let ghostY = baseHeight;
    inheritedFloors.forEach(({ method, from }) => {
      this.addInheritedFloor(buildingGroup, method, from, classNode, width, depth, GHOST_H, ghostY, familyStyle);
      ghostY += GHOST_H + separatorHeight;
    });

    // Floors (methods and control structures)
    if (classNode.children && classNode.children.length > 0) {
      let currentY = baseHeight + ghostStack;
      let floorCount = 0;

      for (const child of classNode.children) {
        if (child.type === "method") {
          floorCount++;

          // Log constructor detection for debugging
          if (child.isConstructor) {
            console.log(
              `🔨 Constructor found: ${child.name}, isConstructor=${child.isConstructor}`,
            );
          }

          // Use calculated floor height based on method complexity
          const methodComplexity = child.complexity || 1;
          const methodLineCount = child.lineCount || 1;
          // Ensure minimum floor height for visibility
          const methodFloorHeight = Math.max(
            totalFloorHeight +
              methodComplexity * 0.2 +
              Math.min(methodLineCount / 20, 2),
            3.0, // Minimum floor height
          );

          const floor = this.createFloor(
            child,
            width,
            depth,
            methodFloorHeight,
            currentY,
            classNode,
          );
          buildingGroup.add(floor);

          // Add control structures as decorations on floors
          if (child.children && child.children.length > 0) {
            this.addControlStructuresToFloor(
              floor,
              child.children,
              width,
              depth,
              currentY + methodFloorHeight / 2,
            );
          }

          // Move up for next floor (add separator height for clear separation)
          currentY += methodFloorHeight + separatorHeight;

          const methodType = child.isConstructor ? "CONSTRUCTOR" : "METHOD";
          console.log(
            `🏢 Floor ${floorCount} (${methodType}): ${child.name} at Y=${currentY.toFixed(2)}, height=${methodFloorHeight.toFixed(2)}, isConstructor=${child.isConstructor}`,
          );
        }
      }

      // If no methods, add at least one empty floor to show it's a class
      if (floorCount === 0) {
        const emptyFloor = this.createEmptyFloor(
          width,
          depth,
          floorHeight,
          baseHeight + ghostStack,
        );
        buildingGroup.add(emptyFloor);
      }
    } else {
      // No children - add empty floor
      const emptyFloor = this.createEmptyFloor(
        width,
        depth,
        floorHeight,
        baseHeight + ghostStack,
      );
      buildingGroup.add(emptyFloor);
    }

    // A franchise template (abstract class) never opens for business: it stands in scaffolding
    if (classNode.type === "abstractClass" || classNode.isAbstract) {
      this.addScaffolding(buildingGroup, width, depth);
    }

    // Licences this company holds: matching plaques by the front door
    if ((classNode.implements || []).length) this.addLicencePlates(buildingGroup, classNode, width, depth, baseHeight);

    // Add class members as small structures around building
    if (classNode.members && classNode.members.length > 0) {
      this.addMembersAroundBuilding(
        buildingGroup,
        classNode.members,
        width,
        depth,
        classNode,
      );
    }

    // Composition as physical part-of structure: docked side modules.
    if (classNode.compositions && classNode.compositions.length > 0) {
      this.addCompositionAttachments(
        buildingGroup,
        classNode,
        width,
        depth,
        baseHeight,
      );
    }

    // Building label with inheritance, generics, namespace/file, and OOP info
    let labelText = classNode.name || "Class";

    // Add generics/templates to label (safely)
    if (
      classNode.generics &&
      Array.isArray(classNode.generics) &&
      classNode.generics.length > 0
    ) {
      labelText += `<${classNode.generics.join(", ")}>`;
    }

    if (classNode.type === "abstractClass") {
      labelText = `🔷 ${labelText}`; // Diamond for abstract
    } else if (classNode.type === "interface") {
      labelText = `◊ ${labelText}`; // Diamond symbol for interface
    }

    // Add nested class indicator (safely)
    if (classNode.isNested === true) {
      labelText = `📦 ${labelText}`;
    }

    // Add namespace/file info (for multi-file codebases)
    if (classNode.namespace) {
      labelText += `\n[${classNode.namespace}]`;
    } else if (classNode.fileName) {
      // Show file name if no namespace (for multi-file projects)
      const fileName = classNode.fileName.replace(/\.[^.]+$/, "");
      labelText += `\n[${fileName}]`;
    }

    if (
      classNode.inherits &&
      Array.isArray(classNode.inherits) &&
      classNode.inherits.length > 0
    ) {
      labelText += ` (extends ${classNode.inherits.join(", ")})`;
    }
    const labelColor =
      classNode.type === "abstractClass"
        ? 0xff8c94
        : classNode.type === "interface"
          ? 0xffb347
          : this.colorScheme.class;
    const label = this.createLabel(labelText, labelColor);
    // Position class label much higher - well above any indicators
    label.position.set(0, totalHeight + 7, 0);
    label.scale.set(8, 2, 1); // Slightly smaller for cleaner look
    buildingGroup.add(label);

    // Store node data
    buildingGroup.userData.node = classNode;

    this.cityGroup.add(buildingGroup);
    return buildingGroup;
  }

  addCompositionAttachments(buildingGroup, classNode, width, _depth, baseHeight) {
    const compositions = Array.isArray(classNode.compositions)
      ? classNode.compositions
      : [];
    if (compositions.length === 0) return;

    const moduleColor = 0x0088ff;
    const sideSign = compositions.length % 2 === 0 ? 1 : -1;
    const sideX = sideSign * (width / 2 + 0.95);
    const startZ = -((compositions.length - 1) * 1.6) / 2;

    compositions.forEach((comp, index) => {
      const targetClass = typeof comp === "string" ? comp : comp.target || "Part";
      const moduleWidth = 1.4;
      const moduleDepth = 1.4;
      const moduleHeight = 1.25;
      const moduleY = baseHeight + moduleHeight / 2;
      const moduleZ = startZ + index * 1.6;

      const module = new THREE.Mesh(
        new THREE.BoxGeometry(moduleWidth, moduleHeight, moduleDepth),
        new THREE.MeshPhongMaterial({
          color: moduleColor,
          emissive: moduleColor,
          emissiveIntensity: 0.3,
          transparent: false,
          opacity: 1.0,
          shininess: 60,
        }),
      );
      module.position.set(sideX, moduleY, moduleZ);
      module.userData.node = classNode;
      module.userData.compositionModule = true;
      module.userData.oopConcept = "composition-module";
      module.userData.sourceClass = classNode.name;
      module.userData.targetClass = targetClass;
      module.userData.ownerClassName = classNode.name;
      buildingGroup.add(module);

      const dock = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.45, 0.45),
        new THREE.MeshBasicMaterial({
          color: moduleColor,
          emissive: moduleColor,
          emissiveIntensity: 1.1,
        }),
      );
      dock.position.set(sideSign * (width / 2 + 0.25), baseHeight + 0.25, moduleZ);
      dock.userData.node = classNode;
      dock.userData.compositionModule = true;
      dock.userData.sourceClass = classNode.name;
      dock.userData.targetClass = targetClass;
      buildingGroup.add(dock);

      const badge = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.23),
        new THREE.MeshBasicMaterial({
          color: 0x66ccff,
          emissive: 0x66ccff,
          emissiveIntensity: 1.8,
          depthTest: false,
        }),
      );
      badge.position.set(sideX, moduleY + moduleHeight / 2 + 0.3, moduleZ);
      badge.userData.node = classNode;
      badge.userData.compositionModule = true;
      badge.userData.compositionOwnershipBadge = true;
      badge.userData.sourceClass = classNode.name;
      badge.userData.targetClass = targetClass;
      buildingGroup.add(badge);
    });
  }

  addControlStructuresToFloor(
    floorGroup,
    controlStructures,
    width,
    depth,
    yPosition,
  ) {
    if (!controlStructures || controlStructures.length === 0) return;

    // Keep structures well within floor boundaries (use 80% of width/depth)
    const usableWidth = width * 0.8;
    const usableDepth = depth * 0.8;
    const spacing = usableWidth / (controlStructures.length + 1);
    let xOffset = -usableWidth / 2 + spacing;

    controlStructures.forEach((struct) => {
      const structColor = this.getControlStructureColor(struct.type);
      const structSize = 0.35; // Smaller to fit better within floor

      // Create small indicator for control structure on the floor
      const geometry = new THREE.BoxGeometry(
        structSize,
        structSize * 0.6,
        structSize,
      );
      const material = new THREE.MeshPhongMaterial({
        color: structColor,
        emissive: structColor,
        emissiveIntensity: 1.0, // Maximum brightness for visibility
        shininess: 100,
      });
      const mesh = new THREE.Mesh(geometry, material);

      // Position well within floor boundaries - on top surface, centered
      // Use usableDepth/2 - 0.1 to keep it away from edge
      mesh.position.set(
        xOffset,
        yPosition + structSize * 0.3,
        usableDepth / 2 - 0.15,
      );
      floorGroup.add(mesh);

      // Add label for control structure
      const structLabel = this.createLabel(
        struct.type.toUpperCase(),
        structColor,
      );
      structLabel.position.set(
        xOffset,
        yPosition + structSize + 0.5,
        usableDepth / 2 - 0.15,
      );
      structLabel.scale.set(2, 0.6, 1);
      floorGroup.add(structLabel);

      xOffset += spacing;
    });
  }

  getControlStructureColor(type) {
    // Use bright, highly visible colors that contrast with yellow floors
    const colors = {
      if: 0xff00ff, // Bright Magenta (high contrast with yellow)
      elif: 0xff00ff, // Bright Magenta
      else: 0xff1493, // Deep Pink (very visible)
      for: 0x00ffff, // Bright Cyan (high contrast)
      while: 0x9400d3, // Bright Violet (high contrast)
      try: 0xff4500, // Bright Orange-Red (very visible)
      except: 0xff0000, // Bright Red (maximum visibility)
      catch: 0xff0000, // Bright Red
    };
    return colors[type] || 0xffffff;
  }

  addMembersAroundBuilding(buildingGroup, members, width, depth, classNode = null) {
    // Position members on the base, within building footprint or just outside edge
    // Use a smaller radius to keep them closer to the building
    const baseRadius = Math.max(width, depth) / 2 + 0.5; // Closer to building
    const angleStep = (Math.PI * 2) / members.length;

    members.forEach((member, index) => {
      const angle = index * angleStep;
      const x = Math.cos(angle) * baseRadius;
      const z = Math.sin(angle) * baseRadius;

      // Smaller sizes to fit better
      const memberSize = member.type === "constant" ? 0.5 : 0.6;
      const memberColor = this.getMemberColor(member.type);

      const geometry = new THREE.BoxGeometry(
        memberSize,
        memberSize,
        memberSize,
      );
      const material = new THREE.MeshPhongMaterial({
        color: memberColor,
        emissive: memberColor,
        emissiveIntensity: 0.8, // Brighter for visibility
        shininess: 100,
      });
      const mesh = new THREE.Mesh(geometry, material);
      // Position on top of base (baseHeight / 2 + small offset)
      mesh.position.set(x, 1.0, z); // On base level, not floating
      mesh.userData.node = member;
      mesh.userData.ownerClassName = classNode?.name || null;
      buildingGroup.add(mesh);

      // Always add label for members - make them visible
      const memberLabelText = `${member.name}`; // Simpler label - just name
      const label = this.createLabel(memberLabelText, memberColor);
      label.position.copy(mesh.position);
      label.position.y += memberSize / 2 + 2.0; // Much higher above cube
      label.scale.set(1.8, 0.5, 1); // Smaller labels
      buildingGroup.add(label);
    });
  }

  getMemberColor(type) {
    // Use bright, highly visible colors
    const colors = {
      property: 0x00ff88, // Bright Green (high contrast)
      attribute: 0x00ff88, // Bright Green
      constant: 0xff6600, // Bright Orange (very visible)
      static: 0x9932cc, // Bright Purple (high contrast)
    };
    return colors[type] || 0xffffff;
  }

  createFloor(methodNode, width, depth, height, yPosition, ownerClassNode = null) {
    const floorGroup = new THREE.Group();

    const inheritanceInfo = ownerClassNode
      ? this.classifyMethodByInheritance(ownerClassNode, methodNode)
      : { markerType: "child", parentName: null, parentHasMethod: false };

    // Debug logging
    console.log(`📐 Creating floor for ${methodNode.name}:`, {
      width,
      depth,
      height,
      access: methodNode.access,
      isVirtual: methodNode.isVirtual,
      overrides: methodNode.overrides,
      isConstructor: methodNode.isConstructor,
    });

    // Main floor (method) - Color based on access modifier
    // Floor colour = access level (clear distinct colours students can read at a glance)
    let floorColor;
    if (methodNode.isAbstract) {
      floorColor = 0x4338ca; // Deep indigo = abstract (ghost floor, no body)
    } else if (methodNode.access === "private") {
      floorColor = 0x374151; // Dark slate = private (locked, hidden)
    } else if (methodNode.access === "protected") {
      floorColor = 0xb45309; // Amber = protected (semi-open, family only)
    } else {
      floorColor = 0xe5c000; // Warm yellow = public (bright, open, welcoming)
    }

    const floorGeometry = new THREE.BoxGeometry(
      width * 0.95,
      height,
      depth * 0.95,
    );
    // An abstract method is an empty, see-through floor: the space is reserved, nothing is built yet
    const hollow = !!methodNode.isAbstract;
    const floorMaterial = new THREE.MeshPhongMaterial({
      color: floorColor,
      emissive: floorColor,
      emissiveIntensity: 0.35,
      transparent: hollow, opacity: hollow ? 0.16 : 1.0, depthWrite: !hollow, shininess: 60,
    });
    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.position.y = yPosition + height / 2;
    floor.castShadow = !hollow;
    floor.receiveShadow = true;
    floor.userData.node = methodNode; // Enable click-to-code for floor mesh
    floor.userData.isMainFloorMesh = true; // Mark as the main floor mesh for positioning
    floor.userData.floorHeight = height; // Store the floor height
    floor.userData.markerType = inheritanceInfo.markerType;
    floor.userData.ownerClassName = ownerClassNode?.name || null;
    floor.userData.parentClassName = inheritanceInfo.parentName || null;
    floorGroup.add(floor);

    // Add virtual method indicatorr - simple marker
    if (methodNode.isVirtual) {
      const virtualIndicator = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.0),
        new THREE.MeshBasicMaterial({
          color: 0xff8800,
          emissive: 0xff8800,
          emissiveIntensity: 3.0,
          depthTest: false,
        }),
      );
      virtualIndicator.position.set(
        -width / 2 + 1.5,
        yPosition + height / 2 + 1.5,
        depth / 2 - 1.0,
      );
      virtualIndicator.rotation.x = Math.PI / 4;
      virtualIndicator.rotation.z = Math.PI / 4;
      virtualIndicator.renderOrder = 1000;
      virtualIndicator.userData.node = methodNode;
      virtualIndicator.userData.oopConcept = "polymorphism-virtual";
      virtualIndicator.userData.indicatorType = "polymorphism-virtual";
      virtualIndicator.userData.ownerClassName = ownerClassNode?.name || null;
      floorGroup.add(virtualIndicator);
    }

    // Add constructor indicator - magenta cube
    if (methodNode.isConstructor === true || methodNode.isConstructor) {
      console.log(
        `🟪 Creating CONSTRUCTOR indicator (magenta cube) for: ${methodNode.name}`,
      );
      const constructorIndicator = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.9, 0.9), // Visible magenta cube
        new THREE.MeshBasicMaterial({
          color: 0xff00ff,
          emissive: 0xff00ff,
          emissiveIntensity: 3.5, // Extremely bright magenta
          depthTest: false,
        }),
      );
      // Position in center front of floor, very visible
      constructorIndicator.position.set(
        0,
        yPosition + height / 2 + 2.5,
        depth / 2 + 0.5,
      );
      constructorIndicator.renderOrder = 999;
      constructorIndicator.userData.node = methodNode;
      constructorIndicator.userData.isConstructorIndicator = true;
      constructorIndicator.userData.indicatorType = "constructor";
      constructorIndicator.userData.ownerClassName = ownerClassNode?.name || null;
      floorGroup.add(constructorIndicator);
      console.log(`   ✅ Constructor indicator added`);
    }

    // Add a bright outline/border around the floor for visibility
    const outlineGeometry = new THREE.BoxGeometry(
      width * 0.96,
      height + 0.1,
      depth * 0.96,
    );
    const outlineMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide
    });
    const outline = new THREE.Mesh(outlineGeometry, outlineMaterial);
    outline.position.y = yPosition + height / 2;
    outline.userData.isOutlineMesh = true;
    // On an empty (see-through) floor you'd look straight at this white box, so leave it out
    if (!hollow) floorGroup.add(outline);

    // Add floor separator/edge on top (makes floors more visible)
    // Bright white/light separator line for clear separation
    const separatorHeight = 0.4; // Increased for better visibility
    const separatorGeometry = new THREE.BoxGeometry(
      width * 0.99,
      separatorHeight,
      depth * 0.99,
    );
    const separatorMaterial = new THREE.MeshPhongMaterial({
      // Bright white separator line — but dim construction-yellow on an empty (see-through)
      // floor, where you'd otherwise look straight at two glowing slabs
      color: hollow ? 0xfacc15 : 0xffffff,
      emissive: hollow ? 0x3d3000 : 0xffffff,
      emissiveIntensity: hollow ? 1 : 0.8,
      transparent: hollow, opacity: hollow ? 0.55 : 1,
      shininess: 100,
    });
    const separator = new THREE.Mesh(separatorGeometry, separatorMaterial);
    separator.position.y = yPosition + height; // At the top edge of the floor
    separator.castShadow = true;
    separator.receiveShadow = true;
    floorGroup.add(separator);

    // Add a dark gap/space between floors for better distinction
    const gapGeometry = new THREE.BoxGeometry(
      width * 0.98,
      separatorHeight * 0.5,
      depth * 0.98,
    );
    const gapMaterial = new THREE.MeshPhongMaterial({
      color: 0x000000, // Black gap
      emissive: 0x000000,
      emissiveIntensity: 0.0,
    });
    const gap = new THREE.Mesh(gapGeometry, gapMaterial);
    gap.position.y = yPosition + height + separatorHeight * 0.75; // Just above separator
    floorGroup.add(gap);

    // Add bright edge highlight around floor
    const edgeGeometry = new THREE.EdgesGeometry(floorGeometry);
    const renovated = !methodNode.isConstructor && (inheritanceInfo.markerType === "override" || !!methodNode.overrides || !!methodNode.modifiers?.includes("override"));
    const edgeMaterial = new THREE.LineBasicMaterial({
      // construction-yellow outline for an empty floor, teal for a renovated one
      color: hollow ? 0xfacc15 : renovated ? 0x00e5c8 : 0xffffff,
      linewidth: 3,
    });
    if (renovated) {
      // A renovated department: a fresh, glowing teal frame that sticks out from the wall —
      // thick bands top and bottom plus a post on every corner, so it reads from across the city
      const trim = new THREE.MeshBasicMaterial({ color: 0x2bffe0 });
      const tag = (m) => { m.userData.renovationTrim = true; m.userData.node = methodNode; m.userData.ownerClassName = ownerClassNode?.name || null; m.userData.indicatorType = "override"; floorGroup.add(m); };
      const bw = width * 1.1, bd = depth * 1.1, bh = 0.4;
      for (const ty of [yPosition + bh / 2, yPosition + height - bh / 2]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), trim);
        band.position.y = ty;
        tag(band);
      }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, height, 0.4), trim);
        post.position.set(sx * (bw / 2 - 0.2), yPosition + height / 2, sz * (bd / 2 - 0.2));
        tag(post);
      }
    }
    const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    edges.position.y = yPosition + height / 2;
    floorGroup.add(edges);

    // Windows tell you who may enter this department
    this.addWindows(floorGroup, width, depth, yPosition + height / 2, height, methodNode.isAbstract ? "private" : methodNode.access || "public");

    // Add floor label (method name) - visible on the side with OOP indicators
    let methodLabelText = methodNode.name || "Method";

    // Add generics/templates to label (safely)
    if (
      methodNode.generics &&
      Array.isArray(methodNode.generics) &&
      methodNode.generics.length > 0
    ) {
      methodLabelText += `<${methodNode.generics.join(", ")}>`;
    }

    if (methodNode.isAbstract === true) {
      methodLabelText = `🔷 ${methodLabelText}`;
    }
    if (methodNode.overrides) {
      methodLabelText = `↻ ${methodLabelText}`; // Override symbol
    }
    if (methodNode.isConstructor === true || methodNode.isConstructor) {
      methodLabelText = `⚙ ${methodLabelText}`; // Constructor symbol
      console.log(`🔨 Constructor label updated: ${methodLabelText}`);
    }

    // Add method overloading indicator (safely)
    if (
      methodNode.isOverloaded === true &&
      methodNode.overloadCount &&
      typeof methodNode.overloadCount === "number"
    ) {
      methodLabelText += ` [${methodNode.overloadCount}x]`;
    }

    const floorLabel = this.createLabel(methodLabelText, floorColor);
    // Position label WAY out in front - far beyond the building
    floorLabel.position.set(0, yPosition + height / 2 + 2.5, depth / 2 + 6.0);
    floorLabel.scale.set(3.5, 0.9, 1);
    floorGroup.add(floorLabel);

    // Add visual indicator for overloaded methods (small orange cubes) - safely
    if (
      methodNode.isOverloaded === true &&
      methodNode.overloadCount &&
      typeof methodNode.overloadCount === "number"
    ) {
      const overloadCount = Math.min(Math.max(methodNode.overloadCount, 1), 5);
      for (let i = 0; i < overloadCount; i++) {
        const overloadIndicator = new THREE.Mesh(
          new THREE.BoxGeometry(0.15, 0.15, 0.15),
          new THREE.MeshBasicMaterial({ color: 0xff8800, emissive: 0xff8800 }),
        );
        overloadIndicator.position.set(
          -width / 2 + 0.3 + i * 0.2,
          yPosition + height / 2,
          depth / 2 + 0.2,
        );
        floorGroup.add(overloadIndicator);
      }
    }

    // Store method data
    floorGroup.userData.node = methodNode;
    floorGroup.userData.isFloorGroup = true;

    return floorGroup;
  }

  createEmptyFloor(width, depth, height, yPosition) {
    // Create a floor for classes with no methods
    const floorGroup = new THREE.Group();

    const floorGeometry = new THREE.BoxGeometry(
      width * 0.95,
      height,
      depth * 0.95,
    );
    const floorMaterial = new THREE.MeshPhongMaterial({
      color: 0x4a5568,
      emissive: 0x2d3748,
      emissiveIntensity: 0.1,
      transparent: false,
      opacity: 1.0,
    });
    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.position.y = yPosition + height / 2;
    floorGroup.add(floor);

    return floorGroup;
  }

  createFunctionBuilding(funcNode, position) {
    const buildingGroup = new THREE.Group();
    buildingGroup.position.copy(position);
    buildingGroup.userData.isBuilding = true;
    buildingGroup.userData.node = funcNode;

    // Building dimensions based on metrics
    const complexity = funcNode.complexity || 1;
    const lineCount = funcNode.lineCount || 1;
    const numParams = funcNode.parameters ? funcNode.parameters.length : 0;

    // Width/Depth based on parameters
    const baseSize = 3;
    const width = baseSize + Math.min(numParams * 0.3, 2);
    const depth = baseSize + Math.min(numParams * 0.3, 2);
    // Height based on complexity and line count
    const height = 2 + complexity * 0.5 + Math.min(lineCount / 15, 4);

    const geometry = new THREE.BoxGeometry(width, height, depth);
    const material = new THREE.MeshPhongMaterial({
      color: this.colorScheme.function,
      emissive: this.colorScheme.function,
      emissiveIntensity: 0.3,
      shininess: 100,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = height / 2;
    mesh.userData.node = funcNode; // Enable click-to-code
    buildingGroup.add(mesh);

    // Add windows
    this.addWindows(buildingGroup, width, depth, height / 2, height);

    // Label
    const label = this.createLabel(
      funcNode.name || "Function",
      this.colorScheme.function,
    );
    label.position.set(0, height + 0.5, 0);
    buildingGroup.add(label);

    buildingGroup.userData.node = funcNode;
    this.cityGroup.add(buildingGroup);
    return buildingGroup;
  }

  /**
   * Public/protected methods a class inherits but doesn't write itself, walking up the
   * head-office chain. Constructors, private and abstract methods are not passed down.
   * Returned furthest ancestor first, so the oldest departments sit at the bottom.
   */
  getInheritedMethods(classNode) {
    const own = new Set(this.getMethodNames(classNode));
    const chain = [];
    let cur = this.getDirectParentClassNode(classNode);
    while (cur && cur !== classNode && chain.length < 8 && cur.type !== "interface" && !chain.includes(cur)) {
      chain.push(cur);
      cur = this.getDirectParentClassNode(cur);
    }
    const seen = new Set(own), byAncestor = [];
    chain.forEach((anc) => {
      const got = [];
      (anc.children || []).forEach((m) => {
        if (m.type !== "method" || !m.name || m.isConstructor || m.isAbstract || m.access === "private") return;
        if (seen.has(m.name)) return;
        seen.add(m.name);
        got.push({ method: m, from: anc.name });
      });
      byAncestor.push(got);
    });
    return byAncestor.reverse().flat().slice(0, 16);
  }

  addInheritedFloor(group, method, fromName, owner, width, depth, height, y, familyStyle) {
    const color = familyStyle?.accentColor?.getHex?.() ?? 0x60a5fa;
    const holder = new THREE.Group();
    holder.userData.isFloorGroup = true;
    holder.userData.inheritedFloorGroup = true;
    const geo = new THREE.BoxGeometry(width * 0.95, height, depth * 0.95);
    const floor = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({
      color, emissive: color, emissiveIntensity: 0.4, transparent: true, opacity: 0.4, depthWrite: false,
    }));
    floor.position.y = y + height / 2;
    Object.assign(floor.userData, { node: method, inheritedFloor: true, ownerClassName: owner.name, parentClassName: fromName, floorHeight: height });
    holder.add(floor);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color }));
    edges.position.y = floor.position.y;
    holder.add(edges);
    const label = this.createLabel(`${method.name}  · from ${fromName}`, color);
    label.position.set(0, y + height / 2 + 2.5, depth / 2 + 6.0);
    label.scale.set(3.5, 0.9, 1);
    holder.add(label);
    group.add(holder);
  }

  /** Each licence (interface) gets its own colour so a holder's door plate matches its plaque. */
  licenceColor(name) {
    const palette = ["#22d3ee", "#2dd4bf", "#38bdf8", "#a3e635", "#f472b6", "#fbbf24", "#c084fc"];
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return palette[h % palette.length];
  }

  licenceTexture(name, color, required) {
    const cv = document.createElement("canvas");
    cv.width = 768; cv.height = 512;
    const c = cv.getContext("2d");
    c.fillStyle = "#0b1220"; c.fillRect(0, 0, 768, 512);
    c.strokeStyle = color; c.lineWidth = 14; c.strokeRect(14, 14, 740, 484);
    c.textAlign = "center";
    c.fillStyle = color; c.font = "700 40px Arial";
    c.fillText("LICENCE", 384, 92);
    c.fillStyle = "#f8fafc"; c.font = "800 68px Arial";
    let t = name; while (c.measureText(t).width > 680 && t.length > 4) t = t.slice(0, -2) + "…";
    c.fillText(t, 384, 180);
    c.fillStyle = "#94a3b8"; c.font = "500 30px Arial";
    c.fillText(required.length ? "Holders must run:" : "No required departments", 384, 250);
    c.fillStyle = "#e2e8f0"; c.font = "600 34px Arial";
    required.slice(0, 4).forEach((r, i) => {
      let line = r + "()"; while (c.measureText(line).width > 660 && line.length > 4) line = line.slice(0, -2) + "…";
      c.fillText(line, 384, 304 + i * 46);
    });
    if (required.length > 4) { c.fillStyle = "#64748b"; c.font = "500 28px Arial"; c.fillText(`…and ${required.length - 4} more`, 384, 492 - 20); }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  buildLicencePlaque(group, node, width, depth) {
    const color = this.licenceColor(node.name);
    const required = (node.children || []).filter((m) => m.type === "method").map((m) => m.name);
    const pedH = 1.2, pw = Math.max(width * 1.1, 4.5), ph = pw * 0.66;
    // Stone pedestal
    const pedestal = new THREE.Mesh(
      new THREE.BoxGeometry(pw * 0.7, pedH, depth * 0.55),
      new THREE.MeshPhongMaterial({ color: 0x64748b, emissive: 0x1e293b, emissiveIntensity: 0.3 }),
    );
    pedestal.position.y = pedH / 2;
    pedestal.castShadow = true;
    pedestal.userData.node = node;
    group.add(pedestal);
    // The plaque itself: the licence text on both faces, coloured edges
    const tex = this.licenceTexture(node.name, color, required);
    const face = new THREE.MeshBasicMaterial({ map: tex });
    const edge = new THREE.MeshPhongMaterial({ color, emissive: color, emissiveIntensity: 0.5 });
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, 0.2), [edge, edge, edge, edge, face, face]);
    plaque.position.y = pedH + ph / 2 + 0.05;
    plaque.castShadow = true;
    plaque.userData.node = node;
    plaque.userData.licencePlaque = true;
    group.add(plaque);
    group.userData._totalHeight = pedH + ph;
    group.userData._width = pw;
    // Name sign above, like every other building
    const label = this.createLabel(`Licence: ${node.name}`, 0xffb347);
    label.position.set(0, pedH + ph + 2.5, 0);
    label.scale.set(8, 2, 1);
    group.add(label);
  }

  addLicencePlates(group, node, width, depth, baseHeight) {
    const list = node.implements || [];
    const pw = Math.min(1.8, (width * 0.9) / list.length), ph = Math.min(baseHeight * 0.75, pw * 0.42);
    list.forEach((name, i) => {
      const color = this.licenceColor(name);
      const cv = document.createElement("canvas"); cv.width = 384; cv.height = 160;
      const c = cv.getContext("2d");
      c.fillStyle = "#0b1220"; c.fillRect(0, 0, 384, 160);
      c.strokeStyle = color; c.lineWidth = 10; c.strokeRect(5, 5, 374, 150);
      c.textAlign = "center"; c.fillStyle = color; c.font = "700 30px Arial"; c.fillText("LICENCE", 192, 52);
      c.fillStyle = "#f8fafc"; c.font = "800 44px Arial";
      let t = name; while (c.measureText(t).width > 350 && t.length > 4) t = t.slice(0, -2) + "…";
      c.fillText(t, 192, 112);
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(pw * 0.92, ph), new THREE.MeshBasicMaterial({ map: tex }));
      plate.position.set((i - (list.length - 1) / 2) * pw, baseHeight / 2, depth / 2 + 0.04);
      plate.userData.licencePlate = true;
      plate.userData.licence = name;
      plate.userData.holder = node.name;
      plate.userData.node = node;
      group.add(plate);
    });
  }

  /** Construction scaffolding around a building: corner poles, a rail at every floor, cross-braces. */
  addScaffolding(buildingGroup, width, depth) {
    let top = 3;
    buildingGroup.traverse((o) => {
      if (o.userData?.isMainFloorMesh) top = Math.max(top, o.position.y + (o.userData.floorHeight || 0) / 2);
    });
    top += 0.6;
    const mat = new THREE.MeshLambertMaterial({ color: 0xfacc15, emissive: 0x6b5300 });
    const hx = width / 2 + 0.45, hz = depth / 2 + 0.45, t = 0.12;
    const scaffold = new THREE.Group();
    scaffold.userData.scaffolding = true;
    const bar = (len, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(t, len, t), mat);
      m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
      scaffold.add(m);
    };
    // Corner and mid poles
    for (const x of [-hx, 0, hx]) for (const z of [-hz, hz]) bar(top, x, top / 2, z);
    for (const z of [0]) for (const x of [-hx, hx]) bar(top, x, top / 2, z);
    // Horizontal rails every ~2.4 units
    for (let y = 1.2; y < top; y += 2.4) {
      bar(hx * 2, 0, y, hz, 0, 0, Math.PI / 2); bar(hx * 2, 0, y, -hz, 0, 0, Math.PI / 2);
      bar(hz * 2, hx, y, 0, Math.PI / 2); bar(hz * 2, -hx, y, 0, Math.PI / 2);
    }
    // Diagonal cross-braces on the front and back faces
    const step = 2.4, diag = Math.hypot(hx, step), ang = Math.atan2(hx, step);
    for (let y = 1.2; y + step <= top; y += step * 2) {
      for (const z of [hz, -hz]) {
        bar(diag, -hx / 2, y + step / 2, z, 0, 0, -ang);
        bar(diag, hx / 2, y + step / 2, z, 0, 0, ang);
      }
    }
    buildingGroup.add(scaffold);
  }

  addWindows(group, width, depth, yPosition, height, access = "public") {
    if (access === "private") return; // staff only: a closed back office, no windows
    getWindowTile();
    const glass = access === "protected" ? WINDOW_GLASS.protected : WINDOW_GLASS.public;
    const rows = Math.max(1, Math.floor(height / 2.4));
    // The floor box is 95% of the building footprint; sit the windows just outside it
    const hx = (width * 0.95) / 2 + 0.03, hz = (depth * 0.95) / 2 + 0.03;
    const faces = [
      { span: width, x: 0, z: hz, ry: 0 },
      { span: width, x: 0, z: -hz, ry: Math.PI },
      { span: depth, x: hx, z: 0, ry: Math.PI / 2 },
      { span: depth, x: -hx, z: 0, ry: -Math.PI / 2 },
    ];
    for (const f of faces) {
      const usable = f.span * 0.95;
      const cols = Math.max(1, Math.floor(usable / 1.5));
      // One plane per wall; its UVs repeat the window tile cols × rows times
      const geo = new THREE.PlaneGeometry(usable, height * 0.94);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * cols, uv.getY(i) * rows);
      const wall = new THREE.Mesh(geo, glass);
      wall.position.set(f.x, yPosition, f.z);
      wall.rotation.y = f.ry;
      wall.userData.windowGlass = access;
      group.add(wall);
    }
  }

  createLabel(text, color) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");

    // Increase canvas size for better text quality
    canvas.width = 512;
    canvas.height = 128;

    // Background for better visibility
    context.fillStyle = "rgba(0, 0, 0, 0.8)";
    context.fillRect(0, 0, canvas.width, canvas.height);

    // Text styling - larger and more visible
    const textColor = color
      ? `#${color.toString(16).padStart(6, "0")}`
      : "#ffffff";
    context.fillStyle = textColor;
    context.font = "bold 36px Arial";
    context.strokeStyle = "#000000";
    context.lineWidth = 2;
    context.textAlign = "center";
    context.textBaseline = "middle";

    // Handle multi-line text
    const lines = text.split("\n");
    const lineHeight = 45;
    const startY = (canvas.height - (lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, index) => {
      // Draw text with stroke for better visibility
      context.strokeText(line, canvas.width / 2, startY + index * lineHeight);
      context.fillText(line, canvas.width / 2, startY + index * lineHeight);
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const spriteMaterial = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.1,
    });
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.scale.set(8, 2, 1); // Larger scale for better visibility
    return sprite;
  }

  createPolymorphismLabel(text) {
    // Create a special label for polymorphism relationships
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");

    canvas.width = 512;
    canvas.height = 256; // Taller for multi-line

    // Orange background for polymorphism
    context.fillStyle = "rgba(255, 102, 0, 0.9)";
    context.fillRect(0, 0, canvas.width, canvas.height);

    // White border
    context.strokeStyle = "#ffffff";
    context.lineWidth = 4;
    context.strokeRect(0, 0, canvas.width, canvas.height);

    // Text styling
    context.fillStyle = "#ffffff";
    context.font = "bold 28px Arial";
    context.textAlign = "center";
    context.textBaseline = "middle";

    // Draw text lines
    const lines = text.split("\n");
    const lineHeight = 40;
    const startY = (canvas.height - (lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, index) => {
      // Highlight "OVERRIDES" in bigger font
      if (line === "OVERRIDES") {
        context.font = "bold 36px Arial";
        context.fillStyle = "#ffff00"; // Yellow
        context.fillText(line, canvas.width / 2, startY + index * lineHeight);
        context.font = "bold 28px Arial";
        context.fillStyle = "#ffffff";
      } else {
        context.fillText(line, canvas.width / 2, startY + index * lineHeight);
      }
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const spriteMaterial = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.scale.set(12, 6, 1); // Large label
    sprite.renderOrder = 1001; // Front of everything
    return sprite;
  }

  createGrid(gridSize = 100) {
    const normalizedGridSize = Math.max(40, Math.round(gridSize / 10) * 10);
    const gridHelper = new THREE.GridHelper(
      normalizedGridSize,
      normalizedGridSize / 5,
      0x555555,
      0x3a3a3a,
    );
    gridHelper.position.y = -0.1;
    this.cityGroup.add(gridHelper);

    // Add street markings
    const halfGrid = normalizedGridSize / 2;
    const markStep = Math.max(10, Math.round(normalizedGridSize / 8));
    for (let i = -halfGrid; i <= halfGrid; i += markStep) {
      const lineGeometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(i, 0.01, -halfGrid),
        new THREE.Vector3(i, 0.01, halfGrid),
      ]);
      const lineMaterial = new THREE.LineBasicMaterial({ color: 0x4a4a4a });
      const line = new THREE.Line(lineGeometry, lineMaterial);
      this.cityGroup.add(line);

      const lineGeometry2 = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-halfGrid, 0.01, i),
        new THREE.Vector3(halfGrid, 0.01, i),
      ]);
      const line2 = new THREE.Line(lineGeometry2, lineMaterial);
      this.cityGroup.add(line2);
    }
  }

  getColorScheme(name) {
    const schemes = {
      default: {
        class: 0x3b82f6,   // Blue - Classes (matches legend)
        function: 0x06b6d4, // Cyan - Functions
        method: 0xe5c000,   // Warm yellow - Methods (floors)
        variable: 0x95e1d3, // Light green - Variables
      },
      rainbow: {
        class: 0xff0000, // Bright Red
        function: 0xff8800, // Orange
        method: 0xffff00, // Yellow
        variable: 0x00ff00, // Green
      },
      monochrome: {
        class: 0xffffff, // White
        function: 0xcccccc, // Light Gray
        method: 0x999999, // Medium Gray
        variable: 0x666666, // Dark Gray
      },
      vibrant: {
        class: 0xe74c3c, // Bright Red - Classes
        function: 0x3498db, // Bright Blue - Functions
        method: 0xf39c12, // Bright Orange - Methods
        variable: 0x2ecc71, // Bright Green - Variables
      },
    };
    return schemes[name] || schemes.default;
  }

  createInheritanceConnections(_ast) {
    if (!this.inheritanceFamilies?.length) return;
    this.inheritanceFamilies.forEach(family => {
      if (family.members.length < 2) return;
      const familyStyle = this.getFamilyStyle(this.classFamilyMeta.get(family.root));
      const plinthColorHex = familyStyle
        ? familyStyle.primaryColor.clone().offsetHSL(0, -0.2, -0.18).getHex()
        : 0x334155;
      const memberPositions = [];
      family.members.forEach(member => {
        let found = null;
        this.cityGroup.children.forEach(child => {
          if (child.userData?.isBuilding && child.userData.node?.name === member.className) found = child;
        });
        if (found) memberPositions.push({ member, pos: found.position.clone() });
      });
      if (memberPositions.length < 2) return;
      let minX=Infinity, maxX=-Infinity, minZ=Infinity, maxZ=-Infinity;
      memberPositions.forEach(({pos}) => {
        const pad = 5.5;
        minX=Math.min(minX,pos.x-pad); maxX=Math.max(maxX,pos.x+pad);
        minZ=Math.min(minZ,pos.z-pad); maxZ=Math.max(maxZ,pos.z+pad);
      });
      const pw = maxX - minX;
      const pd = maxZ - minZ;
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const plinthH = 0.5;
      const plinthMesh = new THREE.Mesh(
        new THREE.BoxGeometry(pw, plinthH, pd),
        new THREE.MeshPhongMaterial({ color: plinthColorHex, emissive: plinthColorHex, emissiveIntensity: 0.07, shininess: 25, transparent: false, opacity: 1.0 })
      );
      plinthMesh.position.set(cx, -plinthH / 2 + 0.02, cz);
      plinthMesh.receiveShadow = true;
      plinthMesh.userData.inheritancePlinth = true;
      plinthMesh.userData.familyRoot = family.root;
      plinthMesh.userData.familyId = family.familyId;
      this.cityGroup.add(plinthMesh);
      memberPositions.forEach(({member, pos}) => {
        if (!member.parent) return;
        const parentEntry = memberPositions.find(m => m.member.className === member.parent);
        if (!parentEntry) return;
        const pPos = parentEntry.pos;
        const midX = (pos.x + pPos.x) / 2;
        const midZ = (pos.z + pPos.z) / 2;
        const dx = pos.x - pPos.x;
        const dz = pos.z - pPos.z;
        const len = Math.sqrt(dx * dx + dz * dz);
        const ridgeAngle = Math.atan2(dx, dz);
        const accentHex = familyStyle?.accentColor?.getHex() || 0x4f7fbf;
        const ridge = new THREE.Mesh(
          new THREE.BoxGeometry(0.55, 0.32, len),
          new THREE.MeshPhongMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 0.22 })
        );
        ridge.position.set(midX, 0.14, midZ);
        ridge.rotation.y = ridgeAngle;
        ridge.userData.inheritancePlinth = true;
        ridge.userData.inheritanceRidge = true;
        ridge.userData.childClass = member.className;
        ridge.userData.parentClass = member.parent;
        ridge.userData.familyRoot = family.root;
        this.cityGroup.add(ridge);
      });
      const primHex = familyStyle?.primaryColor?.getHex() || 0xaabbcc;
      const plaque = this.createLabel(family.root + ' family', primHex);
      plaque.position.set(cx, 0.85, maxZ + 1.5);
      plaque.scale.set(5, 1.1, 1);
      this.cityGroup.add(plaque);
    });
  }


  createPolymorphismConnections(_ast) {
    // Polymorphism arc lines disabled
  }

  clear() {
    while (this.cityGroup.children.length > 0) {
      this.cityGroup.remove(this.cityGroup.children[0]);
    }
  }
}
