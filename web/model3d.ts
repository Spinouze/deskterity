import {
  AnimationMixer,
  Box3,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Sphere,
  Timer,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type Material,
  type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const FIELD = 35;

interface Model {
  object: Object3D;
  clips: AnimationClip[];
}

/** Seen from both sides: simple programs often mix up the inside and the outside. */
const plain = (): Material =>
  new MeshStandardMaterial({ color: '#c9c4ba', roughness: 0.65, side: DoubleSide });

async function load(address: string): Promise<Model> {
  if (/\.glb$/i.test(address)) {
    const { scene, animations } = await new GLTFLoader().loadAsync(address);
    return { object: scene, clips: animations };
  }
  if (/\.stl$/i.test(address)) {
    const object = new Mesh(await new STLLoader().loadAsync(address), plain());
    // In these files, meant for 3D printers, the height is Z.
    object.rotation.x = -Math.PI / 2;
    return { object, clips: [] };
  }
  const object = await new OBJLoader().loadAsync(address);
  object.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    if (!part.geometry.hasAttribute('normal')) part.geometry.computeVertexNormals();
    part.material = plain();
  });
  return { object, clips: [] };
}

interface Stage {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  radius: number;
  dispose: () => void;
}

/** Puts an object in the light, whatever its size, with the camera in front of it. */
function setStage(object: Object3D, canvas?: HTMLCanvasElement): Stage {
  const holder = new Group();
  holder.add(object);
  const sphere = new Box3().setFromObject(holder).getBoundingSphere(new Sphere());
  const { radius } = sphere;
  if (!Number.isFinite(radius) || radius <= 0) throw new Error('This object is empty.');
  holder.position.copy(sphere.center).negate();

  const renderer = new WebGLRenderer({ antialias: true, ...(canvas ? { canvas } : {}) });
  const scene = new Scene();
  scene.background = new Color('#2b2d33');
  const generator = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const light = generator.fromScene(room, 0.04);
  scene.environment = light.texture;
  scene.environmentIntensity = 0.7;
  const sun = new DirectionalLight('#ffffff', 1.6);
  sun.position.set(2, 4, 3);
  scene.add(sun, holder);

  const camera = new PerspectiveCamera(FIELD, 1, radius / 100, radius * 100);
  return {
    renderer,
    scene,
    camera,
    radius,
    dispose: () => {
      room.dispose();
      light.dispose();
      generator.dispose();
      holder.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        part.geometry.dispose();
        for (const material of [part.material].flat() as Material[]) material.dispose();
      });
      renderer.dispose();
      // Browsers only allow a few 3D views at once.
      renderer.forceContextLoss();
    },
  };
}

function fit({ renderer, camera, radius }: Stage, width: number, height: number): void {
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  if (camera.position.lengthSq() > 0) return;
  const half = (FIELD / 2) * (Math.PI / 180);
  const narrow = Math.min(half, Math.atan(Math.tan(half) * camera.aspect));
  camera.position.copy(new Vector3(1, 0.6, 1.4).setLength((radius / Math.sin(narrow)) * 1.05));
  camera.lookAt(0, 0, 0);
}

const pictures = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

/** A still picture of the object. The same file is only drawn once. */
export function pictureOf(address: string): Promise<string> {
  const known = pictures.get(address);
  if (known) return known;
  const picture = queue.then(async () => {
    const { object } = await load(address);
    const stage = setStage(object);
    try {
      fit(stage, 640, 420);
      stage.renderer.render(stage.scene, stage.camera);
      return stage.renderer.domElement.toDataURL('image/webp', 0.9);
    } finally {
      stage.dispose();
    }
  });
  queue = picture.catch(() => undefined);
  pictures.set(address, picture);
  picture.catch(() => pictures.delete(address));
  return picture;
}

/** The object itself, that the person turns around. Gives back what stops it. */
export async function show(
  canvas: HTMLCanvasElement,
  address: string,
  isCalm: boolean,
  signal: AbortSignal,
): Promise<void> {
  const { object, clips } = await load(address);
  if (signal.aborted) return;
  const stage = setStage(object, canvas);
  const { renderer, scene, camera, radius } = stage;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const resize = (): void => {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth > 0 && clientHeight > 0) fit(stage, clientWidth, clientHeight);
  };
  resize();
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = radius * 1.1;
  controls.maxDistance = radius * 12;
  controls.autoRotate = !isCalm;
  controls.autoRotateSpeed = 1.2;
  controls.addEventListener('start', () => (controls.autoRotate = false));

  const mixer = new AnimationMixer(object);
  const [clip] = clips;
  if (clip && !isCalm) mixer.clipAction(clip).play();
  const timer = new Timer();
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    mixer.update(timer.getDelta());
    controls.update();
    renderer.render(scene, camera);
  });
  signal.addEventListener('abort', () => {
    renderer.setAnimationLoop(null);
    sizes.disconnect();
    controls.dispose();
    timer.dispose();
    stage.dispose();
  });
}
