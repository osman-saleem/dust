'use strict';
// Dust client stage: Landmark rock formations — runtime mesh + collision
// registration for the four procedural sculptures in rock-formations.js.
//
// Nothing is placed on the island at startup. This stage gives future map /
// command placement one integration point:
//   spawnRockFormation(id, x, z, opts)  -> adds the mesh and its chunk
//                                           colliders (existing t:3 boulder
//                                           records) to the live collision grid
//   removeRockFormation(record)         -> reverses it for load/unload
// Every chunk collider is a normal `colliders` entry, so the player, drops,
// arrows, explosions, build-placement conflicts and the live navmesh obstacle
// feed (stage 17's navObstacleTriple -> server terrain overlay) all treat a
// formation exactly like a rock. Step-over pebbles are tagged `navExclude`
// so they support the player's feet but do not paint navmesh circles.

const rockFormationMaterial = (() => {
  const mat = globalThis.DustRockFormations.createRockFormationMaterial();
  capFog(mat); // same half-strength distance fog cap as the scenery boulders
  return mat;
})();

const rockFormationRecords = [];
let nextRockFormationUid = 1;

// Highest terrain under the formation's footprint (a 5x5 local lattice), used
// to seat the datum so the uphill skirt is firmly embedded and no boulder
// hovers. Flat ground gives the same height as sampleTerrain(x, z).
function rockFormationSeatHeight(formation, x, z, yaw, scale) {
  const b = formation.bounds, cs = Math.cos(yaw), sn = Math.sin(yaw);
  let hi = -Infinity;
  for (let ix = 0; ix <= 4; ix++) for (let iz = 0; iz <= 4; iz++) {
    const lx = (b.minX + (b.maxX - b.minX) * ix / 4) * scale, lz = (b.minZ + (b.maxZ - b.minZ) * iz / 4) * scale;
    const h = sampleTerrain(x + lx * cs + lz * sn, z - lx * sn + lz * cs);
    if (h > hi) hi = h;
  }
  return hi;
}

function spawnRockFormation(id, x, z, opts = {}) {
  const lib = globalThis.DustRockFormations;
  const def = lib.getRockFormationDef(id);
  const formation = lib.getRockFormation(id);
  const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1;
  const yaw = Number.isFinite(opts.yaw) ? opts.yaw : 0;
  x = Number(x); z = Number(z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('spawnRockFormation needs finite world x and z');
  let baseY;
  if (Number.isFinite(opts.y)) baseY = opts.y;
  else {
    // Sink by ~4.5% of the real height (clamped 2..5.5 m before scale), like
    // the boulders' buried bases, so a sloped terrain still meets solid stone.
    const sink = opts.sink === undefined ? THREE.MathUtils.clamp(formation.bounds.height * 0.045, 2, 5.5) * scale : Number(opts.sink) || 0;
    baseY = rockFormationSeatHeight(formation, x, z, yaw, scale) - sink;
  }
  const mesh = lib.buildRockFormationMesh(id, { material: rockFormationMaterial, scale, yaw, position: [x, baseY, z] });
  mesh.name = 'rock-formation-' + def.id;
  scene.add(mesh);
  const shape = lib.buildRockFormationColliders(id, { x, y: baseY, z, yaw, scale },
    { sampleGround: sampleTerrain, playerHeight: PLAYER_HEIGHT, jumpHeight: JUMP_HEIGHT });
  const record = {
    uid: nextRockFormationUid++, id: def.id, name: def.name, def, mesh, x, y: baseY, z, yaw, scale,
    colliders: [], chunkCount: shape.length, bounds: lib.rockFormationWorldBounds(id, { x, y: baseY, z, yaw, scale }),
  };
  for (const c of shape) {
    c.rockFormation = { ...c.rockFormation, formation: record };
    // Low step-over rubble stays solid for feet/arrows but is not a wall for
    // the walk planner; structural chunks are full navmesh obstacles.
    if (!c.rockFormation.nav) c.navExclude = true;
    addCollider(c);
    record.colliders.push(c);
  }
  rockFormationRecords.push(record);
  return record;
}

function removeRockFormation(recordOrUid) {
  const i = rockFormationRecords.findIndex((r) => r === recordOrUid || r.uid === recordOrUid);
  if (i < 0) return false;
  const rec = rockFormationRecords[i];
  for (const c of rec.colliders) removeCollider(c);
  rec.colliders.length = 0;
  if (rec.mesh) scene.remove(rec.mesh); // the shared per-type geometry stays cached for the next placement
  rockFormationRecords.splice(i, 1);
  return true;
}

function clearRockFormations() {
  for (const rec of rockFormationRecords.slice()) removeRockFormation(rec);
}

const rockFormationsAPI = {
  defs: globalThis.DustRockFormations.ROCK_FORMATION_DEFS,
  ids: globalThis.DustRockFormations.ROCK_FORMATION_IDS,
  get list() { return rockFormationRecords; },
  get count() { return rockFormationRecords.length; },
  material: rockFormationMaterial,
  spawn: spawnRockFormation,
  remove: removeRockFormation,
  clear: clearRockFormations,
  seatHeight(id, x, z, { yaw = 0, scale = 1 } = {}) {
    return rockFormationSeatHeight(globalThis.DustRockFormations.getRockFormation(id), x, z, yaw, scale);
  },
  info(id) {
    const f = globalThis.DustRockFormations.getRockFormation(id), b = f.bounds;
    return { id, name: f.def.name, bounds: { width: b.width, depth: b.depth, height: b.height, aboveGround: b.maxY }, stats: f.stats };
  },
  // Diagnostics for probes: how many live navmesh circles a formation feeds
  // and where the walk-through opening sits in world space.
  navCircles(record) {
    // Uses the exact serializer the live navmesh feed runs on every collider.
    return record.colliders.map((c) => {
      const t = MP && MP.navObstacleTriple ? MP.navObstacleTriple(c) : (() => {
        if (c.navExclude || !c.levels || !c.levels.length) return null;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const lv of c.levels) for (const p of lv.poly) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
        if (!(minX < maxX)) return null;
        const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2; let r = 0;
        for (const lv of c.levels) for (const p of lv.poly) r = Math.max(r, Math.hypot(p[0] - x, p[1] - z));
        return [Math.round(x * 10), Math.round(z * 10), Math.ceil(r * 100)];
      })();
      return t ? { x: t[0] / 10, z: t[1] / 10, r: t[2] / 100, chunk: c.rockFormation.chunk, tag: c.rockFormation.tag } : null;
    }).filter(Boolean);
  },
  apertures: {
    'natural-arch': { hint: 'Walk-through passage along local +Z through the centre', local: { x: 0, y: 0, z: 0 }, clearWidth: 38, clearHeight: 30 },
    'natural-hollow-tor': { hint: 'Open window through the ring (not a ground passage)', local: { x: 0, y: 45, z: 0 }, clearWidth: 26, clearHeight: 16 },
  },
};
