#!/usr/bin/env node
/**
 * Generate built-in multi-part glTF 2.0 (.glb) 3D models + socket manifests
 * into assets/3d/ without requiring Blender or a browser.
 *
 * Usage: node scripts/doc3d/generate-builtin-glbs.mjs
 */

import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";

const OUT_DIR = path.resolve(process.cwd(), "assets", "3d");
fs.mkdirSync(OUT_DIR, { recursive: true });

function padTo4(len) {
  return (4 - (len % 4)) % 4;
}

function colorToLinear(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

function makeMat(hex, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: hex,
    roughness: opts.roughness ?? 0.45,
    metalness: opts.metalness ?? 0.35,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? (opts.emissive ? 1.0 : 0.0),
    transparent: Boolean(opts.transparent),
    opacity: opts.opacity ?? 1.0,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function exportGroupToGlb(group, outGlbPath, outManifestPath, meta = {}) {
  group.updateMatrixWorld(true);

  const binChunks = [];
  let binOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const matIndexMap = new Map();
  const meshes = [];
  const nodes = [];
  const rootChildren = [];
  const sockets = {};

  function appendBuffer(typedArray, target) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = padTo4(binOffset);
    if (pad > 0) {
      binChunks.push(Buffer.alloc(pad, 0));
      binOffset += pad;
    }
    const byteOffset = binOffset;
    binChunks.push(raw);
    binOffset += raw.byteLength;
    const bvIdx = bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: raw.byteLength };
    if (target) bv.target = target;
    bufferViews.push(bv);
    return bvIdx;
  }

  function registerMaterial(mat) {
    if (matIndexMap.has(mat.uuid)) return matIndexMap.get(mat.uuid);
    const idx = materials.length;
    const baseColor = colorToLinear(mat.color ? mat.color.getHex() : 0xffffff);
    const alpha = typeof mat.opacity === "number" ? mat.opacity : 1.0;
    const gltfMat = {
      name: mat.name || `mat_${idx}`,
      pbrMetallicRoughness: {
        baseColorFactor: [baseColor[0], baseColor[1], baseColor[2], alpha],
        metallicFactor: typeof mat.metalness === "number" ? mat.metalness : 0.2,
        roughnessFactor: typeof mat.roughness === "number" ? mat.roughness : 0.6,
      },
    };
    if (mat.emissive && mat.emissive.getHex() !== 0 && (mat.emissiveIntensity ?? 0) > 0) {
      const em = colorToLinear(mat.emissive.getHex());
      const ei = Math.min(1, mat.emissiveIntensity ?? 1);
      gltfMat.emissiveFactor = [em[0] * ei, em[1] * ei, em[2] * ei];
    }
    if (mat.transparent && alpha < 0.999) {
      gltfMat.alphaMode = "BLEND";
    }
    if (mat.side === THREE.DoubleSide) {
      gltfMat.doubleSided = true;
    }
    materials.push(gltfMat);
    matIndexMap.set(mat.uuid, idx);
    return idx;
  }

  function visitNode(obj, parentChildrenArr) {
    const node = { name: obj.name || "node" };
    const t = obj.position;
    const q = obj.quaternion;
    const s = obj.scale;
    if (t.x !== 0 || t.y !== 0 || t.z !== 0) node.translation = [t.x, t.y, t.z];
    if (q.x !== 0 || q.y !== 0 || q.z !== 0 || q.w !== 1) node.rotation = [q.x, q.y, q.z, q.w];
    if (s.x !== 1 || s.y !== 1 || s.z !== 1) node.scale = [s.x, s.y, s.z];

    if (obj.name && obj.name.startsWith("sock_")) {
      const wp = new THREE.Vector3();
      const wq = new THREE.Quaternion();
      obj.getWorldPosition(wp);
      obj.getWorldQuaternion(wq);
      const eu = new THREE.Euler().setFromQuaternion(wq);
      sockets[obj.name] = {
        position: [Number(wp.x.toFixed(4)), Number(wp.y.toFixed(4)), Number(wp.z.toFixed(4))],
        rotationEuler: [Number(eu.x.toFixed(4)), Number(eu.y.toFixed(4)), Number(eu.z.toFixed(4))],
      };
    }

    if (obj.isMesh && obj.geometry) {
      const geo = obj.geometry;
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const posAttr = geo.attributes.position;
      const normAttr = geo.attributes.normal;
      const posArr = new Float32Array(posAttr.array);
      const normArr = new Float32Array(normAttr.array);

      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < posArr.length; i += 3) {
        if (posArr[i] < minX) minX = posArr[i];
        if (posArr[i + 1] < minY) minY = posArr[i + 1];
        if (posArr[i + 2] < minZ) minZ = posArr[i + 2];
        if (posArr[i] > maxX) maxX = posArr[i];
        if (posArr[i + 1] > maxY) maxY = posArr[i + 1];
        if (posArr[i + 2] > maxZ) maxZ = posArr[i + 2];
      }

      const posBv = appendBuffer(posArr, 34962); // ARRAY_BUFFER
      const posAcc = accessors.length;
      accessors.push({
        bufferView: posBv,
        componentType: 5126, // FLOAT
        count: posAttr.count,
        type: "VEC3",
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      });

      const normBv = appendBuffer(normArr, 34962);
      const normAcc = accessors.length;
      accessors.push({
        bufferView: normBv,
        componentType: 5126,
        count: normAttr.count,
        type: "VEC3",
      });

      const prim = {
        attributes: { POSITION: posAcc, NORMAL: normAcc },
        material: registerMaterial(Array.isArray(obj.material) ? obj.material[0] : obj.material),
      };

      if (geo.index) {
        const useU32 = posAttr.count > 65535;
        const idxArr = useU32 ? new Uint32Array(geo.index.array) : new Uint16Array(geo.index.array);
        const idxBv = appendBuffer(idxArr, 34963); // ELEMENT_ARRAY_BUFFER
        const idxAcc = accessors.length;
        accessors.push({
          bufferView: idxBv,
          componentType: useU32 ? 5125 : 5123,
          count: idxArr.length,
          type: "SCALAR",
        });
        prim.indices = idxAcc;
      }

      const meshIdx = meshes.length;
      meshes.push({ name: obj.name || `mesh_${meshIdx}`, primitives: [prim] });
      node.mesh = meshIdx;
    }

    const nodeIdx = nodes.length;
    nodes.push(node);
    parentChildrenArr.push(nodeIdx);

    if (obj.children && obj.children.length > 0) {
      node.children = [];
      for (const child of obj.children) {
        visitNode(child, node.children);
      }
      if (node.children.length === 0) delete node.children;
    }
  }

  for (const child of group.children) {
    visitNode(child, rootChildren);
  }

  // Pad BIN chunk to 4 bytes
  const binPad = padTo4(binOffset);
  if (binPad > 0) {
    binChunks.push(Buffer.alloc(binPad, 0));
    binOffset += binPad;
  }
  const binBuf = Buffer.concat(binChunks);

  const gltf = {
    asset: { version: "2.0", generator: "StoryAI doc3d generate-builtin-glbs.mjs" },
    scene: 0,
    scenes: [{ name: group.name || "Scene", nodes: rootChildren }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.byteLength }],
  };

  let jsonStr = JSON.stringify(gltf);
  const jsonBufRaw = Buffer.from(jsonStr, "utf8");
  const jsonPad = padTo4(jsonBufRaw.byteLength);
  const jsonBuf = jsonPad > 0 ? Buffer.concat([jsonBufRaw, Buffer.alloc(jsonPad, 0x20)]) : jsonBufRaw;

  const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + binBuf.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // JSON

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // BIN\0

  fs.writeFileSync(outGlbPath, Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]));

  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  box.getSize(size);
  const manifest = {
    name: group.name,
    ...meta,
    sockets,
    boundingBox: {
      min: [Number(box.min.x.toFixed(4)), Number(box.min.y.toFixed(4)), Number(box.min.z.toFixed(4))],
      max: [Number(box.max.x.toFixed(4)), Number(box.max.y.toFixed(4)), Number(box.max.z.toFixed(4))],
      size: [Number(size.x.toFixed(4)), Number(size.y.toFixed(4)), Number(size.z.toFixed(4))],
    },
  };
  fs.writeFileSync(outManifestPath, JSON.stringify(manifest, null, 2));
}

