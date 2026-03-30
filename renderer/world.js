import * as THREE from '../node_modules/three/build/three.module.js';

// ─── Constants ───────────────────────────────────────────────────────────────

const GROUND_COLOR   = 0xF5F2EE;   // warm ivory-white ash
const FOG_COLOR      = 0xE8E3D8;   // warm amber haze — slightly darker than ground

const CAMERA_OFFSET  = new THREE.Vector3(0, 4, 9);   // behind+above character

// ─── Scene setup ─────────────────────────────────────────────────────────────

const scene    = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.shadowMap.enabled = false;
// Alpha=0 clear — CSS gradient on the canvas shows through as the sky
renderer.setClearColor(0xC2D4E8, 0);

const container = document.getElementById('canvas-container');
container.appendChild(renderer.domElement);

// Sky: CSS gradient painted directly on the canvas element.
// Bypasses shader entirely — guaranteed correct colors.
// Top (#C2D4E8) = soft pale blue zenith, bottom (#EAE8E0) = warm ivory horizon.
renderer.domElement.style.background =
  'linear-gradient(to bottom, #C2D4E8 0%, #EDE9E0 100%)';

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ─── Camera ──────────────────────────────────────────────────────────────────

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
// Initial camera position — will be managed by follow logic
camera.position.set(0, 4, 9);
camera.lookAt(0, 0, 0);

// ─── Fog — fades to horizon color, world feels infinite ──────────────────────

scene.fog = new THREE.FogExp2(FOG_COLOR, 0.018);

// ─── Ground plane ─────────────────────────────────────────────────────────────

// groundY is the world-space Y of the ground mesh origin.
// All objects that should "sit on the ground" derive their Y from this.
let groundY = 0;

(function buildGround() {
  const geo = new THREE.PlaneGeometry(2000, 2000, 120, 120);
  geo.rotateX(-Math.PI / 2);

  // Subtle height noise for a weathered ash-flat feel
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // Low-frequency noise — max deviation ±0.15
    const noise = (Math.sin(x * 0.08) * Math.cos(z * 0.09) * 0.15)
                + (Math.sin(x * 0.23 + 1.1) * Math.sin(z * 0.19 + 0.7) * 0.06);
    pos.setY(i, noise);
  }
  geo.computeVertexNormals();

  // Subtle vertex-colour variation — same hue as GROUND_COLOR but
  // with low-frequency tonal drift so the surface reads as settled ash,
  // not painted flat. White material colour lets vertex colours show true.
  const base = new THREE.Color(GROUND_COLOR);
  const vColors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // Low-freq noise on each channel — very subtle, ±0.025 max
    const n = (Math.sin(x * 0.09 + z * 0.07) * 0.5
             + Math.sin(x * 0.21 - z * 0.13) * 0.25
             + Math.sin(z * 0.05) * 0.25) * 0.025;
    vColors[i * 3]     = Math.min(1, base.r + n * 0.8);
    vColors[i * 3 + 1] = Math.min(1, base.g + n * 0.6);
    vColors[i * 3 + 2] = Math.min(1, base.b + n * 0.3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(vColors, 3));

  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    emissive: 0xF5F2EE,
    emissiveIntensity: 0.06,
  });

  const ground = new THREE.Mesh(geo, mat);
  ground.receiveShadow = false;
  scene.add(ground);

  // Record and log so object placement can be derived from this value
  groundY = ground.position.y;
  console.log('[Ashlands] ground.position.y =', groundY);
})();

// ─── Ash particles ────────────────────────────────────────────────────────────
// 2000 tiny pale flecks drifting slowly across the plain.

const ashParticles = (function buildAshParticles() {
  const COUNT = 800;
  const baseY = new Float32Array(COUNT);
  const phase = new Float32Array(COUNT);

  const positions = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    const x = (Math.random() - 0.5) * 320;
    const y = Math.random() * 14 + 0.5;
    const z = -Math.random() * 260;
    positions[i * 3]     = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    baseY[i] = y;
    phase[i] = Math.random() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    color: 0xF0EDE8,
    size: 0.06,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.25,   // subtle — felt not seen
    fog: true,
    depthWrite: false,
  });

  const points = new THREE.Points(geo, mat);
  scene.add(points);
  return { points, baseY, phase, count: COUNT };
})();

// ─── Pale Trees ───────────────────────────────────────────────────────────────
// Recursive branch hierarchy: each branch Group sits at its parent's tip,
// so every branch visually grows from the end of its parent — no floating lines.

