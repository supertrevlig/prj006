"use strict";

// =============================================================================
// SETTINGS
// =============================================================================
const NAME = "neon-labyrinth";
const PALETTE = {
	background: "#05070e",
	foreground: "#d6f4ff",
	accent: "#3fe7ff",
	accent2: "#ff4fd8",
	muted: "#173547",
	red: "#ff5c7a",
	green: "#62ffc9",
	yellow: "#ffe36b",
	blue: "#4f8dff",
};
const MAZE_W = 19,
	MAZE_H = 19; // odd numbers: walls on the even rows and columns
const CELL = 2.2; // world units per grid cell
const WALL_H = 3.4;
const EYE = 1.62;
const MOVE_TIME = 0.2; // seconds per cell
const TURN_TIME = 0.17; // seconds per 90 degrees
const BUMP_TIME = 0.18;
const VIS = 5; // cells the map reveals down a corridor
const STEP = 1 / 120;

for (const [key, value] of Object.entries(PALETTE))
	document.documentElement.style.setProperty(`--${key}`, value);

// Saved data. Storage can fail or hold junk; the game must still run.
const saved = {
	get(key, fallback) {
		try {
			const v = JSON.parse(localStorage.getItem(`omarchy-game:${NAME}:${key}`));
			return v ?? fallback;
		} catch {
			return fallback;
		}
	},
	set(key, value) {
		try {
			localStorage.setItem(`omarchy-game:${NAME}:${key}`, JSON.stringify(value));
		} catch {}
	},
	remove(key) {
		try {
			localStorage.removeItem(`omarchy-game:${NAME}:${key}`);
		} catch {}
	},
};