function addSocket(parent, name, x, y, z) {
  const s = new THREE.Object3D();
  s.name = name;
  s.position.set(x, y, z);
  parent.add(s);
  return s;
}

function extrudeTriangle(points, depth, material) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.018, bevelSegments: 1 });
  geo.translate(0, 0, -depth / 2);
  return new THREE.Mesh(geo, material);
}

// 1. Stylized MiG-21 delta-wing interceptor (facing -Z)
function buildMig21() {
  const g = new THREE.Group();
  g.name = "mig21_jet";

  const matHull = makeMat(0xcfd6dc, { roughness: 0.34, metalness: 0.72 });
  const matDark = makeMat(0x2a313a, { roughness: 0.42, metalness: 0.85 });
  const matCanopy = makeMat(0x1f3d56, { roughness: 0.14, metalness: 0.65, transparent: true, opacity: 0.88 });
  const matAccent = makeMat(0xc92a2a, { roughness: 0.38, metalness: 0.25 });
  const matMissile = makeMat(0xe9ecef, { roughness: 0.35, metalness: 0.35 });
  const matGold = makeMat(0xf5c451, { roughness: 0.25, metalness: 0.8 });

  // Main cylindrical fuselage along Z
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.50, 5.8, 24), matHull);
  fuse.rotation.x = Math.PI / 2;
  g.add(fuse);

  // Tapered forward intake ring & nose shock cone
  const intakeRing = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.9, 24), matHull);
  intakeRing.rotation.x = Math.PI / 2;
  intakeRing.position.set(0, 0, -3.25);
  g.add(intakeRing);

  const shockCone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.95, 20), matDark);
  shockCone.rotation.x = -Math.PI / 2;
  shockCone.position.set(0, 0, -3.55);
  g.add(shockCone);

  // Rear fuselage taper + exhaust nozzle
  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.36, 1.35, 24), matHull);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.set(0, 0, 3.45);
  g.add(tailCone);

  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.28, 0.55, 20), matDark);
  nozzle.rotation.x = Math.PI / 2;
  nozzle.position.set(0, 0, 4.2);
  g.add(nozzle);

  // Dorsal avionics spine
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 4.2), matHull);
  spine.position.set(0, 0.45, 0.9);
  g.add(spine);

  // Tinted bubble canopy
  const canopy = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.25, 8, 18), matCanopy);
  canopy.rotation.x = Math.PI / 2;
  canopy.position.set(0, 0.44, -1.25);
  g.add(canopy);

  // Subtle crimson cockpit trim / frame
  const canopyFrame = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.03, 8, 20), matDark);
  canopyFrame.position.set(0, 0.42, -1.2);
  g.add(canopyFrame);

  // Swept delta wings (extruded in XY then rotated flat into XZ)
  const wingL = extrudeTriangle([[0.32, -1.6], [2.85, 1.15], [2.85, 1.55], [0.32, 1.8]], 0.08, matHull);
  wingL.rotation.x = Math.PI / 2;
  wingL.position.set(0, -0.05, 0.1);
  g.add(wingL);

  const wingR = extrudeTriangle([[-0.32, -1.6], [-2.85, 1.15], [-2.85, 1.55], [-0.32, 1.8]], 0.08, matHull);
  wingR.rotation.x = Math.PI / 2;
  wingR.position.set(0, -0.05, 0.1);
  g.add(wingR);

  // Horizontal stabilizers
  const stabL = extrudeTriangle([[0.32, 2.3], [1.45, 3.25], [1.45, 3.65], [0.32, 3.6]], 0.06, matHull);
  stabL.rotation.x = Math.PI / 2;
  stabL.position.set(0, -0.02, 0);
  g.add(stabL);

  const stabR = extrudeTriangle([[-0.32, 2.3], [-1.45, 3.25], [-1.45, 3.65], [-0.32, 3.6]], 0.06, matHull);
  stabR.rotation.x = Math.PI / 2;
  stabR.position.set(0, -0.02, 0);
  g.add(stabR);

  // Tall swept vertical tail fin
  const fin = extrudeTriangle([[1.1, 0.35], [3.65, 0.32], [3.95, 1.75], [3.2, 1.8]], 0.08, matHull);
  fin.rotation.y = Math.PI / 2;
  g.add(fin);

  // Ventral fin under rear fuselage
  const vFin = extrudeTriangle([[1.8, -0.4], [3.5, -0.34], [3.6, -0.82], [2.2, -0.8]], 0.05, matDark);
  vFin.rotation.y = Math.PI / 2;
  g.add(vFin);

  // Red air force markings / roundel discs on wings & nose stripe
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.428, 0.434, 0.28, 24), matAccent);
  stripe.rotation.x = Math.PI / 2;
  stripe.position.set(0, 0, -2.1);
  g.add(stripe);

  const roundelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.03, 18);
  const roundelL = new THREE.Mesh(roundelGeo, matAccent);
  roundelL.position.set(1.72, 0.03, 0.92);
  g.add(roundelL);
  const roundelR = new THREE.Mesh(roundelGeo, matAccent);
  roundelR.position.set(-1.72, 0.03, 0.92);
  g.add(roundelR);
  const starDotL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 10), matGold);
  starDotL.position.set(1.72, 0.035, 0.92);
  g.add(starDotL);
  const starDotR = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 10), matGold);
  starDotR.position.set(-1.72, 0.035, 0.92);
  g.add(starDotR);

  // Underwing missiles (pylon + body + tip)
  for (const side of [-1, 1]) {
    const x = side * 1.65;
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.9), matDark);
    pylon.position.set(x, -0.22, 0.72);
    g.add(pylon);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 1.55, 12), matMissile);
    body.rotation.x = Math.PI / 2;
    body.position.set(x, -0.38, 0.55);
    g.add(body);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.34, 12), matAccent);
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(x, -0.38, -0.38);
    g.add(tip);
  }

  // Sockets
  addSocket(g, "sock_exhaust_main", 0, 0, 4.48);
  addSocket(g, "sock_cockpit", 0, 0.58, -1.25);
  addSocket(g, "sock_wing_l", 2.85, -0.05, 1.35);
  addSocket(g, "sock_wing_r", -2.85, -0.05, 1.35);
  addSocket(g, "sock_nose", 0, 0, -4.02);

  return g;
}

