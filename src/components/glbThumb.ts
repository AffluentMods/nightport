// A .glb model's card picture: drawn once at a three-quarter angle with studio light by one shared
// offscreen renderer, kept as a PNG for the rest of the session. The background is transparent; the
// card paints its own dark studio gradient behind it. Everything happens in this window: the model's
// bytes come from this PC and nothing is sent anywhere.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const W = 400;
const H = 300;
const cache = new Map<string, Promise<string | null>>();
let shared: THREE.WebGLRenderer | null = null;

function renderer(): THREE.WebGLRenderer {
  if (!shared) {
    shared = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    shared.setSize(W, H, false);
    shared.setPixelRatio(1);
    shared.setClearColor(0x000000, 0);
  }
  return shared;
}

/** The PNG for a model, by a key that names it (its asset id); null when it can't be drawn. */
export function glbThumb(key: string, load: () => Promise<ArrayBuffer | null>): Promise<string | null> {
  const known = cache.get(key);
  if (known) return known;
  const made = load()
    .then((buffer) => (buffer ? draw(buffer) : null))
    .catch(() => null);
  cache.set(key, made);
  return made;
}

function draw(buffer: ArrayBuffer): Promise<string | null> {
  return new Promise((resolve) => {
    new GLTFLoader().parse(
      buffer,
      '',
      (gltf) => {
        const scene = new THREE.Scene();
        scene.add(new THREE.AmbientLight(0xffffff, 0.9));
        const key = new THREE.DirectionalLight(0xffffff, 1.4);
        key.position.set(4, 7, 5);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0x9aa2ff, 0.7);
        rim.position.set(-5, 3, -4);
        scene.add(rim);

        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const scale = 2 / Math.max(size.x, size.y, size.z, 0.001);
        root.scale.setScalar(scale);
        root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
        scene.add(root);

        const camera = new THREE.PerspectiveCamera(36, W / H, 0.05, 100);
        camera.position.set(2.6, 1.9, 3.1);
        camera.lookAt(0, (size.y * scale) / 2, 0);

        const r = renderer();
        r.clear();
        r.render(scene, camera);
        const png = r.domElement.toDataURL('image/png');
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) mesh.geometry.dispose();
        });
        resolve(png);
      },
      () => resolve(null),
    );
  });
}

/** A data URL's bytes. */
export function dataUrlBuffer(url: string | null | undefined): ArrayBuffer | null {
  if (!url) return null;
  const comma = url.indexOf(',');
  if (comma < 0) return null;
  return Uint8Array.from(atob(url.slice(comma + 1)), (c) => c.charCodeAt(0)).buffer;
}