// Seeded randomness, so #seed=1 plays the same maze every time.
const launchParam = (name) => new URLSearchParams(location.hash.slice(1)).get(name);
const FIXED_SEED = launchParam("seed") !== null;
let _seed = Number(launchParam("seed") ?? Date.now()) >>> 0;
function random() {
	_seed = (_seed + 0x6d2b79f5) >>> 0;
	let t = Math.imul(_seed ^ (_seed >>> 15), _seed | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Coordinates. Grid cell (x, z) sits at this world position.
const wx = (x) => (x - (MAZE_W - 1) / 2) * CELL;
const wz = (z) => (z - (MAZE_H - 1) / 2) * CELL;
const DIRS = [
	[0, -1],
	[1, 0],
	[0, 1],
	[-1, 0],
]; // north, east, south, west
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// =============================================================================
// RENDERER, SCENE, CAMERA
// =============================================================================
let renderer;
try {
	renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
} catch (error) {
	for (const el of document.querySelectorAll(".screen, #hud, #touch")) el.remove();
	document.body.insertAdjacentHTML(
		"beforeend",
		'<div class="screen show"><div class="card"><span class="eyebrow">HARDWARE FAULT</span><h1>NO 3D</h1><p class="lead">This labyrinth needs WebGL, which the browser could not start on this computer.</p><p class="dim"></p></div></div>',
	);
	document.querySelector(".screen .dim").textContent = error.message;
	throw error;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(PALETTE.background);
scene.fog = new THREE.FogExp2(PALETTE.background, 0.052);

const camera = new THREE.PerspectiveCamera(76, innerWidth / innerHeight, 0.04, 70);
camera.rotation.order = "YXZ";

const composer = new THREE.EffectComposer(renderer);
composer.addPass(new THREE.RenderPass(scene, camera));
const bloom = new THREE.UnrealBloomPass(
	new THREE.Vector2(innerWidth, innerHeight),
	0.65,
	0.5,
	0.86,
);
composer.addPass(bloom);
composer.addPass(new THREE.OutputPass());

scene.add(new THREE.HemisphereLight(0x9fe8ff, 0x071018, 0.8));
const fill = new THREE.DirectionalLight(0xa9dcff, 0.55);
fill.position.set(3, 12, 4);
scene.add(fill);
const playerLight = new THREE.PointLight(new THREE.Color(PALETTE.accent), 34, 17, 1.45);
scene.add(playerLight);
const portalLight = new THREE.PointLight(new THREE.Color(PALETTE.accent2), 9, 12, 1.5);
scene.add(portalLight);

addEventListener("resize", () => {
	camera.aspect = innerWidth / innerHeight;
	camera.updateProjectionMatrix();
	renderer.setSize(innerWidth, innerHeight);
	composer.setSize(innerWidth, innerHeight);
	drawMap();
});

// =============================================================================
// PROCEDURAL TEXTURES
// =============================================================================
function makeCanvas(width, height, paint) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	paint(canvas.getContext("2d"), width, height);
	return canvas;
}
function makeTexture(width, height, paint, repeatX = 1, repeatY = 1) {
	const texture = new THREE.CanvasTexture(makeCanvas(width, height, paint));
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.repeat.set(repeatX, repeatY);
	texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
	return texture;
}

const wallTexture = makeTexture(256, 256, (ctx) => {
	const shade = ctx.createLinearGradient(0, 0, 0, 256);
	shade.addColorStop(0, "#19455e");
	shade.addColorStop(0.5, "#10293a");
	shade.addColorStop(1, "#081520");
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, 256, 256);

	ctx.strokeStyle = "rgba(2, 7, 12, 0.9)";
	ctx.lineWidth = 6;
	ctx.beginPath();
	ctx.moveTo(0, 132);
	ctx.lineTo(256, 132);
	ctx.moveTo(128, 0);
	ctx.lineTo(128, 132);
	ctx.stroke();

	ctx.strokeStyle = "rgba(130, 190, 215, 0.08)";
	ctx.lineWidth = 1;
	for (let x = 12; x < 256; x += 24) {
		ctx.beginPath();
		ctx.moveTo(x, 0);
		ctx.lineTo(x, 132);
		ctx.stroke();
	}

	ctx.fillStyle = "rgba(63, 231, 255, 0.95)";
	ctx.fillRect(0, 28, 256, 4);
	ctx.fillRect(0, 40, 256, 1);
	ctx.fillStyle = "rgba(255, 79, 216, 0.8)";
	ctx.fillRect(0, 238, 256, 2);
	ctx.fillStyle = "rgba(63, 231, 255, 0.5)";
	for (let x = 18; x < 256; x += 48) ctx.fillRect(x, 34, 16, 2);

	ctx.fillStyle = "rgba(150, 205, 225, 0.16)";
	for (let y = 72; y < 128; y += 20) ctx.fillRect(8, y, 2, 2);
	for (let y = 72; y < 128; y += 20) ctx.fillRect(246, y, 2, 2);
});

const wallGlow = makeTexture(256, 256, (ctx) => {
	ctx.fillStyle = "#000000";
	ctx.fillRect(0, 0, 256, 256);
	ctx.fillStyle = "rgb(63, 231, 255)";
	ctx.fillRect(0, 28, 256, 4);
	ctx.fillStyle = "rgba(63, 231, 255, 0.35)";
	ctx.fillRect(0, 40, 256, 1);
	ctx.fillStyle = "rgba(255, 79, 216, 0.7)";
	ctx.fillRect(0, 238, 256, 2);
	ctx.fillStyle = "rgba(63, 231, 255, 0.5)";
	for (let x = 18; x < 256; x += 48) ctx.fillRect(x, 34, 16, 2);
	ctx.fillStyle = "rgba(130, 220, 255, 0.08)";
	ctx.fillRect(126, 0, 2, 132);
	ctx.fillRect(0, 130, 256, 2);
});

const floorTexture = makeTexture(
	128,
	128,
	(ctx) => {
		ctx.fillStyle = "#071018";
		ctx.fillRect(0, 0, 128, 128);
		const shade = ctx.createRadialGradient(64, 64, 6, 64, 64, 86);
		shade.addColorStop(0, "rgba(24, 58, 78, 0.5)");
		shade.addColorStop(1, "rgba(3, 8, 12, 0)");
		ctx.fillStyle = shade;
		ctx.fillRect(0, 0, 128, 128);
		ctx.strokeStyle = "rgba(63, 231, 255, 0.7)";
		ctx.lineWidth = 2;
		ctx.strokeRect(1, 1, 126, 126);
		ctx.strokeStyle = "rgba(63, 231, 255, 0.10)";
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(64, 6);
		ctx.lineTo(64, 122);
		ctx.moveTo(6, 64);
		ctx.lineTo(122, 64);
		ctx.stroke();
		ctx.fillStyle = "rgba(63, 231, 255, 0.7)";
		for (const [x, y] of [
			[10, 10],
			[118, 10],
			[10, 118],
			[118, 118],
		])
			ctx.fillRect(x - 1, y - 1, 3, 3);
	},
	MAZE_W,
	MAZE_H,
);

const floorGlow = makeTexture(
	128,
	128,
	(ctx) => {
		ctx.fillStyle = "#000000";
		ctx.fillRect(0, 0, 128, 128);
		ctx.strokeStyle = "rgba(63, 231, 255, 0.7)";
		ctx.lineWidth = 2;
		ctx.strokeRect(1, 1, 126, 126);
		ctx.fillStyle = "rgba(63, 231, 255, 0.8)";
		for (const [x, y] of [
			[10, 10],
			[118, 10],
			[10, 118],
			[118, 118],
		])
			ctx.fillRect(x - 1, y - 1, 3, 3);
	},
	MAZE_W,
	MAZE_H,
);

const ceilingTexture = makeTexture(
	128,
	128,
	(ctx) => {
		ctx.fillStyle = "#04080d";
		ctx.fillRect(0, 0, 128, 128);
		ctx.strokeStyle = "rgba(120, 180, 205, 0.09)";
		ctx.lineWidth = 1;
		ctx.strokeRect(2, 2, 124, 124);
		ctx.fillStyle = "rgba(63, 231, 255, 0.10)";
		ctx.fillRect(40, 63, 48, 2);
	},
	MAZE_W,
	MAZE_H,
);

const sparkTexture = makeTexture(32, 32, (ctx) => {
	const glow = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
	glow.addColorStop(0, "rgba(255, 255, 255, 1)");
	glow.addColorStop(0.35, "rgba(180, 250, 255, 0.65)");
	glow.addColorStop(1, "rgba(0, 0, 0, 0)");
	ctx.fillStyle = glow;
	ctx.fillRect(0, 0, 32, 32);
});
sparkTexture.wrapS = sparkTexture.wrapT = THREE.ClampToEdgeWrapping;
sparkTexture.repeat.set(1, 1);

// =============================================================================
// WORLD
// =============================================================================
const floorMaterial = new THREE.MeshStandardMaterial({
	map: floorTexture,
	emissiveMap: floorGlow,
	emissive: 0xffffff,
	emissiveIntensity: 0.8,
	roughness: 0.42,
	metalness: 0.55,
});
const floorMesh = new THREE.Mesh(
	new THREE.PlaneGeometry(MAZE_W * CELL, MAZE_H * CELL),
	floorMaterial,
);
floorMesh.rotation.x = -Math.PI / 2;
scene.add(floorMesh);

const ceilingMesh = new THREE.Mesh(
	new THREE.PlaneGeometry(MAZE_W * CELL, MAZE_H * CELL),
	new THREE.MeshBasicMaterial({ map: ceilingTexture, color: 0xbcd6e0 }),
);
ceilingMesh.rotation.x = Math.PI / 2;
ceilingMesh.position.y = WALL_H;
scene.add(ceilingMesh);

const wallGeometry = new THREE.BoxGeometry(CELL, WALL_H, CELL);
const wallMaterial = new THREE.MeshStandardMaterial({
	map: wallTexture,
	emissiveMap: wallGlow,
	emissive: 0xffffff,
	emissiveIntensity: 1.1,
	roughness: 0.5,
	metalness: 0.5,
});
const wallMesh = new THREE.InstancedMesh(wallGeometry, wallMaterial, MAZE_W * MAZE_H);
wallMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
wallMesh.frustumCulled = false;
scene.add(wallMesh);
const wallDummy = new THREE.Object3D();

// Portal -------------------------------------------------------------------
const portal = new THREE.Group();
portal.position.y = 0;
scene.add(portal);
portal.visible = false;

const ringGeometryOuter = new THREE.TorusGeometry(0.82, 0.045, 10, 72);
const ringGeometryInner = new THREE.TorusGeometry(0.62, 0.025, 8, 64);
const ringMaterialA = new THREE.MeshStandardMaterial({
	color: PALETTE.accent2,
	emissive: new THREE.Color(PALETTE.accent2),
	emissiveIntensity: 1.5,
	roughness: 0.25,
	metalness: 0.6,
});
const ringMaterialB = new THREE.MeshStandardMaterial({
	color: PALETTE.accent,
	emissive: new THREE.Color(PALETTE.accent),
	emissiveIntensity: 1.3,
	roughness: 0.2,
	metalness: 0.7,
});
const ringA = new THREE.Mesh(ringGeometryOuter, ringMaterialA);
const ringB = new THREE.Mesh(ringGeometryInner, ringMaterialB);
const ringC = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.018, 6, 72), ringMaterialB);
for (const ring of [ringA, ringB, ringC]) {
	ring.position.y = 1.62;
	portal.add(ring);
}
ringB.rotation.z = 0.7;
ringC.rotation.z = -0.4;

