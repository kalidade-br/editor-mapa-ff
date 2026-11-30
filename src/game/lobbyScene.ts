import * as THREE from 'three';
import { ShadowQuality } from './types';
import { ProceduralTextureSet } from './textures';

export interface LobbySceneHandle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  characterAnchor: THREE.Group;
  applyQuality: (opts: {
    realisticCharacters: boolean;
    realisticWorld: boolean;
    shadowQuality: ShadowQuality;
    envMap: THREE.Texture | null;
    isSoftwareGl: boolean;
  }) => void;
  dispose: () => void;
}

export function createLobbyScene(
  _textures: ProceduralTextureSet,
  _envMap?: THREE.Texture | null,
): LobbySceneHandle {
  const scene = new THREE.Scene();
  scene.background = null;

  const camera = new THREE.PerspectiveCamera(
    39,
    window.innerWidth / window.innerHeight,
    0.1,
    40,
  );
  // Centered so the 3D character stands right on top of the dirt trail in the nostalgic lobby artwork
  camera.position.set(0, 1.38, 3.65);

  // Classic vibrant FF 2017 bright hemisphere + warm sunlight
  const hemi = new THREE.HemisphereLight(0xbce8ff, 0x9ab858, 1.45);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff1c4, 1.85);
  keyLight.position.set(2.8, 4.6, 3.4);
  keyLight.castShadow = false;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 16;
  keyLight.shadow.camera.left = -2.6;
  keyLight.shadow.camera.right = 2.6;
  keyLight.shadow.camera.top = 2.8;
  keyLight.shadow.camera.bottom = -1.2;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.015;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xa5d8ff, 0.0);
  rimLight.position.set(-2.4, 2.8, -2.6);
  scene.add(rimLight);

  // Soft transparent shadow catcher disc under character feet
  const shadowFloorGeo = new THREE.CircleGeometry(3.2, 24);
  shadowFloorGeo.rotateX(-Math.PI / 2);
  const shadowFloorMat = new THREE.ShadowMaterial({ opacity: 0.34 });
  const shadowFloor = new THREE.Mesh(shadowFloorGeo, shadowFloorMat);
  shadowFloor.position.set(0, -0.018, 0);
  shadowFloor.receiveShadow = true;
  shadowFloor.visible = false;
  scene.add(shadowFloor);

  // Character anchor centered on the dirt trail
  const characterAnchor = new THREE.Group();
  characterAnchor.position.set(0, -0.02, 0);
  scene.add(characterAnchor);

  const applyQuality: LobbySceneHandle['applyQuality'] = ({
    realisticCharacters,
    realisticWorld,
    shadowQuality,
    envMap,
    isSoftwareGl,
  }) => {
    const anyRealism = (realisticCharacters || realisticWorld) && !isSoftwareGl;
    scene.environment = anyRealism ? envMap : null;

    if (anyRealism) {
      hemi.intensity = 1.05;
      keyLight.intensity = 2.15;
      rimLight.intensity = 0.65;
    } else {
      hemi.intensity = 1.45;
      keyLight.intensity = 1.85;
      rimLight.intensity = 0.0;
    }

    const enableShadow = !isSoftwareGl && shadowQuality !== 'off';
    keyLight.castShadow = enableShadow;
    shadowFloor.visible = enableShadow;
    if (enableShadow) {
      const targetSize = shadowQuality === 'high' || shadowQuality === 'ultra' ? 2048 : 1024;
      if (keyLight.shadow.mapSize.width !== targetSize) {
        keyLight.shadow.mapSize.set(targetSize, targetSize);
        if (keyLight.shadow.map) {
          keyLight.shadow.map.dispose();
          keyLight.shadow.map = null;
        }
      }
    } else if (keyLight.shadow.map) {
      keyLight.shadow.map.dispose();
      keyLight.shadow.map = null;
    }
  };

  const dispose = () => {
    shadowFloorGeo.dispose();
    shadowFloorMat.dispose();
    if (keyLight.shadow.map) {
      keyLight.shadow.map.dispose();
      keyLight.shadow.map = null;
    }
  };

  return { scene, camera, characterAnchor, applyQuality, dispose };
}