// 2. Vietnamese heritage Ngọ Môn / pagoda gate
function buildCitadelGate() {
  const g = new THREE.Group();
  g.name = "citadel_gate";

  const matStone = makeMat(0x8e867a, { roughness: 0.85, metalness: 0.05 });
  const matDarkStone = makeMat(0x4b4640, { roughness: 0.9, metalness: 0.05 });
  const matWood = makeMat(0x9e2a23, { roughness: 0.52, metalness: 0.12 });
  const matGoldRoof = makeMat(0xd49c33, { roughness: 0.35, metalness: 0.45 });
  const matJade = makeMat(0x2d6a6a, { roughness: 0.42, metalness: 0.25 });

  // Stepped stone foundation platform
  const base = new THREE.Mesh(new THREE.BoxGeometry(7.6, 2.0, 3.2), matStone);
  base.position.set(0, 1.0, 0);
  g.add(base);

  const parapet = new THREE.Mesh(new THREE.BoxGeometry(7.9, 0.32, 3.5), matDarkStone);
  parapet.position.set(0, 2.05, 0);
  g.add(parapet);

  // Three dark recessed arched portals
  for (const px of [-2.05, 0, 2.05]) {
    const h = px === 0 ? 1.45 : 1.15;
    const w = px === 0 ? 1.18 : 0.88;
    const portal = new THREE.Mesh(new THREE.BoxGeometry(w, h, 3.3), makeMat(0x161214, { roughness: 0.95 }));
    portal.position.set(px, h * 0.5, 0);
    g.add(portal);
    const arch = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.5, w * 0.5, 3.3, 18), makeMat(0x161214, { roughness: 0.95 }));
    arch.rotation.x = Math.PI / 2;
    arch.position.set(px, h, 0);
    g.add(arch);
  }

  // Upper pavilion timber columns
  for (let i = -2; i <= 2; i += 1) {
    for (const z of [-0.95, 0.95]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.8, 12), matWood);
      col.position.set(i * 1.15, 3.05, z);
      g.add(col);
    }
  }

  // Pavilion core hall
  const hall = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.65, 1.7), matWood);
  hall.position.set(0, 3.0, 0);
  g.add(hall);

  // Double-tier sweeping golden roof
  const roofLower = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.35, 3.4), matGoldRoof);
  roofLower.position.set(0, 4.05, 0);
  g.add(roofLower);

  const roofMid = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.15, 4), matGoldRoof);
  roofMid.rotation.y = Math.PI / 4;
  roofMid.scale.set(1.5, 1, 0.78);
  roofMid.position.set(0, 4.65, 0);
  g.add(roofMid);

  const upperTier = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.78, 1.35), matJade);
  upperTier.position.set(0, 5.15, 0);
  g.add(upperTier);

  const roofTop = new THREE.Mesh(new THREE.ConeGeometry(2.15, 0.95, 4), matGoldRoof);
  roofTop.rotation.y = Math.PI / 4;
  roofTop.scale.set(1.38, 1, 0.76);
  roofTop.position.set(0, 5.9, 0);
  g.add(roofTop);

  // Ridge finials
  for (const x of [-1.2, 1.2]) {
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.45, 8), matGoldRoof);
    fin.position.set(x, 6.25, 0);
    g.add(fin);
  }

  addSocket(g, "sock_lantern_l", -2.95, 3.7, 1.35);
  addSocket(g, "sock_lantern_r", 2.95, 3.7, 1.35);
  addSocket(g, "sock_roof_peak", 0, 6.5, 0);
  return g;
}