const portalMaterial = new THREE.ShaderMaterial({
	uniforms: {
		uTime: { value: 0 },
		uA: { value: new THREE.Color(PALETTE.accent) },
		uB: { value: new THREE.Color(PALETTE.accent2) },
	},
	vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
	fragmentShader: `
		varying vec2 vUv;
		uniform float uTime;
		uniform vec3 uA;
		uniform vec3 uB;
		void main() {
			vec2 p = vUv * 2.0 - 1.0;
			float r = length(p);
			if (r > 1.0) discard;
			float a = atan(p.y, p.x);
			float swirl = 0.5 + 0.5 * sin(a * 6.0 + r * 20.0 - uTime * 4.0);
			float core = pow(max(0.0, 1.0 - r), 2.0);
			vec3 col = mix(uB, uA, swirl);
			col *= 0.3 + swirl * 0.4;
			col += uA * core * 0.9;
			float alpha = smoothstep(1.0, 0.75, r) * (0.4 + 0.5 * swirl);
			gl_FragColor = vec4(col, alpha);
		}`,
	transparent: true,
	blending: THREE.AdditiveBlending,
	depthWrite: false,
	side: THREE.DoubleSide,
});
const portalDisc = new THREE.Mesh(new THREE.CircleGeometry(0.62, 56), portalMaterial);
portalDisc.position.y = 1.62;
portal.add(portalDisc);

const portalParticlesGeometry = new THREE.BufferGeometry();
const PORTAL_SPARKS = 150;
{
	const positions = new Float32Array(PORTAL_SPARKS * 3);
	for (let i = 0; i < PORTAL_SPARKS; i++) {
		const angle = random() * Math.PI * 2;
		const radius = 0.66 + random() * 0.5;
		positions[i * 3] = Math.cos(angle) * radius;
		positions[i * 3 + 1] = Math.sin(angle) * radius;
		positions[i * 3 + 2] = (random() - 0.5) * 0.16;
	}
	portalParticlesGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
}
const portalParticles = new THREE.Points(
	portalParticlesGeometry,
	new THREE.PointsMaterial({
		map: sparkTexture,
		color: new THREE.Color(PALETTE.accent),
		size: 0.07,
		transparent: true,
		opacity: 0.9,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		sizeAttenuation: true,
	}),
);
portalParticles.position.y = 1.62;
portal.add(portalParticles);

// Dust ---------------------------------------------------------------------
const DUST_COUNT = 340;
const dustGeometry = new THREE.BufferGeometry();
dustGeometry.setAttribute(
	"position",
	new THREE.BufferAttribute(new Float32Array(DUST_COUNT * 3), 3),
);
const dust = new THREE.Points(
	dustGeometry,
	new THREE.PointsMaterial({
		map: sparkTexture,
		color: new THREE.Color(PALETTE.accent),
		size: 0.03,
		transparent: true,
		opacity: 0.4,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		sizeAttenuation: true,
	}),
);
dust.frustumCulled = false;
scene.add(dust);