const TREE_POSITIONS = [
  [-20, -35], [30, -50], [-45, -60], [15, -80],
  [-30, -90], [50, -40], [-10, -110], [40, -95],
  [25, -130], [-55, -75],
];

// Main branch groups registered here for sway animation
// Each entry: { group, baseRotZ }
const swayBranches = [];

// Deterministic jitter from index so trees look the same each run
function jitter(seed, lo, hi) {
  const t = Math.abs(Math.sin(seed * 127.1 + 311.7)) % 1;
  return lo + t * (hi - lo);
}

function addBranch(parent, length, radiusBase, mat, depth, azimuth, elevation, seed) {
  // Group origin = parent's tip (parent places us at y = parentLength)
  const g = new THREE.Group();
  g.rotation.y = azimuth;
  g.rotation.z = elevation;   // tilt outward from parent axis

  // Cylinder grows from 0 → length along local +Y
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusBase * 0.55, radiusBase, length, 6),
    mat
  );
  mesh.position.y = length / 2;
  g.add(mesh);

  if (depth > 0) {
    const childCount = depth === 2 ? 4 : 3;
    const childLen   = length * 0.60;
    const childRad   = radiusBase * 0.55;

    for (let c = 0; c < childCount; c++) {
      const childAz  = (c / childCount) * Math.PI * 2 + azimuth * 0.6 + seed * 0.4;
      const childEl  = 0.28 + jitter(seed + c + depth * 13, 0, 0.18);
      const child    = addBranch(g, childLen, childRad, mat, depth - 1,
                                 childAz, childEl, seed + c * 7 + depth * 31);
      // Place child at tip of current branch
      child.position.y = length;
      g.add(child);
    }
  }

  parent.add(g);
  return g;
}

function buildTree(x, z, treeIndex) {
  const treeGroup = new THREE.Group();
  const totalH    = 8 + jitter(treeIndex * 3, 0, 6);   // 8–14 units

  const mat = new THREE.MeshLambertMaterial({
    color: new THREE.Color().setHSL(0.08, 0.04, 0.90 + jitter(treeIndex, 0, 0.06)),
  });

  // ── Trunk: tapers from base to crown ──
  const trunkH = totalH * 0.52;
  const trunk  = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.20, trunkH, 8),
    mat
  );
  trunk.position.y = trunkH / 2;
  treeGroup.add(trunk);

  // ── 4 main branches from upper trunk ──
  const mainCount = 4;
  const mainLen   = totalH * 0.30;

  for (let i = 0; i < mainCount; i++) {
    const azimuth   = (i / mainCount) * Math.PI * 2 + treeIndex * 0.55;
    const elevation = 0.30 + jitter(treeIndex * 5 + i, 0, 0.20);

    const branchGroup = addBranch(
      treeGroup, mainLen, 0.060, mat,
      2,           // depth 2 → main → secondary → tertiary
      azimuth, elevation,
      treeIndex * 11 + i * 7
    );
    // Attach at top of trunk
    branchGroup.position.y = trunkH;

    // Register for sway — store base elevation so we can delta it
    swayBranches.push({ group: branchGroup, baseRotZ: elevation });
  }

  treeGroup.position.set(x, 0, z);
  scene.add(treeGroup);
}

TREE_POSITIONS.forEach(([x, z], i) => buildTree(x, z, i));

// ─── Lights ──────────────────────────────────────────────────────────────────
// Goal: air made of soft white light — no shadows, no harsh edges.

// Primary ambient — very high, near-white warm tone
const ambientLight = new THREE.AmbientLight(0xFFFBF5, 2.2);
scene.add(ambientLight);

// Soft fill from below — eliminates any dark undersides
const fillLight = new THREE.HemisphereLight(
  0xEEF0F5,   // sky colour (top)
  0xF5F2EE,   // ground colour (bottom) — keeps undersides warm-white
  0.6
);
scene.add(fillLight);

// ─── Character ───────────────────────────────────────────────────────────────

const characterGroup = new THREE.Group();
scene.add(characterGroup);

// Dark silhouette against the bright world
(function buildCharacter() {
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0x111111 });

  // Torso
  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.75, 0.28),
    bodyMat
  );
  torso.position.y = 0.975;
  characterGroup.add(torso);

  // Head
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 8),
    bodyMat
  );
  head.position.y = 1.6;
  characterGroup.add(head);

  // Legs (two boxes)
  [-0.14, 0.14].forEach((xOff) => {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.6, 0.22),
      bodyMat
    );
    leg.position.set(xOff, 0.3, 0);
    characterGroup.add(leg);
  });
})();