// 3. Multi-stage aerospace rocket / orbiter
function buildRocketOrbiter() {
  const g = new THREE.Group();
  g.name = "rocket_orbiter";

  const matWhite = makeMat(0xedf2f7, { roughness: 0.32, metalness: 0.35 });
  const matDark = makeMat(0x1f2937, { roughness: 0.42, metalness: 0.8 });
  const matOrange = makeMat(0xe05d26, { roughness: 0.45, metalness: 0.25 });
  const matBlue = makeMat(0x2563eb, { roughness: 0.25, metalness: 0.75 });

  // Core stage
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 4.6, 24), matWhite);
  core.position.set(0, 0, 0);
  g.add(core);

  // Interstage band
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.63, 0.63, 0.55, 24), matDark);
  band.position.set(0, 1.7, 0);
  g.add(band);

  // Payload fairing
  const fairing = new THREE.Mesh(new THREE.ConeGeometry(0.68, 1.9, 24), matWhite);
  fairing.position.set(0, 3.25, 0);
  g.add(fairing);

  // 4 side boosters + tail fins
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    const bx = Math.cos(a) * 0.92;
    const bz = Math.sin(a) * 0.92;
    const booster = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 2.8, 16), matOrange);
    booster.position.set(bx, -0.9, bz);
    g.add(booster);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.55, 16), matWhite);
    nose.position.set(bx, 0.78, bz);
    g.add(nose);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.35, 14), matDark);
    nozzle.position.set(bx, -2.45, bz);
    g.add(nozzle);
  }

  // Main engine bell
  const mainBell = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 0.72, 20), matDark);
  mainBell.position.set(0, -2.65, 0);
  g.add(mainBell);

  // Solar panel wings
  const panelGeo = new THREE.BoxGeometry(1.5, 0.05, 0.65);
  const pL = new THREE.Mesh(panelGeo, matBlue);
  pL.position.set(1.38, 1.25, 0);
  g.add(pL);
  const pR = new THREE.Mesh(panelGeo, matBlue);
  pR.position.set(-1.38, 1.25, 0);
  g.add(pR);

  addSocket(g, "sock_exhaust_main", 0, -3.05, 0);
  addSocket(g, "sock_payload", 0, 4.2, 0);
  return g;
}