// Junction markers: small glowing dots on the floor where corridors branch,
// so the maze has landmarks to navigate by.
const markerGeometry = new THREE.BufferGeometry();
markerGeometry.setAttribute(
	"position",
	new THREE.BufferAttribute(new Float32Array(MAZE_W * MAZE_H * 3), 3),
);
const markers = new THREE.Points(
	markerGeometry,
	new THREE.PointsMaterial({
		map: sparkTexture,
		color: new THREE.Color(PALETTE.accent2),
		size: 0.16,
		transparent: true,
		opacity: 0.75,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		sizeAttenuation: true,
	}),
);
markers.frustumCulled = false;
scene.add(markers);

// =============================================================================
// MAZE GENERATION
// =============================================================================
let grid = [];
let seen = [];
let distExit = [];
let maxExitDistance = 1;
let startCell = { x: 1, z: 1 };
let exitCell = { x: 1, z: 1 };

function generateMaze() {
	grid = Array.from({ length: MAZE_H }, () => Array.from({ length: MAZE_W }, () => 1));
	const stack = [{ x: 1, z: 1 }];
	grid[1][1] = 0;

	while (stack.length) {
		const current = stack[stack.length - 1];
		const options = [];
		for (const [dx, dz] of DIRS) {
			const nx = current.x + dx * 2,
				nz = current.z + dz * 2;
			if (nx > 0 && nx < MAZE_W - 1 && nz > 0 && nz < MAZE_H - 1 && grid[nz][nx] === 1) {
				options.push([nx, nz, dx, dz]);
			}
		}
		if (!options.length) {
			stack.pop();
			continue;
		}
		const [nx, nz, dx, dz] = options[Math.floor(random() * options.length)];
		grid[current.z + dz][current.x + dx] = 0;
		grid[nz][nx] = 0;
		stack.push({ x: nx, z: nz });
	}

	// Braid the maze a little: open some walls that separate two corridors,
	// so the labyrinth has loops and a few ways around every dead end.
	for (let z = 1; z < MAZE_H - 1; z++) {
		for (let x = 1; x < MAZE_W - 1; x++) {
			if (grid[z][x] !== 1) continue;
			const horizontal =
				grid[z][x - 1] === 0 &&
				grid[z][x + 1] === 0 &&
				grid[z - 1][x] === 1 &&
				grid[z + 1][x] === 1;
			const vertical =
				grid[z - 1][x] === 0 &&
				grid[z + 1][x] === 0 &&
				grid[z][x - 1] === 1 &&
				grid[z][x + 1] === 1;
			if ((horizontal || vertical) && random() < 0.13) grid[z][x] = 0;
		}
	}

	const corners = [
		[1, 1],
		[1, MAZE_W - 2],
		[MAZE_H - 2, 1],
		[MAZE_H - 2, MAZE_W - 2],
	];
	const corner = corners[Math.floor(random() * corners.length)];
	startCell = { x: corner[0], z: corner[1] };

	const fromStart = bfs(startCell.x, startCell.z);
	let farthest = -1;
	exitCell = { x: startCell.x, z: startCell.z };
	for (let z = 1; z < MAZE_H; z += 2) {
		for (let x = 1; x < MAZE_W; x += 2) {
			const d = fromStart[z][x];
			if (d > farthest) {
				farthest = d;
				exitCell = { x, z };
			}
		}
	}

	distExit = bfs(exitCell.x, exitCell.z);
	maxExitDistance = 1;
	for (let z = 0; z < MAZE_H; z++) {
		for (let x = 0; x < MAZE_W; x++)
			if (distExit[z][x] > maxExitDistance) maxExitDistance = distExit[z][x];
	}

	seen = Array.from({ length: MAZE_H }, () => Array.from({ length: MAZE_W }, () => 0));
}

function bfs(sx, sz) {
	const distance = Array.from({ length: MAZE_H }, () => Array.from({ length: MAZE_W }, () => -1));
	const queue = [[sx, sz]];
	distance[sz][sx] = 0;
	for (let head = 0; head < queue.length; head++) {
		const [x, z] = queue[head];
		for (const [dx, dz] of DIRS) {
			const nx = x + dx,
				nz = z + dz;
			if (nx < 0 || nx >= MAZE_W || nz < 0 || nz >= MAZE_H) continue;
			if (grid[nz][nx] !== 0 || distance[nz][nx] !== -1) continue;
			distance[nz][nx] = distance[z][x] + 1;
			queue.push([nx, nz]);
		}
	}
	return distance;
}

function layoutWalls() {
	let count = 0;
	for (let z = 0; z < MAZE_H; z++) {
		for (let x = 0; x < MAZE_W; x++) {
			if (grid[z][x] !== 1) continue;
			wallDummy.position.set(wx(x), WALL_H / 2, wz(z));
			wallDummy.rotation.set(0, 0, 0);
			wallDummy.updateMatrix();
			wallMesh.setMatrixAt(count++, wallDummy.matrix);
		}
	}
	wallMesh.count = count;
	wallMesh.instanceMatrix.needsUpdate = true;
}

function scatterDust() {
	const positions = dustGeometry.attributes.position.array;
	for (let i = 0; i < DUST_COUNT; i++) {
		let x = 1,
			z = 1,
			tries = 0;
		do {
			x = 1 + Math.floor(random() * (MAZE_W - 2));
			z = 1 + Math.floor(random() * (MAZE_H - 2));
		} while (grid[z][x] !== 0 && tries++ < 40);
		positions[i * 3] = wx(x) + (random() - 0.5) * CELL;
		positions[i * 3 + 1] = 0.2 + random() * (WALL_H - 0.5);
		positions[i * 3 + 2] = wz(z) + (random() - 0.5) * CELL;
	}
	dustGeometry.attributes.position.needsUpdate = true;
}

