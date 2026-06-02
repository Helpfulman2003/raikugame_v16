import * as THREE from "three";
import spline from "./spline.js";
import { EffectComposer } from "jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "jsm/postprocessing/UnrealBloomPass.js";
import { GLTFLoader } from "jsm/loaders/GLTFLoader.js";

// ─── Colors ──────────────────────────────────────────────────────────────────
const C_GREEN  = 0xbfff00; // Neon Green from image
const C_BLACK  = 0x000011;

// ─── Config ──────────────────────────────────────────────────────────────────
const TUBE_R     = 0.65;
const DRAGON_HIT = 0.10;
const LOOP_MS    = 50000;   // 50s per loop = slow, comfortable speed
const MOVE_SPD   = 0.35;
const BULLET_SPD = 9;
const NUM_PILLS  = 65;

// ─── State ───────────────────────────────────────────────────────────────────
let gameState = 'start';
let score     = 0;
let gTime     = 0;
let tX = 0, tY = 0;
let cX = 0, cY = 0;
let bullets   = [];
let pills     = [];
let shootCD   = 0;
let mixer     = null;
let lastT     = performance.now();

// ─── UI refs ─────────────────────────────────────────────────────────────────
const uiStart = document.getElementById('screen-start');
const uiGame  = document.getElementById('hud');
const uiOver  = document.getElementById('screen-over');
const uiScore = document.getElementById('score');
const uiFinal = document.getElementById('final-score');
document.getElementById('btn-start').addEventListener('click', startGame);
document.getElementById('btn-restart').addEventListener('click', startGame);

// ─── Renderer ────────────────────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

// ─── Scene & Camera ──────────────────────────────────────────────────────────
const scene  = new THREE.Scene();
scene.fog    = new THREE.FogExp2(C_BLACK, 0.18);
// Tweak camera field of view to give a better perspective from behind
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 300);
scene.add(camera);

const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
scene.add(ambientLight);
const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
directionalLight.position.set(0, 1, 1);
camera.add(directionalLight); // Light follows camera

// ─── Bloom ───────────────────────────────────────────────────────────────────
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.2,   // strength
  0.1,   // radius
  0.1    // threshold
);
composer.addPass(bloom);

// ─── Tube (neon green wireframe) ─────────────────────────────────────────────
const tubeGeo = new THREE.TubeGeometry(spline, 222, TUBE_R, 16, true);
scene.add(new THREE.LineSegments(
  new THREE.EdgesGeometry(tubeGeo, 0.2),
  new THREE.LineBasicMaterial({ color: C_GREEN })
));

// ─── Pills ───────────────────────────────────────────────────────────────────
const frames   = spline.computeFrenetFrames(222, true);
const pillBase = new THREE.CapsuleGeometry(0.05, 0.14, 4, 8);

for (let i = 0; i < NUM_PILLS; i++) {
  const mesh = new THREE.Mesh(
    pillBase,
    new THREE.MeshBasicMaterial({ color: C_GREEN })
  );
  const t   = (i / NUM_PILLS + Math.random() * 0.05) % 1;
  const idx = Math.min(Math.floor(t * 222), 221);
  const pos = tubeGeo.parameters.path.getPointAt(t).clone();
  const r   = Math.random() * (TUBE_R - 0.22);
  const θ   = Math.random() * Math.PI * 2;
  pos.addScaledVector(frames.normals[idx],   r * Math.cos(θ));
  pos.addScaledVector(frames.binormals[idx], r * Math.sin(θ));
  mesh.position.copy(pos);
  mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
  scene.add(mesh);
  pills.push({ mesh, active: true });
}

// ─── Dragon Model (from v6) ──────────────────────────────────────────────────
const dragonRoot = new THREE.Group();
const mouthDummy = new THREE.Object3D(); // For shooting bullets
dragonRoot.add(mouthDummy);
mouthDummy.position.set(0, 0, -0.3);

new GLTFLoader().load('assets/dragon_fly.glb', (gltf) => {
  const model = gltf.scene;
  
  // Scale down the model significantly since the tube is radius 0.65
  // Original v6 scale was 2, but its world was huge.
  // We need the dragon to fit inside 0.65 units.
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const targetScale = 0.3 / maxDim; // Fit within 0.3 units
  
  model.scale.set(targetScale, targetScale, targetScale);
  
  // Center the model
  const center = box.getCenter(new THREE.Vector3());
  model.position.x = -center.x * targetScale;
  model.position.y = -center.y * targetScale;
  model.position.z = -center.z * targetScale;

  // In v6, rotation was Math.PI / 2 around Y
  model.rotation.y = Math.PI / 2;

  // Add emissive glow like v6
  model.traverse((node) => {
    if (node.isMesh && node.material) {
      node.material.emissive = new THREE.Color(C_GREEN);
      node.material.emissiveIntensity = 0.2;
    }
  });

  dragonRoot.add(model);

  // Animations
  mixer = new THREE.AnimationMixer(model);
  if (gltf.animations && gltf.animations.length > 0) {
    const action = mixer.clipAction(gltf.animations[0]);
    action.play();
  }
}, undefined, (error) => {
  console.error("Error loading dragon model:", error);
});

// Position the dragon group:
// We want the camera to be behind and slightly above the dragon (like v6).
// In v6: camera y=1500, z=-2000. Dragon y=0, z=-4000.
// This means dragon is 2000 units in front (-Z), and 1500 units below the camera (-Y).
// Let's scale this ratio to our small tube:
dragonRoot.position.set(0, -0.2, -1.0); 