const assets = [
  {
    id: "mig21_jet",
    labelVi: "Tiêm kích MiG-21 (Phân tích không chiến)",
    labelEn: "MiG-21 Interceptor (Aerial Combat)",
    keywords: ["mig", "may bay", "khong chien", "pham tuan", "b52", "b-52", "f4", "f-4", "chien tranh", "phi cong", "jet", "aircraft", "plane", "fighter", "1972"],
    builder: buildMig21,
  },
  {
    id: "citadel_gate",
    labelVi: "Cổng Hoàng Thành / Ngọ Môn (Di sản)",
    labelEn: "Imperial Citadel Gate (Heritage)",
    keywords: ["hue", "tet", "di san", "hoang thanh", "ngo mon", "co do", "chua", "den", "lich su", "citadel", "heritage", "temple", "pagoda", "viet nam"],
    builder: buildCitadelGate,
  },
  {
    id: "rocket_orbiter",
    labelVi: "Tên lửa & Tàu vũ trụ (Khoa học)",
    labelEn: "Rocket & Orbiter (Science / Space)",
    keywords: ["ten lua", "vu tru", "khong gian", "mat trang", "sao hoa", "rocket", "space", "orbit", "satellite", "nasa", "science", "khoa hoc"],
    builder: buildRocketOrbiter,
  },
];

const catalog = [];
for (const entry of assets) {
  const glbPath = path.join(OUT_DIR, `${entry.id}.glb`);
  const manifestPath = path.join(OUT_DIR, `${entry.id}.manifest.json`);
  const group = entry.builder();
  exportGroupToGlb(group, glbPath, manifestPath, {
    id: entry.id,
    labelVi: entry.labelVi,
    labelEn: entry.labelEn,
  });
  const stat = fs.statSync(glbPath);
  catalog.push({
    id: entry.id,
    labelVi: entry.labelVi,
    labelEn: entry.labelEn,
    glb: `assets/3d/${entry.id}.glb`,
    manifest: `assets/3d/${entry.id}.manifest.json`,
    keywords: entry.keywords,
    sizeBytes: stat.size,
  });
  console.log(`[GLB] ${entry.id}.glb (${stat.size} bytes)`);
}

fs.writeFileSync(path.join(OUT_DIR, "catalog.json"), JSON.stringify({ items: catalog }, null, 2));
console.log(`[GLB] Wrote assets/3d/catalog.json (${catalog.length} models)`);