function layoutMarkers() {
	const positions = markerGeometry.attributes.position.array;
	let count = 0;
	for (let z = 1; z < MAZE_H - 1; z++) {
		for (let x = 1; x < MAZE_W - 1; x++) {
			if (grid[z][x] !== 0) continue;
			let open = 0;
			for (const [dx, dz] of DIRS) if (grid[z + dz][x + dx] === 0) open++;
			if (open < 3) continue;
			positions[count * 3] = wx(x);
			positions[count * 3 + 1] = 0.08;
			positions[count * 3 + 2] = wz(z);
			count++;
		}
	}
	markerGeometry.setDrawRange(0, count);
	markerGeometry.attributes.position.needsUpdate = true;
}

function revealAround(cx, cz) {
	const mark = (x, z) => {
		if (x < 0 || x >= MAZE_W || z < 0 || z >= MAZE_H) return;
		seen[z][x] = 1;
	};
	mark(cx, cz);
	for (const [dx, dz] of DIRS) {
		let x = cx + dx,
			z = cz + dz;
		for (let i = 0; i < VIS; i++) {
			if (x < 0 || x >= MAZE_W || z < 0 || z >= MAZE_H) break;
			mark(x, z);
			if (grid[z][x] === 1) break;
			x += dx;
			z += dz;
		}
	}
	// Walls bordering a visible corridor belong on the map too.
	for (let z = 0; z < MAZE_H; z++) {
		for (let x = 0; x < MAZE_W; x++) {
			if (grid[z][x] !== 1) continue;
			if (
				(x > 0 && seen[z][x - 1]) ||
				(x < MAZE_W - 1 && seen[z][x + 1]) ||
				(z > 0 && seen[z - 1][x]) ||
				(z < MAZE_H - 1 && seen[z + 1][x])
			)
				seen[z][x] = 1;
		}
	}
}

// =============================================================================
// GAME STATE
// =============================================================================
let state = "title";
let cell = { x: 1, z: 1 };
let dir = 0;
let yaw = 0;
let move = null;
let turn = null;
let pendingTurn = 0;
let bumpT = 0;
let bumpSign = 1;
let bumpCooldown = 0;
let steps = 0;
let time = 0;
let winning = 0;
let winFromX = 0;
let winFromZ = 0;
let shake = 0;
let elapsed = 0;
let best = FIXED_SEED ? null : saved.get("best", null);

const $ = (id) => document.getElementById(id);
const mapCanvas = $("map");
const mapContext = mapCanvas.getContext("2d");
const MAP_SIZE = 152;
const mapScale = Math.min(devicePixelRatio || 1, 2);
mapCanvas.width = MAP_SIZE * mapScale;
mapCanvas.height = MAP_SIZE * mapScale;
mapContext.scale(mapScale, mapScale);

const barsElement = $("bars");
const bars = [];
for (let i = 0; i < 10; i++) {
	const bar = document.createElement("i");
	barsElement.append(bar);
	bars.push(bar);
}

$("best").textContent = best === null ? "—" : formatTime(best);
$("title-best").textContent = best === null ? "—" : formatTime(best);

function formatTime(value) {
	const minutes = Math.floor(value / 60);
	const seconds = value - minutes * 60;
	return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}

