import * as THREE from "three";
import type { Console } from "./consoles.js";

/** The consoles rendered with the shared console surface shader. */
export type ConsoleKind = Exclude<Console, "psx">;

export type ConsolePalette = {
  readonly sky: string;
  readonly fog: string;
  readonly accent: string;
};

export type ConsoleScene = {
  readonly palette: Pick<ConsolePalette, "fog" | "accent">;
  readonly fog: readonly [number, number];
};

export type ConsoleMaterialFlags = {
  /** Use RGBA vertex colors as a surface tint. */
  readonly vertexColors?: boolean;
  /** Read the exported island cap mask from the vertex color's red channel. */
  readonly cap?: boolean;
};

const KEY_DIR: THREE.Vector3 = new THREE.Vector3(0.45, 0.8, 0.35).normalize();

const SURFACE_VERTEX: string = `
uniform vec3 keyDir;
uniform vec2 fogRange;
#if defined(USE_VERTEX_TINT) || defined(USE_CAP_MASK)
attribute vec4 color;
#endif
varying vec2 vUv;
varying vec3 vLight;
varying vec3 vSpecular;
varying float vDepth;
varying float vFog;
varying float vCap;
varying float vSlabZ;
varying vec3 vTint;
void main() {
  vUv = uv;
  vSlabZ = position.z;
#ifdef USE_CAP_MASK
  vCap = color.r;
#else
  vCap = 0.0;
#endif
#ifdef USE_VERTEX_TINT
  vTint = color.rgb;
#else
  vTint = vec3(1.0);
#endif
  vec3 n = normalize(mat3(modelMatrix) * normal);
  float key = max(dot(n, keyDir), 0.0);
  float fill = max(-dot(n, keyDir), 0.0);
  vec4 viewPos = modelViewMatrix * vec4(position, 1.0);
#ifdef N64
  vLight = vec3(0.44, 0.48, 0.58) + vec3(0.80, 0.77, 0.70) * key + vec3(0.20, 0.24, 0.32) * fill;
  vSpecular = vec3(0.0);
  vFog = clamp((-viewPos.z - fogRange.x) / max(fogRange.y - fogRange.x, 0.001), 0.0, 1.0);
#else
  vLight = vec3(0.50, 0.54, 0.62) + vec3(0.86, 0.82, 0.74) * key + vec3(0.24, 0.28, 0.38) * fill;
  vec3 viewN = normalize(normalMatrix * normal);
  vec3 viewKey = normalize((viewMatrix * vec4(keyDir, 0.0)).xyz);
  vec3 halfDir = normalize(viewKey + normalize(-viewPos.xyz));
  vSpecular = vec3(0.95, 0.93, 0.88) * pow(max(dot(viewN, halfDir), 0.0), 24.0) * 0.42;
  vFog = 0.0;
#endif
  vDepth = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}`;

const SURFACE_FRAGMENT: string = `
uniform sampler2D map;
uniform vec2 texSize;
uniform vec3 fogColor;
uniform vec2 fogRange;
uniform float emission;
uniform vec3 capColor;
varying vec2 vUv;
varying vec3 vLight;
varying vec3 vSpecular;
varying float vDepth;
varying float vFog;
varying float vCap;
varying float vSlabZ;
varying vec3 vTint;
float contour() { return vCap * step(fract(vSlabZ / 0.4), 0.1375); }
#ifdef N64
// RDP-style three-point filtering selects one triangle in each 2x2 texel quad.
vec3 threePoint(vec2 uv) {
  vec2 px = uv * texSize - 0.5;
  vec2 base = floor(px);
  vec2 f = px - base;
  vec3 a = texture2D(map, (base + vec2(0.5, 0.5)) / texSize).rgb;
  vec3 b = texture2D(map, (base + vec2(1.5, 0.5)) / texSize).rgb;
  vec3 c = texture2D(map, (base + vec2(0.5, 1.5)) / texSize).rgb;
  if (f.x + f.y <= 1.0) return a + f.x * (b - a) + f.y * (c - a);
  vec3 d = texture2D(map, (base + vec2(1.5, 1.5)) / texSize).rgb;
  return d + (1.0 - f.x) * (c - d) + (1.0 - f.y) * (b - d);
}
#endif
void main() {
#ifdef N64
  vec3 color = threePoint(vUv) * vTint;
  color = color * vLight + color * emission + capColor * contour() * 1.1;
  float fog = vFog;
#else
  vec3 color = texture2D(map, vUv).rgb * vTint;
  color = color * vLight + color * emission + vSpecular + capColor * contour() * 1.1;
  float fog = clamp((vDepth - fogRange.x) / max(fogRange.y - fogRange.x, 0.001), 0.0, 1.0);
  fog = fog * fog * (3.0 - 2.0 * fog);
#endif
  gl_FragColor = vec4(mix(color, fogColor, fog), 1.0);
}`;