characterGroup.position.set(0, 0, 0);

// ─── Input ───────────────────────────────────────────────────────────────────

const keys = {};

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;

  if (e.code === 'Escape') {
    window.ashlands?.hideOverlay();
  }
});

window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
});

// ─── Movement state ───────────────────────────────────────────────────────────

let characterYaw = 0;     // facing direction (radians)
let moveSpeed    = 0;     // current signed forward speed

const MAX_SPEED  = 7;     // units/s forward
const ACCEL      = 18;    // units/s² — build-up
const DECEL      = 14;    // units/s² — coast-down when key released
const TURN_RATE  = 2.2;   // radians/s

const cameraTarget = new THREE.Vector3();

// ─── Animation loop ──────────────────────────────────────────────────────────

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  const delta   = Math.min(clock.getDelta(), 0.05);  // cap to avoid spiral on tab-switch
  const elapsed = clock.getElapsedTime();

  // ── Rotation: A/D turn the character ──
  if (keys['KeyA'] || keys['ArrowLeft'])  characterYaw += TURN_RATE * delta;
  if (keys['KeyD'] || keys['ArrowRight']) characterYaw -= TURN_RATE * delta;
  characterGroup.rotation.y = characterYaw;

  // ── Forward / backward: W/S with acceleration ──
  const wantForward  = keys['KeyW'] || keys['ArrowUp'];
  const wantBackward = keys['KeyS'] || keys['ArrowDown'];
  const targetSpeed  = wantForward ? MAX_SPEED : wantBackward ? -MAX_SPEED * 0.55 : 0;

  if (targetSpeed > moveSpeed) {
    moveSpeed = Math.min(moveSpeed + ACCEL * delta, targetSpeed);
  } else if (targetSpeed < moveSpeed) {
    moveSpeed = Math.max(moveSpeed - ACCEL * delta, targetSpeed);
  } else {
    // No key held — decelerate to zero
    if      (moveSpeed > 0) moveSpeed = Math.max(0, moveSpeed - DECEL * delta);
    else if (moveSpeed < 0) moveSpeed = Math.min(0, moveSpeed + DECEL * delta);
  }

  // Forward vector: character's -Z axis rotated by yaw
  const forward = new THREE.Vector3(-Math.sin(characterYaw), 0, -Math.cos(characterYaw));
  characterGroup.position.addScaledVector(forward, moveSpeed * delta);

  // ── Tree sway — shared breeze, amplitude 0.02, period 4s ──
  // Delta added to each branch's resting elevation so sway is natural
  const swayDelta = Math.sin(elapsed * (Math.PI * 2 / 4)) * 0.02;
  for (const { group, baseRotZ } of swayBranches) {
    group.rotation.z = baseRotZ + swayDelta;
  }

  // ── Ash particles — slow drift + gentle sine float ──
  const ashPos = ashParticles.points.geometry.attributes.position;
  const DRIFT  = 0.4;
  for (let i = 0; i < ashParticles.count; i++) {
    let px = ashPos.getX(i) + DRIFT * delta;
    if (px > 160) px -= 320;
    const py = ashParticles.baseY[i]
             + Math.sin(elapsed * 0.4 + ashParticles.phase[i]) * 0.35;
    ashPos.setX(i, px);
    ashPos.setY(i, py);
  }
  ashPos.needsUpdate = true;

  // ── Leg bob while moving ──
  if (Math.abs(moveSpeed) > 0.2) {
    const bob = Math.sin(elapsed * 8) * 0.05;
    characterGroup.children[2].position.y = 0.3 + bob;
    characterGroup.children[3].position.y = 0.3 - bob;
  }

  // ── Camera: fixed offset directly behind character, rotates with yaw ──
  cameraTarget.set(
    characterGroup.position.x + Math.sin(characterYaw) * CAMERA_OFFSET.z,
    characterGroup.position.y + CAMERA_OFFSET.y,
    characterGroup.position.z + Math.cos(characterYaw) * CAMERA_OFFSET.z
  );
  camera.position.lerp(cameraTarget, 0.1);

  const lookAt = characterGroup.position.clone().add(new THREE.Vector3(0, 1.0, 0));
  camera.lookAt(lookAt);

  renderer.render(scene, camera);
}

resize();
animate();