function normaliseAngle(angle) {
	return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function signalValue() {
	const d = distExit[cell.z]?.[cell.x] ?? maxExitDistance;
	return winning ? 1 : clamp01(1 - d / maxExitDistance);
}

// =============================================================================
// ROUND
// =============================================================================
function reset() {
	generateMaze();
	layoutWalls();
	scatterDust();
	layoutMarkers();

	portal.position.set(wx(exitCell.x), 0, wz(exitCell.z));
	portal.visible = true;
	portal.scale.setScalar(1);
	portalLight.position.set(wx(exitCell.x), 1.62, wz(exitCell.z));
	portalLight.intensity = 9;

	cell = { x: startCell.x, z: startCell.z };
	dir = 0;
	for (let i = 0; i < 4; i++) {
		const nx = cell.x + DIRS[i][0],
			nz = cell.z + DIRS[i][1];
		if (grid[nz]?.[nx] === 0) {
			dir = i;
			break;
		}
	}
	yaw = (-dir * Math.PI) / 2;
	move = null;
	turn = null;
	pendingTurn = 0;
	bumpT = 0;
	bumpCooldown = 0;
	steps = 0;
	time = 0;
	winning = 0;
	shake = 0;
	camera.fov = 76;
	camera.updateProjectionMatrix();

	revealAround(cell.x, cell.z);
	drawMap();
	updateHud(true);
}

function startRound() {
	reset();
	$("best").textContent = best === null ? "—" : formatTime(best);
	$("title-best").textContent = best === null ? "—" : formatTime(best);
	_stepPressed.clear();
	show("playing");
	unlockSound();
	sound(392, 0.1, "sine", 587, 0.05, 0);
	sound(587, 0.14, "sine", 784, 0.05, 0.09);
}

function endRound(won, { title, detail } = {}) {
	if (state !== "playing") return;
	let isBest = false;
	if (won && (best === null || time < best)) {
		isBest = true;
		best = time;
		if (!FIXED_SEED) saved.set("best", best);
	}
	$("over-title").textContent = title ?? (won ? "PORTAL REACHED" : "SIGNAL LOST");
	$("over-detail").textContent = detail ?? "";
	$("over-best").textContent = isBest
		? "NEW BEST TIME"
		: best === null
			? ""
			: `BEST TIME ${formatTime(best)}`;
	$("best").textContent = best === null ? "—" : formatTime(best);
	$("title-best").textContent = best === null ? "—" : formatTime(best);
	if (won) sound(523.25, 0.9, "sine", 523.25, 0.07);
	show(won ? "won" : "over");
}

// =============================================================================
// MOVEMENT
// =============================================================================
function tryMove(sign) {
	const [dx, dz] = DIRS[dir];
	const nx = cell.x + dx * sign,
		nz = cell.z + dz * sign;
	if (nx >= 0 && nx < MAZE_W && nz >= 0 && nz < MAZE_H && grid[nz][nx] === 0) {
		move = { fx: wx(cell.x), fz: wz(cell.z), tx: wx(nx), tz: wz(nz), toX: nx, toZ: nz, t: 0 };
		steps++;
		updateHud(true);
		noise(0.045, 0.035, 820);
		sound(82, 0.08, "sine", 52, 0.03);
	} else if (bumpCooldown <= 0) {
		bumpCooldown = 0.34;
		bumpT = BUMP_TIME;
		bumpSign = sign;
		shake = 0.22;
		noise(0.18, 0.16, 240);
		sound(95, 0.12, "square", 58, 0.04);
	}
}

function startWin() {
	if (winning) return;
	winning = 0.0001;
	winFromX = camera.position.x;
	winFromZ = camera.position.z;
	shake = 0.35;
	portal.scale.setScalar(1.15);
	$("flash").classList.add("on");
	setTimeout(() => $("flash").classList.remove("on"), 800);
	noise(0.9, 0.12, 1300);
	[523.25, 659.25, 783.99, 1046.5].forEach((freq, i) =>
		sound(freq, 0.7, "sine", freq, 0.06, i * 0.1),
	);
	sound(130.81, 1.4, "triangle", 65.41, 0.05);
	drawMap();
}

function update(dt) {
	if (winning) {
		winning += dt;
		if (winning >= 1.25) {
			endRound(true, {
				title: "PORTAL REACHED",
				detail: `Escaped in ${formatTime(time)} · ${steps} ${steps === 1 ? "step" : "steps"}`,
			});
		}
		return;
	}

	time += dt;
	if (bumpCooldown > 0) bumpCooldown -= dt;
	if (bumpT > 0) bumpT = Math.max(0, bumpT - dt);

	if (wasPressed("left")) pendingTurn = -1;
	else if (wasPressed("right")) pendingTurn = 1;

	if (move) {
		move.t += dt / MOVE_TIME;
		if (move.t >= 1) {
			cell.x = move.toX;
			cell.z = move.toZ;
			move = null;
			revealAround(cell.x, cell.z);
			updateHud(true);
			if (cell.x === exitCell.x && cell.z === exitCell.z) {
				startWin();
				return;
			}
		}
	} else if (turn) {
		turn.t += dt / TURN_TIME;
		if (turn.t >= 1) {
			yaw = normaliseAngle(turn.to);
			turn = null;
		}
	} else if (pendingTurn) {
		dir = (dir + (pendingTurn < 0 ? 3 : 1)) % 4;
		turn = {
			from: yaw,
			to: yaw + (pendingTurn < 0 ? Math.PI / 2 : -Math.PI / 2),
			t: 0,
			sign: pendingTurn,
		};
		pendingTurn = 0;
		sound(320, 0.075, "sine", 470, 0.025);
	} else if (isHeld("up")) {
		tryMove(1);
	} else if (isHeld("down")) {
		tryMove(-1);
	}
}

// =============================================================================
// DRAWING THE WORLD
// =============================================================================
function drawWalkCamera() {
	let px = wx(cell.x),
		pz = wz(cell.z),
		py = EYE;
	let displayYaw = yaw,
		roll = 0;

	if (move) {
		const t = clamp01(move.t);
		px = lerp(move.fx, move.tx, t);
		pz = lerp(move.fz, move.tz, t);
		py += Math.sin(t * Math.PI) * 0.05;
	}
	if (turn) {
		const t = easeInOut(clamp01(turn.t));
		displayYaw = lerp(turn.from, turn.to, t);
		roll = Math.sin(t * Math.PI) * turn.sign * 0.045;
	}
	if (bumpT > 0) {
		const progress = 1 - bumpT / BUMP_TIME;
		const push = Math.sin(progress * Math.PI) * 0.16 * bumpSign;
		px += DIRS[dir][0] * push;
		pz += DIRS[dir][1] * push;
		py -= Math.sin(progress * Math.PI) * 0.02;
	}

	const sway = Math.sin(elapsed * 1.8) * 0.008;
	camera.position.set(px, py + sway, pz);
	camera.rotation.set(0, displayYaw, roll);
	playerLight.position.set(px, py + 0.3, pz);
}

function drawWinCamera() {
	const t = clamp01(winning / 1.12);
	const ease = easeInOut(t);
	const px = lerp(winFromX, portal.position.x, ease);
	const pz = lerp(winFromZ, portal.position.z, ease);
	camera.position.set(px, lerp(EYE, 1.6, ease) + Math.sin(t * Math.PI) * 0.1, pz);
	camera.lookAt(portal.position.x, 1.58, portal.position.z);
	camera.rotateZ(Math.sin(t * Math.PI * 2) * 0.1 * (1 - t));
	camera.fov = lerp(76, 102, ease);
	camera.updateProjectionMatrix();
	playerLight.position.copy(camera.position);
}

function updatePortal() {
	ringA.rotation.z = elapsed * 0.55;
	ringB.rotation.z = 0.7 - elapsed * 1.1;
	ringC.rotation.x = elapsed * 0.35;
	ringC.rotation.y = elapsed * 0.22;
	portalParticles.rotation.z = elapsed * 0.8;
	portalMaterial.uniforms.uTime.value = elapsed;
	const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.7);
	portalLight.intensity = 8 + pulse * 4 + (winning ? Math.min(winning, 1) * 22 : 0);
	portalLight.position.set(portal.position.x, 1.62, portal.position.z);
}