const SKY_VERTEX: string = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAGMENT: string = `
uniform vec3 skyColor;
uniform vec3 accentColor;
varying vec3 vDir;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 dir = normalize(vDir);
  float h = clamp(dir.y + 0.15, 0.0, 1.0);
  vec2 coords = vec2(atan(dir.x, -dir.z) / 6.2831853 + 0.5, acos(clamp(dir.y, -1.0, 1.0)) / 3.1415927);
  float moonDot = dot(dir, normalize(vec3(-0.3, 0.55, -0.8)));
#ifdef N64
  vec3 color = mix(skyColor * 1.9, skyColor * 0.45, smoothstep(0.0, 1.0, h));
  float stars = step(0.9988, hash21(floor(coords * vec2(1024.0, 512.0)))) * step(0.05, dir.y);
  color += accentColor * stars * 0.35 + vec3(0.55, 0.58, 0.60) * smoothstep(0.9984, 0.9992, moonDot);
#else
  vec3 color = mix(skyColor * 2.2, skyColor * 0.5, smoothstep(0.0, 0.9, h));
  float stars = step(0.9985, hash21(floor(coords * vec2(1024.0, 512.0)))) * step(0.05, dir.y);
  float moon = smoothstep(0.9988, 0.9991, moonDot) + smoothstep(0.985, 0.9988, moonDot) * 0.18;
  color += accentColor * stars * 0.7 + vec3(0.62, 0.64, 0.66) * moon;
#endif
  gl_FragColor = vec4(color, 1.0);
}`;

