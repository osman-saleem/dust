// Dust browser bootstrap. Imports the small reusable ES-module libraries once,
// exposes them to the ordered client stages, then loads those stages as classic
// scripts. Classic scripts share the browser's global lexical environment, so
// the stages form one live game instance without every stage becoming a giant
// import/export web. See client/README.md for the dependency/load contract.
import * as THREE from '../three.module.js';
import { createItemModels } from '../item-models.js';
import { buildFurnaceModel, updateFurnaceFire, FURNACE_BODY_PROFILE } from '../furnace-model.js';
import { BlockyPlayer } from '../player-models.js';
import { MultiplayerClient } from '../multiplayer.js';
import { loadGunModels, makeGunStudioEnvironment } from '../gun-models.js';
import { GunAudioEngine, gunAudioMixForDistance, GUN_AUDIO_CONFIG } from '../gun-audio.js';
import { ITEM_RENDERED_ICON_URLS } from '../item-icons.js';
import * as DustRockFormations from '../rock-formations.js';
import {
  loadOperatorCharacter, OperatorCharacter, sanitizeEquipment, sanitizeNodeName,
  carryKindForItem, OPERATOR_SLOTS, OPERATOR_OUTFIT_NAMES, solveArmIK,
} from '../operator-character.js';

// The authored Rifle/Uzi GLBs are loaded before any stage executes so their
// synchronous viewmodel/world-model builders never show a placeholder.
const gunModels = await loadGunModels();
// Rigged humanoid + layered animations. A load failure leaves the legacy
// blocky-player path usable, so boot never strands a player on a bad asset.
let operatorCharacter = null;
let operatorCharacterError = null;
try { operatorCharacter = await loadOperatorCharacter('./assets/operator/'); }
catch (error) { operatorCharacterError = error; console.warn('[Dust] operator rig unavailable, falling back to blocky avatars', error); }
// Optional first-person item pose/animation overrides, exported by
// pose-tuner.html. The default file is an empty object; replace it with an
// exported snapshot to make tuned item poses and keyframes part of the build.
// Per-browser tuning overrides are layered on later in stage 17b (localStorage),
// so iteration never needs a rebuild.
let operatorGripOverrides = null;
try {
  const gripRes = await fetch('./assets/operator/operator_grip_overrides.json', { cache: 'no-store' });
  if (gripRes.ok) operatorGripOverrides = await gripRes.json();
} catch (error) { console.warn('[Dust] operator grip overrides unavailable', error); }

Object.assign(globalThis, {
  THREE, createItemModels, buildFurnaceModel, updateFurnaceFire,
  FURNACE_BODY_PROFILE, BlockyPlayer, MultiplayerClient,
  gunModels, makeGunStudioEnvironment,
  GunAudioEngine, gunAudioMixForDistance, GUN_AUDIO_CONFIG,
  ITEM_RENDERED_ICON_URLS, DustRockFormations,
  operatorCharacter, operatorCharacterError, OperatorCharacter, sanitizeEquipment, sanitizeNodeName,
  carryKindForItem, OPERATOR_SLOTS, OPERATOR_OUTFIT_NAMES, loadOperatorCharacter, solveArmIK,
  operatorGripOverrides,
});

// Order is the architecture: foundation -> world -> input -> inventory -> build
// -> deployables -> death -> items/combat -> loop/multiplayer facade.
export const CLIENT_STAGE_FILES = [
  '../shared/terrain-height.js',
  '../shared/game-rules.js',
  '../shared/building-pieces.js',
  '../shared/day-cycle.js',
  '../shared/container-access.js',
  './stages/01-foundation.js',
  './stages/02-world-scene.js',
  './stages/03-cabin-ground-foliage.js',
  './stages/04-collision-world.js',
  './stages/05-resources-sparks-ocean.js',
  './stages/05a-rock-formations.js',
  './stages/06-player-input-physics.js',
  './stages/07-items-visuals-icons.js',
  './stages/08-inventory-vitals-ui.js',
  './stages/08a-crafting.js',
  './stages/09-viewmodel-dragdrop.js',
  './stages/10-building-placement.js',
  './stages/11-building-visuals-commit.js',
  './stages/12-building-aim-ui.js',
  './stages/13-deployables.js',
  './stages/14-death-backpack.js',
  './stages/15-drops-thrown-bow.js',
  './stages/16-tools-chopping.js',
  './stages/17a-guns.js',
  './stages/17b-medical.js',
  './stages/17c-explosives.js',
  './stages/17d-respawn.js',
  './stages/17e-berries.js',
  './stages/17f-berry-eating.js',
  './stages/17g-survival.js',
  './stages/17h-commands.js',
  './stages/17b-operator.js',
  './stages/17-loop-multiplayer.js',
];

function loadClassicStage(href) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = href;
    script.async = false; // preserve manifest execution order
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Dust client stage failed to load: ' + href));
    document.head.appendChild(script);
  });
}

const bootErrors = [];
window.addEventListener('error', (event) => {
  if (event && event.message) bootErrors.push(event.message);
});
try {
  for (const relative of CLIENT_STAGE_FILES) {
    await loadClassicStage(new URL(relative, import.meta.url).href);
  }
} catch (error) {
  console.error('[Dust bootstrap]', error);
  const existing = document.getElementById('error-banner');
  const banner = existing || document.body.appendChild(document.createElement('div'));
  banner.id = 'error-banner';
  banner.textContent = 'ERROR: ' + (error && error.message ? error.message : String(error));
}