function draw() {
	updatePortal();
	if (winning) {
		if (state === "playing") drawWinCamera();
	} else {
		drawWalkCamera();
	}
	portal.rotation.y = Math.atan2(
		camera.position.x - portal.position.x,
		camera.position.z - portal.position.z,
	);

	const shakeX = (Math.random() - 0.5) * shake;
	const shakeY = (Math.random() - 0.5) * shake;
	camera.position.x += shakeX;
	camera.position.y += shakeY;

	// Dust drifts very slowly, so the air has depth.
	dust.rotation.y = Math.sin(elapsed * 0.06) * 0.04;
}

// =============================================================================
// MAP AND HUD
// =============================================================================
function drawMap() {
	const S = MAP_SIZE;
	const size = S / MAZE_W;
	mapContext.clearRect(0, 0, S, S);
	mapContext.fillStyle = "rgba(3, 9, 14, 0.92)";
	mapContext.fillRect(0, 0, S, S);

	for (let z = 0; z < MAZE_H; z++) {
		for (let x = 0; x < MAZE_W; x++) {
			if (!seen[z][x]) continue;
			if (grid[z][x] === 1) {
				mapContext.fillStyle = "rgba(52, 92, 116, 0.9)";
			} else {
				mapContext.fillStyle = "rgba(63, 231, 255, 0.3)";
			}
			mapContext.fillRect(x * size, z * size, size, size);
		}
	}

	if (seen[exitCell.z][exitCell.x]) {
		const pulse = 0.5 + 0.5 * Math.sin(elapsed * 5);
		const cx = (exitCell.x + 0.5) * size;
		const cz = (exitCell.z + 0.5) * size;
		mapContext.save();
		mapContext.shadowColor = PALETTE.accent2;
		mapContext.shadowBlur = 8 + pulse * 8;
		mapContext.fillStyle = PALETTE.accent2;
		mapContext.beginPath();
		mapContext.arc(cx, cz, size * (0.24 + pulse * 0.08), 0, Math.PI * 2);
		mapContext.fill();
		mapContext.restore();
	}

	const px = (cell.x + 0.5) * size;
	const pz = (cell.z + 0.5) * size;
	mapContext.save();
	mapContext.translate(px, pz);
	mapContext.rotate((dir * Math.PI) / 2);
	mapContext.shadowColor = PALETTE.accent;
	mapContext.shadowBlur = 12;
	mapContext.fillStyle = PALETTE.accent;
	mapContext.beginPath();
	mapContext.moveTo(0, -size * 0.7);
	mapContext.lineTo(size * 0.46, size * 0.42);
	mapContext.lineTo(-size * 0.46, size * 0.42);
	mapContext.closePath();
	mapContext.fill();
	mapContext.restore();

	mapContext.strokeStyle = "rgba(63, 231, 255, 0.28)";
	mapContext.lineWidth = 1;
	mapContext.strokeRect(0.5, 0.5, S - 1, S - 1);
}

let lastBars = -1;
let lastSteps = -1;
let lastTimerText = "";

function updateHud(force = false) {
	const timerText = formatTime(time);
	if (timerText !== lastTimerText) {
		$("timer").textContent = timerText;
		lastTimerText = timerText;
	}
	if (force || steps !== lastSteps) {
		$("steps").textContent = steps;
		lastSteps = steps;
	}
	const value = signalValue();
	const count = Math.round(value * 10);
	if (force || count !== lastBars) {
		lastBars = count;
		bars.forEach((bar, i) => {
			bar.className = i < count ? (i >= 7 ? "on hot" : "on") : "";
		});
	}
}

// =============================================================================
// SOUND
// =============================================================================
let audio = null;
let muted = saved.get("muted", false);
let ambientGain = null;

function startAudio() {
	audio = new AudioContext();
	const master = audio.createGain();
	master.gain.value = 0;
	master.connect(audio.destination);
	const filter = audio.createBiquadFilter();
	filter.type = "lowpass";
	filter.frequency.value = 240;
	const one = audio.createOscillator();
	one.type = "sawtooth";
	one.frequency.value = 41.2;
	const two = audio.createOscillator();
	two.type = "sine";
	two.frequency.value = 55;
	const three = audio.createOscillator();
	three.type = "sine";
	three.frequency.value = 82.6;
	three.detune.value = 7;
	one.connect(filter);
	two.connect(filter);
	three.connect(filter);
	filter.connect(master);
	one.start();
	two.start();
	three.start();
	master.gain.value = muted ? 0 : 0.018;
	ambientGain = master;
}

function unlockSound() {
	try {
		if (!audio) startAudio();
		audio.resume();
	} catch {}
}