// The same deterministic hash is used by the island texture generator in the scene authoring project.
function hash1(x: number): number {
  const s: number = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** The PSX look uses one neutral pattern; the material supplies the color. */
function makePsxPattern(): THREE.DataTexture {
  let pixels: Uint8Array = new Uint8Array(64 * 64 * 4);
  for (let y: number = 0; y < 64; y++)
    for (let x: number = 0; x < 64; x++) {
      const shade: number = y % 16 < 2 ? 255 : (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 245 : 214;
      const offset: number = (y * 64 + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = shade;
      pixels[offset + 3] = 255;
    }
  let texture: THREE.DataTexture = new THREE.DataTexture(pixels, 64, 64);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** The cache key for a role texture: PSX shares one pattern, the others are tinted per color. */
export function roleTextureKey(console: Console, color: string): string {
  return console === "psx" ? "psx" : `${console}:${color}`;
}

/** The caller owns and disposes the returned texture. */
export function makeRoleTexture(console: Console, color: string): THREE.DataTexture {
  if (console === "psx") return makePsxPattern();
  const kind: ConsoleKind = console;
  const size: number = kind === "n64" ? 32 : 128;
  const cell: number = size / 8;
  const srgb: THREE.Color = new THREE.Color(color).convertLinearToSRGB();
  let pixels: Uint8Array = new Uint8Array(size * size * 4);
  for (let y: number = 0; y < size; y++)
    for (let x: number = 0; x < size; x++) {
      let shade: number = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? 0.84 : 1;
      if (kind === "dreamcast") {
        const cx: number = x % cell;
        const cy: number = y % cell;
        if (cx === 0 || cy === 0) shade *= 1.12;
        else if (cx === cell - 1 || cy === cell - 1) shade *= 0.86;
        shade *= 0.97 + 0.06 * hash1(x * 0.37 + y * 13.1);
        if (y % 32 < 3) shade = 1.1;
      } else if (y % 8 < 1) {
        shade = 1.08;
      }
      const i: number = (y * size + x) * 4;
      pixels[i] = Math.min(255, Math.round(255 * srgb.r * shade));
      pixels[i + 1] = Math.min(255, Math.round(255 * srgb.g * shade));
      pixels[i + 2] = Math.min(255, Math.round(255 * srgb.b * shade));
      pixels[i + 3] = 255;
    }
  let texture: THREE.DataTexture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (kind === "n64") {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
  } else {
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
  }
  texture.needsUpdate = true;
  return texture;
}

/** The caller owns this material and its separately created input texture. */
export function makeConsoleMaterial(
  kind: ConsoleKind,
  scene: ConsoleScene,
  role: string,
  color: string,
  texture: THREE.Texture,
  flags: ConsoleMaterialFlags = {},
): THREE.ShaderMaterial {
  const [near, far]: readonly [number, number] = scene.fog;
  const scale: readonly [number, number] = kind === "n64" ? [0.6, 0.85] : [1.1, 1.35];
  const textureSize: number = kind === "n64" ? 32 : 128;
  let defines: Record<string, string> = {};
  if (kind === "n64") defines["N64"] = "";
  if (flags.vertexColors) defines["USE_VERTEX_TINT"] = "";
  if (flags.cap) defines["USE_CAP_MASK"] = "";
  let material: THREE.ShaderMaterial = new THREE.ShaderMaterial({
    defines,
    side: THREE.DoubleSide,
    uniforms: {
      map: { value: texture },
      texSize: { value: new THREE.Vector2(textureSize, textureSize) },
      keyDir: { value: KEY_DIR },
      fogColor: { value: new THREE.Color(scene.palette.fog) },
      fogRange: { value: new THREE.Vector2(near * scale[0], far * scale[1]) },
      emission: { value: role === "accent" || role === "light" ? 0.65 : 0 },
      capColor: { value: new THREE.Color(scene.palette.accent) },
    },
    vertexShader: SURFACE_VERTEX,
    fragmentShader: SURFACE_FRAGMENT,
  });
  // The role texture already contains this color; retain it for debugging and caches.
  material.name = `${kind}:${role}:${color}`;
  return material;
}

/** Center this sky mesh on the active camera each frame; dispose its geometry and material. */
export function makeConsoleSky(
  kind: ConsoleKind,
  palette: Pick<ConsolePalette, "sky" | "accent">,
): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  let material: THREE.ShaderMaterial = new THREE.ShaderMaterial({
    defines: kind === "n64" ? { N64: "" } : {},
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      skyColor: { value: new THREE.Color(palette.sky) },
      accentColor: { value: new THREE.Color(palette.accent) },
    },
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
  });
  let sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> = new THREE.Mesh(
    new THREE.SphereGeometry(200, 32, 16),
    material,
  );
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

const PSX_VERTEX: string = `
varying vec2 vUv;
varying vec3 vLight;
varying float vFog;
varying float vCap;
uniform vec2 fogRange;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  vec3 normalWorld = normalize(mat3(modelMatrix) * normal);
  float moon = abs(dot(normalWorld, normalize(vec3(0.45, 0.8, 0.35))));
  vLight = vec3(0.48, 0.54, 0.62) + vec3(0.72, 0.71, 0.66) * moon;
  vUv = uv;
  vFog = clamp((-view.z - fogRange.x) / max(fogRange.y - fogRange.x, 0.001), 0.0, 1.0);
#ifdef USE_CAP
  vCap = color.r;
#else
  vCap = 0.0;
#endif
  gl_Position = projectionMatrix * view;
}`;

const PSX_FRAGMENT: string = `
varying vec2 vUv;
varying vec3 vLight;
varying float vFog;
varying float vCap;
uniform sampler2D pattern;
uniform vec3 baseColor;
uniform vec3 capColor;
uniform vec3 fogColor;
uniform float emission;
void main() {
  vec3 base = texture2D(pattern, vUv).rgb * baseColor;
  vec3 color = base * (vLight + emission) + capColor * vCap * 1.1;
  gl_FragColor = vec4(mix(color, fogColor, vFog), 1.0);
}`;

/** The PSX look's material for "legacy" surfaces. The caller owns the material and the pattern. */
export function makePsxMaterial(
  scene: ConsoleScene,
  role: string,
  color: string,
  pattern: THREE.Texture,
  vertexColors: boolean,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: PSX_VERTEX,
    fragmentShader: PSX_FRAGMENT,
    uniforms: {
      pattern: { value: pattern },
      baseColor: { value: new THREE.Color(color) },
      capColor: { value: new THREE.Color(scene.palette.accent) },
      fogColor: { value: new THREE.Color(scene.palette.fog) },
      fogRange: { value: new THREE.Vector2(...scene.fog) },
      emission: { value: role === "accent" || role === "light" ? 0.65 : 0 },
    },
    defines: vertexColors ? { USE_CAP: 1 } : {},
    side: THREE.DoubleSide,
    vertexColors,
  });
}
