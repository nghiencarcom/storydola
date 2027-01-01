/**
 * Reusable Blender .glb + socket manifest loader for 3d-doc-explainer Three.js scenes.
 *
 * Expects assets prepared by:
 *   blender --background --python .agents/skills/3d-doc-explainer/scripts/blender_prep_asset.py -- \
 *     --input model.blend --output model.glb --manifest model.manifest.json
 *
 * Usage inside scene ES module:
 *   import { loadGlbWithManifest } from "/scripts/doc3d/asset-loader.mjs";
 *   const mig = await loadGlbWithManifest("/assets/3d/mig21.glb", "/assets/3d/mig21.manifest.json");
 *   scene.add(mig.root);
 *   mig.attachToSocket("sock_exhaust_main", afterburnerMesh);
 */

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const loader = new GLTFLoader();

export async function loadGlbWithManifest(glbUrl, manifestUrl = "") {
  const gltf = await new Promise((resolve, reject) => {
    loader.load(glbUrl, resolve, undefined, reject);
  });

  let manifest = null;
  if (manifestUrl) {
    try {
      const res = await fetch(manifestUrl);
      if (res.ok) manifest = await res.json();
    } catch {
      // Optional manifest fallback
    }
  }

  const root = gltf.scene;
  const sockets = {};

  // Bind manifest socket coordinates first
  if (manifest?.sockets && typeof manifest.sockets === "object") {
    for (const [name, data] of Object.entries(manifest.sockets)) {
      const anchor = new THREE.Object3D();
      anchor.name = name;
      if (Array.isArray(data.position) && data.position.length === 3) {
        anchor.position.set(data.position[0], data.position[1], data.position[2]);
      }
      if (Array.isArray(data.rotationEuler) && data.rotationEuler.length === 3) {
        anchor.rotation.set(data.rotationEuler[0], data.rotationEuler[1], data.rotationEuler[2]);
      }
      root.add(anchor);
      sockets[name] = anchor;
    }
  }

  // Also capture any embedded sock_* nodes preserved directly inside the glTF tree
  root.traverse((obj) => {
    if (obj.name && obj.name.startsWith("sock_") && !sockets[obj.name]) {
      sockets[obj.name] = obj;
    }
  });

  const boundingBox = manifest?.boundingBox || (() => {
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      size: [size.x, size.y, size.z],
    };
  })();

  return {
    root,
    gltf,
    manifest,
    sockets,
    boundingBox,
    attachToSocket(socketName, childObject) {
      const anchor = sockets[socketName];
      if (!anchor) {
        console.warn(`[asset-loader] Socket "${socketName}" not found on ${glbUrl}; attaching to root.`);
        root.add(childObject);
        return false;
      }
      anchor.add(childObject);
      return true;
    },
  };
}