function sound(
	freq = 440,
	seconds = 0.1,
	type = "square",
	slideTo = freq,
	volume = 0.15,
	delay = 0,
) {
	if (muted || audio?.state !== "running") return;
	const t = audio.currentTime + delay;
	const osc = audio.createOscillator();
	const gain = audio.createGain();
	osc.type = type;
	osc.frequency.setValueAtTime(freq, t);
	osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t + seconds);
	gain.gain.setValueAtTime(volume, t);
	gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
	osc.connect(gain).connect(audio.destination);
	osc.start(t);
	osc.stop(t + seconds + 0.02);
}

function noise(seconds = 0.15, volume = 0.2, tone = 2000) {
	if (muted || audio?.state !== "running") return;
	const t = audio.currentTime;
	const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * seconds), audio.sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
	const source = audio.createBufferSource();
	const filter = audio.createBiquadFilter();
	const gain = audio.createGain();
	source.buffer = buffer;
	filter.type = "lowpass";
	filter.frequency.value = tone;
	gain.gain.setValueAtTime(volume, t);
	gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
	source.connect(filter).connect(gain).connect(audio.destination);
	source.start(t);
}

function updateAmbient() {
	if (!ambientGain || audio?.state !== "running") return;
	const target = muted ? 0 : 0.01 + signalValue() * 0.028 + (winning ? 0.025 : 0);
	ambientGain.gain.setTargetAtTime(target, audio.currentTime, 0.3);
}

// =============================================================================
// INPUT
// =============================================================================
const ACTIONS = {
	left: ["ArrowLeft", "KeyA"],
	right: ["ArrowRight", "KeyD"],
	up: ["ArrowUp", "KeyW"],
	down: ["ArrowDown", "KeyS"],
	action: ["Space", "Enter"],
	pause: ["Escape", "KeyP"],
	mute: ["KeyM"],
	help: ["Slash"],
	restart: ["KeyR"],
};
const _held = new Set();
const _pressed = new Set();
const _stepPressed = new Set();
let _inStep = false;
const isHeld = (action) => ACTIONS[action].some((code) => _held.has(code));
const wasPressed = (action) =>
	ACTIONS[action].some((code) => (_inStep ? _stepPressed : _pressed).has(code));

addEventListener("keydown", (event) => {
	if (Object.values(ACTIONS).flat().includes(event.code)) event.preventDefault();
	if (!event.repeat) {
		_pressed.add(event.code);
		_stepPressed.add(event.code);
	}
	_held.add(event.code);
	unlockSound();
});
addEventListener("keyup", (event) => _held.delete(event.code));
addEventListener("blur", () => _held.clear());

renderer.domElement.addEventListener("pointerdown", () => unlockSound());
renderer.domElement.addEventListener("contextmenu", (event) => event.preventDefault());
document.addEventListener("mousedown", (event) => {
	if (event.target.closest("button")) event.preventDefault();
});

for (const button of document.querySelectorAll("#touch button")) {
	const code = button.dataset.code;
	button.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		unlockSound();
		_held.add(code);
		_pressed.add(code);
		_stepPressed.add(code);
		try {
			button.setPointerCapture(event.pointerId);
		} catch {}
	});
	const release = () => _held.delete(code);
	button.addEventListener("pointerup", release);
	button.addEventListener("pointercancel", release);
	button.addEventListener("lostpointercapture", release);
}

for (const id of ["title", "over"]) {
	$(id).addEventListener("pointerdown", () => {
		if (state === "title" || state === "won" || state === "over") startRound();
	});
}

// =============================================================================
// SCREENS AND THE LOOP
// =============================================================================
function show(next) {
	state = next;
	for (const id of ["title", "paused", "over", "help"]) {
		$(id).classList.toggle("show", id === next || (id === "over" && next === "won"));
	}
	document.body.classList.toggle("playing", next === "playing");
	document.body.classList.toggle("paused", next === "paused");
}

let helpFrom = "title";
const clock = new THREE.Clock();
let accumulator = 0;
let mapTimer = 0;

function frame() {
	const dt = Math.min(clock.getDelta(), 0.1);
	elapsed += dt;

	if (wasPressed("mute")) {
		muted = !muted;
		saved.set("muted", muted);
		if (ambientGain) ambientGain.gain.setTargetAtTime(muted ? 0 : 0.018, audio.currentTime, 0.05);
	}

	let simulating = false;
	if (state === "help") {
		if (_pressed.size) show(helpFrom);
	} else if (wasPressed("help")) {
		helpFrom = state;
		show("help");
	} else if (state === "title" || state === "won" || state === "over") {
		if (
			wasPressed("action") ||
			wasPressed("up") ||
			wasPressed("down") ||
			wasPressed("left") ||
			wasPressed("right")
		)
			startRound();
	} else if (state === "paused") {
		if (wasPressed("pause")) show("playing");
		else if (wasPressed("restart")) startRound();
	} else if (state === "playing") {
		if (wasPressed("pause") && !winning) show("paused");
		else simulating = true;
	}

	if (simulating && state === "playing") {
		accumulator += dt;
		for (let count = 0; accumulator >= STEP && count < 12 && state === "playing"; count++) {
			_inStep = true;
			update(STEP);
			_inStep = false;
			_stepPressed.clear();
			accumulator -= STEP;
		}
	}
	if (state !== "playing") {
		accumulator = 0;
		_stepPressed.clear();
	}
	_pressed.clear();

	draw();
	updateAmbient();
	updateHud();

	mapTimer -= dt;
	if (mapTimer <= 0) {
		mapTimer = 0.1;
		drawMap();
	}

	shake = Math.max(0, shake - dt * 2.2);
	composer.render();
}

// =============================================================================
// START
// =============================================================================
reset();
show("title");
renderer.setAnimationLoop(frame);
