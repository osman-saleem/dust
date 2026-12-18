import * as THREE from 'three';

// Dust's two authored firearm models are self-contained binary glTF files.
// This small loader reads the exact vertex, normal, UV, tangent, material and
// texture data from those files. No network CDN, build step or runtime package
// is needed. Geometry/materials are loaded once; each held/dropped copy shares
// the immutable geometry and textures while getting its own Object3D nodes.

export const GUN_MODEL_FILES = Object.freeze({ rifle: './rifle.glb', uzi: './uzi.glb' });

const COMPONENTS = {
  SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16,
};
const ARRAY_TYPES = {
  5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array,
  5125: Uint32Array, 5126: Float32Array,
};
const WRAPS = { 33071: THREE.ClampToEdgeWrapping, 33648: THREE.MirroredRepeatWrapping, 10497: THREE.RepeatWrapping };
const FILTERS = { 9728: THREE.NearestFilter, 9729: THREE.LinearFilter, 9984: THREE.NearestMipmapNearestFilter,
  9985: THREE.LinearMipmapNearestFilter, 9986: THREE.NearestMipmapLinearFilter, 9987: THREE.LinearMipmapLinearFilter };

function linearRGB(factor, fallback = [1, 1, 1]) {
  const f = Array.isArray(factor) && factor.length >= 3 ? factor : fallback;
  return new THREE.Color().setRGB(f[0], f[1], f[2], THREE.LinearSRGBColorSpace);
}

function readGlb(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const magic = String.fromCharCode(...new Uint8Array(arrayBuffer, 0, 4));
  if (magic !== 'glTF' || view.getUint32(4, true) !== 2) throw new Error('Gun model is not binary glTF 2.0');
  let offset = 12, json = null, bin = null;
  while (offset + 8 <= view.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, start, length)));
    else if (type === 0x004e4942) bin = arrayBuffer.slice(start, start + length);
    offset = start + length;
  }
  if (!json || !bin) throw new Error('Gun model is missing its JSON or binary chunk');
  return { json, bin };
}