// To simulate looking slightly down at the dragon, we can tilt the camera group slightly 
// or position the dragon lower.
camera.add(dragonRoot);

// ─── Controls ────────────────────────────────────────────────────────────────
const keys = {};
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); tryShoot(); }
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

function bindHold(id, code) {
  const el = document.getElementById(id);
  if (!el) return;
  const on  = e => { e.preventDefault(); keys[code] = true;  };
  const off = e => { e.preventDefault(); keys[code] = false; };
  el.addEventListener('touchstart',  on,  { passive: false });
  el.addEventListener('touchend',    off, { passive: false });
  el.addEventListener('touchcancel', off, { passive: false });
  el.addEventListener('mousedown',   on);
  el.addEventListener('mouseup',     off);
  el.addEventListener('mouseleave',  off);
}




// ─── Shoot ───────────────────────────────────────────────────────────────────
function tryShoot() {
  if (gameState !== 'play' || shootCD > 0) return;
  shootCD = 0.15;

  // Spawn at mouth dummy world position
  const spawnW = new THREE.Vector3();
  mouthDummy.getWorldPosition(spawnW);

  const bMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 8, 8),
    new THREE.MeshBasicMaterial({ color: C_GREEN })
  );
  bMesh.position.copy(spawnW);

  // Direction = camera forward
  const vel = new THREE.Vector3(0, 0, -1)
    .applyQuaternion(camera.quaternion)
    .multiplyScalar(BULLET_SPD);

  scene.add(bMesh);
  bullets.push({ mesh: bMesh, vel });
}

// ─── Camera path ─────────────────────────────────────────────────────────────
function moveCameraAlongPath() {
  const p    = (gTime % LOOP_MS) / LOOP_MS;
  const pos  = tubeGeo.parameters.path.getPointAt(p);
  const look = tubeGeo.parameters.path.getPointAt((p + 0.015) % 1);
  camera.position.copy(pos);
  camera.lookAt(look);
}

// ─── Game flow ───────────────────────────────────────────────────────────────
function startGame() {
  gameState = 'play';
  score = 0; gTime = 0; shootCD = 0;
  tX = tY = cX = cY = 0;
  dragonRoot.position.set(0, -0.2, -1.0);
  dragonRoot.rotation.set(0, 0, 0);
  pills.forEach(p => { p.active = true; p.mesh.visible = true; });
  bullets.forEach(b => scene.remove(b.mesh));
  bullets = [];
  uiStart.classList.add('hidden');
  uiOver.classList.add('hidden');
  uiGame.style.display = 'block';
  uiScore.innerText    = '0';
}

function endGame() {
  if (gameState !== 'play') return;
  gameState = 'over';
  uiGame.style.display = 'none';
  uiOver.classList.remove('hidden');
  uiFinal.innerText    = Math.floor(score);
}

// ─── Main loop ───────────────────────────────────────────────────────────────
function animate(now = performance.now()) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastT) / 1000, 0.1);
  lastT = now;

  if (mixer) mixer.update(dt);

  if (gameState === 'play') {
    gTime  += dt * 1000;
    score  += dt * 10;
    shootCD = Math.max(0, shootCD - dt);
    uiScore.innerText = Math.floor(score);

    // Movement input
    const mv = MOVE_SPD * dt;
    if (keys['ArrowUp']    || keys['KeyW']) tY += mv;
    if (keys['ArrowDown']  || keys['KeyS']) tY -= mv;
    if (keys['ArrowLeft']  || keys['KeyA']) tX -= mv;
    if (keys['ArrowRight'] || keys['KeyD']) tX += mv;

    // Clamp so player can't exit tube
    const maxR = TUBE_R - DRAGON_HIT - 0.04;
    const d    = Math.hypot(tX, tY);
    if (d > maxR) { const s = maxR / d; tX *= s; tY *= s; }

    // Smooth interpolation
    cX += (tX - cX) * 0.15;
    cY += (tY - cY) * 0.15;

    // Update position and tilt
    dragonRoot.position.x = cX;
    dragonRoot.position.y = cY - 0.2; // Keep it slightly lowered like in v6
    dragonRoot.rotation.z = -cX * 2.2;
    dragonRoot.rotation.x =  cY * 1.0;

    // Wall collision
    if (Math.hypot(cX, cY) > TUBE_R - DRAGON_HIT) {
      endGame(); return;
    }

    // Obstacle collision
    const dw = new THREE.Vector3();
    dragonRoot.getWorldPosition(dw);
    for (const pill of pills) {
      if (!pill.active) continue;
      const pw = new THREE.Vector3();
      pill.mesh.getWorldPosition(pw);
      if (dw.distanceTo(pw) < 0.22) { endGame(); return; }
    }

    // Bullets
    const camW = new THREE.Vector3();
    camera.getWorldPosition(camW);
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.mesh.position.addScaledVector(b.vel, dt);
      if (b.mesh.position.distanceTo(camW) > 14) {
        scene.remove(b.mesh); bullets.splice(i, 1); continue;
      }
      let hit = false;
      for (const pill of pills) {
        if (!pill.active) continue;
        const pw = new THREE.Vector3();
        pill.mesh.getWorldPosition(pw);
        if (b.mesh.position.distanceTo(pw) < 0.28) {
          pill.active = false; pill.mesh.visible = false;
          score += 100; hit = true; break;
        }
      }
      if (hit) { scene.remove(b.mesh); bullets.splice(i, 1); }
    }

    moveCameraAlongPath();

  } else {
    // Idle drift on start / game-over screens
    gTime += dt * 120;
    moveCameraAlongPath();
  }

  composer.render();
}
animate();

// ─── Resize ──────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});