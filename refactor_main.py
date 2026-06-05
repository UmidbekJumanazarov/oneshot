import re

with open('client/src/main.ts', 'r') as f:
    content = f.read()

# 1. Change static imports to type imports or remove them
content = content.replace("import { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, DefaultRenderingPipeline, Matrix, Color3, MeshBuilder, StandardMaterial, DynamicTexture, Texture } from '@babylonjs/core';", "import type { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, DefaultRenderingPipeline, Matrix, Color3, MeshBuilder, StandardMaterial, DynamicTexture, Texture } from '@babylonjs/core';")
content = content.replace("import '@babylonjs/loaders/glTF';", "")
content = content.replace("import { createFPSCamera, cameraSettings, applyCameraSettings } from './camera.js';", "import { cameraSettings } from './settings.js';\nimport type { createFPSCamera, applyCameraSettings } from './camera.js';")
content = content.replace("import { SpectatorCamera } from './spectator.js';", "import type { SpectatorCamera } from './spectator.js';")
content = content.replace("import { loadMap, pickupMeshes, toggleCollisionDebug } from './map.js';", "import type { loadMap, toggleCollisionDebug } from './map.js';")
content = content.replace("import { InputManager } from './input.js';", "import type { InputManager } from './input.js';")
content = content.replace("import { PlayerRenderer } from './players.js';", "import type { PlayerRenderer } from './players.js';")
content = content.replace("import { ShootingManager } from './shooting.js';", "import type { ShootingManager } from './shooting.js';")
content = content.replace("import { HUD } from './hud.js';", "import type { HUD } from './hud.js';")
content = content.replace("import { getSkinPreviews } from './skinPreviews.js';", "")
content = content.replace("import { applyTouchAim } from './camera.js';", "")

# 2. Add dynamic imports inside startGameAfterJoin
dynamic_imports = """
  // --- DYNAMIC IMPORTS FOR BABYLON CORE ---
  const { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, DefaultRenderingPipeline, Matrix, Color3, MeshBuilder, StandardMaterial, DynamicTexture, Texture } = await import('@babylonjs/core');
  await import('@babylonjs/loaders/glTF');
  const { createFPSCamera, applyCameraSettings, applyTouchAim } = await import('./camera.js');
  const { SpectatorCamera } = await import('./spectator.js');
  const mapModule = await import('./map.js');
  const loadMap = mapModule.loadMap;
  const toggleCollisionDebug = mapModule.toggleCollisionDebug;
  // pickupMeshes will be accessed via mapModule.pickupMeshes
  const { InputManager } = await import('./input.js');
  const { PlayerRenderer } = await import('./players.js');
  const { ShootingManager } = await import('./shooting.js');
  const { HUD } = await import('./hud.js');
  // ----------------------------------------
"""
content = content.replace("async function startGameAfterJoin() {\n  if (gameStarted) return;", "async function startGameAfterJoin() {\n  if (gameStarted) return;\n" + dynamic_imports)

# 3. Replace usages of pickupMeshes with mapModule.pickupMeshes
content = content.replace("pickupMeshes", "mapModule.pickupMeshes")
# But wait, in the dynamic imports block we just wrote mapModule.pickupMeshes.
content = content.replace("mapModule.mapModule.pickupMeshes", "mapModule.pickupMeshes") # fix double replace
content = content.replace("import type { loadMap, toggleCollisionDebug } from './map.js';", "import type { loadMap, toggleCollisionDebug } from './map.js';\nlet mapModule: any;")

# 4. Replace getSkinPreviews with dynamic import
content = content.replace("getSkinPreviews().then(", "import('./skinPreviews.js').then(m => m.getSkinPreviews()).then(")

with open('client/src/main.ts', 'w') as f:
    f.write(content)