async function loadOne(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load gun model ' + url + ' (' + response.status + ')');
  const { json, bin } = readGlb(await response.arrayBuffer());

  function accessorData(index) {
    const a = json.accessors[index];
    const n = COMPONENTS[a.type];
    const Type = ARRAY_TYPES[a.componentType];
    if (!n || !Type) throw new Error('Unsupported glTF accessor ' + a.type + '/' + a.componentType);
    const bv = json.bufferViews[a.bufferView];
    const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const packedBytes = a.count * n * Type.BYTES_PER_ELEMENT;
    if (bv.byteStride && bv.byteStride !== n * Type.BYTES_PER_ELEMENT) {
      // Interleaved attributes are copied into tightly packed buffers.
      const out = new Type(a.count * n);
      const dv = new DataView(bin);
      const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
      for (let i = 0; i < a.count; i++) {
        for (let c = 0; c < n; c++) {
          const at = start + i * bv.byteStride + c * Type.BYTES_PER_ELEMENT;
          // All attributes used by the supplied models are float32; this also
          // handles the integer index/weight component types for completeness.
          if (a.componentType === 5126) out[i * n + c] = dv.getFloat32(at, little);
          else if (a.componentType === 5123) out[i * n + c] = dv.getUint16(at, little);
          else if (a.componentType === 5125) out[i * n + c] = dv.getUint32(at, little);
          else if (a.componentType === 5121) out[i * n + c] = dv.getUint8(at);
        }
      }
      return { a, n, data: out };
    }
    if (start % Type.BYTES_PER_ELEMENT !== 0) {
      // Copy only unaligned tiny edge cases; normal GLB layouts are aligned.
      const bytes = new Uint8Array(bin, start, packedBytes);
      return { a, n, data: new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + packedBytes)) };
    }
    return { a, n, data: new Type(bin, start, a.count * n) };
  }

  const textureCache = new Map();
  async function textureAt(index) {
    if (textureCache.has(index)) return textureCache.get(index);
    const pending = (async () => {
      const entry = json.textures[index];
      const img = json.images[entry.source];
      if (img.bufferView === undefined) throw new Error('External gun textures are not supported');
      const bv = json.bufferViews[img.bufferView];
      const blob = new Blob([new Uint8Array(bin, bv.byteOffset || 0, bv.byteLength)], { type: img.mimeType || 'image/png' });
      const objectUrl = URL.createObjectURL(blob);
      try {
        const tex = await new THREE.TextureLoader().loadAsync(objectUrl);
        tex.name = img.name || ('gun-texture-' + index);
        tex.flipY = false; // glTF UV origin is the top-left corner.
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = WRAPS[json.samplers[entry.sampler]?.wrapS] || THREE.RepeatWrapping;
        tex.wrapT = WRAPS[json.samplers[entry.sampler]?.wrapT] || THREE.RepeatWrapping;
        tex.magFilter = FILTERS[json.samplers[entry.sampler]?.magFilter] || THREE.LinearFilter;
        tex.minFilter = FILTERS[json.samplers[entry.sampler]?.minFilter] || THREE.LinearMipmapLinearFilter;
        tex.needsUpdate = true;
        return tex;
      } finally { URL.revokeObjectURL(objectUrl); }
    })();
    textureCache.set(index, pending);
    return pending;
  }

  // Load images concurrently; material construction waits for the small atlas.
  const textures = await Promise.all((json.textures || []).map((_, i) => textureAt(i)));
  const materials = [];
  const envTargets = [];
  for (const m of json.materials || []) {
    const pbr = m.pbrMetallicRoughness || {};
    const ext = m.extensions || {};
    const mat = new THREE.MeshPhysicalMaterial();
    mat.name = m.name || 'gun-material';
    mat.color.copy(linearRGB(pbr.baseColorFactor));
    mat.metalness = pbr.metallicFactor === undefined ? 1 : pbr.metallicFactor;
    mat.roughness = pbr.roughnessFactor === undefined ? 1 : pbr.roughnessFactor;
    mat.emissive.copy(linearRGB(m.emissiveFactor, [0, 0, 0]));
    mat.emissiveIntensity = ext.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const alpha = Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor[3] : 1;
    mat.opacity = alpha;
    if (alpha < 1 || m.alphaMode === 'BLEND') { mat.transparent = true; mat.depthWrite = false; }
    if (m.alphaMode === 'MASK') { mat.alphaTest = m.alphaCutoff ?? 0.5; mat.transparent = false; }
    mat.side = m.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    if (pbr.baseColorTexture) {
      mat.map = textures[pbr.baseColorTexture.index];
      if (pbr.baseColorTexture.texCoord === undefined) mat.map.channel = 0;
    }
    if (pbr.metallicRoughnessTexture) {
      // The supplied assets do not use this slot, but honouring it keeps the
      // loader faithful if the authored GLBs gain packed ORM maps later.
      mat.metalnessMap = textures[pbr.metallicRoughnessTexture.index];
      mat.roughnessMap = mat.metalnessMap;
    }
    if (m.normalTexture) mat.normalMap = textures[m.normalTexture.index];
    if (m.occlusionTexture) mat.aoMap = textures[m.occlusionTexture.index];
    if (m.emissiveTexture) mat.emissiveMap = textures[m.emissiveTexture.index];
    const cc = ext.KHR_materials_clearcoat;
    if (cc) { mat.clearcoat = cc.clearcoatFactor ?? 0; mat.clearcoatRoughness = cc.clearcoatRoughnessFactor ?? 0; }
    const sheen = ext.KHR_materials_sheen;
    if (sheen) {
      mat.sheen = 1;
      mat.sheenColor.copy(linearRGB(sheen.sheenColorFactor, [0, 0, 0]));
      mat.sheenRoughness = sheen.sheenRoughnessFactor ?? 0.5;
    }
    // Keep authored colours visible at night as well as in daylight; these
    // materials belong only to the firearms and never alter world materials.
    mat.userData.isGunMaterial = true;
    materials.push(mat);
    envTargets.push(mat);
  }

  const geometryCache = new Map();
  function geometryAt(meshIndex, prim) {
    const key = meshIndex + ':' + (json.meshes[meshIndex].primitives.indexOf(prim));
    if (geometryCache.has(key)) return geometryCache.get(key);
    const g = new THREE.BufferGeometry();
    const pos = accessorData(prim.attributes.POSITION);
    g.setAttribute('position', new THREE.BufferAttribute(pos.data, 3, !!pos.a.normalized));
    if (prim.attributes.NORMAL !== undefined) {
      const n = accessorData(prim.attributes.NORMAL);
      g.setAttribute('normal', new THREE.BufferAttribute(n.data, 3, !!n.a.normalized));
    } else g.computeVertexNormals();
    if (prim.attributes.TEXCOORD_0 !== undefined) {
      const uv = accessorData(prim.attributes.TEXCOORD_0);
      g.setAttribute('uv', new THREE.BufferAttribute(uv.data, 2, !!uv.a.normalized));
    }
    if (prim.attributes.TANGENT !== undefined) {
      const t = accessorData(prim.attributes.TANGENT);
      g.setAttribute('tangent', new THREE.BufferAttribute(t.data, 4, !!t.a.normalized));
    }
    if (prim.indices !== undefined) {
      const ids = accessorData(prim.indices);
      g.setIndex(new THREE.BufferAttribute(ids.data, 1));
    }
    if (pos.a.min && pos.a.max) {
      g.boundingBox = new THREE.Box3(new THREE.Vector3().fromArray(pos.a.min), new THREE.Vector3().fromArray(pos.a.max));
      g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    } else g.computeBoundingSphere();
    // Dust's materials are all opaque; bound the raycast work for later tools.
    g.userData.gltfMesh = json.meshes[meshIndex].name;
    geometryCache.set(key, g);
    return g;
  }

  function nodeAt(index) {
    const def = json.nodes[index];
    let obj;
    if (def.mesh !== undefined) {
      const mesh = json.meshes[def.mesh];
      obj = new THREE.Group(); // one node may have several primitives
      obj.name = def.name || mesh.name || ('gun-node-' + index);
      mesh.primitives.forEach((prim, pi) => {
        const mat = materials[prim.material ?? 0];
        const piece = new THREE.Mesh(geometryAt(def.mesh, prim), mat);
        piece.name = obj.name + (mesh.primitives.length > 1 ? ':part' + pi : '');
        piece.userData.vmDepthTest = true;
        piece.userData.vmOrder = 0;
        piece.userData.gunPart = def.name || mesh.name || '';
        obj.add(piece);
      });
    } else obj = new THREE.Group();
    if (def.children) for (const child of def.children) obj.add(nodeAt(child));
    if (def.matrix) {
      const m = new THREE.Matrix4().fromArray(def.matrix);
      m.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    return obj;
  }

  const template = new THREE.Group();
  template.name = 'gun-' + url.replace(/^.*\//, '').replace(/\.glb$/, '');
  const scene = json.scenes[json.scene || 0];
  for (const index of scene.nodes || []) template.add(nodeAt(index));
  template.updateMatrixWorld(true);
  // Native asset-space bounds, computed from the real transformed vertices.
  const bounds = new THREE.Box3().setFromObject(template);
  // Muzzle/ejection sockets are derived from authored named parts rather than
  // hard-coded in gameplay code. They are kept in asset-root coordinates.
  const sockets = {};
  for (const obj of template.getObjectsByProperty('isMesh', true)) {
    const n = obj.userData.gunPart || '';
    if (/Muzzle(Lip|Cap)$/.test(n) && !sockets.muzzle) {
      obj.geometry.computeBoundingBox();
      const center = obj.geometry.boundingBox.getCenter(new THREE.Vector3());
      obj.updateMatrixWorld(true);
      sockets.muzzle = center.applyMatrix4(obj.matrixWorld);
      sockets.muzzleName = obj.name;
    }
  }
  if (!sockets.muzzle) sockets.muzzle = new THREE.Vector3(bounds.max.x, 0, 0);
  return { id: url.replace(/^.*\//, '').replace(/\.glb$/, ''), template, materials, textures, bounds, sockets };
}

let library = null;

// Load both assets once. Callers await this from boot before client stages run,
// so synchronous viewmodel/drop builders can always return real model geometry.
export async function loadGunModels() {
  if (library) return library;
  const entries = await Promise.all(Object.entries(GUN_MODEL_FILES).map(async ([id, url]) => [id, await loadOne(url)]));
  const assets = Object.fromEntries(entries);
  library = {
    assets,
    environment: null,
    setEnvironment(texture) {
      this.environment = texture || null;
      for (const asset of Object.values(assets)) {
        for (const mat of asset.materials) {
          mat.envMap = this.environment;
          // The authored metals expect an environment reflection; keep its
          // brightness controlled so daylight highlights remain readable.
          mat.envMapIntensity = 1.35;
          mat.emissiveIntensity *= 0.86;
          mat.needsUpdate = true;
        }
      }
      return this;
    },
    info(id) {
      const a = assets[id];
      if (!a) return null;
      return { id: a.id, bounds: a.bounds.clone(), sockets: { ...a.sockets, muzzle: a.sockets.muzzle.clone() },
        materialCount: a.materials.length, textureCount: a.textures.length };
    },
    create(id) {
      const a = assets[id];
      if (!a) return null;
      const root = a.template.clone(true);
      root.name = 'gun-model-' + id;
      root.userData.gunModel = id;
      root.userData.isGunModel = true;
      root.userData.muzzleLocal = a.sockets.muzzle.clone();
      return root;
    },
  };
  return library;
}

// A neutral studio reflection map. The Blender references show readable
// metallic detail without blowing out to white; this equirectangular canvas
// supplies soft grey sky/ground panels and a few broad highlights for PMREM.
export function makeGunStudioEnvironment(renderer) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 256;
  const c = cv.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#d8dce3'); sky.addColorStop(0.42, '#9a9fa8');
  sky.addColorStop(0.52, '#575b63'); sky.addColorStop(1, '#292b30');
  c.fillStyle = sky; c.fillRect(0, 0, 512, 256);
  // Broad rectangular studio softboxes, wrapped horizontally.
  for (const [x, y, w, h, a] of [[45, 48, 100, 46, 0.92], [267, 34, 72, 48, 0.75],
    [143, 67, 54, 34, 0.70], [401, 76, 58, 28, 0.62]]) {
    const grad = c.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, 'rgba(255,250,238,' + a + ')');
    grad.addColorStop(1, 'rgba(190,202,225,' + (a * 0.38) + ')');
    c.fillStyle = grad; c.fillRect(x, y, w, h);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  tex.dispose(); pmrem.dispose();
  return env;
}
